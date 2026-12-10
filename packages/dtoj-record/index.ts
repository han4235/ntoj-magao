import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import {
    Context, ContestModel, db, ForbiddenError, MessageModel, NotFoundError, PERM, PRIV, ProblemModel, RecordModel,
    STATUS, STATUS_SHORT_TEXTS, STATUS_TEXTS, SettingModel, StorageModel, TrainingModel,
    Types, UserModel, ValidationError, canViewAllDomainRecords, param,
} from 'hydrooj';
import { RecordNotFoundError } from 'hydrooj/src/error';
import {
    buildRecordRpBadge, calcArtworkEntryRaw, calcProblemEntryRaw, canStandardProblemScoreRp,
    isChallengePartialEligibleProblem, roundRpChange, type RecordRpBadgeInfo,
} from 'hydrooj/src/lib/rpMath';
import * as contest from 'hydrooj/src/model/contest';
import {
    RecordDetailConnectionHandler,
    RecordDetailHandler,
} from 'hydrooj/src/handler/record';
import {
    applyRecordListVisibilityFilter,
    canViewPracticeRecordDetail,
    canViewRecordSourceCode,
} from './recordAccess';
import {
    canManageGroups, DtojDataHandler, dropEarlierRoutes, getTurtleArtwork,
    HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES, HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT,
    HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES, HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS,
    homeworkAiSubmission, homeworkReviewAttachmentLimitError, homeworkReviewStatement,
    isPythonArtworkProblem, listTurtleArtworksForProblem, listTurtleArtworksForRecordList,
    managesAllGroups, normalizeHomeworkReviewAnswers, onPythonArtworkApproved, onPythonArtworkPartial, parseHomeworkReviewConfig,
    queryString, requestHomeworkAiFeedback, reviewTurtleArtwork, sanitizeHomeworkAttachmentFilename,
    studentNotesForUsers, suggestArtworkReview, truncateUtf8,
} from 'dtoj-ui';
import type { HomeworkReviewAttachment } from 'dtoj-ui';
import {
    buildRecordNoteAiPrompt, canDeleteRecordNote, canTeacherAnnotateStudent, canViewRecordNotes,
    isAnnotatableRecord, isAnnotatableRecordOrigin, isExcludedRecordContest,
    isPreviewableImageFilename,
} from './recordNoteRules';
import {
    countRecordNotesByRids, createRecordNote, deleteRecordNote, getRecordNote,
    listRecordNotes, notifyRecordNoteCreated, resolveManagedStudentScope,
} from './recordNotes';
import {
    enqueuePracticeWechatDigest, startPracticeWechatDigestWorker,
} from './practiceWechatDigest';
import {
    buildCaseFileUrlMap, buildCaseLabelMap, buildDtojRecordDetailView,
    canViewProblemTestdataFiles, dedupeTestCases, recordStatusTone,
} from './dtojRecordDetail';
import { getRecordDiamondDrop } from '../dtoj-diamond/store';
import { DIAMOND_SVG_ICON } from '../dtoj-diamond/catalog';

function memoryText(kb: number) {
    let s = kb * 1024;
    const unit = 1024;
    const names = ['Bytes', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
    for (const name of names) {
        if (s < unit) return `${Math.round(s * 10) / 10} ${name}`;
        s /= unit;
    }
    return `${Math.round(s * unit)} ${names[names.length - 1]}`;
}

function recordStatusLabel(status: number) {
    const short = STATUS_SHORT_TEXTS[status as STATUS];
    if (short) return short;
    return STATUS_TEXTS[status as STATUS] || '';
}

function langChoices() {
    const langs = SettingModel.langs;
    const prefixes = new Set(
        Object.keys(langs).filter((key) => key.includes('.')).map((key) => key.split('.')[0]),
    );
    const choices = [];
    for (const key of Object.keys(langs)) {
        if (prefixes.has(key) || langs[key].hidden || langs[key].disabled) continue;
        choices.push({ id: key, display: langs[key].display });
    }
    return choices;
}

function canReadTurtleArtworkCodes(user: any, pdoc: any) {
    return canViewAllDomainRecords(user)
        || user.hasPerm(PERM.PERM_READ_RECORD_CODE)
        || user.hasPriv(PRIV.PRIV_READ_RECORD_CODE)
        || user.hasPerm(PERM.PERM_EDIT_PROBLEM)
        || user.own(pdoc, PERM.PERM_EDIT_PROBLEM_SELF);
}

function turtleArtworkOutcomeLabel(outcome: string) {
    if (outcome === 'accepted') return '老师已确认';
    if (outcome === 'partial') return '基础达标·冲满贯';
    if (outcome === 'revise') return '需要修改';
    if (outcome === 'pending') return '等待老师确认';
    return '已保存';
}

function turtleArtworkRunLabel(status: string) {
    if (status === 'not_run') return '尚未运行';
    if (status === 'accepted') return '通过';
    if (status === 'completed') return '绘图完成';
    if (status === 'timeout') return '运行超时';
    if (status === 'stopped') return '已停止';
    return '运行失败';
}

function isTeachArtworkProblem(pdoc: { tag?: string[] } | null | undefined) {
    const tags = pdoc?.tag || [];
    return (tags.includes('Python作品题') || tags.includes('教学题')) && !tags.includes('Turtle作品');
}

const submissionSourceLabels = {
    problem: '题库',
    homework: '作业',
    contest: '比赛',
    training: '训练课程',
    classroom: '课堂练习',
};

const submissionSourceLists = {
    problem: 'dtoj_problems',
    homework: 'homework_main',
    contest: 'contest_main',
    training: 'training_main',
    classroom: 'homework_main',
} as const;

async function teachPretestStatus(domainId: string, rows: { _id: any, uid: number, pid: number, code?: string }[]) {
    const map = new Map<string, number>();
    if (!rows.length) return map;
    const records = await RecordModel.getMulti(domainId, {
        pid: { $in: [...new Set(rows.map((row) => row.pid))] },
        uid: { $in: [...new Set(rows.map((row) => row.uid))] },
        contest: RecordModel.RECORD_PRETEST,
    }).sort({ _id: -1 }).limit(4000).project({ pid: 1, uid: 1, code: 1, status: 1 }).toArray();
    for (const row of rows) {
        const code = String(row.code || '').replace(/\r\n/g, '\n').trim();
        const hit = records.find((record) => record.pid === row.pid && record.uid === row.uid
            && String(record.code || '').replace(/\r\n/g, '\n').trim() === code);
        if (hit && typeof hit.status === 'number') map.set(String(row._id), hit.status);
    }
    return map;
}

function teachRunLabel(status: number) {
    if (status === STATUS.STATUS_ACCEPTED) return '通过';
    return STATUS_TEXTS[status] || '未通过';
}

class DtojRecordHandler extends DtojDataHandler {
    @param('page', Types.PositiveInt, true)
    @param('pid', Types.ProblemId, true)
    @param('uidOrName', Types.UidOrName, true)
    @param('lang', Types.String, true)
    @param('status', Types.Int, true)
    @param('source', Types.String, true)
    @param('fullStatus', Types.Boolean, true)
    @param('tid', Types.ObjectId, true)
    @param('trid', Types.ObjectId, true)
    @param('tab', Types.String, true)
    async get(
        domainId: string, page = 1, pid?: string | number,
        uidOrName?: string, lang?: string, status?: number, source?: string,
        fullStatus = false, tid?: ObjectId, trid?: ObjectId, tab = '',
    ) {
        const pageSize = 50;
        const tabbed = !pid && !tid && !trid && !fullStatus;
        const activeTab = tabbed && (tab === 'python' || tab === 'scratch') ? tab : 'programming';
        const offset = (page - 1) * pageSize;
        const q: any = {};
        let invalid = false;
        if (uidOrName) {
            const udoc = await UserModel.getById(domainId, +uidOrName)
                || await UserModel.getByUname(domainId, uidOrName)
                || await UserModel.getByEmail(domainId, uidOrName);
            if (udoc) q.uid = udoc._id;
            else invalid = true;
        }
        let pdocForView: Awaited<ReturnType<typeof ProblemModel.get>> | null = null;
        const canViewAllRecords = canViewAllDomainRecords(this.user);
        if (pid) {
            pdocForView = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_LIST);
            if (pdocForView) q.pid = pdocForView.docId;
            else invalid = true;
        }
        const problemRecordList = !!pdocForView && !invalid;
        if (tid && trid) throw new NotFoundError('Turtle artwork context');
        let canManageArtworkContext = false;
        if (tid && pdocForView) {
            const homework = await ContestModel.get(domainId, tid);
            if (!homework || homework.rule !== 'homework' || !homework.pids.includes(pdocForView.docId)) {
                throw new NotFoundError('Homework problem');
            }
            canManageArtworkContext = this.user.own(homework)
                || this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK);
            const attendance = await ContestModel.getStatus(domainId, tid, this.user._id);
            if (!canManageArtworkContext && !attendance?.attend) throw new ForbiddenError(PERM.PERM_VIEW_HOMEWORK);
        }
        if (trid && pdocForView) {
            const training = await TrainingModel.get(domainId, trid);
            if (!training || !TrainingModel.getPids(training.dag || []).includes(pdocForView.docId)) {
                throw new NotFoundError('Training problem');
            }
            canManageArtworkContext = training.owner === this.user._id
                || this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
            const enrollment = await TrainingModel.getStatus(domainId, trid, this.user._id);
            if (!canManageArtworkContext && !enrollment?.enroll) throw new ForbiddenError(PERM.PERM_VIEW_TRAINING);
        }
        if (!canViewAllRecords) {
            if (problemRecordList) {
                // 学生从已授权的作业/训练入口进入时，只列自己的普通评测记录；
                // 上面的出勤/报名校验已经授权了该上下文，不要求其另有全题记录权限。
                if (tid || trid) {
                    if (!canManageArtworkContext) q.uid = this.user._id;
                } else this.checkPerm(PERM.PERM_VIEW_PROBLEM);
            } else if (q.uid !== undefined && q.uid !== this.user._id) {
                this.checkPerm(PERM.PERM_VIEW_RECORD);
            } else {
                q.uid = this.user._id;
            }
        }
        if (lang) q.lang = lang;
        if (typeof status === 'number') q.status = status;
        // 来源：practice=题库练习，contest=作业/比赛，空=全部。
        // 题目默认列表包含公开练习和本人提交；题目右侧抽屉（fullStatus）默认仅展示本人全部提交。
        const src = applyRecordListVisibilityFilter({
            q,
            source,
            canViewAllRecords,
            problemRecordList,
            fullStatus,
            hasContext: !!(tid || trid),
            hasUserProfile: this.user.hasPriv(PRIV.PRIV_USER_PROFILE),
            viewerUid: this.user._id,
            excludedContests: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE],
        });
        const artworkIds = (await ProblemModel.getMulti(domainId, {
            tag: { $in: ['Python作品题', '教学题', 'Turtle作品'] },
        }).project({ docId: 1 }).toArray()).map((doc) => doc.docId);
        const artworkOnly = typeof q.pid === 'number' && artworkIds.includes(q.pid);
        if (!artworkOnly && artworkIds.length && q.pid == null) q.pid = { $nin: artworkIds };
        const projection: Record<string, 1> = {};
        for (const key of RecordModel.PROJECTION_LIST) projection[key] = 1;
        const [rdocs, rpcount] = invalid || artworkOnly || activeTab !== 'programming'
            ? [[], 0]
            : tabbed
                ? await db.paginate(RecordModel.getMulti(domainId, q).sort('_id', -1).project(projection), page, pageSize)
                : await this.paginate(RecordModel.getMulti(domainId, q).sort('_id', -1).project(projection), page, 'record');
        const canViewHidden = this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id;
        const contextIds = fullStatus ? [] : rdocs
            .filter((row) => row.contest && (!row.submissionOrigin
                || row.submissionOrigin === 'homework' || row.submissionOrigin === 'contest')
                && !RecordModel.RECORD_PRETEST.equals(row.contest) && !RecordModel.RECORD_GENERATE.equals(row.contest))
            .map((row) => row.contest);
        const [udict, pdict, studentNotes, contexts, noteCountByRid, managedScope] = await Promise.all([
            UserModel.getList(domainId, rdocs.map((rdoc) => rdoc.uid)),
            this.user.hasPerm(PERM.PERM_VIEW_PROBLEM)
                ? ProblemModel.getList(domainId, rdocs.map((rdoc) => rdoc.pid), canViewHidden, false, [...ProblemModel.PROJECTION_LIST, 'config'])
                : {},
            canViewAllRecords ? studentNotesForUsers(domainId, rdocs.map((rdoc) => rdoc.uid)) : {},
            contextIds.length
                ? ContestModel.getMulti(domainId, { docId: { $in: contextIds } }).project({ docId: 1, rule: 1 }).toArray()
                : [],
            fullStatus || !rdocs.length
                ? Promise.resolve(new Map<string, number>())
                : countRecordNotesByRids(domainId, rdocs.map((rdoc) => rdoc._id)),
            fullStatus || !rdocs.length
                ? Promise.resolve(null)
                : resolveManagedStudentScope(domainId, this.user),
        ]);
        const contextRules = new Map(contexts.map((doc) => [String(doc.docId), doc.rule]));
        const scoredPairMap = new Map<string, { uid: number, pid: number }>();
        let maxPageRid: ObjectId | null = null;
        if (!fullStatus) {
            for (const rdoc of rdocs) {
                if (rdoc.contest && (RecordModel.RECORD_PRETEST.equals(rdoc.contest) || RecordModel.RECORD_GENERATE.equals(rdoc.contest))) {
                    continue;
                }
                const pdoc = pdict[rdoc.pid];
                if (!pdoc || !pdoc.title || pdoc.title === '*' || pdoc.hidden || rdoc.uid === pdoc.owner) continue;
                if (!canStandardProblemScoreRp(pdoc)) continue;
                const sc = typeof rdoc.score === 'number'
                    ? rdoc.score
                    : (rdoc.status === STATUS.STATUS_ACCEPTED ? 100 : 0);
                if (calcProblemEntryRaw(pdoc, sc) <= 0) continue;
                const key = `${rdoc.uid}:${rdoc.pid}`;
                if (!scoredPairMap.has(key)) scoredPairMap.set(key, { uid: rdoc.uid, pid: rdoc.pid });
                if (!maxPageRid || rdoc._id.toHexString() > maxPageRid.toHexString()) maxPageRid = rdoc._id;
            }
        }
        const rpBadgeByRid = new Map<string, RecordRpBadgeInfo>();
        if (scoredPairMap.size && maxPageRid) {
            const histRecords = await db.collection('record').find({
                domainId,
                _id: { $lte: maxPageRid },
                score: { $gt: 0 },
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
                $or: [...scoredPairMap.values()],
            }).project<{ _id: ObjectId; uid: number; pid: number; score?: number; status?: number }>({
                _id: 1, uid: 1, pid: 1, score: 1, status: 1,
            }).sort({ _id: 1 }).toArray();
            const bestRawByPair = new Map<string, number>();
            for (const hr of histRecords) {
                const pdoc = pdict[hr.pid];
                if (!pdoc || pdoc.hidden || hr.uid === pdoc.owner || !canStandardProblemScoreRp(pdoc)) continue;
                const sc = typeof hr.score === 'number'
                    ? hr.score
                    : (hr.status === STATUS.STATUS_ACCEPTED ? 100 : 0);
                const curRaw = calcProblemEntryRaw(pdoc, sc);
                if (curRaw <= 0) continue;
                const pairKey = `${hr.uid}:${hr.pid}`;
                const prevRaw = bestRawByPair.get(pairKey) || 0;
                if (curRaw > prevRaw + 1e-9) {
                    const badge = buildRecordRpBadge(pdoc, prevRaw, curRaw, 'standard');
                    if (badge) rpBadgeByRid.set(hr._id.toHexString(), badge);
                    bestRawByPair.set(pairKey, curRaw);
                }
            }
        }
        const running = new Set([STATUS.STATUS_JUDGING, STATUS.STATUS_COMPILING, STATUS.STATUS_FETCHED]);
        const records = rdocs.map((rdoc) => {
            const pdoc = pdict[rdoc.pid];
            const visible = pdoc && pdoc.title && pdoc.title !== '*';
            const rpBadge = visible ? (rpBadgeByRid.get(rdoc._id.toHexString()) || null) : null;
            const rpGain = rpBadge ? rpBadge.gain : null;
            const udoc = udict[rdoc.uid];
            const rule = contextRules.get(String(rdoc.contest));
            const origin = rdoc.submissionOrigin || (rdoc.contest
                ? rule && (rule === 'homework' ? 'homework' : 'contest')
                : 'problem');
            let sourceUrl = origin ? this.url(submissionSourceLists[origin]) : '';
            if (origin === 'problem' && visible) {
                sourceUrl = this.url('problem_detail', { pid: pdoc.pid || pdoc.docId });
            } else if (origin === 'classroom' && rdoc.submissionClassroomId) {
                sourceUrl = this.url('dtoj_classroom_lesson', { id: rdoc.submissionClassroomId });
            } else if (origin === 'training' && rdoc.submissionTrainingId) {
                sourceUrl = this.url('dtoj_training_detail', { tid: rdoc.submissionTrainingId });
            } else if (rule && rdoc.contest && origin === (rule === 'homework' ? 'homework' : 'contest')) {
                sourceUrl = this.url(rule === 'homework' ? 'homework_detail' : 'contest_detail', { tid: rdoc.contest });
            }
            const rawNoteCount = noteCountByRid.get(rdoc._id.toHexString()) || 0;
            const noteCount = rawNoteCount > 0
                && isAnnotatableRecordOrigin(origin)
                && canViewRecordNotes(this.user._id, rdoc.uid, managedScope)
                ? rawNoteCount
                : 0;
            return {
                id: rdoc._id,
                statusKey: recordStatusLabel(rdoc.status),
                code: recordStatusTone(rdoc.status),
                progress: running.has(rdoc.status) && typeof rdoc.progress === 'number' ? rdoc.progress : null,
                rpGain,
                rpBadge,
                noteCount,
                score: typeof rdoc.score === 'number' ? rdoc.score : '—',
                time: rdoc.time ? `${Math.round(rdoc.time)}ms` : '—',
                memory: rdoc.memory ? memoryText(rdoc.memory) : '—',
                lang: SettingModel.langs[rdoc.lang]?.display || rdoc.lang || '—',
                source: origin ? submissionSourceLabels[origin] : '—',
                sourceUrl,
                problem: visible ? pdoc.title : '*',
                problemLink: visible ? (pdoc.pid || pdoc.docId) : '',
                user: udoc?.uname || '—',
                userNote: studentNotes[rdoc.uid] || '',
                uid: rdoc.uid,
                submittedAt: rdoc._id,
            };
        });
        const isTurtleProblem = isPythonArtworkProblem(pdocForView);
        const canViewAllArtworkCodes = isTurtleProblem
            && (canManageArtworkContext || canReadTurtleArtworkCodes(this.user, pdocForView));
        const artworkUids = canViewAllArtworkCodes
            ? (uidOrName ? (typeof q.uid === 'number' ? [q.uid] : []) : undefined)
            : (q.uid === undefined || q.uid === this.user._id ? [this.user._id] : []);
        let artworkRows: any[] = [];
        let artworkTotal = 0;
        let showTurtleArtworkList = activeTab === 'python' || (problemRecordList && isTurtleProblem);
        let scratchSubmissionRows: any[] = [];
        let scratchSubmissionTotal = 0;
        let showScratchSubmissionList = false;
        if (isTurtleProblem && !invalid && (!artworkUids || artworkUids.length)) {
            const submissions = await listTurtleArtworksForProblem(domainId, pdocForView.docId, {
                uids: artworkUids,
                ...(tid ? { contextType: 'homework' as const, contextId: tid } : {}),
                ...(trid ? { contextType: 'training' as const, contextId: trid } : {}),
            });
            const artworkUsers = await UserModel.getList(domainId, submissions.map((row) => row.uid));
            artworkTotal = submissions.length;
            showTurtleArtworkList = true;
            const teachRows = isTeachArtworkProblem(pdocForView) ? submissions : [];
            const pretestStatus = await teachPretestStatus(domainId, teachRows);
            const reviewedUids = [...new Set(submissions
                .filter((row) => (row.outcome === 'accepted' || row.outcome === 'partial') && !pdocForView.hidden && row.uid !== pdocForView.owner)
                .map((row) => row.uid))];
            const pythonBadgeBySid = new Map<string, RecordRpBadgeInfo>();
            if (reviewedUids.length) {
                const histArt = await db.collection('dtoj_turtle_artwork').find({
                    domainId,
                    pid: pdocForView.docId,
                    outcome: { $in: ['accepted', 'partial'] },
                    uid: { $in: reviewedUids },
                }).project<{ _id: ObjectId; uid: number; outcome: string }>({ _id: 1, uid: 1, outcome: 1 }).sort({ _id: 1 }).toArray();
                const bestByUid = new Map<number, number>();
                for (const item of histArt) {
                    const curRaw = calcArtworkEntryRaw(pdocForView, item.outcome === 'accepted' ? 'approved' : 'partial');
                    const prevRaw = bestByUid.get(item.uid) || 0;
                    if (curRaw > prevRaw + 1e-9) {
                        const badge = buildRecordRpBadge(pdocForView, prevRaw, curRaw, 'artwork');
                        if (badge) pythonBadgeBySid.set(item._id.toHexString(), badge);
                        bestByUid.set(item.uid, curRaw);
                    }
                }
            }
            artworkRows = submissions.map((row) => {
                const origin = row.contextType || (row.tid ? 'homework' : 'problem');
                const contextId = row.contextId || row.tid;
                const sourceUrl = origin === 'problem'
                    ? this.url('problem_detail', { pid: pdocForView.pid || pdocForView.docId })
                    : contextId
                        ? this.url(origin === 'homework' ? 'homework_detail' : 'dtoj_training_detail', { tid: contextId })
                        : this.url(submissionSourceLists[origin]);
                const rpBadge = pythonBadgeBySid.get(row._id.toHexString()) || null;
                const rpGain = rpBadge ? rpBadge.gain : null;
                return {
                    id: row._id,
                    uid: row.uid,
                    user: artworkUsers[row.uid]?.uname || '—',
                    outcome: turtleArtworkOutcomeLabel(row.outcome || 'saved'),
                    rpGain,
                    rpBadge,
                    runStatus: pretestStatus.has(String(row._id))
                        ? teachRunLabel(pretestStatus.get(String(row._id)))
                        : turtleArtworkRunLabel(row.runStatus),
                    version: row.version,
                    submittedAt: row.createdAt || row._id,
                    problem: pdocForView.title,
                    source: submissionSourceLabels[origin],
                    sourceUrl,
                    link: this.url('turtle_artwork_record', {
                        pid: pdocForView.docId,
                        sid: row._id,
                        query: { ...(tid ? { tid } : {}), ...(trid ? { trid } : {}) },
                    }),
                };
            });
        } else if (activeTab === 'python' && !invalid) {
            // Turtle 作品保存在独立集合，不会出现在 Hydro 的自动评测记录集合中。
            // 普通评测记录页按当前提交者/题目/来源筛选后，另列最近保存的作品。
            const selectedPid = isTurtleProblem ? pdocForView.docId : undefined;
            if (!pdocForView || isTurtleProblem) {
                const result = await listTurtleArtworksForRecordList(domainId, {
                    uid: typeof q.uid === 'number' ? q.uid : undefined,
                    pid: selectedPid,
                    source: src === 'practice' || src === 'contest' ? src : undefined,
                    limit: pageSize,
                    offset,
                });
                const submissions = result.rows;
                artworkTotal = result.total;
                showTurtleArtworkList = true;
                if (submissions.length) {
                    const pids = [...new Set(submissions.map((row) => row.pid))];
                    const homeworkIds = [...new Map(submissions
                        .filter((row) => (row.contextType || (row.tid ? 'homework' : 'problem')) === 'homework')
                        .map((row) => row.contextId || row.tid)
                        .filter(Boolean)
                        .map((id: any) => [id.toHexString(), id])).values()];
                    const trainingIds = [...new Map(submissions
                        .filter((row) => row.contextType === 'training' && row.contextId)
                        .map((row) => row.contextId!)
                        .map((id: any) => [id.toHexString(), id])).values()];
                    const [artworkUsers, artworkProblems, homeworks, trainings] = await Promise.all([
                        UserModel.getList(domainId, submissions.map((row) => row.uid)),
                        this.user.hasPerm(PERM.PERM_VIEW_PROBLEM)
                            ? ProblemModel.getList(domainId, pids, canViewHidden, false, [...ProblemModel.PROJECTION_LIST, 'config'])
                            : {},
                        homeworkIds.length
                            ? ContestModel.getMulti(domainId, { docId: { $in: homeworkIds } }).toArray()
                            : [],
                        trainingIds.length
                            ? TrainingModel.getMulti(domainId, { docId: { $in: trainingIds } }).toArray()
                            : [],
                    ]);
                    const homeworkById = new Map<string, any>(homeworks.map((doc: any) => [doc.docId.toHexString(), doc] as const));
                    const trainingById = new Map<string, any>(trainings.map((doc: any) => [doc.docId.toHexString(), doc] as const));
                    const teachPids = new Set(Object.values(artworkProblems as Record<number, any>)
                        .filter((pdoc: any) => isTeachArtworkProblem(pdoc))
                        .map((pdoc: any) => pdoc.docId));
                    const pythonReviewPairMap = new Map<string, { uid: number; pid: number }>();
                    for (const row of submissions) {
                        if (row.outcome !== 'accepted' && row.outcome !== 'partial') continue;
                        const pdoc = (artworkProblems as Record<number, any>)[row.pid];
                        if (!pdoc || !pdoc.title || pdoc.title === '*' || pdoc.hidden || row.uid === pdoc.owner) continue;
                        const key = `${row.uid}:${row.pid}`;
                        if (!pythonReviewPairMap.has(key)) pythonReviewPairMap.set(key, { uid: row.uid, pid: row.pid });
                    }
                    const [pretestStatus, histPythonArt] = await Promise.all([
                        teachPretestStatus(domainId, submissions.filter((row) => teachPids.has(row.pid))),
                        pythonReviewPairMap.size
                            ? db.collection('dtoj_turtle_artwork').find({
                                domainId,
                                outcome: { $in: ['accepted', 'partial'] },
                                $or: [...pythonReviewPairMap.values()],
                            }).project<{ _id: ObjectId; uid: number; pid: number; outcome: string }>({
                                _id: 1, uid: 1, pid: 1, outcome: 1,
                            }).sort({ _id: 1 }).toArray()
                            : Promise.resolve([]),
                    ]);
                    const pythonBadgeBySid = new Map<string, RecordRpBadgeInfo>();
                    const bestPythonByPair = new Map<string, number>();
                    for (const item of histPythonArt) {
                        const pdoc = (artworkProblems as Record<number, any>)[item.pid];
                        if (!pdoc || pdoc.hidden || item.uid === pdoc.owner) continue;
                        const curRaw = calcArtworkEntryRaw(pdoc, item.outcome === 'accepted' ? 'approved' : 'partial');
                        const pairKey = `${item.uid}:${item.pid}`;
                        const prevRaw = bestPythonByPair.get(pairKey) || 0;
                        if (curRaw > prevRaw + 1e-9) {
                            const badge = buildRecordRpBadge(pdoc, prevRaw, curRaw, 'artwork');
                            if (badge) pythonBadgeBySid.set(item._id.toHexString(), badge);
                            bestPythonByPair.set(pairKey, curRaw);
                        }
                    }
                    artworkRows = submissions.map((row) => {
                        const pdoc = (artworkProblems as Record<number, any>)[row.pid];
                        const contextType = row.contextType || (row.tid ? 'homework' : 'problem');
                        const contextId = row.contextId || row.tid;
                        const context = contextId
                            ? (contextType === 'homework'
                                ? homeworkById.get(contextId.toHexString())
                                : contextType === 'training'
                                    ? trainingById.get(contextId.toHexString())
                                    : undefined)
                            : undefined;
                        const canManageContext = contextType === 'homework'
                            ? !!context && (this.user.own(context) || this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK))
                            : contextType === 'training'
                                ? !!context && (context.owner === this.user._id || this.user.hasPerm(PERM.PERM_EDIT_TRAINING))
                                : false;
                        const canOpen = row.uid === this.user._id
                            || canManageContext
                            || (!!pdoc && canReadTurtleArtworkCodes(this.user, pdoc));
                        const visible = pdoc?.title && pdoc.title !== '*';
                        const rpBadge = visible ? (pythonBadgeBySid.get(row._id.toHexString()) || null) : null;
                        const rpGain = rpBadge ? rpBadge.gain : null;
                        let sourceUrl = this.url(submissionSourceLists[contextType]);
                        if (contextType === 'problem' && visible) {
                            sourceUrl = this.url('problem_detail', { pid: pdoc.pid || pdoc.docId });
                        } else if (contextType === 'homework' && context?.rule === 'homework') {
                            sourceUrl = this.url('homework_detail', { tid: context.docId });
                        } else if (contextType === 'training' && context) {
                            sourceUrl = this.url('dtoj_training_detail', { tid: context.docId });
                        }
                        return {
                            id: row._id,
                            uid: row.uid,
                            user: artworkUsers[row.uid]?.uname || '—',
                            outcome: turtleArtworkOutcomeLabel(row.outcome || 'saved'),
                            rpGain,
                            rpBadge,
                            runStatus: pretestStatus.has(String(row._id))
                                ? teachRunLabel(pretestStatus.get(String(row._id)))
                                : turtleArtworkRunLabel(row.runStatus),
                            version: row.version,
                            submittedAt: row.createdAt || row._id,
                            problem: visible ? pdoc.title : '不可见题目',
                            problemLink: visible ? (pdoc.pid || pdoc.docId) : '',
                            source: submissionSourceLabels[contextType],
                            sourceUrl,
                            link: canOpen ? this.url('turtle_artwork_record', { pid: row.pid, sid: row._id }) : '',
                        };
                    });
                }
            }
        }
        const canViewAllScratchSubmissions = this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
        const includeScratch = !invalid && !fullStatus && (activeTab === 'scratch' || (!tabbed && !!pdocForView));
        const canListScratch = canViewAllScratchSubmissions || q.uid === undefined || q.uid === this.user._id;
        const scratchOwner = canViewAllScratchSubmissions ? q.uid : this.user._id;
        const scratchScope = { domainId, ...(typeof scratchOwner === 'number' ? { uid: scratchOwner } : {}) };
        const lessonSubmissions = db.collection<any>('dtoj_scratch_submission' as any);
        const problemSubmissions = db.collection('dtoj_scratch_problem_submission');
        const lessonFilter = includeScratch && canListScratch && !pdocForView && src !== 'practice'
            ? { ...scratchScope, status: { $in: ['submitted', 'approved', 'revise', 'superseded'] } }
            : null;
        const workProblems = includeScratch && canListScratch && !tid && !trid && src !== 'contest'
            && this.user.hasPriv(PRIV.PRIV_USER_PROFILE) && this.user.hasPerm(PERM.PERM_VIEW_PROBLEM)
            ? pdocForView ? [pdocForView] : await ProblemModel.getMulti(domainId, { tag: 'Scratch作品题' }).toArray()
            : [];
        const visibleWorks = new Map(workProblems.filter((doc) => doc.tag?.includes('Scratch')
            && doc.tag.includes('Scratch作品题')
            && (!doc.hidden || this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN))
            && ProblemModel.canViewBy(doc, this.user)).map((doc) => [doc.docId, doc]));
        const problemFilter = visibleWorks.size
            ? { ...scratchScope, pid: { $in: [...visibleWorks.keys()] }, status: { $in: ['submitted', 'approved', 'revise'] } }
            : null;
        showScratchSubmissionList = activeTab === 'scratch' || !!problemFilter;
        if (lessonFilter || problemFilter) {
            const collection = lessonFilter ? lessonSubmissions : problemSubmissions;
            const limit = tabbed ? pageSize : 100;
            const [rows, lessonCount, problemCount] = await Promise.all([
                collection.aggregate([
                    { $match: lessonFilter || problemFilter },
                    { $set: { lessonSubmission: !!lessonFilter } },
                    ...(lessonFilter && problemFilter ? [{
                        $unionWith: {
                            coll: 'dtoj_scratch_problem_submission',
                            pipeline: [{ $match: problemFilter }, { $set: { lessonSubmission: false } }],
                        },
                    }] : []),
                    { $set: { submittedAt: { $ifNull: ['$createdAt', { $toDate: '$_id' }] } } },
                    { $sort: { submittedAt: -1, _id: -1, lessonSubmission: 1 } },
                    { $skip: tabbed ? offset : 0 },
                    { $limit: limit },
                ]).toArray(),
                lessonFilter ? lessonSubmissions.countDocuments(lessonFilter) : 0,
                problemFilter ? problemSubmissions.countDocuments(problemFilter) : 0,
            ]);
            scratchSubmissionTotal = lessonCount + problemCount;
            const submissions = rows.filter((row) => row.lessonSubmission);
            if (submissions.length) {
                const tids = [...new Map(submissions.map((row: any) => [row.tid.toHexString(), row.tid])).values()];
                const lessonIds = [...new Map(submissions.map((row: any) => [row.lessonId.toHexString(), row.lessonId])).values()];
                const uids = [...new Set(submissions.map((row: any) => row.uid))];
                const [scratchTrainings, scratchLessons, scratchUsers] = await Promise.all([
                    TrainingModel.getMulti(domainId, { docId: { $in: tids } }).toArray(),
                    db.collection<any>('dtoj_scratch_lesson' as any)
                        .find({ domainId, _id: { $in: lessonIds } })
                        .project({ _id: 1, tid: 1, title: 1 }).toArray(),
                    UserModel.getList(domainId, uids),
                ]);
                const trainingById = new Map<string, any>(scratchTrainings.map((doc: any) => [doc.docId.toHexString(), doc]));
                const lessonById = new Map<string, any>(scratchLessons.map((doc: any) => [doc._id.toHexString(), doc]));
                scratchSubmissionRows = submissions.map((row: any) => {
                    const training = trainingById.get(row.tid.toHexString());
                    const lesson = lessonById.get(row.lessonId.toHexString());
                    const canOpen = row.uid === this.user._id || canViewAllScratchSubmissions;
                    const statusText = row.status === 'approved' ? '老师已确认'
                        : row.status === 'revise' ? '需要修改'
                            : row.status === 'superseded' ? '已被新版本替代' : '等待老师确认';
                    return {
                        user: scratchUsers[row.uid]?.uname || '—',
                        course: training?.title || 'Scratch课程',
                        courseUrl: training ? this.url('dtoj_scratch_course', { tid: row.tid }) : '',
                        lesson: lesson?.title || '课时',
                        lessonUrl: (training && lesson)
                            ? this.url('dtoj_scratch_lesson', { tid: row.tid, lessonId: row.lessonId }) : '',
                        status: statusText,
                        source: submissionSourceLabels.training,
                        sourceUrl: training
                            ? this.url('dtoj_scratch_course', { tid: row.tid }) : this.url('training_main'),
                        version: row.version,
                        submittedAt: row.createdAt || row._id,
                        previewUrl: canOpen && row.projectPath ? this.url('dtoj_scratch_submission_preview', {
                            tid: row.tid, lessonId: row.lessonId, sid: row._id,
                        }) : '',
                        projectUrl: canOpen && row.projectPath ? this.url('dtoj_scratch_file', {
                            tid: row.tid, lessonId: row.lessonId, sid: row._id, kind: 'project',
                        }) : '',
                        reviewUrl: canViewAllScratchSubmissions && row.status === 'submitted'
                            ? this.url('dtoj_scratch_review_item', { tid: row.tid, lessonId: row.lessonId, sid: row._id }) : '',
                    };
                });
            }
            const problemRows = rows.filter((row) => !row.lessonSubmission);
            const scratchReviewPairMap = new Map<string, { uid: number; pid: number }>();
            for (const row of problemRows) {
                if (row.status !== 'approved' && row.status !== 'partial') continue;
                const pdoc = visibleWorks.get(row.pid);
                if (!pdoc || pdoc.hidden || row.uid === pdoc.owner) continue;
                const key = `${row.uid}:${row.pid}`;
                if (!scratchReviewPairMap.has(key)) scratchReviewPairMap.set(key, { uid: row.uid, pid: row.pid });
            }
            const [users, histScratch] = await Promise.all([
                UserModel.getList(domainId, [...new Set(problemRows.map((row) => row.uid))]),
                scratchReviewPairMap.size
                    ? problemSubmissions.find({
                        domainId,
                        status: { $in: ['approved', 'partial'] },
                        $or: [...scratchReviewPairMap.values()],
                    }).project<{ _id: ObjectId; uid: number; pid: number; status: string }>({
                        _id: 1, uid: 1, pid: 1, status: 1,
                    }).sort({ _id: 1 }).toArray()
                    : Promise.resolve([]),
            ]);
            const scratchBadgeBySid = new Map<string, RecordRpBadgeInfo>();
            const bestScratchByPair = new Map<string, number>();
            for (const item of histScratch) {
                const pdoc = visibleWorks.get(item.pid);
                if (!pdoc || pdoc.hidden || item.uid === pdoc.owner) continue;
                const curRaw = calcArtworkEntryRaw(pdoc, item.status === 'approved' ? 'approved' : 'partial');
                const pairKey = `${item.uid}:${item.pid}`;
                const prevRaw = bestScratchByPair.get(pairKey) || 0;
                if (curRaw > prevRaw + 1e-9) {
                    const badge = buildRecordRpBadge(pdoc, prevRaw, curRaw, 'artwork');
                    if (badge) scratchBadgeBySid.set(item._id.toHexString(), badge);
                    bestScratchByPair.set(pairKey, curRaw);
                }
            }
            const lessonRows = scratchSubmissionRows[Symbol.iterator]();
            const workRows = problemRows.map((row) => {
                const pdoc = visibleWorks.get(row.pid);
                const rpBadge = scratchBadgeBySid.get(row._id.toHexString()) || null;
                const rpGain = rpBadge ? rpBadge.gain : null;
                return {
                    user: users[row.uid]?.uname || '—',
                    course: '—',
                    courseUrl: '',
                    lesson: pdoc?.title || 'Scratch作品题',
                    lessonUrl: this.url('problem_detail', { pid: row.pid }),
                    status: row.status === 'approved'
                        ? '老师已确认'
                        : row.status === 'partial'
                            ? '基础达标·冲满贯'
                            : (row.status === 'revise' ? '需要修改' : '等待老师确认'),
                    rpGain,
                    rpBadge,
                    source: submissionSourceLabels.problem,
                    sourceUrl: this.url('problem_detail', { pid: row.pid }),
                    submittedAt: row.submittedAt,
                    codeUrl: this.url('dtoj_scratch_problem_submission', { pid: row.pid, sid: row._id }),
                };
            })[Symbol.iterator]();
            scratchSubmissionRows = rows.map((row) => (row.lessonSubmission ? lessonRows : workRows).next().value);
        }
        if (fullStatus) {
            // Scratchpad 的“评测记录”面板使用 rdocs JSON 结构；作品是自定义记录，
            // 用独立 kind 标识，由面板行组件跳转到经过权限校验的作品详情。
            const panelRows = [
                ...rdocs.map((rdoc) => ({
                    _id: rdoc._id,
                    status: rdoc.status,
                    testCases: rdoc.testCases,
                    memory: rdoc.memory,
                    time: rdoc.time,
                    contest: rdoc.contest,
                })),
                ...artworkRows.slice(0, 10).map((row) => ({
                    _id: row.id,
                    kind: 'turtleArtwork',
                    outcome: row.outcome,
                    runStatus: row.runStatus,
                    version: row.version,
                    createdAt: row.submittedAt,
                    link: row.link,
                })),
            ].sort((a, b) => b._id.getTimestamp().getTime() - a._id.getTimestamp().getTime());
            this.response.body = { rdocs: panelRows };
            return;
        }
        this.view('dtoj_record', {
            tabbed,
            activeTab,
            problemRecordList,
            pdoc: pdocForView,
            records,
            isTurtleProblem,
            artworkRows,
            artworkTotal,
            showTurtleArtworkList,
            artworkRowsTruncated: !tabbed && artworkTotal > artworkRows.length,
            scratchSubmissionRows,
            scratchSubmissionTotal,
            showScratchSubmissionList,
            scratchSubmissionRowsTruncated: !tabbed && scratchSubmissionTotal > scratchSubmissionRows.length,
            langs: langChoices(),
            statuses: Object.entries(STATUS_TEXTS).map(([id]) => ({
                id,
                text: recordStatusLabel(Number(id)),
            })),
            uidOrName: uidOrName || '',
            pid: pid || '',
            lang: lang || '',
            status: typeof status === 'number' ? String(status) : '',
            tid: tid?.toHexString() || '',
            trid: trid?.toHexString() || '',
            page,
            pages: activeTab === 'python' ? Math.ceil(artworkTotal / pageSize)
                : activeTab === 'scratch' ? Math.ceil(scratchSubmissionTotal / pageSize) : rpcount,
            qs: queryString({
                uidOrName, pid, lang, status, source: src || undefined, tab: tabbed ? activeTab : undefined,
                tid: tid?.toHexString(), trid: trid?.toHexString(),
            }),
        });
    }
}

class DtojTurtleArtworkRecordHandler extends DtojDataHandler {
    noCheckPermView = true;

    @param('pid', Types.PositiveInt)
    @param('sid', Types.ObjectId)
    async get(domainId: string, pid: number, sid: ObjectId) {
        const [pdoc, submission] = await Promise.all([
            ProblemModel.get(domainId, pid),
            getTurtleArtwork(domainId, sid),
        ]);
        if (!pdoc || !submission || submission.pid !== pdoc.docId
            || !isPythonArtworkProblem(pdoc)) throw new NotFoundError('Turtle artwork');

        const isOwn = submission.uid === this.user._id;
        const contextType = submission.contextType || (submission.tid ? 'homework' : 'problem');
        let context: any;
        let canManageContext = false;
        if (contextType === 'homework') {
            const tid = submission.contextId || submission.tid;
            if (tid) {
                context = await ContestModel.get(domainId, tid);
                canManageContext = context?.rule === 'homework'
                    && (this.user.own(context) || this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK));
            }
        } else if (contextType === 'training' && submission.contextId) {
            context = await TrainingModel.get(domainId, submission.contextId);
            canManageContext = context?.owner === this.user._id || this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
        }
        const canViewCode = isOwn || canManageContext || canReadTurtleArtworkCodes(this.user, pdoc);
        if (!canViewCode) throw new ForbiddenError(PERM.PERM_READ_RECORD_CODE);
        if (contextType === 'homework' && context && !context.pids?.includes(pdoc.docId)) {
            throw new NotFoundError('Turtle artwork');
        }
        if (contextType === 'training' && context
            && !TrainingModel.getPids(context.dag || []).includes(pdoc.docId)) {
            throw new NotFoundError('Turtle artwork');
        }
        if (!isOwn && !canManageContext && !ProblemModel.canViewBy(pdoc, this.user)) {
            throw new ForbiddenError(PERM.PERM_VIEW_PROBLEM_HIDDEN);
        }
        const udoc = await UserModel.getById(domainId, submission.uid);
        let runStatus: typeof submission.runStatus | 'accepted' = submission.runStatus;
        if (isTeachArtworkProblem(pdoc)) {
            const pretestStatus = await teachPretestStatus(domainId, [submission]);
            const pretest = pretestStatus.get(String(submission._id));
            if (pretest != null) {
                runStatus = pretest === STATUS.STATUS_ACCEPTED ? 'accepted' : 'failed';
            }
        }
        let previewUrl = '';
        if (submission.previewPath && await StorageModel.getMeta(submission.previewPath)) {
            previewUrl = await StorageModel.signDownloadLink(
                submission.previewPath, `作品第${submission.version}版.png`, false, 'user',
            );
        }
        const contextId = submission.contextId || submission.tid;
        const canReviewArtwork = this.user.hasPriv(PRIV.PRIV_USER_PROFILE) && (
            this.user.hasPerm(PERM.PERM_EDIT_TRAINING)
            || this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK)
            || this.user.hasPerm(PERM.PERM_EDIT_PROBLEM)
            || this.user.own(pdoc)
            || canManageContext
        );
        const canPartialArtwork = isChallengePartialEligibleProblem(pdoc as any);
        this.view('dtoj_turtle_artwork_record', {
            pdoc,
            submission: { ...submission, runStatus },
            udoc,
            previewUrl,
            contextType,
            contextTitle: context?.title || '',
            canReviewArtwork,
            canPartialArtwork,
            partialRpPreview: canPartialArtwork ? roundRpChange(calcArtworkEntryRaw(pdoc as any, 'partial')) : 0,
            fullRpPreview: roundRpChange(calcArtworkEntryRaw(pdoc as any, 'approved')),
            reviewUrl: canReviewArtwork ? this.url('turtle_artwork_record', { pid: pdoc.docId, sid }) : '',
            returnUrl: this.url('record_main', {
                query: {
                    tab: 'python',
                    pid: pdoc.pid || pdoc.docId,
                    ...(contextType === 'homework' && contextId ? { tid: contextId } : {}),
                    ...(contextType === 'training' && submission.contextId ? { trid: submission.contextId } : {}),
                },
            }),
        });
    }

    @param('pid', Types.PositiveInt)
    @param('sid', Types.ObjectId)
    async postSuggest(domainId: string, pid: number, sid: ObjectId) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const [pdoc, submission] = await Promise.all([
            ProblemModel.get(domainId, pid),
            getTurtleArtwork(domainId, sid),
        ]);
        if (!pdoc || !submission || submission.pid !== pdoc.docId || !isPythonArtworkProblem(pdoc)) {
            throw new NotFoundError('Turtle artwork');
        }
        const canReview = this.user.hasPerm(PERM.PERM_EDIT_TRAINING)
            || this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK)
            || this.user.hasPerm(PERM.PERM_EDIT_PROBLEM)
            || this.user.own(pdoc);
        if (!canReview) throw new ForbiddenError(PERM.PERM_EDIT_TRAINING);
        await this.limitRate('suggest_artwork_review', 60, 8, '{{user}}');
        this.response.type = 'application/json';
        try {
            if (!submission.code?.trim()) throw new ValidationError('sid');
            this.response.body = {
                feedback: await suggestArtworkReview({
                    title: pdoc.title,
                    requirements: homeworkReviewStatement(pdoc.content),
                    language: 'Python',
                    material: submission.code,
                    runtime: [submission.runStatus, submission.runOutput, submission.runError].filter(Boolean).join('\n'),
                }),
            };
        } catch {
            this.response.status = 502;
            this.response.body = { error: '暂时无法生成 AI 批注草稿，请稍后重试。' };
        }
    }

    @param('pid', Types.PositiveInt)
    @param('sid', Types.ObjectId)
    @param('outcome', Types.String)
    @param('feedback', Types.String, true)
    async postReview(domainId: string, pid: number, sid: ObjectId, outcome: string, feedback = '') {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const [pdoc, submission] = await Promise.all([
            ProblemModel.get(domainId, pid),
            getTurtleArtwork(domainId, sid),
        ]);
        if (!pdoc || !submission || submission.pid !== pdoc.docId || !isPythonArtworkProblem(pdoc)) {
            throw new NotFoundError('Turtle artwork');
        }
        const canReview = this.user.hasPerm(PERM.PERM_EDIT_TRAINING)
            || this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK)
            || this.user.hasPerm(PERM.PERM_EDIT_PROBLEM)
            || this.user.own(pdoc);
        if (!canReview) throw new ForbiddenError(PERM.PERM_EDIT_TRAINING);
        const allowPartial = isChallengePartialEligibleProblem(pdoc as any);
        if (outcome !== 'accepted' && outcome !== 'revise' && !(outcome === 'partial' && allowPartial)) {
            throw new ValidationError('outcome');
        }
        const text = feedback.trim();
        if (text.length > HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS) {
            throw new ValidationError('feedback', null, `批改意见不能超过 ${HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS} 字。`);
        }
        if (outcome === 'revise' && !text) {
            throw new ValidationError('feedback', null, '要求修改时请填写修改意见。');
        }
        await reviewTurtleArtwork(domainId, sid, this.user._id, outcome as 'accepted' | 'partial' | 'revise', text);
        if (outcome === 'accepted') {
            await onPythonArtworkApproved(this, domainId, submission.uid, pdoc.docId, sid);
        } else if (outcome === 'partial') {
            await onPythonArtworkPartial(this, domainId, submission.uid, pdoc.docId, sid);
        } else if (submission.uid && submission.uid !== this.user._id) {
            try {
                await MessageModel.send(
                    this.user._id,
                    submission.uid,
                    JSON.stringify({
                        message: '你的 Python 作品「{0}」需要修改：{1}',
                        params: [String(pdoc.title || `P${pdoc.docId}`), text.slice(0, 120)],
                        url: this.url('turtle_artwork_record', { pid: pdoc.docId, sid }),
                    }),
                    MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
                );
            } catch {
                // 站内消息失败不阻塞批改主流程
            }
        }
        this.response.redirect = this.url('turtle_artwork_record', { pid: pdoc.docId, sid });
    }
}

class DtojRecordDetailHandler extends RecordDetailHandler {
    @param('rid', Types.ObjectId)
    async prepare(domainId: string, rid: ObjectId) {
        this.rdoc = await RecordModel.get(domainId, rid);
        if (!this.rdoc) throw new RecordNotFoundError(rid);
        const isOwnOrTeammate = await contest.isOwnOrTeammateRecord(domainId, this.rdoc, this.user._id);
        if (!canViewPracticeRecordDetail(this.user, this.rdoc, isOwnOrTeammate)) {
            this.checkPerm(PERM.PERM_VIEW_RECORD);
        }
    }

    @param('rid', Types.ObjectId)
    @param('download', Types.Boolean)
    @param('rev', Types.ObjectId, true)
    @param('scratchView', Types.Boolean, true)
    @param('scratchProject', Types.Boolean, true)
    async get(domainId: string, rid: ObjectId, download = false, rev?: ObjectId, scratchView = false, scratchProject = false) {
        await super.get(domainId, rid, download, rev);
        if (download || !this.response.body?.rdoc) return;
        const body = this.response.body;
        const isOwnOrTeammate = this.rdoc.uid === this.user._id
            || await contest.isOwnOrTeammateRecord(domainId, this.rdoc, this.user._id);
        const psdoc = body.pdoc
            ? await ProblemModel.getStatus(domainId, body.pdoc.docId, this.user._id)
            : null;
        // 侧栏「所属题目」要能点得开。带 tid 的题目链接会过「参加/认领」这道门槛：
        // 没认领的人（老师查学生记录时就是这样）点进去只会看到「尚未参加比赛」。
        // 题目本身在题库看得到时就去掉 tid 直连题库页，不绕作业/比赛。
        const contextOk = !!body.tdoc
            && (!!this.tsdoc?.attend || contest.isDone(body.tdoc, this.tsdoc));
        body.problemLinkNoTid = !contextOk
            && !!body.pdoc && ProblemModel.canViewBy(body.pdoc, this.user);
        const allowCode = canViewRecordSourceCode(this.user, this.rdoc, psdoc, isOwnOrTeammate);
        const isScratch = body.rdoc.lang === 'scratch' && !!body.rdoc.files?.code;
        if (scratchView || scratchProject) {
            if (!allowCode || !isScratch) throw new ForbiddenError(PERM.PERM_READ_RECORD_CODE);
            if (scratchProject) {
                const [fileId] = body.rdoc.files.code.split('#');
                this.response.template = null;
                this.response.type = 'application/octet-stream';
                this.response.body = await StorageModel.get(`submission/${fileId}`);
                return;
            }
            this.response.template = 'dtoj_scratch_editor.html';
            this.response.body = {
                pageName: 'record_detail', lesson: { title: body.pdoc?.title || 'Scratch 提交' },
                previewOnly: true, demo: false, canSaveStart: false,
                saveUrl: '', assetBaseUrl: '', startingProjectVersion: 0,
                loadUrl: this.url('record_detail', { rid, query: { scratchProject: true, ...(rev ? { rev } : {}) } }),
                backUrl: this.url('record_detail', { rid }), backLabel: '返回评测记录',
            };
            return;
        }
        body.scratchSource = allowCode && isScratch;
        body.scratchSourceUrl = this.url('record_detail', { rid, query: { scratchView: true, ...(rev ? { rev } : {}) } });
        if (!allowCode) {
            body.rdoc = { ...body.rdoc, code: '', files: {}, compilerTexts: [] };
        } else if (!body.rdoc.code && this.rdoc.code) {
            body.rdoc = {
                ...body.rdoc,
                code: this.rdoc.code,
                files: this.rdoc.files,
                compilerTexts: this.rdoc.compilerTexts,
            };
        }
        if (Array.isArray(body.rdoc?.testCases)) {
            body.rdoc = { ...body.rdoc, testCases: dedupeTestCases(body.rdoc.testCases) };
        }
        Object.assign(body, buildDtojRecordDetailView(this, {
            rdoc: body.rdoc,
            pdoc: body.pdoc,
            udoc: body.udoc,
        }));
        body.codeLocked = !allowCode && !isOwnOrTeammate;
        body.recordNoteSection = null;
        const contestDoc = body.tdoc
            || (this.rdoc.contest && !isExcludedRecordContest(this.rdoc.contest)
                ? await ContestModel.get(domainId, this.rdoc.contest).catch(() => null)
                : null);
        if (isAnnotatableRecord(this.rdoc, contestDoc)) {
            const managedScope = await resolveManagedStudentScope(domainId, this.user);
            const canAnnotate = canTeacherAnnotateStudent(this.user._id, this.rdoc.uid, managedScope);
            const canViewNotes = canViewRecordNotes(this.user._id, this.rdoc.uid, managedScope);
            if (canViewNotes) {
                const rawNotes = await listRecordNotes(domainId, rid);
                if (canAnnotate || rawNotes.length > 0) {
                    const authorUids = [...new Set(rawNotes.map((item) => item.authorUid))];
                    const authorDict = authorUids.length
                        ? await UserModel.getListForRender(domainId, authorUids, ['displayName'])
                        : {};
                    const managesAll = managesAllGroups(this.user);
                    const canManage = canManageGroups(this.user);
                    const notes = rawNotes.map((item) => {
                        const author = authorDict[item.authorUid];
                        return {
                            id: item._id.toHexString(),
                            authorName: String(author?.displayName || author?.uname || `用户#${item.authorUid}`),
                            source: item.source,
                            content: item.content,
                            createdAt: item.createdAt,
                            canDelete: canDeleteRecordNote(this.user._id, item.authorUid, managesAll, canManage),
                            deleteUrl: this.url('record_note_delete', { rid, nid: item._id }),
                            attachments: (item.attachments || []).map((att) => ({
                                id: att.id,
                                filename: att.filename,
                                sizeKb: Math.max(0.1, Math.round((att.size / 1024) * 10) / 10),
                                isImage: isPreviewableImageFilename(att.filename),
                                downloadUrl: this.url('record_note_attachment', { rid, nid: item._id, aid: att.id }),
                                previewUrl: this.url('record_note_attachment', {
                                    rid, nid: item._id, aid: att.id, query: { inline: true },
                                }),
                            })),
                        };
                    });
                    const hasReadableSubmission = allowCode && (
                        (typeof this.rdoc.code === 'string' && this.rdoc.code.trim().length > 0)
                        || (this.rdoc.lang === 'scratch' && !!this.rdoc.files?.code)
                    );
                    body.recordNoteSection = {
                        visible: true,
                        canAnnotate,
                        canAiDraft: canAnnotate && hasReadableSubmission,
                        isScratch: isScratch || notes.some((n) => n.content.includes('```scratchblocks')),
                        notes,
                        saveUrl: this.url('record_note_save', { rid }),
                        aiUrl: this.url('record_note_ai', { rid }),
                    };
                }
            }
        }
        const diamondBase = domainId === 'system'
            ? '/diamond'
            : `/d/${encodeURIComponent(domainId)}/diamond`;
        body.diamondSvgIcon = DIAMOND_SVG_ICON;
        body.diamondHallUrl = diamondBase;
        body.diamondDropApiUrl = `${diamondBase}/api/record-drop`;
        body.isOwnRecord = this.rdoc.uid === this.user._id;
        body.diamondDrop = null;
        body.diamondDropJson = 'null';
        if (this.rdoc.uid === this.user._id && body.rdoc.status === STATUS.STATUS_ACCEPTED) {
            try {
                const drop = await getRecordDiamondDrop(domainId, this.rdoc._id, this.user._id);
                if (drop) {
                    body.diamondDrop = drop;
                    body.diamondDropJson = JSON.stringify(drop).replace(/</g, '\\u003c');
                }
            } catch {
                // 紫钻掉落查询异常绝不影响评测详情页正常打开
            }
        }
        this.response.template = 'dtoj_record_detail.html';
    }
}

async function loadAnnotatableRecord(domainId: string, rid: ObjectId) {
    const rdoc = await RecordModel.get(domainId, rid);
    if (!rdoc) throw new RecordNotFoundError(rid);
    const contestDoc = rdoc.contest && !isExcludedRecordContest(rdoc.contest)
        ? await ContestModel.get(domainId, rdoc.contest).catch(() => null)
        : null;
    return { rdoc, contestDoc };
}

class DtojRecordNoteSaveHandler extends DtojDataHandler {
    @param('rid', Types.ObjectId)
    @param('source', Types.String, true)
    @param('feedback', Types.String, true)
    async post(domainId: string, rid: ObjectId, source = 'manual', feedback = '') {
        const { rdoc, contestDoc } = await loadAnnotatableRecord(domainId, rid);
        if (!isAnnotatableRecord(rdoc, contestDoc)) {
            throw new ValidationError('rid', null, '仅支持对独立练习提交（题库/训练/比赛）发送批注。');
        }
        const managedScope = await resolveManagedStudentScope(domainId, this.user);
        if (!canTeacherAnnotateStudent(this.user._id, rdoc.uid, managedScope)) {
            throw new ForbiddenError();
        }
        const text = String(feedback || '').trim();
        if (text.length > HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS) {
            throw new ValidationError('feedback', null, `批注内容不能超过 ${HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS} 字。`);
        }
        const rawUploads = this.request.files?.attachments;
        const uploadFiles = (Array.isArray(rawUploads) ? rawUploads : rawUploads ? [rawUploads] : [])
            .filter((file) => !!file.originalFilename);
        if (!text && !uploadFiles.length) {
            throw new ValidationError('feedback', null, '请输入批注内容或添加截图附件。');
        }
        const limitError = homeworkReviewAttachmentLimitError([], uploadFiles);
        if (limitError === 'count') {
            throw new ValidationError('attachments', null, `每条批注最多添加 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT} 个附件。`);
        }
        if (limitError === 'file-size') {
            throw new ValidationError('attachments', null, `单个附件不能超过 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB。`);
        }
        if (limitError === 'total-size') {
            throw new ValidationError('attachments', null, `每条批注的附件总大小不能超过 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES / 1024 / 1024} MB。`);
        }

        const nid = new ObjectId();
        const storedPaths: string[] = [];
        const uploadedAttachments: HomeworkReviewAttachment[] = [];
        try {
            for (const file of uploadFiles) {
                const filename = sanitizeHomeworkAttachmentFilename(file.originalFilename);
                const aid = randomUUID();
                const path = `record-note/${domainId}/${rid.toHexString()}/${nid.toHexString()}/${aid}-${filename}`;
                // eslint-disable-next-line no-await-in-loop
                await StorageModel.put(path, file.filepath, this.user._id);
                storedPaths.push(path);
                // eslint-disable-next-line no-await-in-loop
                if (!await StorageModel.getMeta(path)) {
                    throw new ValidationError('attachments', null, '附件保存失败，请重试。');
                }
                uploadedAttachments.push({ id: aid, path, filename, size: file.size });
            }
            await createRecordNote({
                _id: nid,
                domainId,
                rid,
                uid: rdoc.uid,
                pid: rdoc.pid,
                authorUid: this.user._id,
                source: source === 'ai' ? 'ai' : 'manual',
                content: text,
                attachments: uploadedAttachments,
            });
        } catch (error) {
            if (storedPaths.length) await StorageModel.del(storedPaths, this.user._id).catch(() => undefined);
            throw error;
        }

        const pdoc = await ProblemModel.get(domainId, rdoc.pid).catch(() => null);
        await notifyRecordNoteCreated(this.ctx as any, {
            domainId,
            rid,
            teacherUid: this.user._id,
            studentUid: rdoc.uid,
            problemTitle: pdoc?.title || `P${rdoc.pid}`,
            pid: rdoc.pid,
            noteContent: text,
            hasAttachments: uploadedAttachments.length > 0,
        });
        this.response.redirect = `${this.url('record_detail', { rid })}#record-notes`;
    }
}

class DtojRecordNoteDeleteHandler extends DtojDataHandler {
    @param('rid', Types.ObjectId)
    @param('nid', Types.ObjectId)
    async post(domainId: string, rid: ObjectId, nid: ObjectId) {
        const note = await getRecordNote(domainId, rid, nid);
        if (!note) throw new NotFoundError('record note');
        if (!canDeleteRecordNote(
            this.user._id,
            note.authorUid,
            managesAllGroups(this.user),
            canManageGroups(this.user),
        )) {
            throw new ForbiddenError();
        }
        await deleteRecordNote(domainId, rid, nid);
        const paths = (note.attachments || []).map((att) => att.path).filter(Boolean);
        if (paths.length) await StorageModel.del(paths, this.user._id).catch(() => undefined);
        this.response.redirect = `${this.url('record_detail', { rid })}#record-notes`;
    }
}

class DtojRecordNoteAttachmentHandler extends DtojDataHandler {
    @param('rid', Types.ObjectId)
    @param('nid', Types.ObjectId)
    @param('aid', Types.String)
    @param('inline', Types.Boolean, true)
    async get(domainId: string, rid: ObjectId, nid: ObjectId, aid: string, inline = false) {
        const { rdoc, contestDoc } = await loadAnnotatableRecord(domainId, rid);
        if (!isAnnotatableRecord(rdoc, contestDoc)) throw new NotFoundError('record note attachment');
        const managedScope = await resolveManagedStudentScope(domainId, this.user);
        if (!canViewRecordNotes(this.user._id, rdoc.uid, managedScope)) {
            throw new ForbiddenError();
        }
        const note = await getRecordNote(domainId, rid, nid);
        const attachment = (note?.attachments || []).find((item) => item.id === aid);
        if (!attachment || !await StorageModel.getMeta(attachment.path)) {
            throw new NotFoundError('record note attachment');
        }
        this.response.addHeader('Cache-Control', 'private, no-store');
        const useInline = inline && isPreviewableImageFilename(attachment.filename);
        this.response.redirect = await StorageModel.signDownloadLink(
            attachment.path,
            useInline ? undefined : attachment.filename,
            false,
            'user',
        );
    }
}

class DtojRecordNoteAiHandler extends DtojDataHandler {
    @param('rid', Types.ObjectId)
    @param('model', Types.String, true)
    async post(domainId: string, rid: ObjectId, model = '') {
        this.response.type = 'application/json';
        try {
            const { rdoc, contestDoc } = await loadAnnotatableRecord(domainId, rid);
            if (!isAnnotatableRecord(rdoc, contestDoc)) {
                throw new ValidationError('rid', null, '仅支持对独立练习提交生成 AI 批注草稿。');
            }
            const managedScope = await resolveManagedStudentScope(domainId, this.user);
            if (!canTeacherAnnotateStudent(this.user._id, rdoc.uid, managedScope)) {
                throw new ForbiddenError();
            }
            const isOwnOrTeammate = rdoc.uid === this.user._id
                || await contest.isOwnOrTeammateRecord(domainId, rdoc, this.user._id);
            const psdoc = await ProblemModel.getStatus(domainId, rdoc.pid, this.user._id);
            if (!canViewRecordSourceCode(this.user, rdoc, psdoc, isOwnOrTeammate)) {
                throw new ForbiddenError(PERM.PERM_READ_RECORD_CODE);
            }
            const submission = await homeworkAiSubmission(rdoc);
            const pdoc = await ProblemModel.get(domainId, rdoc.pid, ProblemModel.PROJECTION_PUBLIC, true);
            const statement = homeworkReviewStatement(pdoc?.content);
            if (!statement.trim()) {
                throw new ValidationError('pid', null, '未读取到题目题面，无法生成 AI 批注草稿。');
            }
            const problemConfig = parseHomeworkReviewConfig(pdoc?.config);
            const isObjective = problemConfig?.type === 'objective';
            const expectedAnswers = isObjective ? normalizeHomeworkReviewAnswers(problemConfig?.answers) : null;
            if (isObjective && !expectedAnswers) {
                throw new ValidationError('pid', null, '未读取到客观题标准答案，请先检查题目评测配置。');
            }
            const judgeStatus = STATUS_SHORT_TEXTS[rdoc.status as STATUS] || String(rdoc.status);
            const prompt = buildRecordNoteAiPrompt({
                title: pdoc?.title || `P${rdoc.pid}`,
                judgeStatus,
                isAccepted: rdoc.status === STATUS.STATUS_ACCEPTED,
                score: typeof rdoc.score === 'number' ? rdoc.score : null,
                timeText: rdoc.time ? `${Math.round(rdoc.time)}ms` : '',
                memoryText: rdoc.memory ? memoryText(rdoc.memory) : '',
                statement: truncateUtf8(statement, 24 * 1024),
                language: SettingModel.langs[rdoc.lang]?.display || rdoc.lang || '未知',
                isScratch: rdoc.lang === 'scratch',
                isObjective,
                expectedAnswers,
                submission: truncateUtf8(submission, 30 * 1024),
            });
            const feedback = await requestHomeworkAiFeedback(prompt, model.trim());
            this.response.body = { feedback };
        } catch (error: any) {
            this.response.status = error instanceof ForbiddenError ? 403
                : error instanceof ValidationError ? 400
                    : error instanceof RecordNotFoundError || error instanceof NotFoundError ? 404
                        : 502;
            this.response.body = { error: error?.message || 'AI 批注草稿暂时不可用，请稍后再试。' };
        }
    }
}

class DtojRecordDetailConnectionHandler extends RecordDetailConnectionHandler {
    @param('rid', Types.ObjectId)
    @param('noTemplate', Types.Boolean, true)
    async prepare(domainId: string, rid: ObjectId, noTemplate = false) {
        await super.prepare(domainId, rid, noTemplate);
        if (this.canViewCode) return;
        const rdoc = await RecordModel.get(domainId, rid);
        if (!rdoc || rdoc.contest) return;
        const isOwn = rdoc.uid === this.user._id;
        if (isOwn) return;
        const psdoc = await ProblemModel.getStatus(domainId, rdoc.pid, this.user._id);
        if (canViewRecordSourceCode(this.user, rdoc, psdoc, false)) this.canViewCode = true;
    }

    async sendUpdate(rdoc: import('hydrooj/src/interface').RecordDoc) {
        if (this.noTemplate) {
            this.send({ rdoc });
            return;
        }
        const displayRdoc = Array.isArray(rdoc.testCases)
            ? { ...rdoc, testCases: dedupeTestCases(rdoc.testCases) }
            : rdoc;
        this.send({
            status: displayRdoc.status,
            status_html: await this.renderHTML('dtoj_record_detail_status.html', {
                rdoc: displayRdoc,
                pdoc: this.pdoc,
                caseFiles: buildCaseFileUrlMap(this as any, this.pdoc, displayRdoc),
                caseLabels: buildCaseLabelMap(displayRdoc.testCases || []),
                canViewCaseFiles: canViewProblemTestdataFiles(this as any, this.pdoc),
            }),
            summary_html: await this.renderHTML('dtoj_record_detail_summary.html', { rdoc: displayRdoc, pdoc: this.pdoc }),
        });
    }
}

function dropEarlierWs(ctx: Context, path: string) {
    const stack = (ctx as any).server.router.wsStack as { regexp: RegExp }[];
    const hits = stack.filter((layer) => layer.regexp.test(path));
    for (const layer of hits.slice(0, -1)) {
        const index = stack.indexOf(layer);
        if (index >= 0) stack.splice(index, 1);
    }
}

export async function apply(ctx: Context) {
    ctx.Route('record_main', '/record', DtojRecordHandler);
    // Handler performs owner, context-manager, and read-code permission checks itself.
    ctx.Route('turtle_artwork_record', '/p/:pid/artwork/record/:sid', DtojTurtleArtworkRecordHandler);
    ctx.Route('record_detail', '/record/:rid', DtojRecordDetailHandler);
    ctx.Route('record_note_save', '/record/:rid/notes', DtojRecordNoteSaveHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('record_note_delete', '/record/:rid/notes/:nid/delete', DtojRecordNoteDeleteHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('record_note_attachment', '/record/:rid/notes/:nid/attachment/:aid', DtojRecordNoteAttachmentHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('record_note_ai', '/record/:rid/note-ai', DtojRecordNoteAiHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Connection('record_detail_conn', '/record-detail-conn', DtojRecordDetailConnectionHandler);
    dropEarlierRoutes(ctx, ['/record', '/record/:rid']);
    dropEarlierWs(ctx, '/record-detail-conn');
    ctx.on('record/judge', async (rdoc, _updated, pdoc, callback: any) => {
        await enqueuePracticeWechatDigest(rdoc.domainId, rdoc, pdoc, !!callback?.meta?.rejudge);
    });
    startPracticeWechatDigestWorker(ctx);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, { dtoj_record: '评测记录', record_detail: '记录详情' });
    }
}
