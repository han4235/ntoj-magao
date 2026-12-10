import {
    ContestModel,
    db,
    Logger,
    NotFoundError,
    ObjectId,
    ProblemModel,
    RecordModel,
    STATUS,
    STATUS_CODES,
    STATUS_SHORT_TEXTS,
    STATUS_TEXTS,
    UserModel,
    ValidationError,
    type Handler,
} from 'hydrooj';
import { isPythonArtworkProblem, studentNotesForUsers } from 'dtoj-ui';
import {
    CHALLENGE_PARTIAL_MIN_SCORE,
    isChallengePartialEligibleProblem,
} from 'hydrooj/src/lib/rpMath';
import {
    canManageGroups,
    HIDDEN_DOMAIN_USER_IDS,
    manageableGroups,
    managesAllGroups,
} from '../dtoj-ui/userGroups';
import { splitObjectiveQuestions } from '../dtoj-ui/homeworkObjective';
import { homeworkReviewEntries, type HomeworkReviewDoc } from '../dtoj-ui/homeworkGrading';
import { homeworkRequiredPids, myHomeworkGroups } from '../dtoj-ui/homeworkScope';
import {
    evaluateJoycodeLevel,
    fetchJoycodeProgress,
    normalizeJoycodeLang,
    parseJoycodeLevelIds,
} from '../dtoj-ui/joycodeCourse';
import { listLatestTurtleArtworksForHomeworks } from '../dtoj-ui/turtleArtwork';
import { chapterGespLevel, gespLevelLabel, scratchDifficultyLabel } from '../dtoj-training/data';
import {
    getClaimedAnalyticsMissionKeys,
    getClaimedWeeklyQuestKeys,
    getClaimedWeeklyStreakKeys,
    loadDiamondConfig,
    WEEKLY_QUEST_REWARD_AMOUNT,
} from '../dtoj-diamond/store';
import {
    computeWeeklyStreak,
    DAY_MS,
    evaluateAnalyticsMissionChain,
    evaluateWeeklyQuests,
    getShanghaiWeekKey,
    startOfShanghaiDayMs,
    startOfShanghaiWeekMs,
    WEEK_MS,
    type AnalyticsMissionSummary,
    type HomeworkQuestInput,
    type MistakeFixEvent,
    type WeeklyQuestsEvaluation,
    type WeeklyStreakSummary,
} from './weeklyStreak';
import { matchConsolidationBatch, matchConsolidationProblems } from './matcher';
import { scheduleNotifyTeachersPendingReview } from './notify';
import {
    buildConsolidationRefreshExcludes,
    computeOverviewStats,
    computeStatusAfterConsolidationAttempt,
    computeStatusAfterOwnAttempt,
    extractGespLevelsFromText,
    extractObjectiveMistakes,
    extractProblemMeta,
    findLaterFixAcRecord,
    formatCleanProblemTitle,
    formatCleanQuestionPreview,
    formatObjectiveAnswer,
    formatObjectiveStemMarkdown,
    inferProblemLanguageTrack,
    isNoiseFreeProgrammingFailure,
    isNoiseKnowledgeTag,
    isObjectiveProblem,
    isStrictExamSource,
    isVirtualContestId,
    languageTrackLabel,
    mergeConsolidationSeenPids,
    normalizeGespLevelCode,
    parseObjectiveConfig,
    pickHigherPriorityMistakeSource,
    resolveMistakeLanguageTrack,
    resolveObjectiveAnswerComparison,
    resolveObjectiveSubMistakeStates,
    resolveRecordMistakeSource,
    resolveTeacherGroupScope,
    sanitizeErrorReasons,
    sanitizeFolders,
    shouldAutoCaptureProgramming,
    shouldBackfillCodeMistake,
    shouldCaptureObjectiveWrongItem,
    shouldCleanupSingleFailOnAc,
    summarizeFailedCases,
    TEACHER_ALL_GROUPS_VALUE,
    type ProblemLanguageTrack,
} from './rules';
import {
    BACKFILL_WINDOW_DAYS,
    buildMistakeKey,
    difficultyLabel,
    ERROR_REASON_MAP,
    ERROR_REASONS,
    MIGRATION_TARGET_COUNT,
    MISTAKE_KIND_LABELS,
    MISTAKE_SOURCE_LABELS,
    MISTAKE_STATUS_META,
    STUDY_META_COLL,
    STUDY_MISTAKE_COLL,
    STUDY_PLAN_COLL,
    tagFamilyLabel,
    type ConsolidationProblemCard,
    type ConsolidationState,
    type HomeworkReviewSummary,
    type MistakeCardView,
    type MistakeDetailView,
    type MistakeKind,
    type MistakeSource,
    type MistakeStatus,
    type ObjectiveSubMistake,
    type PaperSiblingItem,
    type StudyMetaDoc,
    type StudyMistakeDoc,
    type StudyNavCounts,
    type StudyOverviewStats,
    type StudyProblemWidgetData,
    type TeacherNoteEntry,
    type TeacherPendingItem,
    type TeacherStudentSummaryRow,
} from './types';

declare module 'hydrooj' {
    interface Collections {
        dtoj_study_mistake: StudyMistakeDoc;
        dtoj_study_meta: StudyMetaDoc;
    }
}

const logger = new Logger('dtoj-study-store');
const HOMEWORK_REVIEW_COLL = 'dtoj_homework_review';
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const INTERIM_JUDGE_STATUSES = new Set<number>([
    STATUS.STATUS_WAITING,
    STATUS.STATUS_FETCHED,
    STATUS.STATUS_COMPILING,
    STATUS.STATUS_JUDGING,
]);

type UrlBuilder = Pick<Handler, 'url'>;

interface GroupActorLike {
    _id: number;
    hasPerm(...perms: bigint[]): boolean;
}

export interface HomeworkReviewedPayload {
    domainId: string;
    tid: ObjectId | string;
    uid: number;
    pid: number;
    rid?: ObjectId | string;
    outcome: 'accepted' | 'revise';
    isArtwork?: boolean;
}

export interface ScratchReviewOutcomePayload {
    domainId: string;
    uid: number;
    pid: number;
    outcome: 'approved' | 'rejected';
    comment?: string;
    reviewerUid?: number;
    source?: 'homework' | 'practice';
}

export interface ManagedStudentInfo {
    uid: number;
    uname: string;
    name: string;
    note: string;
    groupNames: string[];
}

export interface TeacherWorkspaceData {
    groupOptions: Array<{ name: string; label: string; count: number; owned: boolean }>;
    ownedGroupOptions: Array<{ name: string; label: string; count: number; owned: boolean }>;
    otherGroupOptions: Array<{ name: string; label: string; count: number; owned: boolean }>;
    isAdmin: boolean;
    effectiveGroupScope: 'mine' | 'all' | 'group';
    effectiveGroupCount: number;
    selectedGroup: string;
    pendingItems: TeacherPendingItem[];
    studentRows: TeacherStudentSummaryRow[];
    summary: {
        totalStudents: number;
        totalPending: number;
        totalActive: number;
        totalUnmastered: number;
        totalConsolidating: number;
        totalMastered: number;
        avgMasteryRate: number;
        studentsWithPending: number;
    };
}

let indexPromise: Promise<void> | null = null;
const inflightBackfills = new Map<string, Promise<{ addedCount: number }>>();

function mistakeColl() {
    return db.collection(STUDY_MISTAKE_COLL);
}

function metaColl() {
    return db.collection(STUDY_META_COLL);
}

function emptyConsolidation(): ConsolidationState {
    return {
        pids: [],
        assignedBy: 'auto',
        passedPids: [],
        passedRids: [],
        retryCount: 0,
    };
}

/** 将时间格式化为 UTC+8 的 YYYY-MM-DD HH:mm。 */
export function formatStudyDateTime(date?: Date | string | number | null): string {
    if (!date) return '—';
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '—';
    const shifted = new Date(d.getTime() + TZ_OFFSET_MS);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
}

/** 评测状态短文案，口径与 dtoj-record 一致。 */
export function recordStatusLabel(status?: number): string {
    if (typeof status !== 'number') return '—';
    const short = STATUS_SHORT_TEXTS[status as STATUS];
    if (short) return short;
    return STATUS_TEXTS[status as STATUS] || '';
}

/** 评测状态语义色，口径与 dtoj-record 一致。 */
export function recordStatusTone(status?: number): string {
    if (typeof status !== 'number') return '';
    if (status === STATUS.STATUS_RUNTIME_ERROR) return 'runtime-error';
    if (status === STATUS.STATUS_TIME_LIMIT_EXCEEDED) return 'time-limit';
    if (status === STATUS.STATUS_MEMORY_LIMIT_EXCEEDED) return 'memory-limit';
    return STATUS_CODES[status as STATUS] || '';
}

function isArtworkProblem(pdoc: { tag?: string[] } | null | undefined): boolean {
    if (!pdoc) return false;
    if (isPythonArtworkProblem(pdoc)) return true;
    const tags = Array.isArray(pdoc.tag) ? pdoc.tag : [];
    return tags.includes('Scratch作品题') || tags.includes('海龟作品');
}

function detectProblemKind(pdoc: any, isArtworkHint = false): MistakeKind {
    if (isArtworkHint || isArtworkProblem(pdoc)) return 'artwork';
    if (isObjectiveProblem(pdoc)) return 'objective';
    return 'code';
}

function formatProblemDifficultyText(difficulty: number, track: ProblemLanguageTrack): string {
    if (track === 'scratch') {
        return scratchDifficultyLabel(difficulty);
    }
    return difficultyLabel(difficulty);
}

function toObjectId(raw: unknown): ObjectId | undefined {
    if (!raw) return undefined;
    if (raw instanceof ObjectId) return raw;
    const s = String(raw).trim();
    return ObjectId.isValid(s) ? new ObjectId(s) : undefined;
}

function userNameOf(udict: Record<number, any>, uid?: number): string {
    if (!uid) return '';
    const u = udict[uid];
    return u?.displayName || u?.uname || `#${uid}`;
}

/** 幂等建立错题本核心索引。 */
export async function ensureStudyIndexes(): Promise<void> {
    if (indexPromise) return indexPromise;
    indexPromise = Promise.all([
        mistakeColl().createIndex({ domainId: 1, uid: 1, mistakeKey: 1 }, { unique: true }),
        mistakeColl().createIndex({ domainId: 1, uid: 1, status: 1, updatedAt: -1 }),
        mistakeColl().createIndex({ domainId: 1, status: 1, updatedAt: -1 }),
        mistakeColl().createIndex({ domainId: 1, uid: 1, 'consolidation.pids': 1 }),
        metaColl().createIndex({ domainId: 1, uid: 1 }, { unique: true }),
    ]).then(() => undefined).catch((err) => {
        indexPromise = null;
        throw err;
    });
    return indexPromise;
}

/** 按原题安全调用迁移题推荐，避免推荐异常阻断主流程。 */
async function safeMatchConsolidation(
    domainId: string,
    uid: number,
    pdoc: any,
    excludePids: number[],
    extra?: { questionPreview?: string; theoryTopic?: string },
): Promise<number[]> {
    try {
        const meta = extractProblemMeta(pdoc);
        const primaryPlan = await db.collection(STUDY_PLAN_COLL).findOne(
            { domainId, uid, active: true },
            { sort: { isPrimary: -1, updatedAt: -1 }, projection: { examTrack: 1, examLevel: 1 } },
        ).catch(() => null);
        return await matchConsolidationProblems(domainId, uid, pdoc, meta, {
            limit: MIGRATION_TARGET_COUNT,
            excludePids,
            targetExamTrack: primaryPlan?.examTrack,
            targetExamLevel: primaryPlan?.examLevel,
            questionPreview: extra?.questionPreview,
            theoryTopic: extra?.theoryTopic,
        });
    } catch (err) {
        logger.warn('matchConsolidationProblems failed for pid=%s uid=%s: %o', pdoc?.docId, uid, err);
        return [];
    }
}

/** 解析教师或手动输入的题号列表（支持数字 docId 或字符串 pid，如 P1001 / 1001）。 */
async function resolveProblemTokens(domainId: string, rawPids: string, excludePid: number): Promise<number[]> {
    const tokens = String(rawPids ?? '')
        .split(/[,，;\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);
    const resolved: number[] = [];
    const seen = new Set<number>([excludePid]);
    for (const token of tokens) {
        let pdoc = await ProblemModel.get(domainId, token, ProblemModel.PROJECTION_LIST);
        if (!pdoc && token.toUpperCase() !== token) {
            pdoc = await ProblemModel.get(domainId, token.toUpperCase(), ProblemModel.PROJECTION_LIST);
        }
        if (pdoc && Number.isSafeInteger(pdoc.docId) && !seen.has(pdoc.docId)) {
            seen.add(pdoc.docId);
            resolved.push(pdoc.docId);
            if (resolved.length >= 4) break;
        }
    }
    return resolved;
}

export type BackfillOptions =
    | 'recent90'
    | 'all'
    | { mode: 'range'; startMs: number; endMs: number };

/**
 * 首次访问或显式触发的历史错题回溯。
 * - recent90：自动跳过已完成近 90 天扫描的用户；
 * - all：扩大扫描范围并写入 allBackfilledAt；
 * - { mode: 'range', startMs, endMs }：按指定时间段回扫，并对区间内未 AC 的编程题额外核查区间后的跨区间 AC。
 */
export async function ensureUserBackfill(
    domainId: string,
    uid: number,
    modeOrOptions: BackfillOptions = 'recent90',
): Promise<{ addedCount: number }> {
    if (!domainId || !Number.isSafeInteger(uid) || uid <= 0) return { addedCount: 0 };
    const isRange = typeof modeOrOptions === 'object' && modeOrOptions !== null && modeOrOptions.mode === 'range';
    const mode: 'recent90' | 'all' | 'range' = isRange
        ? 'range'
        : (modeOrOptions === 'all' ? 'all' : 'recent90');
    const rangeStartMs = isRange ? modeOrOptions.startMs : 0;
    const rangeEndMs = isRange ? modeOrOptions.endMs : 0;
    if (isRange && (!Number.isFinite(rangeStartMs) || !Number.isFinite(rangeEndMs) || rangeStartMs > rangeEndMs)) {
        return { addedCount: 0 };
    }

    await ensureStudyIndexes();

    const meta = await metaColl().findOne({ domainId, uid });
    if (mode === 'recent90' && (meta?.recent90BackfilledAt || meta?.allBackfilledAt)) {
        return { addedCount: 0 };
    }

    const lockKey = isRange
        ? `${domainId}:${uid}:range:${Math.floor(rangeStartMs)}:${Math.ceil(rangeEndMs)}`
        : `${domainId}:${uid}:${mode}`;
    const existingTask = inflightBackfills.get(lockKey);
    if (existingTask) return existingTask;

    const task = (async () => {
        const cutoffSec = Math.floor((Date.now() - BACKFILL_WINDOW_DAYS * 86400 * 1000) / 1000);
        const rangeStartSec = isRange ? Math.floor(rangeStartMs / 1000) : 0;
        const rangeEndSec = isRange ? Math.ceil(rangeEndMs / 1000) : 0;
        const recordFilter: Record<string, any> = {
            domainId,
            uid,
            ...(mode === 'recent90'
                ? { _id: { $gte: ObjectId.createFromTime(cutoffSec) } }
                : mode === 'range'
                    ? { _id: { $gte: ObjectId.createFromTime(rangeStartSec), $lte: ObjectId.createFromTime(rangeEndSec) } }
                    : {}),
        };
        const recordLimit = mode === 'recent90' ? 600 : 2500;
        const reviewFilter: Record<string, any> = {
            domainId,
            uid,
            outcome: 'revise',
            ...(mode === 'range'
                ? { updatedAt: { $gte: new Date(rangeStartMs), $lte: new Date(rangeEndMs) } }
                : {}),
        };

        const [records, reviseReviews, existingDocs] = await Promise.all([
            RecordModel.coll
                .find(recordFilter)
                .sort({ _id: -1 })
                .limit(recordLimit)
                .project({
                    _id: 1, domainId: 1, uid: 1, pid: 1, status: 1, score: 1,
                    contest: 1, submissionOrigin: 1, submissionClassroomId: 1,
                    code: 1, lang: 1, judgeAt: 1, testCases: 1,
                })
                .toArray(),
            db.collection(HOMEWORK_REVIEW_COLL)
                .find(reviewFilter)
                .sort({ updatedAt: -1 })
                .limit(500)
                .toArray() as Promise<HomeworkReviewDoc[]>,
            mistakeColl()
                .find({ domainId, uid })
                .project<{ _id: ObjectId; mistakeKey: string; source: MistakeSource }>({ _id: 1, mistakeKey: 1, source: 1 })
                .toArray(),
        ]);

        const seenKeys = new Set<string>(existingDocs.map((d) => d.mistakeKey));
        const existingByKey = new Map<string, { _id: ObjectId; source: MistakeSource }>(
            existingDocs.map((d) => [d.mistakeKey, { _id: d._id, source: d.source }]),
        );
        const homeworkFixIds: ObjectId[] = [];
        const validRecords = records.filter(
            (r: any) => Number.isSafeInteger(r.pid) && r.pid > 0 && !isVirtualContestId(r.contest),
        );

        const pidSet = new Set<number>();
        for (const r of validRecords) pidSet.add(r.pid);
        for (const rv of reviseReviews) {
            if (Number.isSafeInteger(rv.pid) && rv.pid > 0) pidSet.add(rv.pid);
        }

        const pids = [...pidSet];
        const rawPdocs = pids.length
            ? await ProblemModel.getMulti(domainId, { docId: { $in: pids } }, ProblemModel.PROJECTION_PUBLIC).toArray()
            : [];
        const pdict: Record<number, any> = Object.fromEntries(rawPdocs.map((p: any) => [p.docId, p]));

        const recordsByPid = new Map<number, any[]>();
        for (const r of validRecords) {
            const list = recordsByPid.get(r.pid);
            if (list) list.push(r);
            else recordsByPid.set(r.pid, [r]);
        }

        const toInsert: StudyMistakeDoc[] = [];
        const now = new Date();
        let consolidatingMatchBudget = 8;

        for (const [pid, pidRecords] of recordsByPid) {
            const pdoc = pdict[pid];
            if (!pdoc) continue;
            const metaInfo = extractProblemMeta(pdoc);
            // 从旧到新遍历，准确判定是否已有后续订正 AC
            const ordered = [...pidRecords].reverse();

            if (isObjectiveProblem(pdoc)) {
                const subTracker = new Map<string, {
                    wrongCount: number;
                    firstWrongRid: ObjectId;
                    lastWrongRid: ObjectId;
                    lastWrongAt: Date;
                    latestWrong: ObjectiveSubMistake;
                    source: Exclude<MistakeSource, 'manual'>;
                    hasHomework: boolean;
                    hasContest: boolean;
                    fixedLater: boolean;
                }>();

                for (const rdoc of ordered) {
                    if (INTERIM_JUDGE_STATUSES.has(rdoc.status)) continue;
                    const extracted = extractObjectiveMistakes(pdoc, rdoc);
                    if (!extracted.isObjective) continue;
                    const recSource = resolveRecordMistakeSource(rdoc);
                    const recTime: Date = rdoc.judgeAt instanceof Date ? rdoc.judgeAt : rdoc._id.getTimestamp();

                    for (const item of extracted.wrongItems) {
                        if (!shouldCaptureObjectiveWrongItem(item, recSource)) continue;
                        const prev = subTracker.get(item.answerKey);
                        if (!prev) {
                            subTracker.set(item.answerKey, {
                                wrongCount: 1,
                                firstWrongRid: rdoc._id,
                                lastWrongRid: rdoc._id,
                                lastWrongAt: recTime,
                                latestWrong: item,
                                source: recSource,
                                hasHomework: recSource === 'homework',
                                hasContest: recSource === 'contest',
                                fixedLater: false,
                            });
                        } else {
                            prev.wrongCount += 1;
                            prev.lastWrongRid = rdoc._id;
                            prev.lastWrongAt = recTime;
                            prev.latestWrong = item;
                            prev.source = pickHigherPriorityMistakeSource(prev.source, recSource) as Exclude<MistakeSource, 'manual'>;
                            if (recSource === 'homework') prev.hasHomework = true;
                            if (recSource === 'contest') prev.hasContest = true;
                            prev.fixedLater = false;
                        }
                    }

                    for (const ck of extracted.correctKeys) {
                        const prev = subTracker.get(ck);
                        if (prev) prev.fixedLater = true;
                    }
                }

                for (const [answerKey, info] of subTracker) {
                    const mistakeKey = buildMistakeKey('objective', pid, answerKey);
                    if (seenKeys.has(mistakeKey)) {
                        const existing = existingByKey.get(mistakeKey);
                        if (existing && existing.source === 'contest' && info.hasHomework && !info.hasContest) {
                            homeworkFixIds.push(existing._id);
                        }
                        continue;
                    }
                    if (info.fixedLater) continue;
                    seenKeys.add(mistakeKey);
                    toInsert.push({
                        _id: new ObjectId(),
                        domainId,
                        uid,
                        mistakeKey,
                        kind: 'objective',
                        pid,
                        subKey: answerKey,
                        questionNumber: info.latestWrong.questionNumber,
                        questionPreview: info.latestWrong.preview,
                        source: info.source,
                        status: 'unmastered',
                        archived: false,
                        wrongCount: info.wrongCount,
                        relapseCount: 0,
                        lastStatus: STATUS.STATUS_WRONG_ANSWER,
                        firstWrongRid: info.firstWrongRid,
                        lastWrongRid: info.lastWrongRid,
                        wrongAnswer: info.latestWrong.studentAnswer,
                        correctAnswer: info.latestWrong.correctAnswer,
                        errorReasons: [],
                        folders: [],
                        studentNote: '',
                        teacherNotes: [],
                        consolidation: emptyConsolidation(),
                        tagFamilies: metaInfo.tagFamilies,
                        gespLevels: metaInfo.gespLevels,
                        theoryTopic: metaInfo.theoryTopic,
                        difficulty: metaInfo.difficulty,
                        createdAt: info.firstWrongRid.getTimestamp(),
                        updatedAt: info.lastWrongAt,
                    });
                }
            } else if (!isArtworkProblem(pdoc)) {
                const mistakeKey = buildMistakeKey('code', pid);
                const hasAc = ordered.some((r) => r.status === STATUS.STATUS_ACCEPTED);
                const contestFails = ordered.filter((r) => {
                    const src = resolveRecordMistakeSource(r);
                    return src === 'contest' && shouldAutoCaptureProgramming(r, true);
                });
                const capturedFails = ordered.filter((r) => {
                    const src = resolveRecordMistakeSource(r);
                    return isNoiseFreeProgrammingFailure(r.status)
                        || (isStrictExamSource(src) && shouldAutoCaptureProgramming(r, true));
                });

                if (seenKeys.has(mistakeKey)) {
                    const existing = existingByKey.get(mistakeKey);
                    if (existing && existing.source === 'contest' && capturedFails.length > 0) {
                        const failSources = capturedFails.map((r) => resolveRecordMistakeSource(r));
                        if (failSources.includes('homework') && !failSources.includes('contest')) {
                            homeworkFixIds.push(existing._id);
                        }
                    }
                    continue;
                }

                const shouldCapture = shouldBackfillCodeMistake({
                    hasAc,
                    noiseFreeFailCount: capturedFails.length,
                    strictExamFailCount: contestFails.length,
                });
                if (!shouldCapture || !capturedFails.length) continue;

                let resolvedSource: Exclude<MistakeSource, 'manual'> = 'auto_fail';
                for (const r of capturedFails) {
                    resolvedSource = pickHigherPriorityMistakeSource(
                        resolvedSource,
                        resolveRecordMistakeSource(r),
                    ) as Exclude<MistakeSource, 'manual'>;
                }

                const firstFail = capturedFails[0];
                const lastFail = capturedFails[capturedFails.length - 1];
                const lastFailIdx = ordered.lastIndexOf(lastFail);
                const laterAc = ordered.slice(lastFailIdx + 1).find((r) => r.status === STATUS.STATUS_ACCEPTED);

                let status: MistakeStatus = 'unmastered';
                let fixAcRid: ObjectId | undefined;
                let fixedAt: Date | undefined;
                const consolidation = emptyConsolidation();

                if (laterAc) {
                    status = 'consolidating';
                    fixAcRid = laterAc._id;
                    fixedAt = laterAc.judgeAt instanceof Date ? laterAc.judgeAt : laterAc._id.getTimestamp();
                    if (consolidatingMatchBudget > 0) {
                        consolidatingMatchBudget -= 1;
                        const matched = await safeMatchConsolidation(domainId, uid, pdoc, [pid]);
                        if (matched.length) {
                            consolidation.pids = matched;
                            consolidation.assignedBy = 'auto';
                            consolidation.assignedAt = now;
                        }
                    }
                }

                seenKeys.add(mistakeKey);
                const lastTime: Date = (laterAc?.judgeAt instanceof Date ? laterAc.judgeAt : undefined)
                    || (lastFail.judgeAt instanceof Date ? lastFail.judgeAt : lastFail._id.getTimestamp());

                toInsert.push({
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    mistakeKey,
                    kind: 'code',
                    pid,
                    source: resolvedSource,
                    status,
                    archived: false,
                    wrongCount: capturedFails.length,
                    relapseCount: 0,
                    lastStatus: lastFail.status,
                    firstWrongRid: firstFail._id,
                    lastWrongRid: lastFail._id,
                    lastWrongLang: String(lastFail.lang || '').trim(),
                    fixAcRid,
                    fixedAt,
                    errorReasons: [],
                    folders: [],
                    studentNote: '',
                    teacherNotes: [],
                    consolidation,
                    tagFamilies: metaInfo.tagFamilies,
                    gespLevels: metaInfo.gespLevels,
                    theoryTopic: metaInfo.theoryTopic,
                    difficulty: metaInfo.difficulty,
                    createdAt: firstFail._id.getTimestamp(),
                    updatedAt: lastTime,
                });
            }
        }

        // 处理作业批改中标记为“待修改”的记录（含作品题、编程题、理论题）
        const seenReviewPids = new Set<number>();
        for (const review of reviseReviews) {
            if (!Number.isSafeInteger(review.pid) || review.pid <= 0) continue;
            if (seenReviewPids.has(review.pid)) continue;
            seenReviewPids.add(review.pid);
            const pdoc = pdict[review.pid];
            if (!pdoc) continue;

            const kind = detectProblemKind(pdoc);
            const metaInfo = extractProblemMeta(pdoc);
            const ridObj = toObjectId(review.rid);
            const pidRecords = recordsByPid.get(review.pid) || [];
            const wrongRec = ridObj
                ? (pidRecords.find((r) => r._id.toHexString() === ridObj.toHexString())
                    || await RecordModel.coll.findOne({ domainId, _id: ridObj }))
                : undefined;

            // 理论试卷：始终尝试从错误提交记录拆出具体错题小题，并检查后续是否已答对推进至「待巩固」
            if (kind === 'objective') {
                const prefix = `obj:${review.pid}:`;
                let hasSubMistake = false;
                for (const key of seenKeys) {
                    if (key.startsWith(prefix)) {
                        hasSubMistake = true;
                        break;
                    }
                }
                if (hasSubMistake) continue;

                const laterRecs = ridObj
                    ? pidRecords.filter((r) => !INTERIM_JUDGE_STATUSES.has(r.status) && r._id.toHexString() > ridObj.toHexString())
                    : [];
                const resolvedObj = resolveObjectiveSubMistakeStates(pdoc, wrongRec, laterRecs);

                if (resolvedObj.items.length > 0) {
                    for (const entry of resolvedObj.items) {
                        const subKey = entry.sub.answerKey;
                        const subMistakeKey = buildMistakeKey('objective', review.pid, subKey);
                        if (seenKeys.has(subMistakeKey)) continue;
                        seenKeys.add(subMistakeKey);

                        const fixAcRid = entry.fixAcRec ? entry.fixAcRec._id : undefined;
                        const fixedAt = entry.fixAcRec
                            ? (entry.fixAcRec.judgeAt instanceof Date ? entry.fixAcRec.judgeAt : entry.fixAcRec._id.getTimestamp())
                            : undefined;

                        toInsert.push({
                            _id: new ObjectId(),
                            domainId,
                            uid,
                            mistakeKey: subMistakeKey,
                            kind: 'objective',
                            pid: review.pid,
                            subKey,
                            questionNumber: entry.sub.questionNumber,
                            questionPreview: entry.sub.preview,
                            source: 'homework',
                            status: entry.status,
                            archived: false,
                            wrongCount: 1,
                            relapseCount: 0,
                            lastStatus: STATUS.STATUS_WRONG_ANSWER,
                            firstWrongRid: ridObj,
                            lastWrongRid: ridObj,
                            fixAcRid,
                            fixedAt,
                            wrongAnswer: entry.sub.studentAnswer,
                            correctAnswer: entry.sub.correctAnswer,
                            errorReasons: [],
                            folders: [],
                            studentNote: '',
                            teacherNotes: [],
                            consolidation: emptyConsolidation(),
                            tagFamilies: metaInfo.tagFamilies,
                            gespLevels: metaInfo.gespLevels,
                            theoryTopic: metaInfo.theoryTopic,
                            difficulty: metaInfo.difficulty,
                            createdAt: ridObj ? ridObj.getTimestamp() : (review.createdAt instanceof Date ? review.createdAt : now),
                            updatedAt: fixedAt || (review.updatedAt instanceof Date ? review.updatedAt : now),
                        });
                    }
                    continue;
                }

                // 极端情况拆不出小题时才保留兜底占位，但同样按后续是否整卷 AC 判定状态
                const mistakeKey = buildMistakeKey('objective', review.pid);
                if (seenKeys.has(mistakeKey)) continue;
                seenKeys.add(mistakeKey);
                const wholeFix = resolvedObj.wholePaperFixedBy;
                const wholeFixAt = wholeFix
                    ? (wholeFix.judgeAt instanceof Date ? wholeFix.judgeAt : wholeFix._id.getTimestamp())
                    : undefined;
                toInsert.push({
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    mistakeKey,
                    kind: 'objective',
                    pid: review.pid,
                    source: 'homework',
                    status: wholeFix ? 'consolidating' : 'unmastered',
                    archived: false,
                    wrongCount: 1,
                    relapseCount: 0,
                    firstWrongRid: ridObj,
                    lastWrongRid: ridObj,
                    fixAcRid: wholeFix?._id,
                    fixedAt: wholeFixAt,
                    errorReasons: [],
                    folders: [],
                    studentNote: '',
                    teacherNotes: [],
                    consolidation: emptyConsolidation(),
                    tagFamilies: metaInfo.tagFamilies,
                    gespLevels: metaInfo.gespLevels,
                    theoryTopic: metaInfo.theoryTopic,
                    difficulty: metaInfo.difficulty,
                    createdAt: review.createdAt instanceof Date ? review.createdAt : now,
                    updatedAt: wholeFixAt || (review.updatedAt instanceof Date ? review.updatedAt : now),
                });
                continue;
            }

            const mistakeKey = buildMistakeKey(kind, review.pid);
            if (seenKeys.has(mistakeKey)) continue;
            seenKeys.add(mistakeKey);

            const acRecords = pidRecords.filter((r) => r.status === STATUS.STATUS_ACCEPTED);
            const laterFixAc = (kind === 'code' && ridObj)
                ? findLaterFixAcRecord(ridObj.toHexString(), wrongRec?.status, acRecords)
                : null;

            const status: MistakeStatus = laterFixAc ? 'consolidating' : 'unmastered';
            const fixAcRid = laterFixAc ? laterFixAc._id : undefined;
            const fixedAt = laterFixAc
                ? (laterFixAc.judgeAt instanceof Date ? laterFixAc.judgeAt : laterFixAc._id.getTimestamp())
                : undefined;
            const consolidation = emptyConsolidation();
            if (laterFixAc && consolidatingMatchBudget > 0) {
                consolidatingMatchBudget -= 1;
                const matched = await safeMatchConsolidation(domainId, uid, pdoc, [review.pid]);
                if (matched.length) {
                    consolidation.pids = matched;
                    consolidation.assignedBy = 'auto';
                    consolidation.assignedAt = now;
                }
            }

            toInsert.push({
                _id: new ObjectId(),
                domainId,
                uid,
                mistakeKey,
                kind,
                pid: review.pid,
                source: 'homework',
                status,
                archived: false,
                wrongCount: 1,
                relapseCount: 0,
                ...(wrongRec?.status !== undefined ? { lastStatus: wrongRec.status } : {}),
                firstWrongRid: ridObj,
                lastWrongRid: ridObj,
                ...(kind === 'code' ? { lastWrongLang: String(wrongRec?.lang || '').trim() } : {}),
                fixAcRid,
                fixedAt,
                errorReasons: [],
                folders: [],
                studentNote: '',
                teacherNotes: [],
                consolidation,
                tagFamilies: metaInfo.tagFamilies,
                gespLevels: metaInfo.gespLevels,
                theoryTopic: metaInfo.theoryTopic,
                difficulty: metaInfo.difficulty,
                createdAt: review.createdAt instanceof Date ? review.createdAt : now,
                updatedAt: fixedAt || (review.updatedAt instanceof Date ? review.updatedAt : now),
            });
        }

        // 跨区间 AC 精准判定：range 模式下对区间内尚未 AC 的编程题额外查一次区间后的 AC，避免误标为 unmastered
        if (isRange) {
            const unfixedCodeDocs = toInsert.filter((doc) => doc.kind === 'code' && doc.status === 'unmastered');
            const unfixedPids = [...new Set(unfixedCodeDocs.map((doc) => doc.pid))];
            if (unfixedPids.length) {
                const afterEndAcRecords = await RecordModel.coll
                    .find({
                        domainId,
                        uid,
                        pid: { $in: unfixedPids },
                        status: STATUS.STATUS_ACCEPTED,
                        _id: { $gt: ObjectId.createFromTime(rangeEndSec) },
                    })
                    .sort({ _id: 1 })
                    .project({ _id: 1, pid: 1, judgeAt: 1 })
                    .toArray();
                const firstAfterAcByPid = new Map<number, any>();
                for (const rec of afterEndAcRecords) {
                    if (!firstAfterAcByPid.has(rec.pid)) {
                        firstAfterAcByPid.set(rec.pid, rec);
                    }
                }
                for (const doc of unfixedCodeDocs) {
                    const afterAc = firstAfterAcByPid.get(doc.pid);
                    if (!afterAc) continue;
                    doc.status = 'consolidating';
                    doc.fixAcRid = afterAc._id;
                    doc.fixedAt = afterAc.judgeAt instanceof Date ? afterAc.judgeAt : afterAc._id.getTimestamp();
                    doc.updatedAt = doc.fixedAt;
                    const pdoc = pdict[doc.pid];
                    if (pdoc && consolidatingMatchBudget > 0) {
                        consolidatingMatchBudget -= 1;
                        const matched = await safeMatchConsolidation(domainId, uid, pdoc, [doc.pid]);
                        if (matched.length) {
                            doc.consolidation.pids = matched;
                            doc.consolidation.assignedBy = 'auto';
                            doc.consolidation.assignedAt = now;
                        }
                    }
                }
            }
        }

        let addedCount = 0;
        if (toInsert.length) {
            try {
                const res = await mistakeColl().insertMany(toInsert, { ordered: false });
                addedCount = res.insertedCount;
            } catch (err: any) {
                // 并发写入时忽略唯一索引冲突，统计实际写入条数
                if (err?.code === 11000 || err?.name === 'MongoBulkWriteError') {
                    addedCount = Number(err?.result?.insertedCount ?? err?.insertedDocs?.length ?? 0);
                } else {
                    throw err;
                }
            }
        }

        if (homeworkFixIds.length) {
            await mistakeColl().updateMany(
                { _id: { $in: homeworkFixIds }, source: 'contest' },
                { $set: { source: 'homework', updatedAt: now } },
            );
        }

        const finishedAt = new Date();
        await metaColl().updateOne(
            { domainId, uid },
            {
                $set: {
                    updatedAt: finishedAt,
                    ...(mode !== 'range' ? { recent90BackfilledAt: meta?.recent90BackfilledAt || finishedAt } : {}),
                    ...(mode === 'all' ? { allBackfilledAt: finishedAt } : {}),
                },
            },
            { upsert: true },
        );

        return { addedCount };
    })().finally(() => {
        inflightBackfills.delete(lockKey);
    });

    inflightBackfills.set(lockKey, task);
    return task;
}

/**
 * 评测完成实时钩子：
 * 1) 推进依赖该题的「待巩固」迁移进度；
 * 2) 对原题进行错题捕获、复发检测或订正 AC 推进。
 */
export async function handleRecordJudged(rdoc: any, passedPdoc?: any): Promise<void> {
    if (!rdoc || !rdoc.domainId || !Number.isSafeInteger(rdoc.uid) || rdoc.uid <= 0) return;
    if (!Number.isSafeInteger(rdoc.pid) || rdoc.pid <= 0) return;
    if (isVirtualContestId(rdoc.contest)) return;
    if (INTERIM_JUDGE_STATUSES.has(rdoc.status)) return;

    await ensureStudyIndexes();

    const domainId = String(rdoc.domainId);
    const uid = Number(rdoc.uid);
    const pid = Number(rdoc.pid);
    let pdoc = passedPdoc || await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
    if (pdoc && isObjectiveProblem(pdoc) && !Object.keys(parseObjectiveConfig(pdoc.config).answers).length) {
        pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true) || pdoc;
    }
    if (!pdoc) return;

    const now = new Date();
    const recSource = resolveRecordMistakeSource(rdoc);
    const isStrictExam = isStrictExamSource(recSource);
    const meta = extractProblemMeta(pdoc);

    // Step A: 检查是否命中该学生任何“待巩固”错题的迁移题列表
    const consolidatingDocs = await mistakeColl().find({
        domainId,
        uid,
        status: 'consolidating',
        archived: { $ne: true },
        'consolidation.pids': pid,
    }).toArray();

    for (const doc of consolidatingDocs) {
        if (rdoc.status === STATUS.STATUS_ACCEPTED) {
            const { passed } = computeStatusAfterConsolidationAttempt(doc.status, true);
            if (passed) {
                await mistakeColl().updateOne(
                    { _id: doc._id, status: 'consolidating', 'consolidation.pids': pid },
                    {
                        $set: {
                            'consolidation.passedAt': now,
                            updatedAt: now,
                        },
                        $addToSet: {
                            'consolidation.passedPids': pid,
                            'consolidation.passedRids': rdoc._id,
                        },
                    },
                );
                await queueClassifiedMistakeForReview(domainId, doc._id, uid);
            }
        } else if (isNoiseFreeProgrammingFailure(rdoc.status)) {
            await mistakeColl().updateOne(
                { _id: doc._id },
                {
                    $inc: { 'consolidation.retryCount': 1 },
                    $set: { updatedAt: now },
                },
            );
        }
    }

    // Step B: 原题错题采集 / 订正状态流转
    if (isObjectiveProblem(pdoc)) {
        const extracted = extractObjectiveMistakes(pdoc, rdoc);
        if (!extracted.isObjective) return;

        for (const wrong of extracted.wrongItems) {
            if (!shouldCaptureObjectiveWrongItem(wrong, recSource)) continue;
            const mistakeKey = buildMistakeKey('objective', pid, wrong.answerKey);
            const existing = await mistakeColl().findOne({ domainId, uid, mistakeKey });

            if (!existing) {
                await mistakeColl().updateOne(
                    { domainId, uid, mistakeKey },
                    {
                        $setOnInsert: {
                            _id: new ObjectId(),
                            domainId,
                            uid,
                            mistakeKey,
                            kind: 'objective',
                            pid,
                            subKey: wrong.answerKey,
                            questionNumber: wrong.questionNumber,
                            questionPreview: wrong.preview,
                            source: recSource,
                            status: 'unmastered',
                            archived: false,
                            wrongCount: 1,
                            relapseCount: 0,
                            lastStatus: STATUS.STATUS_WRONG_ANSWER,
                            firstWrongRid: rdoc._id,
                            lastWrongRid: rdoc._id,
                            wrongAnswer: wrong.studentAnswer,
                            correctAnswer: wrong.correctAnswer,
                            errorReasons: [],
                            folders: [],
                            studentNote: '',
                            teacherNotes: [],
                            consolidation: emptyConsolidation(),
                            tagFamilies: meta.tagFamilies,
                            gespLevels: meta.gespLevels,
                            theoryTopic: meta.theoryTopic,
                            difficulty: meta.difficulty,
                            createdAt: now,
                            updatedAt: now,
                        },
                    },
                    { upsert: true },
                );
                continue;
            }

            if (existing.archived && !isStrictExam) continue;

            const { nextStatus, relapsed } = computeStatusAfterOwnAttempt(
                existing.status,
                false,
                isStrictExam,
            );
            const nextSource = pickHigherPriorityMistakeSource(existing.source, recSource);
            await mistakeColl().updateOne(
                { _id: existing._id },
                {
                    $set: {
                        status: nextStatus,
                        archived: false,
                        lastWrongRid: rdoc._id,
                        ...(!existing.firstWrongRid ? { firstWrongRid: rdoc._id } : {}),
                        lastStatus: STATUS.STATUS_WRONG_ANSWER,
                        wrongAnswer: wrong.studentAnswer,
                        correctAnswer: wrong.correctAnswer,
                        questionNumber: wrong.questionNumber,
                        questionPreview: wrong.preview,
                        ...(nextSource !== existing.source ? { source: nextSource } : {}),
                        tagFamilies: meta.tagFamilies,
                        gespLevels: meta.gespLevels,
                        theoryTopic: meta.theoryTopic,
                        difficulty: meta.difficulty,
                        updatedAt: now,
                    },
                    $inc: {
                        wrongCount: 1,
                        ...(relapsed ? { relapseCount: 1 } : {}),
                    },
                },
            );
        }

        for (const correctKey of extracted.correctKeys) {
            const mistakeKey = buildMistakeKey('objective', pid, correctKey);
            const existing = await mistakeColl().findOne({
                domainId,
                uid,
                mistakeKey,
                status: 'unmastered',
                archived: { $ne: true },
            });
            if (!existing) continue;

            const { nextStatus } = computeStatusAfterOwnAttempt(existing.status, true, isStrictExam);
            const needConsolidation = !(existing.consolidation?.pids?.length);
            const matchedPids = needConsolidation
                ? await safeMatchConsolidation(domainId, uid, pdoc, [pid])
                : [];

            await mistakeColl().updateOne(
                { _id: existing._id },
                {
                    $set: {
                        status: nextStatus,
                        fixAcRid: rdoc._id,
                        fixedAt: now,
                        updatedAt: now,
                        ...(needConsolidation && matchedPids.length
                            ? {
                                'consolidation.pids': matchedPids,
                                'consolidation.assignedBy': 'auto',
                                'consolidation.assignedAt': now,
                            }
                            : {}),
                    },
                },
            );
        }
        return;
    }

    // 编程题分支
    const mistakeKey = buildMistakeKey('code', pid);
    if (rdoc.status === STATUS.STATUS_ACCEPTED) {
        const existing = await mistakeColl().findOne({
            domainId,
            uid,
            mistakeKey,
            status: 'unmastered',
            archived: { $ne: true },
        });
        if (!existing) return;

        if (shouldCleanupSingleFailOnAc(existing)) {
            await mistakeColl().deleteOne({ _id: existing._id });
            return;
        }

        const { nextStatus } = computeStatusAfterOwnAttempt(existing.status, true, isStrictExam);
        const needConsolidation = !(existing.consolidation?.pids?.length);
        const matchedPids = needConsolidation
            ? await safeMatchConsolidation(domainId, uid, pdoc, [pid])
            : [];

        await mistakeColl().updateOne(
            { _id: existing._id },
            {
                $set: {
                    status: nextStatus,
                    fixAcRid: rdoc._id,
                    fixedAt: now,
                    updatedAt: now,
                    ...(needConsolidation && matchedPids.length
                        ? {
                            'consolidation.pids': matchedPids,
                            'consolidation.assignedBy': 'auto',
                            'consolidation.assignedAt': now,
                        }
                        : {}),
                },
            },
        );
        return;
    }

    if (!shouldAutoCaptureProgramming(rdoc, isStrictExam)) return;

    const recordLang = String(rdoc?.lang || '').trim();
    const existing = await mistakeColl().findOne({ domainId, uid, mistakeKey });
    if (!existing) {
        await mistakeColl().updateOne(
            { domainId, uid, mistakeKey },
            {
                $setOnInsert: {
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    mistakeKey,
                    kind: 'code',
                    pid,
                    source: recSource,
                    status: 'unmastered',
                    archived: false,
                    wrongCount: 1,
                    relapseCount: 0,
                    lastStatus: rdoc.status,
                    firstWrongRid: rdoc._id,
                    lastWrongRid: rdoc._id,
                    lastWrongLang: recordLang,
                    errorReasons: [],
                    folders: [],
                    studentNote: '',
                    teacherNotes: [],
                    consolidation: emptyConsolidation(),
                    tagFamilies: meta.tagFamilies,
                    gespLevels: meta.gespLevels,
                    theoryTopic: meta.theoryTopic,
                    difficulty: meta.difficulty,
                    createdAt: now,
                    updatedAt: now,
                },
            },
            { upsert: true },
        );
        return;
    }

    if (existing.archived && !isStrictExam) return;

    const { nextStatus, relapsed } = computeStatusAfterOwnAttempt(existing.status, false, isStrictExam);
    const nextSource = pickHigherPriorityMistakeSource(existing.source, recSource);
    await mistakeColl().updateOne(
        { _id: existing._id },
        {
            $set: {
                status: nextStatus,
                archived: false,
                lastWrongRid: rdoc._id,
                ...(!existing.firstWrongRid ? { firstWrongRid: rdoc._id } : {}),
                ...(recordLang ? { lastWrongLang: recordLang } : {}),
                lastStatus: rdoc.status,
                ...(nextSource !== existing.source ? { source: nextSource } : {}),
                tagFamilies: meta.tagFamilies,
                gespLevels: meta.gespLevels,
                theoryTopic: meta.theoryTopic,
                difficulty: meta.difficulty,
                updatedAt: now,
            },
            $inc: {
                wrongCount: 1,
                ...(relapsed ? { relapseCount: 1 } : {}),
            },
        },
    );
}

/**
 * 作业批改联动：
 * - revise：按题型收录/复发到错题本（source = 'homework'）；
 * - accepted：若是作品题活跃错题（art:<pid>），直接验收为 mastered。
 */
export async function handleHomeworkReviewed(payload: HomeworkReviewedPayload): Promise<void> {
    if (!payload || !payload.domainId) return;
    if (!Number.isSafeInteger(payload.uid) || payload.uid <= 0) return;
    if (!Number.isSafeInteger(payload.pid) || payload.pid <= 0) return;

    await ensureStudyIndexes();

    const { domainId, uid, pid, outcome } = payload;
    const now = new Date();
    const ridObj = toObjectId(payload.rid);

    if (outcome === 'accepted') {
        const artKey = buildMistakeKey('artwork', pid);
        await mistakeColl().updateOne(
            {
                domainId,
                uid,
                mistakeKey: artKey,
                archived: { $ne: true },
                status: { $ne: 'mastered' },
            },
            {
                $set: {
                    status: 'mastered',
                    verifiedAt: now,
                    updatedAt: now,
                },
            },
        );
        return;
    }

    if (outcome !== 'revise') return;

    const pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
    if (!pdoc) return;

    const kind = detectProblemKind(pdoc, Boolean(payload.isArtwork));
    const meta = extractProblemMeta(pdoc);

    // 理论试卷被作业批改退回时：从对应的错误提交记录拆出真实做错的小题，避免产生无小题空壳记录
    if (kind === 'objective' && ridObj) {
        const wrongRec = await RecordModel.coll.findOne({ domainId, _id: ridObj });
        const laterRecs = await RecordModel.coll
            .find({ domainId, uid, pid, _id: { $gt: ridObj } })
            .sort({ _id: 1 })
            .toArray();
        const resolvedObj = resolveObjectiveSubMistakeStates(
            pdoc,
            wrongRec,
            laterRecs.filter((r) => !INTERIM_JUDGE_STATUSES.has(r.status)),
        );
        if (resolvedObj.items.length > 0) {
            for (const entry of resolvedObj.items) {
                const subKey = entry.sub.answerKey;
                const subMistakeKey = buildMistakeKey('objective', pid, subKey);
                const fixAcRid = entry.fixAcRec ? entry.fixAcRec._id : undefined;
                const fixedAt = entry.fixAcRec
                    ? (entry.fixAcRec.judgeAt instanceof Date ? entry.fixAcRec.judgeAt : entry.fixAcRec._id.getTimestamp())
                    : undefined;
                const existingSub = await mistakeColl().findOne({ domainId, uid, mistakeKey: subMistakeKey });
                if (!existingSub) {
                    await mistakeColl().updateOne(
                        { domainId, uid, mistakeKey: subMistakeKey },
                        {
                            $setOnInsert: {
                                _id: new ObjectId(),
                                domainId,
                                uid,
                                mistakeKey: subMistakeKey,
                                kind: 'objective',
                                pid,
                                subKey,
                                questionNumber: entry.sub.questionNumber,
                                questionPreview: entry.sub.preview,
                                source: 'homework',
                                status: entry.status,
                                archived: false,
                                wrongCount: 1,
                                relapseCount: 0,
                                lastStatus: STATUS.STATUS_WRONG_ANSWER,
                                firstWrongRid: ridObj,
                                lastWrongRid: ridObj,
                                fixAcRid,
                                fixedAt,
                                wrongAnswer: entry.sub.studentAnswer,
                                correctAnswer: entry.sub.correctAnswer,
                                errorReasons: [],
                                folders: [],
                                studentNote: '',
                                teacherNotes: [],
                                consolidation: emptyConsolidation(),
                                tagFamilies: meta.tagFamilies,
                                gespLevels: meta.gespLevels,
                                theoryTopic: meta.theoryTopic,
                                difficulty: meta.difficulty,
                                createdAt: now,
                                updatedAt: fixedAt || now,
                            },
                        },
                        { upsert: true },
                    );
                } else {
                    await mistakeColl().updateOne(
                        { _id: existingSub._id },
                        {
                            $set: {
                                source: 'homework',
                                status: entry.status,
                                archived: false,
                                lastWrongRid: ridObj,
                                ...(fixAcRid ? { fixAcRid, fixedAt } : {}),
                                wrongAnswer: entry.sub.studentAnswer,
                                correctAnswer: entry.sub.correctAnswer,
                                updatedAt: now,
                            },
                        },
                    );
                }
            }
            // 移除历史可能遗留的无小题空壳占位条
            await mistakeColl().deleteOne({ domainId, uid, mistakeKey: buildMistakeKey('objective', pid), subKey: { $exists: false } });
            return;
        }
    }

    const mistakeKey = buildMistakeKey(kind, pid);
    const existing = await mistakeColl().findOne({ domainId, uid, mistakeKey });
    const hwCodeRec = (kind === 'code' && ridObj)
        ? await RecordModel.coll.findOne({ domainId, _id: ridObj }, { projection: { lang: 1 } })
        : null;
    const hwWrongLang = String(hwCodeRec?.lang || '').trim();

    if (!existing) {
        await mistakeColl().updateOne(
            { domainId, uid, mistakeKey },
            {
                $setOnInsert: {
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    mistakeKey,
                    kind,
                    pid,
                    source: 'homework',
                    status: 'unmastered',
                    archived: false,
                    wrongCount: 1,
                    relapseCount: 0,
                    firstWrongRid: ridObj,
                    lastWrongRid: ridObj,
                    ...(kind === 'code' && hwWrongLang ? { lastWrongLang: hwWrongLang } : {}),
                    errorReasons: [],
                    folders: [],
                    studentNote: '',
                    teacherNotes: [],
                    consolidation: emptyConsolidation(),
                    tagFamilies: meta.tagFamilies,
                    gespLevels: meta.gespLevels,
                    theoryTopic: meta.theoryTopic,
                    difficulty: meta.difficulty,
                    createdAt: now,
                    updatedAt: now,
                },
            },
            { upsert: true },
        );
        return;
    }

    const { relapsed } = computeStatusAfterOwnAttempt(existing.status, false, true);
    await mistakeColl().updateOne(
        { _id: existing._id },
        {
            $set: {
                kind,
                source: 'homework',
                status: 'unmastered',
                archived: false,
                ...(ridObj ? { lastWrongRid: ridObj } : {}),
                ...(!existing.firstWrongRid && ridObj ? { firstWrongRid: ridObj } : {}),
                ...(kind === 'code' && hwWrongLang ? { lastWrongLang: hwWrongLang } : {}),
                tagFamilies: meta.tagFamilies,
                gespLevels: meta.gespLevels,
                theoryTopic: meta.theoryTopic,
                difficulty: meta.difficulty,
                updatedAt: now,
            },
            $inc: {
                wrongCount: 1,
                ...(relapsed ? { relapseCount: 1 } : {}),
            },
        },
    );
}

/**
 * Scratch / 作品审核结果接入错题本闭环：
 * - rejected：自动收录或更新为 artwork 错题，附带老师审核评语，并匹配 1~2 道同模块巩固题；
 * - approved：推动原作品错题状态向前流转（未掌握→待巩固 / 巩固已完成→待验收或已掌握），
 *   同时若该作品本身是其他错题的巩固题，则同步标记巩固通过并流转至待验收。
 */
export async function recordScratchReviewOutcome(payload: ScratchReviewOutcomePayload): Promise<void> {
    if (!payload || !payload.domainId) return;
    if (!Number.isSafeInteger(payload.uid) || payload.uid <= 0) return;
    if (!Number.isSafeInteger(payload.pid) || payload.pid <= 0) return;
    if (payload.outcome !== 'approved' && payload.outcome !== 'rejected') return;

    await ensureStudyIndexes();

    const { domainId, uid, pid, outcome } = payload;
    const now = new Date();
    const noteText = String(payload.comment || '').trim();
    const teacherNoteEntry: TeacherNoteEntry | null = noteText
        ? { uid: Number.isSafeInteger(payload.reviewerUid) && (payload.reviewerUid || 0) > 0 ? Number(payload.reviewerUid) : 0, content: noteText, createdAt: now }
        : null;
    const mistakeKey = buildMistakeKey('artwork', pid);

    if (outcome === 'approved') {
        const existing = await mistakeColl().findOne({
            domainId,
            uid,
            mistakeKey,
            archived: { $ne: true },
        });
        if (existing && existing.status !== 'mastered') {
            const consPids = existing.consolidation?.pids || [];
            const passedPids = existing.consolidation?.passedPids || [];
            let nextStatus: MistakeStatus = existing.status;
            const $set: Record<string, any> = { updatedAt: now };

            if (passedPids.length > 0 && !(existing.status === 'consolidating' && existing.consolidation?.passedAt)) {
                nextStatus = existing.status === 'pending_review' ? 'mastered' : 'pending_review';
                if (!existing.fixedAt) $set.fixedAt = now;
                if (nextStatus === 'mastered') {
                    $set.verifiedAt = now;
                    if (payload.reviewerUid) $set.verifiedBy = payload.reviewerUid;
                }
            } else if (consPids.length > 0) {
                nextStatus = existing.status === 'unmastered' ? 'consolidating' : existing.status;
                if (!existing.fixedAt) $set.fixedAt = now;
            } else {
                const pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
                const matched = pdoc ? await safeMatchConsolidation(domainId, uid, pdoc, [pid]) : [];
                if (matched.length > 0) {
                    nextStatus = 'consolidating';
                    $set.fixedAt = existing.fixedAt || now;
                    $set['consolidation.pids'] = matched;
                    $set['consolidation.assignedBy'] = 'auto';
                    $set['consolidation.assignedAt'] = now;
                } else {
                    nextStatus = existing.status === 'pending_review' ? 'mastered' : 'pending_review';
                    if (!existing.fixedAt) $set.fixedAt = now;
                    if (nextStatus === 'mastered') {
                        $set.verifiedAt = now;
                        if (payload.reviewerUid) $set.verifiedBy = payload.reviewerUid;
                    }
                }
            }
            $set.status = nextStatus;

            await mistakeColl().updateOne(
                { _id: existing._id },
                {
                    $set,
                    ...(teacherNoteEntry ? { $push: { teacherNotes: teacherNoteEntry } } : {}),
                },
            );
        }

        // 若该作品题恰好是该生其他错题的巩固题，同步标记巩固通过并推进至待验收
        const parentMistakes = await mistakeColl().find({
            domainId,
            uid,
            archived: { $ne: true },
            'consolidation.pids': pid,
        }).toArray();
        for (const parent of parentMistakes) {
            const transition = computeStatusAfterConsolidationAttempt(parent.status, true);
            await mistakeColl().updateOne(
                { _id: parent._id, status: parent.status, 'consolidation.pids': pid },
                {
                    $addToSet: { 'consolidation.passedPids': pid },
                    $set: {
                        ...(transition.passed ? { 'consolidation.passedAt': now } : {}),
                        updatedAt: now,
                    },
                },
            );
            if (transition.passed && transition.nextStatus === 'pending_review' && parent.status !== 'pending_review') {
                await queueClassifiedMistakeForReview(domainId, parent._id, uid);
            }
        }
        return;
    }

    // outcome === 'rejected'
    const pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
    if (!pdoc) return;
    const meta = extractProblemMeta(pdoc);
    const source = payload.source === 'homework' ? 'homework' : 'auto_fail';
    const existing = await mistakeColl().findOne({ domainId, uid, mistakeKey });

    const needMatch = !(existing?.consolidation?.pids?.length);
    const matched = needMatch ? await safeMatchConsolidation(domainId, uid, pdoc, [pid]) : [];

    if (!existing) {
        const consolidation = emptyConsolidation();
        if (matched.length) {
            consolidation.pids = matched;
            consolidation.assignedBy = 'auto';
            consolidation.assignedAt = now;
        }
        await mistakeColl().updateOne(
            { domainId, uid, mistakeKey },
            {
                $setOnInsert: {
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    mistakeKey,
                    kind: 'artwork',
                    pid,
                    source,
                    status: 'unmastered',
                    archived: false,
                    wrongCount: 1,
                    relapseCount: 0,
                    errorReasons: [],
                    folders: [],
                    studentNote: '',
                    teacherNotes: teacherNoteEntry ? [teacherNoteEntry] : [],
                    consolidation,
                    tagFamilies: meta.tagFamilies,
                    gespLevels: meta.gespLevels,
                    theoryTopic: meta.theoryTopic,
                    difficulty: meta.difficulty,
                    createdAt: now,
                    updatedAt: now,
                },
            },
            { upsert: true },
        );
        return;
    }

    const { relapsed } = computeStatusAfterOwnAttempt(existing.status, false, true);
    await mistakeColl().updateOne(
        { _id: existing._id },
        {
            $set: {
                kind: 'artwork',
                source,
                status: 'unmastered',
                archived: false,
                ...(matched.length
                    ? {
                        'consolidation.pids': matched,
                        'consolidation.assignedBy': 'auto',
                        'consolidation.assignedAt': now,
                    }
                    : {}),
                tagFamilies: meta.tagFamilies,
                gespLevels: meta.gespLevels,
                theoryTopic: meta.theoryTopic,
                difficulty: meta.difficulty,
                updatedAt: now,
            },
            $inc: {
                wrongCount: 1,
                ...(relapsed ? { relapseCount: 1 } : {}),
            },
            ...(teacherNoteEntry ? { $push: { teacherNotes: teacherNoteEntry } } : {}),
        },
    );
}

/** 手动加入、归档或恢复错题（支持按 mistakeId / mistakeKey 精确操作理论小题）。 */
export async function toggleManualMistake(
    domainId: string,
    uid: number,
    pid: number,
    opts?: { id?: ObjectId; mistakeKey?: string; rid?: ObjectId; subKey?: string; action?: 'add' | 'archive' | 'restore' },
): Promise<{ action: 'added' | 'archived' | 'restored'; mistake: StudyMistakeDoc | null }> {
    await ensureStudyIndexes();

    const now = new Date();
    let existing: StudyMistakeDoc | null = null;
    if (opts?.id) {
        existing = await mistakeColl().findOne({ _id: opts.id, domainId, uid });
    } else if (opts?.mistakeKey) {
        existing = await mistakeColl().findOne({ domainId, uid, mistakeKey: opts.mistakeKey });
    }

    if (existing && (opts?.action === 'archive' || opts?.action === 'restore' || !opts?.action)) {
        const nextArchived = opts?.action === 'archive'
            ? true
            : opts?.action === 'restore'
                ? false
                : !existing.archived;
        await mistakeColl().updateOne(
            { _id: existing._id },
            { $set: { archived: nextArchived, updatedAt: now } },
        );
        return {
            action: nextArchived ? 'archived' : 'restored',
            mistake: { ...existing, archived: nextArchived, updatedAt: now },
        };
    }

    const pdoc = await ProblemModel.get(domainId, pid, ProblemModel.PROJECTION_PUBLIC, true);
    if (!pdoc) throw new NotFoundError('Problem');

    const kind = detectProblemKind(pdoc);
    const subKey = kind === 'objective' && opts?.subKey ? String(opts.subKey).trim() : undefined;
    const mistakeKey = opts?.mistakeKey || buildMistakeKey(kind, pid, subKey);
    existing = existing || await mistakeColl().findOne({ domainId, uid, mistakeKey });

    if (opts?.action === 'archive') {
        if (existing) {
            await mistakeColl().updateOne(
                { _id: existing._id },
                { $set: { archived: true, updatedAt: now } },
            );
            return { action: 'archived', mistake: { ...existing, archived: true, updatedAt: now } };
        }
        return { action: 'archived', mistake: null };
    }

    if (opts?.action === 'restore') {
        if (existing) {
            await mistakeColl().updateOne(
                { _id: existing._id },
                { $set: { archived: false, updatedAt: now } },
            );
            return { action: 'restored', mistake: { ...existing, archived: false, updatedAt: now } };
        }
    }

    if (!opts?.action && existing) {
        if (!existing.archived) {
            await mistakeColl().updateOne(
                { _id: existing._id },
                { $set: { archived: true, updatedAt: now } },
            );
            return { action: 'archived', mistake: { ...existing, archived: true, updatedAt: now } };
        }
        await mistakeColl().updateOne(
            { _id: existing._id },
            { $set: { archived: false, updatedAt: now } },
        );
        return { action: 'restored', mistake: { ...existing, archived: false, updatedAt: now } };
    }

    if (existing) {
        await mistakeColl().updateOne(
            { _id: existing._id },
            { $set: { archived: false, updatedAt: now } },
        );
        return { action: 'restored', mistake: { ...existing, archived: false, updatedAt: now } };
    }

    const meta = extractProblemMeta(pdoc);
    const rdoc = opts?.rid ? await RecordModel.get(domainId, opts.rid) : null;
    const isWrongRecord = !!rdoc && rdoc.status !== STATUS.STATUS_ACCEPTED;
    const isAcRecord = !!rdoc && rdoc.status === STATUS.STATUS_ACCEPTED;
    const newDoc: StudyMistakeDoc = {
        _id: new ObjectId(),
        domainId,
        uid,
        mistakeKey,
        kind,
        pid,
        ...(subKey ? { subKey } : {}),
        source: 'manual',
        status: isAcRecord ? 'consolidating' : 'unmastered',
        archived: false,
        wrongCount: isWrongRecord ? 1 : 0,
        relapseCount: 0,
        ...(typeof rdoc?.status === 'number' ? { lastStatus: rdoc.status } : {}),
        ...(isWrongRecord && opts?.rid ? { firstWrongRid: opts.rid, lastWrongRid: opts.rid } : {}),
        ...(isAcRecord && opts?.rid ? { fixAcRid: opts.rid, fixedAt: rdoc.judgeAt || rdoc._id.getTimestamp() } : {}),
        ...(kind === 'code' && isWrongRecord && opts?.rid ? { lastWrongLang: String(rdoc?.lang || '').trim() } : {}),
        errorReasons: [],
        folders: [],
        studentNote: '',
        teacherNotes: [],
        consolidation: emptyConsolidation(),
        tagFamilies: meta.tagFamilies,
        gespLevels: meta.gespLevels,
        theoryTopic: meta.theoryTopic,
        difficulty: meta.difficulty,
        createdAt: now,
        updatedAt: now,
    };
    await mistakeColl().insertOne(newDoc);
    return { action: 'added', mistake: newDoc };
}

/** 批量移出（归档）或恢复指定学生的多条错题（常用于理论试卷一键全部移出/恢复）。 */
export async function batchToggleMistakeArchive(
    domainId: string,
    uid: number,
    mistakeIds: ObjectId[],
    action: 'archive' | 'restore',
): Promise<{ modifiedCount: number; matchedCount: number }> {
    if (!mistakeIds.length) return { modifiedCount: 0, matchedCount: 0 };
    await ensureStudyIndexes();
    const now = new Date();
    const nextArchived = action === 'archive';
    const res = await mistakeColl().updateMany(
        {
            domainId,
            uid,
            _id: { $in: mistakeIds },
        },
        {
            $set: { archived: nextArchived, updatedAt: now },
        },
    );
    return {
        modifiedCount: res.modifiedCount,
        matchedCount: res.matchedCount,
    };
}

/** 学生保存自己的错因标签、自定义文件夹与复盘笔记。 */
async function queueClassifiedMistakeForReview(domainId: string, mistakeId: ObjectId, uid: number) {
    const doc = await mistakeColl().findOneAndUpdate(
        {
            _id: mistakeId, domainId, uid, status: 'consolidating', archived: { $ne: true },
            'consolidation.passedAt': { $exists: true },
            'errorReasons.0': { $exists: true },
        },
        { $set: { status: 'pending_review', updatedAt: new Date() } },
        { returnDocument: 'after' },
    );
    if (doc) scheduleNotifyTeachersPendingReview({
        domainId,
        studentUid: uid,
        mistakeId,
        pid: doc.pid,
        questionNumber: doc.questionNumber,
        subKey: doc.subKey,
        consolidationPid: doc.consolidation?.passedPids?.[0],
    });
}

export async function updateStudentAnnotation(
    domainId: string,
    mistakeId: ObjectId,
    uid: number,
    data: { errorReasons: unknown; folders: unknown; studentNote?: string },
): Promise<boolean> {
    const errorReasons = sanitizeErrorReasons(data.errorReasons);
    const folders = sanitizeFolders(data.folders);
    const now = new Date();
    const res = await mistakeColl().updateOne(
        {
            _id: mistakeId, domainId, uid,
            ...(!errorReasons.length ? {
                $nor: [{ status: 'consolidating', 'consolidation.passedAt': { $exists: true } }],
            } : {}),
        },
        {
            $set: {
                errorReasons,
                folders,
                ...(data.studentNote !== undefined ? {
                    studentNote: data.studentNote.trim().slice(0, 5000),
                    studentNoteAt: now,
                } : {}),
                updatedAt: now,
            },
        },
    );
    if (!res.matchedCount && !errorReasons.length) {
        const awaiting = await mistakeColl().findOne({
            _id: mistakeId, domainId, uid, status: 'consolidating',
            'consolidation.passedAt': { $exists: true },
        });
        if (awaiting) throw new ValidationError('errorReasons', null, '请选择至少一个错因标签');
    }
    if (res.matchedCount && errorReasons.length) await queueClassifiedMistakeForReview(domainId, mistakeId, uid);
    return res.matchedCount > 0;
}

/** 教师追加单条指导批注。 */
export async function addTeacherNote(
    domainId: string,
    mistakeId: ObjectId,
    teacherUid: number,
    content: string,
): Promise<boolean> {
    const trimmed = String(content ?? '').trim().slice(0, 2000);
    if (!trimmed) throw new ValidationError('content', null, '批注内容不能为空');
    const now = new Date();
    const res = await mistakeColl().updateOne(
        { _id: mistakeId, domainId },
        {
            $push: {
                teacherNotes: {
                    uid: teacherUid,
                    content: trimmed,
                    createdAt: now,
                },
            },
            $set: { updatedAt: now },
        },
    );
    return res.matchedCount > 0;
}

/** 刷新或由教师指定同考点迁移巩固题。 */
export async function updateConsolidationPids(
    domainId: string,
    mistakeId: ObjectId,
    mode: 'refresh' | 'custom',
    rawPids?: string,
    actorIsTeacher = false,
): Promise<{ pids: number[]; exhausted?: boolean; poolSize?: number }> {
    const doc = await mistakeColl().findOne({ _id: mistakeId, domainId });
    if (!doc) throw new NotFoundError('Mistake');

    const now = new Date();
    let pids: number[] = [];
    let nextSeenPids: number[] | null = null;
    let exhausted = false;
    let poolSize = 0;

    if (mode === 'custom') {
        pids = await resolveProblemTokens(domainId, rawPids || '', doc.pid);
        if (!pids.length) {
            throw new ValidationError('pids', null, '未找到有效题号，请检查后重试（例如 P1001 或 1001）');
        }
    } else {
        const pdoc = await ProblemModel.get(domainId, doc.pid, ProblemModel.PROJECTION_PUBLIC, true);
        if (!pdoc) throw new NotFoundError('Problem');
        const prevPids = doc.consolidation?.pids || [];
        const existingSeenPids = doc.consolidation?.seenPids || [];
        const meta = extractProblemMeta(pdoc);
        const primaryPlan = await db.collection(STUDY_PLAN_COLL).findOne(
            { domainId, uid: doc.uid, active: true },
            { sort: { isPrimary: -1, updatedAt: -1 }, projection: { examTrack: 1, examLevel: 1 } },
        ).catch(() => null);

        const batch = await matchConsolidationBatch(domainId, doc.uid, pdoc, meta, {
            limit: MIGRATION_TARGET_COUNT,
            excludePids: [doc.pid],
            prevPids,
            seenPids: existingSeenPids,
            targetExamTrack: primaryPlan?.examTrack,
            targetExamLevel: primaryPlan?.examLevel,
            questionPreview: doc.questionPreview,
            theoryTopic: doc.theoryTopic,
        });
        pids = batch.pids;
        nextSeenPids = batch.nextSeenPids;
        exhausted = batch.exhausted;
        poolSize = batch.poolSize;
    }

    await mistakeColl().updateOne(
        { _id: doc._id },
        {
            $set: {
                'consolidation.pids': pids,
                ...(nextSeenPids ? { 'consolidation.seenPids': nextSeenPids } : {}),
                'consolidation.assignedBy': actorIsTeacher && mode === 'custom' ? 'teacher' : 'auto',
                'consolidation.assignedAt': now,
                updatedAt: now,
            },
        },
    );
    return { pids, exhausted, poolSize };
}

/** 教师验收错题掌握状态（确认掌握 / 退回重新巩固）。 */
export async function verifyMistakeMastery(
    domainId: string,
    mistakeId: ObjectId,
    teacherUid: number,
    decision: 'confirm' | 'reject',
    opts?: { note?: string; customPids?: string },
): Promise<{ status: MistakeStatus }> {
    const doc = await mistakeColl().findOne({ _id: mistakeId, domainId });
    if (!doc) throw new NotFoundError('Mistake');

    const now = new Date();
    const trimmedNote = String(opts?.note ?? '').trim().slice(0, 2000);
    const pushClause = trimmedNote
        ? { teacherNotes: { uid: teacherUid, content: trimmedNote, createdAt: now } }
        : undefined;

    if (decision === 'confirm') {
        await mistakeColl().updateOne(
            { _id: doc._id },
            {
                $set: {
                    status: 'mastered',
                    verifiedBy: teacherUid,
                    verifiedAt: now,
                    updatedAt: now,
                },
                ...(pushClause ? { $push: pushClause } : {}),
            },
        );
        return { status: 'mastered' };
    }

    // reject：退回待巩固并刷新或替换为新指定巩固题
    let nextPids: number[] = [];
    if (opts?.customPids?.trim()) {
        nextPids = await resolveProblemTokens(domainId, opts.customPids, doc.pid);
        if (!nextPids.length) {
            throw new ValidationError('customPids', null, '指定的巩固题号无效，请检查后重试');
        }
    } else {
        const pdoc = await ProblemModel.get(domainId, doc.pid, ProblemModel.PROJECTION_PUBLIC, true);
        if (pdoc) {
            const prevPids = doc.consolidation?.pids || [];
            nextPids = await safeMatchConsolidation(domainId, doc.uid, pdoc, [doc.pid, ...prevPids]);
            if (!nextPids.length) {
                nextPids = await safeMatchConsolidation(domainId, doc.uid, pdoc, [doc.pid]);
            }
        }
        if (!nextPids.length) nextPids = doc.consolidation?.pids || [];
    }

    await mistakeColl().updateOne(
        { _id: doc._id },
        {
            $set: {
                status: 'consolidating',
                'consolidation.pids': nextPids,
                'consolidation.assignedBy': opts?.customPids?.trim() ? 'teacher' : 'auto',
                'consolidation.passedPids': [],
                'consolidation.passedRids': [],
                'consolidation.assignedAt': now,
                updatedAt: now,
            },
            $unset: {
                verifiedBy: 1,
                verifiedAt: 1,
                'consolidation.passedAt': 1,
            },
            ...(pushClause ? { $push: pushClause } : {}),
        },
    );
    return { status: 'consolidating' };
}

/** 批量验收同一理论试卷的多道待验收错题。 */
export async function verifyMistakeBatch(
    domainId: string,
    mistakeIds: ObjectId[],
    teacherUid: number,
    decision: 'confirm' | 'reject',
    opts?: { note?: string },
): Promise<{ count: number }> {
    if (!mistakeIds.length) return { count: 0 };
    if (decision === 'confirm') {
        const now = new Date();
        const trimmedNote = String(opts?.note ?? '').trim().slice(0, 2000);
        const pushClause = trimmedNote
            ? { teacherNotes: { uid: teacherUid, content: trimmedNote, createdAt: now } }
            : undefined;
        const res = await mistakeColl().updateMany(
            { domainId, _id: { $in: mistakeIds } },
            {
                $set: {
                    status: 'mastered',
                    verifiedBy: teacherUid,
                    verifiedAt: now,
                    updatedAt: now,
                },
                ...(pushClause ? { $push: pushClause } : {}),
            },
        );
        return { count: res.modifiedCount };
    }
    let count = 0;
    for (const id of mistakeIds) {
        await verifyMistakeMastery(domainId, id, teacherUid, 'reject', { note: opts?.note });
        count += 1;
    }
    return { count };
}

/** 按 ID 列表批量获取错题原始文档。 */
export async function getMistakeDocsByIds(domainId: string, mistakeIds: ObjectId[]): Promise<StudyMistakeDoc[]> {
    if (!mistakeIds.length) return [];
    await ensureStudyIndexes();
    return mistakeColl().find({ domainId, _id: { $in: mistakeIds } }).toArray();
}

/** 按 ID 获取单条错题原始文档。 */
export async function getMistakeDoc(domainId: string, mistakeId: ObjectId): Promise<StudyMistakeDoc | null> {
    await ensureStudyIndexes();
    return mistakeColl().findOne({ _id: mistakeId, domainId });
}

function buildMistakeCardView(
    doc: StudyMistakeDoc,
    pdict: Record<number, any>,
    handler: UrlBuilder,
    uidQuery: string,
    recordLangOverride?: string,
): MistakeCardView {
    const pdoc = pdict[doc.pid];
    const statusMeta = MISTAKE_STATUS_META[doc.status] || MISTAKE_STATUS_META.unmastered;
    const consPids = doc.consolidation?.pids || [];
    const passedSet = new Set(doc.consolidation?.passedPids || []);
    const primaryConsPid = consPids.find((p) => !passedSet.has(p)) ?? consPids[0];
    const primaryConsPdoc = primaryConsPid ? pdict[primaryConsPid] : null;

    const difficulty = Number(doc.difficulty ?? pdoc?.difficulty ?? 0) || 0;
    const languageTrack = resolveMistakeLanguageTrack(pdoc, doc.kind, recordLangOverride ?? doc.lastWrongLang);
    const languageLabel = languageTrackLabel(languageTrack);
    const lastVerdictLabel = typeof doc.lastStatus === 'number'
        ? recordStatusLabel(doc.lastStatus)
        : (doc.kind === 'artwork' ? '待修改' : doc.kind === 'objective' ? '作答有误' : '—');
    const lastVerdictTone = typeof doc.lastStatus === 'number'
        ? recordStatusTone(doc.lastStatus)
        : (doc.kind === 'artwork' ? 'wrong' : '');

    const problemSlug = pdoc?.pid || doc.pid;
    const problemTitle = pdoc?.title || `题目 #${doc.pid}`;

    return {
        id: doc._id.toHexString(),
        mistakeKey: doc.mistakeKey,
        kind: doc.kind,
        kindLabel: MISTAKE_KIND_LABELS[doc.kind] || doc.kind,
        languageTrack,
        languageLabel,
        pid: doc.pid,
        problemSlug,
        problemTitle,
        problemDisplayTitle: formatCleanProblemTitle(problemSlug, problemTitle),
        problemUrl: handler.url('problem_detail', { pid: problemSlug }),
        detailUrl: `${handler.url('dtoj_study_mistake_detail', { id: doc._id.toHexString() })}${uidQuery}`,
        subKey: doc.subKey || '',
        questionNumber: doc.questionNumber || 0,
        questionPreview: formatCleanQuestionPreview(doc.questionPreview, doc.questionNumber),
        source: doc.source,
        sourceLabel: MISTAKE_SOURCE_LABELS[doc.source] || doc.source,
        status: doc.status,
        statusLabel: statusMeta.label,
        statusTone: statusMeta.tone,
        statusStep: statusMeta.step,
        wrongCount: doc.wrongCount || 1,
        relapseCount: doc.relapseCount || 0,
        lastVerdictLabel,
        lastVerdictTone,
        difficulty,
        difficultyText: formatProblemDifficultyText(difficulty, languageTrack),
        tagFamilies: (doc.tagFamilies || [])
            .filter((id) => id && !isNoiseKnowledgeTag(id))
            .map((id) => ({ id, label: tagFamilyLabel(id) })),
        gespLevels: (() => {
            const codes = new Set<string>();
            for (const lv of Array.isArray(doc.gespLevels) ? doc.gespLevels : []) {
                const c = normalizeGespLevelCode(lv);
                if (c) codes.add(c);
            }
            if (!codes.size) {
                for (const t of Array.isArray(pdoc?.tag) ? pdoc.tag : []) {
                    const c = normalizeGespLevelCode(t) || chapterGespLevel(String(t || ''));
                    if (c) codes.add(c);
                }
                for (const c of extractGespLevelsFromText(problemTitle)) codes.add(c);
            }
            return [...codes].map((c) => gespLevelLabel(c) || c).filter(Boolean);
        })(),
        theoryTopic: doc.theoryTopic || '',
        ...(() => {
            if (doc.kind === 'objective') return {};
            const pdocTags: string[] = Array.isArray(pdoc?.tag) ? pdoc.tag.map((t: unknown) => String(t ?? '').trim()).filter(Boolean) : [];
            const hitTag = pdocTags.find((t) => Boolean(chapterGespLevel(t)));
            if (hitTag) {
                return { roadmapChapter: hitTag, roadmapGespLevel: chapterGespLevel(hitTag) || '' };
            }
            return {};
        })(),
        errorReasons: (doc.errorReasons || []).map((k) => ERROR_REASON_MAP[k]).filter(Boolean),
        folders: Array.isArray(doc.folders) ? doc.folders : [],
        studentNoteExcerpt: (doc.studentNote || '').replace(/\s+/g, ' ').trim().slice(0, 90),
        hasStudentNote: Boolean((doc.studentNote || '').trim()),
        teacherNoteCount: (doc.teacherNotes || []).length,
        consolidationTotal: consPids.length,
        consolidationPassed: passedSet.size,
        primaryConsolidationUrl: primaryConsPid
            ? handler.url('problem_detail', { pid: primaryConsPdoc?.pid || primaryConsPid })
            : '',
        primaryConsolidationTitle: primaryConsPid
            ? (primaryConsPdoc?.title || `题目 #${primaryConsPid}`)
            : '',
        updatedAtText: formatStudyDateTime(doc.updatedAt),
        createdAtText: formatStudyDateTime(doc.createdAt),
        archived: Boolean(doc.archived),
    };
}

/**
 * 轻量校准存量「未掌握」编程错题：
 * 若某错题的 lastWrongRid 为非 AC 记录，且学生在其之后已有更新的 AC 提交，
 * 则自动推进为「待巩固（consolidating）」并记录 fixAcRid/fixedAt，避免已订正题目长期卡在未掌握。
 */
async function reconcileUnmasteredCodeMistakes(
    domainId: string,
    uid: number,
    docs: StudyMistakeDoc[],
): Promise<void> {
    const candidates = docs.filter(
        (d) => !d.archived && d.kind === 'code' && d.status === 'unmastered' && d.lastWrongRid instanceof ObjectId,
    );
    if (!candidates.length) return;

    const pids = [...new Set(candidates.map((d) => d.pid).filter((p) => Number.isSafeInteger(p) && p > 0))];
    const wrongRids = candidates.map((d) => d.lastWrongRid!).filter(Boolean);
    if (!pids.length || !wrongRids.length) return;

    const minWrongRid = wrongRids.reduce((min, cur) => (cur.toHexString() < min.toHexString() ? cur : min));

    const [wrongRecs, acRecs] = await Promise.all([
        RecordModel.coll
            .find({ domainId, _id: { $in: wrongRids } })
            .project<{ _id: ObjectId; status: number }>({ _id: 1, status: 1 })
            .toArray(),
        RecordModel.coll
            .find({
                domainId,
                uid,
                pid: { $in: pids },
                status: STATUS.STATUS_ACCEPTED,
                _id: { $gt: minWrongRid },
            })
            .sort({ _id: 1 })
            .project<{ _id: ObjectId; pid: number; status: number; judgeAt?: Date }>({ _id: 1, pid: 1, status: 1, judgeAt: 1 })
            .toArray(),
    ]);

    if (!acRecs.length) return;

    const wrongStatusByHex = new Map<string, number>(wrongRecs.map((r) => [r._id.toHexString(), r.status]));
    const acByPid = new Map<number, Array<{ _id: ObjectId; pid: number; status: number; judgeAt?: Date }>>();
    for (const r of acRecs) {
        const list = acByPid.get(r.pid);
        if (list) list.push(r);
        else acByPid.set(r.pid, [r]);
    }

    const now = new Date();
    for (const doc of candidates) {
        const wrongHex = doc.lastWrongRid!.toHexString();
        const wrongStatus = wrongStatusByHex.get(wrongHex) ?? doc.lastStatus;
        const fixAc = findLaterFixAcRecord(wrongHex, wrongStatus, acByPid.get(doc.pid) || []);
        if (!fixAc) continue;

        const fixedAt = fixAc.judgeAt instanceof Date ? fixAc.judgeAt : fixAc._id.getTimestamp();
        const updateSet: Record<string, unknown> = {
            status: 'consolidating',
            fixAcRid: fixAc._id,
            fixedAt,
            updatedAt: now,
        };

        doc.status = 'consolidating';
        doc.fixAcRid = fixAc._id;
        doc.fixedAt = fixedAt;
        doc.updatedAt = now;

        if (!doc.consolidation?.pids?.length) {
            const pdoc = await ProblemModel.get(domainId, doc.pid, ProblemModel.PROJECTION_PUBLIC, true).catch(() => null);
            if (pdoc) {
                const matched = await safeMatchConsolidation(domainId, uid, pdoc, [doc.pid]);
                if (matched.length) {
                    updateSet['consolidation.pids'] = matched;
                    updateSet['consolidation.assignedBy'] = 'auto';
                    updateSet['consolidation.assignedAt'] = now;
                    doc.consolidation = {
                        ...(doc.consolidation || emptyConsolidation()),
                        pids: matched,
                        assignedBy: 'auto',
                        assignedAt: now,
                    };
                }
            }
        }

        await mistakeColl().updateOne({ _id: doc._id, domainId, status: 'unmastered' }, { $set: updateSet }).catch(() => undefined);
    }
}

/**
 * 轻量校准存量理论试卷错题（两类）：
 * 1. 无 subKey 的历史整卷空壳占位条（如作业退回产生的 p:<pid>）：从 lastWrongRid 拆出真实做错的小题，
 *    结合后续提交判定「未掌握/待巩固」，写入真实小题并清理空壳；
 * 2. 带有 subKey 但仍停留在「未掌握」的理论小题：若后续已有整卷 AC 或该小题已答对，自动推进为「待巩固」。
 */
async function reconcileObjectiveMistakes(
    domainId: string,
    uid: number,
    docs: StudyMistakeDoc[],
): Promise<void> {
    const shellDocs = docs.filter(
        (d) => !d.archived && d.kind === 'objective' && !d.subKey && d.lastWrongRid instanceof ObjectId,
    );
    const unmasteredSubDocs = docs.filter(
        (d) => !d.archived && d.kind === 'objective' && Boolean(d.subKey) && d.status === 'unmastered' && d.lastWrongRid instanceof ObjectId,
    );
    if (!shellDocs.length && !unmasteredSubDocs.length) return;

    const involvedPids = [...new Set(
        [...shellDocs, ...unmasteredSubDocs]
            .map((d) => d.pid)
            .filter((p) => Number.isSafeInteger(p) && p > 0),
    )];
    const allWrongRids = [...shellDocs, ...unmasteredSubDocs].map((d) => d.lastWrongRid!).filter(Boolean);
    if (!involvedPids.length || !allWrongRids.length) return;

    const minWrongRid = allWrongRids.reduce((min, cur) => (cur.toHexString() < min.toHexString() ? cur : min));

    // 必须用 ProblemModel.getMulti + 显式 projection 保留 raw config（answers）
    const [pdocsRaw, allRecs] = await Promise.all([
        ProblemModel.getMulti(
            domainId,
            { docId: { $in: involvedPids } },
            [...ProblemModel.PROJECTION_PUBLIC, 'config'] as any,
        ).toArray(),
        RecordModel.coll
            .find({
                domainId,
                uid,
                pid: { $in: involvedPids },
                _id: { $gte: minWrongRid },
            })
            .sort({ _id: 1 })
            .project({ _id: 1, pid: 1, status: 1, code: 1, testCases: 1, judgeAt: 1 })
            .toArray(),
    ]);

    const pdocByPid = new Map<number, any>(pdocsRaw.map((p: any) => [Number(p.docId), p]));
    const recsByPid = new Map<number, any[]>();
    for (const r of allRecs) {
        if (INTERIM_JUDGE_STATUSES.has(r.status)) continue;
        const pid = Number(r.pid);
        const list = recsByPid.get(pid);
        if (list) list.push(r);
        else recsByPid.set(pid, [r]);
    }

    const now = new Date();
    const existingKeys = new Set<string>(docs.map((d) => d.mistakeKey));
    const removedShellIds = new Set<string>();
    const newlyInserted: StudyMistakeDoc[] = [];

    // 1. 升级无小题整卷空壳占位条为真实错题小题
    for (const shell of shellDocs) {
        const pdoc = pdocByPid.get(shell.pid);
        if (!pdoc) continue;
        const wrongHex = shell.lastWrongRid!.toHexString();
        const pidRecs = recsByPid.get(shell.pid) || [];
        const wrongRec = pidRecs.find((r) => r._id.toHexString() === wrongHex);
        const laterRecs = pidRecs.filter((r) => r._id.toHexString() > wrongHex);
        const resolved = resolveObjectiveSubMistakeStates(pdoc, wrongRec, laterRecs);

        if (resolved.items.length > 0) {
            const metaInfo = extractProblemMeta(pdoc);
            const batchInsert: StudyMistakeDoc[] = [];
            for (const entry of resolved.items) {
                const subKey = entry.sub.answerKey;
                const subMistakeKey = buildMistakeKey('objective', shell.pid, subKey);
                if (existingKeys.has(subMistakeKey)) continue;
                existingKeys.add(subMistakeKey);

                const fixAcRid = entry.fixAcRec ? entry.fixAcRec._id : undefined;
                const fixedAt = entry.fixAcRec
                    ? (entry.fixAcRec.judgeAt instanceof Date ? entry.fixAcRec.judgeAt : entry.fixAcRec._id.getTimestamp())
                    : undefined;

                batchInsert.push({
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    mistakeKey: subMistakeKey,
                    kind: 'objective',
                    pid: shell.pid,
                    subKey,
                    questionNumber: entry.sub.questionNumber,
                    questionPreview: entry.sub.preview,
                    source: shell.source,
                    status: entry.status,
                    archived: false,
                    wrongCount: shell.wrongCount || 1,
                    relapseCount: shell.relapseCount || 0,
                    lastStatus: STATUS.STATUS_WRONG_ANSWER,
                    firstWrongRid: shell.firstWrongRid || shell.lastWrongRid,
                    lastWrongRid: shell.lastWrongRid,
                    fixAcRid,
                    fixedAt,
                    wrongAnswer: entry.sub.studentAnswer,
                    correctAnswer: entry.sub.correctAnswer,
                    errorReasons: shell.errorReasons || [],
                    folders: shell.folders || [],
                    studentNote: shell.studentNote || '',
                    teacherNotes: shell.teacherNotes || [],
                    consolidation: emptyConsolidation(),
                    tagFamilies: metaInfo.tagFamilies.length ? metaInfo.tagFamilies : shell.tagFamilies,
                    gespLevels: metaInfo.gespLevels.length ? metaInfo.gespLevels : shell.gespLevels,
                    theoryTopic: metaInfo.theoryTopic || shell.theoryTopic,
                    difficulty: metaInfo.difficulty || shell.difficulty,
                    createdAt: shell.createdAt || now,
                    updatedAt: fixedAt || shell.updatedAt || now,
                });
            }

            if (batchInsert.length > 0) {
                try {
                    await mistakeColl().insertMany(batchInsert, { ordered: false });
                } catch (err: any) {
                    if (err?.code !== 11000 && err?.name !== 'MongoBulkWriteError') throw err;
                }
                newlyInserted.push(...batchInsert);
            }
            await mistakeColl().deleteOne({ _id: shell._id, domainId }).catch(() => undefined);
            removedShellIds.add(shell._id.toHexString());
        } else if (shell.status === 'unmastered' && resolved.wholePaperFixedBy) {
            const fixedAt = resolved.wholePaperFixedBy.judgeAt instanceof Date
                ? resolved.wholePaperFixedBy.judgeAt
                : resolved.wholePaperFixedBy._id.getTimestamp();
            shell.status = 'consolidating';
            shell.fixAcRid = resolved.wholePaperFixedBy._id;
            shell.fixedAt = fixedAt;
            shell.updatedAt = now;
            await mistakeColl().updateOne(
                { _id: shell._id, domainId, status: 'unmastered' },
                { $set: { status: 'consolidating', fixAcRid: resolved.wholePaperFixedBy._id, fixedAt, updatedAt: now } },
            ).catch(() => undefined);
        }
    }

    // 2. 校准带 subKey 的存量未掌握理论小题（若后续整卷 AC 或该小题已答对，自动推进为待巩固）
    for (const subDoc of unmasteredSubDocs) {
        const pdoc = pdocByPid.get(subDoc.pid);
        const wrongHex = subDoc.lastWrongRid!.toHexString();
        const laterRecs = (recsByPid.get(subDoc.pid) || []).filter((r) => r._id.toHexString() > wrongHex);
        if (!laterRecs.length) continue;

        let fixed = false;
        let fixRec: any = null;
        for (const rec of laterRecs) {
            if (rec.status === STATUS.STATUS_ACCEPTED) {
                fixed = true;
                fixRec = rec;
                continue;
            }
            if (!pdoc) continue;
            const extracted = extractObjectiveMistakes(pdoc, rec);
            if (!extracted.isObjective) continue;
            if (extracted.correctKeys.includes(subDoc.subKey!)) {
                fixed = true;
                fixRec = rec;
            } else if (extracted.wrongItems.some((w) => w.answerKey === subDoc.subKey)) {
                fixed = false;
                fixRec = null;
            }
        }

        if (fixed && fixRec) {
            const fixedAt = fixRec.judgeAt instanceof Date ? fixRec.judgeAt : fixRec._id.getTimestamp();
            subDoc.status = 'consolidating';
            subDoc.fixAcRid = fixRec._id;
            subDoc.fixedAt = fixedAt;
            subDoc.updatedAt = now;
            await mistakeColl().updateOne(
                { _id: subDoc._id, domainId, status: 'unmastered' },
                { $set: { status: 'consolidating', fixAcRid: fixRec._id, fixedAt, updatedAt: now } },
            ).catch(() => undefined);
        }
    }

    if (removedShellIds.size > 0 || newlyInserted.length > 0) {
        for (let i = docs.length - 1; i >= 0; i -= 1) {
            if (removedShellIds.has(docs[i]._id.toHexString())) {
                docs.splice(i, 1);
            }
        }
        docs.push(...newlyInserted);
        docs.sort((a, b) => (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0));
    }
}

/** 拉取用户全部错题、统计概览、导航角标计数及卡片视图。 */
export async function getUserMistakesAndMeta(
    domainId: string,
    uid: number,
    handler: UrlBuilder,
    uidQuery = '',
): Promise<{
    docs: StudyMistakeDoc[];
    cards: MistakeCardView[];
    stats: StudyOverviewStats;
    counts: StudyNavCounts;
    allFolders: string[];
    backfillInfo: { hasScannedAll: boolean; recent90Backfilled: boolean };
}> {
    await ensureUserBackfill(domainId, uid, 'recent90');

    const [docs, meta] = await Promise.all([
        mistakeColl().find({ domainId, uid }).sort({ updatedAt: -1 }).toArray(),
        metaColl().findOne({ domainId, uid }),
    ]);

    await reconcileUnmasteredCodeMistakes(domainId, uid, docs);
    await reconcileObjectiveMistakes(domainId, uid, docs);

    const activeDocs = docs.filter((d) => !d.archived);
    const stats = computeOverviewStats(activeDocs);

    const counts: StudyNavCounts = {
        unmastered: stats.unmasteredCount,
        consolidating: stats.consolidatingCount,
        pendingReview: stats.pendingReviewCount,
        mastered: stats.masteredCount,
        teacherPending: 0,
    };

    const pidSet = new Set<number>();
    const folderSet = new Set<string>();
    const missingLangRidMap = new Map<string, ObjectId>();
    for (const doc of docs) {
        pidSet.add(doc.pid);
        for (const cpid of doc.consolidation?.pids || []) pidSet.add(cpid);
        for (const f of doc.folders || []) {
            if (f) folderSet.add(f);
        }
        if (doc.kind === 'code' && !String(doc.lastWrongLang || '').trim()) {
            const fallbackRid = doc.lastWrongRid || doc.firstWrongRid;
            if (fallbackRid instanceof ObjectId) {
                missingLangRidMap.set(fallbackRid.toHexString(), fallbackRid);
            }
        }
    }

    const pids = [...pidSet];
    const missingLangRids = [...missingLangRidMap.values()];
    const [pdict, missingLangRecords] = await Promise.all([
        pids.length
            ? ProblemModel.getList(domainId, pids, true, false, ProblemModel.PROJECTION_LIST, true)
            : Promise.resolve({} as Record<number, any>),
        missingLangRids.length
            ? RecordModel.coll
                .find({ domainId, _id: { $in: missingLangRids } })
                .project({ _id: 1, lang: 1 })
                .toArray()
            : Promise.resolve([] as any[]),
    ]);

    if (missingLangRecords.length) {
        const recordLangById = new Map<string, string>();
        for (const rec of missingLangRecords) {
            const lang = String(rec?.lang || '').trim();
            if (lang && rec?._id) recordLangById.set(rec._id.toHexString(), lang);
        }
        for (const doc of docs) {
            if (doc.kind === 'code' && !String(doc.lastWrongLang || '').trim()) {
                const fallbackRid = doc.lastWrongRid || doc.firstWrongRid;
                const foundLang = fallbackRid instanceof ObjectId ? recordLangById.get(fallbackRid.toHexString()) : '';
                if (foundLang) doc.lastWrongLang = foundLang;
            }
        }
    }

    const cards = docs.map((doc) => buildMistakeCardView(doc, pdict, handler, uidQuery, doc.lastWrongLang));
    const allFolders = [...folderSet].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));

    return {
        docs,
        cards,
        stats,
        counts,
        allFolders,
        backfillInfo: {
            hasScannedAll: Boolean(meta?.allBackfilledAt),
            recent90Backfilled: Boolean(meta?.recent90BackfilledAt),
        },
    };
}

/** 构造单条错题详情页的完整视图模型。 */
export async function getMistakeDetailView(
    domainId: string,
    mistakeId: ObjectId,
    viewerHandler: UrlBuilder,
    uidQuery = '',
): Promise<MistakeDetailView | null> {
    await ensureStudyIndexes();

    const doc = await mistakeColl().findOne({ _id: mistakeId, domainId });
    if (!doc) return null;
    await reconcileUnmasteredCodeMistakes(domainId, doc.uid, [doc]);
    if (doc.kind === 'objective' && doc.subKey && doc.status === 'unmastered') {
        await reconcileObjectiveMistakes(domainId, doc.uid, [doc]);
    }

    const pdoc = await ProblemModel.get(domainId, doc.pid, ProblemModel.PROJECTION_PUBLIC, true);

    // 若处于待巩固状态且尚无推荐迁移题，按需补齐一次
    if (doc.status === 'consolidating' && !(doc.consolidation?.pids?.length) && pdoc) {
        const matched = await safeMatchConsolidation(domainId, doc.uid, pdoc, [doc.pid], {
            questionPreview: doc.questionPreview,
            theoryTopic: doc.theoryTopic,
        });
        if (matched.length) {
            const now = new Date();
            doc.consolidation = {
                ...(doc.consolidation || emptyConsolidation()),
                pids: matched,
                assignedBy: 'auto',
                assignedAt: now,
            };
            await mistakeColl().updateOne(
                { _id: doc._id },
                {
                    $set: {
                        'consolidation.pids': matched,
                        'consolidation.assignedBy': 'auto',
                        'consolidation.assignedAt': now,
                    },
                },
            );
        }
    }

    const consPids = doc.consolidation?.pids || [];
    const ridCandidates = [
        doc.lastWrongRid,
        doc.firstWrongRid,
        doc.fixAcRid,
        ...(doc.consolidation?.passedRids || []),
    ].filter((id): id is ObjectId => id instanceof ObjectId);
    const uniqueRids = [...new Map(ridCandidates.map((id) => [id.toHexString(), id])).values()];

    const [consPdict, fetchedRecords, latestAcRecords, hwReviews, rawFolders, siblingDocs] = await Promise.all([
        consPids.length
            ? ProblemModel.getList(domainId, consPids, true, false, ProblemModel.PROJECTION_LIST, true)
            : Promise.resolve({} as Record<number, any>),
        uniqueRids.length
            ? RecordModel.coll.find({ domainId, _id: { $in: uniqueRids } }).toArray()
            : Promise.resolve([] as any[]),
        consPids.length
            ? RecordModel.coll
                .find({ domainId, uid: doc.uid, pid: { $in: consPids }, status: STATUS.STATUS_ACCEPTED })
                .sort({ _id: -1 })
                .project({ _id: 1, pid: 1, status: 1 })
                .toArray()
            : Promise.resolve([] as any[]),
        db.collection(HOMEWORK_REVIEW_COLL)
            .find({ domainId, uid: doc.uid, pid: doc.pid })
            .sort({ updatedAt: -1 })
            .toArray() as Promise<HomeworkReviewDoc[]>,
        mistakeColl().distinct('folders', { domainId, uid: doc.uid }),
        doc.kind === 'objective'
            ? mistakeColl()
                .find({ domainId, uid: doc.uid, pid: doc.pid, kind: 'objective', archived: { $ne: true } })
                .toArray()
            : Promise.resolve([] as StudyMistakeDoc[]),
    ]);

    const uidSet = new Set<number>();
    for (const note of doc.teacherNotes || []) {
        if (note.uid) uidSet.add(note.uid);
    }
    if (doc.verifiedBy) uidSet.add(doc.verifiedBy);
    for (const rv of hwReviews) {
        for (const entry of homeworkReviewEntries(rv)) {
            if (entry.reviewer) uidSet.add(entry.reviewer);
        }
    }
    const udict = uidSet.size ? await UserModel.getList(domainId, [...uidSet]) : {};

    const recordById = new Map<string, any>(fetchedRecords.map((r: any) => [r._id.toHexString(), r]));
    const passedRecordByPid = new Map<number, any>();
    for (const rid of doc.consolidation?.passedRids || []) {
        const rec = recordById.get(rid.toHexString());
        if (rec && !passedRecordByPid.has(rec.pid)) passedRecordByPid.set(rec.pid, rec);
    }
    const latestAcByPid = new Map<number, any>();
    for (const rec of latestAcRecords) {
        if (!latestAcByPid.has(rec.pid)) latestAcByPid.set(rec.pid, rec);
    }

    const combinedPdict: Record<number, any> = {
        ...consPdict,
        ...(pdoc ? { [doc.pid]: pdoc } : {}),
    };

    const wrongRdoc = (doc.lastWrongRid && recordById.get(doc.lastWrongRid.toHexString()))
        || (doc.firstWrongRid && recordById.get(doc.firstWrongRid.toHexString()))
        || null;
    if (doc.kind === 'code' && !String(doc.lastWrongLang || '').trim() && wrongRdoc?.lang) {
        doc.lastWrongLang = String(wrongRdoc.lang).trim();
    }

    const card = buildMistakeCardView(doc, combinedPdict, viewerHandler, uidQuery, doc.lastWrongLang);
    if (doc.source === 'manual' && !doc.wrongAnswer && (!wrongRdoc || wrongRdoc.status === STATUS.STATUS_ACCEPTED)) {
        card.wrongCount = 0;
    }
    const wrongRecord = wrongRdoc
        ? {
            rid: wrongRdoc._id.toHexString(),
            url: viewerHandler.url('record_detail', { rid: wrongRdoc._id.toHexString() }),
            statusLabel: recordStatusLabel(wrongRdoc.status),
            statusTone: recordStatusTone(wrongRdoc.status),
            score: Number(wrongRdoc.score ?? 0),
            lang: String(wrongRdoc.lang || ''),
            code: String(wrongRdoc.code || ''),
            timeText: formatStudyDateTime(wrongRdoc.judgeAt || wrongRdoc._id.getTimestamp()),
            failedCaseSummary: summarizeFailedCases(wrongRdoc),
        }
        : null;

    const fixRdoc = doc.fixAcRid ? recordById.get(doc.fixAcRid.toHexString()) || null : null;
    const fixRecord = fixRdoc
        ? {
            rid: fixRdoc._id.toHexString(),
            url: viewerHandler.url('record_detail', { rid: fixRdoc._id.toHexString() }),
            lang: String(fixRdoc.lang || ''),
            code: String(fixRdoc.code || ''),
            timeText: formatStudyDateTime(fixRdoc.judgeAt || fixRdoc._id.getTimestamp()),
        }
        : null;

    let objectiveDetail: MistakeDetailView['objectiveDetail'] = null;
    if (doc.kind === 'objective') {
        const parsedCfg = parseObjectiveConfig(pdoc?.config);
        const answerKeys = Object.keys(parsedCfg.answers || {});
        const resolvedKey = (doc.subKey && Object.hasOwn(parsedCfg.answers, doc.subKey))
            ? doc.subKey
            : (answerKeys.length === 1 ? answerKeys[0] : (doc.subKey || answerKeys[0] || '1'));
        let markdown = '';
        let questionNumber = doc.questionNumber || 1;
        let extractedStudentAnswer = '';
        let extractedCorrectAnswer = '';
        if (pdoc?.content && parsedCfg.isObjective) {
            try {
                const split = splitObjectiveQuestions(String(pdoc.content), parsedCfg.answers);
                const hit = split.find((q) => q.answerKey === resolvedKey)
                    || (split.length === 1 ? split[0] : undefined);
                if (hit) {
                    markdown = hit.content.zh || Object.values(hit.content)[0] || '';
                    questionNumber = hit.number || questionNumber;
                }
            } catch {
                // 题面拆分失败时优雅降级为题干预览
            }
        }
        if (pdoc && wrongRdoc && (!doc.wrongAnswer || !doc.correctAnswer || !markdown)) {
            try {
                const extracted = extractObjectiveMistakes(pdoc, wrongRdoc);
                const matchItem = extracted.wrongItems.find((item) => item.answerKey === resolvedKey)
                    || (extracted.wrongItems.length === 1 ? extracted.wrongItems[0] : undefined);
                if (matchItem) {
                    if (!markdown && matchItem.markdown) markdown = matchItem.markdown;
                    if (!doc.questionNumber && matchItem.questionNumber) questionNumber = matchItem.questionNumber;
                    extractedStudentAnswer = matchItem.studentAnswer || '';
                    extractedCorrectAnswer = matchItem.correctAnswer || '';
                } else if (wrongRdoc.code && resolvedKey) {
                    // 即使该记录被标 AC 或非标准 testCases，也尝试从提交 YAML 提取对应题号作答
                    const rawCode = String(wrongRdoc.code || '').trim();
                    if (rawCode) {
                        const matchLine = rawCode.match(new RegExp(`(?:^|\\n)\\s*['"]?${resolvedKey.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}['"]?\\s*:\\s*([^\\n]+)`));
                        if (matchLine?.[1]) extractedStudentAnswer = matchLine[1].trim().replace(/^['"]|['"]$/g, '');
                    }
                }
            } catch {
                // 忽略解析异常，继续使用兜底展示
            }
        }
        if (!markdown) markdown = doc.questionPreview || '';
        const additionalFileNames = Array.isArray(pdoc?.additional_file)
            ? pdoc.additional_file.map((f: any) => String(f?.name || '')).filter(Boolean)
            : [];
        const fileBaseUrl = pdoc && additionalFileNames.length
            ? `${viewerHandler.url('problem_detail', { pid: pdoc.pid || pdoc.docId }).replace(/\/+$/, '')}/file`
            : '';
        markdown = formatObjectiveStemMarkdown(markdown, {
            fileBaseUrl,
            additionalFileNames,
        });
        const fallbackCorrect = Object.hasOwn(parsedCfg.answers, resolvedKey)
            ? formatObjectiveAnswer(parsedCfg.answers[resolvedKey])
            : '';
        const answerCompare = resolveObjectiveAnswerComparison({
            studentAnswer: doc.wrongAnswer || extractedStudentAnswer || '',
            correctAnswer: doc.correctAnswer || extractedCorrectAnswer || fallbackCorrect,
            source: doc.source,
            wrongRecordStatus: wrongRdoc?.status,
            hasRecordedWrongAnswer: Boolean(doc.wrongAnswer),
        });
        objectiveDetail = {
            questionNumber,
            answerKey: resolvedKey,
            markdown,
            studentAnswer: answerCompare.studentAnswer,
            correctAnswer: answerCompare.correctAnswer,
            hasWrongAnswer: answerCompare.hasWrongAnswer,
        };
    }

    const homeworkReviews: HomeworkReviewSummary[] = hwReviews
        .flatMap((rv) => homeworkReviewEntries(rv).map((entry) => ({
            tid: String(rv.tid),
            outcome: entry.outcome,
            source: entry.source,
            feedback: String(entry.feedback || ''),
            reviewerName: userNameOf(udict, entry.reviewer),
            sentAtText: formatStudyDateTime(entry.sentAt),
            _sortTime: entry.sentAt instanceof Date ? entry.sentAt.getTime() : 0,
        })))
        .sort((a, b) => b._sortTime - a._sortTime)
        .map(({ _sortTime: _unused, ...item }) => item);

    const passedPidSet = new Set(doc.consolidation?.passedPids || []);
    const consolidationProblems: ConsolidationProblemCard[] = consPids.map((cpid) => {
        const cpdoc = consPdict[cpid];
        const acRec = passedRecordByPid.get(cpid) || latestAcByPid.get(cpid);
        const passed = passedPidSet.has(cpid) || Boolean(acRec);
        const nSubmit = Number(cpdoc?.nSubmit || 0);
        const nAccept = Number(cpdoc?.nAccept || 0);
        const passRateText = nSubmit > 0 ? `${Math.round((nAccept / nSubmit) * 100)}%` : '—';
        const cpTrack = inferProblemLanguageTrack(cpdoc);
        return {
            docId: cpid,
            slug: cpdoc?.pid || cpid,
            title: cpdoc?.title || `题目 #${cpid}`,
            url: viewerHandler.url('problem_detail', { pid: cpdoc?.pid || cpid }),
            difficulty: Number(cpdoc?.difficulty || 0),
            difficultyText: formatProblemDifficultyText(Number(cpdoc?.difficulty || 0), cpTrack),
            tags: Array.isArray(cpdoc?.tag) ? cpdoc.tag.slice(0, 4) : [],
            passed,
            passedRecordUrl: acRec ? viewerHandler.url('record_detail', { rid: acRec._id.toHexString() }) : '',
            passRateText,
        };
    });

    const teacherNotes = (doc.teacherNotes || []).map((entry) => ({
        uid: entry.uid,
        name: userNameOf(udict, entry.uid),
        content: entry.content,
        createdAtText: formatStudyDateTime(entry.createdAt),
    }));

    const allFolders = (rawFolders as unknown[])
        .map((f) => String(f || '').trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));

    // 同一理论试卷下的其他活跃错题（>=2 题时展示顶部快切条）
    let paperSiblings: PaperSiblingItem[] = [];
    let prevSiblingUrl = '';
    let nextSiblingUrl = '';
    if (doc.kind === 'objective' && siblingDocs.length >= 2) {
        const currentIdHex = doc._id.toHexString();
        const sortedSiblings = [...siblingDocs].sort((a, b) => {
            const numA = a.questionNumber || 0;
            const numB = b.questionNumber || 0;
            if (numA !== numB) return numA - numB;
            return String(a.subKey || '').localeCompare(String(b.subKey || ''), 'en', { numeric: true });
        });
        paperSiblings = sortedSiblings.map((sib) => {
            const sibId = sib._id.toHexString();
            const meta = MISTAKE_STATUS_META[sib.status] || MISTAKE_STATUS_META.unmastered;
            return {
                id: sibId,
                subKey: sib.subKey || '',
                questionNumber: sib.questionNumber || 0,
                questionPreview: formatCleanQuestionPreview(sib.questionPreview, sib.questionNumber),
                status: sib.status,
                statusLabel: meta.label,
                statusTone: meta.tone,
                detailUrl: `${viewerHandler.url('dtoj_study_mistake_detail', { id: sibId })}${uidQuery}`,
                isCurrent: sibId === currentIdHex,
            };
        });
        const curIdx = paperSiblings.findIndex((s) => s.isCurrent);
        if (curIdx > 0) prevSiblingUrl = paperSiblings[curIdx - 1].detailUrl;
        if (curIdx >= 0 && curIdx < paperSiblings.length - 1) nextSiblingUrl = paperSiblings[curIdx + 1].detailUrl;
    }

    return {
        card,
        studentNote: doc.studentNote || '',
        studentNoteAtText: formatStudyDateTime(doc.studentNoteAt),
        teacherNotes,
        wrongRecord,
        fixRecord,
        objectiveDetail,
        homeworkReviews,
        consolidationProblems,
        consolidationAssignedBy: doc.consolidation?.assignedBy || 'auto',
        consolidationRetryCount: doc.consolidation?.retryCount || 0,
        verifiedByName: userNameOf(udict, doc.verifiedBy),
        verifiedAtText: formatStudyDateTime(doc.verifiedAt),
        allErrorReasons: ERROR_REASONS,
        allFolders,
        paperSiblings,
        prevSiblingUrl,
        nextSiblingUrl,
    };
}

/**
 * 获取教师/管理员名下小组与学生范围：
 * - 始终严格按真实小组成员去重统计（不再把全站未分组学生算作名下学生）；
 * - 默认（selectedGroup 为空）仅统计当前账号本人 owner / maintainers 所属小组；
 * - 管理员可显式传 selectedGroup='__all__' 或指定任意具体小组名查看全站已分组学生。
 */
export async function getTeacherManagedStudents(
    domainId: string,
    actor: GroupActorLike,
    options?: { selectedGroup?: string; includeAllGroups?: boolean },
): Promise<{
    groups: Array<{ name: string; displayName?: string; uids: number[]; owned: boolean }>;
    ownedGroups: Array<{ name: string; displayName?: string; uids: number[]; owned: boolean }>;
    otherGroups: Array<{ name: string; displayName?: string; uids: number[]; owned: boolean }>;
    activeGroups: Array<{ name: string; displayName?: string; uids: number[]; owned: boolean }>;
    effectiveScope: 'mine' | 'all' | 'group';
    normalizedSelectedGroup: string;
    isAdmin: boolean;
    students: ManagedStudentInfo[];
}> {
    const isAdmin = managesAllGroups(actor);
    if (!canManageGroups(actor)) {
        return {
            groups: [],
            ownedGroups: [],
            otherGroups: [],
            activeGroups: [],
            effectiveScope: 'mine',
            normalizedSelectedGroup: '',
            isAdmin,
            students: [],
        };
    }

    const groupsRaw = await manageableGroups(domainId, actor);
    const requestedGroup = options?.includeAllGroups && isAdmin
        ? TEACHER_ALL_GROUPS_VALUE
        : String(options?.selectedGroup || '').trim();
    const scope = resolveTeacherGroupScope(
        groupsRaw,
        actor._id,
        isAdmin,
        requestedGroup,
        HIDDEN_DOMAIN_USER_IDS,
    );

    const allowedUids = scope.studentUids;
    if (!allowedUids.length) {
        return {
            groups: scope.allGroups,
            ownedGroups: scope.ownedGroups,
            otherGroups: scope.otherGroups,
            activeGroups: scope.activeGroups,
            effectiveScope: scope.effectiveScope,
            normalizedSelectedGroup: scope.normalizedSelectedGroup,
            isAdmin,
            students: [],
        };
    }

    const [udict, notes] = await Promise.all([
        UserModel.getList(domainId, allowedUids),
        studentNotesForUsers(domainId, allowedUids),
    ]);

    const students: ManagedStudentInfo[] = allowedUids
        .filter((uid) => udict[uid] && !HIDDEN_DOMAIN_USER_IDS.has(uid))
        .map((uid) => ({
            uid,
            uname: udict[uid].uname,
            name: udict[uid].displayName || udict[uid].uname,
            note: notes[uid] || '',
            groupNames: scope.groupNamesByUid.get(uid) || [],
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

    return {
        groups: scope.allGroups,
        ownedGroups: scope.ownedGroups,
        otherGroups: scope.otherGroups,
        activeGroups: scope.activeGroups,
        effectiveScope: scope.effectiveScope,
        normalizedSelectedGroup: scope.normalizedSelectedGroup,
        isAdmin,
        students,
    };
}

/** 快速统计当前教师管辖学生中处于「待验收」状态的错题总数。 */
export async function countTeacherPending(domainId: string, actor: GroupActorLike): Promise<number> {
    if (!canManageGroups(actor)) return 0;
    await ensureStudyIndexes();
    const { students } = await getTeacherManagedStudents(domainId, actor);
    const uids = students.map((s) => s.uid);
    if (!uids.length) return 0;
    return mistakeColl().countDocuments({
        domainId,
        uid: { $in: uids },
        status: 'pending_review',
        archived: { $ne: true },
    });
}

/** 判断学生是否属于域内任一真实班级/小组（用于独立学员自主验收兜底）。 */
export async function userInAnyGroup(domainId: string, uid: number): Promise<boolean> {
    const groups = await UserModel.listGroup(domainId);
    return groups.some((g) => Array.isArray(g.uids) && g.uids.includes(uid));
}

/** 构建教师「班级验收与学情」工作台完整数据。 */
export async function listTeacherWorkspaceData(
    domainId: string,
    actor: GroupActorLike,
    filters: { group?: string; q?: string },
    handler: UrlBuilder,
): Promise<TeacherWorkspaceData> {
    await ensureStudyIndexes();

    const {
        groups,
        ownedGroups,
        otherGroups,
        activeGroups,
        effectiveScope,
        normalizedSelectedGroup,
        isAdmin,
        students,
    } = await getTeacherManagedStudents(domainId, actor, { selectedGroup: filters.group });

    const toGroupOption = (g: (typeof groups)[number]) => ({
        name: g.name,
        label: g.displayName || g.name,
        count: g.uids.length,
        owned: g.owned,
    });
    const groupOptions = groups.map(toGroupOption);
    const ownedGroupOptions = ownedGroups.map(toGroupOption);
    const otherGroupOptions = otherGroups.map(toGroupOption);

    const needle = String(filters.q || '').trim().toLowerCase();
    const groupStudents = students;

    const studentMatchesQuery = (s: ManagedStudentInfo) => !needle
        || s.name.toLowerCase().includes(needle)
        || s.uname.toLowerCase().includes(needle)
        || String(s.uid).includes(needle)
        || s.note.toLowerCase().includes(needle)
        || s.groupNames.some((g) => g.toLowerCase().includes(needle));

    const groupUids = groupStudents.map((s) => s.uid);
    const studentByUid = new Map<number, ManagedStudentInfo>(groupStudents.map((s) => [s.uid, s]));

    // 首次查看班级列表时，为尚未初始化近 90 天错题的学生自动做一次幂等回填（有界并发，完成后永久缓存）
    if (groupUids.length) {
        const metas = await metaColl()
            .find({ domainId, uid: { $in: groupUids }, recent90BackfilledAt: { $exists: true } })
            .project<{ uid: number }>({ uid: 1 })
            .toArray();
        const doneSet = new Set<number>(metas.map((m) => m.uid));
        const pendingUids = groupUids.filter((u) => !doneSet.has(u));
        const BATCH_SIZE = 6;
        for (let i = 0; i < pendingUids.length; i += BATCH_SIZE) {
            await Promise.all(
                pendingUids.slice(i, i + BATCH_SIZE).map((u) => ensureUserBackfill(domainId, u, 'recent90').catch(() => undefined)),
            );
        }
    }

    const mistakes = groupUids.length
        ? await mistakeColl()
            .find({ domainId, uid: { $in: groupUids }, archived: { $ne: true } })
            .sort({ updatedAt: -1 })
            .toArray()
        : [];

    const pendingDocs = mistakes.filter((m) => m.status === 'pending_review');
    const pidSet = new Set<number>();
    const passedRidSet = new Map<string, ObjectId>();
    for (const m of pendingDocs) {
        pidSet.add(m.pid);
        for (const cpid of m.consolidation?.passedPids || []) pidSet.add(cpid);
        for (const cpid of m.consolidation?.pids || []) pidSet.add(cpid);
        for (const rid of m.consolidation?.passedRids || []) {
            if (rid instanceof ObjectId) passedRidSet.set(rid.toHexString(), rid);
        }
    }

    const [pdict, passedRecs] = await Promise.all([
        pidSet.size
            ? ProblemModel.getList(domainId, [...pidSet], true, false, ProblemModel.PROJECTION_LIST, true)
            : Promise.resolve({} as Record<number, any>),
        passedRidSet.size
            ? RecordModel.coll
                .find({ domainId, _id: { $in: [...passedRidSet.values()] } })
                .project({ _id: 1, pid: 1, uid: 1 })
                .toArray()
            : Promise.resolve([] as any[]),
    ]);

    const passedRecById = new Map<string, any>(passedRecs.map((r: any) => [r._id.toHexString(), r]));

    const allPendingItems: TeacherPendingItem[] = pendingDocs.map((m) => {
        const student = studentByUid.get(m.uid);
        const pdoc = pdict[m.pid];
        const ridByPid = new Map<number, ObjectId>();
        for (const rid of m.consolidation?.passedRids || []) {
            const rec = passedRecById.get(rid.toHexString());
            if (rec && !ridByPid.has(rec.pid)) ridByPid.set(rec.pid, rec._id);
        }
        const passedPids = (m.consolidation?.passedPids || []).length
            ? m.consolidation.passedPids
            : [];
        const passedConsolidations = passedPids.map((cpid) => {
            const cpdoc = pdict[cpid];
            const rid = ridByPid.get(cpid);
            return {
                docId: cpid,
                slug: cpdoc?.pid || cpid,
                title: cpdoc?.title || `题目 #${cpid}`,
                url: handler.url('problem_detail', { pid: cpdoc?.pid || cpid }),
                recordUrl: rid ? handler.url('record_detail', { rid: rid.toHexString() }) : '',
            };
        });

        const itemSlug = pdoc?.pid || m.pid;
        const itemTitle = pdoc?.title || `题目 #${m.pid}`;
        return {
            id: m._id.toHexString(),
            detailUrl: `${handler.url('dtoj_study_mistake_detail', { id: m._id.toHexString() })}?uid=${m.uid}`,
            studentUid: m.uid,
            studentName: student?.name || `#${m.uid}`,
            studentUname: student?.uname || '',
            studentStudyUrl: `${handler.url('dtoj_study')}?uid=${m.uid}`,
            groupNames: student?.groupNames || [],
            kind: m.kind,
            kindLabel: MISTAKE_KIND_LABELS[m.kind] || m.kind,
            pid: m.pid,
            problemSlug: itemSlug,
            problemTitle: itemTitle,
            problemDisplayTitle: formatCleanProblemTitle(itemSlug, itemTitle),
            problemUrl: handler.url('problem_detail', { pid: itemSlug }),
            subKey: m.subKey || '',
            questionNumber: m.questionNumber || 0,
            questionPreview: formatCleanQuestionPreview(m.questionPreview, m.questionNumber),
            wrongCount: m.wrongCount || 1,
            errorReasons: (m.errorReasons || []).map((k) => ERROR_REASON_MAP[k]).filter(Boolean),
            studentNote: m.studentNote || '',
            passedConsolidations,
            updatedAtText: formatStudyDateTime(m.updatedAt),
        };
    });

    const pendingItems = needle
        ? allPendingItems.filter((item) => {
            const stu = studentByUid.get(item.studentUid);
            if (stu && studentMatchesQuery(stu)) return true;
            return String(item.problemSlug).toLowerCase().includes(needle)
                || String(item.pid).includes(needle)
                || item.problemTitle.toLowerCase().includes(needle)
                || item.questionPreview.toLowerCase().includes(needle)
                || item.studentNote.toLowerCase().includes(needle);
        })
        : allPendingItems;

    const filteredStudents = groupStudents.filter(studentMatchesQuery);

    const mistakesByUid = new Map<number, StudyMistakeDoc[]>();
    for (const m of mistakes) {
        const list = mistakesByUid.get(m.uid);
        if (list) list.push(m);
        else mistakesByUid.set(m.uid, [m]);
    }

    const studentRows: TeacherStudentSummaryRow[] = filteredStudents.map((s) => {
        const list = mistakesByUid.get(s.uid) || [];
        let unmastered = 0;
        let consolidating = 0;
        let pendingReview = 0;
        let mastered = 0;
        let latestUpdated: Date | undefined;
        const weakFamilyCounts = new Map<string, number>();

        for (const m of list) {
            if (m.status === 'unmastered') unmastered += 1;
            else if (m.status === 'consolidating') consolidating += 1;
            else if (m.status === 'pending_review') pendingReview += 1;
            else if (m.status === 'mastered') mastered += 1;

            if (m.updatedAt && (!latestUpdated || m.updatedAt > latestUpdated)) {
                latestUpdated = m.updatedAt;
            }
            if (m.status === 'unmastered' || m.status === 'consolidating') {
                for (const fam of m.tagFamilies || []) {
                    if (!fam) continue;
                    weakFamilyCounts.set(fam, (weakFamilyCounts.get(fam) || 0) + 1);
                }
            }
        }

        let topWeakFamily = '';
        let topWeakCount = 0;
        for (const [fam, cnt] of weakFamilyCounts) {
            if (cnt > topWeakCount) {
                topWeakCount = cnt;
                topWeakFamily = fam;
            }
        }

        const totalActive = list.length;
        const masteryRate = totalActive > 0 ? Math.round((mastered / totalActive) * 100) : 0;

        return {
            uid: s.uid,
            uname: s.uname,
            name: s.name,
            note: s.note,
            groupNames: s.groupNames,
            studyUrl: `${handler.url('dtoj_study')}?uid=${s.uid}`,
            mistakesUrl: `${handler.url('dtoj_study_mistakes')}?uid=${s.uid}`,
            unmastered,
            consolidating,
            pendingReview,
            mastered,
            totalActive,
            masteryRate,
            topWeakTopic: topWeakFamily ? tagFamilyLabel(topWeakFamily) : '—',
            lastUpdatedText: formatStudyDateTime(latestUpdated),
        };
    }).sort((a, b) => (
        b.pendingReview - a.pendingReview
        || b.unmastered - a.unmastered
        || a.name.localeCompare(b.name, 'zh-Hans-CN')
    ));

    const totalActive = studentRows.reduce((acc, row) => acc + row.totalActive, 0);
    const totalUnmastered = studentRows.reduce((acc, row) => acc + row.unmastered, 0);
    const totalConsolidating = studentRows.reduce((acc, row) => acc + row.consolidating, 0);
    const totalMastered = studentRows.reduce((acc, row) => acc + row.mastered, 0);
    const avgMasteryRate = totalActive > 0 ? Math.round((totalMastered / totalActive) * 100) : 0;
    const studentsWithPending = studentRows.filter((row) => row.pendingReview > 0).length;

    return {
        groupOptions,
        ownedGroupOptions,
        otherGroupOptions,
        isAdmin,
        effectiveGroupScope: effectiveScope,
        effectiveGroupCount: activeGroups.length,
        selectedGroup: normalizedSelectedGroup,
        pendingItems,
        studentRows,
        summary: {
            totalStudents: studentRows.length,
            totalPending: pendingItems.length,
            totalActive,
            totalUnmastered,
            totalConsolidating,
            totalMastered,
            avgMasteryRate,
            studentsWithPending,
        },
    };
}

/** 为题目页与评测记录详情页侧边栏提供轻量错题状态卡片数据。 */
export async function getProblemWidgetData(
    domainId: string,
    uid: number,
    pid: number,
    handler: UrlBuilder,
    rid?: ObjectId | string,
): Promise<StudyProblemWidgetData> {
    await ensureStudyIndexes();

    const hit = await mistakeColl().findOne(
        { domainId, uid, pid, archived: { $ne: true } },
        { sort: { updatedAt: -1 }, projection: { _id: 1, status: 1 } },
    );

    const status = hit?.status || '';
    const statusMeta = status ? MISTAKE_STATUS_META[status] : null;
    const ridStr = rid ? (typeof rid === 'string' ? rid : rid.toHexString()) : undefined;
    const awaiting = ridStr ? await mistakeColl().find({
        domainId, uid, status: 'consolidating', archived: { $ne: true },
        'consolidation.pids': pid,
        'errorReasons.0': { $exists: false },
    }).project({ _id: 1, pid: 1, questionNumber: 1 }).toArray() : [];
    const classificationLinks = awaiting.map((doc) => ({
        label: doc.questionNumber ? `填写第 ${doc.questionNumber} 小题错因` : `填写题目 #${doc.pid} 的错因`,
        url: `${handler.url('dtoj_study_mistake_detail', { id: doc._id.toHexString() })}#study-classification`,
    }));

    return {
        inBook: Boolean(hit),
        mistakeId: hit ? hit._id.toHexString() : '',
        status,
        statusLabel: statusMeta?.label || '',
        statusTone: statusMeta?.tone || '',
        detailUrl: hit ? handler.url('dtoj_study_mistake_detail', { id: hit._id.toHexString() }) : '',
        toggleUrl: handler.url('dtoj_study_mistake_toggle'),
        studyUrl: handler.url('dtoj_study_mistakes'),
        pid,
        ...(ridStr ? { rid: ridStr } : {}),
        ...(classificationLinks.length ? { classificationLinks } : {}),
    };
}

/** 轻量聚合当前用户未归档错题各状态计数（供非错题子页的侧栏角标使用，不触发历史回扫）。 */
export async function getUserMistakeNavCountsLite(domainId: string, uid: number): Promise<StudyNavCounts> {
    const rows = await mistakeColl().aggregate<{ _id: string; count: number }>([
        { $match: { domainId, uid, archived: { $ne: true } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).toArray();
    const counts: StudyNavCounts = {
        unmastered: 0,
        consolidating: 0,
        pendingReview: 0,
        mastered: 0,
        teacherPending: 0,
    };
    for (const row of rows) {
        if (row._id === 'unmastered') counts.unmastered = row.count;
        else if (row._id === 'consolidating') counts.consolidating = row.count;
        else if (row._id === 'pending_review') counts.pendingReview = row.count;
        else if (row._id === 'mastered') counts.mastered = row.count;
    }
    return counts;
}

const WEEKLY_STREAK_LOOKBACK_WEEKS = 52;

/** 聚合用户「周节奏连胜 + 错题补签盾」汇总（Asia/Shanghai 自然周） */
export async function getUserWeeklyStreakSummary(
    domainId: string,
    uid: number,
    now: Date = new Date(),
): Promise<WeeklyStreakSummary> {
    const nowMs = now.getTime();
    const currentWeekStartMs = startOfShanghaiWeekMs(nowMs);
    const lookbackStartMs = currentWeekStartMs - WEEKLY_STREAK_LOOKBACK_WEEKS * WEEK_MS;
    const lookbackStartDate = new Date(lookbackStartMs);
    const lookbackStartOid = ObjectId.createFromTime(Math.max(0, Math.floor((lookbackStartMs - 1000) / 1000)));

    const [acRecords, scratchActiveDocs, pythonActiveDocs, mistakeDocs, claimedWeekKeys, diamondConfig] = await Promise.all([
        RecordModel.coll
            .find({
                domainId,
                uid,
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
                _id: { $gte: lookbackStartOid },
                $or: [
                    { status: STATUS.STATUS_ACCEPTED },
                    { score: { $gte: CHALLENGE_PARTIAL_MIN_SCORE } },
                ],
            })
            .project<{ _id: ObjectId; pid: number; status?: number; score?: number; judgeAt?: Date }>({
                _id: 1, pid: 1, status: 1, score: 1, judgeAt: 1,
            })
            .toArray(),
        db.collection('dtoj_scratch_problem_submission')
            .find({
                domainId,
                uid,
                status: { $in: ['approved', 'partial'] },
                reviewedAt: { $gte: lookbackStartDate },
            })
            .project<{ pid: number; status: string; reviewedAt?: Date; updatedAt?: Date }>({
                pid: 1, status: 1, reviewedAt: 1, updatedAt: 1,
            })
            .toArray(),
        db.collection('dtoj_turtle_artwork')
            .find({
                domainId,
                uid,
                outcome: { $in: ['accepted', 'partial'] },
                $or: [
                    { reviewedAt: { $gte: lookbackStartDate } },
                    { reviewedAt: { $exists: false }, updatedAt: { $gte: lookbackStartDate } },
                ],
            })
            .project<{ pid: number; outcome: string; reviewedAt?: Date; updatedAt?: Date }>({
                pid: 1, outcome: 1, reviewedAt: 1, updatedAt: 1,
            })
            .toArray(),
        mistakeColl()
            .find({
                domainId,
                uid,
                archived: { $ne: true },
                $or: [
                    { fixedAt: { $gte: lookbackStartDate } },
                    { 'consolidation.passedAt': { $gte: lookbackStartDate } },
                    { status: 'mastered', verifiedAt: { $gte: lookbackStartDate } },
                    { status: 'mastered', verifiedAt: { $exists: false }, updatedAt: { $gte: lookbackStartDate } },
                ],
            })
            .project<{
                _id: ObjectId;
                status: string;
                fixedAt?: Date;
                verifiedAt?: Date;
                updatedAt?: Date;
                consolidation?: { passedAt?: Date };
            }>({
                _id: 1,
                status: 1,
                fixedAt: 1,
                verifiedAt: 1,
                updatedAt: 1,
                'consolidation.passedAt': 1,
            })
            .toArray(),
        getClaimedWeeklyStreakKeys(domainId, uid).catch(() => [] as string[]),
        loadDiamondConfig(domainId).catch(() => null),
    ]);

    const partialCheckPids = new Set<number>();
    for (const rec of acRecords) {
        if (rec.status !== STATUS.STATUS_ACCEPTED && Number(rec.pid) > 0) partialCheckPids.add(Number(rec.pid));
    }
    for (const doc of scratchActiveDocs) {
        if (doc.status === 'partial' && Number(doc.pid) > 0) partialCheckPids.add(Number(doc.pid));
    }
    for (const doc of pythonActiveDocs) {
        if (doc.outcome === 'partial' && Number(doc.pid) > 0) partialCheckPids.add(Number(doc.pid));
    }
    const partialEligiblePids = new Set<number>();
    if (partialCheckPids.size) {
        const pdocs = await ProblemModel.getMulti(domainId, {
            docId: { $in: [...partialCheckPids] },
            hidden: false,
        }).project({ docId: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1 }).toArray();
        for (const pdoc of pdocs) {
            if (isChallengePartialEligibleProblem(pdoc as any)) partialEligiblePids.add(pdoc.docId);
        }
    }

    const acTimestamps: number[] = [];
    for (const rec of acRecords) {
        if (rec.status !== STATUS.STATUS_ACCEPTED && !partialEligiblePids.has(Number(rec.pid))) continue;
        const at = rec.judgeAt instanceof Date
            ? rec.judgeAt.getTime()
            : (rec._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN);
        if (Number.isFinite(at) && at >= lookbackStartMs) {
            acTimestamps.push(at);
        }
    }
    for (const doc of scratchActiveDocs) {
        if (doc.status === 'partial' && !partialEligiblePids.has(Number(doc.pid))) continue;
        const dt = doc.reviewedAt instanceof Date ? doc.reviewedAt : doc.updatedAt;
        const at = dt instanceof Date ? dt.getTime() : NaN;
        if (Number.isFinite(at) && at >= lookbackStartMs) acTimestamps.push(at);
    }
    for (const doc of pythonActiveDocs) {
        if (doc.outcome === 'partial' && !partialEligiblePids.has(Number(doc.pid))) continue;
        const dt = doc.reviewedAt instanceof Date ? doc.reviewedAt : doc.updatedAt;
        const at = dt instanceof Date ? dt.getTime() : NaN;
        if (Number.isFinite(at) && at >= lookbackStartMs) acTimestamps.push(at);
    }

    const mistakeFixEvents: MistakeFixEvent[] = [];
    for (const doc of mistakeDocs) {
        const mistakeId = doc._id ? doc._id.toHexString() : undefined;
        const candidates: Array<Date | undefined> = [
            doc.fixedAt,
            doc.consolidation?.passedAt,
            doc.status === 'mastered' ? (doc.verifiedAt ?? doc.updatedAt) : undefined,
        ];
        for (const dt of candidates) {
            if (dt instanceof Date && Number.isFinite(dt.getTime()) && dt.getTime() >= lookbackStartMs) {
                mistakeFixEvents.push({ timestamp: dt, mistakeId });
            }
        }
    }

    const sr = diamondConfig?.studyRewards;
    return computeWeeklyStreak({
        acTimestamps,
        mistakeFixEvents,
        now,
        claimedWeekKeys,
        rewardTiers: sr
            ? {
                week1: sr.streakWeek1,
                week2to3: sr.streakWeek2to3,
                week4to7: sr.streakWeek4to7,
                week8Plus: sr.streakWeek8Plus,
            }
            : undefined,
    });
}

/** 统计分配给该生且进行中（未截止）的课后作业的真实完成项与总必做项（与 homeworkScope 同口径） */
export async function getUserActiveHomeworkProgress(
    domainId: string,
    uid: number,
): Promise<HomeworkQuestInput> {
    const groups = await myHomeworkGroups(domainId, uid);
    if (!groups.length) {
        return { totalHomeworks: 0, totalItems: 0, doneItems: 0 };
    }
    const list = await ContestModel.getMulti(domainId, {
        rule: 'homework',
        assign: { $in: groups },
    }).toArray();
    const activeTdocs = list.filter((tdoc) => !ContestModel.isDone(tdoc));
    if (!activeTdocs.length) {
        return { totalHomeworks: 0, totalItems: 0, doneItems: 0 };
    }

    const ids = activeTdocs.map((tdoc) => tdoc.docId);
    const allJcLevels = parseJoycodeLevelIds(
        activeTdocs.flatMap((tdoc) => parseJoycodeLevelIds((tdoc as any).joycodeLevels)),
    );

    const [rows, artworks, jcProgress, creditMaps] = await Promise.all([
        ContestModel.getMultiStatus(domainId, {
            uid,
            docId: { $in: ids },
            attend: { $gte: 1 },
        }).project({ docId: 1, journal: 1 }).toArray(),
        listLatestTurtleArtworksForHomeworks(domainId, ids, [uid]),
        allJcLevels.length ? fetchJoycodeProgress([uid], allJcLevels).catch(() => null) : Promise.resolve(null),
        Promise.all(
            activeTdocs.map((tdoc) => ContestModel.homeworkHistoricalCredits(tdoc, [uid]).catch(() => new Map())),
        ),
    ]);

    const outcomesByTid = new Map<string, Map<number, string>>();
    for (const artwork of artworks) {
        const key = String(artwork.tid);
        if (!outcomesByTid.has(key)) outcomesByTid.set(key, new Map());
        outcomesByTid.get(key)!.set(artwork.pid, artwork.outcome);
    }
    const journalByTid = new Map<string, any[]>();
    for (const row of rows as any[]) {
        journalByTid.set(String(row.docId), row.journal || []);
    }
    const jcStudent = jcProgress?.students?.[String(uid)];

    let totalItems = 0;
    let doneItems = 0;

    for (let idx = 0; idx < activeTdocs.length; idx += 1) {
        const tdoc = activeTdocs[idx];
        const key = String(tdoc.docId);
        const requiredPids = homeworkRequiredPids(tdoc, uid);
        const jcLevels = parseJoycodeLevelIds((tdoc as any).joycodeLevels);
        const itemCount = requiredPids.length + jcLevels.length;
        if (!itemCount) continue;

        totalItems += itemCount;
        if ((tdoc as any).homeworkCompletedAt) {
            doneItems += itemCount;
            continue;
        }

        if (requiredPids.length) {
            const rawJournal = journalByTid.get(key) || [];
            const journal = ContestModel.homeworkCreditJournal(rawJournal, creditMaps[idx]?.get(uid));
            const lastStatusByPid = new Map<number, number>();
            for (const entry of journal) {
                if (requiredPids.includes(entry.pid)) {
                    lastStatusByPid.set(entry.pid, entry.status);
                }
            }
            const artworkMap = outcomesByTid.get(key);
            for (const pid of requiredPids) {
                const passed = artworkMap?.has(pid)
                    ? artworkMap.get(pid) === 'accepted'
                    : lastStatusByPid.get(pid) === STATUS.STATUS_ACCEPTED;
                if (passed) doneItems += 1;
            }
        }

        if (jcLevels.length && jcProgress) {
            const lang = normalizeJoycodeLang((tdoc as any).joycodeLang);
            for (const lid of jcLevels) {
                const ev = evaluateJoycodeLevel(jcStudent, lid, lang, jcProgress.thresholds?.[lid] ?? 1);
                if (ev.passed) doneItems += 1;
            }
        }
    }

    return {
        totalHomeworks: activeTdocs.length,
        totalItems,
        doneItems,
    };
}

export interface WeeklyQuestsSummary extends WeeklyQuestsEvaluation {
    weekKey: string;
    reward: {
        weekKey: string;
        amount: number;
        allCleared: boolean;
        claimed: boolean;
        canClaim: boolean;
        claimUrl: string;
    };
}

/**
 * 统一汇总本周闯关主线 4 关通关状态与全通紫钻奖励（供总览页渲染与 /study/weekly-quest/claim 服务端强校验共用）
 */
export async function getUserWeeklyQuestsSummary(
    domainId: string,
    uid: number,
    options: {
        claimUrl?: string;
        weeklyStreak?: WeeklyStreakSummary | null;
        planSummary?: {
            plan?: unknown;
            quotaProgress?: {
                codeDone: number;
                codeTarget: number;
                theoryDone: number;
                theoryTarget: number;
                reviewDone: number;
                reviewTarget: number;
                overallPct?: number;
            } | null;
            syllabusCoveragePct?: number;
            syllabusCoverageBeforeWeekPct?: number;
        } | null;
        claimedQuestKeys?: string[];
        now?: Date;
    } = {},
): Promise<WeeklyQuestsSummary> {
    const now = options.now || new Date();
    const [homeworkProgress, streakSummary, claimedQuestKeys, diamondConfig] = await Promise.all([
        getUserActiveHomeworkProgress(domainId, uid).catch(() => ({
            totalHomeworks: 0,
            totalItems: 0,
            doneItems: 0,
        })),
        options.weeklyStreak !== undefined
            ? Promise.resolve(options.weeklyStreak)
            : getUserWeeklyStreakSummary(domainId, uid, now).catch(() => null),
        options.claimedQuestKeys !== undefined
            ? Promise.resolve(options.claimedQuestKeys)
            : getClaimedWeeklyQuestKeys(domainId, uid).catch(() => [] as string[]),
        loadDiamondConfig(domainId).catch(() => null),
    ]);

    const planSummary = options.planSummary ?? null;
    const hasPlan = Boolean(planSummary?.plan);
    const evalResult = evaluateWeeklyQuests({
        homework: homeworkProgress,
        streak: streakSummary,
        quota: hasPlan ? planSummary?.quotaProgress : null,
        syllabus: {
            hasPlan,
            currentPct: hasPlan ? (planSummary?.syllabusCoveragePct ?? 0) : 0,
            beforePct: hasPlan
                ? (planSummary?.syllabusCoverageBeforeWeekPct ?? planSummary?.syllabusCoveragePct ?? 0)
                : 0,
        },
    });

    const weekKey = streakSummary?.weekKey || getShanghaiWeekKey(now);
    const claimed = claimedQuestKeys.includes(weekKey);
    const questRewardAmount = diamondConfig?.studyRewards?.weeklyQuestReward ?? WEEKLY_QUEST_REWARD_AMOUNT;

    return {
        ...evalResult,
        weekKey,
        reward: {
            weekKey,
            amount: questRewardAmount,
            allCleared: evalResult.allCleared,
            claimed,
            canClaim: evalResult.allCleared && !claimed,
            claimUrl: options.claimUrl || '/study/weekly-quest/claim',
        },
    };
}

/**
 * 汇总 `/study/analytics` 顶部「课后作业 + 错题订正」4 步领钻主线状态（单周最高 160 紫钻）：
 * - 实时读取本周进行中作业完成度、本周错题订正去重数与当前未掌握错题数、本周有效刷题去重数与已领步骤 key。
 */
export async function getUserAnalyticsMissionSummary(
    domainId: string,
    uid: number,
    options: {
        claimUrl?: string;
        now?: Date;
    } = {},
): Promise<AnalyticsMissionSummary> {
    const now = options.now || new Date();
    const weekKey = getShanghaiWeekKey(now);
    const weekStartMs = startOfShanghaiWeekMs(now);
    const weekStartDate = new Date(weekStartMs);

    const [
        homeworkProgress,
        totalUnmasteredMistakes,
        weekReviewedMistakes,
        weekRecords,
        claimedKeys,
    ] = await Promise.all([
        getUserActiveHomeworkProgress(domainId, uid).catch(() => ({
            totalHomeworks: 0,
            totalItems: 0,
            doneItems: 0,
        })),
        mistakeColl().countDocuments({
            domainId,
            uid,
            archived: { $ne: true },
            status: { $ne: 'mastered' },
        }).catch(() => 0),
        mistakeColl().countDocuments({
            domainId,
            uid,
            archived: { $ne: true },
            $or: [
                { fixedAt: { $gte: weekStartDate } },
                { 'consolidation.passedAt': { $gte: weekStartDate } },
                { status: 'mastered', verifiedAt: { $gte: weekStartDate } },
                { status: 'mastered', verifiedAt: { $exists: false }, updatedAt: { $gte: weekStartDate } },
            ],
        }).catch(() => 0),
        RecordModel.coll.find({
            domainId,
            uid,
            contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            $or: [
                { status: STATUS.STATUS_ACCEPTED },
                { score: { $gte: CHALLENGE_PARTIAL_MIN_SCORE } },
            ],
            judgeAt: { $gte: weekStartDate },
        }).project<{ pid: number; status: number }>({ pid: 1, status: 1 }).toArray().catch(() => []),
        getClaimedAnalyticsMissionKeys(domainId, uid).catch(() => [] as string[]),
    ]);

    const acPids = new Set<number>();
    const partialCheckPids = new Set<number>();
    for (const r of weekRecords) {
        const pid = Number(r.pid);
        if (!Number.isInteger(pid) || pid <= 0) continue;
        if (r.status === STATUS.STATUS_ACCEPTED) {
            acPids.add(pid);
        } else {
            partialCheckPids.add(pid);
        }
    }
    if (partialCheckPids.size) {
        const pdocs = await ProblemModel.getMulti(domainId, {
            docId: { $in: [...partialCheckPids] },
            hidden: false,
        }).project({ docId: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1 }).toArray();
        for (const pdoc of pdocs) {
            if (isChallengePartialEligibleProblem(pdoc as any)) {
                acPids.add(pdoc.docId);
            }
        }
    }

    return evaluateAnalyticsMissionChain({
        weekKey,
        homework: homeworkProgress,
        totalUnmasteredMistakes,
        weekReviewedMistakes,
        weekSolvedCount: acPids.size,
        claimedKeys,
        claimUrl: options.claimUrl || '/study/analytics/mission/claim',
    });
}

/** 校验用户在指定 Asia/Shanghai 自然日内是否存在至少 1 条有效刷题记录（AC、作品通过，或 d3+ 挑战达标） */
export async function hasUserAcOnShanghaiDay(
    domainId: string,
    uid: number,
    now: Date = new Date(),
): Promise<boolean> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1) return false;
    const dayStartMs = startOfShanghaiDayMs(now);
    const dayEndMs = dayStartMs + DAY_MS;
    const dayStartDate = new Date(dayStartMs);
    const dayEndDate = new Date(dayEndMs);
    const startOid = ObjectId.createFromTime(Math.max(0, Math.floor((dayStartMs - 1000) / 1000)));
    const endOid = ObjectId.createFromTime(Math.max(0, Math.floor((dayEndMs + 1000) / 1000)));
    const [rows, scratchRows, pythonRows] = await Promise.all([
        RecordModel.coll
            .find({
                domainId,
                uid,
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
                _id: { $gte: startOid, $lt: endOid },
                $or: [
                    { status: STATUS.STATUS_ACCEPTED },
                    { score: { $gte: CHALLENGE_PARTIAL_MIN_SCORE } },
                ],
            })
            .project<{ _id: ObjectId; pid: number; status?: number; score?: number; judgeAt?: Date }>({
                _id: 1, pid: 1, status: 1, score: 1, judgeAt: 1,
            })
            .limit(40)
            .toArray(),
        db.collection('dtoj_scratch_problem_submission')
            .find({
                domainId,
                uid,
                status: { $in: ['approved', 'partial'] },
                reviewedAt: { $gte: dayStartDate, $lt: dayEndDate },
            })
            .project<{ pid: number; status: string }>({ pid: 1, status: 1 })
            .limit(20)
            .toArray(),
        db.collection('dtoj_turtle_artwork')
            .find({
                domainId,
                uid,
                outcome: { $in: ['accepted', 'partial'] },
                $or: [
                    { reviewedAt: { $gte: dayStartDate, $lt: dayEndDate } },
                    { reviewedAt: { $exists: false }, updatedAt: { $gte: dayStartDate, $lt: dayEndDate } },
                ],
            })
            .project<{ pid: number; outcome: string }>({ pid: 1, outcome: 1 })
            .limit(20)
            .toArray(),
    ]);
    const partialCandidatePids = new Set<number>();
    for (const rec of rows) {
        const at = rec.judgeAt instanceof Date
            ? rec.judgeAt.getTime()
            : (rec._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN);
        if (!Number.isFinite(at) || at < dayStartMs || at >= dayEndMs) continue;
        if (rec.status === STATUS.STATUS_ACCEPTED) return true;
        if (Number(rec.pid) > 0) partialCandidatePids.add(Number(rec.pid));
    }
    for (const doc of scratchRows) {
        if (doc.status === 'approved') return true;
        if (Number(doc.pid) > 0) partialCandidatePids.add(Number(doc.pid));
    }
    for (const doc of pythonRows) {
        if (doc.outcome === 'accepted') return true;
        if (Number(doc.pid) > 0) partialCandidatePids.add(Number(doc.pid));
    }
    if (!partialCandidatePids.size) return false;
    const pdocs = await ProblemModel.getMulti(domainId, {
        docId: { $in: [...partialCandidatePids] },
        hidden: false,
    }).project({ docId: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1 }).toArray();
    return pdocs.some((pdoc) => isChallengePartialEligibleProblem(pdoc as any));
}
