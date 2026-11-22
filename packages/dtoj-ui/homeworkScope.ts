import {
    ContestModel, ObjectId, RecordModel, STATUS, UserModel,
} from 'hydrooj';
import { homeworkRequiredPids } from './homeworkAssignments';
import {
    fetchJoycodeProgress, hasPassedAllJoycodeLevels, normalizeJoycodeLang, parseJoycodeLevelIds,
} from './joycodeCourse';
import { listLatestTurtleArtworksForHomeworks } from './turtleArtwork';

export { homeworkRequiredPids } from './homeworkAssignments';

/**
 * 作业的「分给谁」记在 tdoc.assign 里，匹配的是 UserModel.listGroup 给出的组名。
 *
 * listGroup 除了真组名，还会补一条名字等于自己 uid 的合成组（见 user.ts），
 * 所以老师按人布置（assign 里写 '16' 这种）也能被这里匹配到。
 */
export async function myHomeworkGroups(domainId: string, uid: number) {
    const groups = await UserModel.listGroup(domainId, uid);
    return groups.map((i) => i.name);
}

/** 我已认领的作业 docId，用来区分「历史作业」和「还没认领的作业」。 */
export async function myAttendedHomeworkIds(domainId: string, uid: number) {
    // attend 在状态文档里是累加计数（见 contest.attend），所以按数值比较
    const rows = await ContestModel.getMultiStatus(domainId, { uid, attend: { $gte: 1 } })
        .project({ docId: 1 })
        .toArray();
    return new Set(rows.map((row) => String(row.docId)));
}

/**
 * 分给我、还没认领、并且还认领得了的作业，按截止时间从早到晚。
 *
 * 已经过了 endAt 的作业不再列进来：postAttend 会抛 HomeworkNotLiveError，
 * 提醒了也点不动。
 */
export async function myPendingHomework(domainId: string, uid: number) {
    const [groups, attended] = await Promise.all([
        myHomeworkGroups(domainId, uid),
        myAttendedHomeworkIds(domainId, uid),
    ]);
    const list = await ContestModel.getMulti(domainId, { rule: 'homework', assign: { $in: groups } }).toArray();
    return list
        .filter((tdoc) => !attended.has(String(tdoc.docId)) && !ContestModel.isDone(tdoc))
        .sort((a, b) => a.penaltySince.getTime() - b.penaltySince.getTime());
}

/**
 * 这次作业交过题没有。
 *
 * 撤销认领用的是 ContestModel.cancelAttend，它把状态文档整个删掉，而作业成绩表
 * 和「我的提交」都是从这个文档的 journal 里算出来的（见 contest.getScoreboard），
 * 删了就一起没了。所以交过题的作业不给撤，先让老师确认。
 */
export async function hasHomeworkSubmission(domainId: string, tid: ObjectId, uid: number) {
    const rdocs = await RecordModel.getMulti(domainId, { contest: tid, uid }, { projection: { _id: 1 } })
        .limit(1)
        .toArray();
    return rdocs.length > 0;
}

/**
 * 每份作业的「应到名单」与「名单内已认领的人」。
 *
 * 名单从 tdoc.assign 摊开算：里面既可能是用户组名（库里 user.group 那一套），
 * 也可能是单个 uid 的字符串 —— 按人布置时 assign 存的就是 '16' 这种，
 * UserModel.listGroup 会为每个用户补一条同名合成组，所以这两种要分开认。
 * 同一个人同时挂在两个组里只算一次，所以按 uid 去重。
 *
 * 认领只认名单内的人：老师改过分配之后，被移出名单的人原先的认领记录还在库里，
 * 但他已经不在这次作业的名单上了，不能继续出现在进度表和「已认领」里。
 *
 * roster 为 null 表示给不出名单：assign 为空时 core 认为作业对全站可见，
 * 「应到」就成了域内所有用户，这个数对老师没有意义。
 *
 * 组名一次查完再分发到各作业，避免一页 12 份作业查 12 次。
 */
export async function homeworkRosterStats(domainId: string, tdocs: any[]) {
    const wanted = new Set<string>();
    for (const tdoc of tdocs) {
        for (const name of tdoc.assign || []) {
            const n = String(name || '').trim();
            if (n && !/^\d+$/.test(n)) wanted.add(n);
        }
    }
    const groups = wanted.size ? await UserModel.listGroup(domainId, undefined, [...wanted]) : [];
    const uidsOf = new Map<string, number[]>();
    for (const group of groups) uidsOf.set(group.name, group.uids || []);

    // 一次取回这一页所有作业的认领人，键是 docId 的字符串
    const ids = tdocs.map((tdoc) => tdoc.docId);
    const claimedOf = new Map<string, Set<number>>();
    if (ids.length) {
        const rows = await ContestModel.getMultiStatus(domainId, {
            docId: { $in: ids }, attend: { $gte: 1 },
        }).project({ docId: 1, uid: 1 }).toArray();
        for (const row of rows) {
            const key = String(row.docId);
            if (!claimedOf.has(key)) claimedOf.set(key, new Set());
            claimedOf.get(key)!.add(row.uid);
        }
    }

    const out = new Map<string, { roster: Set<number> | null, claimed: Set<number> }>();
    for (const tdoc of tdocs) {
        const key = String(tdoc.docId);
        const names = (tdoc.assign || [])
            .map((name: unknown) => String(name || '').trim())
            .filter((name: string) => name);
        const everyone = claimedOf.get(key) || new Set<number>();
        if (!names.length) {
            out.set(key, { roster: null, claimed: everyone });
            continue;
        }
        const roster = new Set<number>();
        for (const name of names) {
            if (/^\d+$/.test(name)) roster.add(+name);
            else for (const uid of uidsOf.get(name) || []) roster.add(uid);
        }
        const claimed = new Set<number>();
        for (const uid of roster) if (everyone.has(uid)) claimed.add(uid);
        out.set(key, { roster, claimed });
    }
    return out;
}

/**
 * 哪些作业是「空的」：没有任何人认领，也没有任何提交。
 *
 * 只有这类已结束的作业才允许被并进另一份：没有历史成绩可改，
 * 它只是把题目交出来。
 */
export async function emptyHomeworks(domainId: string, tdocs: any[]) {
    const ids = tdocs.map((tdoc) => tdoc.docId);
    const empty = new Set<string>(tdocs.filter((tdoc) => !tdoc.attend).map((tdoc) => String(tdoc.docId)));
    if (!ids.length || !empty.size) return empty;
    const trows = await ContestModel.getMultiStatus(domainId, {
        docId: { $in: ids }, attend: { $gte: 1 },
    }).project({ docId: 1 }).toArray();
    for (const row of trows) empty.delete(String(row.docId));
    if (!empty.size) return empty;
    const rrows = await RecordModel.getMulti(domainId, {
        contest: { $in: ids },
    }, { projection: { contest: 1 } }).toArray();
    for (const row of rrows) empty.delete(String(row.contest));
    return empty;
}

/** 一个学生应完成的题目是否全部通过。作品提交优先于历史 OJ 记录。 */
export function homeworkHasAcceptedPids(
    pids: number[], journal: any[], artworkOutcomes = new Map<number, string>(),
) {
    const last = new Map<number, number>();
    for (const entry of journal || []) {
        if (!pids.includes(entry.pid)) continue;
        last.set(entry.pid, entry.status);
    }
    return pids.every((pid) => artworkOutcomes.has(pid)
        ? artworkOutcomes.get(pid) === 'accepted'
        : last.get(pid) === STATUS.STATUS_ACCEPTED);
}

/**
 * 列表页用：当前用户把题全 AC、或老师手动标记完成的作业，键是 docId 字符串。
 *
 * 整页一次查完，避免一页 20 份作业查 20 次。只给模板改徽章用，不参与计分。
 */
export async function myCompletedHomeworks(domainId: string, uid: number, tdocs: any[]) {
    const ids = tdocs.map((tdoc) => tdoc.docId);
    const out = new Set<string>(tdocs
        .filter((tdoc) => tdoc.homeworkCompletedAt)
        .map((tdoc) => String(tdoc.docId)));
    if (!ids.length) return out;
    const allJcLevels = parseJoycodeLevelIds(tdocs.flatMap((tdoc) => parseJoycodeLevelIds(tdoc.joycodeLevels)));
    const [rows, artworks, jcProgress] = await Promise.all([
        ContestModel.getMultiStatus(domainId, {
            uid, docId: { $in: ids }, attend: { $gte: 1 },
        }).project({ docId: 1, journal: 1 }).toArray(),
        listLatestTurtleArtworksForHomeworks(domainId, ids, [uid]),
        allJcLevels.length ? fetchJoycodeProgress([uid], allJcLevels) : Promise.resolve(null),
    ]);
    const outcomesByTid = new Map<string, Map<number, string>>();
    for (const artwork of artworks) {
        const key = String(artwork.tid);
        if (!outcomesByTid.has(key)) outcomesByTid.set(key, new Map());
        outcomesByTid.get(key)!.set(artwork.pid, artwork.outcome);
    }
    const statusByTid = new Map<string, any[]>();
    for (const row of rows as any[]) statusByTid.set(String(row.docId), row.journal || []);
    const jcStudent = jcProgress?.students?.[String(uid)];
    for (const tdoc of tdocs) {
        const key = String(tdoc.docId);
        if (out.has(key)) continue;
        const requiredPids = homeworkRequiredPids(tdoc, uid);
        const jcLevels = parseJoycodeLevelIds(tdoc.joycodeLevels);
        if (!requiredPids.length && !jcLevels.length) continue;
        const ojDone = !requiredPids.length || (
            statusByTid.has(key)
            && homeworkHasAcceptedPids(requiredPids, statusByTid.get(key), outcomesByTid.get(key))
        );
        const jcDone = !jcLevels.length || (
            jcProgress !== null
            && hasPassedAllJoycodeLevels(
                jcStudent, jcLevels, normalizeJoycodeLang(tdoc.joycodeLang), jcProgress.thresholds,
            )
        );
        if (ojDone && jcDone) out.add(key);
    }
    return out;
}

/**
 * 列表页用：名单上每个人都 AC、或老师手动标记完成的作业。
 *
 * 「都」要有名单才谈得上，所以 roster 为 null（作业对全站可见）时一律不算完成；
 * 名单为空同理，不能凭一个空集合就宣布全班做完了。
 */
export async function classCompletedHomeworks(
    domainId: string, tdocs: any[], stats: Map<string, { roster: Set<number> | null }>,
) {
    const ids = tdocs.map((tdoc) => tdoc.docId);
    const out = new Set<string>(tdocs
        .filter((tdoc) => tdoc.homeworkCompletedAt)
        .map((tdoc) => String(tdoc.docId)));
    if (!ids.length) return out;
    const allJcLevels = parseJoycodeLevelIds(tdocs.flatMap((tdoc) => parseJoycodeLevelIds(tdoc.joycodeLevels)));
    const allRosterUids = [...new Set(tdocs.flatMap((tdoc) => {
        const roster = stats.get(String(tdoc.docId))?.roster;
        return roster ? [...roster] : [];
    }).filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    const rows = await ContestModel.getMultiStatus(domainId, {
        docId: { $in: ids }, attend: { $gte: 1 },
    }).project({ docId: 1, uid: 1, journal: 1 }).toArray();
    const [artworks, jcProgress] = await Promise.all([
        listLatestTurtleArtworksForHomeworks(
            domainId, ids, [...new Set((rows as any[]).map((row) => row.uid))],
        ),
        allJcLevels.length && allRosterUids.length ? fetchJoycodeProgress(allRosterUids, allJcLevels) : Promise.resolve(null),
    ]);
    const outcomesByTidUid = new Map<string, Map<number, string>>();
    for (const artwork of artworks) {
        const key = `${artwork.tid}:${artwork.uid}`;
        if (!outcomesByTidUid.has(key)) outcomesByTidUid.set(key, new Map());
        outcomesByTidUid.get(key)!.set(artwork.pid, artwork.outcome);
    }
    const byTid = new Map<string, Map<number, any[]>>();
    for (const row of rows as any[]) {
        const key = String(row.docId);
        if (!byTid.has(key)) byTid.set(key, new Map());
        byTid.get(key)!.set(row.uid, row.journal || []);
    }
    for (const tdoc of tdocs) {
        const key = String(tdoc.docId);
        if (out.has(key)) continue;
        const roster = stats.get(key)?.roster;
        if (!roster?.size) continue;
        const jcLevels = parseJoycodeLevelIds(tdoc.joycodeLevels);
        if (jcLevels.length && jcProgress === null) continue;
        const jcLang = normalizeJoycodeLang(tdoc.joycodeLang);
        const submitted = byTid.get(key);
        if (!jcLevels.length && !submitted) continue;
        if ([...roster].every((uid) => {
            const requiredPids = homeworkRequiredPids(tdoc, uid);
            if (!requiredPids.length && !jcLevels.length) return false;
            const ojDone = !requiredPids.length || (
                !!submitted?.has(uid)
                && homeworkHasAcceptedPids(requiredPids, submitted.get(uid), outcomesByTidUid.get(`${key}:${uid}`))
            );
            const jcDone = !jcLevels.length || hasPassedAllJoycodeLevels(
                jcProgress!.students?.[String(uid)], jcLevels, jcLang, jcProgress!.thresholds,
            );
            return ojDone && jcDone;
        })) {
            out.add(key);
        }
    }
    return out;
}
