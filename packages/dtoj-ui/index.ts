import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { escapeRegExp } from 'lodash';
import * as yaml from 'js-yaml';
import {
    canViewAllDomainRecords, ContestModel, ContestNotFoundError, Context, CreateError as Err, db,
    deleteImageAttachments, DocumentModel, getImageUploadFiles,
    DomainModel, ForbiddenError, formatHomeworkTitle, Handler,
    HomeworkNotAttendedError, HomeworkNotLiveError, moment, NotAssignedError, NotFoundError, ObjectId, OplogModel, param,
    PERM, PermissionError, PrivilegeError, ProblemModel, ProblemNotFoundError, PRIV, query, RecordModel, Schema, STATUS,
    STATUS_SHORT_TEXTS,
    StorageModel, storeImageAttachments, TrainingModel, Types, UserModel, ValidationError,
} from 'hydrooj';
import {
    askHomeworkQuestion, bridgeInboxReply, listHomeworkProgress, listHomeworkQuestions,
    notifyHomeworkArtworkSubmitted, notifyHomeworkAttended, notifyHomeworkCompleted, notifyHomeworkReviewed,
    replyHomeworkQuestion,
} from './homeworkQA';
import { isGuestHiddenNav, isGuestLoginRequiredPath } from './guestAccess';
import {
    HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS, homeworkReviewEntries, listHomeworkReviews, markHomeworkReviewNotified,
    requestHomeworkAiFeedback, saveHomeworkReview, suggestArtworkReview, truncateUtf8,
} from './homeworkGrading';
import { inferHomeworkLanguage } from './homeworkLanguage';
import type { AssignmentLanguage } from './homeworkLanguage';
import { homeworkReviewNoticeKey } from './homeworkReviewChanged';
import { scheduleWechatHomeworkAssigned, scheduleWechatHomeworkMention, scheduleWechatHomeworkPublic, scheduleWechatHomeworkReview, scheduleWechatHomeworkSubmitted } from './wechatHomeworkNotice';
import {
    homeworkReviewAttachmentLimitError, HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES,
    HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT, HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES,
    sanitizeHomeworkAttachmentFilename,
} from './homeworkReviewAttachment';
import type { HomeworkReviewAttachment } from './homeworkReviewAttachment';
import type { HomeworkReviewOutcome, HomeworkReviewSource } from './homeworkGrading';
import {
    buildHomeworkReviewPrompt, homeworkReviewStatement, normalizeHomeworkReviewAnswers, parseHomeworkReviewConfig,
} from './homeworkReviewPrompt';
import { applyInboxNotices } from './inboxNotices';
import { applyLiveTicker } from './liveTicker';
import { applyJoycodeRp } from './joycodeRp';
import { applyJoycodeSso } from './joycodeSso';
import { officialExamBadges } from '../dtoj-training/data';
import { SCRATCH_PROJECT_MAX_BYTES, scratchArtworkBlocks, ScratchProjectValidationError } from '../dtoj-training/scratchProject';
import { notifyArtworkSubmittedToTeachers, notifyGroupSubmission } from './groupActivity';
import { awardFirstAcDiamond, awardPartialChallengeDiamond } from '../dtoj-diamond/store';
import { calcArtworkEntryRaw, isChallengePartialEligibleProblem, roundRpChange } from 'hydrooj/src/lib/rpMath';
import { loadUserProblemRpPreview } from './problemRpPreview';
import { homeworkRequiredPids, mergedProblemAssignees } from './homeworkAssignments';
import { combineObjectiveProblems, splitObjectiveQuestions } from './homeworkObjective';
import {
    createTurtleArtwork, getTurtleArtwork, listLatestTurtleArtworks,
    listTurtleArtworksForProblem, listTurtleArtworksForRecordList, reviewTurtleArtwork,
    isPythonArtworkProblem,
} from './turtleArtwork';
export { suggestArtworkReview };
export { notifyArtworkSubmittedToTeachers };
export { getTurtleArtwork, listTurtleArtworksForProblem, listTurtleArtworksForRecordList, isPythonArtworkProblem, reviewTurtleArtwork };
import {
    abortVerifyChallengeByBlur,
    CODE_VERIFY_CHALLENGE_COLL,
    evaluateAndGateSubmission,
    isVerifyExemptUser,
    listVerifyChallengesForScope,
    recordProblemTelemetry,
    setCodeVerifyEnabled,
    startVerifyChallenge,
    submitVerifyAnswer,
    teacherOverrideChallenge,
} from './codeVerifyStore';
export { onPythonArtworkApproved, onPythonArtworkPartial, listVerifyChallengesForScope };
export {
    HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS, requestHomeworkAiFeedback, truncateUtf8,
} from './homeworkGrading';
export {
    homeworkReviewAttachmentLimitError, HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES,
    HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT, HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES,
    sanitizeHomeworkAttachmentFilename,
} from './homeworkReviewAttachment';
export type { HomeworkReviewAttachment } from './homeworkReviewAttachment';
export {
    homeworkReviewStatement, normalizeHomeworkReviewAnswers, parseHomeworkReviewConfig,
} from './homeworkReviewPrompt';
export { canManageGroups, manageableGroups, managesAllGroups } from './userGroups';
export { jumpURL, thingText, wechatTime } from './wechatHomeworkFields';

import { resolveProblemDifficulty } from 'hydrooj/src/lib/difficultyDisplay';

const NEW_PROBLEM_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function trainingProblemBadges(pdoc: any, nowMs: number) {
    if (!pdoc?.docId) {
        return {
            difficulty: null as number | null,
            level: '',
            scale: 'luogu' as 'luogu' | 'scratch',
            isNew: false,
            isOfficial: false,
            problemGespTag: '',
            examBadges: [] as ReturnType<typeof officialExamBadges>,
        };
    }
    const tags: string[] = Array.isArray(pdoc.tag) ? pdoc.tag : [];
    const isOfficial = tags.includes('官方真题');
    const problemGespTag = tags.find((tag) => /^GESP[一二三四五六七八]级$/.test(tag)) || '';
    const examBadges = isOfficial ? officialExamBadges(tags, !!problemGespTag) : [];
    const diffInfo = resolveProblemDifficulty(pdoc);
    const difficulty = diffInfo ? diffInfo.value : null;
    const level = diffInfo ? diffInfo.label : '';
    const scale = diffInfo ? diffInfo.scale : 'luogu';
    const createdMs = pdoc._id && typeof pdoc._id.getTimestamp === 'function' ? pdoc._id.getTimestamp().getTime() : NaN;
    const ageMs = Number.isFinite(createdMs) ? nowMs - createdMs : Infinity;
    return {
        difficulty,
        level,
        scale,
        isNew: ageMs >= 0 && ageMs <= NEW_PROBLEM_WINDOW_MS,
        isOfficial,
        problemGespTag,
        examBadges,
    };
}
import {
    assignSignature, homeworkMergeGroups, mergeAssignLabel, mergedJoycodeLang, mergedJoycodeLevels,
    mergedPids, mergedWindow, pickMergeTarget,
} from './homeworkMerge';
import {
    DtojJoycodeActiveContestHandler, DtojJoycodeCatalogHandler, DtojJoycodeContestContextHandler,
    DtojJoycodeContestFinishHandler, DtojJoycodeUnlocksHandler,
    evaluateJoycodeLevel,
    fetchJoycodeCatalog, fetchJoycodeProgress, hasPassedAllJoycodeLevels, joycodeIntegrationConfigured,
    joycodeLangLabel, joycodeLevelLaunchUrl, normalizeJoycodeLang, parseJoycodeLevelIds,
    resolveJoycodeLevels,
} from './joycodeCourse';
export * from './joycodeCourse';
export { loadJoycodeBaselineMap, refreshJoycodeRpForDomain, resolveJoycodeBaseline } from './joycodeRp';
import {
    emptyHomeworks, hasHomeworkSubmission, homeworkRosterStats, homeworkHasAcceptedPids,
    myAttendedHomeworkIds, myCompletedHomeworks, classCompletedHomeworks, myHomeworkGroups,
} from './homeworkScope';
import {
    addableGroupMembers, applyUserGroups, canManageGroups, groupAdminUids, groupCreators, groupOwnedBy,
    groupOwnerUids, groupUsageCounts, HIDDEN_DOMAIN_USER_IDS, joinableGroups, manageableGroups,
    managesAllGroups, memberNames, myGroupNames, ownsGroup,
} from './userGroups';
import {
    appendTrackToUsers,
    assertSubjectTrackAccess,
    batchSetUserSubjectTracks,
    canAccessSubjectTrack,
    getAllowedSubjectTracks,
    getGroupSubjectTrack,
    getGroupSubjectTrackMap,
    getUserSubjectTracks,
    getUserSubjectTracksMap,
    isSubjectTrackAdmin,
    normalizeSubjectTrack,
    normalizeSubjectTracks,
    notifyAdminsNewStudents,
    setGroupSubjectTrack,
    setUserSubjectTracks,
    SUBJECT_TRACK_LABELS,
    SUBJECT_TRACKS,
    type SubjectTrack,
} from './subjectTracks';
import {
    getLatestTrackApplication,
    isTrackRequiredPath,
    listPendingTrackApplications,
    markUserPendingApplicationsApproved,
    resolveTrackApplication,
    submitTrackApplication,
} from './subjectTrackApplications';
import {
    CreateStudentsResult, createStudents, initStudentPasswords, listStudents, setStudentNote,
    studentNotesForUsers,
    STUDENT_DEFAULT_PASSWORD, studentRoleName,
} from './domainUsers';

import {
    buildRatingView, countSolved, ensureAiBaseline, getMyProblemRating,
    getProblemRatingSummaries, getProblemRatingSummary, problemPassRate, ratingCeiling, ratingRole,
    saveProblemRating,
} from './problemRating';

export { studentNotesForUsers } from './domainUsers';
export { hasHomeworkSubmission, myAttendedHomeworkIds, myHomeworkGroups, myPendingHomework } from './homeworkScope';
export { buildRatingView, getProblemRatingSummaries } from './problemRating';
export { latestSolvedProblem, recommendProblems } from './problemRecommend';
export { logRecoClick, logRecoImpressions, recoAffinity } from './recoFeedback';
export { aiServerUrl } from './aiServer';
export {
    appendSubjectTracks,
    appendTrackToUsers,
    applyBatchTracksWithinScope,
    assertSubjectTrackAccess,
    batchSetUserSubjectTracks,
    canAccessSubjectTrack,
    firstAllowedSubjectTrack,
    getAllowedSubjectTracks,
    getGroupSubjectTrack,
    getGroupSubjectTrackMap,
    getUserSubjectTracks,
    getUserSubjectTracksMap,
    isSubjectTrackAdmin,
    mergeTracksWithinScope,
    normalizeSubjectTrack,
    normalizeSubjectTracks,
    resolveAllowedTracks,
    setGroupSubjectTrack,
    setUserSubjectTracks,
    SUBJECT_TRACK_LABELS,
    SUBJECT_TRACK_TRAINING_LABELS,
    SUBJECT_TRACKS,
    subjectTrackTrainingRoute,
    type SubjectTrack,
    type SubjectTrackActor,
} from './subjectTracks';

/** 交过题的作业不给撤认领，见 DtojHomeworkUnclaimHandler 与 hasHomeworkSubmission。 */
export const HomeworkSubmittedError = Err(
    'HomeworkSubmittedError',
    ForbiddenError,
    '这套作业已经交过题了，撤销认领会把认领记录和成绩一起清掉，先跟老师确认。',
);

const DOMAIN_ROLE_SETTING_KEYS = new Set(['default.userRole', 'default.teacherRole']);
const LESSON_COLL = 'dtoj_lesson_prep';

function assignmentLanguage(value: unknown): AssignmentLanguage | undefined {
    return value === 'cpp' || value === 'python' || value === 'scratch' ? value : undefined;
}

function homeworkPreferenceId(domainId: string, uid: number, language?: AssignmentLanguage) {
    return language ? `${domainId}:${uid}:${language}` : `${domainId}:${uid}`;
}

function requireAssignmentLanguage(value: unknown) {
    const language = assignmentLanguage(value);
    if (!language) throw new ValidationError('assignmentLanguage', null, '请选择所属训练语言。');
    return language;
}

function courseAssignmentLanguage(course: { dtoj?: { language?: string } }): AssignmentLanguage {
    return assignmentLanguage(course.dtoj?.language?.trim().toLowerCase()) || 'cpp';
}

async function assignmentCourseLanguages(domainId: string, ids?: ObjectId[]) {
    if (ids && !ids.length) return new Map<string, AssignmentLanguage>();
    const courses = await TrainingModel.getMulti(domainId, ids ? { docId: { $in: ids } } : {})
        .project<{ docId: ObjectId; dtoj?: { language?: string } }>({ docId: 1, 'dtoj.language': 1 }).toArray();
    return new Map(courses.map((course) => [String(course.docId), courseAssignmentLanguage(course)]));
}

async function savedAssignmentLanguage(domainId: string, doc: { assignmentLanguage?: unknown; trainingId?: ObjectId | null }) {
    const saved = assignmentLanguage(doc.assignmentLanguage);
    if (saved || !doc.trainingId) return saved;
    return (await assignmentCourseLanguages(domainId, [doc.trainingId])).get(String(doc.trainingId));
}

async function backfillHomeworkLanguages(
    { domainId, dryRun }: { domainId: string; dryRun: boolean }, report: (message: string) => void,
) {
    const scope = { rule: 'homework', assignmentLanguage: { $exists: false } } as const;
    const courses = await assignmentCourseLanguages(domainId);
    const counts = { cpp: 0, python: 0, scratch: 0, unknown: 0, updated: 0 };
    let after: ObjectId | undefined;
    for (;;) {
        const assignments = await ContestModel.getMulti(domainId, { ...scope, ...(after ? { _id: { $gt: after } } : {}) })
            .sort({ _id: 1 }).limit(100).toArray();
        if (!assignments.length) break;
        after = assignments[assignments.length - 1]._id;

        const unlinked = assignments.filter((doc) => !courses.has(String(doc.trainingId)));
        const pids = [...new Set(unlinked.flatMap((doc) => doc.pids || []))];
        const problems = await ProblemModel.getList(
            domainId, pids, true, false, [...ProblemModel.PROJECTION_CONTEST_LIST, 'tag', 'content'], true,
        );
        const sourcePid = (pid: number) => Number(problems[pid]?.pid?.match(/^hwq(\d+)q\d+$/)?.[1]) || pid;
        const sources = new Set(pids.map(sourcePid));
        const problemCourses = new Map<number, Set<AssignmentLanguage>>();
        if (sources.size) {
            const related = await TrainingModel.getMulti(domainId, { 'dag.pids': { $in: [...sources] } })
                .project<{ dag: { pids?: number[] }[]; dtoj?: { language?: string } }>({ 'dag.pids': 1, 'dtoj.language': 1 })
                .toArray();
            for (const course of related) {
                const language = courseAssignmentLanguage(course);
                for (const pid of course.dag.flatMap((node) => node.pids || [])) {
                    if (!sources.has(pid)) continue;
                    if (!problemCourses.has(pid)) problemCourses.set(pid, new Set());
                    problemCourses.get(pid).add(language);
                }
            }
        }
        const updates = assignments.flatMap((doc) => {
            const language = courses.get(String(doc.trainingId))
                || inferHomeworkLanguage(doc, (doc.pids || []).map((pid) => {
                    const linked = problemCourses.get(sourcePid(pid));
                    const courseLanguage = linked?.size === 1 ? linked.values().next().value : undefined;
                    return problems[pid] ? { ...problems[pid], courseLanguage } : undefined;
                }));
            if (!language) {
                counts.unknown++;
                return [];
            }
            counts[language]++;
            return [{
                updateOne: {
                    filter: {
                        ...scope,
                        domainId,
                        _id: doc._id,
                        title: doc.title,
                        pids: doc.pids,
                        langs: doc.langs ?? null,
                        joycodeLang: doc.joycodeLang ?? null,
                        joycodeLevels: doc.joycodeLevels ?? null,
                        trainingId: doc.trainingId ?? null,
                    },
                    update: { $set: { assignmentLanguage: language } },
                },
            }];
        });
        if (!dryRun && updates.length) {
            counts.updated += (await db.collection('document').bulkWrite(updates)).modifiedCount;
        }
    }
    report(JSON.stringify({ domainId, dryRun, ...counts }));
    return true;
}

function assignmentLanguageFilter(language: AssignmentLanguage, courseIds: ObjectId[]) {
    return {
        $or: [
            { assignmentLanguage: language },
            { assignmentLanguage: { $exists: false }, trainingId: { $in: courseIds } },
        ],
    };
}

interface LessonPrepDoc {
    _id: ObjectId;
    domainId: string;
    owner: number;
    title: string;
    group: string;
    startAt: Date;
    endAt: Date;
    pids: number[];
    joycodeLevels?: string[];
    joycodeLang?: '' | 'scratch' | 'python' | 'cpp';
    assignmentLanguage?: AssignmentLanguage;
    trainingId?: ObjectId | null;
    trainingNodeId?: number | null;
    createdAt: Date;
    updatedAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_lesson_prep: LessonPrepDoc;
        dtoj_homework_preferences: { _id: string; defaultTeacher?: number; classroomDefaultTeacher?: number };
    }
}

/**
 * 题目页「添加作业」建的作业用的扣分规则，抄自 partials/homework_default_penalty_rules.yaml。
 *
 * 这份作业的截止（penaltySince）与结束（endAt）是同一时刻，延期窗口为 0，规则本身用不上；
 * 留着是为了老师事后在作业编辑页加了延期天数时，扣分能照常生效而不是撞上 undefined。
 */
const HOMEWORK_PENALTY_RULES = {
    1: 0.9, 3: 0.8, 12: 0.75, 9999: 0.5,
};

/**
 * 加一个月。
 *
 * JS 的 setMonth 会让 1-31 溢出成 3-3 这种日子，所以先把日号压到月初、加完月份再把
 * 日号放回去，放不回去就夹到目标月最后一天（3-31 → 4-30），与 moment 的行为一致。
 */
function addOneMonth(from: Date) {
    const day = from.getDate();
    const to = new Date(from);
    to.setDate(1);
    to.setMonth(to.getMonth() + 1);
    const lastDay = new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
    to.setDate(Math.min(day, lastDay));
    return to;
}

/** 按用户时区把时间点写成「YYYY-MM-DD HH:mm」，给弹层里的时间提示用。 */
function timeText(date: Date, timeZone: string) {
    // sv-SE 给的是 ISO 形状的「YYYY-MM-DD HH:mm:ss」，裁掉秒即可
    return date.toLocaleString('sv-SE', { timeZone }).slice(0, 16);
}

function coversAssignmentRoster(assignees: readonly number[], roster: ReadonlySet<number>): boolean {
    return roster.size > 0 && [...roster].every((uid) => assignees.includes(uid));
}

/**
 * 「添加作业」弹层里可勾的分组与人员。
 *
 * 两边的取值都直接当 assign 提交：真分组用组名，按人布置用 uid 的字符串
 * （listGroup 会为每个 uid 合成一条同名的组，见 homeworkScope.ts）。
 */
async function homeworkAssignOptions(domainId: string) {
    const [groups, dudocs] = await Promise.all([
        UserModel.listGroup(domainId),
        // 管理域里已分配角色、但还没首次加入的学生也要能提前布置作业，不能只查 join:true。
        DomainModel.getMultiUserInDomain(domainId).project({ uid: 1 }).toArray(),
    ]);
    const udict = await UserModel.getList(domainId, dudocs.map((d) => d.uid));
    const students = Object.values(udict)
        .filter((u) => u.hasPriv(PRIV.PRIV_USER_PROFILE) && !HIDDEN_DOMAIN_USER_IDS.has(u._id))
        .map((u) => ({ uid: u._id, uname: u.uname, name: u.displayName || u.uname }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    return {
        groups: groups.map((g) => ({ name: g.name, count: g.uids?.length || 0 })),
        students,
    };
}

export function parseObjectiveProblemConfig(value: any) {
    try {
        const config = typeof value === 'string' ? yaml.load(value || '{}') : value;
        return config?.type === 'objective' && config.answers && typeof config.answers === 'object' ? config : null;
    } catch {
        return null;
    }
}

async function homeworkObjectiveProblems(domainId: string, tdoc: any) {
    const candidates = await ProblemModel.getMulti(
        domainId, { docId: { $in: tdoc.pids || [] } }, ['docId', 'config'] as any,
    ).toArray();
    const objectivePids = candidates.flatMap((pdoc: any) =>
        parseObjectiveProblemConfig(pdoc.config) ? [pdoc.docId] : []);
    if (!objectivePids.length) return [];
    const docs = await ProblemModel.getMulti(
        domainId, { docId: { $in: objectivePids } }, ProblemModel.PROJECTION_PUBLIC,
    ).toArray();
    const byPid = new Map(docs.map((pdoc: any) => [pdoc.docId, pdoc] as [number, any]));
    return [...new Set(tdoc.pids || [])].flatMap((pid: number) => {
        const pdoc: any = byPid.get(pid);
        const config = pdoc && parseObjectiveProblemConfig(pdoc.config);
        return config ? [{ ...pdoc, objectiveConfig: config }] : [];
    });
}

function objectiveProblemAssignees(tdoc: any, pid: number) {
    const raw = tdoc.problemAssignees?.[pid] ?? tdoc.problemAssignees?.[String(pid)];
    const picked = Array.isArray(raw)
        ? [...new Set(raw.map(Number).filter((uid: number) => Number.isSafeInteger(uid) && uid > 0))].sort((a, b) => a - b)
        : [];
    return picked.length ? picked : null;
}

async function homeworkObjectivePaperGroups(domainId: string, tdoc: any, pids: number[]) {
    const scopes = pids.map((pid) => objectiveProblemAssignees(tdoc, pid));
    const signatures = [...new Set(scopes.map((scope) => JSON.stringify(scope)))];
    if (signatures.length === 1) {
        return [{ pids, assignees: scopes[0] || [], appliesToWholeHomework: !scopes[0] }];
    }

    const rosterStats = await homeworkRosterStats(domainId, [tdoc]);
    let roster = rosterStats.get(String(tdoc.docId))?.roster;
    if (!roster) {
        const options = await homeworkAssignOptions(domainId);
        roster = new Set(options.students.map((student) => student.uid));
    }
    if (!roster.size) throw new ValidationError('pid', null, '无法确认这份作业的学生名单，暂时不能按名单合成试卷。');

    const grouped = new Map<string, { pids: number[], assignees: number[] }>();
    for (const uid of roster) {
        const required = pids.filter((pid, index) => !scopes[index] || scopes[index]!.includes(uid));
        if (!required.length) continue;
        const key = required.join(',');
        if (!grouped.has(key)) grouped.set(key, { pids: required, assignees: [] });
        grouped.get(key)!.assignees.push(uid);
    }
    const groups = [...grouped.values()]
        .map((group) => ({ ...group, assignees: group.assignees.sort((a, b) => a - b), appliesToWholeHomework: false }))
        .sort((a, b) => pids.indexOf(a.pids[0]) - pids.indexOf(b.pids[0])
            || a.pids.join(',').localeCompare(b.pids.join(','), 'en', { numeric: true }));
    const covered = new Set(groups.flatMap((group) => group.pids));
    if (!groups.length || pids.some((pid) => !covered.has(pid))) {
        throw new ValidationError('pid', null, '有理论题没有分配给这份作业名单中的任何同学，无法安全合并。');
    }
    return groups;
}

function objectivePaperPid(tid: ObjectId, pids: number[]) {
    const signature = [...pids].sort((a, b) => a - b).join(',');
    const suffix = createHash('sha256').update(signature).digest('hex').slice(0, 10);
    return `hwpaper${tid.toHexString()}${suffix}`;
}

async function hasHomeworkObjectiveSubmission(domainId: string, tid: ObjectId, pids: number[]) {
    const pidSet = new Set(pids);
    const [statuses, records] = await Promise.all([
        ContestModel.getMultiStatus(domainId, { docId: tid }).project({ journal: 1 }).toArray(),
        RecordModel.getMulti(domainId, { contest: tid, pid: { $in: pids } }, { projection: { _id: 1 } })
            .limit(1).toArray(),
    ]);
    return records.length > 0 || statuses.some((status: any) =>
        (status.journal || []).some((entry: any) => pidSet.has(entry.pid)));
}

function rewriteObjectiveFileRefs(content: string, pdoc: any, sourceIndex: number) {
    let locales: Record<string, string>;
    try {
        const parsed = JSON.parse(content);
        locales = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            && Object.values(parsed).every((value) => typeof value === 'string')
            ? parsed : { zh: content };
    } catch {
        locales = { zh: content };
    }
    const referencedNames = new Set<string>();
    for (const markdown of Object.values(locales)) {
        for (const match of markdown.matchAll(/file:\/\/([^\s)\\"]+)/g)) {
            const rawPath = match[1].split(/[?#]/, 1)[0];
            try { referencedNames.add(decodeURIComponent(rawPath).replace(/^\/+/, '')); } catch { /* Keep malformed references unchanged. */ }
        }
    }
    const fileByName = new Map<string, any>((pdoc.additional_file || [])
        .map((file: any) => [file.name, file] as [string, any]));
    const copies: { sourceName: string, targetName: string }[] = [];
    const targetBySource = new Map<string, string>();
    let fileIndex = 0;
    for (const name of referencedNames) {
        const file = fileByName.get(name);
        if (!file) continue;
        fileIndex++;
        const basename = String(file.name).split('/').pop() || 'attachment';
        const safeName = basename.replace(/[^A-Za-z0-9._-]/g, '_').slice(-80) || 'attachment';
        const targetName = `q${sourceIndex + 1}-f${fileIndex}-${safeName}`;
        targetBySource.set(name, targetName);
        copies.push({ sourceName: file.name, targetName });
    }
    const remapped = Object.fromEntries(Object.entries(locales).map(([locale, markdown]) => [
        locale,
        markdown.replace(/file:\/\/([^\s)\\"]+)/g, (whole, reference: string) => {
            const suffixIndex = reference.search(/[?#]/);
            const rawPath = suffixIndex < 0 ? reference : reference.slice(0, suffixIndex);
            const suffix = suffixIndex < 0 ? '' : reference.slice(suffixIndex);
            let decoded = '';
            try { decoded = decodeURIComponent(rawPath).replace(/^\/+/, ''); } catch { return whole; }
            const targetName = targetBySource.get(decoded);
            return targetName ? `file://${encodeURIComponent(targetName)}${suffix}` : whole;
        }),
    ]));
    return { content: JSON.stringify(remapped), copies };
}

function filterDomainUserRudocs(rudocs: Record<string, { _id: number }[]>) {
    for (const role of Object.keys(rudocs)) {
        rudocs[role] = rudocs[role].filter((u) => !HIDDEN_DOMAIN_USER_IDS.has(u._id));
        if (!rudocs[role].length) delete rudocs[role];
    }
}

async function domainRoleSelectRange(domainId: string) {
    const roles = await DomainModel.getRoles(domainId);
    const range: Record<string, string> = {};
    for (const role of roles) {
        if (role._id === 'guest') continue;
        range[role._id] = role._id;
    }
    return range;
}

function assignmentTrainingRoute(language: unknown) {
    if (language === 'cpp') return 'training_main';
    if (language === 'python') return 'dtoj_training_python';
    if (language === 'scratch') return 'dtoj_scratch_training';
    return 'homework_main';
}

export function queryOf(handler: Handler, key: string) {
    const raw = handler.args[key];
    if (Array.isArray(raw)) return String(raw[0] || '');
    if (raw == null) return '';
    return String(raw);
}

export function pick(raw: string, allowed: string[], fallback: string) {
    return allowed.includes(raw) ? raw : fallback;
}

export function queryString(parts: Record<string, string | number | undefined>) {
    return Object.entries(parts)
        .filter(([, value]) => value !== undefined && value !== '')
        .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
        .join('&');
}

export class DtojPageHandler extends Handler {
    noCheckPermView = true;

    view(name: string, body: Record<string, any> = {}) {
        this.response.template = `${name}.html`;
        this.response.body = body;
    }
}

export class DtojDataHandler extends DtojPageHandler {
    noCheckPermView = false;
}

/**
 * 作业列表。行为对齐 core 的 HomeworkMainHandler，改两件事：
 *
 * 一、没有「看全部作业」权限的人（学生）不再看到分给别人的作业。
 *    core 的过滤条件里有一条 `assign: { $size: 0 }`，意思是没指定给任何人的作业对全站可见，
 *    于是学生会在列表里看到别人班的作业。这里把这条去掉，学生只看两类：
 *      - assign 命中自己的用户组（含按 uid 单点布置）→ 待认领或已认领的作业
 *      - 自己已经认领过的（哪怕后来被移出用户组）→ 历史作业
 *
 * 二、教师之间互相隔离。教师名下的组归他，列表里只出现「自己发的 + 分到自己组的」
 *    作业，别的老师布置的看不到；小组筛选也只列自己名下那几个。
 *    管理员（能管全部分组）不受限，并且多一个「教师」筛选：先选老师再选他的小组。
 *
 * 另外给每行补 hwAssigned / hwAttended，让页面能标出「待认领 / 已认领」。
 */
class DtojHomeworkMainHandler extends DtojPageHandler {
    @param('defaultTeacher', Types.UnsignedInt)
    @param('teacherSection', Types.String)
    @param('trainingLanguage', Types.String, true)
    async post(domainId: string, defaultTeacher: number, teacherSection: string, requestedLanguage = '') {
        const language = requestedLanguage ? requireAssignmentLanguage(requestedLanguage) : undefined;
        if (!managesAllGroups(this.user)) throw new PermissionError(PERM.PERM_MANAGE_GROUP);
        if (teacherSection !== 'classroom' && teacherSection !== 'homework') throw new ValidationError('teacherSection');
        if (defaultTeacher) {
            const users = await UserModel.getList(domainId, [defaultTeacher]);
            if (HIDDEN_DOMAIN_USER_IDS.has(defaultTeacher) || !users[defaultTeacher]?.hasPerm(PERM.PERM_CREATE_HOMEWORK)) {
                throw new ValidationError('defaultTeacher');
            }
        }
        await db.collection('dtoj_homework_preferences').updateOne(
            { _id: homeworkPreferenceId(domainId, this.user._id, language) },
            { $set: teacherSection === 'classroom' ? { classroomDefaultTeacher: defaultTeacher } : { defaultTeacher } },
            { upsert: true },
        );
        this.response.body = { defaultTeacher, teacherSection, trainingLanguage: language || '' };
        const trainingRoutes = { cpp: 'training_main', python: 'dtoj_training_python', scratch: 'dtoj_scratch_training' };
        this.response.redirect = language
            ? this.url(trainingRoutes[language], { query: { view: teacherSection } })
            : this.url('homework_main');
    }

    async get(args: { domainId: string }) {
        const homeworkList = await this.loadList(args);
        this.response.body = { ...homeworkList, homeworkList };
        this.response.template = 'homework_main.html';
    }

    // 小组是多选，重复的 group 参数由 ArrayOf 收成数组；空值在这里先过一遍再按库里真实组名核验
    @param('group', Types.ArrayOf(Types.String, true), true)
    @param('teacher', Types.UnsignedInt, true)
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('from', Types.Date, true)
    @param('to', Types.Date, true)
    @param('classQ', Types.String, true)
    @param('classGroup', Types.ArrayOf(Types.String, true), true)
    @param('classTeacher', Types.UnsignedInt, true)
    @param('classFrom', Types.Date, true)
    @param('classTo', Types.Date, true)
    @param('homeworkStatus', Types.ArrayOf(Types.String, true), true)
    @param('homeworkStatusSet', Types.PositiveInt, true)
    @param('homeworkScroll', Types.Float, true)
    async loadList(
        this: Handler, args: { domainId: string; trainingLanguage?: AssignmentLanguage }, groupPicked: string[] = [], teacherPick?: number, page = 1, q = '',
        fromDate = '', toDate = '', classQ = '', classGroupPicked: string[] = [],
        classTeacherPick?: number, classFromDate = '', classToDate = '',
        homeworkStatusPicked: string[] = [], homeworkStatusSetPick = 0, homeworkScrollPick = 0,
    ) {
        const { domainId, trainingLanguage } = args;
        const courseLanguages = trainingLanguage ? await assignmentCourseLanguages(domainId) : null;
        const languageFilter = trainingLanguage && courseLanguages && assignmentLanguageFilter(trainingLanguage,
            [...courseLanguages].filter(([, language]) => language === trainingLanguage).map(([id]) => new ObjectId(id)));
        const canViewAll = this.user.hasPerm(PERM.PERM_VIEW_HIDDEN_HOMEWORK);
        const loggedIn = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        // 管理员 = 能管全部分组（域主与 root 有这一位，教师只有 MANAGE_GROUP）；教师 = 其余能看全部作业的人
        const isAdmin = managesAllGroups(this.user);
        const isTeacher = !isAdmin && canViewAll;
        // 能看到的小组：管理员全部、教师只有自己名下的、学生只有自己加入的
        const groups = await UserModel.listGroup(domainId, canViewAll ? undefined : this.user._id);
        const ownedGroups = groups.filter((gdoc) => groupOwnedBy(gdoc, this.user._id));
        const visibleGroups = isAdmin ? groups : isTeacher ? ownedGroups : groups;
        // 没有 owner 的老组算在管理员头上，选教师的时候才有人能认领它们
        const adminUids = isAdmin ? await groupAdminUids(domainId) : new Set<number>();
        const ownerUidsOf = (gdoc: { owner?: number, maintainers?: number[] }) => groupOwnerUids(gdoc, adminUids);
        // 「教师」下拉只给管理员：候选 = 名下有组的 + 发过作业的 + 管理员自己，再要求这个人建得了作业
        let teacherOptions: { uid: number, name: string }[] = [];
        if (isAdmin) {
            const candidates = new Set<number>(adminUids);
            for (const gdoc of groups) {
                if (typeof gdoc.owner === 'number') candidates.add(gdoc.owner);
                for (const uid of gdoc.maintainers || []) candidates.add(uid);
            }
            const owners = await ContestModel.getMulti(domainId, { rule: 'homework' })
                .project<{ owner?: number }>({ owner: 1 })
                .toArray();
            for (const tdoc of owners) if (typeof tdoc.owner === 'number') candidates.add(tdoc.owner);
            if (teacherPick) candidates.add(teacherPick);
            if (classTeacherPick) candidates.add(classTeacherPick);
            // 用 getList 而不是 getListForRender：要按权限位筛掉「能出现但建不了作业」的人
            const dict = candidates.size ? await UserModel.getList(domainId, [...candidates]) : {};
            teacherOptions = [...candidates]
                .filter((uid) => !HIDDEN_DOMAIN_USER_IDS.has(uid))
                .filter((uid) => dict[uid]?.hasPerm(PERM.PERM_CREATE_HOMEWORK))
                .map((uid) => ({ uid, name: dict[uid].displayName || dict[uid].uname || `#${uid}` }))
                .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
        }

        const preference = isAdmin
            ? await db.collection('dtoj_homework_preferences').findOne({ _id: homeworkPreferenceId(domainId, this.user._id, trainingLanguage) })
            : null;
        const validDefault = (savedTeacher = 0) => (
            teacherOptions.some(({ uid }) => uid === savedTeacher) ? savedTeacher : 0
        );
        const defaultTeacher = validDefault(preference?.defaultTeacher);
        const classroomDefaultTeacher = validDefault(preference?.classroomDefaultTeacher);
        // 省略筛选参数时应用偏好；显式传 0 表示临时查看全部。
        const teacher = isAdmin ? (teacherPick ?? defaultTeacher) : null;
        const classTeacher = isAdmin ? (classTeacherPick ?? classroomDefaultTeacher) : null;
        // 组名里可能有中文和空格，所以不用 Types.Name 做 saslprep 归一化，直接跟库里的名字比
        const groupNames = visibleGroups.map((gdoc) => gdoc.name);
        const picked = [...new Set(groupPicked.map((name) => (name || '').trim()).filter(Boolean))];
        const unknown = picked.find((name) => !groupNames.includes(name));
        if (unknown) throw new NotAssignedError(unknown);

        const myGroups = loggedIn ? await myHomeworkGroups(domainId, this.user._id) : [];
        const classroomGroups = (canViewAll ? visibleGroups.map((gdoc) => gdoc.name) : myGroups)
            .filter((name) => !/^\d+$/.test(name));
        const pickedClassGroups = [...new Set(classGroupPicked.map((name) => (name || '').trim()).filter(Boolean))];
        const unknownClassGroup = pickedClassGroups.find((name) => !classroomGroups.includes(name));
        if (unknownClassGroup) throw new NotAssignedError(unknownClassGroup);
        const attended = loggedIn ? await myAttendedHomeworkIds(domainId, this.user._id) : new Set<string>();
        const tz = this.user.timeZone || 'Asia/Shanghai';
        const canPreviewClassroom = (isAdmin || isTeacher) && canManageGroups(this.user);

        // 学生看所属小组，教师看自己管理的小组，管理员看全部小组；开课后持续可见。
        // 学生的训练章节课时一开放就自动加入课程；TrainingModel.enroll 对重复参加有幂等保护。
        const classroomLessons: any[] = [];
        let classroomRefreshAt: number | null = null;
        let jcCatalogCache: Awaited<ReturnType<typeof fetchJoycodeCatalog>> | undefined;
        const getJcCatalog = async () => (
            jcCatalogCache === undefined ? (jcCatalogCache = await fetchJoycodeCatalog()) : jcCatalogCache
        );
        const defaultWeek = moment().tz(tz);
        const defaultClassFrom = defaultWeek.clone().startOf('isoWeek').format('YYYY-MM-DD');
        const defaultClassTo = defaultWeek.clone().endOf('isoWeek').format('YYYY-MM-DD');
        let classFrom = classFromDate;
        let classTo = classToDate;
        const classWeekDefault = !classFrom && !classTo;
        if (classWeekDefault) {
            classFrom = defaultClassFrom;
            classTo = defaultClassTo;
        }
        if (classFrom && classTo && classFrom > classTo) [classFrom, classTo] = [classTo, classFrom];
        if (loggedIn && classroomGroups.length) {
            const now = new Date();
            const teacherGroups = classTeacher
                ? visibleGroups.filter((gdoc) => ownerUidsOf(gdoc).has(classTeacher)).map((gdoc) => gdoc.name)
                : classroomGroups;
            const allowedClassGroups = teacherGroups.filter((name) => classroomGroups.includes(name));
            const selectedClassGroups = pickedClassGroups.length
                ? allowedClassGroups.filter((name) => pickedClassGroups.includes(name))
                : allowedClassGroups;
            const classroomFilter: Record<string, any> = {
                domainId,
                group: { $in: selectedClassGroups },
                ...(!canPreviewClassroom ? { startAt: { $lte: now } } : {}),
            };
            const classFromAt = classFrom ? moment.tz(classFrom, 'YYYY-MM-DD', tz).startOf('day').toDate() : null;
            const classToAt = classTo ? moment.tz(classTo, 'YYYY-MM-DD', tz).endOf('day').toDate() : null;
            const classroomConditions = [
                languageFilter,
                classFromAt && { endAt: { $gte: classFromAt } },
                classToAt && { startAt: { $lte: classToAt } },
            ].filter(Boolean);
            if (classroomConditions.length) classroomFilter.$and = classroomConditions;
            if (classQ) {
                const escaped = escapeRegExp(classQ.toLowerCase());
                const pattern = new RegExp(classQ.length >= 2 ? escaped : `\\A${escaped}`, 'gim');
                classroomFilter.$or = [{ title: pattern }, { group: pattern }];
            }
            const activeDocs = await db.collection(LESSON_COLL).find(classroomFilter)
                .sort({ startAt: 1, _id: 1 }).toArray();
            const upcoming = canPreviewClassroom ? [] : await db.collection(LESSON_COLL).find({
                domainId,
                group: { $in: selectedClassGroups },
                startAt: { $gt: now },
                ...languageFilter,
            }).sort({ startAt: 1 }).limit(1).toArray();
            const trainingIds = [...new Map(activeDocs
                .map((lesson) => lesson.trainingId)
                .filter((id): id is ObjectId => id instanceof ObjectId)
                .map((id) => [id.toHexString(), id])).values()];
            const trainingDocs = trainingIds.length
                ? await TrainingModel.getMulti(domainId, { docId: { $in: trainingIds } }).toArray()
                : [];
            const trainingById = new Map(trainingDocs.map((doc) => [doc.docId.toHexString(), doc]));
            if (!canViewAll) {
                for (const id of trainingIds) {
                    if (!trainingById.has(id.toHexString())) continue;
                    try {
                        // eslint-disable-next-line no-await-in-loop
                        await TrainingModel.enroll(domainId, id, this.user._id);
                    } catch (err) {
                        const name = String((err as any)?.name || (err as any)?.constructor?.name || '');
                        if (!name.includes('TrainingAlreadyEnroll')) throw err;
                    }
                }
            }
            const classroomPids = [...new Set(activeDocs.flatMap((lesson) => lesson.pids || []))];
            const groupLabels = new Map(visibleGroups.map((group) => [group.name, group.displayName || group.name]));
            const classroomNeedsJc = activeDocs.some((lesson) => parseJoycodeLevelIds(lesson.joycodeLevels).length > 0);
            const [classroomPdict, classroomCatalog] = await Promise.all([
                ProblemModel.getList(domainId, classroomPids, true, false),
                classroomNeedsJc ? getJcCatalog() : Promise.resolve(null),
            ]);
            classroomLessons.push(...activeDocs.map((lesson) => {
                const training = lesson.trainingId ? trainingById.get(lesson.trainingId.toHexString()) : null;
                const problems = (lesson.pids || []).filter((pid: number) => canPreviewClassroom
                    || classroomRequiresProblem(lesson, pid, this.user._id)).map((pid: number) => {
                    const pdoc = classroomPdict[pid];
                    return {
                        pid,
                        title: pdoc?.title || '题目当前不可见',
                        url: pdoc ? this.url('problem_detail', { pid: pdoc.pid || pid, query: { clid: lesson._id } }) : '',
                    };
                });
                const jcIds = parseJoycodeLevelIds(lesson.joycodeLevels);
                const jcLang = normalizeJoycodeLang(lesson.joycodeLang);
                const joycodeLevels = jcIds.length ? resolveJoycodeLevels(jcIds, classroomCatalog).map((lv) => ({
                    ...lv,
                    url: joycodeLevelLaunchUrl(lv.levelId, jcLang),
                })) : [];
                return {
                    id: lesson._id,
                    title: lesson.title,
                    group: lesson.group,
                    groupLabel: groupLabels.get(lesson.group) || lesson.group,
                    upcoming: lesson.startAt > now,
                    start: moment(lesson.startAt).tz(tz).format('YYYY-MM-DD HH:mm'),
                    end: moment(lesson.endAt).tz(tz).format('YYYY-MM-DD HH:mm'),
                    trainingId: training?.docId,
                    trainingTitle: training?.title,
                    problems,
                    joycodeLevels,
                    joycodeLang: jcLang,
                    joycodeLangLabel: joycodeLangLabel(jcLang),
                    totalCount: problems.length + joycodeLevels.length,
                };
            }));
            const nextTransition = upcoming[0]?.startAt.getTime();
            if (nextTransition) classroomRefreshAt = nextTransition;
        }

        const filter: Record<string, any> = { rule: 'homework', ...(languageFilter ? { $and: [languageFilter] } : {}) };
        if (isTeacher) {
            // 自己发的（含按 uid 布置的）or 分到自己名下小组的
            filter.$and = [...(filter.$and || []), {
                $or: [
                    { owner: this.user._id },
                    { maintainer: this.user._id },
                    { assign: { $in: ownedGroups.map((gdoc) => gdoc.name) } },
                ],
            }];
        } else if (teacher) {
            // 管理员的「教师」筛选，口径与教师自己看到的范围一致
            filter.$and = [...(filter.$and || []), {
                $or: [
                    { owner: teacher },
                    { maintainer: teacher },
                    { assign: { $in: groups.filter((gdoc) => ownerUidsOf(gdoc).has(teacher)).map((gdoc) => gdoc.name) } },
                ],
            }];
        } else if (!canViewAll) {
            const scope: Record<string, any>[] = [
                { owner: this.user._id },
                { maintainer: this.user._id },
                { assign: { $in: myGroups } },
            ];
            if (attended.size) scope.push({ _id: { $in: [...attended] } });
            filter.$or = scope;
        }
        if (picked.length) filter.assign = { $in: picked };
        if (q) {
            const escaped = escapeRegExp(q.toLowerCase());
            filter.title = { $regex: new RegExp(q.length >= 2 ? escaped : `\\A${escaped}`, 'gim') };
        }

        // 时间范围按用户所在时区整天算：起那天 00:00、止那天 23:59:59。
        // 只要作业的进行期（开始 → 最终截止）跟这段时间有重叠就列出来，
        // 这样查「这周要做哪些作业」时，跨周的作业不会漏掉。
        const defaultToday = moment().tz(tz);
        const defaultFrom = defaultToday.clone().startOf('isoWeek').subtract(1, 'week').format('YYYY-MM-DD');
        const defaultTo = defaultToday.format('YYYY-MM-DD');
        let from = fromDate;
        let to = toDate;
        const hasHomeworkDateRange = Object.hasOwn(this.request.query, 'from')
            || Object.hasOwn(this.request.query, 'to');
        if (!from && !to && !hasHomeworkDateRange) {
            from = defaultFrom;
            to = defaultTo;
        }
        if (from && to && from > to) [from, to] = [to, from];
        const fromAt = from ? moment.tz(from, 'YYYY-MM-DD', tz).startOf('day').toDate() : null;
        const toAt = to ? moment.tz(to, 'YYYY-MM-DD', tz).endOf('day').toDate() : null;
        if (fromAt || toAt) {
            const range: Record<string, any> = {};
            if (toAt) range.beginAt = { $lte: toAt };
            if (fromAt) range.endAt = { $gte: fromAt };
            // 权限那一段已经占了 $or，日期条件用 $and 单独放，免得把范围写串
            filter.$and = [...(filter.$and || []), range];
        }

        const validHomeworkStatuses = ['in-progress', 'finished', 'late', 'done', 'soon'];
        const homeworkStatus = homeworkStatusSetPick
            ? [...new Set(homeworkStatusPicked.filter((status) => validHomeworkStatuses.includes(status)))]
            : ['in-progress'];
        if (homeworkStatus.length) {
            const candidates = await ContestModel.getMulti(domainId, filter)
                .sort({ penaltySince: -1, endAt: -1, beginAt: -1, _id: -1 }).toArray();
            const candidateStats = canViewAll
                ? await homeworkRosterStats(domainId, candidates)
                : new Map<string, { roster: Set<number> | null, claimed: Set<number> }>();
            const completed = canViewAll
                ? await classCompletedHomeworks(domainId, candidates, candidateStats)
                : loggedIn
                    ? await myCompletedHomeworks(domainId, this.user._id, candidates)
                    : new Set<string>();
            const statusIds = candidates.filter((tdoc) => {
                const clock = ContestModel.isExtended(tdoc) ? 'late'
                    : ContestModel.isDone(tdoc) ? 'done'
                        : ContestModel.isNotStarted(tdoc) ? 'soon'
                            : 'in-progress';
                const status = tdoc.homeworkCompletedAt
                    || (clock === 'in-progress' && completed.has(String(tdoc.docId)))
                    ? 'finished'
                    : clock;
                return homeworkStatus.includes(status);
            }).map((tdoc) => tdoc.docId);
            filter._id = { $in: statusIds };
        }

        const cursor = ContestModel.getMulti(domainId, filter)
            .sort({ beginAt: 1, _id: 1 });
        const [tdocs, tpcount] = await this.paginate(cursor, page, 'contest');

        // 月历只画当前页：未开始/进行中的作业只占截止那天，结束的才画真实区间
        const calendar = [];
        for (const tdoc of tdocs) {
            const cal = { ...tdoc, url: this.url('homework_detail', { tid: tdoc.docId }) };
            if (ContestModel.isExtended(tdoc) || ContestModel.isDone(tdoc)) {
                cal.endAt = tdoc.endAt;
                cal.penaltySince = tdoc.penaltySince;
            } else cal.endAt = tdoc.penaltySince;
            calendar.push(cal);
        }

        // 行上要标「待认领 / 已认领」：assign 命中我就是分给我的，attend 记录我认领过没有
        const groupSet = new Set(myGroups);
        // 已认领 / 未认领都以名单为准：老师改过分配之后，被移出名单的人
        // 之前的认领记录还在库里，但那已经不算这次作业的成绩了。
        // 这两列只有看得到的人需要算，学生那边模板不渲染。
        const stats = canViewAll
            ? await homeworkRosterStats(domainId, tdocs)
            : new Map<string, { roster: Set<number> | null, claimed: Set<number> }>();
        // 徽章上的「已完成」：全员/本人全 AC，或老师手动结束作业
        const myDone = loggedIn ? await myCompletedHomeworks(domainId, this.user._id, tdocs) : new Set<string>();
        const classDone = canViewAll ? await classCompletedHomeworks(domainId, tdocs, stats) : new Set<string>();
        const homeworkPids = [...new Set(tdocs.flatMap((tdoc) => tdoc.pids || []))];
        const homeworkNeedsJc = tdocs.some((tdoc) => parseJoycodeLevelIds(tdoc.joycodeLevels).length > 0);
        const [homeworkPdict, homeworkCatalog] = await Promise.all([
            ProblemModel.getList(
                domainId, homeworkPids, true, false, ProblemModel.PROJECTION_CONTEST_LIST,
            ),
            homeworkNeedsJc ? getJcCatalog() : Promise.resolve(null),
        ]);
        const rows = tdocs.map((tdoc) => {
            const stat = stats.get(String(tdoc.docId));
            const jcIds = parseJoycodeLevelIds(tdoc.joycodeLevels);
            const jcLang = normalizeJoycodeLang(tdoc.joycodeLang);
            const hwJoycodeLevels = jcIds.length ? resolveJoycodeLevels(jcIds, homeworkCatalog).map((lv) => ({
                ...lv,
                url: joycodeLevelLaunchUrl(lv.levelId, jcLang),
            })) : [];
            return {
                ...tdoc,
                hwProblems: (tdoc.pids || []).slice(0, 2)
                    .map((pid) => homeworkPdict[pid]?.title)
                    .filter((title): title is string => Boolean(title)),
                hwJoycodeLevels,
                hwJoycodeLang: jcLang,
                hwJoycodeLangLabel: joycodeLangLabel(jcLang),
                hwAssigned: (tdoc.assign || []).some((name) => groupSet.has(name)),
                hwAttended: attended.has(String(tdoc.docId)),
                hwCompleted: (canViewAll ? classDone : myDone).has(String(tdoc.docId)),
                hwClaimed: stat ? stat.claimed.size : (tdoc.attend || 0),
                hwUnclaimed: stat?.roster ? Math.max(0, stat.roster.size - stat.claimed.size) : null,
            };
        });

        // 合并建议：同一批人收到了好几份作业，就给一个一键并成一份的入口。
        // 只对能改作业的人算；扫的是当前筛选条件下的全部作业而不是当前页，
        // 免得同一批人的作业正好分在两页时漏掉。
        const mergeGroups = [];
        if (this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK) || this.user.hasPerm(PERM.PERM_CREATE_HOMEWORK)) {
            const canEditAll = this.user.hasPerm(PERM.PERM_EDIT_HOMEWORK);
            const candidates = (await ContestModel.getMulti(domainId, filter).toArray())
                .filter((tdoc) => canEditAll || this.user.own(tdoc));
            // 「已认领」按名单口径，和作业行上那一列保持一致
            const candidateStats = await homeworkRosterStats(domainId, candidates);
            // 已结束但没人认领、没交过题的作业也允许并进来：它们只贡献题目，没有历史可改
            const empty = await emptyHomeworks(domainId, candidates);
            const mergeCourseLanguages = courseLanguages || await assignmentCourseLanguages(
                domainId, candidates.flatMap((doc) => !doc.assignmentLanguage && doc.trainingId ? [doc.trainingId] : []),
            );
            const mergeGroupsRaw = homeworkMergeGroups(
                candidates, (tdoc) => empty.has(String(tdoc.docId)),
                (tdoc) => assignmentLanguage(tdoc.assignmentLanguage) || mergeCourseLanguages.get(String(tdoc.trainingId)),
            );
            // 按人布置的 assign 存的是 uid，直接摊出来就是「16」，这里换成学生名
            const numUids = new Set<number>();
            for (const mergeGroup of mergeGroupsRaw) {
                for (const name of mergeGroup.assign) if (/^\d+$/.test(name)) numUids.add(+name);
            }
            const numUdict = numUids.size
                ? await UserModel.getListForRender(domainId, [...numUids], false)
                : {};
            const nameOf = (uid: number) => numUdict[uid]?.displayName || numUdict[uid]?.uname;
            const when = (date: Date) => moment(date).tz(this.user.timeZone || 'Asia/Shanghai').format('M-D H:mm');
            for (const merge of mergeGroupsRaw) {
                const target = pickMergeTarget(merge.tdocs);
                const pidCount = mergedPids(merge.tdocs).length;
                const jcCount = mergedJoycodeLevels(merge.tdocs).length;
                mergeGroups.push({
                    key: merge.key,
                    label: mergeAssignLabel(merge.assign, nameOf),
                    pids: pidCount,
                    joycodeLevels: jcCount,
                    totalItems: pidCount + jcCount,
                    targetTid: String(target.docId),
                    targetTitle: target.title,
                    tdocs: merge.tdocs.map((tdoc) => ({
                        tid: String(tdoc.docId),
                        title: tdoc.title,
                        pids: (tdoc.pids || []).length,
                        joycodeLevels: parseJoycodeLevelIds(tdoc.joycodeLevels).length,
                        done: ContestModel.isDone(tdoc),
                        beginText: when(tdoc.beginAt),
                        penaltyText: when(tdoc.penaltySince),
                        attend: candidateStats.get(String(tdoc.docId))?.claimed.size ?? (tdoc.attend || 0),
                    })),
                });
            }
        }

        // 小组选项：名字 + 归谁管，管理员选完教师后前端按归属账号过滤这张表
        const allOwnerUids = [...new Set(visibleGroups.flatMap((gdoc) => [...ownerUidsOf(gdoc)]))];
        const ownerDict = allOwnerUids.length ? await UserModel.getListForRender(domainId, allOwnerUids, false) : {};
        const nameOfOwner = (uid?: number) => (typeof uid === 'number'
            ? ownerDict[uid]?.displayName || ownerDict[uid]?.uname || `#${uid}`
            : '');
        const groupOptions = visibleGroups
            .filter((gdoc) => !Number.isSafeInteger(+gdoc.name))
            .map((gdoc) => {
                const owners = [...ownerUidsOf(gdoc)];
                return {
                    name: gdoc.name,
                    label: gdoc.displayName || gdoc.name,
                    owners,
                    // 老组没有 owner，标成「管理员」，跟小组管理页的叫法一致
                    ownerName: typeof gdoc.owner === 'number'
                        ? nameOfOwner(gdoc.owner)
                        : (owners.length ? '管理员' : ''),
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

        const isDefaultHomeworkDates = from === defaultFrom && to === defaultTo;
        const isDefaultClassDates = classFrom === defaultClassFrom && classTo === defaultClassTo;
        const isDefaultHomeworkStatus = homeworkStatus.length === 1 && homeworkStatus[0] === 'in-progress';
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (isAdmin && (teacher || 0) !== defaultTeacher) params.set('teacher', String(teacher || 0));
        for (const name of picked) params.append('group', name);
        if (!isDefaultHomeworkDates) {
            if (from) params.set('from', from);
            else if (hasHomeworkDateRange) params.set('from', '');
            if (to) params.set('to', to);
            else if (hasHomeworkDateRange) params.set('to', '');
        }
        if (classQ) params.set('classQ', classQ);
        for (const name of pickedClassGroups) params.append('classGroup', name);
        if (isAdmin && (classTeacher || 0) !== classroomDefaultTeacher) params.set('classTeacher', String(classTeacher || 0));
        if (!isDefaultClassDates) {
            if (classFrom) params.set('classFrom', classFrom);
            if (classTo) params.set('classTo', classTo);
        }
        if (!isDefaultHomeworkStatus) {
            params.set('homeworkStatusSet', '1');
            for (const status of homeworkStatus) params.append('homeworkStatus', status);
        }
        return {
            tdocs: rows,
            classroomLessons,
            classroomRefreshAt,
            calendar,
            mergeGroups,
            tpcount,
            page,
            qs: params.toString(),
            isAdmin,
            teacher,
            teacherOptions,
            defaultTeacher,
            classroomDefaultTeacher,
            groupOptions,
            group: picked,
            classGroup: pickedClassGroups,
            q,
            from,
            to,
            defaultFrom,
            defaultTo,
            classQ,
            classFrom,
            classTo,
            defaultClassFrom,
            defaultClassTo,
            classTeacher,
            homeworkStatus,
            homeworkScroll: homeworkScrollPick,
            classWeekDefault,
            canPreviewClassroom,
            classroomGroups,
            showClassroom: loggedIn,
            hwSelfOnly: !canViewAll && loggedIn,
        };
    }
}

export async function loadTrainingHomework(handler: Handler, domainId: string, trainingLanguage: AssignmentLanguage) {
    if (!handler.user.hasPerm(PERM.PERM_VIEW_HOMEWORK)) return null;
    const list = await DtojHomeworkMainHandler.prototype.loadList.call(handler, {
        ...handler.args,
        domainId,
        trainingLanguage,
        page: handler.args.homeworkPage,
        q: handler.args.homeworkQ,
    });
    const courseFilters = ['page', 'q', 'direction', 'kind', 'gesp', 'curriculum']
        .map((name) => ({ name, value: queryOf(handler, name) }));
    const params = new URLSearchParams(list.qs);
    params.delete('q');
    if (list.q) params.set('homeworkQ', list.q);
    for (const { name, value } of courseFilters) if (value) params.set(name, value);
    return { ...list, qs: params.toString(), courseFilters, trainingLanguage };
}

/** 教师查看课堂练习时，按组员的每题最新记录汇总进度。 */
interface ClassroomProblemScope extends Record<string, unknown> {
    problemAssignees?: Record<number, number[]>;
}

function classroomRequiresProblem(lesson: ClassroomProblemScope, pid: number, uid: number) {
    const assignees = lesson.problemAssignees?.[pid];
    return !assignees?.length || assignees.includes(uid);
}

async function classroomGroupProgress(domainId: string, uids: number[], pids: number[], lesson: ClassroomProblemScope & { _id: ObjectId }) {
    const artworks = await db.collection('dtoj_turtle_artwork').aggregate<{
        uid: number; pid: number; outcome: string; createdAt: Date;
    }>([
        { $match: { domainId, contextType: 'classroom', contextId: lesson._id, uid: { $in: uids }, pid: { $in: pids } } },
        { $sort: { version: -1, _id: -1 } },
        { $group: { _id: { uid: '$uid', pid: '$pid' }, outcome: { $first: '$outcome' }, createdAt: { $first: '$createdAt' } } },
        { $project: { uid: '$_id.uid', pid: '$_id.pid', outcome: 1, createdAt: 1 } },
    ]).toArray();
    const workByStudentProblem = new Map(artworks.map((work) => [`${work.uid}:${work.pid}`, work]));
    const statusRows = await Promise.all(uids.map(async (uid) => [
        uid,
        pids.length ? await ProblemModel.getListStatus(domainId, uid, pids) : {},
    ] as const));
    const statusByUid = new Map<number, Record<number, any>>();
    for (const [uid, statuses] of statusRows) statusByUid.set(uid, statuses);
    const recordIds = [...new Map(statusRows.flatMap(([, statuses]) => Object.values(statuses)
        .filter((status: any) => status.rid instanceof ObjectId)
        .map((status: any) => [status.rid.toHexString(), status.rid] as const))).values()];
    const records = recordIds.length ? await RecordModel.getMulti(domainId, {
        _id: { $in: recordIds }, uid: { $in: uids }, pid: { $in: pids },
    }).project<{ _id: ObjectId, uid: number, pid: number, status: number }>({
        _id: 1, uid: 1, pid: 1, status: 1,
    }).toArray() : [];
    const recordById = new Map(records.map((record) => [record._id.toHexString(), record]));
    const byPid: Record<number, { ac: number, submitted: number, total: number, lastAt: Date | null }> = {};
    for (const pid of pids) byPid[pid] = { ac: 0, submitted: 0, total: uids.filter((uid) => classroomRequiresProblem(lesson, pid, uid)).length, lastAt: null };

    const rows = uids.map((uid) => {
        let done = 0;
        let submitted = 0;
        let lastAt: Date | null = null;
        const statuses = statusByUid.get(uid) || {};
        const required = pids.filter((pid) => classroomRequiresProblem(lesson, pid, uid));
        for (const pid of required) {
            const status = statuses[pid];
            const work = workByStudentProblem.get(`${uid}:${pid}`);
            if (!status && !work) continue;
            const record = status?.rid instanceof ObjectId ? recordById.get(status.rid.toHexString()) : null;
            const statusCode = record?.status ?? status?.status;
            const cell = byPid[pid];
            submitted += 1;
            cell.submitted += 1;
            if (work ? work.outcome === 'accepted' : statusCode === STATUS.STATUS_ACCEPTED) {
                done += 1;
                cell.ac += 1;
            }
            const at = work?.createdAt || record?._id.getTimestamp?.();
            if (at && (!lastAt || at > lastAt)) lastAt = at;
            if (at && (!cell.lastAt || at > cell.lastAt)) cell.lastAt = at;
        }
        return { uid, done, submitted, total: required.length, lastAt };
    }).sort((a, b) => (a.done - b.done) || (a.uid - b.uid));

    return { rows, byPid };
}

function isTheoryPaper(pdoc: { tag?: string[], config?: any }) {
    if ((pdoc.tag || []).some((tag) => String(tag).includes('理论'))) return true;
    let config = pdoc.config;
    if (typeof config === 'string') {
        try { config = yaml.load(config); } catch { config = null; }
    }
    return config?.type === 'objective';
}

/** 课堂成绩表：编程题显示判题状态，理论试卷显示最近一次得分。 */
async function classroomScoreboardRows(domainId: string, uids: number[], pids: number[], theoryPids: Set<number>, lesson: ClassroomProblemScope) {
    const statusRows = await Promise.all(uids.map(async (uid) => [
        uid,
        pids.length ? await ProblemModel.getListStatus(domainId, uid, pids) : {},
    ] as const));
    const statusByUid = new Map<number, Record<number, any>>();
    for (const [uid, statuses] of statusRows) statusByUid.set(uid, statuses);
    const recordIds = [...new Map(statusRows.flatMap(([, statuses]) => Object.values(statuses)
        .filter((status: any) => status.rid instanceof ObjectId)
        .map((status: any) => [status.rid.toHexString(), status.rid] as const))).values()];
    const records = recordIds.length ? await RecordModel.getMulti(domainId, {
        _id: { $in: recordIds }, uid: { $in: uids }, pid: { $in: pids },
    }).project<{ _id: ObjectId, uid: number, pid: number, status: number, score?: number, contest?: ObjectId }>({
        _id: 1, uid: 1, pid: 1, status: 1, score: 1, contest: 1,
    }).toArray() : [];
    const recordById = new Map(records.map((record) => [record._id.toHexString(), record]));

    return uids.map((uid) => {
        let done = 0;
        let submitted = 0;
        let lastAt: Date | null = null;
        const statuses = statusByUid.get(uid) || {};
        const problems = pids.map((pid) => {
            const status = statuses[pid];
            const scored = theoryPids.has(pid);
            if (!classroomRequiresProblem(lesson, pid, uid)) return { pid, state: 'unassigned', statusText: '无需完成', rid: null, scored };
            if (!status) return { pid, state: 'todo', statusText: '—', rid: null, scored };
            const record = status.rid instanceof ObjectId ? recordById.get(status.rid.toHexString()) : null;
            const statusCode = record?.status ?? status.status;
            const statusKey = statusCode as STATUS;
            const isAccepted = statusCode === STATUS.STATUS_ACCEPTED;
            const isPending = [
                STATUS.STATUS_WAITING, STATUS.STATUS_FETCHED,
                STATUS.STATUS_COMPILING, STATUS.STATUS_JUDGING,
            ].includes(statusKey);
            const at = record?._id.getTimestamp?.()
                || (status.rid instanceof ObjectId ? status.rid.getTimestamp() : null);
            const score = Number(record?.score ?? status.score);
            submitted += 1;
            if (isAccepted) done += 1;
            if (at && (!lastAt || at > lastAt)) lastAt = at;
            return {
                pid,
                scored,
                state: isAccepted ? 'accepted' : isPending ? 'pending' : 'attempted',
                statusText: scored
                    ? (isPending ? '评测中' : (Number.isFinite(score) ? String(score) : '—'))
                    : (isAccepted ? 'AC' : isPending ? '评测中' : STATUS_SHORT_TEXTS[statusKey] || '已提交'),
                rid: record && !record.contest ? record._id : null,
            };
        });
        return { uid, done, submitted, total: pids.filter((pid) => classroomRequiresProblem(lesson, pid, uid)).length, lastAt, problems };
    }).sort((a, b) => (b.done - a.done) || (b.submitted - a.submitted) || (a.uid - b.uid));
}

/** 学生查看已开放课时；管理该组的教师可以提前查看题单。 */
class DtojClassroomLessonHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    @query('fromTraining', Types.String, true)
    async get(domainId: string, id: ObjectId, fromTraining?: string) {
        const lesson = await db.collection(LESSON_COLL).findOne({ _id: id, domainId });
        if (!lesson) throw new NotAssignedError('classroom practice', id);

        const groups = await myHomeworkGroups(domainId, this.user._id);
        const managedGroups = await manageableGroups(domainId, this.user);
        const managedGroup = managedGroups.find((group) => group.name === lesson.group);
        if (lesson.startAt > new Date() && !managedGroup) throw new NotAssignedError('classroom practice', id);
        const canViewGroupProgress = !!managedGroup
            || this.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD);
        if (!groups.includes(lesson.group) && !canViewGroupProgress) {
            throw new NotAssignedError('classroom practice', id);
        }

        // 学生页只展示自己的提交；教师与有隐藏成绩查看权的管理员沿用作业详情的口径看全组。
        const groupDoc = managedGroup || (canViewGroupProgress
            ? (await UserModel.listGroup(domainId, undefined, [lesson.group])).find((group) => group.name === lesson.group)
            : null);

        const pids = [...new Set<number>(lesson.pids || [])]
            .filter((pid) => canViewGroupProgress || classroomRequiresProblem(lesson, pid, this.user._id));
        const pdict = pids.length ? await ProblemModel.getList(domainId, pids, true, false) : {};
        // Numeric document IDs are valid problem routes even when a problem has no textual pid/slug.
        // getList returns a default document (docId 0) for problems the viewer cannot access.
        const visiblePids = pids.filter((pid) => pdict[pid]?.docId === pid);
        const statusDict = visiblePids.length
            ? await ProblemModel.getListStatus(domainId, this.user._id, visiblePids)
            : {};
        const recordIds = [...new Map(Object.values(statusDict)
            .filter((status) => status.rid instanceof ObjectId)
            .map((status) => [status.rid.toHexString(), status.rid])).values()];
        const recordRows = recordIds.length ? await RecordModel.getMulti(domainId, {
            uid: this.user._id,
            pid: { $in: visiblePids },
            _id: { $in: recordIds },
        }).project<{ _id: ObjectId, status: number }>({ _id: 1, status: 1 }).toArray() : [];
        const recordDict = Object.fromEntries(recordRows.map((record) => [record._id.toHexString(), record]));

        const reviewDocs = visiblePids.length
            ? await db.collection('dtoj_homework_review').find({
                domainId, tid: id, uid: this.user._id, pid: { $in: visiblePids },
            }).sort({ rid: 1 }).toArray()
            : [];
        const reviewsByPid = new Map<number, Array<{
            attemptNumber: number, outcome: string, feedback: string, attachments: any[], rid: ObjectId,
        }>>();
        const attemptsByPid = new Map<number, number>();
        for (const review of reviewDocs) {
            const list = reviewsByPid.get(review.pid) || [];
            const attemptNumber = (attemptsByPid.get(review.pid) || 0) + 1;
            attemptsByPid.set(review.pid, attemptNumber);
            list.push(...homeworkReviewEntries(review).map((entry) => ({
                ...entry, attemptNumber, attachments: entry.attachments || [], rid: review.rid,
            })));
            reviewsByPid.set(review.pid, list);
        }
        const personalWorks = await db.collection('dtoj_turtle_artwork').find({
            domainId, contextType: 'classroom', contextId: id, uid: this.user._id, pid: { $in: visiblePids },
        }).sort({ version: -1, _id: -1 }).project({ pid: 1, outcome: 1, createdAt: 1 }).toArray();
        const workByPid = new Map(personalWorks.reverse().map((work) => [work.pid, work]));
        const nowMs = Date.now();
        const personalProblems = pids.map((pid) => {
            const pdoc = pdict[pid];
            const availableProblem = pdoc?.docId === pid ? pdoc : null;
            const work = availableProblem && workByPid.get(pid);
            const status = availableProblem ? statusDict[pid] : null;
            const record = status?.rid ? recordDict[status.rid.toHexString()] : null;
            const statusCode = record?.status ?? status?.status;
            const statusKey = statusCode as STATUS;
            const isAccepted = statusKey === STATUS.STATUS_ACCEPTED;
            const isPending = [
                STATUS.STATUS_WAITING, STATUS.STATUS_FETCHED,
                STATUS.STATUS_COMPILING, STATUS.STATUS_JUDGING,
            ].includes(statusKey);
            const badgeMeta = trainingProblemBadges(availableProblem, nowMs);
            return {
                pid,
                title: availableProblem ? availableProblem.title : '题目当前不可见',
                url: availableProblem ? this.url('problem_detail', { pid: availableProblem.pid || pid, query: { clid: id } }) : '',
                ...badgeMeta,
                statusText: work
                    ? (work.outcome === 'accepted' ? '作品已通过' : work.outcome === 'partial' ? '基础达标·冲满贯' : work.outcome === 'revise' ? '需要订正' : '等待老师确认')
                    : !status ? '未提交'
                    : isAccepted ? '已通过'
                        : isPending ? '评测中' : `最近状态 ${STATUS_SHORT_TEXTS[statusKey] || '已提交'}`,
                state: work ? (work.outcome === 'accepted' ? 'accepted' : work.outcome === 'revise' ? 'attempted' : 'pending')
                    : !status ? 'todo' : isAccepted ? 'accepted' : isPending ? 'pending' : 'attempted',
                rid: record?._id,
                artworkAt: work ? work.createdAt : null,
                artworkUrl: work ? this.url('turtle_artwork_record', { pid, sid: work._id }) : '',
                reviews: reviewsByPid.get(pid) || [],
            };
        });

        const rosterUids = canViewGroupProgress
            ? [...new Set((groupDoc?.uids || []).filter((uid) => Number.isSafeInteger(uid) && uid > 0))]
            : [];
        const jcLevelIds = parseJoycodeLevelIds(lesson.joycodeLevels);
        const jcLang = normalizeJoycodeLang(lesson.joycodeLang);
        const jcQueryUids = jcLevelIds.length
            ? (canViewGroupProgress ? [...new Set([this.user._id, ...rosterUids])] : [this.user._id])
            : [];
        let groupProgress: Awaited<ReturnType<typeof classroomGroupProgress>> | null = null;
        let progressUsers: Record<number, any> = {};
        let studentNotes: Record<number, string> = {};
        const [gpTuple, jcCatalog, jcProgress] = await Promise.all([
            canViewGroupProgress
                ? Promise.all([
                    classroomGroupProgress(domainId, rosterUids, visiblePids, lesson),
                    UserModel.getListForRender(domainId, rosterUids, false),
                    studentNotesForUsers(domainId, rosterUids),
                ])
                : Promise.resolve(null),
            jcLevelIds.length ? fetchJoycodeCatalog() : Promise.resolve(null),
            jcLevelIds.length ? fetchJoycodeProgress(jcQueryUids, jcLevelIds) : Promise.resolve(null),
        ]);
        if (gpTuple) [groupProgress, progressUsers, studentNotes] = gpTuple;

        const joycodeAvailable = !jcLevelIds.length || jcProgress !== null;
        const resolvedJc = jcLevelIds.length ? resolveJoycodeLevels(jcLevelIds, jcCatalog) : [];
        const byJoycodeLevel: Record<string, { ac: number, submitted: number, total: number, lastAt: Date | null }> = {};
        if (canViewGroupProgress && resolvedJc.length) {
            for (const lv of resolvedJc) {
                const cell = { ac: 0, submitted: 0, total: rosterUids.length, lastAt: null as Date | null };
                for (const uid of rosterUids) {
                    const ev = evaluateJoycodeLevel(
                        jcProgress?.students?.[String(uid)], lv.levelId, jcLang,
                        jcProgress?.thresholds?.[lv.levelId] ?? lv.minStarsToPass,
                    );
                    if (ev.attempted) cell.submitted += 1;
                    if (ev.passed) cell.ac += 1;
                    if (ev.lastPlayedAt && (!cell.lastAt || ev.lastPlayedAt > cell.lastAt)) cell.lastAt = ev.lastPlayedAt;
                }
                byJoycodeLevel[lv.levelId] = cell;
            }
        }
        const ownJcStudent = jcProgress?.students?.[String(this.user._id)];
        const joycodeLevels = resolvedJc.map((lv) => {
            const ev = evaluateJoycodeLevel(
                ownJcStudent, lv.levelId, jcLang, jcProgress?.thresholds?.[lv.levelId] ?? lv.minStarsToPass,
            );
            return {
                ...lv,
                url: joycodeLevelLaunchUrl(lv.levelId, jcLang),
                requiredLang: jcLang,
                langLabel: joycodeLangLabel(jcLang),
                stars: ev.stars,
                passed: ev.passed,
                attempted: ev.attempted,
                linked: ev.linked,
                lastPlayedAt: ev.lastPlayedAt,
                clearedLanguages: ev.clearedLanguages,
                state: !joycodeAvailable ? 'unavailable'
                    : ev.passed ? 'accepted'
                        : ev.attempted ? 'attempted' : 'todo',
                statusText: !joycodeAvailable ? '暂时不可用'
                    : ev.passed ? '已通关'
                        : ev.attempted ? '已尝试' : '未开始',
                group: canViewGroupProgress ? (byJoycodeLevel[lv.levelId] || null) : null,
            };
        });
        const ojGroupRows = groupProgress ? groupProgress.rows : null;
        const joycodeGroupRows = groupProgress && resolvedJc.length
            ? rosterUids.map((uid) => {
                let done = 0;
                let submitted = 0;
                let lastAt: Date | null = null;
                const jcStudent = jcProgress?.students?.[String(uid)];
                for (const lv of resolvedJc) {
                    const ev = evaluateJoycodeLevel(
                        jcStudent, lv.levelId, jcLang, jcProgress?.thresholds?.[lv.levelId] ?? lv.minStarsToPass,
                    );
                    if (ev.passed) done += 1;
                    if (ev.attempted) submitted += 1;
                    if (ev.lastPlayedAt && (!lastAt || ev.lastPlayedAt > lastAt)) lastAt = ev.lastPlayedAt;
                }
                return {
                    uid,
                    done,
                    submitted,
                    total: resolvedJc.length,
                    lastAt,
                    linked: jcProgress ? !!jcStudent?.linked : null,
                };
            }).sort((a, b) => (a.done - b.done) || (a.uid - b.uid))
            : null;
        const rosterSet = new Set(rosterUids);
        const problems = personalProblems.map((problem) => ({
            ...problem,
            group: groupProgress?.byPid[problem.pid] || null,
            assignees: lesson.problemAssignees?.[problem.pid] || [],
            assigneesCoverRoster: coversAssignmentRoster(lesson.problemAssignees?.[problem.pid] || [], rosterSet),
        }));
        const acceptedCount = personalProblems.filter((problem) => problem.state === 'accepted').length
            + joycodeLevels.filter((lv) => lv.passed).length;
        const attemptedCount = personalProblems.filter((problem) => problem.state !== 'todo').length
            + joycodeLevels.filter((lv) => lv.attempted).length;
        const total = problems.length + joycodeLevels.length;
        const groupAcceptedCount = ojGroupRows?.reduce((sum, row) => sum + row.done, 0) || 0;
        const groupAttemptedCount = ojGroupRows?.reduce((sum, row) => sum + row.submitted, 0) || 0;
        const groupTotalCount = ojGroupRows?.reduce((sum, row) => sum + row.total, 0) || 0;
        const joycodeGroupAcceptedCount = joycodeGroupRows?.reduce((sum, row) => sum + row.done, 0) || 0;
        const joycodeGroupAttemptedCount = joycodeGroupRows?.reduce((sum, row) => sum + row.submitted, 0) || 0;
        const joycodeGroupTotalCount = joycodeGroupRows?.reduce((sum, row) => sum + row.total, 0) || 0;
        const tz = this.user.timeZone || 'Asia/Shanghai';
        const now = new Date();

        this.response.template = 'classroom_lesson_detail.html';
        this.response.body = {
            lessonId: id,
            classroomListUrl: this.url(assignmentTrainingRoute(fromTraining), { anchor: 'dtoj-classroom-title' }),
            title: lesson.title,
            group: lesson.group,
            startAt: Number(lesson.startAt),
            endAt: Number(lesson.endAt),
            start: moment(lesson.startAt).tz(tz).format('YYYY-MM-DD HH:mm'),
            end: moment(lesson.endAt).tz(tz).format('YYYY-MM-DD HH:mm'),
            state: now < lesson.startAt ? '未开始' : now < lesson.endAt ? '进行中' : '已结束',
            stateKey: now < lesson.startAt ? 'soon' : now < lesson.endAt ? 'live' : 'done',
            problems,
            ojTotal: problems.length,
            joycodeLevels,
            joycodeCount: joycodeLevels.length,
            joycodeLang: jcLang,
            joycodeLangLabel: joycodeLangLabel(jcLang),
            joycodeAvailable,
            joycodeLinked: !jcLevelIds.length || !jcProgress ? true : !!ownJcStudent?.linked,
            acceptedCount,
            attemptedCount,
            total,
            progress: total ? Math.round(acceptedCount * 100 / total) : 0,
            objectivePaperAvailable: !!managedGroup
                && (managesAllGroups(this.user) || lesson.owner === this.user._id)
                && (await classroomSingleObjectiveProblems(domainId, pids)).length >= 2,
            objectivePaperMerged: !!managedGroup && this.request.query.objectivePaper === 'merged',
            canViewGroupProgress,
            groupMemberCount: rosterUids.length,
            canAssignProblems: !!managedGroup && (managesAllGroups(this.user) || lesson.owner === this.user._id),
            problemMembers: rosterUids.map((uid) => ({ uid, name: progressUsers[uid]?.uname || String(uid) })),
            groupProgress: groupProgress && ojGroupRows ? {
                ...groupProgress,
                rows: ojGroupRows,
                byJoycodeLevel,
                udict: progressUsers,
                studentNotes,
                acceptedCount: groupAcceptedCount,
                attemptedCount: groupAttemptedCount,
                totalCount: groupTotalCount,
                progress: groupTotalCount ? Math.round(groupAcceptedCount * 100 / groupTotalCount) : 0,
            } : null,
            joycodeGroupProgress: joycodeGroupRows ? {
                rows: joycodeGroupRows,
                acceptedCount: joycodeGroupAcceptedCount,
                attemptedCount: joycodeGroupAttemptedCount,
                totalCount: joycodeGroupTotalCount,
                progress: joycodeGroupTotalCount ? Math.round(joycodeGroupAcceptedCount * 100 / joycodeGroupTotalCount) : 0,
            } : null,
            trainingId: lesson.trainingId,
            scoreboardUrl: this.url('dtoj_classroom_scoreboard', { id }),
            gradeUrl: this.url('dtoj_classroom_grade', { id }),
            classroomEditUrl: canManageGroups(this.user)
                && (managesAllGroups(this.user) || lesson.owner === this.user._id)
                ? this.url('dtoj_lesson_prep_edit', {
                    id, query: { classroomSource: assignmentLanguage(fromTraining) || 'classroom' },
                }) : '',
            canCreateHomeworkFromLesson: this.user.hasPerm(PERM.PERM_CREATE_HOMEWORK)
                && canManageGroups(this.user)
                && (managesAllGroups(this.user) || lesson.owner === this.user._id),
            homeworkCreateUrl: this.url('homework_create', { query: { fromLesson: id.toHexString() } }),
        };
    }
}

/** 课堂练习成绩表：只允许管理该组的老师和有隐藏成绩权限的账号查看全组数据。 */
class DtojClassroomScoreboardHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async get(domainId: string, id: ObjectId) {
        const lesson = await db.collection(LESSON_COLL).findOne({ _id: id, domainId });
        if (!lesson || lesson.startAt > new Date()) throw new NotAssignedError('classroom practice', id);

        const managedGroups = await manageableGroups(domainId, this.user);
        const managedGroup = managedGroups.find((group) => group.name === lesson.group);
        const canViewGroupProgress = !!managedGroup
            || this.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD);
        if (!canViewGroupProgress) throw new NotAssignedError('classroom practice scoreboard', id);
        const groupDoc = managedGroup || (await UserModel.listGroup(domainId, undefined, [lesson.group]))
            .find((group) => group.name === lesson.group);
        if (!groupDoc) throw new NotAssignedError('classroom practice group', lesson.group);

        const rosterUids = [...new Set((groupDoc.uids || [])
            .filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
        const pids = [...new Set(lesson.pids || [])];
        const jcLevelIds = parseJoycodeLevelIds(lesson.joycodeLevels);
        const jcLang = normalizeJoycodeLang(lesson.joycodeLang);
        const pdict = pids.length ? await ProblemModel.getList(
            domainId, pids,
            this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id,
            false,
        ) : {};
        const configDocs = pids.length
            ? await ProblemModel.getMulti(domainId, { docId: { $in: pids } }, ['docId', 'config', 'tag']).toArray()
            : [];
        const theoryPids = new Set(configDocs.filter((pdoc) => isTheoryPaper(pdoc)).map((pdoc) => pdoc.docId));
        const problems = pids.filter((pid) => pdict[pid]?.docId === pid).map((pid) => ({
            pid,
            title: pdict[pid].title,
            url: this.url('problem_detail', { pid: pdict[pid].pid || pid }),
            scored: theoryPids.has(pid),
        }));
        const visiblePids = problems.map((problem) => problem.pid);
        const [scoreRowsRaw, udict, studentNotes, jcCatalog, jcProgress] = await Promise.all([
            classroomScoreboardRows(domainId, rosterUids, visiblePids, theoryPids, lesson),
            UserModel.getListForRender(domainId, rosterUids, false),
            studentNotesForUsers(domainId, rosterUids),
            jcLevelIds.length ? fetchJoycodeCatalog() : Promise.resolve(null),
            jcLevelIds.length ? fetchJoycodeProgress(rosterUids, jcLevelIds) : Promise.resolve(null),
        ]);
        const joycodeAvailable = !jcLevelIds.length || jcProgress !== null;
        const resolvedJc = jcLevelIds.length ? resolveJoycodeLevels(jcLevelIds, jcCatalog) : [];
        const joycodeColumns = resolvedJc.map((lv) => ({
            ...lv,
            url: joycodeLevelLaunchUrl(lv.levelId, jcLang),
        }));
        const scoreRows = scoreRowsRaw.map((row) => {
            if (!joycodeColumns.length) {
                return { ...row, joycodeLinked: null as boolean | null, joycodeCells: [] as any[] };
            }
            let done = row.done;
            let submitted = row.submitted;
            let lastAt = row.lastAt;
            const jcStudent = jcProgress?.students?.[String(row.uid)];
            const joycodeCells = joycodeColumns.map((col) => {
                const ev = evaluateJoycodeLevel(
                    jcStudent, col.levelId, jcLang, jcProgress?.thresholds?.[col.levelId] ?? col.minStarsToPass,
                );
                if (ev.passed) done += 1;
                if (ev.attempted) submitted += 1;
                if (ev.lastPlayedAt && (!lastAt || ev.lastPlayedAt > lastAt)) lastAt = ev.lastPlayedAt;
                const state = !jcProgress ? 'todo' : ev.passed ? 'accepted' : ev.attempted ? 'attempted' : 'todo';
                const statusText = !jcProgress ? '—'
                    : ev.passed ? '★'.repeat(Math.max(1, Math.min(3, ev.stars)))
                        : ev.attempted ? `${ev.stars}★` : '—';
                return {
                    levelId: col.levelId,
                    state,
                    statusText,
                    stars: ev.stars,
                    passed: ev.passed,
                    attempted: ev.attempted,
                };
            });
            return {
                ...row,
                done,
                submitted,
                total: row.total + joycodeColumns.length,
                lastAt,
                joycodeLinked: jcProgress ? !!jcStudent?.linked : null,
                joycodeCells,
            };
        }).sort((a, b) => (b.done - a.done) || (b.submitted - a.submitted) || (a.uid - b.uid));
        const rows = scoreRows.map((row, index) => ({ ...row, rank: row.submitted ? index + 1 : 0 }));
        const tz = this.user.timeZone || 'Asia/Shanghai';
        const now = new Date();

        this.response.template = 'classroom_scoreboard.html';
        this.response.body = {
            title: lesson.title,
            group: lesson.group,
            start: moment(lesson.startAt).tz(tz).format('YYYY-MM-DD HH:mm'),
            end: moment(lesson.endAt).tz(tz).format('YYYY-MM-DD HH:mm'),
            state: now < lesson.endAt ? '进行中' : '已结束',
            stateKey: now < lesson.endAt ? 'live' : 'done',
            lessonId: id,
            problems,
            ojTotal: problems.length,
            joycodeColumns,
            joycodeLang: jcLang,
            joycodeLangLabel: joycodeLangLabel(jcLang),
            joycodeAvailable,
            rows,
            udict,
            studentNotes,
            memberCount: rosterUids.length,
            boardCount: rows.filter((row) => row.submitted > 0).length,
            canViewRecords: canViewAllDomainRecords(this.user) || this.user.hasPerm(PERM.PERM_VIEW_RECORD),
            scoreboardUrl: this.url('dtoj_classroom_scoreboard', { id }),
            scoreboardTdoc: {
                domainId, docId: id, title: lesson.title, rule: 'homework',
                beginAt: lesson.startAt, endAt: lesson.endAt,
            },
        };
    }
}

async function classroomGradeLesson(handler: Handler, domainId: string, id: ObjectId) {
    const lesson = await db.collection(LESSON_COLL).findOne({ _id: id, domainId });
    if (!lesson || lesson.startAt > new Date()) throw new NotAssignedError('classroom practice', id);
    const managedGroups = await manageableGroups(domainId, handler.user);
    const managedGroup = managedGroups.find((group) => group.name === lesson.group);
    const canGrade = !!managedGroup || handler.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD);
    if (!canGrade) throw new NotAssignedError('classroom practice grade', id);
    const groupDoc = managedGroup
        || (await UserModel.listGroup(domainId, undefined, [lesson.group])).find((group) => group.name === lesson.group);
    const pids = [...new Set<number>(lesson.pids || [])];
    const pdict = pids.length ? await ProblemModel.getList(domainId, pids, true, false) : {};
    const visiblePids = pids.filter((pid) => pdict[pid]?.docId === pid);
    return { lesson, groupDoc, pdict, visiblePids };
}

/** Merge visible submissions without changing current assignment progress. */
function gradeScratchBlocksUrl(handler: Handler, record: { _id: ObjectId; lang?: string; files?: { code?: string } }) {
    return record.lang === 'scratch' && record.files?.code
        ? handler.url('record_detail', { rid: record._id, query: { scratchView: true } })
        : '';
}

export async function homeworkAiSubmission(record: { code?: string; lang?: string; files?: { code?: string } }) {
    if (record.lang === 'scratch') {
        const fileId = record.files?.code?.split('#')[0];
        if (!fileId) throw new ValidationError('rid', null, '这条提交没有 Scratch 项目附件。');
        const stream = await StorageModel.get(`submission/${fileId}`);
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of stream) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            size += bytes.length;
            if (size > SCRATCH_PROJECT_MAX_BYTES) throw new ValidationError('rid', null, 'Scratch 项目超过 20 MB。');
            chunks.push(bytes);
        }
        try {
            return scratchArtworkBlocks(Buffer.concat(chunks));
        } catch (error) {
            if (!(error instanceof ScratchProjectValidationError)) throw error;
            throw new ValidationError('rid', null, error.message);
        }
    }
    if (typeof record.code !== 'string' || !record.code.trim()) {
        throw new ValidationError('rid', null, '这条提交没有可供 AI 阅读的代码。');
    }
    return record.code;
}

async function gradeSubmissionTimeline(
    handler: Handler, domainId: string, uid: number, problems: {
        pid: number; submissions: any[];
    }[], options: { reviewTid?: ObjectId; showCode?: boolean; rid?: ObjectId } = {},
) {
    if (!problems.length) return {};
    const rows = await RecordModel.getMulti(domainId, {
        uid, pid: { $in: problems.map((problem) => problem.pid) },
        ...(options.rid ? { _id: options.rid } : {}),
        contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
        hackTarget: { $exists: false },
    }).project({
        _id: 1, pid: 1, contest: 1, lang: 1, status: 1, submissionOrigin: 1, submissionClassroomId: 1,
    }).sort({ _id: -1 }).toArray();
    const ids = (values: (ObjectId | undefined)[]) => [...new Map(values
        .filter((value): value is ObjectId => value instanceof ObjectId)
        .map((value) => [String(value), value])).values()];
    const homeworkIds = ids(rows.map((row) => row.contest));
    const classroomIds = ids(rows.map((row) => row.submissionClassroomId));
    const [homeworks, lessons, groups] = await Promise.all([
        homeworkIds.length ? ContestModel.getMulti(domainId, {
            docId: { $in: homeworkIds }, rule: 'homework',
        }).toArray() : [],
        classroomIds.length ? db.collection(LESSON_COLL).find({
            domainId, _id: { $in: classroomIds }, startAt: { $lte: new Date() },
        }).toArray() : [],
        classroomIds.length ? (handler.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD)
            ? UserModel.listGroup(domainId) : manageableGroups(domainId, handler.user)) : [],
    ]);
    const allowedHomework = homeworks.filter((homework) => canManageHomework(handler, homework));
    const rosters = await homeworkRosterStats(domainId, allowedHomework);
    const homeworkById = new Map(allowedHomework.filter((homework) => {
        const roster = rosters.get(String(homework.docId))?.roster;
        return !roster || roster.has(uid);
    }).map((homework) => [String(homework.docId), homework]));
    const lessonById = new Map(lessons.filter((lesson) => groups.some((group) => (
        group.name === lesson.group && group.uids?.includes(uid)
    ))).map((lesson) => [String(lesson._id), lesson]));

    const timelines: Record<number, any[]> = {};
    const currentByPid = new Map(problems.map((problem) => {
        const current = new Map(problem.submissions.map((submission) => [String(submission.rid), submission]));
        timelines[problem.pid] = [...current.values()];
        return [problem.pid, current] as const;
    }));
    for (const row of rows) {
        const current = currentByPid.get(row.pid)?.get(String(row._id));
        const homework = row.contest && homeworkById.get(String(row.contest));
        const lesson = row.submissionClassroomId && lessonById.get(String(row.submissionClassroomId));
        const sourceLabel = row.contest ? (homework ? `作业：${homework.title}` : '作业或比赛')
            : row.submissionClassroomId ? (lesson ? `课堂练习：${lesson.title}` : '课堂练习')
                : row.submissionOrigin === 'training' ? '训练课程' : '题库';
        if (current) {
            current.sourceLabel = sourceLabel;
            continue;
        }
        if (row.contest && (!homework || !homeworkRequiredPids(homework, uid).includes(row.pid))) continue;
        if (row.submissionClassroomId && !lesson?.pids.includes(row.pid)) continue;
        timelines[row.pid].push({
            rid: row._id, submittedAt: row._id.getTimestamp(), lang: row.lang,
            recordUrl: handler.url('record_detail', { rid: row._id, query: row.contest ? { tid: row.contest } : {} }),
            statusText: STATUS_SHORT_TEXTS[row.status as STATUS] || '已提交',
            isAccepted: row.status === STATUS.STATUS_ACCEPTED, isPending: isHomeworkJudgePending(row.status),
            readOnly: !options.reviewTid || row.contest?.equals?.(options.reviewTid), historical: true, sourceLabel,
        });
    }
    if (options.reviewTid) {
        const historical = Object.values(timelines).flat().filter((submission) => submission.historical);
        const rids = historical.map((submission) => submission.rid);
        const codeRids = historical.filter((submission) => !submission.readOnly && !submission.isPending)
            .map((submission) => submission.rid);
        const [reviews, records] = await Promise.all([
            listHomeworkReviews(domainId, options.reviewTid, uid, rids),
            options.showCode && codeRids.length ? RecordModel.getMulti(domainId, { uid, _id: { $in: codeRids } })
                .project({ _id: 1, code: 1, lang: 1, files: 1 }).toArray() : [],
        ]);
        const byRid = new Map(reviews.map((review) => [String(review.rid), review]));
        const recordsByRid = new Map(records.map((record) => [String(record._id), record]));
        for (const submission of historical) {
            const record = recordsByRid.get(String(submission.rid));
            const code = record?.code;
            if (record) submission.scratchBlocksUrl = gradeScratchBlocksUrl(handler, record);
            if (typeof code === 'string' && code.trim()) {
                submission.codeAvailable = true;
                submission.code = code.slice(0, 12000);
                submission.codeTruncated = code.length > 12000;
            }
            submission.review = byRid.get(String(submission.rid));
            submission.reviewEntries = submission.review ? homeworkReviewEntries(submission.review) : [];
        }
    }
    for (const timeline of Object.values(timelines)) {
        timeline.sort((a, b) => String(b.rid).localeCompare(String(a.rid)));
        timeline.forEach((submission, index) => { submission.number = timeline.length - index; });
    }
    return timelines;
}

/** Show earlier notes without copying them or changing the current conclusion. */
async function gradeReviewHistory(handler: Handler, domainId: string, tid: ObjectId, uid: number, pids: number[]) {
    if (!pids.length) return {};
    const reviews = await db.collection('dtoj_homework_review').find({
        domainId, uid, pid: { $in: pids }, tid: { $ne: tid },
    }).toArray();
    if (!reviews.length) return {};
    const ids = [...new Map(reviews.map((review) => [String(review.tid), review.tid])).values()];
    const [homeworks, lessons, managed, records] = await Promise.all([
        ContestModel.getMulti(domainId, { docId: { $in: ids }, rule: 'homework' }).toArray(),
        db.collection(LESSON_COLL).find({ domainId, _id: { $in: ids }, startAt: { $lte: new Date() } }).toArray(),
        manageableGroups(domainId, handler.user),
        RecordModel.getMulti(domainId, { _id: { $in: reviews.map((review) => review.rid) }, uid, pid: { $in: pids } })
            .project({ _id: 1, pid: 1, contest: 1 }).toArray(),
    ]);
    const sources = new Map<string, {
        title: string; classroom: boolean; pids: number[]; attempts?: Map<string, number>;
    }>();
    for (const homework of homeworks) {
        if (!canManageHomework(handler, homework) || !canReviewHomeworkCode(handler, homework)) continue;
        const roster = (await homeworkRosterStats(domainId, [homework])).get(String(homework.docId))?.roster;
        if (roster && !roster.has(uid)) continue;
        const status = await ContestModel.getStatus(domainId, homework.docId, uid);
        const attempts = new Map<string, number>();
        const counts = new Map<number, number>();
        const entries = [...(status?.journal || [])].sort((a, b) => String(a.rid).localeCompare(String(b.rid)));
        for (const entry of entries) {
            if (!entry.rid || attempts.has(String(entry.rid))) continue;
            const number = (counts.get(entry.pid) || 0) + 1;
            counts.set(entry.pid, number);
            attempts.set(String(entry.rid), number);
        }
        sources.set(String(homework.docId), {
            title: homework.title, classroom: false, pids: homeworkRequiredPids(homework, uid), attempts,
        });
    }
    const canViewScoreboard = handler.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD);
    const groups = canViewScoreboard ? await UserModel.listGroup(domainId) : managed;
    for (const lesson of lessons) {
        if (!groups.some((group) => group.name === lesson.group && group.uids?.includes(uid))) continue;
        sources.set(String(lesson._id), { title: lesson.title, classroom: true, pids: lesson.pids });
    }
    const byRid = new Map(records.map((record) => [String(record._id), record]));
    const entries = reviews.flatMap((review) => {
        const source = sources.get(String(review.tid));
        const record = byRid.get(String(review.rid));
        if (!source?.pids.includes(review.pid) || !record || record.pid !== review.pid) return [];
        const attemptNumber = source.attempts?.get(String(review.rid));
        if (source.classroom ? !!record.contest : (!attemptNumber || !record.contest?.equals(review.tid))) return [];
        const query = { uid };
        return homeworkReviewEntries(review).map((entry) => ({
            pid: review.pid, feedback: entry.feedback, sentAt: entry.sentAt, outcome: entry.outcome,
            sourceTitle: source.title, sourceKind: source.classroom ? '课堂练习' : '课后作业',
            sourceUrl: source.classroom
                ? handler.url('dtoj_classroom_grade', { id: review.tid, query })
                : handler.url('homework_grade', { tid: review.tid, query }),
            recordUrl: handler.url('record_detail', { rid: review.rid, query: record.contest ? { tid: record.contest } : {} }),
            submittedAt: review.rid.getTimestamp(), attemptNumber,
            attachments: (entry.attachments || []).map((attachment) => ({
                filename: attachment.filename,
                url: handler.url(source.classroom ? 'dtoj_classroom_review_attachment' : 'homework_review_attachment', {
                    tid: review.tid, uid, pid: review.pid, rid: review.rid, aid: attachment.id,
                }),
            })),
        }));
    }).sort((a, b) => +b.sentAt - +a.sentAt);
    const byPid: Record<number, typeof entries> = {};
    for (const entry of entries) (byPid[entry.pid] ||= []).push(entry);
    return byPid;
}

/** 课堂练习批改：页面和作业批改相同，批注按课时编号保存，不改自动评测结果。 */
class DtojClassroomGradeHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    @param('uid', Types.PositiveInt, true)
    async get(domainId: string, id: ObjectId, uid?: number) {
        const { lesson, groupDoc, pdict, visiblePids } = await classroomGradeLesson(this, domainId, id);
        const rosterUids = [...new Set<number>(groupDoc?.uids || [])];
        const progress = await classroomGroupProgress(domainId, rosterUids, visiblePids, lesson);
        const rows = progress.rows.map((row) => ({ ...row, attended: true }));
        const selected = (uid ? rows.find((row) => row.uid === uid) : null)
            || rows.find((row) => row.submitted > 0 && row.done < row.total)
            || rows.find((row) => row.submitted > 0)
            || rows[0]
            || null;
        if (uid && !selected) throw new NotAssignedError('classroom student', uid);
        const udict = await UserModel.getListForRender(domainId, rows.map((row) => row.uid), false);
        const students = rows.map((row) => ({
            ...row,
            user: udict[row.uid],
            url: `${this.url('dtoj_classroom_grade', { id })}?uid=${row.uid}`,
        }));
        let problems: any[] = [];
        const required = selected ? visiblePids.filter((pid) => classroomRequiresProblem(lesson, pid, selected.uid)) : [];
        if (selected) {
            const statuses = await ProblemModel.getListStatus(domainId, selected.uid, required);
            const referencedIds = Object.values(statuses).flatMap((status) => status.rid instanceof ObjectId ? [status.rid] : []);
            const scope = { uid: selected.uid, pid: { $in: required } };
            const [plain, referenced] = required.length ? await Promise.all([
                RecordModel.getMulti(domainId, { ...scope, contest: null })
                    .project({ _id: 1, pid: 1, status: 1, lang: 1, code: 1, files: 1, submissionOrigin: 1 })
                    .sort({ _id: -1 }).limit(300).toArray(),
                RecordModel.getMulti(domainId, { ...scope, _id: { $in: referencedIds } })
                    .project({ _id: 1, pid: 1, status: 1, lang: 1, contest: 1, submissionOrigin: 1 }).toArray(),
            ]) : [[], []];
            const contexts = [...new Map(referenced.filter((record) => record.contest)
                .map((record) => [String(record.contest), record.contest!])).values()];
            const contextRules = new Map((contexts.length ? await ContestModel.getMulti(domainId, {
                docId: { $in: contexts },
            }).project({ docId: 1, rule: 1 }).toArray() : []).map((doc) => [String(doc.docId), doc.rule]));
            const records = [...new Map([...referenced, ...plain].map((record) => [String(record._id), record])).values()]
                .sort((left, right) => String(right._id).localeCompare(String(left._id)));
            const byPid = new Map<number, typeof records>();
            for (const record of records) {
                if (!byPid.has(record.pid)) byPid.set(record.pid, []);
                byPid.get(record.pid)!.push(record);
            }
            const rids = plain.map((record) => record._id);
            const reviewDocs = await listHomeworkReviews(domainId, id, selected.uid, rids);
            const reviewByRid = new Map(reviewDocs.map((review) => [review.rid.toHexString(), review]));
            const works = await db.collection('dtoj_turtle_artwork').find({
                domainId, contextType: 'classroom', contextId: id, uid: selected.uid, pid: { $in: required },
            }).sort({ version: -1, _id: -1 }).toArray();
            const latestWorks = new Map(works.reverse().map((work) => [work.pid, work]));
            problems = await Promise.all(required.map(async (pid) => {
                const pidRecords = byPid.get(pid) || [];
                const submissions = pidRecords.map((record, index) => {
                    const code = !record.contest && typeof record.code === 'string' ? record.code : '';
                    const review = reviewByRid.get(record._id.toHexString()) || null;
                    return {
                        rid: record._id,
                        number: pidRecords.length - index,
                        recordUrl: this.url('record_detail', {
                            rid: record._id, query: record.contest ? { tid: record.contest } : {},
                        }),
                        readOnly: !!record.contest,
                        sourceLabel: record.contest
                            ? (contextRules.get(String(record.contest)) === 'homework' ? '作业' : '比赛')
                            : record.submissionOrigin === 'classroom' ? '课堂练习'
                                : record.submissionOrigin === 'training' ? '训练课程' : '题库',
                        statusText: STATUS_SHORT_TEXTS[record.status as STATUS] || '已提交',
                        isAccepted: record.status === STATUS.STATUS_ACCEPTED,
                        isPending: isHomeworkJudgePending(record.status),
                        submittedAt: record._id.getTimestamp(),
                        lang: record.lang || '',
                        scratchBlocksUrl: record.contest ? '' : gradeScratchBlocksUrl(this, record),
                        codeAvailable: !!code.trim(),
                        code: code.slice(0, 12000),
                        codeTruncated: code.length > 12000,
                        review,
                        reviewEntries: review ? homeworkReviewEntries(review) : [],
                    };
                });
                const latest = submissions[0];
                const artwork = latestWorks.get(pid);
                const code = artwork?.code || latest?.code || '';
                return {
                    pid,
                    title: pdict[pid]?.title || `P${pid}`,
                    problemUrl: this.url('problem_detail', { pid }),
                    rid: latest?.rid || null,
                    recordUrl: latest?.recordUrl || '',
                    statusText: artwork
                        ? ({ accepted: '作品已通过', partial: '基础达标·冲满贯', revise: '需要订正', pending: '等待老师确认', saved: '已提交作品' })[artwork.outcome]
                        : latest?.statusText || (statuses[pid] ? '有题目状态' : '未提交'),
                    hasProblemStatus: !!statuses[pid],
                    isAccepted: artwork ? artwork.outcome === 'accepted' : !!latest?.isAccepted,
                    isPending: artwork ? artwork.outcome === 'pending' : !!latest?.isPending,
                    submittedAt: artwork?.createdAt || latest?.submittedAt || null,
                    lang: latest?.lang || '',
                    codeAvailable: !!code.trim(),
                    code: code.slice(0, 12000),
                    codeTruncated: !!latest?.codeTruncated,
                    review: latest?.review || null,
                    isTurtleArtwork: false,
                    canPartialArtwork: !!(pdict[pid] && isChallengePartialEligibleProblem(pdict[pid] as any)),
                    partialRpPreview: pdict[pid] ? roundRpChange(calcArtworkEntryRaw(pdict[pid] as any, 'partial')) : 0,
                    artwork: artwork ? {
                        id: artwork._id, version: artwork.version, outcome: artwork.outcome, feedback: artwork.feedback,
                        runStatusText: ({ completed: '绘图完成', failed: '运行失败', timeout: '运行超时',
                            stopped: '已停止', not_run: '尚未运行', accepted: '通过' })[artwork.runStatus],
                        runOutput: artwork.runOutput, runError: artwork.runError,
                        previewUrl: artwork.previewPath
                            ? await StorageModel.signDownloadLink(artwork.previewPath, undefined, false, 'user') : '',
                        aiUrl: this.url('dtoj_classroom_artwork', { id, query: { sid: artwork._id, uid: selected.uid, pid } }),
                    } : null,
                    submissions,
                    canReviewCode: true,
                    canReviewArtwork: !!artwork,
                };
            }));
        }
        const tdoc = { docId: id, title: lesson.title };
        this.view('homework_grade', {
            title: `批改作业 - ${lesson.title}`,
            tdoc,
            students,
            selected,
            student: selected ? udict[selected.uid] : null,
            problems,
            submissionTimeline: selected ? await gradeSubmissionTimeline(this, domainId, selected.uid, problems) : {},
            reviewHistory: selected ? await gradeReviewHistory(this, domainId, id, selected.uid, required) : {},
            canReviewCode: true,
            gradeBackUrl: this.url('dtoj_classroom_lesson', { id }),
            gradeArtworkUrl: this.url('dtoj_classroom_artwork', { id }),
            gradeSaveUrl: this.url('dtoj_classroom_grade_save', { id }),
            gradeAiUrl: this.url('dtoj_classroom_grade_ai', { id }),
            gradeAttachmentRoute: 'dtoj_classroom_review_attachment',
        });
    }
}

class DtojClassroomArtworkHandler extends DtojDataHandler {
    private async getWork(domainId: string, id: ObjectId, sid: ObjectId, uid: number, pid: number) {
        const { lesson, groupDoc, visiblePids, pdict } = await classroomGradeLesson(this, domainId, id);
        if (!visiblePids.includes(pid) || !groupDoc?.uids?.includes(uid) || !classroomRequiresProblem(lesson, pid, uid)) {
            throw new NotAssignedError('classroom student', uid);
        }
        const work = await db.collection('dtoj_turtle_artwork').findOne({
            domainId, contextType: 'classroom', contextId: id, uid, pid,
        }, { sort: { version: -1, _id: -1 } });
        if (!work?._id.equals(sid)) throw new ValidationError('sid', null, '请刷新批改页，选择最新作品。');
        return { work, pdoc: pdict[pid] };
    }

    @param('id', Types.ObjectId)
    @param('sid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    async postSuggest(domainId: string, id: ObjectId, sid: ObjectId, uid: number, pid: number) {
        const { work, pdoc } = await this.getWork(domainId, id, sid, uid, pid);
        await this.limitRate('suggest_artwork_review', 60, 8, '{{user}}');
        this.response.type = 'application/json';
        try {
            this.response.body = { feedback: await suggestArtworkReview({
                title: pdoc.title, requirements: homeworkReviewStatement(pdoc.content),
                language: 'Python', material: work.code,
                runtime: [work.runStatus, work.runOutput, work.runError].filter(Boolean).join('\n'),
            }) };
        } catch {
            this.response.status = 502;
            this.response.body = { error: '暂时无法生成作品批注，请稍后重试。' };
        }
    }

    @param('id', Types.ObjectId)
    @param('sid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('outcome', Types.String)
    @param('feedback', Types.String, true)
    async post(domainId: string, id: ObjectId, sid: ObjectId, uid: number, pid: number, outcome: string, feedback = '') {
        const { pdoc } = await this.getWork(domainId, id, sid, uid, pid);
        const allowPartial = isChallengePartialEligibleProblem(pdoc as any);
        if (outcome !== 'accepted' && outcome !== 'revise' && !(outcome === 'partial' && allowPartial)) {
            throw new ValidationError('outcome');
        }
        const text = feedback.trim();
        if (text.length > HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS || (outcome === 'revise' && !text)) throw new ValidationError('feedback');
        await reviewTurtleArtwork(domainId, sid, this.user._id, outcome as 'accepted' | 'partial' | 'revise', text);
        if (outcome === 'accepted') {
            await onPythonArtworkApproved(this, domainId, uid, pid, sid);
        } else if (outcome === 'partial') {
            await onPythonArtworkPartial(this, domainId, uid, pid, sid);
        }
        this.response.redirect = this.url('dtoj_classroom_grade', { id, query: { uid }, anchor: `problem-${pid}` });
    }
}

class DtojClassroomGradeSaveHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('rid', Types.ObjectId)
    @param('outcome', Types.String)
    @param('source', Types.String, true)
    @param('feedback', Types.String, true)
    async post(
        domainId: string, id: ObjectId, uid: number, pid: number, rid: ObjectId,
        outcome: string, source = 'manual', feedback = '',
    ) {
        const { lesson, groupDoc, visiblePids } = await classroomGradeLesson(this, domainId, id);
        if (!visiblePids.includes(pid)) throw new ValidationError('pid');
        if (!(groupDoc?.uids || []).includes(uid) || !classroomRequiresProblem(lesson, pid, uid)) {
            throw new NotAssignedError('classroom student', uid);
        }
        const rdoc = await RecordModel.get(domainId, rid);
        if (!rdoc || rdoc.uid !== uid || rdoc.pid !== pid || rdoc.contest) throw new NotFoundError('classroom submission');
        const value = outcome as HomeworkReviewOutcome;
        if (!['accepted', 'revise'].includes(value)) throw new ValidationError('outcome');
        const text = feedback.trim();
        if (text.length > HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS) {
            throw new ValidationError('feedback', null, `批改意见不能超过 ${HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS} 字。`);
        }
        const reviewSource = (source === 'ai' ? 'ai' : 'manual') as HomeworkReviewSource;
        const rawUploads = this.request.files?.attachments;
        const uploadFiles = (Array.isArray(rawUploads) ? rawUploads : rawUploads ? [rawUploads] : [])
            .filter((file) => !!file.originalFilename);
        if (!text && !uploadFiles.length) {
            throw new ValidationError('feedback', null, '请填写批改意见或添加截图。');
        }
        const attachmentLimitError = homeworkReviewAttachmentLimitError([], uploadFiles);
        if (attachmentLimitError === 'count') {
            throw new ValidationError('attachments', null, `每条批注最多添加 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT} 个附件。`);
        }
        if (attachmentLimitError === 'file-size') {
            throw new ValidationError('attachments', null, `单个附件不能超过 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB。`);
        }
        if (attachmentLimitError === 'total-size') {
            throw new ValidationError('attachments', null, `每道题的附件总大小不能超过 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES / 1024 / 1024} MB。`);
        }
        const storedPaths: string[] = [];
        const uploadedAttachments: HomeworkReviewAttachment[] = [];
        try {
            for (const file of uploadFiles) {
                const filename = sanitizeHomeworkAttachmentFilename(file.originalFilename);
                const aid = randomUUID();
                const path = `classroom-review/${domainId}/${id}/${uid}/${pid}/${rdoc._id}/${aid}-${filename}`;
                await StorageModel.put(path, file.filepath, this.user._id);
                storedPaths.push(path);
                if (!await StorageModel.getMeta(path)) throw new ValidationError('attachments', null, '附件保存失败，请重试。');
                uploadedAttachments.push({ id: aid, path, filename, size: file.size });
            }
        } catch (error) {
            if (storedPaths.length) await StorageModel.del(storedPaths, this.user._id).catch(() => undefined);
            throw error;
        }
        const nextReview = {
            outcome: value,
            source: reviewSource,
            feedback: text,
            attachments: uploadedAttachments,
        };
        try {
            await saveHomeworkReview({
                domainId, tid: id, uid, pid, rid: rdoc._id,
                ...nextReview,
                reviewer: this.user._id,
            });
            await (this.ctx as any).parallel('dtoj/homework-review', {
                domainId, tid: id, uid, pid, rid: rdoc._id, outcome: value,
            }).catch(() => undefined);
        } catch (error) {
            if (storedPaths.length) await StorageModel.del(storedPaths, this.user._id).catch(() => undefined);
            throw error;
        }
        const reviewUrl = `${this.url('dtoj_classroom_lesson', { id })}#problem-${pid}`;
        await notifyHomeworkReviewed(
            { title: lesson.title }, this.user._id, uid, reviewUrl,
        );
        await markHomeworkReviewNotified(domainId, id, uid, pid, rdoc._id, homeworkReviewNoticeKey(nextReview));
        scheduleWechatHomeworkReview(this, {
            domainId,
            uid,
            outcome: value,
            pid,
            courseTitle: lesson.title || '',
            courseIsLesson: true,
            className: lesson.group || '',
            pagePath: reviewUrl,
        });
        this.response.redirect = `${this.url('dtoj_classroom_grade', { id })}?uid=${uid}#problem-${pid}`;
    }
}

class DtojClassroomReviewAttachmentHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('rid', Types.ObjectId)
    @param('aid', Types.String)
    async get(domainId: string, id: ObjectId, uid: number, pid: number, rid: ObjectId, aid: string) {
        const lesson = await db.collection(LESSON_COLL).findOne({ _id: id, domainId });
        if (!lesson) throw new NotFoundError('classroom attachment');
        let allowed = false;
        try {
            const graded = await classroomGradeLesson(this, domainId, id);
            allowed = (graded.groupDoc?.uids || []).includes(uid) && graded.visiblePids.includes(pid);
        } catch {
            const groups = await myHomeworkGroups(domainId, this.user._id);
            allowed = this.user._id === uid && groups.includes(lesson.group) && (lesson.pids || []).includes(pid);
        }
        if (!allowed) throw new ForbiddenError(PERM.PERM_VIEW_HOMEWORK);
        const reviews = await listHomeworkReviews(domainId, id, uid, [rid]);
        const attachment = reviews.filter((review) => review.pid === pid).flatMap(homeworkReviewEntries)
            .flatMap((entry) => entry.attachments || []).find((item) => item.id === aid);
        if (!attachment || !await StorageModel.getMeta(attachment.path)) throw new NotFoundError('classroom attachment');
        this.response.addHeader('Cache-Control', 'private, no-store');
        this.response.redirect = await StorageModel.signDownloadLink(attachment.path, attachment.filename, false, 'user');
    }
}

class DtojClassroomGradeAiHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('rid', Types.ObjectId)
    @param('model', Types.String, true)
    async post(domainId: string, id: ObjectId, uid: number, pid: number, rid: ObjectId, model = '') {
        this.response.type = 'application/json';
        try {
            const { lesson, groupDoc, visiblePids } = await classroomGradeLesson(this, domainId, id);
            if (!visiblePids.includes(pid) || !(groupDoc?.uids || []).includes(uid)
                || !classroomRequiresProblem(lesson, pid, uid)) {
                throw new NotAssignedError('classroom student', uid);
            }
            const rdoc = await RecordModel.get(domainId, rid);
            if (!rdoc || rdoc.uid !== uid || rdoc.pid !== pid || rdoc.contest) throw new NotFoundError('classroom submission');
            if (rdoc.status === STATUS.STATUS_ACCEPTED) throw new ValidationError('rid', null, '已通过的提交不需要 AI 批改。');
            const submission = await homeworkAiSubmission(rdoc);
            const pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
            const statement = homeworkReviewStatement(pdoc?.content);
            if (!statement.trim()) throw new ValidationError('pid', null, '未读取到题目题面，无法生成 AI 批改建议。');
            const problemConfig = parseHomeworkReviewConfig(pdoc?.config);
            const isObjective = problemConfig?.type === 'objective';
            const expectedAnswer = isObjective ? normalizeHomeworkReviewAnswers(problemConfig?.answers) : null;
            if (isObjective && !expectedAnswer) {
                throw new ValidationError('pid', null, '未读取到客观题标准答案，请先检查题目评测配置。');
            }
            const feedback = await requestHomeworkAiFeedback(buildHomeworkReviewPrompt({
                title: pdoc?.title || `P${pid}`,
                judgeStatus: STATUS_SHORT_TEXTS[rdoc.status as STATUS] || String(rdoc.status),
                statement: truncateUtf8(statement, 24 * 1024),
                language: rdoc.lang || '未知',
                isObjective,
                expectedAnswers: expectedAnswer,
                submission: truncateUtf8(submission, 30 * 1024),
            }), model.trim());
            this.response.body = { feedback };
        } catch (error: any) {
            this.response.status = error instanceof ForbiddenError || error instanceof NotAssignedError ? 403
                : error instanceof ValidationError ? 400
                    : error instanceof NotFoundError ? 404
                        : 502;
            this.response.body = { error: error?.message || 'AI 批改暂时不可用，请稍后再试。' };
        }
    }
}

/**
 * 合并作业：把分给同一批人的几份作业并成一份。
 *
 * 为什么并进现成的一份而不是新建一份再删旧的：新建会换 docId，
 * 学生收藏的作业链接、站内消息里的链接全会失效；并进现成的一份，
 * 至少那条链接还能打开。优先并进还没结束的那份，这样并完作业继续在跑。
 *
 * 合并做五件事：
 *   1. 题目取并集，保留那份的题目排在最前；
 *   2. 时间只按还没结束的那几份取：最早开始、最晚截止，不因已结束的旧作业把期限往后推；
 *   3. 别处的提交先挂到保留那份的 journal 上，再改 record.contest —— 只改 record
 *      不改 journal 的话，作业成绩表里看不到这些提交；
 *   4. 认领状态补齐，学生重新打开时还是「已认领」；
 *   5. 其余几份连附件、答疑一起清掉。
 */
class DtojHomeworkMergeHandler extends DtojDataHandler {
    @param('tids', Types.CommaSeperatedArray)
    @param('title', Types.Title)
    async post(domainId: string, tids: string[], title: string) {
        const ids = [...new Set(tids.map((tid) => tid.trim()).filter(Boolean))];
        if (ids.length < 2) throw new ValidationError('tids');
        const tdocs = [];
        for (const id of ids) {
            // ContestModel.get 在文档不存在时直接抛 ContestNotFoundError，所以这里得压成 null，
            // 否则重复提交根本走不到下面的「已经并过」分支。
            const tdoc = ObjectId.isValid(id)
                ? await ContestModel.get(domainId, new ObjectId(id)).catch(() => null)
                : null;
            if (tdoc?.rule === 'homework') tdocs.push(tdoc);
        }
        // 连点两下、浏览器回退后重发、或者另一个标签页里还挂着旧弹层，都会把已经被删掉的那份
        // 再提交一遍。这时候合并其实早就做完了，直接把人和到保留的那份上，不要甩一个「找不到作业」。
        if (!tdocs.length) throw new ContestNotFoundError(domainId, ids[0]);
        if (tdocs.length === 1) {
            this.response.body = { tid: tdocs[0].docId };
            this.response.redirect = this.url('homework_detail', { tid: tdocs[0].docId });
            return;
        }
        // 已经结束的作业成绩已定，原则上不并；唯一的例外是那份「空的」——
        // 没人认领也没人交过题，并进来只是把题目挪过去，没有历史可改。
        const empty = await emptyHomeworks(domainId, tdocs);
        if (tdocs.every((tdoc) => ContestModel.isDone(tdoc))) throw new ValidationError('tids');
        for (const tdoc of tdocs) {
            if (ContestModel.isDone(tdoc) && !empty.has(String(tdoc.docId))) throw new ValidationError('tids');
        }
        // 自己建的作业可以合并；动别人建的作业要有「编辑任意作业」的权限
        if (!tdocs.every((tdoc) => this.user.own(tdoc))) this.checkPerm(PERM.PERM_EDIT_HOMEWORK);
        // 只并「同一批人」的：assign 只有一个字面差别就拒绝，免得把别班的人卷进来
        if (new Set(tdocs.map((tdoc) => assignSignature(tdoc.assign))).size > 1) {
            throw new ValidationError('tids');
        }

        const languages = await Promise.all(tdocs.map((doc) => savedAssignmentLanguage(domainId, doc)));
        if (new Set(languages).size > 1) {
            throw new ValidationError('tids', null, '请选择所属训练语言相同的作业。');
        }
        const target = pickMergeTarget(tdocs);
        const rest = tdocs.filter((tdoc) => String(tdoc.docId) !== String(target.docId));
        const pids = mergedPids([target, ...rest]);
        const joycodeLevels = mergedJoycodeLevels([target, ...rest]);
        const joycodeLang = mergedJoycodeLang([target, ...rest]);
        const { beginAt, penaltySince, endAt } = mergedWindow(tdocs);

        // 先搬提交：按记录的顺序写回 journal，成绩表重算出来才和原来一致
        for (const tdoc of rest) {
            const rdocs = await RecordModel.getMulti(domainId, { contest: tdoc.docId }).toArray();
            for (const rdoc of rdocs) {
                await ContestModel.updateStatus(domainId, target.docId, rdoc.uid, rdoc._id, rdoc.pid, {
                    status: rdoc.status, score: rdoc.score, subtasks: rdoc.subtasks, lang: rdoc.lang,
                });
            }
            if (rdocs.length) {
                await RecordModel.updateMulti(domainId, { contest: tdoc.docId }, { contest: target.docId });
            }
        }

        // 再搬认领：保留那份还没有这个人的认领记录时补一条，已有就跳过
        for (const tdoc of rest) {
            const tsdocs = await ContestModel.getMultiStatus(domainId, { docId: tdoc.docId, attend: { $gte: 1 } }).toArray();
            for (const tsdoc of tsdocs) {
                const existing = await ContestModel.getStatus(domainId, target.docId, tsdoc.uid);
                if (existing?.attend) continue;
                await ContestModel.attend(domainId, target.docId, tsdoc.uid);
            }
        }

        await ContestModel.edit(domainId, target.docId, {
            title,
            pids,
            joycodeLevels,
            joycodeLang,
            ...(languages[0] ? { assignmentLanguage: languages[0] } : {}),
            beginAt,
            penaltySince,
            endAt,
            problemAssignees: mergedProblemAssignees([target, ...rest]),
        });

        // 其余几份：附件、答疑先处理掉，再把作业本身删掉（contest.del 会清状态文档）
        for (const tdoc of rest) {
            await StorageModel.del(
                (tdoc.files || []).map((file) => `contest/${domainId}/${tdoc.docId}/public/${file.name}`),
                this.user._id,
            );
            await DocumentModel.coll.updateMany(
                {
                    domainId,
                    docType: DocumentModel.TYPE_CONTEST_CLARIFICATION,
                    parentType: DocumentModel.TYPE_CONTEST,
                    parentId: tdoc.docId,
                },
                { $set: { parentId: target.docId } },
            );
            await ContestModel.del(domainId, tdoc.docId);
        }
        await ContestModel.recalcStatus(domainId, target.docId);

        this.response.body = { tid: target.docId };
        this.response.redirect = this.url('homework_detail', { tid: target.docId });
    }
}

/**
 * 撤销认领。
 *
 * core 的作业详情只有认领（HomeworkDetailHandler.postAttend），点错了没法往回走，
 * 所以在插件这侧单开一条 POST 路由，作业详情页的「取消认领」按钮指向它。
 *
 * 只在「还撤得动」时放行：自己认领过、作业没结束、且一道题都没交。最后一条是硬要求，
 * 理由见 hasHomeworkSubmission。
 */
class DtojHomeworkUnclaimHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    async post(domainId: string, tid: ObjectId) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        // 和作业详情页同一道门槛：不是分给我的作业，连这个接口都不该够得着
        if (tdoc.assign?.length && !this.user.own(tdoc) && !this.user.hasPerm(PERM.PERM_VIEW_HIDDEN_HOMEWORK)) {
            const groups = await myHomeworkGroups(domainId, this.user._id);
            if (!new Set(tdoc.assign).intersection(new Set(groups)).size) throw new NotAssignedError('homework', tid);
        }
        this.checkPerm(PERM.PERM_ATTEND_HOMEWORK);
        const tsdoc = await ContestModel.getStatus(domainId, tid, this.user._id);
        if (!tsdoc?.attend) throw new HomeworkNotAttendedError(this.user._id);
        if (ContestModel.isDone(tdoc)) throw new HomeworkNotLiveError(tid);
        if (await hasHomeworkSubmission(domainId, tid, this.user._id)) throw new HomeworkSubmittedError(tid);
        await ContestModel.cancelAttend(domainId, tid, this.user._id);
        this.response.redirect = this.url('homework_detail', { tid });
    }
}

/** 这次作业算不算「我管得着」：作业归属（创建者/作业管理员）或有编辑任意作业的权限。 */
/** 学生提交作业后，给已绑定服务号的老师发模板消息。没绑定的老师会被回调跳过。 */
function notifyHomeworkTeachersWechat(handler: any, tdoc: any, pid: number, pagePath: string) {
    const teachers = [...new Set<number>([tdoc?.owner, ...(tdoc?.maintainer || [])]
        .filter((uid) => Number.isInteger(uid) && uid > 0))];
    for (const teacherUid of teachers) {
        if (teacherUid === handler.user?._id) continue;
        scheduleWechatHomeworkSubmitted(handler, {
            domainId: tdoc.domainId,
            studentUid: handler.user._id,
            teacherUid,
            pid,
            courseTitle: tdoc.title || '',
            assign: tdoc.assign || [],
            pagePath,
        });
    }
}

function canManageHomework(handler: Handler, tdoc: any) {
    return handler.user.own(tdoc) || handler.user.hasPerm(PERM.PERM_EDIT_HOMEWORK);
}

function canReviewHomeworkCode(handler: Handler, tdoc: any) {
    return handler.user.own(tdoc)
        || handler.user.hasPerm(PERM.PERM_READ_RECORD_CODE)
        || handler.user.hasPriv(PRIV.PRIV_READ_RECORD_CODE);
}

function isHomeworkJudgePending(status: number) {
    return [
        STATUS.STATUS_WAITING, STATUS.STATUS_FETCHED,
        STATUS.STATUS_COMPILING, STATUS.STATUS_JUDGING,
    ].includes(status as STATUS);
}

async function homeworkGradeStudents(domainId: string, tdoc: any) {
    const stat = (await homeworkRosterStats(domainId, [tdoc])).get(String(tdoc.docId));
    return await listHomeworkProgress(domainId, tdoc, stat?.roster);
}

async function assertHomeworkGradeAccess(handler: Handler, tdoc: any, uid: number) {
    if (!canManageHomework(handler, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
    const progress = await homeworkGradeStudents(tdoc.domainId, tdoc);
    if (!progress.rows.some((row) => row.uid === uid)) throw new NotAssignedError('homework student', uid);
}

async function reviewableHomeworkSubmission(
    handler: Handler, domainId: string, tid: ObjectId, uid: number, pid: number, rid: ObjectId,
) {
    const tdoc = await ContestModel.get(domainId, tid);
    if (tdoc.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
    await assertHomeworkGradeAccess(handler, tdoc, uid);
    if (!canReviewHomeworkCode(handler, tdoc)) throw new ForbiddenError(PERM.PERM_READ_RECORD_CODE);
    if (!homeworkRequiredPids(tdoc, uid).includes(pid)) throw new NotAssignedError('homework problem', pid);
    const tsdoc = await ContestModel.getStatus(domainId, tid, uid);
    const belongsToHomework = (tsdoc?.journal || []).some((entry) => entry.pid === pid && entry.rid?.equals?.(rid));
    const rdoc = await RecordModel.get(domainId, rid);
    if (!rdoc || rdoc.uid !== uid || rdoc.pid !== pid) {
        throw new NotAssignedError('homework submission', rid);
    }
    if (!belongsToHomework || !rdoc.contest?.equals?.(tid)) {
        const history = !rdoc.contest?.equals?.(tid)
            ? await gradeSubmissionTimeline(handler, domainId, uid, [{ pid, submissions: [] }], { rid })
            : {};
        if (!history[pid]?.length) throw new NotAssignedError('homework submission', rid);
    }
    if (isHomeworkJudgePending(rdoc.status)) throw new ValidationError('rid', null, '评测尚未完成，稍后再批改。');
    return { tdoc, rdoc };
}

class DtojTurtleArtworkSubmitHandler extends DtojDataHandler {
    @param('pid', Types.PositiveInt)
    @param('code', Types.String)
    @param('runStatus', Types.String, true)
    @param('runOutput', Types.String, true)
    @param('runError', Types.String, true)
    @param('tid', Types.ObjectId, true)
    @param('trid', Types.ObjectId, true)
    @param('clid', Types.ObjectId, true)
    async post(
        domainId: string, pid: number, code: string, runStatus = 'not_run',
        runOutput = '', runError = '', tid?: ObjectId, trid?: ObjectId, clid?: ObjectId,
    ) {
        this.response.type = 'application/json';
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc || !isPythonArtworkProblem(pdoc)) throw new ProblemNotFoundError(domainId, pid);
        if (!clid && pdoc.hidden && !this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN)) {
            throw new ForbiddenError(PERM.PERM_VIEW_PROBLEM_HIDDEN);
        }
        if (!code.trim() || code.length > 100_000) throw new ValidationError('code', null, '作品代码不能为空，且不能超过 100,000 个字符。');
        if (!['not_run', 'completed', 'failed', 'timeout', 'stopped', 'accepted'].includes(runStatus)) {
            throw new ValidationError('runStatus', null, '作品运行状态无效。');
        }
        if (runOutput.length > 50_000 || runError.length > 20_000) {
            throw new ValidationError('runOutput', null, '运行信息过长，请重新运行后提交。');
        }
        if ([tid, trid, clid].filter(Boolean).length > 1) throw new ValidationError('tid', null, '作业和训练入口不能同时提交。');
        let tdoc: any;
        let contextType: 'homework' | 'training' | 'classroom' | 'problem' = 'problem';
        let contextId: ObjectId | undefined;
        if (tid) {
            tdoc = await ContestModel.get(domainId, tid);
            if (tdoc?.rule !== 'homework' || !tdoc.pids.includes(pid)) throw new NotAssignedError('homework problem', pid);
            if (canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_SUBMIT_PROBLEM);
            const tsdoc = await ContestModel.getStatus(domainId, tid, this.user._id);
            if (tdoc.homeworkCompletedAt || ContestModel.isDone(tdoc) || ContestModel.isNotStarted(tdoc)) {
                throw new HomeworkNotLiveError(tid);
            }
            if (!tsdoc?.attend) throw new HomeworkNotAttendedError(this.user._id);
            if (!homeworkRequiredPids(tdoc, this.user._id).includes(pid)) throw new NotAssignedError('homework problem', pid);
            contextType = 'homework';
            contextId = tid;
        } else if (clid) {
            const access = { allowed: false };
            await this.ctx.parallel('problem/classroom-source', pdoc, this, clid, access);
            if (!access.allowed) throw new NotAssignedError('classroom practice', clid);
            contextType = 'classroom';
            contextId = clid;
        } else if (trid) {
            const trainingDoc = await TrainingModel.get(domainId, trid);
            if (!TrainingModel.getPids(trainingDoc.dag || []).includes(pid)) {
                throw new ValidationError('trid', null, '本题不属于该训练课程。');
            }
            const status = await TrainingModel.getStatus(domainId, trid, this.user._id);
            const canManageTraining = trainingDoc.owner === this.user._id
                || this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
            if (!canManageTraining && !status?.enroll) throw new ForbiddenError(PERM.PERM_VIEW_TRAINING);
            contextType = 'training';
            contextId = trid;
        } else if (!ProblemModel.canViewBy(pdoc, this.user)) {
            throw new ForbiddenError(PERM.PERM_VIEW_PROBLEM);
        }

        const rawPreview = this.request.files?.preview;
        const preview = Array.isArray(rawPreview) ? rawPreview[0] : rawPreview;
        let previewPath: string | undefined;
        if (preview?.size) {
            if (preview.size > 5 * 1024 * 1024) {
                throw new ValidationError('preview', null, '画布截图不能超过 5 MB。');
            }
            if (preview.size < 24) throw new ValidationError('preview', null, '画布截图文件无效，请重新运行绘图后提交。');
            const header = Buffer.alloc(24);
            const fd = await import('node:fs/promises').then(({ open }) => open(preview.filepath, 'r'));
            try {
                await fd.read(header, 0, header.length, 0);
            } finally {
                await fd.close();
            }
            const isPng = header.subarray(0, 8)
                .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
            const hasIhdr = header.subarray(12, 16).equals(Buffer.from('IHDR'));
            const width = header.readUInt32BE(16);
            const height = header.readUInt32BE(20);
            if (!isPng || !hasIhdr || !width || !height || width > 1600 || height > 1200) {
                throw new ValidationError('preview', null, '作品截图格式或尺寸无效，请重新运行画布后提交。');
            }
        }

        await this.limitRate('add_turtle_artwork', 60, 30, '{{user}}');
        const id = randomUUID();
        const contextPart = contextId?.toHexString() || 'problem';
        if (preview?.size) {
            previewPath = `turtle-artwork/${domainId}/${contextType}/${contextPart}/${this.user._id}/${pid}/${id}.png`;
            await StorageModel.put(previewPath, preview.filepath, this.user._id);
        }
        try {
            if (previewPath && !await StorageModel.getMeta(previewPath)) {
                throw new ValidationError('preview', null, '作品截图保存失败，请重试。');
            }
            const submission = await createTurtleArtwork({
                domainId,
                contextType,
                contextId,
                ...(contextType === 'homework' ? { tid: contextId } : {}),
                uid: this.user._id,
                pid,
                code,
                previewPath,
                runStatus: runStatus as 'not_run' | 'completed' | 'failed' | 'timeout' | 'stopped',
                runOutput: runOutput.slice(0, 50_000),
                runError: runError.slice(0, 20_000),
            });
            if (contextType === 'homework') {
                const pagePath = `${this.url('homework_grade', { tid: contextId })}?uid=${this.user._id}#problem-${pid}`;
                await notifyHomeworkArtworkSubmitted(
                    tdoc, this.user._id, pid, submission.version, pagePath,
                );
                notifyHomeworkTeachersWechat(this, tdoc, pid, pagePath);
            } else if (contextType === 'classroom' && contextId) {
                const lesson = await db.collection(LESSON_COLL).findOne({ _id: contextId, domainId }).catch(() => null as any);
                const pagePath = `${this.url('dtoj_classroom_grade', { id: contextId })}?uid=${this.user._id}#problem-${pid}`;
                await notifyArtworkSubmittedToTeachers(this, {
                    domainId,
                    studentUid: this.user._id,
                    kind: 'python',
                    pid,
                    problemTitle: pdoc.title || `P${pid}`,
                    courseTitle: lesson?.title || '课堂练习',
                    courseIsLesson: true,
                    pagePath,
                    extraTeacherUids: lesson?.owner ? [lesson.owner] : [],
                    assign: Array.isArray(lesson?.assign) ? lesson.assign : undefined,
                });
            } else {
                const pagePath = this.url('turtle_artwork_record', { pid, sid: submission._id });
                await notifyArtworkSubmittedToTeachers(this, {
                    domainId,
                    studentUid: this.user._id,
                    kind: 'python',
                    pid,
                    problemTitle: pdoc.title || `P${pid}`,
                    courseTitle: contextType === 'training' ? 'Python 课程作品' : 'Python 作品题',
                    pagePath,
                });
            }
            this.response.body = {
                ok: true,
                version: submission.version,
                status: submission.outcome,
                requiresReview: contextType === 'homework' || contextType === 'classroom',
            };
        } catch (error) {
            if (previewPath) await StorageModel.del([previewPath], this.user._id).catch(() => undefined);
            throw error;
        }
    }
}

async function homeworkArtworkForReview(handler: Handler, domainId: string, tid: ObjectId, sid: ObjectId, uid: number, pid: number) {
    const tdoc = await ContestModel.get(domainId, tid);
    if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
    if (!canManageHomework(handler, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
    await assertHomeworkGradeAccess(handler, tdoc, uid);
    if (!homeworkRequiredPids(tdoc, uid).includes(pid)) throw new NotAssignedError('homework problem', pid);
    const submission = await getTurtleArtwork(domainId, sid);
    if (!submission || !submission.tid?.equals(tid) || submission.uid !== uid || submission.pid !== pid) {
        throw new NotFoundError('Turtle artwork submission');
    }
    const latest = await listLatestTurtleArtworks(domainId, tid, [uid], [pid]);
    if (!latest[0]?._id.equals(sid)) throw new ValidationError('sid', null, '学生已有更新的作品，请刷新批改页。');
    return { tdoc, submission };
}

class DtojHomeworkArtworkAiHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('sid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    async postSuggest(domainId: string, tid: ObjectId, sid: ObjectId, uid: number, pid: number) {
        const { tdoc, submission } = await homeworkArtworkForReview(this, domainId, tid, sid, uid, pid);
        if (!canReviewHomeworkCode(this, tdoc)) throw new ForbiddenError(PERM.PERM_READ_RECORD_CODE);
        await this.limitRate('suggest_artwork_review', 60, 8, '{{user}}');
        this.response.type = 'application/json';
        try {
            const pdoc = await ProblemModel.get(domainId, pid);
            if (!pdoc || !submission.code?.trim()) throw new ValidationError('sid');
            this.response.body = { feedback: await suggestArtworkReview({
                title: pdoc.title, requirements: homeworkReviewStatement(pdoc.content),
                language: 'Python', material: submission.code,
                runtime: [submission.runStatus, submission.runOutput, submission.runError].filter(Boolean).join('\n'),
            }) };
        } catch {
            this.response.status = 502;
            this.response.body = { error: '暂时无法生成作品批注，请稍后重试。' };
        }
    }
}

async function onPythonArtworkApproved(
    handler: Handler,
    domainId: string,
    uid: number,
    pid: number,
    sid: ObjectId,
) {
    if (!Number.isSafeInteger(uid) || uid <= 0 || !Number.isSafeInteger(pid) || pid <= 0) return;
    try {
        await handler.ctx.parallel('problem/rp-recalc' as any, domainId, uid);
    } catch {
        // RP 实时重算异常绝不阻塞原作品审核主流程
    }
    try {
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) return;
        const diamondRes = await awardFirstAcDiamond({
            domainId,
            uid,
            pid: pdoc.docId,
            source: 'code',
            rid: sid,
            pdoc,
        });
        if (diamondRes.awarded && diamondRes.drop) {
            const d = diamondRes.drop;
            const diamondUrl = domainId === 'system'
                ? '/diamond'
                : `/d/${encodeURIComponent(domainId)}/diamond`;
            const critText = d.isCrit ? '（触发双倍幸运暴击！）' : '';
            const promoText = d.promotedTo
                ? `，并晋级「${d.promotedTo.tierName}」（晋级礼盒 +${d.promotedTo.bonus} 紫钻，${d.promotedTo.unlockLabel}）`
                : '';
            const content = JSON.stringify({
                message: '你的 Python 作品「{0}」已审核通过！首次通关掉落 +{1} 紫钻{2}{3}，当前可用紫钻 {4}，快去紫钻升级之路看看吧！',
                params: [
                    String(pdoc.title || `P${pdoc.docId}`),
                    String(d.amount),
                    critText,
                    promoText,
                    String(d.balanceAfter),
                ],
                url: diamondUrl,
            });
            await MessageModel.send(
                1,
                uid,
                content,
                MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
            );
        }
    } catch {
        // 紫钻掉落与站内消息通知异常绝不阻塞原作品审核主流程
    }
}

async function onPythonArtworkPartial(
    handler: Handler,
    domainId: string,
    uid: number,
    pid: number,
    sid: ObjectId,
) {
    if (!Number.isSafeInteger(uid) || uid <= 0 || !Number.isSafeInteger(pid) || pid <= 0) return;
    try {
        await handler.ctx.parallel('problem/rp-recalc' as any, domainId, uid);
    } catch {
        // RP 实时重算异常绝不阻塞原作品审核主流程
    }
    try {
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) return;
        const partialRp = roundRpChange(calcArtworkEntryRaw(pdoc as any, 'partial'));
        const diamondRes = await awardPartialChallengeDiamond({
            domainId,
            uid,
            pid: pdoc.docId,
            source: 'code',
            rid: sid,
            pdoc,
            isArtwork: true,
        });
        const recordUrl = handler.url('turtle_artwork_record', { pid: pdoc.docId, sid });
        const diamondText = diamondRes.awarded && diamondRes.drop
            ? `，先获破冰奖励 +${diamondRes.drop.amount} 紫钻`
            : '';
        await MessageModel.send(
            1,
            uid,
            JSON.stringify({
                message: '你的 Python 作品「{0}」已获评「基础达标」{1}（先计 +{2} RP）！继续按老师建议完善细节、冲刺满贯即可再解锁剩余 RP 与首通紫钻！',
                params: [
                    String(pdoc.title || `P${pdoc.docId}`),
                    diamondText,
                    String(partialRp),
                ],
                url: recordUrl,
            }),
            MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
        );
    } catch {
        // 破冰紫钻与站内消息通知异常绝不阻塞原作品审核主流程
    }
}

class DtojHomeworkArtworkReviewHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('sid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('outcome', Types.String)
    @param('feedback', Types.String, true)
    async post(
        domainId: string, tid: ObjectId, sid: ObjectId, uid: number, pid: number,
        outcome: string, feedback = '',
    ) {
        const { tdoc, submission } = await homeworkArtworkForReview(this, domainId, tid, sid, uid, pid);
        const pdoc = await ProblemModel.get(domainId, pid);
        const allowPartial = !!(pdoc && isChallengePartialEligibleProblem(pdoc as any));
        if (!['accepted', 'revise'].includes(outcome) && !(outcome === 'partial' && allowPartial)) {
            throw new ValidationError('outcome');
        }
        const text = feedback.trim();
        if (text.length > HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS) {
            throw new ValidationError('feedback', null, `批改意见不能超过 ${HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS} 字。`);
        }
        if (outcome === 'revise' && !text) throw new ValidationError('feedback', null, '要求订正时请填写修改意见。');
        const changed = submission.outcome !== outcome || submission.feedback !== text;
        await reviewTurtleArtwork(domainId, sid, this.user._id, outcome as 'accepted' | 'partial' | 'revise', text);
        if (outcome === 'accepted') {
            await onPythonArtworkApproved(this, domainId, uid, pid, sid);
        } else if (outcome === 'partial') {
            await onPythonArtworkPartial(this, domainId, uid, pid, sid);
        }
        if (changed) {
            await notifyHomeworkReviewed(tdoc, this.user._id, uid, `${this.url('homework_detail', { tid })}#problem-${pid}`);
        }
        if (outcome === 'accepted' && submission.outcome !== 'accepted') {
            const required = homeworkRequiredPids(tdoc, uid);
            const [tsdoc, artworks] = await Promise.all([
                ContestModel.getStatus(domainId, tid, uid),
                listLatestTurtleArtworks(domainId, tid, [uid], required),
            ]);
            const artworkOutcomes = new Map<number, string>();
            for (const item of artworks) artworkOutcomes.set(item.pid, item.outcome);
            if (required.length && homeworkHasAcceptedPids(required, tsdoc?.journal || [], artworkOutcomes)) {
                await notifyHomeworkCompleted(
                    domainId, tdoc, uid, this.url('homework_detail', { tid }), required.length,
                );
            }
        }
        this.response.redirect = `${this.url('homework_grade', { tid })}?uid=${uid}#problem-${pid}`;
    }
}

class DtojHomeworkArtworkPreviewHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('sid', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, sid: ObjectId) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        const submission = await getTurtleArtwork(domainId, sid);
        if (!submission || !submission.tid?.equals(tid)) throw new NotFoundError('Turtle artwork preview');
        if (!canManageHomework(this, tdoc)
            && (submission.uid !== this.user._id || !homeworkRequiredPids(tdoc, this.user._id).includes(submission.pid))) {
            throw new ForbiddenError(PERM.PERM_VIEW_HOMEWORK);
        }
        if (!submission.previewPath || !await StorageModel.getMeta(submission.previewPath)) {
            throw new NotFoundError('Turtle artwork preview');
        }
        this.response.addHeader('Cache-Control', 'private, no-store');
        this.response.redirect = await StorageModel.signDownloadLink(submission.previewPath, `作品第${submission.version}版.png`, false, 'user');
    }
}

class DtojHomeworkGradeHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('uid', Types.PositiveInt, true)
    async get(domainId: string, tid: ObjectId, uid?: number) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);

        const progress = await homeworkGradeStudents(domainId, tdoc);
        const selected = (uid ? progress.rows.find((row) => row.uid === uid) : null)
            || progress.rows.find((row) => row.submitted > 0 && row.done < row.total)
            || progress.rows.find((row) => row.submitted > 0)
            || progress.rows.find((row) => row.attended)
            || progress.rows[0]
            || null;
        if (uid && !selected) throw new NotAssignedError('homework student', uid);
        const udict = await UserModel.getListForRender(domainId, progress.rows.map((row) => row.uid), false);
        const students = progress.rows.map((row) => ({
            ...row,
            user: udict[row.uid],
            url: `${this.url('homework_grade', { tid })}?uid=${row.uid}`,
        }));

        let problems: any[] = [];
        const student: any = selected ? udict[selected.uid] : null;
        if (selected) {
            const required = homeworkRequiredPids(tdoc, selected.uid);
            const turtleArtworks = await listLatestTurtleArtworks(domainId, tid, [selected.uid], required);
            const artworkByPid = new Map(turtleArtworks.map((artwork) => [artwork.pid, artwork]));
            const tsdoc = await ContestModel.getStatus(domainId, tid, selected.uid);
            const entriesByPid = new Map<number, any[]>();
            for (const entry of tsdoc?.journal || []) {
                if (!required.includes(entry.pid) || !(entry.rid instanceof ObjectId)) continue;
                if (!entriesByPid.has(entry.pid)) entriesByPid.set(entry.pid, []);
                entriesByPid.get(entry.pid)!.push(entry);
            }
            for (const entries of entriesByPid.values()) {
                entries.sort((a, b) => b.rid.toHexString().localeCompare(a.rid.toHexString()));
            }
            const rids = [...new Map([...entriesByPid.values()].flat()
                .map((entry) => [entry.rid.toHexString(), entry.rid] as const)).values()];
            const records = rids.length ? await RecordModel.getMulti(domainId, {
                uid: selected.uid, contest: tid, _id: { $in: rids },
            }).project({ _id: 1, pid: 1, status: 1, lang: 1, code: 1, files: 1 }).toArray() : [];
            const rdict = new Map<string, typeof records[number]>();
            for (const record of records) rdict.set(record._id.toHexString(), record);
            const reviewDocs = await listHomeworkReviews(domainId, tid, selected.uid, rids);
            const reviewByRid = new Map<string, typeof reviewDocs[number]>();
            for (const review of reviewDocs) reviewByRid.set(review.rid.toHexString(), review);
            const pdict = required.length ? await ProblemModel.getList(domainId, required, this.user._id, false) : {};
            const canReviewCode = canReviewHomeworkCode(this, tdoc);
            problems = required.map((pid) => {
                const pidEntries = entriesByPid.get(pid) || [];
                const submissions = pidEntries.map((entry, index) => {
                    const rid = entry.rid as ObjectId;
                    const rdoc = rdict.get(rid.toHexString());
                    const status = rdoc?.status ?? entry.status;
                    const review = reviewByRid.get(rid.toHexString()) || null;
                    const code = typeof rdoc?.code === 'string' ? rdoc.code : '';
                    return {
                        rid,
                        number: pidEntries.length - index,
                        recordUrl: this.url('record_detail', { rid }),
                        statusText: status === undefined ? '已提交' : (STATUS_SHORT_TEXTS[status as STATUS] || '已提交'),
                        score: entry.score,
                        isAccepted: status === STATUS.STATUS_ACCEPTED,
                        isPending: status !== undefined && isHomeworkJudgePending(status),
                        submittedAt: rdoc?._id?.getTimestamp?.() || rid.getTimestamp(),
                        lang: rdoc?.lang || '',
                        scratchBlocksUrl: canReviewCode && rdoc ? gradeScratchBlocksUrl(this, rdoc) : '',
                        codeAvailable: canReviewCode && !!code.trim(),
                        code: canReviewCode ? code.slice(0, 12000) : '',
                        codeTruncated: canReviewCode && code.length > 12000,
                        review,
                        reviewEntries: review ? homeworkReviewEntries(review) : [],
                    };
                });
                const latest = submissions[0];
                const review = latest?.review || null;
                const artwork = artworkByPid.get(pid);
                const isTurtleArtwork = !!(pdict[pid]?.tag || []).includes('Turtle作品');
                return {
                    pid,
                    title: pdict[pid]?.title || `P${pid}`,
                    problemUrl: this.url('problem_detail', { pid }),
                    rid: latest?.rid || null,
                    recordUrl: latest?.recordUrl || '',
                    statusText: artwork
                        ? (artwork.outcome === 'accepted' ? '作品已通过' : artwork.outcome === 'partial' ? '基础达标·冲满贯' : (artwork.outcome === 'revise' ? '需要订正' : '等待老师确认'))
                        : latest?.statusText || '未提交',
                    isAccepted: artwork ? artwork.outcome === 'accepted' : !!latest?.isAccepted,
                    isPending: artwork ? artwork.outcome === 'pending' : !!latest?.isPending,
                    submittedAt: artwork?.createdAt || latest?.submittedAt || null,
                    lang: latest?.lang || '',
                    codeAvailable: canReviewCode && (artwork ? !!artwork.code.trim() : !!latest?.codeAvailable),
                    code: canReviewCode ? (artwork ? artwork.code.slice(0, 12000) : (latest?.code || '')) : '',
                    codeTruncated: canReviewCode && (artwork
                        ? artwork.code.length > 12000 : !!latest?.codeTruncated),
                    review: review || null,
                    isTurtleArtwork,
                    canPartialArtwork: !!(pdict[pid] && isChallengePartialEligibleProblem(pdict[pid] as any)),
                    partialRpPreview: pdict[pid] ? roundRpChange(calcArtworkEntryRaw(pdict[pid] as any, 'partial')) : 0,
                    artwork: artwork ? {
                        id: artwork._id,
                        version: artwork.version,
                        outcome: artwork.outcome,
                        feedback: artwork.feedback,
                        runStatus: artwork.runStatus,
                        runStatusText: ({
                            not_run: '尚未运行', completed: '绘图完成', failed: '运行失败',
                            timeout: '运行超时', stopped: '已停止',
                        } as Record<string, string>)[artwork.runStatus] || '运行结果未知',
                        runOutput: artwork.runOutput,
                        runError: artwork.runError,
                        previewPath: artwork.previewPath,
                        previewUrl: artwork.previewPath
                            ? this.url('homework_artwork_preview', { tid, sid: artwork._id }) : '',
                    } : null,
                    submissions,
                    canReviewCode,
                    canReviewArtwork: canManageHomework(this, tdoc),
                };
            });
        }

        const credits = selected ? (await ContestModel.homeworkHistoricalCredits(tdoc, [selected.uid])).get(selected.uid) : undefined;
        const verifyAlertsByPid: Record<number, any[]> = {};
        if (selected && problems.length) {
            const alertDocs = await listVerifyChallengesForScope(domainId, {
                uids: [selected.uid],
                pids: problems.map((p) => p.pid),
                statuses: ['failed'],
                limit: 30,
            });
            for (const doc of alertDocs) {
                (verifyAlertsByPid[doc.pid] ||= []).push({
                    id: doc._id.toHexString(),
                    riskScore: doc.riskScore,
                    riskReasons: doc.riskReasons || [],
                    failReason: doc.failReason || 'wrong_answer',
                    code: String(doc.code || '').slice(0, 6000),
                    question: doc.question?.question || '',
                    options: doc.question?.options || [],
                    correctIndex: doc.question?.correctIndex,
                    selectedIndex: doc.selectedIndex,
                    teacherReviewed: doc.teacherReviewed || '',
                    createdAt: doc.createdAt,
                    overrideUrl: this.url('dtoj_code_verify_override', { cid: doc._id }),
                });
            }
        }
        for (const item of problems) {
            const credit = credits?.get(item.pid);
            if (!credit || item.artwork) continue;
            const latest = item.submissions[0];
            if (latest) {
                if (credit.status !== STATUS.STATUS_ACCEPTED) continue;
                if (latest.isAccepted && (latest.score ?? 100) >= credit.score) continue;
            }
            item.historicalCredit = credit;
        }
        this.view('homework_grade', {
            title: `批改作业 - ${tdoc.title}`,
            tdoc,
            students,
            selected,
            student,
            problems,
            verifyAlertsByPid,
            submissionTimeline: selected ? await gradeSubmissionTimeline(this, domainId, selected.uid, problems, {
                reviewTid: tdoc.docId, showCode: canReviewHomeworkCode(this, tdoc),
            }) : {},
            reviewHistory: selected ? await gradeReviewHistory(this, domainId, tdoc.docId, selected.uid, problems.map((problem) => problem.pid)) : {},
            canReviewCode: canReviewHomeworkCode(this, tdoc),
        });
    }
}

class DtojHomeworkGradeSaveHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('rid', Types.ObjectId)
    @param('outcome', Types.String)
    @param('source', Types.String, true)
    @param('feedback', Types.String, true)
    async post(
        domainId: string, tid: ObjectId, uid: number, pid: number, rid: ObjectId,
        outcome: string, source = 'manual', feedback = '',
    ) {
        const { tdoc, rdoc } = await reviewableHomeworkSubmission(this, domainId, tid, uid, pid, rid);
        const value = outcome as HomeworkReviewOutcome;
        if (!['accepted', 'revise'].includes(value)) throw new ValidationError('outcome');
        const text = feedback.trim();
        if (text.length > HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS) {
            throw new ValidationError(
                'feedback', null, `批改意见不能超过 ${HOMEWORK_REVIEW_FEEDBACK_MAX_CHARS} 字。`,
            );
        }
        const reviewSource = (source === 'ai' ? 'ai' : 'manual') as HomeworkReviewSource;
        const rawUploads = this.request.files?.attachments;
        const uploadFiles = (Array.isArray(rawUploads) ? rawUploads : rawUploads ? [rawUploads] : [])
            .filter((file) => !!file.originalFilename);
        if (!text && !uploadFiles.length) {
            throw new ValidationError('feedback', null, '请填写批改意见或添加截图。');
        }
        const attachmentLimitError = homeworkReviewAttachmentLimitError([], uploadFiles);
        if (attachmentLimitError === 'count') {
            throw new ValidationError('attachments', null, `每条批注最多添加 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT} 个附件。`);
        }
        if (attachmentLimitError === 'file-size') {
            throw new ValidationError('attachments', null, `单个附件不能超过 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES / 1024 / 1024} MB。`);
        }
        if (attachmentLimitError === 'total-size') {
            throw new ValidationError('attachments', null, `每道题的附件总大小不能超过 ${HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES / 1024 / 1024} MB。`);
        }

        const storedPaths: string[] = [];
        const uploadedAttachments: HomeworkReviewAttachment[] = [];
        try {
            for (const file of uploadFiles) {
                const filename = sanitizeHomeworkAttachmentFilename(file.originalFilename);
                const id = randomUUID();
                const path = `homework-review/${domainId}/${tid}/${uid}/${pid}/${rdoc._id}/${id}-${filename}`;
                await StorageModel.put(path, file.filepath, this.user._id);
                storedPaths.push(path);
                if (!await StorageModel.getMeta(path)) throw new ValidationError('attachments', null, '附件保存失败，请重试。');
                uploadedAttachments.push({ id, path, filename, size: file.size });
            }
        } catch (error) {
            if (storedPaths.length) await StorageModel.del(storedPaths, this.user._id).catch(() => undefined);
            throw error;
        }

        const nextReview = {
            outcome: value,
            source: reviewSource,
            feedback: text,
            attachments: uploadedAttachments,
        };
        const noticeKey = homeworkReviewNoticeKey(nextReview);
        try {
            await saveHomeworkReview({
                domainId, tid, uid, pid, rid: rdoc._id,
                ...nextReview,
                reviewer: this.user._id,
            });
            await (this.ctx as any).parallel('dtoj/homework-review', {
                domainId, tid, uid, pid, rid: rdoc._id, outcome: value,
            }).catch(() => undefined);
        } catch (error) {
            if (storedPaths.length) await StorageModel.del(storedPaths, this.user._id).catch(() => undefined);
            throw error;
        }
        const reviewUrl = `${this.url('homework_detail', { tid })}#problem-${pid}`;
        await notifyHomeworkReviewed(tdoc, this.user._id, uid, reviewUrl);
        await markHomeworkReviewNotified(domainId, tid, uid, pid, rdoc._id, noticeKey);
        scheduleWechatHomeworkReview(this, {
            domainId,
            uid,
            outcome: value,
            pid,
            courseTitle: tdoc.title || '',
            assign: tdoc.assign || [],
            pagePath: reviewUrl,
        });
        this.response.redirect = `${this.url('homework_grade', { tid })}?uid=${uid}#problem-${pid}`;
    }
}

class DtojHomeworkReviewAttachmentHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('rid', Types.ObjectId)
    @param('aid', Types.String)
    async get(domainId: string, tid: ObjectId, uid: number, pid: number, rid: ObjectId, aid: string) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        const isTeacher = canManageHomework(this, tdoc);
        if (!isTeacher && (this.user._id !== uid || !homeworkRequiredPids(tdoc, uid).includes(pid))) {
            throw new ForbiddenError(PERM.PERM_VIEW_HOMEWORK);
        }
        const rdoc = await RecordModel.get(domainId, rid);
        if (!rdoc || rdoc.uid !== uid || rdoc.pid !== pid) {
            throw new NotFoundError('homework attachment');
        }
        const reviews = await listHomeworkReviews(domainId, tid, uid, [rdoc._id]);
        const attachment = reviews.filter((review) => review.pid === pid).flatMap(homeworkReviewEntries)
            .flatMap((entry) => entry.attachments || []).find((item) => item.id === aid);
        if (!attachment || !await StorageModel.getMeta(attachment.path)) throw new NotFoundError('homework attachment');
        this.response.addHeader('Cache-Control', 'private, no-store');
        this.response.redirect = await StorageModel.signDownloadLink(attachment.path, attachment.filename, false, 'user');
    }
}

class DtojHomeworkGradeAiHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    @param('rid', Types.ObjectId)
    @param('model', Types.String, true)
    async post(domainId: string, tid: ObjectId, uid: number, pid: number, rid: ObjectId, model = '') {
        this.response.type = 'application/json';
        try {
            const { tdoc, rdoc } = await reviewableHomeworkSubmission(this, domainId, tid, uid, pid, rid);
            if (!canReviewHomeworkCode(this, tdoc)) throw new ForbiddenError(PERM.PERM_READ_RECORD_CODE);
            if (rdoc.status === STATUS.STATUS_ACCEPTED) throw new ValidationError('rid', null, '已通过的提交不需要 AI 批改。');
            const submission = await homeworkAiSubmission(rdoc);
            // ProblemModel.get parses testdata config into a display-only object and drops answers.
            // Keep the raw config here because objective grading needs its answer key.
            const pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
            const statement = homeworkReviewStatement(pdoc?.content);
            if (!statement.trim()) throw new ValidationError('pid', null, '未读取到题目题面，无法生成 AI 批改建议。');
            const problemConfig = parseHomeworkReviewConfig(pdoc?.config);
            const isObjective = problemConfig?.type === 'objective';
            const expectedAnswer = isObjective ? normalizeHomeworkReviewAnswers(problemConfig?.answers) : null;
            if (isObjective && !expectedAnswer) {
                throw new ValidationError('pid', null, '未读取到客观题标准答案，请先检查题目评测配置。');
            }
            const judgeStatus = STATUS_SHORT_TEXTS[rdoc.status as STATUS] || String(rdoc.status);
            const prompt = buildHomeworkReviewPrompt({
                title: pdoc?.title || `P${pid}`,
                judgeStatus,
                statement: truncateUtf8(statement, 24 * 1024),
                language: rdoc.lang || '未知',
                isObjective,
                expectedAnswers: expectedAnswer,
                submission: truncateUtf8(submission, 30 * 1024),
            });
            const feedback = await requestHomeworkAiFeedback(prompt, model.trim());
            this.response.body = { feedback };
        } catch (error: any) {
            this.response.status = error instanceof ForbiddenError || error instanceof NotAssignedError ? 403
                : error instanceof ValidationError ? 400
                    : error instanceof ContestNotFoundError ? 404
                        : 502;
            this.response.body = { error: error?.message || 'AI 批改暂时不可用，请稍后再试。' };
        }
    }
}

/** 老师手动结束作业：关闭后续提交，同时保留原有延期截止点以免重算历史扣分。 */
class DtojHomeworkCompleteHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    async post(domainId: string, tid: ObjectId) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
        if (tdoc.homeworkCompletedAt || ContestModel.isDone(tdoc) || ContestModel.isNotStarted(tdoc)) {
            this.response.redirect = this.url('homework_detail', { tid });
            return;
        }

        const now = new Date();
        const penaltySince = tdoc.penaltySince && tdoc.penaltySince < now ? tdoc.penaltySince : now;
        await ContestModel.edit(domainId, tid, {
            endAt: now,
            penaltySince,
            homeworkCompletedAt: now,
            homeworkCompletedBy: this.user._id,
        });
        this.response.redirect = this.url('homework_detail', { tid });
    }
}

function reorderedProblems(current: number[], original: string, order: string) {
    if (original !== current.join(',')) {
        throw new ValidationError('order', null, '题目顺序已更新，请刷新题目列表后重试。');
    }
    const pids = order.split(',').map(Number);
    const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b).join(',');
    if (pids.length !== current.length || order !== pids.join(',') || sorted(pids) !== sorted(current)) {
        throw new ValidationError('order', null, '题目列表不匹配，请刷新后重试。');
    }
    return pids;
}

async function homeworkWechatQrStudents(domainId: string, handler: Handler, roster?: Set<number> | null) {
    if (!roster?.size || !canManageGroups(handler.user)) return [];
    const groups = await manageableGroups(domainId, handler.user);
    const candidates = [...new Set(groups.flatMap((group) => group.uids || []))]
        .filter((uid) => roster.has(uid) && uid !== handler.user._id && !HIDDEN_DOMAIN_USER_IDS.has(uid));
    const users = await UserModel.getList(domainId, candidates);
    return candidates.filter((uid) => users[uid]?.hasPriv(PRIV.PRIV_USER_PROFILE)
        && !users[uid].hasPerm(PERM.PERM_EDIT_DOMAIN, PERM.PERM_MANAGE_GROUP_ALL, PERM.PERM_MANAGE_GROUP));
}

class DtojHomeworkWechatQrHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('uid', Types.PositiveInt)
    @param('csrf', Types.String)
    async post(domainId: string, tid: ObjectId, uid: number, csrf: string) {
        const expected = this.session.homeworkWechatQrCsrf;
        if (typeof expected !== 'string' || csrf !== expected) throw new ForbiddenError();
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
        const roster = (await homeworkRosterStats(domainId, [tdoc])).get(String(tid))?.roster;
        if (!(await homeworkWechatQrStudents(domainId, this, roster)).includes(uid)) {
            throw new PermissionError(PERM.PERM_MANAGE_GROUP);
        }

        const request = { domain: domainId, uid, result: null as { status: string, qr?: string } | null };
        this.response.addHeader('Cache-Control', 'no-store');
        await this.ctx.parallel('wechat/homework-bind-qr', request);
        this.response.status = request.result ? 200 : 503;
        this.response.body = request.result || { status: 'unavailable' };
    }
}

class DtojHomeworkProblemOrderHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('original', Types.String)
    @param('order', Types.String)
    async post(domainId: string, tid: ObjectId, original: string, order: string) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
        const pids = reorderedProblems(tdoc.pids, original, order);
        const result = await DocumentModel.coll.updateOne({
            domainId, docType: DocumentModel.TYPE_CONTEST, docId: tid,
            rule: tdoc.rule, owner: tdoc.owner, pids: tdoc.pids,
        }, { $set: { pids } });
        if (!result.matchedCount) throw new ValidationError('order', null, '题目顺序已更新，请刷新后重试。');
        this.response.body = { ok: true };
    }
}

class DtojClassroomProblemOrderHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    @param('original', Types.String)
    @param('order', Types.String)
    async post(domainId: string, id: ObjectId, original: string, order: string) {
        const lesson = await lessonEditDoc(domainId, this, id);
        const group = (await manageableGroups(domainId, this.user)).find((item) => item.name === lesson.group);
        if (!group) throw new PermissionError(PERM.PERM_MANAGE_GROUP);
        const pids = reorderedProblems([...new Set<number>(lesson.pids || [])], original, order);
        const result = await db.collection(LESSON_COLL).updateOne({
            _id: id, domainId, group: lesson.group, owner: lesson.owner, pids: lesson.pids,
        }, { $set: { pids, updatedAt: new Date() } });
        if (!result.matchedCount) throw new ValidationError('order', null, '题目顺序已更新，请刷新后重试。');
        this.response.body = { ok: true };
    }
}

/** 教师按题目设置完成名单；空名单会删掉该题的覆盖，恢复「全组都要完成」。 */
class DtojHomeworkProblemAssigneesHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('pid', Types.PositiveInt)
    @param('assignees', Types.ArrayOf(Types.PositiveInt), true)
    async post(domainId: string, tid: ObjectId, pid: number, assignees: number[] = []) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
        if (!(tdoc.pids || []).includes(pid)) throw new ValidationError('pid');

        const roster = (await homeworkRosterStats(domainId, [tdoc])).get(String(tdoc.docId))?.roster;
        const students = await homeworkAssignOptions(domainId);
        const eligible = new Set(students.students
            .filter((student) => !roster || roster.has(student.uid))
            .map((student) => student.uid));
        const picked = [...new Set(assignees.map(Number))];
        if (picked.some((uid) => !eligible.has(uid))) throw new ValidationError('assignees');

        const problemAssignees = { ...(tdoc.problemAssignees || {}) };
        if (picked.length && !coversAssignmentRoster(picked, roster || eligible)) problemAssignees[pid] = picked;
        else delete problemAssignees[pid];
        await ContestModel.edit(domainId, tid, { problemAssignees });
        this.response.redirect = this.url('homework_detail', { tid });
    }
}

async function saveObjectivePaper(
    domainId: string, paperPid: string, title: string,
    groupedProblems: Awaited<ReturnType<typeof homeworkObjectiveProblems>>,
    objectiveProblems: Awaited<ReturnType<typeof homeworkObjectiveProblems>>,
    paperTag: string, uid: number, createdPaperIds: number[], hidden = true,
) {
    const sources: { title: string, content: string, answers: Record<string, unknown> }[] = [];
    const fileCopies: { sourceDocId: number, sourceName: string, targetName: string }[] = [];
    try {
        for (const pdoc of groupedProblems) {
            if (pdoc.html) throw new Error(`${pdoc.title}: HTML 题面不能自动合并`);
            const sourceIndex = objectiveProblems.findIndex((item: any) => item.docId === pdoc.docId);
            const rewritten = rewriteObjectiveFileRefs(pdoc.content, pdoc, sourceIndex);
            fileCopies.push(...rewritten.copies.map((file) => ({ sourceDocId: pdoc.docId, ...file })));
            sources.push({ title: pdoc.title, content: rewritten.content, answers: pdoc.objectiveConfig.answers });
        }
    } catch (error: any) {
        throw new ValidationError('pid', null, `理论题准备失败：${error?.message || '题面或评测配置无法读取'}`);
    }
    let combined: ReturnType<typeof combineObjectiveProblems>;
    try {
        combined = combineObjectiveProblems(sources);
    } catch (error: any) {
        throw new ValidationError('pid', null, `理论题无法自动合并：${error?.message || '题号、题面或答案配置不匹配'}`);
    }

    const content = combined.content;
    const config = yaml.dump({ type: 'objective', answers: combined.answers }, { noRefs: true, lineWidth: -1 });
    const tags = [...new Set(groupedProblems.flatMap((pdoc: any) => pdoc.tag || [])
        .concat(['理论试卷', paperTag]))];
    const existingPaper = await ProblemModel.get(domainId, paperPid, ProblemModel.PROJECTION_PUBLIC, true);
    let paperDocId = existingPaper?.docId || 0;
    if (existingPaper) {
        if ((hidden && !existingPaper.hidden) || existingPaper.content !== content
            || (existingPaper.config && existingPaper.config !== config)) {
            throw new ValidationError('pid', null, '试卷编号已被其他题目占用，请联系管理员处理。');
        }
        if (existingPaper.title !== title
            || JSON.stringify(existingPaper.tag || []) !== JSON.stringify(tags)) {
            await ProblemModel.edit(domainId, existingPaper.docId, { title, tag: tags });
        }
    } else {
        const difficulty = groupedProblems.find((pdoc: any) => Number.isSafeInteger(pdoc.difficulty))?.difficulty;
        paperDocId = await ProblemModel.add(
            domainId, paperPid, title, content, uid, tags,
            { hidden, ...(difficulty ? { difficulty } : {}) },
        );
        createdPaperIds.push(paperDocId);
    }

    const paperDoc = await ProblemModel.get(domainId, paperDocId, ProblemModel.PROJECTION_PUBLIC, true);
    if (!paperDoc) throw new ProblemNotFoundError(domainId, paperPid);
    // addTestdata's config sync runs through an event listener; explicitly update the
    // document here so the verification below never races that asynchronous write.
    await ProblemModel.addTestdata(domainId, paperDocId, 'config.yaml', Buffer.from(config), uid);
    await ProblemModel.edit(domainId, paperDocId, { config });
    for (const file of fileCopies) {
        const sourcePath = `problem/${domainId}/${file.sourceDocId}/additional_file/${file.sourceName}`;
        const targetPath = `problem/${domainId}/${paperDocId}/additional_file/${file.targetName}`;
        if (!await StorageModel.exists(targetPath)) await StorageModel.copy(sourcePath, targetPath);
        if (!(paperDoc.additional_file || []).some((item: any) => item.name === file.targetName)) {
            await ProblemModel.addAdditionalFile(domainId, paperDocId, file.targetName, '', uid, true);
        }
    }
    if (!hidden && existingPaper?.hidden) await ProblemModel.edit(domainId, paperDocId, { hidden: false });
    const verifiedPaper = await ProblemModel.get(domainId, paperDocId, ProblemModel.PROJECTION_PUBLIC, true);
    if (!verifiedPaper || !!verifiedPaper.hidden !== hidden || verifiedPaper.title !== title
        || verifiedPaper.content !== content || verifiedPaper.config !== config) {
        throw new ValidationError('pid', null, '合成试卷保存后校验失败，请稍后重试。');
    }
    return paperDocId;
}

async function classroomSingleObjectiveProblems(domainId: string, pids: number[]) {
    return (await homeworkObjectiveProblems(domainId, { pids })).filter((problem) => (
        !problem.html && Object.keys(problem.objectiveConfig.answers).length === 1
        && !(problem.tag || []).includes('理论试卷')
    ));
}

class DtojClassroomProblemAssigneesHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    @param('pid', Types.PositiveInt)
    @param('assignees', Types.ArrayOf(Types.PositiveInt), true)
    async post(domainId: string, id: ObjectId, pid: number, assignees: number[] = []) {
        const lesson = await lessonEditDoc(domainId, this, id);
        const group = (await manageableGroups(domainId, this.user)).find((item) => item.name === lesson.group);
        if (!group) throw new PermissionError(PERM.PERM_MANAGE_GROUP);
        const picked = [...new Set(assignees.map(Number))];
        const roster = new Set(group.uids || []);
        if (picked.some((uid) => !roster.has(uid))) throw new ValidationError('assignees');

        const field = `problemAssignees.${pid}`;
        const filter = { _id: id, domainId, group: lesson.group, owner: lesson.owner, pids: pid };
        const result = await db.collection(LESSON_COLL).updateOne(filter, picked.length && !coversAssignmentRoster(picked, roster)
            ? { $set: { [field]: picked, updatedAt: new Date() } }
            : { $unset: { [field]: '' }, $set: { updatedAt: new Date() } });
        if (!result.matchedCount) throw new ValidationError('pid');
        this.response.redirect = `${this.url('dtoj_classroom_lesson', { id })}#problem-${pid}`;
    }
}

class DtojClassroomObjectivePaperHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const lesson = await lessonEditDoc(domainId, this, id);
        const group = (await manageableGroups(domainId, this.user)).find((item) => item.name === lesson.group);
        if (!group) throw new PermissionError(PERM.PERM_MANAGE_GROUP);
        const problems = await classroomSingleObjectiveProblems(domainId, lesson.pids);
        if (problems.length < 2) throw new ValidationError('pid', null, '至少需要两道单独的理论题才能合并。');
        const pids = problems.map((problem) => problem.docId);
        const scopes = pids.map((pid) => objectiveProblemAssignees(lesson, pid));
        if (new Set(scopes.map((scope) => JSON.stringify(scope))).size > 1) {
            throw new ValidationError('pid', null, '这些理论题的完成名单不同，请统一名单后再合并。');
        }
        const selected = new Set(pids);
        const hasProgress = async () => {
            const records = await RecordModel.getMulti(domainId, {
                uid: { $in: group.uids || [] }, pid: { $in: pids },
            }, { projection: { _id: 1 } }).limit(1).toArray();
            return records.length > 0 || !!await db.collection('dtoj_homework_review').findOne({
                domainId, tid: id, pid: { $in: pids },
            }, { projection: { _id: 1 } });
        };
        const checkProgress = async () => {
            if (await hasProgress()) throw new ValidationError('pid', null, '这些理论题已有学生提交或批注，不能直接合并。');
        };
        await checkProgress();

        const createdPaperIds: number[] = [];
        try {
            const paperId = await saveObjectivePaper(
                domainId, `clpaper${new ObjectId().toHexString()}`,
                truncateUtf8(`${lesson.title}（理论试卷）`, 240), problems, problems,
                '课堂理论试卷', this.user._id, createdPaperIds,
            );
            const updated = lesson.pids.filter((pid) => !selected.has(pid));
            updated.splice(lesson.pids.findIndex((pid) => selected.has(pid)), 0, paperId);
            const problemAssignees = { ...lesson.problemAssignees };
            for (const pid of pids) delete problemAssignees[pid];
            if (scopes[0]) problemAssignees[paperId] = scopes[0];
            await checkProgress();
            const result = await db.collection(LESSON_COLL).updateOne(
                { _id: id, domainId, pids: lesson.pids, owner: lesson.owner, group: lesson.group,
                    updatedAt: lesson.updatedAt ?? { $exists: false } },
                { $set: { pids: updated, problemAssignees, updatedAt: new Date() } },
            );
            if (!result.matchedCount) throw new ValidationError('pid', null, '课堂练习刚刚发生变化，请刷新后重试。');
        } catch (error) {
            await Promise.allSettled(createdPaperIds.map((paperId) => ProblemModel.del(domainId, paperId)));
            throw error;
        }
        this.response.redirect = this.url('dtoj_classroom_lesson', { id, query: { objectivePaper: 'merged' } });
    }
}

/** 把作业里的客观理论题按完成名单合成客观题试卷，老师批改和学生提交都按试卷版本记录。 */
class DtojHomeworkObjectivePaperHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    async post(domainId: string, tid: ObjectId) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);

        const objectiveProblems = await homeworkObjectiveProblems(domainId, tdoc);
        const objectivePids = [...new Set(objectiveProblems.map((pdoc: any) => pdoc.docId))];
        if (objectivePids.length < 2) {
            throw new ValidationError('pid', null, '这份作业至少需要两道客观题，才能合成试卷。');
        }
        const paperPrefix = `hwpaper${tid.toHexString()}`;
        if (objectiveProblems.every((pdoc: any) =>
            String(pdoc.pid || '').startsWith(paperPrefix) && (pdoc.tag || []).includes('作业理论试卷'))) {
            throw new ValidationError('pid', null, '这份作业的理论题已经按指定名单合并成试卷了。');
        }
        const groups = await homeworkObjectivePaperGroups(domainId, tdoc, objectivePids);
        const objectivePidSet = new Set(objectivePids);
        if (await hasHomeworkObjectiveSubmission(domainId, tid, objectivePids)) {
            throw new ValidationError('pid', null, '这些理论题已有学生提交记录，为保留原提交和批注，不能直接合并。');
        }

        const createdPaperIds: number[] = [];
        let homeworkUpdated = false;
        try {
            const paperDocIds: number[] = [];
            for (const [groupIndex, group] of groups.entries()) {
                const groupedProblems = objectiveProblems.filter((pdoc: any) => group.pids.includes(pdoc.docId));
                const titleSuffix = groups.length > 1 ? `（理论试卷·版本${groupIndex + 1}）` : '（理论试卷）';
                const title = truncateUtf8(`${tdoc.title}${titleSuffix}`, 240);
                const paperDocId = await saveObjectivePaper(
                    domainId, objectivePaperPid(tid, group.pids), title, groupedProblems,
                    objectiveProblems, '作业理论试卷', this.user._id, createdPaperIds, false,
                );
                paperDocIds.push(paperDocId);
            }

            const latestTdoc = await ContestModel.get(domainId, tid);
            if (latestTdoc.pids.join(',') !== tdoc.pids.join(',')) {
                throw new ValidationError('pid', null, '作业题目刚刚发生变化，请刷新页面后重试。');
            }
            const latestGroups = await homeworkObjectivePaperGroups(domainId, latestTdoc, objectivePids);
            if (JSON.stringify(latestGroups) !== JSON.stringify(groups)) {
                throw new ValidationError('pid', null, '理论题的完成名单刚刚发生变化，请刷新页面后重试。');
            }
            if (await hasHomeworkObjectiveSubmission(domainId, tid, objectivePids)) {
                throw new ValidationError('pid', null, '理论题刚刚出现学生提交记录，为保护原记录，本次没有合并。');
            }
            const firstObjectiveIndex = tdoc.pids.findIndex((pid) => objectivePidSet.has(pid));
            const beforeFirst = tdoc.pids.slice(0, firstObjectiveIndex).filter((pid) => !objectivePidSet.has(pid));
            const pids = tdoc.pids.filter((pid) => !objectivePidSet.has(pid));
            pids.splice(beforeFirst.length, 0, ...paperDocIds);
            const problemAssignees = { ...(latestTdoc.problemAssignees || {}) };
            for (const pid of objectivePids) delete problemAssignees[pid];
            for (const [index, group] of groups.entries()) {
                if (!group.appliesToWholeHomework) problemAssignees[paperDocIds[index]] = group.assignees;
            }
            await ContestModel.edit(domainId, tid, { pids, problemAssignees });
            homeworkUpdated = true;
            await ContestModel.recalcStatus(domainId, tid);
        } catch (error) {
            if (!homeworkUpdated && createdPaperIds.length) {
                await Promise.allSettled(createdPaperIds.map((paperId) => ProblemModel.del(domainId, paperId)));
            }
            throw error;
        }

        this.response.redirect = this.url('homework_detail', {
            tid, query: { objectivePaper: 'merged', paperCount: groups.length },
        });
    }
}

/** Reuse the same hidden single-question documents for homework and classroom practice. */
async function selectedObjectiveProblemIds(
    domainId: string, pdoc: NonNullable<Awaited<ReturnType<typeof ProblemModel.get>>>,
    questions: string[], uid: number, createdQuestionDocIds: number[],
) {
    let pids = [pdoc.docId];
    if (typeof pdoc.config === 'object' && pdoc.config?.type === 'objective') {
        const requested = questions.map((value) => value.trim()).filter(Boolean).map(Number);
        if (!requested.length || requested.some((value) => !Number.isSafeInteger(value) || value < 1)) {
            throw new ValidationError('questions');
        }
        const source = await ProblemModel.get(domainId, pdoc.docId, ProblemModel.PROJECTION_PUBLIC, true);
        if (!source || source.html) throw new ValidationError('questions');
        let sourceConfig: any;
        let objectiveQuestions: ReturnType<typeof splitObjectiveQuestions>;
        try {
            sourceConfig = typeof source.config === 'string' ? yaml.load(source.config || '{}') : source.config;
            if (sourceConfig?.type !== 'objective' || !sourceConfig.answers) throw new Error('invalid objective config');
            objectiveQuestions = splitObjectiveQuestions(source.content, sourceConfig.answers);
        } catch {
            throw new ValidationError('questions');
        }
        const selected = [...new Set(requested)].sort((a, b) => a - b);
        if (selected.some((number) => number > objectiveQuestions.length)) throw new ValidationError('questions');

        pids = [];
        for (const number of selected) {
            const question = objectiveQuestions[number - 1];
            const questionPid = `hwq${source.docId}q${number}`;
            const questionTitle = `${source.title}（第${number}题）`;
            const questionContent = JSON.stringify(question.content);
            const questionConfig = yaml.dump({
                ...sourceConfig,
                answers: { 1: sourceConfig.answers[question.answerKey] },
            }, { noRefs: true, lineWidth: -1 });
            let questionDoc = await ProblemModel.get(domainId, questionPid, ProblemModel.PROJECTION_PUBLIC, true);
            if (questionDoc) {
                if (questionDoc.title !== questionTitle
                    || questionDoc.content !== questionContent || questionDoc.config !== questionConfig) {
                    throw new ValidationError('questions');
                }
            } else {
                const meta: { hidden: boolean, difficulty?: number } = { hidden: false };
                if (typeof source.difficulty === 'number') meta.difficulty = source.difficulty;
                const questionDocId = await ProblemModel.add(
                    domainId, questionPid, questionTitle, questionContent, uid,
                    source.tag || [], meta,
                );
                createdQuestionDocIds.push(questionDocId);
                questionDoc = await ProblemModel.get(domainId, questionDocId, ProblemModel.PROJECTION_PUBLIC, true);
            }
            if (!questionDoc) throw new ProblemNotFoundError(domainId, questionPid);
            const hasConfig = (questionDoc.data || []).some((file: any) => ['config.yaml', 'config.yml'].includes(String(file.name).toLowerCase()));
            if (!hasConfig) {
                await ProblemModel.addTestdata(domainId, questionDoc.docId, 'config.yaml', Buffer.from(questionConfig), uid);
            }
            const sourceFiles = new Set((source.additional_file || []).map((file: any) => file.name));
            const refs = [...questionContent.matchAll(/file:\/\/([^\s)\\"]+)/g)];
            const filenames = [...new Set(refs.map((match) => {
                try { return decodeURIComponent(match[1].split(/[?#]/, 1)[0]).replace(/^\/+/, ''); } catch { return ''; }
            }).filter((filename) => filename && sourceFiles.has(filename)))];
            for (const filename of filenames) {
                if ((questionDoc.additional_file || []).some((file: any) => file.name === filename)) continue;
                const sourcePath = `problem/${domainId}/${source.docId}/additional_file/${filename}`;
                const targetPath = `problem/${domainId}/${questionDoc.docId}/additional_file/${filename}`;
                if (!await StorageModel.exists(targetPath)) await StorageModel.copy(sourcePath, targetPath);
                await ProblemModel.addAdditionalFile(domainId, questionDoc.docId, filename, '', uid, true);
            }
            if (questionDoc.hidden) await ProblemModel.edit(domainId, questionDoc.docId, { hidden: false });
            pids.push(questionDoc.docId);
        }
    }
    return pids;
}

async function homeworkProblemCourseLanguage(handler: Handler, domainId: string, trid: unknown, pid: number) {
    if (typeof trid !== 'string' || !ObjectId.isValid(trid)) return undefined;
    if (!handler.user.hasPerm(PERM.PERM_VIEW_TRAINING)) return undefined;
    const [course] = await TrainingModel.getMulti(domainId, { docId: new ObjectId(trid), 'dag.pids': pid })
        .project<{ dtoj?: { language?: string } }>({ 'dtoj.language': 1 }).limit(1).toArray();
    return course ? courseAssignmentLanguage(course) : undefined;
}

/**
 * 题目页侧栏的「添加作业」：给这道题现建一份作业，分给勾中的分组或同学。
 *
 * 为什么不复用 core 的作业编辑表单：那边新建时默认「明天零点开始、七天后截止」，
 * 而这里要的是「现在开始、一个月后截止」；走自己的入口，默认值才不用回来改。
 * assign 的语义与 core 完全一致（见 homeworkAssignOptions），建完直接跳作业详情页，
 * 想改时间或加题都在那页上做。
 */
class DtojProblemAddHomeworkHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('title', Types.Title)
    @param('assign', Types.CommaSeperatedArray, true)
    @param('questions', Types.CommaSeperatedArray, true)
    @param('paperMode', Types.String, true)
    @param('assignmentLanguage', Types.String, true)
    @param('trid', Types.String, true)
    async post(
        domainId: string, pid: string | number, title: string,
        assign: string[] = [], questions: string[] = [], paperMode = '', requestedLanguage = '', trid = '',
    ) {
        // 校验器按逗号切但不裁空白，空值也照收，所以这里自己清一遍
        const picked = [...new Set(assign.map((i) => i.trim()).filter((i) => i))];
        if (!picked.length) throw new ValidationError('assign');
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) throw new ProblemNotFoundError(domainId, pid);
        // 看不见的隐藏题不能拿来布置；门槛与 core 的作业编辑页一致（doThrow 默认开启）
        await ProblemModel.getList(
            domainId, [pdoc.docId], this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id,
        );
        const language = await homeworkProblemCourseLanguage(this, domainId, trid, pdoc.docId)
            || requireAssignmentLanguage(requestedLanguage);
        await assertSubjectTrackAccess(domainId, this.user, language);
        const beginAt = new Date();
        const penaltySince = addOneMonth(beginAt);
        const createdQuestionDocIds: number[] = [];
        try {
            const homeworkPids = paperMode === 'whole'
                ? [pdoc.docId]
                : await selectedObjectiveProblemIds(domainId, pdoc, questions, this.user._id, createdQuestionDocIds);
            const tid = await ContestModel.add(
                domainId,
                await formatHomeworkTitle(domainId, title, this.user.displayName || this.user.uname, picked),
                '', this.user._id, 'homework', beginAt, penaltySince, homeworkPids, false,
                { penaltySince, penaltyRules: HOMEWORK_PENALTY_RULES, assign: picked, assignmentLanguage: language },
            );
            scheduleWechatHomeworkAssigned(this, await ContestModel.get(domainId, tid));
            this.response.redirect = this.url('homework_detail', { tid });
        } catch (error) {
            await Promise.allSettled(createdQuestionDocIds.map((docId) => ProblemModel.del(domainId, docId)));
            throw error;
        }
    }
}

/**
 * 学生在作业页提问。
 *
 * 门槛和作业详情页一致：分给我的、或我认领过的才够得着；老师不受「分给谁」限制。
 * 默认私问，学生自己勾「公开」才会让同一次作业的其他人看到，见 homeworkQA。
 */
class DtojHomeworkAskHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('content', Types.Content, true)
    @param('subject', Types.Int, true)
    @param('isPublic', Types.Boolean, true)
    async post(domainId: string, tid: ObjectId, content = '', subject = 0, isPublic = false) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        this.checkPerm(PERM.PERM_VIEW_HOMEWORK);
        if (!canManageHomework(this, tdoc)) {
            const groups = await myHomeworkGroups(domainId, this.user._id);
            if (tdoc.assign?.length && !new Set(tdoc.assign).intersection(new Set(groups)).size) {
                throw new NotAssignedError('homework', tid);
            }
        }
        const uploads = getImageUploadFiles(this.request.files?.attachments);
        if (!content.trim() && !uploads.length) throw new ValidationError('content', null, '请输入文字或添加截图。');
        await this.limitRate('add_discussion', 3600, 60);
        const attachments = await storeImageAttachments(
            uploads, this.user._id,
            'homework-qa/' + domainId + '/' + tid + '/' + this.user._id + '/' + randomUUID(),
        );
        const mentioned = await askHomeworkQuestion(
            domainId, tdoc, this.user._id, content, !!isPublic, +subject || 0,
            this.request.ip, this.url('homework_detail', { tid }), attachments,
        );
        if (canManageHomework(this, tdoc) && isPublic) scheduleWechatHomeworkPublic(this, tdoc);
        else if (canManageHomework(this, tdoc) && mentioned.length) scheduleWechatHomeworkMention(this, tdoc, mentioned);
        this.back();
    }
}

/** 老师回复一条提问。管不了这次作业的人用不了。 */
class DtojHomeworkReplyHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('did', Types.ObjectId)
    @param('content', Types.Content, true)
    async post(domainId: string, tid: ObjectId, did: ObjectId, content = '') {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);
        // 只认挂在这份作业下的提问，免得拿别的作业的 did 来回帖
        const qdoc = await DocumentModel.get(domainId, DocumentModel.TYPE_CONTEST_CLARIFICATION, did);
        if (!qdoc || String(qdoc.parentId) !== String(tid)) throw new ContestNotFoundError(domainId, tid);
        const uploads = getImageUploadFiles(this.request.files?.attachments);
        if (!content.trim() && !uploads.length) throw new ValidationError('content', null, '请输入文字或添加截图。');
        await this.limitRate('add_discussion', 3600, 60);
        const attachments = await storeImageAttachments(
            uploads, this.user._id,
            'homework-qa/' + domainId + '/' + tid + '/' + did + '/' + randomUUID(),
        );
        await replyHomeworkQuestion(
            domainId, tdoc, did, this.user._id, content, this.request.ip,
            this.url('homework_detail', { tid }), attachments,
        );
        this.back();
    }
}

/** 作业负责人或管理员删除答疑提问/回复；replyId 为空时删除整条提问及其回复。 */
class DtojHomeworkDeleteMessageHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('did', Types.ObjectId)
    @param('replyId', Types.ObjectId, true)
    async post(domainId: string, tid: ObjectId, did: ObjectId, replyId?: ObjectId) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        if (!canManageHomework(this, tdoc)) throw new ForbiddenError(PERM.PERM_EDIT_HOMEWORK);

        const qdoc = await DocumentModel.get(domainId, DocumentModel.TYPE_CONTEST_CLARIFICATION, did);
        if (!qdoc || qdoc.parentType !== DocumentModel.TYPE_CONTEST || String(qdoc.parentId) !== String(tid)) {
            throw new ContestNotFoundError(domainId, tid);
        }

        if (replyId) {
            const targetReply = (qdoc.reply || []).find((reply: any) => String(reply._id) === String(replyId));
            if (!targetReply) throw new ValidationError('replyId');
            await DocumentModel.deleteSub(domainId, DocumentModel.TYPE_CONTEST_CLARIFICATION, did, 'reply', replyId);
            await deleteImageAttachments(targetReply.attachments || [], this.user._id);
            await OplogModel.log(this, 'dtoj.homeworkQA.deleteReply', {
                domainId, tid: String(tid), did: String(did), replyId: String(replyId),
            });
        } else {
            const attachments = [
                ...(qdoc.attachments || []),
                ...(qdoc.reply || []).flatMap((reply: any) => reply.attachments || []),
            ];
            await DocumentModel.deleteOne(domainId, DocumentModel.TYPE_CONTEST_CLARIFICATION, did);
            await deleteImageAttachments(attachments, this.user._id);
            await OplogModel.log(this, 'dtoj.homeworkQA.deleteQuestion', {
                domainId, tid: String(tid), did: String(did),
            });
        }
        this.response.redirect = this.url('homework_detail', { tid });
    }
}

class DtojHomeworkQAImageHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('did', Types.ObjectId)
    @param('aid', Types.String)
    async get(domainId: string, tid: ObjectId, did: ObjectId, aid: string) {
        const tdoc = await ContestModel.get(domainId, tid);
        if (tdoc?.rule !== 'homework') throw new ContestNotFoundError(domainId, tid);
        this.checkPerm(PERM.PERM_VIEW_HOMEWORK);
        const qdoc = await DocumentModel.get(domainId, DocumentModel.TYPE_CONTEST_CLARIFICATION, did) as any;
        if (!qdoc || qdoc.parentType !== DocumentModel.TYPE_CONTEST || String(qdoc.parentId) !== String(tid)) {
            throw new NotFoundError('homework Q&A image');
        }

        const canManage = canManageHomework(this, tdoc);
        const mentioned = Array.isArray(qdoc.mentioned) && qdoc.mentioned.includes(this.user._id);
        if (!canManage && qdoc.owner !== this.user._id && !qdoc.isPublic && !mentioned) {
            throw new ForbiddenError(PERM.PERM_VIEW_HOMEWORK);
        }
        if (
            !canManage && tdoc.assign?.length && !this.user.own(tdoc)
            && !this.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD)
            && !new Set(tdoc.assign).intersection(new Set(this.user.group || [])).size
        ) throw new NotAssignedError('homework', tid);

        const attachments = [
            ...(qdoc.attachments || []),
            ...(qdoc.reply || []).flatMap((reply: any) => reply.attachments || []),
        ];
        const attachment = attachments.find((item: any) => item.id === aid);
        if (!attachment || !await StorageModel.getMeta(attachment.path)) throw new NotFoundError('homework Q&A image');
        this.response.addHeader('Cache-Control', 'private, no-store');
        this.response.redirect = await StorageModel.signDownloadLink(attachment.path, undefined, false, 'user');
    }
}

/**
 * 自助加入分组。
 *
 * 个人主页的「加入分组」弹层提交到这里：勾上的加进去，取消勾选的把我摘出来。
 * 只能改自己的组籍，管理员那边另有 /domain/group 管全部。规则见 userGroups.ts。
 */
class DtojUserGroupHandler extends Handler {
    noCheckPermView = true;

    @param('uid', Types.Int)
    @param('groups', Types.CommaSeperatedArray, true)
    async post(domainId: string, uid: number, groups: string[] = []) {
        if (uid !== this.user._id) throw new ForbiddenError('Not your own profile');
        await applyUserGroups(domainId, this.user._id, new Set(groups));
        this.response.redirect = this.url('user_detail', { uid });
    }
}

/**
 * 教师视角的小组管理。
 *
 * 为什么不复用 /domain/group：那个页面的门槛是 PERM_EDIT_DOMAIN（拿到就等于拿到整个域，
 * 连角色表都能改），组员还是个裸 uid 输入框。这边只要管组权限，组员从名单里勾。
 *
 * 三条硬约束，理由分散在下面各处：
 *   1. 只看得见、只能动自己名下的组（除非有 PERM_MANAGE_GROUP_ALL）
 *   2. 组名建完不许改 —— tdoc.assign 存的就是组名字符串，改名会让历史分派全断
 *   3. 只能加没有管理权限的账号 —— 组参与 assign，不能拿它给自己开门
 */
function requireGroupManager(handler: Handler) {
    if (!canManageGroups(handler.user)) throw new PermissionError(PERM.PERM_MANAGE_GROUP);
}

/** 取出这个组并要求归我管。不存在的组、别人的组，一律按没权限处理，不区分对待。 */
async function requireMyGroup(handler: Handler, domainId: string, name: string) {
    const [gdoc] = await UserModel.listGroup(domainId, undefined, [name]);
    if (!gdoc || (!ownsGroup(handler.user, gdoc) && !handler.user.hasPerm(PERM.PERM_EDIT_DOMAIN))) {
        throw new PermissionError(PERM.PERM_MANAGE_GROUP);
    }
    return gdoc;
}

class DtojGroupHandler extends DtojDataHandler {
    // 这个 get 没有查询参数、也就没有 @param，而 domainId 的注入是挂在 @param 上面的
    // （见 framework/framework/decorators.ts 的 domainIdStyle 分支），所以这里照 core 的
    // DomainUserGroupHandler 那样从 args 里取，别写成 get(domainId: string)。
    async get({ domainId }: { domainId: string }) {
        requireGroupManager(this);
        const [groups, members, groupTrackMap, operatorTracks] = await Promise.all([
            manageableGroups(domainId, this.user),
            addableGroupMembers(domainId),
            getGroupSubjectTrackMap(domainId),
            getAllowedSubjectTracks(domainId, this.user),
        ]);
        const usage = await groupUsageCounts(domainId, groups.map((gdoc) => gdoc.name));
        const creators = await groupCreators(domainId, groups);
        // 组员里可能有不在「可加入」名单上的人（后来当了老师之类），名字单独取一遍
        const uids = new Set<number>(members.map((m) => m.uid));
        for (const gdoc of groups) for (const uid of gdoc.uids || []) uids.add(uid);
        const creatorOptions = [...new Set(groups.map((gdoc) => creators[gdoc.name]))]
            .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
        const synced = Number(queryOf(this, 'synced') || 0);
        this.view('dtoj_domain_group', {
            groups: groups.map((gdoc) => ({
                name: gdoc.name,
                displayName: gdoc.displayName || gdoc.name,
                mine: gdoc.owner === this.user._id,
                creator: creators[gdoc.name],
                uids: [...(gdoc.uids || [])],
                used: usage[gdoc.name] || 0,
                track: groupTrackMap[gdoc.name] || '',
                trackLabel: groupTrackMap[gdoc.name] ? SUBJECT_TRACK_LABELS[groupTrackMap[gdoc.name]] : '',
            })),
            creatorOptions,
            members,
            names: await memberNames(domainId, [...uids]),
            canManageAll: managesAllGroups(this.user),
            isDomainAdmin: this.user.hasPerm(PERM.PERM_EDIT_DOMAIN),
            operatorTracks,
            trackLabels: SUBJECT_TRACK_LABELS,
            syncedCount: Number.isFinite(synced) && synced > 0 ? synced : 0,
        });
    }
}

/** 建组。组名不可重复、建完不可改；owner 记成建组人。 */
class DtojGroupCreateHandler extends DtojDataHandler {
    @param('name', Types.Name)
    @param('track', Types.String, true)
    async post(domainId: string, name: string, track = '') {
        requireGroupManager(this);
        const want = (name || '').trim();
        // 纯数字的组名要挡掉：UserModel.listGroup 会给每个 uid 补一条同名合成组，
        // 建一个叫「16」的组，assign 里的「16」就分不清是人还是组了
        if (Number.isSafeInteger(+want)) throw new ValidationError('name');
        const normalizedTrack = normalizeSubjectTrack(track);
        if (normalizedTrack) {
            await assertSubjectTrackAccess(domainId, this.user, normalizedTrack);
        }
        if (!await UserModel.createGroup(domainId, want, this.user._id)) {
            throw new ValidationError('name', null, `已经有一个叫「${want}」的小组了，换个名字`);
        }
        if (normalizedTrack) {
            await setGroupSubjectTrack(domainId, want, normalizedTrack);
        }
        this.response.redirect = this.url('dtoj_group');
    }
}

/** 修改班级默认学科，并可选一键追加下发给当前全班成员。 */
class DtojGroupTrackHandler extends DtojDataHandler {
    @param('name', Types.String)
    @param('track', Types.String, true)
    @param('syncMembers', Types.String, true)
    async post(domainId: string, name: string, track = '', syncMembers = '') {
        const gdoc = await requireMyGroup(this, domainId, name);
        const normalizedTrack = normalizeSubjectTrack(track);
        if (normalizedTrack) {
            await assertSubjectTrackAccess(domainId, this.user, normalizedTrack);
        }
        await setGroupSubjectTrack(domainId, gdoc.name, normalizedTrack || '');
        let synced = 0;
        if (normalizedTrack && (syncMembers === '1' || syncMembers === 'on' || syncMembers === 'true')) {
            synced = await appendTrackToUsers(domainId, gdoc.uids || [], normalizedTrack);
        }
        this.response.redirect = synced
            ? this.url('dtoj_group', { query: { synced: String(synced) } })
            : this.url('dtoj_group');
    }
}

/**
 * 解析表单/JSON 传入的 uid 列表。
 * 兼容数组、逗号分隔字符串、单个数字/字符串，以及 qs 超过默认 arrayLimit(20) 时
 * 将同名 checkbox 折叠成的类数组对象（{ '0': '101', ... }）。
 */
function parseLooseNumericUids(raw: unknown): number[] {
    if (raw === undefined || raw === null || raw === '') return [];
    let items: unknown[];
    if (Array.isArray(raw)) {
        items = raw;
    } else if (typeof raw === 'string') {
        items = raw.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (typeof raw === 'number') {
        items = [raw];
    } else if (typeof raw === 'object') {
        items = Object.values(raw as Record<string, unknown>);
    } else {
        throw new ValidationError('uids');
    }
    const result: number[] = [];
    for (const item of items) {
        if (item === undefined || item === null || item === '') continue;
        const n = Number(item);
        if (!Number.isSafeInteger(n) || n <= 0) throw new ValidationError('uids');
        result.push(n);
    }
    return [...new Set(result)];
}

/** 保存组员。逐个人按名单核过才写得进去，不靠前端那个勾选框。 */
class DtojGroupMembersHandler extends DtojDataHandler {
    @param('name', Types.Name)
    @param('uids', Types.Any, true)
    async post(domainId: string, name: string, rawUids?: unknown) {
        const uids = parseLooseNumericUids(rawUids);
        const gdoc = await requireMyGroup(this, domainId, name);
        const allowed = new Set((await addableGroupMembers(domainId)).map((m) => m.uid));
        const current = new Set(gdoc.uids || []);
        // 名单外的老组员原样留着，这次只是改不动他们 —— 老师一保存就把老数据抹掉更糟
        const want = new Set([...current].filter((uid) => !allowed.has(uid)));
        for (const uid of uids) if (allowed.has(uid)) want.add(uid);
        const addedUids = [...want].filter((uid) => !current.has(uid));
        const removedUids = [...current].filter((uid) => !want.has(uid));
        // 按人做原子的增删，不整表覆盖。学生自助加入和老师保存名单赶在一起时，
        // 覆盖式写入会把对方刚加的人抹掉，逐人增删不会
        await Promise.all([
            ...addedUids.map((uid) => UserModel.addGroupUser(domainId, gdoc.name, uid)),
            ...removedUids.map((uid) => UserModel.removeGroupUser(domainId, gdoc.name, uid)),
        ]);
        // 拉学生进带默认学科的班级时，自动为其追加该学科（移出班不收回，避免误伤升班/转班学生）
        if (addedUids.length) {
            const groupTrack = await getGroupSubjectTrack(domainId, gdoc.name);
            if (groupTrack) {
                const operatorAllowed = await getAllowedSubjectTracks(domainId, this.user);
                if (canAccessSubjectTrack(operatorAllowed, groupTrack)) {
                    await appendTrackToUsers(domainId, addedUids, groupTrack);
                }
            }
        }
        this.response.redirect = this.url('dtoj_group');
    }
}

/** 删自己的组。assign 里有它的作业/比赛会变成死引用，所以有引用就不给删。 */
class DtojGroupDeleteHandler extends DtojDataHandler {
    @param('name', Types.Name)
    async post(domainId: string, name: string) {
        const gdoc = await requireMyGroup(this, domainId, name);
        const usage = await groupUsageCounts(domainId, [gdoc.name]);
        const used = usage[gdoc.name] || 0;
        if (used) throw new ValidationError('name', null, `还有 ${used} 份作业或比赛在用它，先改掉那些分派再删`);
        await UserModel.delGroup(domainId, gdoc.name);
        this.response.redirect = this.url('dtoj_group');
    }
}

const DOMAIN_STUDENT_PAGE_SIZE = 30;

/**
 * 教师的「管理用户」。
 *
 * 只有三件事：看学生名单、把用户名建成学生账号、给学生重置密码。改角色、移出域、删账号
 * 这里都没有 —— 那些还归管理员的 /domain/user（那个页面的门槛是 PERM_EDIT_DOMAIN，
 * 拿到就等于拿到整个域）。范围收窄的实现在 domainUsers.ts 里：两个写入口都按「本域学生」
 * 重新核一遍，不认页面传来的角色或 uid。
 */
class DtojDomainUserHandler extends DtojDataHandler {
    @query('page', Types.PositiveInt, true)
    @query('q', Types.Content, true)
    @query('find', Types.Int, true)
    @query('track', Types.String, true)
    async get(domainId: string, page = 1, q = '', find?: number, track = '') {
        await this.renderPage(domainId, { page, q, find, track });
    }

    @param('usernames', Types.Content)
    async postCreate(domainId: string, usernames: string) {
        // 一行一个；逗号、顿号、分号也当分隔符 —— 从表格里复制出来多半是这几种
        const names = usernames.split(/[\s,，、;；]+/).filter(Boolean);
        if (!names.length) throw new ValidationError('usernames');
        const result = await createStudents(domainId, names, this.request.ip);
        const requestedTracks = normalizeSubjectTracks(this.request.body?.tracks);
        const targetUnames = [...result.created, ...result.linked];
        const addedStudents: Array<{ uid: number; uname: string }> = [];
        for (const uname of targetUnames) {
            // eslint-disable-next-line no-await-in-loop
            const udoc = await UserModel.getByUname('system', uname);
            if (udoc?._id) addedStudents.push({ uid: udoc._id, uname: udoc.uname });
        }
        if (requestedTracks.length && addedStudents.length) {
            await batchSetUserSubjectTracks(domainId, this.user, addedStudents.map((s) => s.uid), requestedTracks, 'add');
        }
        if (addedStudents.length) {
            try {
                await notifyAdminsNewStudents(domainId, addedStudents, {
                    excludeUid: this.user._id,
                    source: `由 ${this.user.displayName || this.user.uname} 添加`,
                });
            } catch {
                // 站内信通知失败不影响建号结果
            }
        }
        await OplogModel.log(this, 'dtoj.domain.createStudents', {
            domainId, created: result.created, linked: result.linked, failed: result.failed.map((i) => i.uname),
        });
        await this.renderPage(domainId, { page: 1, result });
    }

    @param('uids', Types.Any, true)
    async postInitPassword(domainId: string, rawUids?: unknown) {
        const uids = parseLooseNumericUids(rawUids);
        const done = await initStudentPasswords(domainId, uids);
        await OplogModel.log(this, 'dtoj.domain.initStudentPassword', { domainId, uids: done });
        await this.renderPage(domainId, { page: 1, initDone: done.length });
    }

    @param('uids', Types.Any, true)
    async postSetTracks(domainId: string, rawUids?: unknown) {
        const uids = parseLooseNumericUids(rawUids);
        const students = await listStudents(domainId);
        const studentSet = new Set(students.map((s) => s.uid));
        const targets = uids.filter((uid) => studentSet.has(uid));
        const rawMode = String(this.request.body?.mode || 'add');
        const mode: 'replace' | 'add' | 'remove' = rawMode === 'replace' || rawMode === 'remove' ? rawMode : 'add';
        const requestedTracks = normalizeSubjectTracks(this.request.body?.tracks);
        const tracksDone = await batchSetUserSubjectTracks(domainId, this.user, targets, requestedTracks, mode);
        await OplogModel.log(this, 'dtoj.domain.batchStudentTracks', {
            domainId, uids: targets, mode, tracks: requestedTracks, updated: tracksDone,
        });
        await this.renderPage(domainId, {
            page: Number(this.request.body?.page) || 1,
            q: String(this.request.body?.q || ''),
            track: String(this.request.body?.trackFilter || ''),
            tracksDone,
        });
    }

    /**
     * 列表和操作结果都从这儿出。POST 完直接重画这一页，结果就留在表单上方，
     * 省得再想一个提示条的位置（也免了跳转后被刷新重提交的尴尬）。
     */
    private async renderPage(domainId: string, opts: {
        page?: number,
        q?: string,
        find?: number,
        track?: string,
        result?: CreateStudentsResult,
        initDone?: number,
        tracksDone?: number,
    }) {
        const [domain, all, operatorTracks] = await Promise.all([
            DomainModel.get(domainId),
            listStudents(domainId, opts.q),
            getAllowedSubjectTracks(domainId, this.user),
        ]);
        const tracksMap = await getUserSubjectTracksMap(domainId, all.map((s) => s.uid));
        const trackFilter = String(opts.track || '').trim();
        const withTracks = all.map((s) => ({ ...s, tracks: tracksMap[s.uid] || [] }));
        // find 是 core 那边的一栏「按 uid 找人」，这里保留是为了从别处跳过来能对上号
        let list = opts.find ? withTracks.filter((student) => student.uid === opts.find) : withTracks;
        if (trackFilter === 'none') list = list.filter((s) => !s.tracks.length);
        else if (normalizeSubjectTrack(trackFilter)) {
            const want = normalizeSubjectTrack(trackFilter)!;
            list = list.filter((s) => s.tracks.includes(want));
        }
        const ucount = list.length;
        const upcount = Math.max(1, Math.ceil(ucount / DOMAIN_STUDENT_PAGE_SIZE));
        const page = Math.min(Math.max(1, opts.page || 1), upcount);
        this.view('dtoj_domain_user', {
            domain,
            rows: list.slice((page - 1) * DOMAIN_STUDENT_PAGE_SIZE, page * DOMAIN_STUDENT_PAGE_SIZE),
            page,
            upcount,
            ucount,
            q: opts.q || '',
            find: opts.find,
            trackFilter,
            operatorTracks,
            trackLabels: SUBJECT_TRACK_LABELS,
            role: studentRoleName(),
            defaultPassword: STUDENT_DEFAULT_PASSWORD,
            result: opts.result,
            initDone: opts.initDone,
            tracksDone: opts.tracksDone,
        });
    }
}

/** 老师和域管理员维护本域学生学科权限（老师严格限定在自己拥有的学科范围内，不覆盖学生已有其他学科）。 */
class DtojStudentTracksHandler extends DtojDataHandler {
    noCheckPermView = true;

    @param('uid', Types.PositiveInt)
    @param('tracks', Types.String, true)
    async post(domainId: string, uid: number, tracks = '') {
        if (!this.user.hasPerm(PERM.PERM_MANAGE_STUDENT, PERM.PERM_EDIT_DOMAIN)) {
            throw new PermissionError(PERM.PERM_MANAGE_STUDENT);
        }
        const isStudent = await DomainModel.getMultiUserInDomain(domainId, {
            uid,
            role: studentRoleName(),
            join: true,
        }).limit(1).hasNext();
        if (!isStudent && !isSubjectTrackAdmin(this.user)) throw new ForbiddenError();
        const saved = await setUserSubjectTracks(domainId, this.user, uid, tracks);
        await OplogModel.log(this, 'dtoj.domain.setStudentTracks', { domainId, uid, tracks: saved });
        this.response.type = 'application/json';
        this.response.body = { ok: true, tracks: saved };
    }
}

const DOMAIN_TRACKS_PAGE_SIZE = 40;

/** 域管理员全量学科权限管理页（可按角色/学科/未分配筛选，并支持单行保存和批量设为/追加/移除）。 */
class DtojDomainTracksHandler extends DtojDataHandler {
    @query('page', Types.PositiveInt, true)
    @query('role', Types.String, true)
    @query('track', Types.String, true)
    @query('q', Types.Content, true)
    async get(domainId: string, page = 1, role = '', track = '', q = '') {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        await this.renderTracksPage(domainId, { page, role, track, q });
    }

    @param('uid', Types.PositiveInt)
    @param('tracks', Types.String, true)
    async postSetOne(domainId: string, uid: number, tracks = '') {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const saved = await setUserSubjectTracks(domainId, this.user, uid, tracks);
        if (saved.length) {
            await markUserPendingApplicationsApproved(domainId, [uid], this.user._id, saved);
        }
        await OplogModel.log(this, 'dtoj.domain.setUserTracks', { domainId, uid, tracks: saved });
        this.response.type = 'application/json';
        this.response.body = { ok: true, tracks: saved };
    }

    @param('uids', Types.Any, true)
    async postBatch(domainId: string, rawUids?: unknown) {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const body = (this.request.body || {}) as Record<string, any>;
        const uids = parseLooseNumericUids(rawUids);
        const rawMode = String(body.mode || 'replace');
        const mode: 'replace' | 'add' | 'remove' = rawMode === 'add' || rawMode === 'remove' ? rawMode : 'replace';
        const tracks = normalizeSubjectTracks(body.tracks);
        const batchDone = await batchSetUserSubjectTracks(domainId, this.user, uids, tracks, mode);
        if (mode !== 'remove' && tracks.length && uids.length) {
            await markUserPendingApplicationsApproved(domainId, uids, this.user._id, tracks);
        }
        await OplogModel.log(this, 'dtoj.domain.batchUserTracks', {
            domainId, uids, mode, tracks, updated: batchDone,
        });
        await this.renderTracksPage(domainId, {
            page: Number(body.page) || 1,
            role: String(body.role || ''),
            track: String(body.track || ''),
            q: String(body.q || ''),
            batchDone,
        });
    }

    @param('appId', Types.ObjectId)
    async postApproveApplication(domainId: string, appId: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const body = (this.request.body || {}) as Record<string, any>;
        const tracks = normalizeSubjectTracks(body.tracks);
        if (!tracks.length) {
            await this.renderTracksPage(domainId, { appFlash: '请至少勾选一个学科再同意开通。' });
            return;
        }
        const app = await resolveTrackApplication(domainId, appId, 'approved', this.user._id, tracks);
        if (!app) {
            await this.renderTracksPage(domainId, { appFlash: '该申请记录不存在或已处理。' });
            return;
        }
        const saved = await setUserSubjectTracks(domainId, this.user, app.uid, tracks);
        await OplogModel.log(this, 'dtoj.domain.approveTrackApplication', {
            domainId, appId: String(appId), uid: app.uid, tracks: saved,
        });
        await this.renderTracksPage(domainId, {
            appFlash: `已为 ${app.uname}（UID ${app.uid}）开通学科：${saved.map((t) => SUBJECT_TRACK_LABELS[t]).join('、')}`,
        });
    }

    @param('appId', Types.ObjectId)
    @param('reviewNote', Types.String, true)
    async postRejectApplication(domainId: string, appId: ObjectId, reviewNote = '') {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const app = await resolveTrackApplication(domainId, appId, 'rejected', this.user._id, undefined, reviewNote);
        if (!app) {
            await this.renderTracksPage(domainId, { appFlash: '该申请记录不存在或已处理。' });
            return;
        }
        await OplogModel.log(this, 'dtoj.domain.rejectTrackApplication', {
            domainId, appId: String(appId), uid: app.uid,
        });
        await this.renderTracksPage(domainId, {
            appFlash: `已暂缓 ${app.uname}（UID ${app.uid}）的学科开通申请。`,
        });
    }

    private async renderTracksPage(domainId: string, opts: {
        page?: number,
        role?: string,
        track?: string,
        q?: string,
        batchDone?: number,
        appFlash?: string,
    }) {
        const [domain, dudocs, pendingApplicationsRaw] = await Promise.all([
            DomainModel.get(domainId),
            DomainModel.getMultiUserInDomain(domainId, { join: true }).toArray(),
            listPendingTrackApplications(domainId),
        ]);
        const uids = dudocs.map((d) => d.uid).filter((uid) => !HIDDEN_DOMAIN_USER_IDS.has(uid));
        const udict = await UserModel.getList(domainId, uids);
        const roleSet = new Set<string>();
        const allRows = dudocs
            .filter((d) => !HIDDEN_DOMAIN_USER_IDS.has(d.uid))
            .map((d) => {
                const udoc = udict[d.uid];
                if (!udoc || !udoc.hasPriv(PRIV.PRIV_USER_PROFILE)) return null;
                const role = String(d.role || 'default');
                roleSet.add(role);
                const isAdmin = isSubjectTrackAdmin(udoc);
                const tracks = isAdmin ? [...SUBJECT_TRACKS] : normalizeSubjectTracks((d as any).tracks);
                return {
                    uid: d.uid,
                    uname: udoc.uname,
                    name: udoc.displayName || udoc.uname,
                    role,
                    isAdmin,
                    tracks,
                };
            })
            .filter((r): r is NonNullable<typeof r> => Boolean(r));

        const roleFilter = String(opts.role || '').trim();
        const trackFilter = String(opts.track || '').trim();
        const needle = String(opts.q || '').trim().toLowerCase();

        let filtered = allRows;
        if (roleFilter) filtered = filtered.filter((r) => r.role === roleFilter);
        if (trackFilter === 'none') filtered = filtered.filter((r) => !r.isAdmin && !r.tracks.length);
        else if (normalizeSubjectTrack(trackFilter)) {
            const want = normalizeSubjectTrack(trackFilter)!;
            filtered = filtered.filter((r) => r.tracks.includes(want));
        }
        if (needle) {
            filtered = filtered.filter((r) =>
                r.uname.toLowerCase().includes(needle)
                || r.name.toLowerCase().includes(needle)
                || String(r.uid).includes(needle));
        }
        const sRole = studentRoleName();
        filtered.sort((a, b) => {
            const rankA = a.isAdmin ? 2 : (a.role === sRole ? 1 : 0);
            const rankB = b.isAdmin ? 2 : (b.role === sRole ? 1 : 0);
            if (rankA !== rankB) return rankA - rankB;
            return a.name.localeCompare(b.name, 'zh-Hans-CN');
        });

        const ucount = filtered.length;
        const upcount = Math.max(1, Math.ceil(ucount / DOMAIN_TRACKS_PAGE_SIZE));
        const page = Math.min(Math.max(1, opts.page || 1), upcount);
        this.view('dtoj_domain_tracks', {
            pageName: 'dtoj_domain_tracks',
            domain,
            rows: filtered.slice((page - 1) * DOMAIN_TRACKS_PAGE_SIZE, page * DOMAIN_TRACKS_PAGE_SIZE),
            roleOptions: [...roleSet].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
            roleFilter,
            trackFilter,
            q: opts.q || '',
            page,
            upcount,
            ucount,
            batchDone: opts.batchDone,
            appFlash: opts.appFlash || '',
            pendingApplications: pendingApplicationsRaw.map((app) => ({
                id: String(app._id),
                uid: app.uid,
                uname: app.uname,
                realName: app.realName,
                note: app.note,
                requestedTracks: app.requestedTracks,
                updatedAtText: moment(app.updatedAt).tz(this.user.timeZone || 'Asia/Shanghai').format('MM-DD HH:mm'),
            })),
        });
    }
}

/** 未分配学科的新生引导与在线申请页：开通任意学科后自动跳转到学习中心。 */
class DtojTrackPendingHandler extends DtojPageHandler {
    noCheckPermView = true;

    async get({ domainId }: { domainId: string }) {
        const allowedTracks = await getAllowedSubjectTracks(domainId, this.user);
        if (isSubjectTrackAdmin(this.user) || allowedTracks.length > 0) {
            this.response.redirect = this.url('dtoj_study');
            return;
        }
        await this.renderPending(domainId);
    }

    async post({ domainId }: { domainId: string }) {
        const allowedTracks = await getAllowedSubjectTracks(domainId, this.user);
        if (isSubjectTrackAdmin(this.user) || allowedTracks.length > 0) {
            this.response.redirect = this.url('dtoj_study');
            return;
        }
        const body = (this.request.body || {}) as Record<string, any>;
        const requestedTracks = normalizeSubjectTracks(body.tracks);
        if (!requestedTracks.length) {
            await this.renderPending(domainId, {
                errorMsg: '请至少勾选一个需要开通的学科。',
                formRealName: String(body.realName || '').trim().slice(0, 40),
                formNote: String(body.note || '').trim().slice(0, 200),
                selectedTracks: [],
            });
            return;
        }
        const saved = await submitTrackApplication(domainId, this.user._id, this.user.uname, {
            tracks: requestedTracks,
            realName: body.realName,
            note: body.note,
        });
        const trackNames = saved.requestedTracks.map((t) => SUBJECT_TRACK_LABELS[t]).join('、');
        const extra = [saved.realName && `姓名:${saved.realName}`, saved.note && `备注:${saved.note}`]
            .filter(Boolean)
            .join(' / ');
        try {
            await notifyAdminsNewStudents(domainId, [{ uid: this.user._id, uname: this.user.uname }], {
                source: `申请开通 ${trackNames}${extra ? `（${extra}）` : ''}`,
            });
        } catch {
            // 通知失败不影响申请入库
        }
        this.response.redirect = this.url('dtoj_track_pending');
    }

    private async renderPending(domainId: string, override?: {
        errorMsg?: string;
        formRealName?: string;
        formNote?: string;
        selectedTracks?: SubjectTrack[];
    }) {
        const application = await getLatestTrackApplication(domainId, this.user._id);
        const selectedTracks = override?.selectedTracks
            ?? (application?.requestedTracks?.length ? application.requestedTracks : []);
        this.view('dtoj_track_pending', {
            user: this.user,
            application,
            applicationTrackLabels: (application?.requestedTracks || []).map((t) => SUBJECT_TRACK_LABELS[t]),
            selectedTracks,
            formRealName: override?.formRealName ?? application?.realName ?? '',
            formNote: override?.formNote ?? application?.note ?? '',
            errorMsg: override?.errorMsg || '',
        });
    }
}

/** 老师和域管理员都能维护本域学生备注；权限与目标学生身份在服务端重新核验。 */
class DtojStudentNoteHandler extends DtojDataHandler {
    noCheckPermView = true;

    @param('uid', Types.PositiveInt)
    @param('note', Types.String, true)
    async post(domainId: string, uid: number, note = '') {
        if (!this.user.hasPerm(PERM.PERM_MANAGE_STUDENT, PERM.PERM_EDIT_DOMAIN)) {
            throw new PermissionError(PERM.PERM_MANAGE_STUDENT);
        }
        const saved = await setStudentNote(domainId, uid, note);
        await OplogModel.log(this, 'dtoj.domain.setStudentNote', { domainId, uid });
        this.response.body = { ok: true, note: saved };
    }
}

/**
 * 供课件系统（ppt-system）确认「当前来访者是谁」。
 *
 * ppt-system 与 OJ 同域部署（/ppt/），浏览器会把 OJ 的 sid Cookie 一并带过去，
 * 它拿这个 Cookie 来调本接口，据此在自己那边建会话 —— 这样站内用户不必再登录一次。
 *
 * 只返回调用者自己的身份，不泄露他人信息；未登录一律 401。
 * 课件系统按「能否编辑任意题目」区分教师与访客：这比按角色名判断稳，角色名可被改动，
 * 权限位不会。本站是单域部署，所以取当前（system）域的权限。
 */
class DtojOjSessionHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        // 身份相关的响应绝不能被缓存，否则会把甲的身份回给乙
        this.response.addHeader('Cache-Control', 'no-store');
        this.response.type = 'application/json';

        if (!this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) {
            this.response.status = 401;
            this.response.body = { ok: false };
            return;
        }

        // Hydro 登录票据可能在退域后仍短暂有效；PPT 不应再凭旧 sid 重新激活该账号。
        const isDomainMember = await DomainModel.getMultiUserInDomain(domainId, {
            uid: this.user._id,
            join: true,
        }).limit(1).hasNext();
        if (!isDomainMember) {
            this.response.status = 401;
            this.response.body = { ok: false };
            return;
        }

        // 区分三种身份：
        //   域管理员（域内角色 root，拥有全部域权限，含 PERM_EDIT_DOMAIN）→ ADMIN
        //   教师（域内「教师」角色，含 PERM_EDIT_PROBLEM）→ TEACHER
        //   其他人（学生等）→ USER
        // 课件系统据此决定能否阅览课件，所以这里的判定要稳。
        const isAdmin = this.user.hasPerm(PERM.PERM_EDIT_DOMAIN);
        const isTeacher = this.user.hasPerm(PERM.PERM_EDIT_PROBLEM);
        this.response.body = {
            ok: true,
            uid: this.user._id,
            uname: this.user.uname,
            displayName: this.user.displayName || this.user.uname,
            role: isAdmin ? 'ADMIN' : (isTeacher ? 'TEACHER' : 'USER'),
        };
    }
}

/** Hydro → PPT 的服务端名册接口。只返回当前域正常账号的最小身份字段。 */
class DtojPptUserRosterHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        this.response.addHeader('Cache-Control', 'no-store');
        this.response.type = 'application/json';

        const expected = process.env.PPT_USER_SYNC_TOKEN || '';
        if (!expected) {
            this.response.status = 503;
            this.response.body = { ok: false };
            return;
        }
        // 使用专用头，避免 Authorization: Bearer 被 Hydro 通用中间件当成登录 sid。
        const provided = String(this.request.headers['x-ppt-user-sync-token'] || '');
        const expectedBytes = Buffer.from(expected);
        const providedBytes = Buffer.from(provided);
        if (expectedBytes.length !== providedBytes.length || !timingSafeEqual(expectedBytes, providedBytes)) {
            this.response.status = 401;
            this.response.body = { ok: false };
            return;
        }

        const members = await DomainModel.getMultiUserInDomain(domainId, { join: true })
            .project<{ uid: number }>({ uid: 1 })
            .toArray();
        const users = await UserModel.getList(domainId, members.map((member) => member.uid));
        this.response.body = {
            ok: true,
            users: Object.values(users)
                .filter((user) => user.hasPriv(PRIV.PRIV_USER_PROFILE) && !HIDDEN_DOMAIN_USER_IDS.has(user._id))
                .map((user) => ({
                    uid: user._id,
                    uname: user.uname,
                    displayName: user.displayName || user.uname,
                    role: user.hasPerm(PERM.PERM_EDIT_DOMAIN)
                        ? 'ADMIN'
                        : (user.hasPerm(PERM.PERM_EDIT_PROBLEM) ? 'TEACHER' : 'USER'),
                }))
                .sort((a, b) => a.uid - b.uid),
        };
    }
}

/**
 * 顶栏未读角标的对账接口，给 nav.html 里那段实时脚本用。
 *
 * 角标本身是服务端渲染的，页面里那段脚本订阅 message 频道负责实时加一；但切到后台
 * 期间连接是断的，而且消息可能已经在别的标签页读完了 —— 单靠本地计数会挂着一个假的
 * 未读数，所以切回前台时来这里问一次真数。
 *
 * 只回自己的计数，别人的碰不到；未登录由路由上的 PRIV_USER_PROFILE 挡掉。
 */
class DtojUnreadHandler extends DtojDataHandler {
    async get() {
        this.response.addHeader('Cache-Control', 'no-store');
        this.response.type = 'application/json';
        this.response.body = { n: this.user.unreadMsg || 0 };
    }
}

export function dropEarlierRoutes(ctx: Context, paths: string[]) {
    const stack = (ctx as any).server.router.stack as { path?: string }[];
    const want = new Set(paths);
    const last = new Map<string, number>();
    for (let i = 0; i < stack.length; i++) {
        const path = stack[i].path;
        if (path && want.has(path)) last.set(path, i);
    }
    for (let i = stack.length - 1; i >= 0; i--) {
        const path = stack[i].path;
        if (path && want.has(path) && last.get(path) !== i) stack.splice(i, 1);
    }
}

function requireLessonTeacher(handler: Handler) {
    if (!canManageGroups(handler.user)) throw new PermissionError(PERM.PERM_MANAGE_GROUP);
}

function lessonTimeText(date: Date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const part = (name: string) => parts.find((item) => item.type === name)?.value || '';
    return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}

function lessonTime(value: string, field: string) {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new ValidationError(field);
    const date = new Date(`${value}:00+08:00`);
    if (Number.isNaN(date.getTime()) || lessonTimeText(date) !== value) throw new ValidationError(field);
    return date;
}

const LESSON_WEEKDAY: Record<string, number> = {
    一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
};

/** 小组名里的「周六13:00」：先按星期，再按钟点。没有时间的排在最后。 */
function lessonGroupTimeKey(name: string): [number, number] {
    const match = name.match(/周([一二三四五六日天])?\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (!match) return [8, 24 * 60];
    const hour = Number(match[2]);
    const minute = Number(match[3]);
    if (hour > 23 || minute > 59) return [8, 24 * 60];
    return [match[1] ? LESSON_WEEKDAY[match[1]] : 0, hour * 60 + minute];
}

function lessonDate(value: string) {
    if (!/^\d{4}-\d\d-\d\d$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00+08:00`);
    return Number.isNaN(date.getTime()) || lessonTimeText(date).slice(0, 10) !== value ? null : date;
}

async function lessonGroups(domainId: string, handler: Handler) {
    requireLessonTeacher(handler);
    return manageableGroups(domainId, handler.user);
}

async function lessonTrainingOptions(domainId: string, handler: Handler) {
    if (!handler.user.hasPerm(PERM.PERM_VIEW_TRAINING)) return [];
    const allowedTracks = await getAllowedSubjectTracks(domainId, handler.user);
    if (!allowedTracks.length) return [];
    const courses = await TrainingModel.getMulti(domainId, {}).toArray();
    return courses.flatMap((course) => {
        const language = courseAssignmentLanguage(course);
        if (!canAccessSubjectTrack(allowedTracks, language)) return [];
        return (course.dag || [])
            .filter((node: any) => Number.isSafeInteger(+node._id) && +node._id > 0 && node.pids?.length)
            .map((node: any) => ({
                value: `${course.docId.toHexString()}:${node._id}`,
                title: `${course.title} / ${node.title || `第 ${node._id} 章`}`,
                count: node.pids.length,
                language,
            }));
    }).sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
}

async function lessonProblems(domainId: string, handler: Handler, raw: string, allowEmpty = false) {
    const tokens = raw.split(/[\s,，]+/).filter(Boolean);
    if (!tokens.length) {
        if (allowEmpty) return [];
        throw new ValidationError('pids');
    }
    if (tokens.length > 50) throw new ValidationError('pids');
    const pids: number[] = [];
    for (const token of tokens) {
        // eslint-disable-next-line no-await-in-loop
        const pdoc = await ProblemModel.get(domainId, token);
        if (!pdoc) throw new ValidationError('pids', null, `题库里没有题号 ${token}`);
        if (!pids.includes(pdoc.docId)) pids.push(pdoc.docId);
    }
    await ProblemModel.getList(domainId, pids, handler.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || handler.user._id);
    return pids;
}

async function lessonProblemSource(
    domainId: string, handler: Handler, trainingChapter: string, rawPids: string, allowEmpty = false,
) {
    if (!trainingChapter) {
        return {
            pids: await lessonProblems(domainId, handler, rawPids, allowEmpty),
            trainingId: null,
            trainingNodeId: null,
            language: undefined,
        };
    }
    if (!handler.user.hasPerm(PERM.PERM_VIEW_TRAINING)) throw new PermissionError(PERM.PERM_VIEW_TRAINING);
    const match = trainingChapter.match(/^([a-f\d]{24}):(\d+)$/i);
    if (!match || !ObjectId.isValid(match[1])) throw new ValidationError('trainingChapter');
    const trainingId = new ObjectId(match[1]);
    const trainingNodeId = Number(match[2]);
    if (!Number.isSafeInteger(trainingNodeId) || trainingNodeId < 1) throw new ValidationError('trainingChapter');
    const course = await TrainingModel.get(domainId, trainingId).catch(() => null);
    const chapter = course?.dag?.find((node: any) => +node._id === trainingNodeId);
    if (!course || !chapter?.pids?.length) throw new ValidationError('trainingChapter');
    const courseLang = courseAssignmentLanguage(course);
    await assertSubjectTrackAccess(domainId, handler.user, courseLang);
    const pids = Array.from(new Set<number>(
        (chapter.pids as number[]).map((pid) => Number(pid)).filter((pid) => Number.isSafeInteger(pid) && pid > 0),
    ));
    if (!pids.length) throw new ValidationError('trainingChapter');
    await ProblemModel.getList(
        domainId, pids,
        handler.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || handler.user._id,
    );
    return { pids, trainingId, trainingNodeId, language: courseAssignmentLanguage(course) };
}

async function lessonEditDoc(domainId: string, handler: Handler, id: ObjectId) {
    requireLessonTeacher(handler);
    const doc = await db.collection(LESSON_COLL).findOne({ _id: id, domainId });
    if (!doc || (!managesAllGroups(handler.user) && doc.owner !== handler.user._id)) {
        throw new PermissionError(PERM.PERM_MANAGE_GROUP);
    }
    return doc;
}

class DtojLessonPrepHandler extends DtojDataHandler {
    @query('from', Types.String, true)
    @query('to', Types.String, true)
    @query('teacher', Types.PositiveInt, true)
    async get({ domainId }: { domainId: string }, from = '', to = '', teacherPick?: number) {
        const groups = await lessonGroups(domainId, this);
        const isAdmin = managesAllGroups(this.user);
        const adminUids = isAdmin ? await groupAdminUids(domainId) : new Set<number>();
        let teacherOptions: { uid: number, name: string }[] = [];
        if (isAdmin) {
            const candidates = new Set<number>(adminUids);
            const members = await DomainModel.getMultiUserInDomain(domainId, { join: true })
                .project<{ uid: number }>({ uid: 1 })
                .toArray();
            for (const member of members) candidates.add(member.uid);
            for (const group of groups) {
                if (typeof group.owner === 'number') candidates.add(group.owner);
                for (const uid of group.maintainers || []) candidates.add(uid);
            }
            const users = candidates.size ? await UserModel.getList(domainId, [...candidates]) : {};
            teacherOptions = [...candidates]
                .filter((uid) => !HIDDEN_DOMAIN_USER_IDS.has(uid))
                .filter((uid) => users[uid]?.hasPerm(
                    PERM.PERM_MANAGE_GROUP_ALL, PERM.PERM_MANAGE_GROUP,
                    PERM.PERM_CREATE_HOMEWORK, PERM.PERM_EDIT_PROBLEM,
                ))
                .map((uid) => ({ uid, name: users[uid].displayName || users[uid].uname || `#${uid}` }))
                .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
        }
        const teacher = isAdmin && teacherOptions.some((item) => item.uid === teacherPick) ? teacherPick : null;
        const visibleGroups = teacher
            ? groups.filter((group) => groupOwnerUids(group, adminUids).has(teacher))
            : groups;
        const fromDate = from ? lessonDate(from) : null;
        const toDate = to ? lessonDate(to) : null;
        const invalidRange = (!!from && !fromDate) || (!!to && !toDate)
            || (!!fromDate && !!toDate && fromDate > toDate);
        const filter: Record<string, any> = {
            domainId,
            group: { $in: visibleGroups.map((group) => group.name) },
        };
        if (teacher) filter.owner = teacher;
        else if (!isAdmin) filter.owner = this.user._id;
        if (fromDate || toDate) {
            filter.startAt = {};
            if (fromDate) filter.startAt.$gte = fromDate;
            if (toDate) filter.startAt.$lt = new Date(toDate.getTime() + 24 * 60 * 60 * 1000);
        }
        const docs = visibleGroups.length && !invalidRange
            ? await db.collection(LESSON_COLL).find(filter).sort({ startAt: 1 }).limit(200).toArray()
            : [];
        const pids = [...new Set(docs.flatMap((doc) => doc.pids))];
        const hasJoycode = docs.some((doc) => parseJoycodeLevelIds(doc.joycodeLevels).length > 0);
        const [pdict, catalog] = await Promise.all([
            ProblemModel.getList(domainId, pids, this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id, false),
            hasJoycode ? fetchJoycodeCatalog() : Promise.resolve(null),
        ]);
        const lessons = docs.map((doc) => {
            const jcIds = parseJoycodeLevelIds(doc.joycodeLevels);
            const jcLang = normalizeJoycodeLang(doc.joycodeLang);
            const jcResolved = jcIds.length ? resolveJoycodeLevels(jcIds, catalog) : [];
            return {
                id: doc._id.toHexString(), title: doc.title, group: doc.group,
                start: lessonTimeText(doc.startAt).replace('T', ' '),
                end: lessonTimeText(doc.endAt).replace('T', ' '), count: doc.pids.length,
                joycodeCount: jcResolved.length,
                totalCount: doc.pids.length + jcResolved.length,
                joycodeLangLabel: joycodeLangLabel(jcLang),
                preview: doc.pids.slice(0, 3).map((pid) => ({ pid, title: pdict[pid]?.title || `题目 #${pid}` })),
                joycodePreview: jcResolved.slice(0, 3).map((lv) => ({ levelId: lv.levelId, title: lv.title })),
            };
        });
        const groupSections = visibleGroups.map((group) => ({
            name: group.name,
            lessons: lessons.filter((lesson) => lesson.group === group.name),
        })).sort((a, b) => {
            const ka = lessonGroupTimeKey(a.name);
            const kb = lessonGroupTimeKey(b.name);
            return ka[0] - kb[0] || ka[1] - kb[1] || a.name.localeCompare(b.name, 'zh-Hans-CN');
        });
        this.view('dtoj_lesson_prep', {
            groups: groupSections,
            from, to, invalidRange, isAdmin, teacher, teacherOptions, hasGroups: groups.length > 0,
        });
    }
}

class DtojLessonPrepNewHandler extends DtojDataHandler {
    @query('fromHomework', Types.ObjectId, true)
    async get({ domainId }: { domainId: string }, fromHomework?: ObjectId) {
        const [groups, trainingOptions] = await Promise.all([lessonGroups(domainId, this), lessonTrainingOptions(domainId, this)]);
        let prefill = null;
        if (fromHomework) {
            const homework = await ContestModel.get(domainId, fromHomework);
            if (homework.rule !== 'homework' || !canManageHomework(this, homework)) {
                throw new PermissionError(PERM.PERM_EDIT_HOMEWORK);
            }
            const assignments: string[] = Array.isArray(homework.assign) ? homework.assign : [];
            const assignedGroups = assignments
                .filter((name: string) => groups.some((group) => group.name === name));
            prefill = {
                title: String(homework.title || '').slice(0, 100),
                group: assignments.length === 1 && assignedGroups.length === 1 ? assignedGroups[0] : '',
                groupNeedsSelection: assignments.length !== 1 || assignedGroups.length !== 1,
                startAt: lessonTimeText(homework.beginAt),
                endAt: lessonTimeText(homework.endAt),
                pids: (homework.pids || []).join(','),
                tooManyProblems: (homework.pids || []).length > 50,
                joycodeLevels: parseJoycodeLevelIds(homework.joycodeLevels).join(','),
                joycodeLang: normalizeJoycodeLang(homework.joycodeLang),
                assignmentLanguage: await savedAssignmentLanguage(domainId, homework),
            };
        }
        const allowedTracks = await getAllowedSubjectTracks(domainId, this.user);
        this.view('dtoj_lesson_prep_edit', {
            groups: groups.map((group) => ({ name: group.name, label: group.displayName || group.name })),
            trainingOptions,
            lesson: null,
            prefill,
            fromHomework,
            allowedTracks,
            assignmentLanguage: prefill?.assignmentLanguage || assignmentLanguage(queryOf(this, 'assignmentLanguage')),
            joycodeConfigured: joycodeIntegrationConfigured(),
            joycodeCatalogUrl: this.url('dtoj_joycode_catalog'),
        });
    }

    @param('title', Types.String)
    @param('group', Types.String)
    @param('startAt', Types.String)
    @param('endAt', Types.String)
    @param('pids', Types.String, true)
    @param('trainingChapter', Types.String, true)
    @param('joycodeLevels', Types.String, true)
    @param('joycodeLang', Types.String, true)
    @param('assignmentLanguage', Types.String, true)
    @param('fromHomework', Types.ObjectId, true)
    async post(
        domainId: string, title: string, group: string, startAt: string, endAt: string,
        pids = '', trainingChapter = '', joycodeLevels = '', joycodeLang = '', requestedLanguage = '', fromHomework?: ObjectId,
    ) {
        const groups = await lessonGroups(domainId, this);
        const targetGroup = groups.find((item) => item.name === group);
        if (!targetGroup) throw new ValidationError('group');
        const name = title.trim();
        if (!name || name.length > 100) throw new ValidationError('title');
        const start = lessonTime(startAt, 'startAt');
        const end = lessonTime(endAt, 'endAt');
        if (end <= start) throw new ValidationError('endAt');
        const parsedJoycodeLevels = parseJoycodeLevelIds(joycodeLevels);
        const cleanJoycodeLang = normalizeJoycodeLang(joycodeLang);
        const source = await lessonProblemSource(domainId, this, trainingChapter, pids, parsedJoycodeLevels.length > 0);
        const language = source.language || requireAssignmentLanguage(requestedLanguage);
        await assertSubjectTrackAccess(domainId, this.user, language);
        const trainingReturnUrl = fromHomework
            ? this.url(assignmentTrainingRoute(language), { anchor: 'dtoj-classroom-title' })
            : '';
        const problemAssignees: Record<number, number[]> = {};
        if (fromHomework) {
            const homework = await ContestModel.get(domainId, fromHomework);
            if (homework.rule !== 'homework' || !canManageHomework(this, homework)) {
                throw new PermissionError(PERM.PERM_EDIT_HOMEWORK);
            }
            const members = new Set(targetGroup.uids || []);
            for (const pid of source.pids) {
                if (!homework.pids.includes(pid)) continue;
                const selected = homework.problemAssignees?.[pid];
                if (!selected?.length) continue;
                const picked = [...new Set(selected.filter((uid) => members.has(uid)))];
                if (!picked.length) {
                    throw new ValidationError('group', null, '所选小组不包含部分题目的指定学生，请更换小组或移除相应题目。');
                }
                problemAssignees[pid] = picked;
            }
        }
        const now = new Date();
        const mergeFilter: Record<string, any> = {
            domainId, group, startAt: start, endAt: end,
            ...assignmentLanguageFilter(language, [...await assignmentCourseLanguages(domainId)]
                .filter(([, courseLanguage]) => courseLanguage === language).map(([id]) => new ObjectId(id))),
        };
        if (!managesAllGroups(this.user)) mergeFilter.owner = this.user._id;
        const [mergeTarget] = await db.collection(LESSON_COLL).find(mergeFilter)
            .sort({ createdAt: 1, _id: 1 }).limit(1).toArray();
        if (mergeTarget) {
            const mergedPids = [...new Set([...(mergeTarget.pids || []), ...source.pids])];
            if (mergedPids.length > 50) {
                throw new ValidationError('pids', null, '合并后的课堂题单超过 50 道上限，请先整理已有题单。');
            }
            const mergedJcLevels = mergedJoycodeLevels([mergeTarget, { joycodeLevels: parsedJoycodeLevels }]);
            const mergedJcLang = mergedJoycodeLang([mergeTarget, { joycodeLang: cleanJoycodeLang }]);
            const assignmentPatch = fromHomework ? {
                problemAssignees: mergedProblemAssignees([mergeTarget, { pids: source.pids, problemAssignees }]),
            } : {};
            const result = await db.collection(LESSON_COLL).updateOne({
                _id: mergeTarget._id,
                domainId,
                ...(fromHomework ? { pids: mergeTarget.pids, problemAssignees: mergeTarget.problemAssignees ?? null } : {}),
            }, {
                $addToSet: { pids: { $each: source.pids } },
                $set: {
                    updatedAt: now, assignmentLanguage: language, joycodeLevels: mergedJcLevels, joycodeLang: mergedJcLang,
                    ...assignmentPatch,
                },
            });
            if (!result.matchedCount) throw new ValidationError('pids', null, '课堂题单刚刚发生变化，请重新提交。');
            this.response.redirect = trainingReturnUrl || this.url('dtoj_lesson_prep_edit', {
                id: mergeTarget._id, query: { merged: '1' },
            });
            return;
        }
        await db.collection(LESSON_COLL).insertOne({
            _id: new ObjectId(), domainId, owner: this.user._id, title: name, group,
            startAt: start, endAt: end, pids: source.pids,
            joycodeLevels: parsedJoycodeLevels, joycodeLang: cleanJoycodeLang,
            assignmentLanguage: language, trainingId: source.trainingId, trainingNodeId: source.trainingNodeId,
            ...(fromHomework ? { problemAssignees } : {}),
            createdAt: now, updatedAt: now,
        });
        this.response.redirect = trainingReturnUrl || this.url('dtoj_lesson_prep');
    }
}

/** 题目页侧栏：把当前题目追加到老师已备课、尚未结束的一节课堂练习。 */
class DtojProblemAddClassroomHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('lessonId', Types.ObjectId)
    @param('trid', Types.String, true)
    @param('questions', Types.CommaSeperatedArray, true)
    @param('paperMode', Types.String, true)
    async post(domainId: string, pid: string | number, lessonId: ObjectId, trid = '', questions: string[] = [], paperMode = '') {
        requireLessonTeacher(this);
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) throw new ProblemNotFoundError(domainId, pid);
        await ProblemModel.getList(
            domainId, [pdoc.docId], this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id,
        );

        const lesson = await lessonEditDoc(domainId, this, lessonId);
        const groups = await lessonGroups(domainId, this);
        if (!groups.some((group) => group.name === lesson.group)) {
            throw new PermissionError(PERM.PERM_MANAGE_GROUP);
        }
        const now = new Date();
        if (lesson.endAt <= now) {
            throw new ValidationError('lessonId', null, '这节课堂练习已结束，不能再添加题目。');
        }
        const createdQuestionDocIds: number[] = [];
        try {
            const pids = paperMode === 'whole'
                ? [pdoc.docId]
                : await selectedObjectiveProblemIds(domainId, pdoc, questions, this.user._id, createdQuestionDocIds);
            const result = await db.collection(LESSON_COLL).updateOne({
                _id: lessonId,
                domainId,
                endAt: { $gt: new Date() },
                $expr: { $lte: [{ $size: { $setUnion: [{ $ifNull: ['$pids', []] }, pids] } }, 50] },
            }, {
                $addToSet: { pids: { $each: pids } },
                $set: { updatedAt: new Date() },
            });
            if (!result.matchedCount) {
                const latest = await db.collection(LESSON_COLL).findOne({ _id: lessonId, domainId });
                if (!latest) throw new NotFoundError('classroom practice');
                if (latest.endAt <= new Date()) {
                    throw new ValidationError('lessonId', null, '这节课堂练习已结束，不能再添加题目。');
                }
                throw new ValidationError('questions', null, '添加后会超过课时 50 道题上限，请减少选题数量。');
            }
        } catch (error) {
            await Promise.allSettled(createdQuestionDocIds.map((docId) => ProblemModel.del(domainId, docId)));
            throw error;
        }

        const query = /^[a-f\d]{24}$/i.test(trid) ? { trid } : {};
        this.response.redirect = this.url('problem_detail', { pid: pdoc.pid || pdoc.docId, query });
    }
}

function classroomEditReturnUrl(handler: Handler, id: ObjectId, source: string) {
    const fromTraining = assignmentLanguage(source);
    if (!fromTraining && source !== 'classroom') return '';
    return handler.url('dtoj_classroom_lesson', { id, query: fromTraining ? { fromTraining } : {} });
}

class DtojLessonPrepEditHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    @query('merged', Types.String, true)
    @query('classroomSource', Types.String, true)
    async get(domainId: string, id: ObjectId, merged = '', classroomSource = '') {
        const [doc, groups, trainingOptions, allowedTracks] = await Promise.all([
            lessonEditDoc(domainId, this, id),
            lessonGroups(domainId, this),
            lessonTrainingOptions(domainId, this),
            getAllowedSubjectTracks(domainId, this.user),
        ]);
        this.view('dtoj_lesson_prep_edit', {
            groups: groups.map((group) => ({ name: group.name, label: group.displayName || group.name })),
            trainingOptions,
            allowedTracks,
            merged: merged === '1',
            classroomSource,
            classroomReturnUrl: classroomEditReturnUrl(this, id, classroomSource),
            assignmentLanguage: await savedAssignmentLanguage(domainId, doc),
            joycodeConfigured: joycodeIntegrationConfigured(),
            joycodeCatalogUrl: this.url('dtoj_joycode_catalog'),
            lesson: {
                id: doc._id.toHexString(), title: doc.title, group: doc.group,
                startAt: lessonTimeText(doc.startAt), endAt: lessonTimeText(doc.endAt), pids: doc.pids.join(','),
                joycodeLevels: parseJoycodeLevelIds(doc.joycodeLevels).join(','),
                joycodeLang: normalizeJoycodeLang(doc.joycodeLang),
                trainingChapter: doc.trainingId && doc.trainingNodeId ? `${doc.trainingId.toHexString()}:${doc.trainingNodeId}` : '',
            },
        });
    }

    @param('id', Types.ObjectId)
    @param('title', Types.String)
    @param('group', Types.String)
    @param('startAt', Types.String)
    @param('endAt', Types.String)
    @param('pids', Types.String, true)
    @param('trainingChapter', Types.String, true)
    @param('joycodeLevels', Types.String, true)
    @param('joycodeLang', Types.String, true)
    @param('assignmentLanguage', Types.String, true)
    @param('classroomSource', Types.String, true)
    async post(
        domainId: string, id: ObjectId, title: string, group: string, startAt: string, endAt: string,
        pids = '', trainingChapter = '', joycodeLevels = '', joycodeLang = '', requestedLanguage = '', classroomSource = '',
    ) {
        const lesson = await lessonEditDoc(domainId, this, id);
        const groups = await lessonGroups(domainId, this);
        if (!groups.some((item) => item.name === group)) throw new ValidationError('group');
        const name = title.trim();
        if (!name || name.length > 100) throw new ValidationError('title');
        const start = lessonTime(startAt, 'startAt');
        const end = lessonTime(endAt, 'endAt');
        if (end <= start) throw new ValidationError('endAt');
        const parsedJoycodeLevels = parseJoycodeLevelIds(joycodeLevels);
        const cleanJoycodeLang = normalizeJoycodeLang(joycodeLang);
        const source = await lessonProblemSource(domainId, this, trainingChapter, pids, parsedJoycodeLevels.length > 0);
        const language = source.language || requireAssignmentLanguage(requestedLanguage);
        await assertSubjectTrackAccess(domainId, this.user, language);
        const problemAssignees = group === lesson.group
            ? Object.fromEntries(Object.entries(lesson.problemAssignees || {}).filter(([pid]) => source.pids.includes(Number(pid))))
            : {};
        const result = await db.collection(LESSON_COLL).updateOne({
            _id: id, domainId, updatedAt: lesson.updatedAt ?? { $exists: false },
        }, {
            $set: {
                title: name, group, startAt: start, endAt: end, pids: source.pids, problemAssignees,
                joycodeLevels: parsedJoycodeLevels, joycodeLang: cleanJoycodeLang,
                assignmentLanguage: language, trainingId: source.trainingId, trainingNodeId: source.trainingNodeId, updatedAt: new Date(),
            },
        });
        if (!result.matchedCount) throw new ValidationError('pids', null, '课堂练习刚刚发生变化，请刷新后重试。');
        this.response.redirect = classroomEditReturnUrl(this, id, classroomSource) || this.url('dtoj_lesson_prep');
    }
}

class DtojLessonPrepDeleteHandler extends DtojDataHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        await lessonEditDoc(domainId, this, id);
        await db.collection(LESSON_COLL).deleteOne({ _id: id, domainId });
        this.response.redirect = this.url('dtoj_lesson_prep');
    }
}

/**
 * 题目多维评分：思维难度 / 代码难度 / 题目质量，各 1~5 星。
 * 权重规则见 problemRating.ts（通过题数分档 + 出题人 / 教师下限），一人一题只保留一条，可改分。
 */
class DtojProblemRatingHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('thinking', Types.Range([1, 2, 3, 4, 5]))
    @param('coding', Types.Range([1, 2, 3, 4, 5]))
    @param('quality', Types.Range([1, 2, 3, 4, 5]))
    async post(domainId: string, pid: string | number, thinking: number, coding: number, quality: number) {
        if (!this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) throw new PermissionError(PRIV.PRIV_USER_PROFILE);
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) throw new ProblemNotFoundError(domainId, pid);
        // 和 core 的题目可见性一致：隐藏题没权限的人不能评分
        await ProblemModel.getList(
            domainId, [pdoc.docId], this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id,
        );
        const role = ratingRole(pdoc, this.user);
        const solved = await countSolved(domainId, this.user._id);
        // 上限只约束计入聚合的部分，评分者可以打出更高的真实星级
        const ceiling = ratingCeiling(pdoc.difficulty, problemPassRate(pdoc));
        const values = { thinking: +thinking, coding: +coding, quality: +quality };
        const saved = await saveProblemRating({
            domainId,
            pid: pdoc.docId,
            uid: this.user._id,
            ...values,
            solved,
            role,
            ceiling,
        });
        ensureAiBaseline(pdoc);
        const summary = await getProblemRatingSummary(domainId, pdoc.docId);
        this.response.body = {
            ok: true,
            rating: buildRatingView(summary, ceiling, pdoc.difficulty),
            // AI 基准是后台生成的，刚触发时还没结果，前端据此提示“生成中”
            aiPending: !summary.ai,
            mine: {
                ...values,
                solved,
                ...saved,
            },
        };
    }
}

const nav: [string, string, string][] = [
    ['homepage', 'dtoj_home', '首页'],
    ['dtoj_study', 'dtoj_study', '学习中心'],
    ['dtoj_problems', 'dtoj_problems', '题库'],
    ['training_main', 'dtoj_training', '训练'],
    ['homework_main', 'homework', '作业'],
    ['contest_main', 'dtoj_contest', '比赛'],
    ['record_main', 'dtoj_record', '评测记录'],
    ['home_messages', 'home_messages', '站内消息'],
    ['dtoj_rank', 'dtoj_rank', '实力榜'],
    ['discussion_main', 'dtoj_discuss', '讨论'],
    ['dtoj_shop', 'dtoj_shop', '神秘商店'],
];

export async function apply(ctx: Context) {
    ctx.addScript(
        'backfillHomeworkLanguages', 'Fill missing homework training languages',
        Schema.object({ domainId: Schema.string().required(), dryRun: Schema.boolean().default(true) }),
        backfillHomeworkLanguages,
    );
    // 隐藏题只对已开课、且明确列入学生所属小组题单的学生开放。
    ctx.on('problem/classroom-source', async (pdoc, handler, id, access) => {
        if (!handler.user.hasPriv(PRIV.PRIV_USER_PROFILE)) return;
        const lesson = await db.collection(LESSON_COLL).findOne({
            _id: id, domainId: handler.args.domainId, pids: pdoc.docId, startAt: { $lte: new Date() },
        });
        if (!lesson) return;
        const groups = await myHomeworkGroups(handler.args.domainId, handler.user._id);
        access.allowed = (groups.includes(lesson.group) && classroomRequiresProblem(lesson, pdoc.docId, handler.user._id))
            || (await manageableGroups(handler.args.domainId, handler.user)).some((group) => group.name === lesson.group);
    });
    ctx.on('problem/hidden-access', async (pdoc, handler, access) => {
        const uid = handler.user?._id;
        if (typeof uid !== 'number' || !Number.isSafeInteger(uid) || uid <= 0) return;
        if (!handler.user.hasPriv(PRIV.PRIV_USER_PROFILE)) return;
        const groups = await myHomeworkGroups(pdoc.domainId, uid);
        if (!groups.length) return;
        const lesson = await db.collection(LESSON_COLL).findOne({
            domainId: pdoc.domainId,
            group: { $in: groups },
            pids: pdoc.docId,
            startAt: { $lte: new Date() },
        }, { projection: { _id: 1 } });
        if (lesson) access.allowed = true;
    });

    ctx.on('handler/after/DomainUser#get', async (that) => {
        const rudocs = that.response.body?.rudocs as Record<string, { _id: number }[]> | undefined;
        if (rudocs) filterDomainUserRudocs(rudocs);
    });

    ctx.on('handler/after/UserDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (!body?.isSelfProfile) return;
        // 只给本人看：别人的主页上没有加入分组这个入口
        const groups = await joinableGroups(that.args.domainId);
        body.joinableGroups = groups;
        // 弹层顶部按创建者筛选用的选项，去重后排序。只有一种创建者时模板不渲染它。
        // 与教师的小组管理页同一套算法（见 DtojGroupHandler），两边改动要一起看。
        body.groupCreatorOptions = [...new Set(groups.map((g) => g.creator))]
            .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
        body.myGroups = await myGroupNames(that.args.domainId, that.user._id);
    });

    ctx.on('handler/after/SystemSetting#get', async (that) => {
        const settings = that.response.body?.settings as { key?: string, type?: string, range?: Record<string, string> }[] | undefined;
        if (!settings?.length) return;
        const range = await domainRoleSelectRange(that.args.domainId || 'system');
        if (!Object.keys(range).length) return;
        for (const item of settings) {
            if (item.key && DOMAIN_ROLE_SETTING_KEYS.has(item.key)) {
                item.type = 'select';
                item.range = range;
            }
        }
    });

    // 顶栏「站内消息」的未读红点（见 nav.html）读的是本请求的 UserContext，
    // 而 HomeMessages 在方法里才把 unreadMsg 清零，这里补一刀，免得停在消息页还亮着。
    ctx.on('handler/after/HomeMessages#get', (that) => {
        that.user.unreadMsg = 0;
    });

    // 新生自助注册后不默认分配学科权限，并给域管理员发送站内信提醒分班/开通学科。
    const notifyOnRegister = async (that: any) => {
        try {
            const uname = String(that.request?.body?.uname || that.args?.uname || '').trim();
            const uid = Number(that.session?.uid || that.user?._id || 0);
            let target: { uid: number; uname: string } | null = null;
            if (uid > 2) {
                const udoc = await UserModel.getById('system', uid);
                if (udoc?._id) target = { uid: udoc._id, uname: udoc.uname };
            } else if (uname) {
                const udoc = await UserModel.getByUname('system', uname);
                if (udoc?._id) target = { uid: udoc._id, uname: udoc.uname };
            }
            if (!target) return;
            const domainId = String(that.args?.domainId || that.domain?._id || 'system');
            await notifyAdminsNewStudents(domainId, [target], { source: '自助注册' });
        } catch {
            // 通知失败不影响注册流程
        }
    };
    ctx.on('handler/after/UserRegister#post', notifyOnRegister);
    ctx.on('handler/after/UserRegisterWithCode#post', notifyOnRegister);

    // 通知类消息的正文要在后端出口翻好，见 inboxNotices.ts
    applyInboxNotices(ctx);
    applyLiveTicker(ctx);

    ctx.on('handler/create/http', async (h) => {
        if (!h.user.hasPriv(PRIV.PRIV_USER_PROFILE) && isGuestLoginRequiredPath(h.request.path)) {
            const err = new PrivilegeError(PRIV.PRIV_USER_PROFILE);
            (err as any).nolog = true;
            throw err;
        }
    });

    // 已登录但尚未分配任何学科的普通学员，访问学习/题库/课程等页面时统一引导到「等待开通学科」页。
    (ctx as any).server.addHandlerLayer('dtoj-zero-track-guard', async (c: any, next: () => Promise<void>) => {
        const h = c.handler;
        const user = h?.user;
        if (
            user
            && user.hasPriv(PRIV.PRIV_USER_PROFILE)
            && !isSubjectTrackAdmin(user)
            && isTrackRequiredPath(c.request.path)
        ) {
            const domainId = String(h.args?.domainId || h.domain?._id || 'system');
            const allowedTracks = await getAllowedSubjectTracks(domainId, user);
            if (!allowedTracks.length) {
                const target = h.url('dtoj_track_pending');
                const accept = String(c.request.headers?.accept || '');
                if (c.request.method !== 'GET' || (accept.includes('application/json') && !accept.includes('text/html'))) {
                    c.status = 403;
                    c.body = {
                        error: 'NO_SUBJECT_TRACK',
                        message: '当前账号尚未开通任何学科权限，请先提交申请或联系老师开通。',
                        redirect: target,
                    };
                    return;
                }
                c.redirect(target);
                return;
            }
        }
        await next();
    });

    const items = global.Hydro.ui.nodes.Nav as unknown[];
    items.splice(0, items.length);
    for (const [name, prefix, displayName] of nav) {
        if (name === 'record_main') {
            global.Hydro.ui.inject('Nav', name, {
                prefix,
                displayName,
                query: (handler: Handler) => (
                    handler.user.hasPriv(PRIV.PRIV_USER_PROFILE)
                    && !canViewAllDomainRecords(handler.user)
                        ? { uidOrName: handler.user._id }
                        : {}
                ),
            }, (handler: Handler) => (
                handler.user.hasPriv(PRIV.PRIV_USER_PROFILE)
                || canViewAllDomainRecords(handler.user)
            ));
            continue;
        }
        if (name === 'homepage') {
            // 已登录用户以「学习中心」作为首页，顶栏不再重复显示「首页」；未登录访客保留原首页入口。
            global.Hydro.ui.inject('Nav', name, { prefix, displayName }, (handler: Handler) => (
                !handler.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            ));
            continue;
        }
        if (name === 'dtoj_problems') {
            // 顶栏「题库」菜单仅对教师与管理员显示，学生端和访客隐藏（不影响通过课程/作业/错题本进入具体题目）。
            global.Hydro.ui.inject('Nav', name, { prefix, displayName }, (handler: Handler) => (
                handler.user.hasPriv(PRIV.PRIV_USER_PROFILE)
                && handler.user.hasPerm(
                    PERM.PERM_EDIT_DOMAIN,
                    PERM.PERM_EDIT_PROBLEM,
                    PERM.PERM_MANAGE_GROUP,
                    PERM.PERM_MANAGE_GROUP_ALL,
                    PERM.PERM_MANAGE_STUDENT,
                )
            ));
            continue;
        }
        if (name === 'home_messages' || isGuestHiddenNav(name)) {
            // 站内消息、课程与作业只给已登录用户显示。
            global.Hydro.ui.inject('Nav', name, { prefix, displayName }, PRIV.PRIV_USER_PROFILE);
            continue;
        }
        global.Hydro.ui.inject('Nav', name, { prefix, displayName });
    }
    // 课件系统入口。站点挂在 OJ 同域子路径 /ppt/（由 ppt-system 的 basePath 决定），
    // 因此在 OJ 侧不存在对应的 Hydro 路由，这里用显式 href 而不是路由名 ——
    // url() 只解析已注册的路由，找不到会退化成 '#'。
    // 登录即可见：课件对教师和学生都开放，能看哪些标签由 ppt-system 的授权决定，
    // 未登录访客不给入口（进去了也只会被弹去登录页）。
    global.Hydro.ui.inject('Nav', 'dtoj_courseware', {
        href: '/ppt/',
        displayName: '课件',
        // 排在「评测记录」之后、「站内消息」之前（作业原先待的位置），与作业对调。
        before: 'home_messages',
    }, (handler: Handler) => handler.user.hasPriv(PRIV.PRIV_USER_PROFILE));
    global.Hydro.ui.inject('Nav', 'domain_dashboard', { prefix: 'domain', displayName: '管理域' }, PERM.PERM_EDIT_DOMAIN);

    // 教师的「管理域」。教师没有 PERM_EDIT_DOMAIN，进不了 core 的 /domain/dashboard，
    // 所以另开一项指向插件自己的页面；顶栏的「小组」入口已经撤掉，都从这里进。
    // 与之配套的是下面两个 DomainManage 侧栏项（管理小组 / 管理用户）。
    global.Hydro.ui.inject('Nav', 'dtoj_domain', {
        href: '/group',
        // 侧栏两项的 page_name 都是 dtoj_domain_*，前缀取 dtoj_domain 就能在两者上都点亮
        prefix: 'dtoj_domain',
        displayName: '管理域',
        after: 'domain_dashboard',
    }, (handler: Handler) => !handler.user.hasPerm(PERM.PERM_EDIT_DOMAIN)
        && handler.user.hasPerm(PERM.PERM_MANAGE_GROUP, PERM.PERM_MANAGE_GROUP_ALL, PERM.PERM_MANAGE_STUDENT));

    // 域管理侧栏给教师的两项。core 的 7 个 DomainManage 项都要求 PERM_EDIT_DOMAIN
    // （见 hydrooj/src/lib/ui.ts），教师一个都看不到，这里补上教师该有的两个。
    // 侧栏文案取自 item name 的 i18n（见 domain_base.html 的 _() 调用）。
    //
    // 得排除掉有 PERM_EDIT_DOMAIN 的人：core 的 domain_group / domain_user 文案就是
    // 「管理小组」「管理用户」，不判断的话管理员侧栏会出现两遍同名项。
    const teacherOnly = (handler: Handler) => !handler.user.hasPerm(PERM.PERM_EDIT_DOMAIN);
    const domainManageNodes = global.Hydro.ui.nodes.DomainManage as Array<{ name?: string }> | undefined;
    if (Array.isArray(domainManageNodes)) {
        const legacyIdx = domainManageNodes.findIndex((n) => n?.name === 'domain_group');
        if (legacyIdx >= 0) domainManageNodes.splice(legacyIdx, 1);
    }
    global.Hydro.ui.inject('DomainManage', 'dtoj_group', { family: 'Access Control', icon: 'user' },
        (handler: Handler) => handler.user.hasPerm(PERM.PERM_EDIT_DOMAIN, PERM.PERM_MANAGE_GROUP, PERM.PERM_MANAGE_GROUP_ALL));
    global.Hydro.ui.inject('DomainManage', 'dtoj_domain_user', { family: 'Access Control', icon: 'user' },
        (handler: Handler) => teacherOnly(handler) && handler.user.hasPerm(PERM.PERM_MANAGE_STUDENT));
    global.Hydro.ui.inject('DomainManage', 'dtoj_domain_tracks', { family: 'Access Control', icon: 'flag' },
        PERM.PERM_EDIT_DOMAIN);

    // Nav 项的文字取自 item.name 的 i18n 目录（见 nav.html 的 _() 调用），
    // 不注册的话顶栏会直接显示 'dtoj_courseware' 这个名字。
    ctx.i18n.load('zh', { dtoj_courseware: '课件', dtoj_study: '学习中心' });
    ctx.i18n.load('zh_TW', { dtoj_courseware: '課件', dtoj_study: '學習中心' });
    ctx.i18n.load('en', { dtoj_courseware: 'Courseware', dtoj_study: 'Study Center' });
    ctx.i18n.load('zh', { dtoj_lesson_prep: '备课' });
    ctx.i18n.load('zh_TW', { dtoj_lesson_prep: '備課' });
    ctx.i18n.load('en', { dtoj_lesson_prep: 'Lesson prep' });
    ctx.i18n.load('zh', { dtoj_classroom_lesson: '课堂练习', homework_grade: '作业批改', dtoj_classroom_grade: '课堂批改' });
    ctx.i18n.load('zh_TW', { dtoj_classroom_lesson: '課堂練習', homework_grade: '作業批改', dtoj_classroom_grade: '課堂批改' });
    ctx.i18n.load('en', { dtoj_classroom_lesson: 'Classroom practice', homework_grade: 'Grade Homework', dtoj_classroom_grade: 'Grade Classroom Practice' });
    ctx.i18n.load('zh', { 'Student note': '学生备注', 'Search UID, username, or note': '搜索 UID、用户名或备注' });
    ctx.i18n.load('zh_TW', { 'Student note': '學生備註', 'Search UID, username, or note': '搜尋 UID、使用者名稱或備註' });
    ctx.i18n.load('en', { 'Student note': 'Student note', 'Search UID, username, or note': 'Search UID, username, or note' });
    ctx.i18n.load('ko', { 'Student note': '학생 메모', 'Search UID, username, or note': 'UID, 사용자 이름 또는 메모 검색' });
    // 教师域管理侧栏的两项（名字与 core 侧栏保持同一套说法）
    ctx.i18n.load('zh', { dtoj_group: '管理小组' });
    ctx.i18n.load('zh_TW', { dtoj_group: '管理小組' });
    ctx.i18n.load('en', { dtoj_group: 'Groups' });
    ctx.i18n.load('zh', { dtoj_domain_user: '管理用户' });
    ctx.i18n.load('zh_TW', { dtoj_domain_user: '管理用戶' });
    ctx.i18n.load('en', { dtoj_domain_user: 'Users' });
    ctx.i18n.load('zh', { dtoj_domain_tracks: '学科权限' });
    ctx.i18n.load('zh_TW', { dtoj_domain_tracks: '學科權限' });
    ctx.i18n.load('en', { dtoj_domain_tracks: 'Subject Tracks' });
    // 顶栏那项也走 i18n：nav.html 取的是 item.name（args 里的 displayName 模板读不到）
    ctx.i18n.load('zh', { dtoj_domain: '管理域' });
    ctx.i18n.load('zh_TW', { dtoj_domain: '管理域' });
    ctx.i18n.load('en', { dtoj_domain: 'Manage' });

    // 导航重建后再注入 Joycode，避免被前面的 Nav 清空逻辑移除。
    applyJoycodeSso(ctx);
    applyJoycodeRp(ctx);
    ctx.Route('dtoj_joycode_catalog', '/dtoj/joycode/catalog', DtojJoycodeCatalogHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_joycode_unlocks', '/joycode-sso/unlocks', DtojJoycodeUnlocksHandler);
    ctx.Route('dtoj_joycode_contest_context', '/joycode-sso/contest-context', DtojJoycodeContestContextHandler);
    ctx.Route('dtoj_joycode_active_contest', '/joycode-sso/active-contest', DtojJoycodeActiveContestHandler);
    ctx.Route('dtoj_joycode_contest_finish', '/joycode-sso/contest-finish', DtojJoycodeContestFinishHandler);

    // 课件系统据此确认来访者身份，见 DtojOjSessionHandler
    ctx.Route('dtoj_oj_session', '/oj-session', DtojOjSessionHandler);
    // PPT 服务端定时拉取本域名册；使用独立共享令牌，不依赖某个用户的 sid。
    ctx.Route('dtoj_ppt_user_roster', '/ppt-user-roster', DtojPptUserRosterHandler);

    // 顶栏未读角标切回前台时的对账接口，见 DtojUnreadHandler
    ctx.Route('dtoj_unread', '/dtoj/unread', DtojUnreadHandler, PRIV.PRIV_USER_PROFILE);

    ctx.Route('dtoj_lesson_prep', '/lesson-prep', DtojLessonPrepHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_lesson_prep_new', '/lesson-prep/new', DtojLessonPrepNewHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_lesson_prep_edit', '/lesson-prep/:id/edit', DtojLessonPrepEditHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_lesson_prep_delete', '/lesson-prep/:id/delete', DtojLessonPrepDeleteHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route(
        'dtoj_problem_add_classroom', '/p/:pid/add-classroom',
        DtojProblemAddClassroomHandler, PRIV.PRIV_USER_PROFILE,
    );
    // 题目多维评分，见 DtojProblemRatingHandler
    ctx.Route('dtoj_problem_rating', '/p/:pid/rating', DtojProblemRatingHandler, PRIV.PRIV_USER_PROFILE);

    // 作业列表按「只看自己的作业」重写过滤条件，见 DtojHomeworkMainHandler
    ctx.Route('homework_main', '/homework', DtojHomeworkMainHandler, PERM.PERM_VIEW_HOMEWORK);
    dropEarlierRoutes(ctx, ['/homework']);
    ctx.Route('dtoj_classroom_problem_order', '/homework/classroom/:id/problem-order',
        DtojClassroomProblemOrderHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_classroom_problem_assignees', '/homework/classroom/:id/problem/:pid/assignees',
        DtojClassroomProblemAssigneesHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_classroom_objective_paper', '/homework/classroom/:id/objective-paper',
        DtojClassroomObjectivePaperHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_classroom_lesson', '/homework/classroom/:id', DtojClassroomLessonHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route(
        'dtoj_classroom_scoreboard', '/homework/classroom/:id/scoreboard',
        DtojClassroomScoreboardHandler, PRIV.PRIV_USER_PROFILE,
    );
    ctx.Route('dtoj_classroom_artwork', '/homework/classroom/:id/artwork', DtojClassroomArtworkHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_classroom_grade', '/homework/classroom/:id/grade', DtojClassroomGradeHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route(
        'dtoj_classroom_grade_save', '/homework/classroom/:id/grade/save',
        DtojClassroomGradeSaveHandler, PRIV.PRIV_USER_PROFILE,
    );
    ctx.Route(
        'dtoj_classroom_grade_ai', '/homework/classroom/:id/grade/ai',
        DtojClassroomGradeAiHandler, PRIV.PRIV_USER_PROFILE,
    );
    ctx.Route(
        'dtoj_classroom_review_attachment',
        '/homework/classroom/:tid/grade/attachment/:uid/:pid/:rid/:aid',
        DtojClassroomReviewAttachmentHandler, PRIV.PRIV_USER_PROFILE,
    );

    // 撤销认领。core 没有这个接口，见 DtojHomeworkUnclaimHandler
    ctx.Route('homework_unclaim', '/homework/:tid/unclaim', DtojHomeworkUnclaimHandler, PERM.PERM_ATTEND_HOMEWORK);
    ctx.Route(
        'dtoj_homework_complete', '/homework/:tid/complete', DtojHomeworkCompleteHandler,
        PERM.PERM_VIEW_HOMEWORK,
    );

    // 把分给同一批人的几份作业并成一份，见 DtojHomeworkMergeHandler。
    // 路径避开 /homework/:tid，免得被作业详情那条动态路由吃掉。
    ctx.Route('dtoj_homework_merge', '/dtoj/homework-merge', DtojHomeworkMergeHandler, PRIV.PRIV_USER_PROFILE);

    // 个人主页自助加入分组，见 DtojUserGroupHandler
    ctx.Route('dtoj_user_group', '/user/:uid/group', DtojUserGroupHandler, PRIV.PRIV_USER_PROFILE);

    // 教师的小组管理，见 DtojGroupHandler 上面那段说明。
    // 只挂登录门槛（管组权限是「或」，路由上表达不了），实际判定在方法里。
    ctx.Route('dtoj_group', '/group', DtojGroupHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_group_create', '/group/create', DtojGroupCreateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_group_track', '/group/track', DtojGroupTrackHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_group_members', '/group/members', DtojGroupMembersHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_group_delete', '/group/delete', DtojGroupDeleteHandler, PRIV.PRIV_USER_PROFILE);

    // 教师的「管理用户」，见 DtojDomainUserHandler。挂 PERM_MANAGE_STUDENT：
    // 这个权限位只够看学生、建学生、重置学生密码，拿不到改角色和域设置。
    ctx.Route('dtoj_domain_user', '/domain/student', DtojDomainUserHandler, PERM.PERM_MANAGE_STUDENT);
    ctx.Route('dtoj_student_tracks', '/dtoj/student-tracks', DtojStudentTracksHandler);
    ctx.Route('dtoj_domain_tracks', '/domain/tracks', DtojDomainTracksHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_track_pending', '/subject-track/pending', DtojTrackPendingHandler, PRIV.PRIV_USER_PROFILE);
    // 备注写入口允许教师或域管理员；Handler 内部仍会核验目标是当前域的学生。
    ctx.Route('dtoj_student_note', '/dtoj/student-note', DtojStudentNoteHandler);

    // 题目页侧栏的「添加作业」，见 DtojProblemAddHomeworkHandler
    ctx.Route(
        'dtoj_problem_add_homework', '/p/:pid/add-homework',
        DtojProblemAddHomeworkHandler, PERM.PERM_CREATE_HOMEWORK,
    );

    // 从课堂练习创建作业：只预填表单，新建作业，不修改原课堂练习；同时下发乐叮岛目录选择器参数。
    ctx.on('handler/after/HomeworkEdit#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (!body || !['homework_create', 'homework_edit'].includes(body.page_name)) return;
        body.allowedTracks = await getAllowedSubjectTracks(that.args.domainId, that.user);
        body.joycodeConfigured = joycodeIntegrationConfigured();
        body.joycodeCatalogUrl = that.url('dtoj_joycode_catalog');
        if (body.tdoc) {
            body.joycodeLevels = parseJoycodeLevelIds(body.tdoc.joycodeLevels).join(',');
            body.joycodeLang = normalizeJoycodeLang(body.tdoc.joycodeLang);
            body.assignmentLanguage = await savedAssignmentLanguage(that.args.domainId, body.tdoc);
        }
        if (body.page_name !== 'homework_create') return;
        body.assignmentLanguage = assignmentLanguage(queryOf(that, 'assignmentLanguage'));
        const rawId = that.request.query.fromLesson;
        const idText = Array.isArray(rawId) ? String(rawId[0] || '') : String(rawId || '');
        if (!idText) return;
        if (!ObjectId.isValid(idText)) throw new ValidationError('fromLesson');
        const lesson = await lessonEditDoc(that.args.domainId, that, new ObjectId(idText));
        body.assignmentLanguage = await savedAssignmentLanguage(that.args.domainId, lesson);
        body.assignmentFromLesson = lesson._id;
        const beginAt = moment(lesson.startAt).tz(that.user.timeZone || 'Asia/Shanghai');
        const endAt = moment(lesson.endAt).tz(that.user.timeZone || 'Asia/Shanghai');
        body.homeworkPrefill = {
            title: String(lesson.title || '').slice(0, 100),
            assign: lesson.group,
            pids: (lesson.pids || []).join(','),
            joycodeLevels: parseJoycodeLevelIds(lesson.joycodeLevels).join(','),
            joycodeLang: normalizeJoycodeLang(lesson.joycodeLang),
            dateBeginText: beginAt.format('YYYY-M-D'),
            timeBeginText: beginAt.format('H:mm'),
            datePenaltyText: endAt.format('YYYY-M-D'),
            timePenaltyText: endAt.format('H:mm'),
            extensionDays: 0,
        };
    });

    // 弹层要的分组与人员清单。只给建得了作业的人算，学生看题目页时这一段直接跳过。
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (!body?.pdoc) return;
        const canCreateHomework = that.user.hasPerm(PERM.PERM_CREATE_HOMEWORK);
        if (!canCreateHomework && !canManageGroups(that.user)) return;
        const beginAt = new Date();
        if (canCreateHomework) {
            body.allowedTracks = await getAllowedSubjectTracks(that.args.domainId, that.user);
            body.hwAdd = {
                ...await homeworkAssignOptions(that.args.domainId),
                assignmentLanguage: await homeworkProblemCourseLanguage(
                    that, that.args.domainId, queryOf(that, 'trid'), body.pdoc.docId,
                ),
                beginText: timeText(beginAt, that.user.timeZone),
                endText: timeText(addOneMonth(beginAt), that.user.timeZone),
            };
        }
        if (body.pdoc.config?.type === 'objective') {
            const picker = { objective: true, questions: [] as { number: number; preview: string }[], questionError: '' };
            body.objectivePicker = picker;
            try {
                const source = await ProblemModel.get(
                    that.args.domainId, body.pdoc.docId, ProblemModel.PROJECTION_PUBLIC, true,
                );
                if (!source || source.html) throw new Error('objective content cannot be split');
                const config = typeof source.config === 'string' ? yaml.load(source.config || '{}') as any : source.config as any;
                picker.questions = splitObjectiveQuestions(source.content, config?.answers || {})
                    .map(({ number, preview }) => ({ number, preview }));
            } catch {
                picker.questionError = '这份客观题的题号、题面或答案配置无法自动拆分，请先检查题目内容和评测设置。';
            }
            if (body.hwAdd) Object.assign(body.hwAdd, picker);
        }
    });

    // 题目页侧栏「添加到课堂练习」：仅列出当前教师可管理、还没结束的备课时间段。
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (!body?.pdoc || !canManageGroups(that.user)) return;
        const groups = await lessonGroups(that.args.domainId, that);
        const now = new Date();
        const filter: Record<string, any> = {
            domainId: that.args.domainId,
            group: { $in: groups.map((group) => group.name) },
            endAt: { $gt: now },
        };
        if (!managesAllGroups(that.user)) filter.owner = that.user._id;
        const docs = await db.collection(LESSON_COLL).find(filter)
            .sort({ startAt: 1 }).limit(200).toArray();
        const ownerIds = [...new Set(docs.map((lesson) => lesson.owner))];
        const owners = ownerIds.length ? await UserModel.getList(that.args.domainId, ownerIds) : {};
        const tz = that.user.timeZone || 'Asia/Shanghai';
        const dateFrom = moment(now).tz(tz).format('YYYY-MM-DD');
        const dateTo = docs.reduce((latest, lesson) => {
            const endDate = moment(lesson.endAt).tz(tz).format('YYYY-MM-DD');
            return endDate > latest ? endDate : latest;
        }, dateFrom);
        body.lessonAdd = {
            isAdmin: managesAllGroups(that.user),
            dateFrom,
            dateTo,
            lessons: docs.map((lesson) => ({
                id: lesson._id.toHexString(),
                title: lesson.title,
                group: lesson.group,
                start: moment(lesson.startAt).tz(tz).format('YYYY-MM-DD HH:mm'),
                end: moment(lesson.endAt).tz(tz).format('YYYY-MM-DD HH:mm'),
                startDate: moment(lesson.startAt).tz(tz).format('YYYY-MM-DD'),
                endDate: moment(lesson.endAt).tz(tz).format('YYYY-MM-DD'),
                teacher: owners[lesson.owner]?.displayName || owners[lesson.owner]?.uname || `#${lesson.owner}`,
                count: (lesson.pids || []).length,
                hasProblem: (lesson.pids || []).includes(body.pdoc.docId),
            })),
        };
    });

    // 题目页侧栏的题目评分（思维难度 / 代码难度 / 题目质量），见 problemRating.ts。
    // 只在正常题目页注入；比赛、作业、提交页不显示，避免提前泄露难度或干扰做题。
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (body?.page_name !== 'problem_detail' || !body.pdoc) return;
        try {
            const canRate = that.user.hasPriv(PRIV.PRIV_USER_PROFILE);
            const [summary, mine] = await Promise.all([
                getProblemRatingSummary(that.args.domainId, body.pdoc.docId),
                canRate ? getMyProblemRating(that.args.domainId, body.pdoc.docId, that.user._id) : null,
            ]);
            const ceiling = ratingCeiling(body.pdoc.difficulty, problemPassRate(body.pdoc));
            body.problemRating = {
                ...buildRatingView(summary, ceiling, body.pdoc.difficulty),
                canRate,
                mine,
                mineText: mine
                    ? `思维 ${mine.thinking} · 代码 ${mine.coding} · 质量 ${mine.quality}`
                    : '还没评过',
                endpoint: that.url('dtoj_problem_rating', { pid: body.pdoc.pid || body.pdoc.docId }),
            };
        } catch {
            // 评分是附加信息，查挂了不能影响题目页本身
        }
    });

    // 题目页侧栏的个性化「预计通过实力 RP」预览（按轨道一实力 RP 规则实时估算）。
    // 覆盖题库/训练/课堂/错题本/作业题目页；未登录访客与普通比赛页不展示，避免泄露难度或增加额外开销。
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        const allowedPage = body?.page_name === 'problem_detail' || body?.page_name === 'homework_detail_problem';
        if (!allowedPage || !body?.pdoc || body.contestProblem) return;
        if (!that.user?.hasPriv(PRIV.PRIV_USER_PROFILE) || !(Number(that.user._id) > 1)) return;
        try {
            const preview = await loadUserProblemRpPreview(that.args.domainId, that.user._id, body.pdoc);
            if (preview) body.problemRpPreview = preview;
        } catch {
            // 预计 RP 是附加信息，查挂了不能影响题目页本身
        }
    });

    // 作业答疑与进度，见 homeworkQA。
    // 不覆盖 core 的作业详情路由，改为往它的响应里补数据，模板那边再渲染。
    ctx.on('handler/after/HomeworkDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        const tdoc = body?.tdoc;
        if (!tdoc || tdoc.rule !== 'homework') return;
        const canManage = canManageHomework(that, tdoc);
        const returnLanguage = assignmentLanguage(that.request.query.fromTraining)
            || await savedAssignmentLanguage(tdoc.domainId, tdoc)
            || 'cpp';
        body.homeworkListUrl = that.url(assignmentTrainingRoute(returnLanguage), { anchor: 'homework-history' });
        body.hwCanCreateClassroomFromHomework = canManage && canManageGroups(that.user);
        body.classroomCreateUrl = that.url('dtoj_lesson_prep_new', {
            query: { fromHomework: tdoc.docId.toHexString() },
        });
        const questions = await listHomeworkQuestions(tdoc.domainId, tdoc, {
            uid: that.user._id, canManage,
        });
        const uids = new Set<number>();
        for (const q of questions) {
            uids.add(q.owner);
            for (const r of q.reply || []) uids.add(r.owner);
        }
        body.hwQuestions = questions;
        body.hwQuestionUsers = await UserModel.getListForRender(
            tdoc.domainId, [...uids], that.user.hasPerm(PERM.PERM_VIEW_USER_PRIVATE_INFO),
        );
        body.hwCanManage = canManage;
        const problemDocs = await ProblemModel.getMulti(
            tdoc.domainId, { docId: { $in: tdoc.pids || [] } }, ['_id', 'docId', 'config', 'pid', 'tag', 'difficulty'] as any,
        ).toArray();
        const hwNowMs = Date.now();
        body.hwProblemBadges = Object.fromEntries(
            problemDocs.map((pdoc: any) => [pdoc.docId, trainingProblemBadges(pdoc, hwNowMs)]),
        );
        const objectivePaperPids = new Set(problemDocs.flatMap((pdoc: any) =>
            (pdoc.tag || []).includes('作业理论试卷') ? [pdoc.docId] : []));
        if (canManage) {
            const objectivePids = [...new Set(problemDocs.flatMap((pdoc: any) =>
                parseObjectiveProblemConfig(pdoc.config) ? [pdoc.docId] : []))];
            const paperPrefix = `hwpaper${tdoc.docId.toHexString()}`;
            const objectiveDocs = problemDocs.filter((pdoc: any) => objectivePids.includes(pdoc.docId));
            const alreadyMerged = objectiveDocs.length > 0 && objectiveDocs.every((pdoc: any) =>
                String(pdoc.pid || '').startsWith(paperPrefix) && (pdoc.tag || []).includes('作业理论试卷'));
            body.hwObjectivePaperCount = objectivePids.length;
            body.hwObjectivePaperAvailable = objectivePids.length >= 2 && !alreadyMerged;
            body.hwObjectivePaperMerged = that.request.query.objectivePaper === 'merged';
            body.hwObjectivePaperVariantCount = Number(that.request.query.paperCount) || 1;
        }
        if (!canManage) {
            const entriesByPid = new Map<number, any[]>();
            for (const entry of body.tsdoc?.journal || []) {
                if (!tdoc.pids.includes(entry.pid) || !(entry.rid instanceof ObjectId)) continue;
                if (!entriesByPid.has(entry.pid)) entriesByPid.set(entry.pid, []);
                entriesByPid.get(entry.pid)!.push(entry);
            }
            for (const entries of entriesByPid.values()) {
                entries.sort((a, b) => a.rid.toHexString().localeCompare(b.rid.toHexString()));
            }
            const ownReviews = await listHomeworkReviews(tdoc.domainId, tdoc.docId, that.user._id);
            const required = new Set(homeworkRequiredPids(tdoc, that.user._id));
            body.hwReviews = {};
            for (const review of ownReviews.sort((left, right) => String(left.rid).localeCompare(String(right.rid)))) {
                if (!required.has(review.pid)) continue;
                const index = entriesByPid.get(review.pid)?.findIndex((entry) => entry.rid.equals(review.rid)) ?? -1;
                body.hwReviews[review.pid] ??= [];
                body.hwReviews[review.pid].push(...homeworkReviewEntries(review).map((item) => ({
                    ...item, rid: review.rid, attemptNumber: index + 1, historical: index < 0,
                })));
            }
        }
        // 「作业概况」里的 已认领 / 未认领，同样按名单算，口径和列表页一致
        const stat = (await homeworkRosterStats(tdoc.domainId, [tdoc])).get(String(tdoc.docId));
        body.hwClaimed = stat?.claimed.size ?? (tdoc.attend || 0);
        body.hwUnclaimed = stat?.roster ? Math.max(0, stat.roster.size - stat.claimed.size) : null;
        if (canManage && stat?.roster?.size) {
            const studentUids = [...stat.roster].filter((uid) => uid > 0);
            const mentionUsers = studentUids.length
                ? await UserModel.getListForRender(tdoc.domainId, studentUids, ['uname', 'displayName'])
                : {};
            const mentionStudents = studentUids.flatMap((uid) => {
                const user = mentionUsers[uid];
                const uname = String(user?.uname || '').trim();
                if (!uname) return [];
                const displayName = String(user?.displayName || '').trim();
                return [{
                    uname,
                    label: displayName && displayName !== uname ? `${displayName}（${uname}）` : uname,
                }];
            });
            if (mentionStudents.length) body.hwMentionStudentsJson = JSON.stringify(mentionStudents).replace(/</g, '\\u003c');
        }
        body.hwProblemAssignees = tdoc.problemAssignees || {};
        const myRequiredPids = canManage ? [...tdoc.pids] : homeworkRequiredPids(tdoc, that.user._id);
        body.hwRequiredPids = myRequiredPids;
        body.hwVisiblePids = canManage ? [...tdoc.pids] : tdoc.pids.filter((pid: number) =>
            !objectivePaperPids.has(pid) || myRequiredPids.includes(pid));
        const inherited = !canManage && body.tsdoc?.attend && body.pdict
            ? (await ContestModel.homeworkHistoricalCredits(tdoc, [that.user._id])).get(that.user._id) : undefined;
        const effectiveJournal = ContestModel.homeworkCreditJournal(body.tsdoc?.journal || [], inherited);
        body.hwHistoricalCredits = {};
        for (const entry of effectiveJournal) {
            if (entry.historicalCredit) body.hwHistoricalCredits[entry.pid] = entry;
        }
        const myArtworkRows = canManage || !body.tsdoc?.attend
            ? [] : await listLatestTurtleArtworks(tdoc.domainId, tdoc.docId, [that.user._id], myRequiredPids);
        const myArtworkByPid = new Map(myArtworkRows.map((artwork) => [artwork.pid, artwork]));
        body.hwArtwork = Object.fromEntries(myArtworkRows.map((artwork) => [artwork.pid, artwork]));
        const jcLevelIds = parseJoycodeLevelIds(tdoc.joycodeLevels);
        const jcLang = normalizeJoycodeLang(tdoc.joycodeLang);
        const canViewScoreboard = that.user.hasPerm(PERM.PERM_VIEW_HOMEWORK_HIDDEN_SCOREBOARD);
        const canViewTasks = canManage || canViewScoreboard
            || (!ContestModel.isNotStarted(tdoc) && (!!body.tsdoc?.attend || ContestModel.isDone(tdoc)));
        const fetchOwnJc = jcLevelIds.length > 0 && !canManage && that.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            && !ContestModel.isNotStarted(tdoc);
        const [jcCatalog, ownJcProgress] = await Promise.all([
            jcLevelIds.length && canViewTasks ? fetchJoycodeCatalog() : Promise.resolve(null),
            fetchOwnJc ? fetchJoycodeProgress([that.user._id], jcLevelIds) : Promise.resolve(null),
        ]);
        const ownJcStudent = ownJcProgress?.students?.[String(that.user._id)];
        const hwJoycodeLevels = jcLevelIds.length && canViewTasks
            ? resolveJoycodeLevels(jcLevelIds, jcCatalog).map((lv) => {
                const ev = evaluateJoycodeLevel(
                    ownJcStudent, lv.levelId, jcLang,
                    ownJcProgress?.thresholds?.[lv.levelId] ?? lv.minStarsToPass,
                );
                return {
                    ...lv,
                    url: joycodeLevelLaunchUrl(lv.levelId, jcLang),
                    requiredLang: jcLang,
                    langLabel: joycodeLangLabel(jcLang),
                    stars: ev.stars,
                    passed: ev.passed,
                    attempted: ev.attempted,
                    linked: ev.linked,
                    lastPlayedAt: ev.lastPlayedAt,
                    clearedLanguages: ev.clearedLanguages,
                    state: !ownJcProgress ? 'unavailable'
                        : ev.passed ? 'accepted'
                            : ev.attempted ? 'attempted' : 'todo',
                    statusText: !ownJcProgress ? '暂时不可用'
                        : ev.passed ? '已通关'
                            : ev.attempted ? '已尝试' : '未开始',
                };
            })
            : [];
        const hwJoycodeDone = jcLevelIds.length && ownJcProgress
            ? jcLevelIds.filter((lid) => evaluateJoycodeLevel(
                ownJcStudent, lid, jcLang, ownJcProgress.thresholds?.[lid] ?? 1,
            ).passed).length
            : 0;
        const hwJoycodeAttempted = jcLevelIds.length && ownJcProgress
            ? jcLevelIds.filter((lid) => evaluateJoycodeLevel(
                ownJcStudent, lid, jcLang, ownJcProgress.thresholds?.[lid] ?? 1,
            ).attempted).length
            : 0;
        body.hwJoycodeLevels = hwJoycodeLevels;
        body.hwJoycodeCount = jcLevelIds.length;
        body.hwJoycodeLang = jcLang;
        body.hwJoycodeLangLabel = joycodeLangLabel(jcLang);
        body.hwJoycodeAvailable = !jcLevelIds.length || (fetchOwnJc ? ownJcProgress !== null : true);
        body.hwJoycodeLinked = !jcLevelIds.length || !ownJcProgress ? true : !!ownJcStudent?.linked;
        body.hwJoycodeDone = hwJoycodeDone;
        body.hwJoycodeAttempted = hwJoycodeAttempted;
        const ojSubmitted = myRequiredPids.filter((pid: number) => (
            body.psdict?.[pid]?.rid || body.hwHistoricalCredits[pid] || myArtworkByPid.has(pid)
        )).length;
        body.hwMySubmitted = ojSubmitted + hwJoycodeAttempted;
        if (canManage) {
            const students = await homeworkAssignOptions(tdoc.domainId);
            const members = students.students.filter((student) => !stat?.roster || stat.roster.has(student.uid));
            const studentNotes = await studentNotesForUsers(tdoc.domainId, members.map((member) => member.uid));
            body.hwProblemMembers = members.map((member) => ({ ...member, note: studentNotes[member.uid] || '' }));
            const roster = stat?.roster || new Set(members.map((member) => member.uid));
            body.hwWholeRosterPids = tdoc.pids.filter((pid: number) => coversAssignmentRoster(tdoc.problemAssignees?.[pid] || [], roster));
        }
        // 自己的完成度：每道题与乐叮岛关卡都通过才算做完。core 的 psdict 按查看者自己算，
        // 所以老师看这页时它永远是空的，不能拿它判断学生做没做完。
        const hasTasks = myRequiredPids.length > 0 || jcLevelIds.length > 0;
        const ojSelfDone = !myRequiredPids.length || (
            !!body.tsdoc?.attend
            && homeworkHasAcceptedPids(
                myRequiredPids,
                effectiveJournal,
                new Map<number, string>(myArtworkRows.map((artwork) => [artwork.pid, artwork.outcome] as const)),
            )
        );
        const jcSelfDone = !jcLevelIds.length || (
            ownJcProgress !== null
            && hasPassedAllJoycodeLevels(ownJcStudent, jcLevelIds, jcLang, ownJcProgress.thresholds)
        );
        body.hwSelfDone = hasTasks && ojSelfDone && jcSelfDone;
        // 老师/管理员还要看得到全班每道题的通过情况，不只是自己的
        if (!canManage && !canViewScoreboard) return;
        const progress = await listHomeworkProgress(tdoc.domainId, tdoc, stat?.roster);
        body.hwJoycodeAvailable = progress.joycodeAvailable;
        const progressUids = progress.rows.map((row) => row.uid);
        const [udict, studentNotes] = await Promise.all([
            UserModel.getListForRender(tdoc.domainId, progressUids, false),
            canManage ? studentNotesForUsers(tdoc.domainId, progressUids) : Promise.resolve({}),
        ]);
        let wechatBound = null;
        if (canManage && progressUids.length) {
            const lookup = { domain: tdoc.domainId, uids: progressUids, bound: null as number[] | null, canIssueQr: false };
            await that.ctx?.parallel?.('wechat/bound-lookup', lookup);
            wechatBound = lookup.bound;
            if (wechatBound && lookup.canIssueQr) {
                body.hwWechatQrStudents = (await homeworkWechatQrStudents(tdoc.domainId, that, stat?.roster))
                    .filter((uid) => !wechatBound?.includes(uid));
                if (body.hwWechatQrStudents.length) {
                    that.session.homeworkWechatQrCsrf ||= randomUUID();
                    body.hwWechatQrCsrf = that.session.homeworkWechatQrCsrf;
                }
            }
        }
        body.hwProgress = {
            ...progress,
            udict,
            studentNotes,
            wechatBound,
        };
        body.hwReviewAvailable = Object.values(progress.byPid).some((problem: any) => problem.submitted > 0);
    });

    ctx.on('homework/scoreboard-config', async (tdoc, config) => {
        const stat = (await homeworkRosterStats(tdoc.domainId, [tdoc])).get(String(tdoc.docId));
        config.homeworkRoster = stat?.roster ?? undefined;
    });

    // 成绩表复用 core 的 ContestScoreboard；给作业成绩表补上老师备注，权限与作业详情保持一致。
    ctx.on('handler/after/ContestScoreboard#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        const tdoc = body?.tdoc;
        if (!body || tdoc?.rule !== 'homework') return;
        body.studentNotes = {};
        if (!canManageHomework(that, tdoc)) return;
        const userUids = Array.from(new Set<number>((body.rows || [])
            .flatMap((row: any[]) => row)
            .filter((cell: any) => cell?.type === 'user' && Number.isSafeInteger(cell.raw) && cell.raw > 0)
            .map((cell: any) => cell.raw)));
        const uids = Array.from(new Set<number>([
            ...userUids,
            ...userUids.flatMap((uid) => body.udict?.[uid]?.teamMembers || []),
        ]));
        body.studentNotes = await studentNotesForUsers(tdoc.domainId, uids);
    });

    ctx.on('handler/before/HomeworkEdit#post', async (that) => {
        if (that.request.body?.operation !== 'update') return;
        const jcLevels = parseJoycodeLevelIds(that.request.body?.joycodeLevels);
        const jcLang = normalizeJoycodeLang(that.request.body?.joycodeLang);
        const tid = that.args?.tid;
        const domainId = that.domain._id;
        const fromLesson = that.request.body?.assignmentFromLesson;
        let sourceLanguage: AssignmentLanguage | undefined;
        let sourceAssignees: Record<number, number[]> | undefined;
        if (!tid && fromLesson) {
            if (typeof fromLesson !== 'string' || !ObjectId.isValid(fromLesson)) throw new ValidationError('fromLesson');
            const lesson = await lessonEditDoc(domainId, that, new ObjectId(fromLesson));
            sourceLanguage = await savedAssignmentLanguage(domainId, lesson);
            sourceAssignees = Object.fromEntries(Object.entries(lesson.problemAssignees || {})
                .filter(([pid, selected]) => (lesson.pids || []).includes(+pid) && selected.length));
        }
        const requested = that.request.body?.assignmentLanguage;
        const language = sourceLanguage || (requested !== undefined || !tid ? requireAssignmentLanguage(requested) : undefined);
        if (language) {
            await assertSubjectTrackAccess(domainId, that.user, language);
        }
        (that as any).homeworkExtraPatch = {
            joycodeLevels: jcLevels,
            joycodeLang: jcLang,
            ...(language ? { assignmentLanguage: language } : {}),
            ...(sourceAssignees ? { problemAssignees: sourceAssignees } : {}),
        };
        if (!tid) return;
        try {
            const tdoc = await ContestModel.get(that.domain._id, tid);
            that.homeworkOldPids = new Set(tdoc?.pids || []);
            (that as any).homeworkOldJoycodeLevels = new Set(parseJoycodeLevelIds(tdoc?.joycodeLevels));
        } catch (err) {
            that.homeworkOldPids = null;
            (that as any).homeworkOldJoycodeLevels = null;
        }
    });

    // 新建作业一定通知。编辑时只有题目或乐叮岛关卡变多才通知，避免改时间或说明也打扰家长。
    ctx.on('handler/after/HomeworkEdit#post', async (that) => {
        if (that.request.body?.operation !== 'update') return;
        const tid = that.response?.body?.tid;
        if (!tid) return;
        try {
            const tdoc = await ContestModel.get(that.domain._id, tid);
            if (tdoc?.rule !== 'homework') return;
            if (!that.args?.tid) {
                scheduleWechatHomeworkAssigned(that, tdoc);
                return;
            }
            const old = that.homeworkOldPids;
            const oldJc = (that as any).homeworkOldJoycodeLevels;
            const addedPids = old instanceof Set
                ? (tdoc.pids || []).filter((pid: number) => !old.has(pid))
                : [];
            const addedJoycode = oldJc instanceof Set
                ? parseJoycodeLevelIds(tdoc.joycodeLevels).filter((lid) => !oldJc.has(lid))
                : [];
            if (addedPids.length || addedJoycode.length) {
                scheduleWechatHomeworkAssigned(that, tdoc, {
                    added: true,
                    pids: addedPids,
                    joycodeAdded: addedJoycode.length > 0,
                });
            }
        } catch (err) {
            // 作业已经保存。通知失败不能影响跳转。
        }
    });

    // 认领后告诉老师。core 用 operation 字段派发 postAttend，钩子只报 #post，所以这里自己判
    ctx.on('handler/after/HomeworkDetail#post', async (that) => {
        if (that.request.body?.operation !== 'attend') return;
        const tdoc = that.tdoc;
        if (!tdoc || tdoc.rule !== 'homework') return;
        await notifyHomeworkAttended(
            tdoc, that.user._id,
            that.url('homework_detail', { tid: tdoc.docId }),
        );
    });

    // 交完所有题后告诉老师。提交时 contest.updateStatus 已写好 journal，这里直接数覆盖了几题
    ctx.on('handler/after/ProblemSubmit#post', async (that) => {
        const tdoc = that.tdoc;
        if (!tdoc || tdoc.rule !== 'homework') return;
        const pid = that.pdoc?.docId;
        const tsdoc = await ContestModel.getStatus(tdoc.domainId, tdoc.docId, that.user._id);
        const required = homeworkRequiredPids(tdoc, that.user._id);
        if (Number.isInteger(pid) && required.includes(pid)) {
            notifyHomeworkTeachersWechat(
                that, tdoc, pid,
                `${that.url('homework_grade', { tid: tdoc.docId })}?uid=${that.user._id}#problem-${pid}`,
            );
        }
        const done = new Set<number>((tsdoc?.journal || [])
            .map((entry: any) => entry.pid)
            .filter((pid: number) => required.includes(pid)));
        if (!required.length || done.size < required.length) return;
        await notifyHomeworkCompleted(
            tdoc.domainId, tdoc, that.user._id,
            that.url('homework_detail', { tid: tdoc.docId }),
            required.length,
        );
    });

    // 老师在站内消息会话里直接回话，也写进他回的那条提问，见 bridgeInboxReply。
    // postSend 与 postDeleteMessage 都报 #post，靠参数区分：删消息那条没有 uid/content
    ctx.on('handler/after/HomeMessages#post', async (that) => {
        const args = that.args as { uid?: number, content?: string, attachments?: any[] };
        if (!args.uid || (!args.content && !args.attachments?.length)) return;
        await bridgeInboxReply(
            that.user._id, +args.uid, String(args.content || ''), that.request.ip, args.attachments || [],
        );
    });

    // 组员动态：小组里的学生交完题，给组的创建者发站内消息。
    // 频次（每位老师每天每位学生一条）与文案见 groupActivity.ts。
    ctx.on('record/judge', async (rdoc, _updated, pdoc, callback: any) => {
        await notifyGroupSubmission(rdoc.domainId, rdoc, pdoc, !!callback?.meta?.rejudge);
    });

    // 作业答疑的两条写入口，见 DtojHomeworkAskHandler / DtojHomeworkReplyHandler
    ctx.Route('homework_ask', '/homework/:tid/ask', DtojHomeworkAskHandler, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route(
        'homework_problem_assignees', '/homework/:tid/problem/:pid/assignees',
        DtojHomeworkProblemAssigneesHandler, PERM.PERM_VIEW_HOMEWORK,
    );
    ctx.Route(
        'homework_objective_paper', '/homework/:tid/objective-paper',
        DtojHomeworkObjectivePaperHandler, PERM.PERM_VIEW_HOMEWORK,
    );
    ctx.Route('homework_ask_reply', '/homework/:tid/ask/:did/reply', DtojHomeworkReplyHandler, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_ask_delete', '/homework/:tid/ask/:did/delete', DtojHomeworkDeleteMessageHandler, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_qa_attachment', '/homework/:tid/ask/:did/attachment/:aid', DtojHomeworkQAImageHandler, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_grade', '/homework/:tid/grade', DtojHomeworkGradeHandler, PRIV.PRIV_USER_PROFILE, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_wechat_qr', '/homework/:tid/wechat-bind/:uid', DtojHomeworkWechatQrHandler,
        PRIV.PRIV_USER_PROFILE, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_problem_order', '/homework/:tid/problem-order',
        DtojHomeworkProblemOrderHandler, PRIV.PRIV_USER_PROFILE, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_grade_save', '/homework/:tid/grade/save', DtojHomeworkGradeSaveHandler, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route(
        'homework_artwork_review', '/homework/:tid/artwork/review',
        DtojHomeworkArtworkReviewHandler, PERM.PERM_VIEW_HOMEWORK,
    );
    ctx.Route(
        'homework_artwork_preview', '/homework/:tid/artwork/:sid/preview',
        DtojHomeworkArtworkPreviewHandler, PERM.PERM_VIEW_HOMEWORK,
    );
    ctx.Route(
        'homework_review_attachment', '/homework/:tid/grade/attachment/:uid/:pid/:rid/:aid',
        DtojHomeworkReviewAttachmentHandler, PERM.PERM_VIEW_HOMEWORK,
    );
    ctx.Route('homework_grade_ai', '/homework/:tid/grade/ai', DtojHomeworkGradeAiHandler, PERM.PERM_VIEW_HOMEWORK);
    ctx.Route('homework_artwork_ai', '/homework/:tid/artwork/:sid/ai', DtojHomeworkArtworkAiHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('turtle_artwork_submit', '/p/:pid/artwork', DtojTurtleArtworkSubmitHandler, PERM.PERM_SUBMIT_PROBLEM);

    // 防 AI 代写原创代码微验证：前置门禁钩子 + 遥测 + 60 秒禁切屏验证页 + 教师核实放行
    ctx.on('problem/pretest-telemetry' as any, async (domainId: string, uid: number, pid: number) => {
        await recordProblemTelemetry(domainId, uid, pid, 'pretest').catch(() => {});
    });
    ctx.on('problem/submit-verify' as any, async (payload: any, gate: any) => {
        await evaluateAndGateSubmission(payload, gate);
    });
    ctx.Route('dtoj_code_verify_telemetry', '/p/:pid/verify-telemetry', DtojCodeVerifyTelemetryHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_code_verify', '/p/:pid/verify/:cid', DtojCodeVerifyPageHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_code_verify_start', '/p/:pid/verify/:cid/start', DtojCodeVerifyStartHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_code_verify_answer', '/p/:pid/verify/:cid/answer', DtojCodeVerifyAnswerHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_code_verify_abort', '/p/:pid/verify/:cid/abort', DtojCodeVerifyAbortHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_code_verify_override', '/code-verify/:cid/override', DtojCodeVerifyTeacherOverrideHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_code_verify_config', '/code-verify/config', DtojCodeVerifyConfigHandler, PRIV.PRIV_USER_PROFILE);
}

class DtojCodeVerifyTelemetryHandler extends DtojDataHandler {
    @param('pid', Types.PositiveInt)
    async post(domainId: string, pid: number) {
        const rawKind = String((this.request.body as any)?.kind || '');
        if (rawKind === 'view' || rawKind === 'sample_copy' || rawKind === 'statement_copy' || rawKind === 'code_paste') {
            await recordProblemTelemetry(domainId, this.user._id, pid, rawKind).catch(() => {});
        }
        this.response.type = 'application/json';
        this.response.body = { ok: true };
    }
}

class DtojCodeVerifyPageHandler extends DtojPageHandler {
    @param('pid', Types.ProblemId)
    @param('cid', Types.ObjectId)
    async get(domainId: string, pid: string | number, cid: ObjectId) {
        const doc = await db.collection(CODE_VERIFY_CHALLENGE_COLL).findOne({ domainId, _id: cid });
        if (!doc) throw new NotFoundError('code verify challenge');
        const isTeacher = isVerifyExemptUser(this.user);
        if (doc.uid !== this.user._id && !isTeacher) throw new ForbiddenError();

        const nowMs = Date.now();
        let remainingSec = 60;
        if (doc.status === 'active' && doc.expiresAt) {
            remainingSec = Math.max(0, Math.ceil((doc.expiresAt.getTime() - nowMs) / 1000));
        }
        const safeQuestion = doc.status === 'active' && doc.question
            ? {
                lineNo: doc.question.lineNo,
                snippet: doc.question.snippet,
                question: doc.question.question,
                options: doc.question.options,
            }
            : null;
        this.view('dtoj_code_verify', {
            title: `原创代码微验证 - ${doc.problemTitle}`,
            challenge: doc,
            remainingSec,
            initialQuestionJson: JSON.stringify(safeQuestion),
            startUrl: this.url('dtoj_code_verify_start', { pid, cid }),
            answerUrl: this.url('dtoj_code_verify_answer', { pid, cid }),
            abortUrl: this.url('dtoj_code_verify_abort', { pid, cid }),
            problemUrl: this.url('problem_detail', { pid: doc.pid }),
            recordUrl: doc.rid ? this.url('record_detail', { rid: doc.rid }) : '',
        });
    }
}

class DtojCodeVerifyStartHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('cid', Types.ObjectId)
    async post(domainId: string, _pid: string | number, cid: ObjectId) {
        this.response.type = 'application/json';
        try {
            const { challenge, remainingSec } = await startVerifyChallenge(domainId, cid, this.user._id);
            if (challenge.status !== 'active' || !challenge.question) {
                this.response.body = { ok: false, status: challenge.status, message: '本次验证已结束，请返回题目。' };
                return;
            }
            this.response.body = {
                ok: true,
                remainingSec,
                question: {
                    lineNo: challenge.question.lineNo,
                    snippet: challenge.question.snippet,
                    question: challenge.question.question,
                    options: challenge.question.options,
                },
            };
        } catch (err) {
            this.response.status = 400;
            this.response.body = { ok: false, message: err instanceof Error ? err.message : '启动验证失败' };
        }
    }
}

class DtojCodeVerifyAnswerHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('cid', Types.ObjectId)
    async post(domainId: string, _pid: string | number, cid: ObjectId) {
        const selectedIndex = Number((this.request.body as any)?.selectedIndex);
        const res = await submitVerifyAnswer(
            this,
            domainId,
            cid,
            this.user._id,
            Number.isInteger(selectedIndex) ? selectedIndex : -1,
        );
        this.response.type = 'application/json';
        this.response.body = res;
    }
}

class DtojCodeVerifyAbortHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('cid', Types.ObjectId)
    async post(domainId: string, _pid: string | number, cid: ObjectId) {
        const res = await abortVerifyChallengeByBlur(domainId, cid, this.user._id);
        this.response.type = 'application/json';
        this.response.body = { ok: true, ...res };
    }
}

class DtojCodeVerifyTeacherOverrideHandler extends DtojDataHandler {
    @param('cid', Types.ObjectId)
    async post(domainId: string, cid: ObjectId) {
        if (!isVerifyExemptUser(this.user)) throw new ForbiddenError();
        const body = (this.request.body || {}) as Record<string, unknown>;
        const action = body.action === 'confirm_cheat' ? 'confirm_cheat' : 'release';
        const res = await teacherOverrideChallenge(this, domainId, cid, this.user._id, action);
        const redirect = typeof body.redirect === 'string' && body.redirect.startsWith('/') ? body.redirect : '';
        if (redirect) {
            this.response.redirect = redirect;
            return;
        }
        this.response.type = 'application/json';
        this.response.body = res;
    }
}

class DtojCodeVerifyConfigHandler extends DtojDataHandler {
    async post() {
        const domainId = String(this.args?.domainId || 'system');
        const canManage = this.user.hasPriv(PRIV.PRIV_EDIT_SYSTEM) || this.user.hasPerm(PERM.PERM_EDIT_DOMAIN);
        if (!canManage) throw new ForbiddenError();
        const body = (this.request.body || {}) as Record<string, unknown>;
        const raw = body.enabled;
        const nextEnabled = raw === true || raw === 'true' || raw === '1' || raw === 1 || raw === 'on';
        const enabled = await setCodeVerifyEnabled(domainId, nextEnabled, this.user._id);
        const redirect = typeof body.redirect === 'string' && body.redirect.startsWith('/') ? body.redirect : '';
        if (redirect) {
            this.response.redirect = redirect;
            return;
        }
        this.response.type = 'application/json';
        this.response.body = { ok: true, enabled };
    }
}
