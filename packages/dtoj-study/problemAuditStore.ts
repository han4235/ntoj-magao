import {
    db,
    Logger,
    ObjectId,
    ProblemModel,
    TrainingModel,
    UserModel,
} from 'hydrooj';
import { requestHomeworkAiFeedback } from '../dtoj-ui/homeworkGrading';
import { courseGespSummary, courseScratchSummary } from '../dtoj-training/data';
import {
    AI_AUDIT_VERDICT_LABELS,
    AI_CHAPTER_FIT_LABELS,
    parseCustomProblemTokens,
    reviewProblemWithAi,
    type AiAuditVerdict,
    type AiChapterFit,
    type AiReviewScope,
} from './problemAuditAi';
import {
    AUDIT_ISSUE_LABELS,
    AUDIT_LANGUAGE_LABELS,
    AUDIT_RULE_VERSIONS,
    auditCourseChapterProblem,
    detectOfficialGespAnchor,
    formatAuditDifficulty,
    isObjectiveProblemDoc,
    isTheoryCourseTitle,
    resolveChapterLevel,
    resolveSuggestedMigrationTarget,
    shouldScanInIncrementalMode,
    sortChapterPidsByDifficulty,
    stripChapterPrefix,
    type AuditConfidence,
    type AuditIssueType,
    type AuditLanguage,
    type AuditMigrationCandidateChapter,
    type AuditSuggestedMigration,
    type SortableProblemMeta,
} from './problemAuditRubric';
import { formatStudyDateTime } from './store';

export const PROBLEM_AUDIT_JOBS_COLL = 'dtoj_problem_audit_jobs';
export const PROBLEM_AUDIT_SUGGESTIONS_COLL = 'dtoj_problem_audit_suggestions';
export const PROBLEM_AUDIT_BATCHES_COLL = 'dtoj_problem_audit_batches';

export type AuditScanMode = 'incremental' | 'full' | 'ai_review';
export type AuditJobStatus = 'running' | 'completed' | 'failed';
export type AuditSuggestionStatus = 'pending' | 'applied' | 'rejected' | 'rolled_back';

export interface ProblemAuditJobDoc {
    _id: ObjectId;
    domainId: string;
    language: AuditLanguage;
    mode: AuditScanMode;
    ruleVersion: string;
    includeLocked: boolean;
    includeObjective?: boolean;
    status: AuditJobStatus;
    totalCount: number;
    scannedCount: number;
    skippedLockedCount: number;
    skippedUpToDateCount: number;
    issueCount: number;
    highCount: number;
    mediumCount: number;
    triggeredBy: number;
    errorMessage?: string;
    startedAt: Date;
    finishedAt?: Date;
}

export interface ProblemAuditAiReviewMeta {
    verdict: AiAuditVerdict;
    suggestedDifficulty: number | null;
    chapterFit: AiChapterFit;
    suggestedChapterHint: string;
    confidence: AuditConfidence;
    reason: string;
    reviewedAt: Date;
}

export interface ProblemAuditSuggestionDoc {
    _id: ObjectId;
    domainId: string;
    jobId: ObjectId;
    language: AuditLanguage;
    ruleVersion: string;
    docId: number;
    pidSlug: string;
    problemTitle: string;
    trainingId: string;
    trainingTitle: string;
    nodeId: number;
    chapterTitle: string;
    chapterLevelLabel: string;
    issueType: AuditIssueType;
    confidence: AuditConfidence;
    autoApplySafe: boolean;
    reason: string;
    currentDifficulty: number | null;
    suggestedDifficulty: number | null;
    suggestedMigration?: AuditSuggestedMigration | null;
    aiReview?: ProblemAuditAiReviewMeta;
    status: AuditSuggestionStatus;
    batchId?: ObjectId;
    handledBy?: number;
    handledAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

export interface ProblemAuditBatchProblemChange {
    docId: number;
    beforeDifficulty: number | null;
    afterDifficulty: number | null;
    beforeAuditRuleVersion?: string;
    suggestionId?: ObjectId;
}

export interface ProblemAuditBatchChapterChange {
    trainingId: string;
    trainingTitle: string;
    nodeId: number;
    chapterTitle: string;
    beforePids: number[];
    afterPids: number[];
}

export interface ProblemAuditBatchDoc {
    _id: ObjectId;
    domainId: string;
    language: AuditLanguage;
    kind: 'apply_suggestions' | 'sort_chapters' | 'migrate_problems';
    summary: string;
    appliedBy: number;
    appliedAt: Date;
    problemChanges: ProblemAuditBatchProblemChange[];
    chapterChanges: ProblemAuditBatchChapterChange[];
    rolledBackAt?: Date;
    rolledBackBy?: number;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_problem_audit_jobs: ProblemAuditJobDoc;
        dtoj_problem_audit_suggestions: ProblemAuditSuggestionDoc;
        dtoj_problem_audit_batches: ProblemAuditBatchDoc;
    }
}

const logger = new Logger('dtoj-problem-audit');

let auditIndexPromise: Promise<void> | null = null;
const runningJobKeys = new Set<string>();

function jobsColl() {
    return db.collection(PROBLEM_AUDIT_JOBS_COLL);
}

function suggestionsColl() {
    return db.collection(PROBLEM_AUDIT_SUGGESTIONS_COLL);
}

function batchesColl() {
    return db.collection(PROBLEM_AUDIT_BATCHES_COLL);
}

function trainingIdHex(tdoc: any): string {
    const id = tdoc?.docId || tdoc?._id;
    return id instanceof ObjectId ? id.toHexString() : String(id || '');
}

function inferTrainingLanguage(tdoc: any): AuditLanguage {
    const rawLang = String(tdoc?.dtoj?.language || tdoc?.language || '').trim().toLowerCase();
    if (rawLang === 'scratch' || rawLang === 'python' || rawLang === 'cpp') return rawLang;
    const title = String(tdoc?.title || '');
    const tags = Array.isArray(tdoc?.tag) ? tdoc.tag.map((t: unknown) => String(t || '')).join(' ') : '';
    const hay = `${title} ${tags}`;
    if (/scratch/i.test(hay) || tdoc?.dtoj?.scratchTask) return 'scratch';
    if (/(?:python|海龟|turtle|cie等考)/i.test(hay)) return 'python';
    return 'cpp';
}

function isChapterSortSkipped(tdoc: any, nodeId: number): boolean {
    const lessons = tdoc?.dtoj?.lessons;
    if (Array.isArray(lessons) && lessons.length > 0) return true;
    const locked = tdoc?.dtoj?.sortLockedNodes;
    if (Array.isArray(locked) && locked.map(Number).includes(Number(nodeId))) return true;
    return false;
}

function buildMigrationCandidatesForLanguage(
    allTrainings: any[],
    language: AuditLanguage,
): AuditMigrationCandidateChapter[] {
    const out: AuditMigrationCandidateChapter[] = [];
    for (const tdoc of allTrainings) {
        if (inferTrainingLanguage(tdoc) !== language) continue;
        const tid = trainingIdHex(tdoc);
        const tTitle = String(tdoc?.title || '未命名课程').trim();
        const isLessonLocked = Array.isArray(tdoc?.dtoj?.lessons) && tdoc.dtoj.lessons.length > 0;
        let courseLevelFallback = '';
        if (language === 'scratch') {
            const sc = courseScratchSummary(tdoc);
            if (sc.stages.length === 1) courseLevelFallback = sc.stages[0];
        } else {
            const gs = courseGespSummary(tdoc);
            if (gs.levels.length === 1) courseLevelFallback = gs.levels[0];
        }
        for (const node of tdoc?.dag || []) {
            const nodeId = Number(node?._id);
            const chTitle = String(node?.title || `章节 #${nodeId}`).trim();
            const info = resolveChapterLevel({
                language,
                trainingId: tid,
                trainingTitle: tTitle,
                nodeId,
                chapterTitle: chTitle,
                courseLevelFallback,
            });
            out.push({
                trainingId: tid,
                trainingTitle: tTitle,
                nodeId,
                chapterTitle: chTitle,
                cleanChapterTitle: stripChapterPrefix(chTitle),
                levelKey: info.levelKey,
                levelLabel: info.levelLabel,
                isTheory: isTheoryCourseTitle(tTitle, chTitle),
                isLessonLocked,
            });
        }
    }
    return out;
}

function isMigratableIssueType(issueType: AuditIssueType): boolean {
    return issueType === 'level_mismatch' || issueType === 'objective_misplaced' || issueType === 'ai_semantic_review';
}

export async function ensureProblemAuditIndexes(): Promise<void> {
    if (auditIndexPromise) return auditIndexPromise;
    auditIndexPromise = Promise.all([
        jobsColl().createIndex({ domainId: 1, language: 1, startedAt: -1 }),
        suggestionsColl().createIndex({ domainId: 1, language: 1, status: 1, confidence: 1, createdAt: -1 }),
        suggestionsColl().createIndex({ domainId: 1, docId: 1, status: 1 }),
        batchesColl().createIndex({ domainId: 1, language: 1, appliedAt: -1 }),
    ]).then(() => undefined).catch((err) => {
        auditIndexPromise = null;
        throw err;
    });
    return auditIndexPromise;
}

export function parseAuditLanguage(raw: unknown): AuditLanguage {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'python' || s === 'scratch') return s;
    return 'cpp';
}

/** 发起异步后台题库体检扫描任务（同域同语言防并发重入） */
export async function startProblemAuditJob(params: {
    domainId: string;
    language: AuditLanguage;
    mode: AuditScanMode;
    includeLocked?: boolean;
    includeObjective?: boolean;
    triggeredBy: number;
}): Promise<{ job: ProblemAuditJobDoc; alreadyRunning: boolean }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, mode, triggeredBy } = params;
    const includeLocked = Boolean(params.includeLocked && mode === 'full');
    const includeObjective = Boolean(params.includeObjective);
    const lockKey = `${domainId}:${language}`;

    if (runningJobKeys.has(lockKey)) {
        const existing = await jobsColl().findOne(
            { domainId, language, status: 'running' },
            { sort: { startedAt: -1 } },
        );
        if (existing) return { job: existing, alreadyRunning: true };
    }

    const ruleVersion = AUDIT_RULE_VERSIONS[language];
    const now = new Date();
    const job: ProblemAuditJobDoc = {
        _id: new ObjectId(),
        domainId,
        language,
        mode,
        ruleVersion,
        includeLocked,
        includeObjective,
        status: 'running',
        totalCount: 0,
        scannedCount: 0,
        skippedLockedCount: 0,
        skippedUpToDateCount: 0,
        issueCount: 0,
        highCount: 0,
        mediumCount: 0,
        triggeredBy,
        startedAt: now,
    };
    await jobsColl().insertOne(job);

    runningJobKeys.add(lockKey);
    setImmediate(() => {
        runAuditJobInBackground(job).catch((err) => {
            logger.error('runAuditJobInBackground uncaught error: %o', err);
        }).finally(() => {
            runningJobKeys.delete(lockKey);
        });
    });

    return { job, alreadyRunning: false };
}

async function runAuditJobInBackground(job: ProblemAuditJobDoc): Promise<void> {
    const { domainId, language, mode, ruleVersion, includeLocked } = job;
    const includeObjective = Boolean(job.includeObjective);
    try {
        const allTrainings = await TrainingModel.getMulti(domainId, {})
            .sort({ pin: -1, _id: -1 })
            .toArray();
        const langTrainings = allTrainings.filter((t) => inferTrainingLanguage(t) === language);
        const migrationCandidates = buildMigrationCandidatesForLanguage(langTrainings, language);

        interface ChapterEntry {
            trainingId: string;
            trainingTitle: string;
            nodeId: number;
            chapterTitle: string;
            courseLevelFallback: string;
            pid: number;
        }

        const entries: ChapterEntry[] = [];
        const allPidSet = new Set<number>();
        for (const tdoc of langTrainings) {
            const tid = trainingIdHex(tdoc);
            const tTitle = String(tdoc?.title || '未命名课程').trim();
            let courseLevelFallback = '';
            if (language === 'scratch') {
                const sc = courseScratchSummary(tdoc);
                if (sc.stages.length === 1) courseLevelFallback = sc.stages[0];
            } else {
                const gs = courseGespSummary(tdoc);
                if (gs.levels.length === 1) courseLevelFallback = gs.levels[0];
            }

            const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];
            for (const node of dag) {
                const nodeId = Number(node?._id);
                const chTitle = String(node?.title || `章节 #${nodeId}`).trim();
                const pids = Array.isArray(node?.pids) ? node.pids : [];
                for (const rawPid of pids) {
                    const pid = Number(rawPid);
                    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
                    allPidSet.add(pid);
                    entries.push({
                        trainingId: tid,
                        trainingTitle: tTitle,
                        nodeId,
                        chapterTitle: chTitle,
                        courseLevelFallback,
                        pid,
                    });
                }
            }
        }

        const allPids = [...allPidSet];
        const pdocById = new Map<number, any>();
        for (let i = 0; i < allPids.length; i += 300) {
            const chunk = allPids.slice(i, i + 300);
            const docs = await ProblemModel.getMulti(domainId, { docId: { $in: chunk } }, [
                '_id',
                'docId',
                'pid',
                'title',
                'difficulty',
                'tag',
                'config',
                'nSubmit',
                'nAccept',
                'hidden',
                'auditRuleVersion',
                'auditCheckedAt',
                'auditManualLock',
                'updateAt',
            ] as any).toArray();
            for (const pdoc of docs) {
                if (!pdoc?.hidden) {
                    pdocById.set(Number(pdoc.docId), pdoc);
                }
            }
        }

        // 过滤实际可见且存在的条目（默认跳过理论客观试卷，仅在显式勾选包含理论客观试卷时纳入扫描）
        const visibleEntries = entries.filter((e) => {
            const pdoc = pdocById.get(e.pid);
            if (!pdoc) return false;
            if (!includeObjective && isObjectiveProblemDoc(pdoc)) return false;
            return true;
        });
        await jobsColl().updateOne(
            { _id: job._id },
            { $set: { totalCount: visibleEntries.length } },
        );

        let scannedCount = 0;
        let skippedLockedCount = 0;
        let skippedUpToDateCount = 0;
        let issueCount = 0;
        let highCount = 0;
        let mediumCount = 0;

        const scannedDocIds = new Set<number>();
        const newSuggestions: ProblemAuditSuggestionDoc[] = [];
        const now = new Date();

        // 若是全量扫描，清理该语言旧的待处理建议，重新生成最新体检结果
        if (mode === 'full') {
            await suggestionsColl().deleteMany({
                domainId,
                language,
                status: 'pending',
            });
        }

        const incrementalCheckedDocIds = new Set<number>();

        for (let i = 0; i < visibleEntries.length; i += 1) {
            const entry = visibleEntries[i];
            const pdoc = pdocById.get(entry.pid);
            if (!pdoc) continue;

            const isLocked = Boolean(pdoc.auditManualLock);
            if (isLocked && !includeLocked) {
                skippedLockedCount += 1;
                continue;
            }

            if (mode === 'incremental') {
                // 新题增量扫描严格只检查「近 30 天内新录入（带 new 标记）」且「从未体检过」的题目
                if (!shouldScanInIncrementalMode(pdoc, now.getTime())) {
                    skippedUpToDateCount += 1;
                    continue;
                }
                incrementalCheckedDocIds.add(entry.pid);
            }

            scannedCount += 1;
            scannedDocIds.add(entry.pid);

            const findings = auditCourseChapterProblem(
                {
                    docId: Number(pdoc.docId),
                    pid: String(pdoc.pid || `P${pdoc.docId}`),
                    title: String(pdoc.title || ''),
                    difficulty: pdoc.difficulty,
                    tag: Array.isArray(pdoc.tag) ? pdoc.tag : [],
                    config: pdoc.config,
                    nSubmit: pdoc.nSubmit,
                    nAccept: pdoc.nAccept,
                },
                {
                    language,
                    trainingId: entry.trainingId,
                    trainingTitle: entry.trainingTitle,
                    nodeId: entry.nodeId,
                    chapterTitle: entry.chapterTitle,
                    courseLevelFallback: entry.courseLevelFallback,
                },
            );

            for (const f of findings) {
                issueCount += 1;
                if (f.confidence === 'high') highCount += 1;
                else mediumCount += 1;
                const suggestedMigration = isMigratableIssueType(f.issueType)
                    ? resolveSuggestedMigrationTarget({
                        issueType: f.issueType,
                        language,
                        currentTrainingId: entry.trainingId,
                        currentTrainingTitle: entry.trainingTitle,
                        currentNodeId: entry.nodeId,
                        currentChapterTitle: entry.chapterTitle,
                        pdoc: {
                            pid: String(pdoc.pid || `P${pdoc.docId}`),
                            title: String(pdoc.title || ''),
                            tag: Array.isArray(pdoc.tag) ? pdoc.tag : [],
                        },
                        reason: f.reason,
                        candidates: migrationCandidates,
                    })
                    : null;
                newSuggestions.push({
                    _id: new ObjectId(),
                    domainId,
                    jobId: job._id,
                    language,
                    ruleVersion,
                    docId: Number(pdoc.docId),
                    pidSlug: String(pdoc.pid || `P${pdoc.docId}`),
                    problemTitle: String(pdoc.title || `题目 #${pdoc.docId}`),
                    trainingId: entry.trainingId,
                    trainingTitle: entry.trainingTitle,
                    nodeId: entry.nodeId,
                    chapterTitle: entry.chapterTitle,
                    chapterLevelLabel: f.chapterLevelLabel,
                    issueType: f.issueType,
                    confidence: f.confidence,
                    autoApplySafe: f.autoApplySafe,
                    reason: f.reason,
                    currentDifficulty: f.currentDifficulty,
                    suggestedDifficulty: f.suggestedDifficulty,
                    ...(suggestedMigration ? { suggestedMigration } : {}),
                    status: 'pending',
                    createdAt: now,
                    updatedAt: now,
                });
            }

            if ((i + 1) % 80 === 0 || i + 1 === visibleEntries.length) {
                await jobsColl().updateOne(
                    { _id: job._id },
                    {
                        $set: {
                            scannedCount,
                            skippedLockedCount,
                            skippedUpToDateCount,
                            issueCount,
                            highCount,
                            mediumCount,
                        },
                    },
                );
            }
        }

        if (mode === 'incremental' && incrementalCheckedDocIds.size > 0) {
            await suggestionsColl().deleteMany({
                domainId,
                language,
                status: 'pending',
                docId: { $in: [...incrementalCheckedDocIds] },
            });
        }

        if (newSuggestions.length > 0) {
            await suggestionsColl().insertMany(newSuggestions);
        }

        // 记录已扫描题目的 auditRuleVersion 与 auditCheckedAt（不修改题目难度/标签本身）
        const scannedArr = [...scannedDocIds];
        for (let i = 0; i < scannedArr.length; i += 300) {
            const chunk = scannedArr.slice(i, i + 300);
            await db.collection('document').updateMany(
                { domainId, docType: 10, docId: { $in: chunk } },
                { $set: { auditRuleVersion: ruleVersion, auditCheckedAt: now } },
            );
        }

        await jobsColl().updateOne(
            { _id: job._id },
            {
                $set: {
                    status: 'completed',
                    scannedCount,
                    skippedLockedCount,
                    skippedUpToDateCount,
                    issueCount,
                    highCount,
                    mediumCount,
                    finishedAt: new Date(),
                },
            },
        );
    } catch (err: any) {
        logger.error('runAuditJobInBackground failed: %o', err);
        await jobsColl().updateOne(
            { _id: job._id },
            {
                $set: {
                    status: 'failed',
                    errorMessage: String(err?.message || err || '未知扫描错误').slice(0, 300),
                    finishedAt: new Date(),
                },
            },
        );
    }
}

export async function getAuditJobStatus(domainId: string, jobId?: string, language?: AuditLanguage) {
    await ensureProblemAuditIndexes();
    let doc: ProblemAuditJobDoc | null = null;
    if (jobId && ObjectId.isValid(jobId)) {
        doc = await jobsColl().findOne({ _id: new ObjectId(jobId), domainId });
    } else if (language) {
        doc = await jobsColl().findOne({ domainId, language }, { sort: { startedAt: -1 } });
    }
    if (!doc) return null;
    const processed = doc.scannedCount + doc.skippedLockedCount + doc.skippedUpToDateCount;
    const pct = doc.totalCount > 0 ? Math.min(100, Math.round((processed / doc.totalCount) * 100)) : (doc.status === 'completed' ? 100 : 0);
    return {
        id: doc._id.toHexString(),
        language: doc.language,
        mode: doc.mode,
        ruleVersion: doc.ruleVersion,
        status: doc.status,
        totalCount: doc.totalCount,
        scannedCount: doc.scannedCount,
        skippedLockedCount: doc.skippedLockedCount,
        skippedUpToDateCount: doc.skippedUpToDateCount,
        issueCount: doc.issueCount,
        highCount: doc.highCount,
        mediumCount: doc.mediumCount,
        pct,
        errorMessage: doc.errorMessage || '',
        startedAtText: formatStudyDateTime(doc.startedAt),
        finishedAtText: doc.finishedAt ? formatStudyDateTime(doc.finishedAt) : '',
    };
}

export async function getProblemAuditDashboard(params: {
    domainId: string;
    language: AuditLanguage;
    confidence?: string;
    issueType?: string;
}) {
    await ensureProblemAuditIndexes();
    const { domainId, language } = params;
    const confidenceFilter = params.confidence === 'high' || params.confidence === 'medium' ? params.confidence : '';
    const issueTypeFilter = params.issueType && Object.hasOwn(AUDIT_ISSUE_LABELS, params.issueType)
        ? (params.issueType as AuditIssueType)
        : '';

    const pendingQuery: Record<string, any> = { domainId, language, status: 'pending' };
    if (confidenceFilter) pendingQuery.confidence = confidenceFilter;
    if (issueTypeFilter) pendingQuery.issueType = issueTypeFilter;

    const [
        latestJob,
        suggestions,
        totalPending,
        highPending,
        autoSafePending,
        allMigratablePendingDocs,
        recentBatches,
        lockedCount,
        allTrainings,
    ] = await Promise.all([
        jobsColl().findOne({ domainId, language }, { sort: { startedAt: -1 } }),
        suggestionsColl()
            .find(pendingQuery)
            .sort({ confidence: 1, autoApplySafe: -1, trainingTitle: 1, docId: 1 })
            .limit(200)
            .toArray(),
        suggestionsColl().countDocuments({ domainId, language, status: 'pending' }),
        suggestionsColl().countDocuments({ domainId, language, status: 'pending', confidence: 'high' }),
        suggestionsColl().countDocuments({ domainId, language, status: 'pending', confidence: 'high', autoApplySafe: true }),
        suggestionsColl()
            .find({
                domainId,
                language,
                status: 'pending',
                issueType: { $in: ['level_mismatch', 'objective_misplaced', 'ai_semantic_review'] },
            })
            .toArray(),
        batchesColl()
            .find({ domainId, language })
            .sort({ appliedAt: -1 })
            .limit(12)
            .toArray(),
        db.collection('document').countDocuments({ domainId, docType: 10, auditManualLock: true }),
        TrainingModel.getMulti(domainId, {}).sort({ pin: -1, _id: -1 }).toArray(),
    ]);

    const migrationCandidates = buildMigrationCandidatesForLanguage(allTrainings, language);
    const candidateKeySet = new Set(migrationCandidates.map((c) => `${c.trainingId}:${c.nodeId}`));
    const migDocIds = [...new Set(
        [...suggestions, ...allMigratablePendingDocs]
            .filter((s) => isMigratableIssueType(s.issueType))
            .map((s) => Number(s.docId))
            .filter((n) => Number.isSafeInteger(n) && n > 0),
    )];
    const migPdocMap = new Map<number, any>();
    for (let i = 0; i < migDocIds.length; i += 300) {
        const chunk = migDocIds.slice(i, i + 300);
        const docs = await ProblemModel.getMulti(domainId, { docId: { $in: chunk } }, ['docId', 'pid', 'title', 'tag'] as any).toArray();
        for (const p of docs) migPdocMap.set(Number(p.docId), p);
    }

    const resolveEffectiveMigration = (s: ProblemAuditSuggestionDoc): AuditSuggestedMigration | null => {
        if (!isMigratableIssueType(s.issueType)) return null;
        if (
            s.suggestedMigration
            && candidateKeySet.has(`${s.suggestedMigration.trainingId}:${s.suggestedMigration.nodeId}`)
            && !(s.suggestedMigration.trainingId === s.trainingId && s.suggestedMigration.nodeId === s.nodeId)
        ) {
            return s.suggestedMigration;
        }
        const pdoc = migPdocMap.get(Number(s.docId));
        return resolveSuggestedMigrationTarget({
            issueType: s.issueType,
            language: s.language,
            currentTrainingId: s.trainingId,
            currentTrainingTitle: s.trainingTitle,
            currentNodeId: s.nodeId,
            currentChapterTitle: s.chapterTitle,
            pdoc: pdoc
                ? { pid: String(pdoc.pid || s.pidSlug), title: String(pdoc.title || s.problemTitle), tag: Array.isArray(pdoc.tag) ? pdoc.tag : [] }
                : { pid: s.pidSlug, title: s.problemTitle, tag: [] },
            reason: s.reason,
            aiSuggestedChapterHint: s.aiReview?.suggestedChapterHint,
            candidates: migrationCandidates,
        });
    };

    const migratableDocSet = new Set<number>();
    for (const s of allMigratablePendingDocs) {
        if (resolveEffectiveMigration(s)) migratableDocSet.add(Number(s.docId));
    }
    const migratablePending = migratableDocSet.size;

    const courseChapters = allTrainings
        .filter((tdoc) => inferTrainingLanguage(tdoc) === language)
        .map((tdoc) => {
            const tid = trainingIdHex(tdoc);
            const chapters = (Array.isArray(tdoc?.dag) ? tdoc.dag : [])
                .map((node: any) => {
                    const nodeId = Number(node?._id);
                    const count = Array.isArray(node?.pids) ? node.pids.length : 0;
                    return {
                        key: `${tid}:${nodeId}`,
                        nodeId,
                        title: String(node?.title || `章节 #${nodeId}`).trim(),
                        count,
                    };
                })
                .filter((ch) => ch.count > 0);
            return {
                id: tid,
                title: String(tdoc?.title || '未命名课程').trim(),
                chapters,
            };
        })
        .filter((c) => c.chapters.length > 0);

    const actorUids = new Set<number>();
    if (latestJob?.triggeredBy) actorUids.add(latestJob.triggeredBy);
    for (const b of recentBatches) {
        if (b.appliedBy) actorUids.add(b.appliedBy);
        if (b.rolledBackBy) actorUids.add(b.rolledBackBy);
    }
    const udict = actorUids.size ? await UserModel.getList(domainId, [...actorUids]) : {};
    const nameOf = (uid?: number) => {
        if (!uid) return '';
        const u = udict[uid];
        return u?.displayName || u?.uname || `#${uid}`;
    };

    const suggestionViews = suggestions.map((s) => {
        const effMig = resolveEffectiveMigration(s);
        return {
            id: s._id.toHexString(),
            docId: s.docId,
            pidSlug: s.pidSlug,
            problemTitle: s.problemTitle,
            problemUrl: `/p/${encodeURIComponent(s.pidSlug || String(s.docId))}`,
            trainingId: s.trainingId,
            trainingTitle: s.trainingTitle,
            trainingUrl: `/training/${s.trainingId}`,
            nodeId: s.nodeId,
            chapterTitle: s.chapterTitle,
            chapterLevelLabel: s.chapterLevelLabel,
            issueType: s.issueType,
            issueLabel: AUDIT_ISSUE_LABELS[s.issueType] || s.issueType,
            confidence: s.confidence,
            confidenceLabel: s.confidence === 'high' ? '高置信度' : '中置信度',
            autoApplySafe: s.autoApplySafe,
            reason: s.reason,
            currentDifficultyText: formatAuditDifficulty(s.currentDifficulty, s.language),
            suggestedDifficultyText: s.suggestedDifficulty !== null
                ? formatAuditDifficulty(s.suggestedDifficulty, s.language)
                : '需人工处理',
            hasDifficultyFix: s.suggestedDifficulty !== null && s.suggestedDifficulty !== s.currentDifficulty,
            suggestedMigration: effMig
                ? {
                    ...effMig,
                    trainingUrl: `/training/${effMig.trainingId}`,
                }
                : null,
            hasMigrationFix: Boolean(effMig),
            aiReview: s.aiReview
                ? {
                    verdict: s.aiReview.verdict,
                    verdictLabel: AI_AUDIT_VERDICT_LABELS[s.aiReview.verdict] || s.aiReview.verdict,
                    chapterFit: s.aiReview.chapterFit,
                    chapterFitLabel: AI_CHAPTER_FIT_LABELS[s.aiReview.chapterFit] || '',
                    suggestedChapterHint: s.aiReview.suggestedChapterHint || '',
                    reason: s.aiReview.reason,
                    reviewedAtText: formatStudyDateTime(s.aiReview.reviewedAt),
                }
                : null,
            createdAtText: formatStudyDateTime(s.createdAt),
        };
    });

    const batchViews = recentBatches.map((b) => ({
        id: b._id.toHexString(),
        kind: b.kind,
        kindLabel: b.kind === 'sort_chapters'
            ? '章节排序'
            : b.kind === 'migrate_problems'
                ? '按建议迁移'
                : '应用体检建议',
        summary: b.summary,
        appliedByName: nameOf(b.appliedBy),
        appliedAtText: formatStudyDateTime(b.appliedAt),
        problemCount: b.problemChanges.length,
        chapterCount: b.chapterChanges.length,
        rolledBack: Boolean(b.rolledBackAt),
        rolledBackAtText: b.rolledBackAt ? formatStudyDateTime(b.rolledBackAt) : '',
        rolledBackByName: nameOf(b.rolledBackBy),
    }));

    const latestJobView = latestJob
        ? {
            id: latestJob._id.toHexString(),
            mode: latestJob.mode,
            modeLabel: latestJob.mode === 'full'
                ? '规则更新全量扫描'
                : latestJob.mode === 'ai_review'
                    ? 'AI 语义深度复核边界题'
                    : '新题增量扫描',
            status: latestJob.status,
            ruleVersion: latestJob.ruleVersion,
            totalCount: latestJob.totalCount,
            scannedCount: latestJob.scannedCount,
            skippedLockedCount: latestJob.skippedLockedCount,
            skippedUpToDateCount: latestJob.skippedUpToDateCount,
            issueCount: latestJob.issueCount,
            highCount: latestJob.highCount,
            mediumCount: latestJob.mediumCount,
            triggeredByName: nameOf(latestJob.triggeredBy),
            startedAtText: formatStudyDateTime(latestJob.startedAt),
            finishedAtText: latestJob.finishedAt ? formatStudyDateTime(latestJob.finishedAt) : '',
            errorMessage: latestJob.errorMessage || '',
        }
        : null;

    return {
        language,
        languageLabel: AUDIT_LANGUAGE_LABELS[language],
        ruleVersion: AUDIT_RULE_VERSIONS[language],
        latestJob: latestJobView,
        suggestions: suggestionViews,
        stats: {
            totalPending,
            highPending,
            autoSafePending,
            migratablePending,
            lockedCount,
        },
        batches: batchViews,
        courseChapters,
        courseChaptersJson: JSON.stringify(courseChapters).replace(/</g, '\\u003c'),
        filters: {
            confidence: confidenceFilter,
            issueType: issueTypeFilter,
        },
        issueTypeOptions: Object.entries(AUDIT_ISSUE_LABELS).map(([value, label]) => ({ value, label })),
    };
}

/** 内部工具：对指定训练集合的指定章节（或全部非锁定章节）按难度由易到难重排并返回变更快照 */
async function reorderTrainingChapters(params: {
    domainId: string;
    language: AuditLanguage;
    trainingFilterIds?: Set<string>;
    nodeFilterKeys?: Set<string>;
    byPassRate?: boolean;
}): Promise<{ chapterChanges: ProblemAuditBatchChapterChange[]; skippedChapters: number }> {
    const { domainId, language, trainingFilterIds, nodeFilterKeys, byPassRate } = params;
    const allTrainings = await TrainingModel.getMulti(domainId, {}).toArray();
    const targetTrainings = allTrainings.filter((tdoc) => {
        if (inferTrainingLanguage(tdoc) !== language) return false;
        if (trainingFilterIds && !trainingFilterIds.has(trainingIdHex(tdoc))) return false;
        return true;
    });

    const pidSet = new Set<number>();
    for (const tdoc of targetTrainings) {
        for (const node of tdoc?.dag || []) {
            for (const rawPid of node?.pids || []) {
                const pid = Number(rawPid);
                if (Number.isSafeInteger(pid) && pid > 0) pidSet.add(pid);
            }
        }
    }

    const pdocMap = new Map<number, SortableProblemMeta>();
    const allPids = [...pidSet];
    for (let i = 0; i < allPids.length; i += 300) {
        const chunk = allPids.slice(i, i + 300);
        const docs = await ProblemModel.getMulti(domainId, { docId: { $in: chunk } }, [
            'docId',
            'difficulty',
            'nSubmit',
            'nAccept',
        ] as any).toArray();
        for (const pdoc of docs) {
            pdocMap.set(Number(pdoc.docId), {
                difficulty: pdoc.difficulty,
                nSubmit: pdoc.nSubmit,
                nAccept: pdoc.nAccept,
            });
        }
    }

    const chapterChanges: ProblemAuditBatchChapterChange[] = [];
    let skippedChapters = 0;

    for (const tdoc of targetTrainings) {
        const tid = trainingIdHex(tdoc);
        const tTitle = String(tdoc?.title || '未命名课程').trim();
        const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];
        let trainingModified = false;
        const nextDag = dag.map((node: any) => {
            const nodeId = Number(node?._id);
            const key = `${tid}:${nodeId}`;
            if (nodeFilterKeys && !nodeFilterKeys.has(key)) return node;
            if (isChapterSortSkipped(tdoc, nodeId)) {
                skippedChapters += 1;
                return node;
            }
            const beforePids = Array.isArray(node?.pids)
                ? node.pids.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0)
                : [];
            const { sortedPids, changed } = sortChapterPidsByDifficulty(beforePids, pdocMap, {
                language,
                byPassRate,
            });
            if (!changed) return node;
            trainingModified = true;
            chapterChanges.push({
                trainingId: tid,
                trainingTitle: tTitle,
                nodeId,
                chapterTitle: String(node?.title || `章节 #${nodeId}`).trim(),
                beforePids,
                afterPids: sortedPids,
            });
            return { ...node, pids: sortedPids };
        });

        if (trainingModified) {
            await TrainingModel.edit(domainId, tdoc.docId || tdoc._id, { dag: nextDag });
        }
    }

    return { chapterChanges, skippedChapters };
}

/** 批量应用体检建议（更新题目难度 + 自动重排受影响章节 + 写入回滚批次） */
export async function applyAuditSuggestions(params: {
    domainId: string;
    language: AuditLanguage;
    suggestionIds?: string[];
    applyAllHighSafe?: boolean;
    byPassRate?: boolean;
    actorUid: number;
}): Promise<{ appliedCount: number; sortedChaptersCount: number; batchId?: string }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, applyAllHighSafe, byPassRate, actorUid } = params;

    let docs: ProblemAuditSuggestionDoc[] = [];
    if (applyAllHighSafe) {
        docs = await suggestionsColl()
            .find({
                domainId,
                language,
                status: 'pending',
                confidence: 'high',
                autoApplySafe: true,
                suggestedDifficulty: { $ne: null },
            })
            .toArray();
    } else {
        const oids = (params.suggestionIds || [])
            .filter((s) => ObjectId.isValid(s))
            .map((s) => new ObjectId(s));
        if (!oids.length) return { appliedCount: 0, sortedChaptersCount: 0 };
        docs = await suggestionsColl()
            .find({
                domainId,
                language,
                status: 'pending',
                _id: { $in: oids },
                suggestedDifficulty: { $ne: null },
            })
            .toArray();
    }

    if (!docs.length) return { appliedCount: 0, sortedChaptersCount: 0 };

    // 同一 docId 若有多条建议，取第一条高置信度有效建议，避免重复覆盖快照
    const dedupByDocId = new Map<number, ProblemAuditSuggestionDoc>();
    const affectedTrainingIds = new Set<string>();
    const affectedNodeKeys = new Set<string>();
    for (const s of docs) {
        if (s.suggestedDifficulty === null) continue;
        affectedTrainingIds.add(s.trainingId);
        affectedNodeKeys.add(`${s.trainingId}:${s.nodeId}`);
        if (!dedupByDocId.has(s.docId)) {
            dedupByDocId.set(s.docId, s);
        }
    }

    const targetDocIds = [...dedupByDocId.keys()];
    const existingProblems = await ProblemModel.getMulti(domainId, { docId: { $in: targetDocIds } }, [
        'docId',
        'difficulty',
        'auditRuleVersion',
    ] as any).toArray();
    const probMap = new Map<number, any>(existingProblems.map((p) => [Number(p.docId), p]));

    const batchId = new ObjectId();
    const now = new Date();
    const problemChanges: ProblemAuditBatchProblemChange[] = [];
    const appliedSuggestionIds: ObjectId[] = [];

    for (const [docId, s] of dedupByDocId.entries()) {
        const pdoc = probMap.get(docId);
        if (!pdoc || s.suggestedDifficulty === null) continue;
        const beforeDiff = Number.isInteger(Number(pdoc.difficulty)) && Number(pdoc.difficulty) > 0
            ? Number(pdoc.difficulty)
            : null;
        await db.collection('document').updateOne(
            { domainId, docType: 10, docId },
            {
                $set: {
                    difficulty: s.suggestedDifficulty,
                    auditRuleVersion: AUDIT_RULE_VERSIONS[language],
                    auditCheckedAt: now,
                },
            },
        );
        problemChanges.push({
            docId,
            beforeDifficulty: beforeDiff,
            afterDifficulty: s.suggestedDifficulty,
            beforeAuditRuleVersion: pdoc.auditRuleVersion ? String(pdoc.auditRuleVersion) : undefined,
            suggestionId: s._id,
        });
        appliedSuggestionIds.push(s._id);
    }

    if (!problemChanges.length) return { appliedCount: 0, sortedChaptersCount: 0 };

    // 联动将受影响章节按难度由易到难自动排序
    const { chapterChanges } = await reorderTrainingChapters({
        domainId,
        language,
        trainingFilterIds: affectedTrainingIds,
        nodeFilterKeys: affectedNodeKeys,
        byPassRate,
    });

    await suggestionsColl().updateMany(
        { domainId, _id: { $in: appliedSuggestionIds } },
        {
            $set: {
                status: 'applied',
                batchId,
                handledBy: actorUid,
                handledAt: now,
                updatedAt: now,
            },
        },
    );

    const summary = `调整 ${problemChanges.length} 道题目难度${chapterChanges.length ? `，并自动重排 ${chapterChanges.length} 个章节顺序` : ''}`;
    await batchesColl().insertOne({
        _id: batchId,
        domainId,
        language,
        kind: 'apply_suggestions',
        summary,
        appliedBy: actorUid,
        appliedAt: now,
        problemChanges,
        chapterChanges,
    });

    return {
        appliedCount: problemChanges.length,
        sortedChaptersCount: chapterChanges.length,
        batchId: batchId.toHexString(),
    };
}

/** 一键按建议迁移题目至对应课程章节（记录完整源/目标章节快照支持一键回滚，并自动重排受影响目标章节） */
export async function migrateAuditSuggestions(params: {
    domainId: string;
    language: AuditLanguage;
    suggestionIds?: string[];
    migrateAllSuggested?: boolean;
    byPassRate?: boolean;
    actorUid: number;
}): Promise<{ migratedCount: number; touchedChaptersCount: number; batchId?: string }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, migrateAllSuggested, byPassRate, actorUid } = params;

    let docs: ProblemAuditSuggestionDoc[] = [];
    if (migrateAllSuggested) {
        docs = await suggestionsColl()
            .find({
                domainId,
                language,
                status: 'pending',
                issueType: { $in: ['level_mismatch', 'objective_misplaced', 'ai_semantic_review'] },
            })
            .sort({ confidence: 1, trainingTitle: 1, docId: 1 })
            .toArray();
    } else {
        const oids = (params.suggestionIds || [])
            .filter((s) => ObjectId.isValid(s))
            .map((s) => new ObjectId(s));
        if (!oids.length) return { migratedCount: 0, touchedChaptersCount: 0 };
        docs = await suggestionsColl()
            .find({
                domainId,
                language,
                status: 'pending',
                _id: { $in: oids },
            })
            .toArray();
    }

    if (!docs.length) return { migratedCount: 0, touchedChaptersCount: 0 };

    const allTrainings = await TrainingModel.getMulti(domainId, {})
        .sort({ pin: -1, _id: -1 })
        .toArray();
    const migrationCandidates = buildMigrationCandidatesForLanguage(allTrainings, language);
    const candidateKeySet = new Set(migrationCandidates.map((c) => `${c.trainingId}:${c.nodeId}`));
    const trainingById = new Map<string, any>(allTrainings.map((t) => [trainingIdHex(t), t]));

    const docIds = [...new Set(docs.map((d) => Number(d.docId)).filter((n) => Number.isSafeInteger(n) && n > 0))];
    const pdocMap = new Map<number, any>();
    for (let i = 0; i < docIds.length; i += 300) {
        const chunk = docIds.slice(i, i + 300);
        const pdocs = await ProblemModel.getMulti(domainId, { docId: { $in: chunk } }, [
            'docId',
            'pid',
            'title',
            'tag',
            'difficulty',
            'nSubmit',
            'nAccept',
        ] as any).toArray();
        for (const p of pdocs) pdocMap.set(Number(p.docId), p);
    }

    // 解析并按 docId 去重，避免同一题在单批次内被重复移动
    const planByDocId = new Map<number, { sug: ProblemAuditSuggestionDoc; target: AuditSuggestedMigration }>();
    for (const s of docs) {
        if (!isMigratableIssueType(s.issueType)) continue;
        if (planByDocId.has(s.docId)) continue;
        let target: AuditSuggestedMigration | null = null;
        if (
            s.suggestedMigration
            && candidateKeySet.has(`${s.suggestedMigration.trainingId}:${s.suggestedMigration.nodeId}`)
            && !(s.suggestedMigration.trainingId === s.trainingId && s.suggestedMigration.nodeId === s.nodeId)
        ) {
            target = s.suggestedMigration;
        } else {
            const pdoc = pdocMap.get(Number(s.docId));
            target = resolveSuggestedMigrationTarget({
                issueType: s.issueType,
                language: s.language,
                currentTrainingId: s.trainingId,
                currentTrainingTitle: s.trainingTitle,
                currentNodeId: s.nodeId,
                currentChapterTitle: s.chapterTitle,
                pdoc: pdoc
                    ? { pid: String(pdoc.pid || s.pidSlug), title: String(pdoc.title || s.problemTitle), tag: Array.isArray(pdoc.tag) ? pdoc.tag : [] }
                    : { pid: s.pidSlug, title: s.problemTitle, tag: [] },
                reason: s.reason,
                aiSuggestedChapterHint: s.aiReview?.suggestedChapterHint,
                candidates: migrationCandidates,
            });
        }
        if (!target) continue;
        if (!trainingById.has(s.trainingId) || !trainingById.has(target.trainingId)) continue;
        planByDocId.set(s.docId, { sug: s, target });
    }

    if (!planByDocId.size) return { migratedCount: 0, touchedChaptersCount: 0 };

    // 为涉及的课程复制可编辑的 dag，并记录每个受影响章节的初始 beforePids 快照
    const workingDagByTid = new Map<string, any[]>();
    const beforePidsByKey = new Map<string, { trainingId: string; trainingTitle: string; nodeId: number; chapterTitle: string; beforePids: number[] }>();
    const targetNodeKeys = new Set<string>();

    const ensureWorkingDag = (tid: string): any[] | null => {
        if (workingDagByTid.has(tid)) return workingDagByTid.get(tid)!;
        const tdoc = trainingById.get(tid);
        if (!tdoc || !Array.isArray(tdoc.dag)) return null;
        const cloned = tdoc.dag.map((node: any) => ({
            ...node,
            pids: Array.isArray(node?.pids)
                ? node.pids.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0)
                : [],
        }));
        workingDagByTid.set(tid, cloned);
        return cloned;
    };

    const snapshotNode = (tid: string, node: any) => {
        const nodeId = Number(node?._id);
        const key = `${tid}:${nodeId}`;
        if (!beforePidsByKey.has(key)) {
            const tdoc = trainingById.get(tid);
            beforePidsByKey.set(key, {
                trainingId: tid,
                trainingTitle: String(tdoc?.title || '未命名课程').trim(),
                nodeId,
                chapterTitle: String(node?.title || `章节 #${nodeId}`).trim(),
                beforePids: [...(node.pids || [])],
            });
        }
    };

    const migratedEntries: Array<{ sug: ProblemAuditSuggestionDoc; target: AuditSuggestedMigration }> = [];
    for (const [docId, entry] of planByDocId.entries()) {
        const { sug, target } = entry;
        const srcDag = ensureWorkingDag(sug.trainingId);
        const dstDag = ensureWorkingDag(target.trainingId);
        if (!srcDag || !dstDag) continue;
        const srcNode = srcDag.find((n: any) => Number(n?._id) === Number(sug.nodeId));
        const dstNode = dstDag.find((n: any) => Number(n?._id) === Number(target.nodeId));
        if (!srcNode || !dstNode) continue;

        const srcIdx = srcNode.pids.indexOf(docId);
        const alreadyInDst = dstNode.pids.includes(docId);
        if (srcIdx === -1 && alreadyInDst) {
            migratedEntries.push(entry);
            continue;
        }
        if (srcIdx === -1) continue;

        snapshotNode(sug.trainingId, srcNode);
        snapshotNode(target.trainingId, dstNode);

        srcNode.pids = srcNode.pids.filter((pid: number) => pid !== docId);
        if (!alreadyInDst) {
            dstNode.pids.push(docId);
        }
        targetNodeKeys.add(`${target.trainingId}:${Number(target.nodeId)}`);
        migratedEntries.push(entry);
    }

    if (!migratedEntries.length) return { migratedCount: 0, touchedChaptersCount: 0 };

    // 补充加载目标章节内所有题目的难度，便于迁入后由易到难自动排序
    const sortPidSet = new Set<number>();
    for (const key of targetNodeKeys) {
        const [tid, nodeIdStr] = key.split(':');
        const dag = workingDagByTid.get(tid);
        const node = dag?.find((n: any) => Number(n?._id) === Number(nodeIdStr));
        for (const pid of node?.pids || []) sortPidSet.add(Number(pid));
    }
    const sortMetaMap = new Map<number, SortableProblemMeta>();
    const missingSortPids: number[] = [];
    for (const pid of sortPidSet) {
        const cached = pdocMap.get(pid);
        if (cached) {
            sortMetaMap.set(pid, { difficulty: cached.difficulty, nSubmit: cached.nSubmit, nAccept: cached.nAccept });
        } else {
            missingSortPids.push(pid);
        }
    }
    for (let i = 0; i < missingSortPids.length; i += 300) {
        const chunk = missingSortPids.slice(i, i + 300);
        const docsExtra = await ProblemModel.getMulti(domainId, { docId: { $in: chunk } }, ['docId', 'difficulty', 'nSubmit', 'nAccept'] as any).toArray();
        for (const p of docsExtra) {
            sortMetaMap.set(Number(p.docId), { difficulty: p.difficulty, nSubmit: p.nSubmit, nAccept: p.nAccept });
        }
    }

    for (const key of targetNodeKeys) {
        const [tid, nodeIdStr] = key.split(':');
        const tdoc = trainingById.get(tid);
        const nodeId = Number(nodeIdStr);
        if (!tdoc || isChapterSortSkipped(tdoc, nodeId)) continue;
        const dag = workingDagByTid.get(tid);
        const node = dag?.find((n: any) => Number(n?._id) === nodeId);
        if (!node) continue;
        const { sortedPids } = sortChapterPidsByDifficulty(node.pids, sortMetaMap, { language, byPassRate });
        node.pids = sortedPids;
    }

    // 汇总真实发生变动的章节并持久化回数据库
    const chapterChanges: ProblemAuditBatchChapterChange[] = [];
    const modifiedTids = new Set<string>();
    for (const [key, snap] of beforePidsByKey.entries()) {
        const [tid, nodeIdStr] = key.split(':');
        const dag = workingDagByTid.get(tid);
        const node = dag?.find((n: any) => Number(n?._id) === Number(nodeIdStr));
        if (!node) continue;
        const afterPids: number[] = [...node.pids];
        const changed = afterPids.length !== snap.beforePids.length
            || afterPids.some((pid, idx) => pid !== snap.beforePids[idx]);
        if (!changed) continue;
        modifiedTids.add(tid);
        chapterChanges.push({
            trainingId: snap.trainingId,
            trainingTitle: snap.trainingTitle,
            nodeId: snap.nodeId,
            chapterTitle: snap.chapterTitle,
            beforePids: snap.beforePids,
            afterPids,
        });
    }

    for (const tid of modifiedTids) {
        const tdoc = trainingById.get(tid);
        const nextDag = workingDagByTid.get(tid);
        if (!tdoc || !nextDag) continue;
        await TrainingModel.edit(domainId, tdoc.docId || tdoc._id, { dag: nextDag });
    }

    const batchId = new ObjectId();
    const now = new Date();
    await Promise.all(migratedEntries.map(({ sug, target }) => suggestionsColl().updateOne(
        { domainId, _id: sug._id },
        {
            $set: {
                status: 'applied',
                batchId,
                suggestedMigration: target,
                handledBy: actorUid,
                handledAt: now,
                updatedAt: now,
            },
        },
    )));

    const summary = `按建议迁移 ${migratedEntries.length} 道题目（涉及 ${chapterChanges.length} 个章节变动）`;
    await batchesColl().insertOne({
        _id: batchId,
        domainId,
        language,
        kind: 'migrate_problems',
        summary,
        appliedBy: actorUid,
        appliedAt: now,
        problemChanges: [],
        chapterChanges,
    });

    return {
        migratedCount: migratedEntries.length,
        touchedChaptersCount: chapterChanges.length,
        batchId: batchId.toHexString(),
    };
}

/** 一键清空当前语言全部待审核建议（不影响已应用历史记录与人工锁定） */
export async function clearPendingAuditSuggestions(params: {
    domainId: string;
    language: AuditLanguage;
}): Promise<{ deletedCount: number }> {
    await ensureProblemAuditIndexes();
    const { domainId, language } = params;
    const res = await suggestionsColl().deleteMany({
        domainId,
        language,
        status: 'pending',
    });
    return { deletedCount: Number(res.deletedCount || 0) };
}

/** 驳回建议并可选为题目加上人工锁定（auditManualLock: true） */
export async function rejectAuditSuggestions(params: {
    domainId: string;
    language: AuditLanguage;
    suggestionIds: string[];
    manualLock: boolean;
    actorUid: number;
}): Promise<{ rejectedCount: number; lockedCount: number }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, manualLock, actorUid } = params;
    const oids = (params.suggestionIds || [])
        .filter((s) => ObjectId.isValid(s))
        .map((s) => new ObjectId(s));
    if (!oids.length) return { rejectedCount: 0, lockedCount: 0 };

    const docs = await suggestionsColl()
        .find({ domainId, language, status: 'pending', _id: { $in: oids } })
        .toArray();
    if (!docs.length) return { rejectedCount: 0, lockedCount: 0 };

    const now = new Date();
    await suggestionsColl().updateMany(
        { domainId, _id: { $in: docs.map((d) => d._id) } },
        {
            $set: {
                status: 'rejected',
                handledBy: actorUid,
                handledAt: now,
                updatedAt: now,
            },
        },
    );

    let lockedCount = 0;
    if (manualLock) {
        const docIds = [...new Set(docs.map((d) => d.docId))];
        const res = await db.collection('document').updateMany(
            { domainId, docType: 10, docId: { $in: docIds } },
            { $set: { auditManualLock: true, auditCheckedAt: now, auditRuleVersion: AUDIT_RULE_VERSIONS[language] } },
        );
        lockedCount = Number(res.modifiedCount || docIds.length);
    }

    return { rejectedCount: docs.length, lockedCount };
}

/** 一键将所选语言全部非课时、非排序锁定章节按难度由易到难重排 */
export async function sortAllChaptersForLanguage(params: {
    domainId: string;
    language: AuditLanguage;
    byPassRate?: boolean;
    actorUid: number;
}): Promise<{ sortedChaptersCount: number; skippedChaptersCount: number; batchId?: string }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, byPassRate, actorUid } = params;
    const { chapterChanges, skippedChapters } = await reorderTrainingChapters({
        domainId,
        language,
        byPassRate,
    });

    if (!chapterChanges.length) {
        return { sortedChaptersCount: 0, skippedChaptersCount: skippedChapters };
    }

    const batchId = new ObjectId();
    const now = new Date();
    const summary = `按难度由易到难重排 ${chapterChanges.length} 个章节${byPassRate ? '（同难度按通过率降序）' : '（同难度保持原序）'}`;
    await batchesColl().insertOne({
        _id: batchId,
        domainId,
        language,
        kind: 'sort_chapters',
        summary,
        appliedBy: actorUid,
        appliedAt: now,
        problemChanges: [],
        chapterChanges,
    });

    return {
        sortedChaptersCount: chapterChanges.length,
        skippedChaptersCount: skippedChapters,
        batchId: batchId.toHexString(),
    };
}

/** 一键回滚指定应用/排序批次 */
export async function rollbackAuditBatch(params: {
    domainId: string;
    batchId: string;
    actorUid: number;
}): Promise<{ ok: boolean; restoredProblems: number; restoredChapters: number; reason?: string }> {
    await ensureProblemAuditIndexes();
    const { domainId, batchId, actorUid } = params;
    if (!ObjectId.isValid(batchId)) {
        return { ok: false, restoredProblems: 0, restoredChapters: 0, reason: 'invalid_batch_id' };
    }
    const oid = new ObjectId(batchId);
    const batch = await batchesColl().findOne({ _id: oid, domainId });
    if (!batch) {
        return { ok: false, restoredProblems: 0, restoredChapters: 0, reason: 'not_found' };
    }
    if (batch.rolledBackAt) {
        return { ok: false, restoredProblems: 0, restoredChapters: 0, reason: 'already_rolled_back' };
    }

    let restoredProblems = 0;
    for (const ch of batch.problemChanges || []) {
        if (ch.beforeDifficulty === null) {
            await db.collection('document').updateOne(
                { domainId, docType: 10, docId: ch.docId },
                { $unset: { difficulty: 1 } },
            );
        } else {
            await db.collection('document').updateOne(
                { domainId, docType: 10, docId: ch.docId },
                { $set: { difficulty: ch.beforeDifficulty } },
            );
        }
        restoredProblems += 1;
    }

    let restoredChapters = 0;
    const changesByTraining = new Map<string, Map<number, number[]>>();
    for (const ch of batch.chapterChanges || []) {
        if (!changesByTraining.has(ch.trainingId)) {
            changesByTraining.set(ch.trainingId, new Map());
        }
        changesByTraining.get(ch.trainingId)!.set(Number(ch.nodeId), ch.beforePids);
    }

    for (const [tidHex, nodeMap] of changesByTraining.entries()) {
        if (!ObjectId.isValid(tidHex)) continue;
        const tid = new ObjectId(tidHex);
        const tdoc = await TrainingModel.get(domainId, tid).catch(() => null);
        if (!tdoc || !Array.isArray(tdoc.dag)) continue;
        let touched = false;
        const nextDag = tdoc.dag.map((node: any) => {
            const beforePids = nodeMap.get(Number(node?._id));
            if (!beforePids) return node;
            touched = true;
            restoredChapters += 1;
            return { ...node, pids: beforePids };
        });
        if (touched) {
            await TrainingModel.edit(domainId, tdoc.docId || tid, { dag: nextDag });
        }
    }

    const now = new Date();
    await batchesColl().updateOne(
        { _id: oid, domainId },
        { $set: { rolledBackAt: now, rolledBackBy: actorUid } },
    );

    if (batch.kind === 'apply_suggestions' || batch.kind === 'migrate_problems') {
        await suggestionsColl().updateMany(
            { domainId, batchId: oid },
            { $set: { status: 'rolled_back', updatedAt: now } },
        );
    }

    return { ok: true, restoredProblems, restoredChapters };
}

/** Phase 2：发起异步后台 AI 语义深度复核任务（支持分批边界题、全部待审争议题、指定章节批量、指定题号批量或勾选题精准复核） */
export async function startProblemAiReviewJob(params: {
    domainId: string;
    language: AuditLanguage;
    scope?: AiReviewScope;
    suggestionIds?: string[];
    chapterKeys?: string[];
    problemTokensRaw?: unknown;
    maxCount?: number;
    triggeredBy: number;
}): Promise<{ job: ProblemAuditJobDoc; alreadyRunning: boolean }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, triggeredBy } = params;
    const lockKey = `${domainId}:${language}`;

    if (runningJobKeys.has(lockKey)) {
        const existing = await jobsColl().findOne(
            { domainId, language, status: 'running' },
            { sort: { startedAt: -1 } },
        );
        if (existing) return { job: existing, alreadyRunning: true };
    }

    const cleanSuggestionIds = (params.suggestionIds || [])
        .map((s) => String(s || '').trim())
        .filter((s) => ObjectId.isValid(s))
        .slice(0, 100);
    const cleanChapterKeys = [...new Set(
        (params.chapterKeys || [])
            .map((k) => String(k || '').trim())
            .filter((k) => k.includes(':')),
    )].slice(0, 50);
    const cleanProblemTokens = parseCustomProblemTokens(params.problemTokensRaw);

    const scope: AiReviewScope = cleanSuggestionIds.length > 0
        ? 'selected'
        : (params.scope === 'all_pending' || params.scope === 'chapters' || params.scope === 'problems')
            ? params.scope
            : 'auto_batch';

    const maxCount = scope === 'auto_batch'
        ? Math.max(1, Math.min(50, Math.round(Number(params.maxCount) || 20)))
        : 200;

    const ruleVersion = AUDIT_RULE_VERSIONS[language];
    const now = new Date();
    const job: ProblemAuditJobDoc = {
        _id: new ObjectId(),
        domainId,
        language,
        mode: 'ai_review',
        ruleVersion,
        includeLocked: false,
        status: 'running',
        totalCount: 0,
        scannedCount: 0,
        skippedLockedCount: 0,
        skippedUpToDateCount: 0,
        issueCount: 0,
        highCount: 0,
        mediumCount: 0,
        triggeredBy,
        startedAt: now,
    };
    await jobsColl().insertOne(job);

    runningJobKeys.add(lockKey);
    setImmediate(() => {
        runAiReviewJobInBackground(job, {
            scope,
            suggestionIds: cleanSuggestionIds,
            chapterKeys: cleanChapterKeys,
            problemTokens: cleanProblemTokens,
            maxCount,
        }).catch((err) => {
            logger.error('runAiReviewJobInBackground uncaught error: %o', err);
        }).finally(() => {
            runningJobKeys.delete(lockKey);
        });
    });

    return { job, alreadyRunning: false };
}

interface AiReviewCandidate {
    existingSuggestion?: ProblemAuditSuggestionDoc;
    docId: number;
    trainingId: string;
    trainingTitle: string;
    nodeId: number;
    chapterTitle: string;
    courseLevelFallback: string;
    chapterLevelLabel: string;
    existingIssueReason?: string;
    priorityScore: number;
}

async function runAiReviewJobInBackground(
    job: ProblemAuditJobDoc,
    opts: {
        scope: AiReviewScope;
        suggestionIds: string[];
        chapterKeys: string[];
        problemTokens: string[];
        maxCount: number;
    },
): Promise<void> {
    const { domainId, language, ruleVersion } = job;
    const { scope, suggestionIds, chapterKeys, problemTokens, maxCount } = opts;
    try {
        const candidates: AiReviewCandidate[] = [];
        const pickedDocIds = new Set<number>();

        // 路径 1：表格勾选的待审建议
        if (scope === 'selected' && suggestionIds.length > 0) {
            const oids = suggestionIds.map((id) => new ObjectId(id));
            const docs = await suggestionsColl()
                .find({ domainId, language, status: 'pending', _id: { $in: oids } })
                .limit(100)
                .toArray();
            for (const s of docs) {
                pickedDocIds.add(s.docId);
                candidates.push({
                    existingSuggestion: s,
                    docId: s.docId,
                    trainingId: s.trainingId,
                    trainingTitle: s.trainingTitle,
                    nodeId: s.nodeId,
                    chapterTitle: s.chapterTitle,
                    courseLevelFallback: '',
                    chapterLevelLabel: s.chapterLevelLabel,
                    existingIssueReason: s.reason,
                    priorityScore: 100,
                });
            }
        } else if (scope === 'all_pending') {
            // 路径 2：复核全部待审争议题（所有未 AI 复核的中置信度/需人工核对待审项，上限 200）
            const pendingAll = await suggestionsColl()
                .find({
                    domainId,
                    language,
                    status: 'pending',
                    aiReview: { $exists: false },
                    $or: [{ confidence: 'medium' }, { autoApplySafe: false }],
                })
                .sort({ createdAt: -1 })
                .limit(maxCount)
                .toArray();
            for (const s of pendingAll) {
                if (pickedDocIds.has(s.docId)) continue;
                pickedDocIds.add(s.docId);
                candidates.push({
                    existingSuggestion: s,
                    docId: s.docId,
                    trainingId: s.trainingId,
                    trainingTitle: s.trainingTitle,
                    nodeId: s.nodeId,
                    chapterTitle: s.chapterTitle,
                    courseLevelFallback: '',
                    chapterLevelLabel: s.chapterLevelLabel,
                    existingIssueReason: s.reason,
                    priorityScore: 95,
                });
            }
        } else if (scope === 'chapters' && chapterKeys.length > 0) {
            // 路径 3：指定章节批量复核（覆盖所选章节全部可见非客观题，若已有待审建议则原地增强）
            const keySet = new Set(chapterKeys);
            const allTrainings = await TrainingModel.getMulti(domainId, {})
                .sort({ pin: -1, _id: -1 })
                .toArray();
            const langTrainings = allTrainings.filter((t) => inferTrainingLanguage(t) === language);

            const targetItems: Array<{
                docId: number;
                trainingId: string;
                trainingTitle: string;
                nodeId: number;
                chapterTitle: string;
                courseLevelFallback: string;
            }> = [];
            for (const tdoc of langTrainings) {
                const tid = trainingIdHex(tdoc);
                const tTitle = String(tdoc?.title || '未命名课程').trim();
                let courseLevelFallback = '';
                if (language === 'scratch') {
                    const sc = courseScratchSummary(tdoc);
                    if (sc.stages.length === 1) courseLevelFallback = sc.stages[0];
                } else {
                    const gs = courseGespSummary(tdoc);
                    if (gs.levels.length === 1) courseLevelFallback = gs.levels[0];
                }
                for (const node of tdoc?.dag || []) {
                    const nodeId = Number(node?._id);
                    if (!keySet.has(`${tid}:${nodeId}`)) continue;
                    const chTitle = String(node?.title || `章节 #${nodeId}`).trim();
                    for (const rawPid of node?.pids || []) {
                        const pid = Number(rawPid);
                        if (!Number.isSafeInteger(pid) || pid <= 0 || pickedDocIds.has(pid)) continue;
                        pickedDocIds.add(pid);
                        targetItems.push({
                            docId: pid,
                            trainingId: tid,
                            trainingTitle: tTitle,
                            nodeId,
                            chapterTitle: chTitle,
                            courseLevelFallback,
                        });
                        if (targetItems.length >= maxCount) break;
                    }
                    if (targetItems.length >= maxCount) break;
                }
                if (targetItems.length >= maxCount) break;
            }

            const docIds = targetItems.map((it) => it.docId);
            const [existingSugs, metaDocs] = await Promise.all([
                docIds.length
                    ? suggestionsColl()
                        .find({ domainId, language, status: 'pending', docId: { $in: docIds } })
                        .toArray()
                    : Promise.resolve([]),
                docIds.length
                    ? ProblemModel.getMulti(domainId, { docId: { $in: docIds } }, ['docId', 'hidden', 'config'] as any).toArray()
                    : Promise.resolve([]),
            ]);
            const sugByDocId = new Map<number, ProblemAuditSuggestionDoc>();
            for (const s of existingSugs) {
                if (!sugByDocId.has(s.docId)) sugByDocId.set(s.docId, s);
            }
            const visibleDocSet = new Set<number>(
                metaDocs.filter((p) => !p?.hidden && !isObjectiveProblemDoc(p)).map((p) => Number(p.docId)),
            );

            for (const item of targetItems) {
                if (!visibleDocSet.has(item.docId)) continue;
                const existing = sugByDocId.get(item.docId);
                const chInfo = resolveChapterLevel({
                    language,
                    trainingId: item.trainingId,
                    trainingTitle: item.trainingTitle,
                    nodeId: item.nodeId,
                    chapterTitle: item.chapterTitle,
                    courseLevelFallback: item.courseLevelFallback,
                });
                candidates.push({
                    existingSuggestion: existing,
                    docId: item.docId,
                    trainingId: item.trainingId,
                    trainingTitle: item.trainingTitle,
                    nodeId: item.nodeId,
                    chapterTitle: item.chapterTitle,
                    courseLevelFallback: item.courseLevelFallback,
                    chapterLevelLabel: existing?.chapterLevelLabel || chInfo.levelLabel,
                    existingIssueReason: existing?.reason,
                    priorityScore: 95,
                });
            }
        } else if (scope === 'problems' && problemTokens.length > 0) {
            // 路径 4：指定题号批量复核（支持纯数字 docId、P1001、GESP2025670 等题号，自动关联所在课程章节或独立题库）
            const numericIds = new Set<number>();
            const slugSet = new Set<string>();
            for (const tok of problemTokens) {
                if (/^\d+$/.test(tok)) {
                    const n = Number(tok);
                    if (Number.isSafeInteger(n) && n > 0) numericIds.add(n);
                } else {
                    slugSet.add(tok);
                    slugSet.add(tok.toUpperCase());
                    const pNum = tok.match(/^P(\d+)$/i);
                    if (pNum?.[1]) {
                        const n = Number(pNum[1]);
                        if (Number.isSafeInteger(n) && n > 0) numericIds.add(n);
                    }
                }
            }
            const orConds: Record<string, any>[] = [];
            if (numericIds.size > 0) orConds.push({ docId: { $in: [...numericIds] } });
            if (slugSet.size > 0) orConds.push({ pid: { $in: [...slugSet] } });

            const matchedProblems = orConds.length
                ? await ProblemModel.getMulti(domainId, { $or: orConds }, ['docId', 'pid', 'hidden'] as any)
                    .limit(100)
                    .toArray()
                : [];
            const matchedDocIds = [...new Set(
                matchedProblems.filter((p) => !p?.hidden).map((p) => Number(p.docId)),
            )];

            if (matchedDocIds.length > 0) {
                const [existingSugs, allTrainings] = await Promise.all([
                    suggestionsColl()
                        .find({ domainId, language, status: 'pending', docId: { $in: matchedDocIds } })
                        .toArray(),
                    TrainingModel.getMulti(domainId, {}).sort({ pin: -1, _id: -1 }).toArray(),
                ]);
                const sugByDocId = new Map<number, ProblemAuditSuggestionDoc>();
                for (const s of existingSugs) {
                    if (!sugByDocId.has(s.docId)) sugByDocId.set(s.docId, s);
                }

                const matchedSet = new Set(matchedDocIds);
                const chapterByDocId = new Map<number, {
                    trainingId: string;
                    trainingTitle: string;
                    nodeId: number;
                    chapterTitle: string;
                    courseLevelFallback: string;
                }>();
                const langTrainings = allTrainings.filter((t) => inferTrainingLanguage(t) === language);
                for (const tdoc of langTrainings) {
                    const tid = trainingIdHex(tdoc);
                    const tTitle = String(tdoc?.title || '未命名课程').trim();
                    let courseLevelFallback = '';
                    if (language === 'scratch') {
                        const sc = courseScratchSummary(tdoc);
                        if (sc.stages.length === 1) courseLevelFallback = sc.stages[0];
                    } else {
                        const gs = courseGespSummary(tdoc);
                        if (gs.levels.length === 1) courseLevelFallback = gs.levels[0];
                    }
                    for (const node of tdoc?.dag || []) {
                        const nodeId = Number(node?._id);
                        const chTitle = String(node?.title || `章节 #${nodeId}`).trim();
                        for (const rawPid of node?.pids || []) {
                            const pid = Number(rawPid);
                            if (matchedSet.has(pid) && !chapterByDocId.has(pid)) {
                                chapterByDocId.set(pid, {
                                    trainingId: tid,
                                    trainingTitle: tTitle,
                                    nodeId,
                                    chapterTitle: chTitle,
                                    courseLevelFallback,
                                });
                            }
                        }
                    }
                }

                for (const docId of matchedDocIds) {
                    const existing = sugByDocId.get(docId);
                    const ch = chapterByDocId.get(docId);
                    const chInfo = ch
                        ? resolveChapterLevel({
                            language,
                            trainingId: ch.trainingId,
                            trainingTitle: ch.trainingTitle,
                            nodeId: ch.nodeId,
                            chapterTitle: ch.chapterTitle,
                            courseLevelFallback: ch.courseLevelFallback,
                        })
                        : { levelLabel: '独立题库', rule: null };
                    candidates.push({
                        existingSuggestion: existing,
                        docId,
                        trainingId: ch?.trainingId || existing?.trainingId || '',
                        trainingTitle: ch?.trainingTitle || existing?.trainingTitle || '独立题库（未挂课程）',
                        nodeId: ch?.nodeId ?? existing?.nodeId ?? 0,
                        chapterTitle: ch?.chapterTitle || existing?.chapterTitle || '未归属章节',
                        courseLevelFallback: ch?.courseLevelFallback || '',
                        chapterLevelLabel: existing?.chapterLevelLabel || chInfo.levelLabel,
                        existingIssueReason: existing?.reason,
                        priorityScore: 100,
                    });
                }
            }
        } else {
            // 路径 5（默认 auto_batch）：按优先级分批复核边界题（断点续扫）
            const pendingBorderline = await suggestionsColl()
                .find({
                    domainId,
                    language,
                    status: 'pending',
                    aiReview: { $exists: false },
                    $or: [{ confidence: 'medium' }, { autoApplySafe: false }],
                })
                .sort({ createdAt: -1 })
                .limit(maxCount)
                .toArray();

            for (const s of pendingBorderline) {
                if (pickedDocIds.has(s.docId)) continue;
                pickedDocIds.add(s.docId);
                candidates.push({
                    existingSuggestion: s,
                    docId: s.docId,
                    trainingId: s.trainingId,
                    trainingTitle: s.trainingTitle,
                    nodeId: s.nodeId,
                    chapterTitle: s.chapterTitle,
                    courseLevelFallback: '',
                    chapterLevelLabel: s.chapterLevelLabel,
                    existingIssueReason: s.reason,
                    priorityScore: 90,
                });
            }

            if (candidates.length < maxCount) {
                const allTrainings = await TrainingModel.getMulti(domainId, {})
                    .sort({ pin: -1, _id: -1 })
                    .toArray();
                const langTrainings = allTrainings.filter((t) => inferTrainingLanguage(t) === language);

                const chapterItems: Array<Omit<AiReviewCandidate, 'priorityScore' | 'chapterLevelLabel'>> = [];
                const pidSet = new Set<number>();
                for (const tdoc of langTrainings) {
                    const tid = trainingIdHex(tdoc);
                    const tTitle = String(tdoc?.title || '未命名课程').trim();
                    let courseLevelFallback = '';
                    if (language === 'scratch') {
                        const sc = courseScratchSummary(tdoc);
                        if (sc.stages.length === 1) courseLevelFallback = sc.stages[0];
                    } else {
                        const gs = courseGespSummary(tdoc);
                        if (gs.levels.length === 1) courseLevelFallback = gs.levels[0];
                    }
                    for (const node of tdoc?.dag || []) {
                        const nodeId = Number(node?._id);
                        const chTitle = String(node?.title || `章节 #${nodeId}`).trim();
                        for (const rawPid of node?.pids || []) {
                            const pid = Number(rawPid);
                            if (!Number.isSafeInteger(pid) || pid <= 0 || pickedDocIds.has(pid)) continue;
                            pidSet.add(pid);
                            chapterItems.push({
                                docId: pid,
                                trainingId: tid,
                                trainingTitle: tTitle,
                                nodeId,
                                chapterTitle: chTitle,
                                courseLevelFallback,
                            });
                        }
                    }
                }

                const metaById = new Map<number, any>();
                const allPids = [...pidSet];
                for (let i = 0; i < allPids.length; i += 300) {
                    const chunk = allPids.slice(i, i + 300);
                    const docs = await ProblemModel.getMulti(domainId, { docId: { $in: chunk } }, [
                        'docId',
                        'difficulty',
                        'config',
                        'nSubmit',
                        'nAccept',
                        'hidden',
                        'auditManualLock',
                        'auditAiRuleVersion',
                    ] as any).toArray();
                    for (const pdoc of docs) {
                        if (!pdoc?.hidden) metaById.set(Number(pdoc.docId), pdoc);
                    }
                }

                const extraCandidates: AiReviewCandidate[] = [];
                const seenExtra = new Set<number>();
                for (const item of chapterItems) {
                    if (seenExtra.has(item.docId)) continue;
                    const pdoc = metaById.get(item.docId);
                    if (!pdoc || pdoc.auditManualLock) continue;
                    if (String(pdoc.auditAiRuleVersion || '') === ruleVersion) continue;
                    if (isObjectiveProblemDoc(pdoc)) continue;

                    const chInfo = resolveChapterLevel({
                        language,
                        trainingId: item.trainingId,
                        trainingTitle: item.trainingTitle,
                        nodeId: item.nodeId,
                        chapterTitle: item.chapterTitle,
                        courseLevelFallback: item.courseLevelFallback,
                    });
                    const rawDiff = Number(pdoc.difficulty);
                    const isUnmapped = !chInfo.rule;
                    const isBoundaryDiff = Boolean(
                        chInfo.rule
                        && chInfo.rule.allowedMax > chInfo.rule.allowedMin
                        && (rawDiff === chInfo.rule.allowedMax || rawDiff === chInfo.rule.allowedMin),
                    );
                    if (!isUnmapped && !isBoundaryDiff) continue;

                    const nSubmit = Number(pdoc.nSubmit || 0);
                    const nAccept = Number(pdoc.nAccept || 0);
                    const passRate = nSubmit >= 10 ? nAccept / nSubmit : 0.5;
                    let score = isUnmapped ? 60 : 40;
                    if (nSubmit >= 15) score += 10;
                    if (passRate < 0.25 || passRate > 0.85) score += 10;

                    seenExtra.add(item.docId);
                    extraCandidates.push({
                        ...item,
                        chapterLevelLabel: chInfo.levelLabel,
                        priorityScore: score,
                    });
                }

                extraCandidates.sort((a, b) => b.priorityScore - a.priorityScore || a.docId - b.docId);
                const need = maxCount - candidates.length;
                for (const c of extraCandidates.slice(0, need)) {
                    pickedDocIds.add(c.docId);
                    candidates.push(c);
                }
            }
        }

        await jobsColl().updateOne(
            { _id: job._id },
            { $set: { totalCount: candidates.length } },
        );

        if (candidates.length === 0) {
            await jobsColl().updateOne(
                { _id: job._id },
                { $set: { status: 'completed', finishedAt: new Date() } },
            );
            return;
        }

        const fullPdocMap = new Map<number, any>();
        const targetDocIds = [...new Set(candidates.map((c) => c.docId))];
        const fullDocs = await ProblemModel.getMulti(domainId, { docId: { $in: targetDocIds } }, [
            'docId',
            'pid',
            'title',
            'content',
            'difficulty',
            'tag',
            'config',
            'nSubmit',
            'nAccept',
        ] as any).toArray();
        for (const pdoc of fullDocs) {
            fullPdocMap.set(Number(pdoc.docId), pdoc);
        }

        let scannedCount = 0;
        let issueCount = 0;
        let highCount = 0;
        let mediumCount = 0;
        const aiReviewedDocIds: number[] = [];

        for (let i = 0; i < candidates.length; i += 1) {
            const cand = candidates[i];
            const pdoc = fullPdocMap.get(cand.docId);
            if (!pdoc) continue;

            const chInfo = resolveChapterLevel({
                language,
                trainingId: cand.trainingId,
                trainingTitle: cand.trainingTitle,
                nodeId: cand.nodeId,
                chapterTitle: cand.chapterTitle,
                courseLevelFallback: cand.courseLevelFallback,
            });
            const official = detectOfficialGespAnchor(pdoc);
            const rawDiff = Number(pdoc.difficulty);
            const currentDifficulty = Number.isInteger(rawDiff) && rawDiff > 0 ? rawDiff : null;
            const tags = Array.isArray(pdoc.tag) ? pdoc.tag.map((t: unknown) => String(t || '').trim()).filter(Boolean) : [];

            try {
                const aiRes = await reviewProblemWithAi(
                    {
                        language,
                        pidSlug: String(pdoc.pid || `P${pdoc.docId}`),
                        problemTitle: String(pdoc.title || `题目 #${pdoc.docId}`),
                        rawContent: pdoc.content,
                        tags,
                        currentDifficulty,
                        nSubmit: Number(pdoc.nSubmit || 0),
                        nAccept: Number(pdoc.nAccept || 0),
                        isOfficialGesp: official.isOfficial,
                        officialLevel: official.level,
                        trainingTitle: cand.trainingTitle,
                        chapterTitle: cand.chapterTitle,
                        chapterLevelLabel: cand.chapterLevelLabel || chInfo.levelLabel,
                        rule: chInfo.rule,
                        existingIssueReason: cand.existingIssueReason,
                    },
                    (prompt) => requestHomeworkAiFeedback(prompt),
                );

                const reviewedAt = new Date();
                const aiMeta: ProblemAuditAiReviewMeta = {
                    ...aiRes,
                    reviewedAt,
                };
                aiReviewedDocIds.push(cand.docId);

                if (cand.existingSuggestion) {
                    const setPatch: Record<string, any> = {
                        aiReview: aiMeta,
                        updatedAt: reviewedAt,
                    };
                    if (
                        aiRes.verdict === 'adjust_difficulty'
                        && aiRes.suggestedDifficulty !== null
                        && (
                            cand.existingSuggestion.suggestedDifficulty === null
                            || cand.existingSuggestion.issueType === 'pass_rate_anomaly'
                            || cand.existingSuggestion.issueType === 'ai_semantic_review'
                        )
                    ) {
                        setPatch.suggestedDifficulty = aiRes.suggestedDifficulty;
                    }
                    await suggestionsColl().updateOne(
                        { _id: cand.existingSuggestion._id, domainId },
                        { $set: setPatch },
                    );
                    if (aiRes.verdict !== 'ok') {
                        issueCount += 1;
                        if (aiRes.confidence === 'high') highCount += 1;
                        else mediumCount += 1;
                    }
                } else if (aiRes.verdict !== 'ok') {
                    const reasonText = aiRes.suggestedChapterHint
                        ? `${aiRes.reason}（建议归属：${aiRes.suggestedChapterHint}）`
                        : aiRes.reason;
                    await suggestionsColl().insertOne({
                        _id: new ObjectId(),
                        domainId,
                        jobId: job._id,
                        language,
                        ruleVersion,
                        docId: Number(pdoc.docId),
                        pidSlug: String(pdoc.pid || `P${pdoc.docId}`),
                        problemTitle: String(pdoc.title || `题目 #${pdoc.docId}`),
                        trainingId: cand.trainingId,
                        trainingTitle: cand.trainingTitle,
                        nodeId: cand.nodeId,
                        chapterTitle: cand.chapterTitle,
                        chapterLevelLabel: cand.chapterLevelLabel || chInfo.levelLabel,
                        issueType: 'ai_semantic_review',
                        confidence: aiRes.confidence,
                        autoApplySafe: false,
                        reason: reasonText,
                        currentDifficulty,
                        suggestedDifficulty: aiRes.verdict === 'adjust_difficulty' ? aiRes.suggestedDifficulty : null,
                        aiReview: aiMeta,
                        status: 'pending',
                        createdAt: reviewedAt,
                        updatedAt: reviewedAt,
                    });
                    issueCount += 1;
                    if (aiRes.confidence === 'high') highCount += 1;
                    else mediumCount += 1;
                }
            } catch (itemErr) {
                logger.warn('AI semantic review failed for docId=%d: %o', cand.docId, itemErr);
            }

            scannedCount += 1;
            if ((i + 1) % 2 === 0 || i + 1 === candidates.length) {
                await jobsColl().updateOne(
                    { _id: job._id },
                    { $set: { scannedCount, issueCount, highCount, mediumCount } },
                );
            }
        }

        if (aiReviewedDocIds.length > 0) {
            const uniqueIds = [...new Set(aiReviewedDocIds)];
            await db.collection('document').updateMany(
                { domainId, docType: 10, docId: { $in: uniqueIds } },
                { $set: { auditAiRuleVersion: ruleVersion, auditAiReviewedAt: new Date() } },
            );
        }

        await jobsColl().updateOne(
            { _id: job._id },
            {
                $set: {
                    status: 'completed',
                    scannedCount,
                    issueCount,
                    highCount,
                    mediumCount,
                    finishedAt: new Date(),
                },
            },
        );
    } catch (err: any) {
        logger.error('runAiReviewJobInBackground failed: %o', err);
        await jobsColl().updateOne(
            { _id: job._id },
            {
                $set: {
                    status: 'failed',
                    errorMessage: String(err?.message || err || 'AI 语义复核失败').slice(0, 300),
                    finishedAt: new Date(),
                },
            },
        );
    }
}
