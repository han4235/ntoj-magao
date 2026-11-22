import { randomUUID } from 'node:crypto';
import {
    ContestModel, ContestNotFoundError, deleteImageAttachments, DocumentModel, MessageModel, ObjectId,
    STATUS, StorageModel, UserModel, db,
} from 'hydrooj';
import type { ImageAttachment } from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { homeworkRequiredPids } from './homeworkAssignments';
import { homeworkRosterStats } from './homeworkScope';
import {
    evaluateJoycodeLevel, fetchJoycodeProgress, hasPassedAllJoycodeLevels,
    normalizeJoycodeLang, parseJoycodeLevelIds,
} from './joycodeCourse';
import { listLatestTurtleArtworks } from './turtleArtwork';

const logger = new Logger('dtoj-homework');

/**
 * 作业答疑：学生在自己的作业页提问，老师收到站内消息；老师回复后学生也收到。
 *
 * 消息一律以「当事人」的身份发出，而不是系统账号：学生提问/认领/交完，发件人是该学生，
 * 老师那边落成一个学生一个会话；老师回复，发件人是该老师，学生那边同理。
 *
 * 存储复用 Hydro 的「澄清」文档（document 集合里 docType = TYPE_CONTEST_CLARIFICATION）：
 * parentType / parentId 把问题挂在某一次作业上，正文在 content，多轮往返在 reply 数组。
 * 没有再走比赛那条 clarify 路由，是因为它硬要求「已认领 + 比赛进行中」，
 * 而作业结束之后往往才是答疑高峰。
 *
 * 在澄清文档上多存两个字段：
 *   subject  —— 问的是哪道题（0 = 整份作业），沿用澄清原有的题号语义
 *   isPublic —— 是否公开给同一次作业的其他人；默认私问，只有提问的人自己和老师看得到
 *
 * 另有一个独立集合记录「谁已经交完」，用来保证完成通知每人只发一次。
 * 见 markCompletedOnce 的说明。
 */

const DOC_TYPE = DocumentModel.TYPE_CONTEST_CLARIFICATION;
const PARENT_TYPE = DocumentModel.TYPE_CONTEST;

/** 一条作业提问，reply 里是它和它的往返回复。 */
export interface HomeworkQuestion {
    _id: ObjectId;
    owner: number;
    content: string;
    subject?: number;
    /** 问的是哪道题，由 listHomeworkQuestions 补好给模板直接用 */
    subjectLabel?: string;
    isPublic?: boolean;
    attachments?: ImageAttachment[];
    reply?: { content: string, owner: number, isTeacher?: boolean, attachments?: ImageAttachment[] }[];
}

/** 一条站内通知：说什么、占位符填什么、点进去看哪里。 */
interface Notice {
    message: string;
    params: (string | number)[];
    url: string;
    /**
     * 提问通知带上答疑文档的 id，供 bridgeInboxReply 定位。
     * 会话是按对话方聚成一条的，不带上这个就分不清老师回的是哪条提问。
     */
    did?: string;
}

/** 正文里的 @用户名。只认这次作业名单上的学生，老师自己发的才通知。 */
function mentionTokens(content: string) {
    return [...new Set(
        [...content.matchAll(/@([A-Za-z0-9_\-\u4e00-\u9fff]{1,32})(?![A-Za-z0-9_\-\u4e00-\u9fff])/g)].map((item) => item[1]),
    )];
}

async function mentionedStudents(domainId: string, tdoc: any, fromUid: number, content: string) {
    const tokens = mentionTokens(content);
    if (!tokens.length || !teacherIds(tdoc).includes(fromUid)) return [];
    const stats = await homeworkRosterStats(domainId, [tdoc]);
    const roster = stats.get(String(tdoc.docId))?.roster;
    if (!roster?.size) return [];
    const users = await UserModel.getListForRender(domainId, [...roster], ['uname']);
    const wanted = new Set(tokens.map((token) => token.toLowerCase()));
    const uids = new Set<number>();
    for (const uid of roster) {
        if (uid === fromUid) continue;
        const uname = users[uid]?.uname?.toLowerCase();
        if (uname && wanted.has(uname)) uids.add(uid);
    }
    return [...uids];
}

/** 这次作业的老师：创建者与名单上的作业管理员。 */
function teacherIds(tdoc: any): number[] {
    return Array.from(new Set<number>(
        [tdoc?.owner, ...(tdoc?.maintainer || [])]
            .filter((uid) => Number.isInteger(uid) && (uid as number) > 0),
    ));
}

/**
 * 以 from 的身份给若干人发站内消息，文案走 i18n（FLAG_I18N），未读会让顶栏冒红点。
 *
 * 发件人是谁，收件人就排除谁：老师自己给自己开的作业认领、或反问自己提的广播问题时，
 * 不必收到自己的消息。
 */
async function sendTo(from: number, uids: number[], notice: Notice, flag = MessageModel.FLAG_UNREAD) {
    const to = uids.filter((uid) => uid !== from);
    if (!to.length) return;
    await MessageModel.send(
        from, to, JSON.stringify(notice),
        flag | MessageModel.FLAG_I18N,
    );
}

/**
 * 某位学生有事要告诉这次作业的老师，消息以该学生的身份发出。
 *
 * 不借用系统账号（uid=1）是因为消息列表按对话方分组：学生在自己的作业页提了问、
 * 认了领、交完了题，这些在老师那边都该落成「和这位学生的会话」；
 * 以系统账号发则全部并进同一个会话，分不清是谁，也回不了话。
 */
async function notifyTeachers(tdoc: any, from: number, notice: Notice) {
    await sendTo(from, teacherIds(tdoc), notice);
}

/**
 * 某次作业下来访者看得到的提问。
 *
 * 老师（作业归属者、作业管理员、或有编辑任意作业权限的人）看全部；
 * 其他人只看自己提的，以及别人标了公开的。
 */
export async function listHomeworkQuestions(
    domainId: string, tdoc: any, viewer: { uid: number, canManage: boolean },
): Promise<HomeworkQuestion[]> {
    const scope = viewer.canManage
        ? {}
        : { $or: [{ owner: viewer.uid }, { isPublic: true }, { mentioned: viewer.uid }] };
    const docs = await DocumentModel.getMulti(domainId, DOC_TYPE, {
        parentType: PARENT_TYPE, parentId: tdoc.docId, ...scope,
    }).sort({ _id: -1 }).limit(200).toArray();
    const pids: number[] = tdoc.pids || [];
    const teachers = new Set<number>(teacherIds(tdoc));
    return (docs as unknown as HomeworkQuestion[]).map((doc) => {
        const idx = pids.indexOf(doc.subject || 0);
        return {
            ...doc,
            subjectLabel: idx >= 0 ? `第 ${idx + 1} 题` : '整份作业',
            reply: (doc.reply || []).map((r) => ({ ...r, isTeacher: teachers.has(r.owner) })),
        };
    });
}

/** 学生提问。落库后给这次作业的老师都发一条消息。 */
export async function askHomeworkQuestion(
    domainId: string, tdoc: any, uid: number, content: string,
    isPublic: boolean, subject: number, ip: string, url: string, attachments: ImageAttachment[] = [],
) {
    const did = await DocumentModel.add(
        domainId, content, uid, DOC_TYPE, null, PARENT_TYPE, tdoc.docId,
        { ip, subject, isPublic, ...(attachments.length ? { attachments } : {}) } as any,
    );
    const mentioned = await mentionedStudents(domainId, tdoc, uid, content);
    if (mentioned.length) {
        await db.collection('document').updateOne(
            { _id: did },
            { $addToSet: { mentioned: { $each: mentioned } } },
        );
        await sendTo(uid, mentioned, {
            message: '在作业 {0} 里提到了你，点进来看看。',
            params: [tdoc.title],
            url: `${url}#homework-question-${did}`,
            did: String(did),
        });
    }
    const idx = (tdoc.pids || []).indexOf(subject);
    const about = idx >= 0 ? `第 ${idx + 1} 题` : '整份作业';
    await notifyTeachers(tdoc, uid, {
        message: '想请教作业 {0}（{1}），点进来看看。',
        params: [tdoc.title, about],
        url: `${url}#homework-question-${did}`,
        did: String(did),
    });
    return mentioned;
}

/** 老师回复一条提问，并通知提问的人。 */
export async function replyHomeworkQuestion(
    domainId: string, tdoc: any, did: ObjectId, uid: number,
    content: string, ip: string, url: string, attachments: ImageAttachment[] = [],
) {
    await DocumentModel.push(
        domainId, DOC_TYPE, did, 'reply',
        { content, owner: uid, ip, ...(attachments.length ? { attachments } : {}) } as any,
    );
    const qdoc = await DocumentModel.get(domainId, DOC_TYPE, did) as unknown as HomeworkQuestion | null;
    if (!qdoc?.owner) return;
    const mentioned = (await mentionedStudents(domainId, tdoc, uid, content))
        .filter((studentUid) => studentUid !== qdoc.owner);
    if (mentioned.length) {
        await db.collection('document').updateOne(
            { _id: did },
            { $addToSet: { mentioned: { $each: mentioned } } },
        );
        await sendTo(uid, mentioned, {
            message: '在作业 {0} 里提到了你，点进来看看。',
            params: [tdoc.title],
            url: `${url}#homework-question-${did}`,
            did: String(did),
        });
    }
    // 以回复的老师为发件人，学生那边落成「和这位老师的会话」；
    // 老师回自己提的广播问题时 sendTo 会把收件人剔空，不再重复判一次
    await sendTo(uid, [qdoc.owner], {
        message: '回复了你在作业 {0} 里的提问，点进来看看。',
        params: [tdoc.title],
        url: `${url}#homework-question-${did}`,
    });
}

/**
 * 老师在站内消息会话里顺手回了一句，把这句话也写进他回的那条提问。
 *
 * 会话按对话方聚成一条，一条会话里可能夹着该学生在多份作业上的提问，只看会话分不清回的是哪条。
 * 所以取这位学生发给该老师、最近一条带 did 的通知，它对应的提问就是这次回话的对象。
 *
 * did 来自消息正文，而正文是对方能控制的，所以最后那道「发话人得是这份作业的老师」的校验不能省：
 * 学生即便伪造出 did，也过不了这一关，写不进答疑。
 */
export async function bridgeInboxReply(
    fromUid: number, toUid: number, content: string, ip: string, attachments: ImageAttachment[] = [],
) {
    try {
        await mirrorInboxReply(fromUid, toUid, content, ip, attachments);
    } catch (error) {
        // A secondary homework sync must never make an already-sent private message look failed.
        logger.error('failed to mirror private message into homework discussion: %s',
            error instanceof Error ? error.stack : String(error));
    }
}

async function mirrorInboxReply(
    fromUid: number, toUid: number, content: string, ip: string, attachments: ImageAttachment[] = [],
) {
    if (fromUid === toUid) return;
    const recent = await db.collection('message')
        .find({ from: toUid, to: fromUid }).sort({ _id: -1 }).limit(50).toArray();
    let did: string | undefined;
    for (const row of recent) {
        try {
            const parsed = JSON.parse(row.content);
            if (typeof parsed?.did === 'string') { did = parsed.did; break; }
        } catch {
            // 普通的纯文本消息，跳过
        }
    }
    if (!did) return;
    let qid: ObjectId;
    try {
        qid = new ObjectId(did);
    } catch {
        return;
    }
    const qdoc = await db.collection('document').findOne({ _id: qid, docType: DOC_TYPE }) as any;
    if (!qdoc) return;
    let tdoc: any;
    try {
        tdoc = await ContestModel.get(qdoc.domainId, qdoc.parentId) as any;
    } catch (error) {
        // The linked homework may have been deleted. Keep the private message sent;
        // it no longer has a homework discussion to mirror into.
        if (error instanceof ContestNotFoundError) return;
        throw error;
    }
    if (!tdoc || !teacherIds(tdoc).includes(fromUid)) return;
    const mirroredAttachments: ImageAttachment[] = [];
    try {
        for (const attachment of attachments) {
            const id = randomUUID();
            const extension = attachment.path.split('.').pop() || 'png';
            const path = 'homework-qa/' + qdoc.domainId + '/' + qdoc.parentId + '/' + qdoc._id + '/inbox/' + id + '.' + extension;
            await StorageModel.copy(attachment.path, path);
            mirroredAttachments.push({ ...attachment, id, path });
        }
        await DocumentModel.push(
            qdoc.domainId, DOC_TYPE, qdoc._id, 'reply',
            { content, owner: fromUid, ip, ...(mirroredAttachments.length ? { attachments: mirroredAttachments } : {}) } as any,
        );
    } catch (error) {
        await deleteImageAttachments(mirroredAttachments, fromUid).catch(() => undefined);
        throw error;
    }
}

/** 学生认领作业时告诉老师，消息以该学生的身份发出。 */
export async function notifyHomeworkAttended(
    tdoc: any, uid: number, url: string,
) {
    await notifyTeachers(tdoc, uid, {
        message: '认领了作业 {0}。',
        params: [tdoc.title],
        url,
    });
}

/** 学生提交 Turtle 作品后提醒作业老师人工审核。通知失败不影响作品保存。 */
export async function notifyHomeworkArtworkSubmitted(
    tdoc: any, uid: number, pid: number, version: number, url: string,
) {
    const index = (tdoc.pids || []).indexOf(pid);
    const problemLabel = index >= 0 ? `第 ${index + 1} 题` : `P${pid}`;
    try {
        await notifyTeachers(tdoc, uid, {
            message: '提交了作业 {0}（{1}）的第 {2} 版 Turtle 作品，请查看。',
            params: [tdoc.title, problemLabel, version],
            url,
        });
    } catch (e: any) {
        logger.error('homework turtle artwork notification failed: %s', e?.stack || e);
    }
}

interface HomeworkDoneDoc {
    _id: ObjectId;
    domainId: string;
    tid: ObjectId;
    uid: number;
    at: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_homework_done: HomeworkDoneDoc;
    }
}

const DONE_COLL = 'dtoj_homework_done';
let doneIndexEnsured = false;

/**
 * 首次「交完」返回 true，之后同一个人的重复提交一律返回 false。
 *
 * 靠集合上的唯一索引去重，而不是先查后写：提交可能并发，查与写之间的窗口
 * 会让同一个人被通知两次。写不进去（11000）就说明已经通知过。
 */
async function markCompletedOnce(domainId: string, tid: ObjectId, uid: number) {
    if (!doneIndexEnsured) {
        await db.collection(DONE_COLL).createIndex({ domainId: 1, tid: 1, uid: 1 }, { unique: true });
        doneIndexEnsured = true;
    }
    try {
        await db.collection(DONE_COLL).insertOne({
            _id: new ObjectId(), domainId, tid, uid, at: new Date(),
        });
        return true;
    } catch (e: any) {
        if (e?.code === 11000) return false;
        throw e;
    }
}

/** 学生交完这次作业的全部题目时告诉老师，以该学生的身份发出，每人只发一次。 */
export async function notifyHomeworkCompleted(
    domainId: string, tdoc: any, uid: number, url: string, requiredCount = (tdoc.pids || []).length,
) {
    if (!(await markCompletedOnce(domainId, tdoc.docId, uid))) return;
    await notifyTeachers(tdoc, uid, {
        message: '交完了作业 {0} 的全部 {1} 道题。',
        params: [tdoc.title, requiredCount],
        url,
    });
}

/** 老师保存新的或有变更的批改后提醒学生查看教师意见。 */
export async function notifyHomeworkReviewed(
    tdoc: any, teacherUid: number, studentUid: number, url: string,
) {
    await sendTo(teacherUid, [studentUid], {
        message: '老师更新了作业 {0} 的批改内容或附件，请查看。',
        params: [tdoc.title],
        url,
    });
}

export interface HomeworkProgressRow {
    uid: number;
    /** 名单里但还没认领，进度表照样列出来，标「待认领」 */
    attended: boolean;
    /** 已通过的应做题目数（含 Joycode 关卡） */
    done: number;
    /** 至少提交或尝试过一次的应做题目数（含 Joycode 关卡） */
    submitted: number;
    total: number;
    lastAt: Date | null;
    joycodeLinked?: boolean | null;
}

/** 一道题在整个班里的情况，给老师看的题目表用。 */
export interface HomeworkProblemStat {
    /** 通过（AC）的人数 */
    ac: number;
    /** 交过的人数，一个学生只算一次 */
    submitted: number;
    /** 本题应完成的学生人数 */
    denom: number;
    /** 这份作业里这道题最后一次提交的时间 */
    lastAt: Date | null;
}

/**
 * 这次作业的完成情况，以「编辑页保存的分配人」为准。
 *
 * roster 非空时列出名单上的每个人：认领了的给完成数与最后提交时间，
 * 没认领的标出来但完成记 0；已经不在名单上的认领记录不再显示。
 * roster 为 null（作业对全站可见）时只列认领过的人与被明确指派的人。
 *
 * 只统计在作业题目列表里的提交（journal 会留下曾经提交过的题，改过题目列表后
 * 可能残留旧 pid）。按「通过题最少」排前面，方便老师先看到该催的人。
 */
export async function listHomeworkProgress(domainId: string, tdoc: any, roster?: Set<number> | null) {
    const jcLevels = parseJoycodeLevelIds(tdoc.joycodeLevels);
    const jcLang = normalizeJoycodeLang(tdoc.joycodeLang);
    const total = (tdoc.pids || []).length + jcLevels.length;
    const tsdocs = await ContestModel.getMultiStatus(
        domainId, { docId: tdoc.docId, attend: { $gte: 1 } },
    ).toArray();
    const done = new Set<number>();
    const effectiveByUid = new Map<number, Map<number, any>>();
    // 每道题按班统计。看过名单之外的人不参与，否则「2 / 1 通过」这种数字会冒出来
    const byPid: Record<number, HomeworkProblemStat> = {};
    for (const pid of tdoc.pids || []) byPid[pid] = { ac: 0, submitted: 0, denom: 0, lastAt: null };
    for (const tsdoc of tsdocs as any[]) {
        if (roster && !roster.has(tsdoc.uid)) continue;
        // journal 一题可能有多条（交了好几次），和作业计分口径一致，只看最后一条
        const effective = new Map<number, any>();
        for (const entry of tsdoc.journal || []) {
            if (!tdoc.pids.includes(entry.pid)) continue;
            effective.set(entry.pid, entry);
        }
        done.add(tsdoc.uid);
        effectiveByUid.set(tsdoc.uid, effective);
    }
    const credits = await ContestModel.homeworkHistoricalCredits(tdoc, [...new Set([...done, ...(roster || [])])]);
    for (const [uid, inherited] of credits) {
        const journal = [...(effectiveByUid.get(uid)?.values() || [])];
        effectiveByUid.set(uid, new Map(ContestModel.homeworkCreditJournal(journal, inherited)
            .map((entry) => [entry.pid, entry])));
    }
    const artworkRows = await listLatestTurtleArtworks(
        domainId, tdoc.docId, [...new Set([...done, ...(roster || [])])], tdoc.pids || [],
    );
    const artworkByUid = new Map<number, Map<number, typeof artworkRows[number]>>();
    for (const artwork of artworkRows) {
        if (!artworkByUid.has(artwork.uid)) artworkByUid.set(artwork.uid, new Map());
        artworkByUid.get(artwork.uid)!.set(artwork.pid, artwork);
    }
    // 按每题的应完成人统计：未指定时仍是全组；指定名单只影响该题。
    for (const pid of tdoc.pids || []) {
        const cell = byPid[pid];
        const explicit = tdoc.problemAssignees?.[pid] || tdoc.problemAssignees?.[String(pid)];
        const eligible = new Set<number>(Array.isArray(explicit) && explicit.length
            ? explicit.filter((uid: number) => !roster || roster.has(uid))
            : roster ? [...roster] : [...done]);
        cell.denom = eligible.size;
        for (const uid of eligible) {
            const entry = effectiveByUid.get(uid)?.get(pid);
            const artwork = artworkByUid.get(uid)?.get(pid);
            if (!entry && !artwork) continue;
            cell.submitted += 1;
            if (artwork ? artwork.outcome === 'accepted' : entry?.status === STATUS.STATUS_ACCEPTED) cell.ac += 1;
            const at = artwork?.createdAt || entry?.rid?.getTimestamp?.();
            if (at && (!cell.lastAt || at > cell.lastAt)) cell.lastAt = at;
        }
    }
    // 名单未知时列出已认领者与被明确指派的学生，避免漏掉尚未认领的指定成员。
    const uids = new Set<number>(roster ? [...roster] : [...done]);
    if (!roster) {
        for (const assigned of Object.values(tdoc.problemAssignees || {}) as number[][]) {
            for (const uid of assigned || []) uids.add(uid);
        }
    }
    const jcProgress = jcLevels.length ? await fetchJoycodeProgress([...uids], jcLevels) : null;
    const joycodeAvailable = !jcLevels.length || jcProgress !== null;
    const byJoycodeLevel: Record<string, HomeworkProblemStat> = {};
    const jcEligible = roster ? [...roster] : [...uids];
    for (const lid of jcLevels) {
        const cell: HomeworkProblemStat = { ac: 0, submitted: 0, denom: jcEligible.length, lastAt: null };
        for (const uid of jcEligible) {
            const ev = evaluateJoycodeLevel(
                jcProgress?.students?.[String(uid)], lid, jcLang, jcProgress?.thresholds?.[lid] ?? 1,
            );
            if (ev.attempted) cell.submitted += 1;
            if (ev.passed) cell.ac += 1;
            if (ev.lastPlayedAt && (!cell.lastAt || ev.lastPlayedAt > cell.lastAt)) cell.lastAt = ev.lastPlayedAt;
        }
        byJoycodeLevel[lid] = cell;
    }

    let joycodeUnlinkedCount = 0;
    const rows: HomeworkProgressRow[] = [...uids].map((uid) => {
        const required = homeworkRequiredPids(tdoc, uid);
        const submitted = effectiveByUid.get(uid);
        let lastAt: Date | null = null;
        for (const pid of required) {
            const artwork = artworkByUid.get(uid)?.get(pid);
            const at = artwork?.createdAt || submitted?.get(pid)?.rid?.getTimestamp?.();
            if (at && (!lastAt || at > lastAt)) lastAt = at;
        }
        const ojDone = required.filter((pid) => {
            const artwork = artworkByUid.get(uid)?.get(pid);
            return artwork ? artwork.outcome === 'accepted'
                : submitted?.get(pid)?.status === STATUS.STATUS_ACCEPTED;
        }).length;
        const ojSubmitted = required.filter((pid) => artworkByUid.get(uid)?.has(pid) || submitted?.has(pid)).length;

        let jcDone = 0;
        let jcSubmitted = 0;
        const jcStudent = jcProgress?.students?.[String(uid)];
        const joycodeLinked = jcLevels.length && jcProgress ? !!jcStudent?.linked : null;
        if (joycodeLinked === false) joycodeUnlinkedCount += 1;
        for (const lid of jcLevels) {
            const ev = evaluateJoycodeLevel(jcStudent, lid, jcLang, jcProgress?.thresholds?.[lid] ?? 1);
            if (ev.attempted) jcSubmitted += 1;
            if (ev.passed) jcDone += 1;
            if (ev.lastPlayedAt && (!lastAt || ev.lastPlayedAt > lastAt)) lastAt = ev.lastPlayedAt;
        }
        return {
            uid,
            attended: done.has(uid),
            done: ojDone + jcDone,
            submitted: ojSubmitted + jcSubmitted,
            total: required.length + jcLevels.length,
            lastAt,
            joycodeLinked,
        };
    });
    rows.sort((a, b) => (a.done - b.done) || (a.uid - b.uid));
    const attended = roster
        ? [...roster].filter((uid) => done.has(uid)).length
        : done.size;
    // 名单已知才谈「全班都做完了」：对全站可见的作业，谁也不知道还会有谁来认领
    const allDone = !!roster?.size && total > 0
        && (!jcLevels.length || jcProgress !== null)
        && [...roster].every((uid) => {
            const required = homeworkRequiredPids(tdoc, uid);
            const ojOk = !required.length || (
                done.has(uid)
                && required.every((pid) => {
                    const artwork = artworkByUid.get(uid)?.get(pid);
                    return artwork ? artwork.outcome === 'accepted'
                        : effectiveByUid.get(uid)?.get(pid)?.status === STATUS.STATUS_ACCEPTED;
                })
            );
            const jcOk = !jcLevels.length || hasPassedAllJoycodeLevels(
                jcProgress!.students?.[String(uid)], jcLevels, jcLang, jcProgress!.thresholds,
            );
            return (required.length + jcLevels.length > 0) && ojOk && jcOk;
        });
    return {
        rows,
        total,
        attended,
        rosterSize: roster?.size ?? null,
        byPid,
        byJoycodeLevel,
        joycodeAvailable,
        joycodeUnlinkedCount,
        denom: roster ? roster.size : done.size,
        allDone,
    };
}

