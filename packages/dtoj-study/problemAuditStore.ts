import {
    db,
    Logger,
    ObjectId,
    ProblemModel,
    TrainingModel,
    UserModel,
} from 'hydrooj';
import { courseGespSummary, courseScratchSummary } from '../dtoj-training/data';
import {
    AUDIT_ISSUE_LABELS,
    AUDIT_LANGUAGE_LABELS,
    AUDIT_RULE_VERSIONS,
    auditCourseChapterProblem,
    formatAuditDifficulty,
    sortChapterPidsByDifficulty,
    type AuditConfidence,
    type AuditIssueType,
    type AuditLanguage,
    type SortableProblemMeta,
} from './problemAuditRubric';
import { formatStudyDateTime } from './store';

export const PROBLEM_AUDIT_JOBS_COLL = 'dtoj_problem_audit_jobs';
export const PROBLEM_AUDIT_SUGGESTIONS_COLL = 'dtoj_problem_audit_suggestions';
export const PROBLEM_AUDIT_BATCHES_COLL = 'dtoj_problem_audit_batches';

export type AuditScanMode = 'incremental' | 'full';
export type AuditJobStatus = 'running' | 'completed' | 'failed';
export type AuditSuggestionStatus = 'pending' | 'applied' | 'rejected' | 'rolled_back';

export interface ProblemAuditJobDoc {
    _id: ObjectId;
    domainId: string;
    language: AuditLanguage;
    mode: AuditScanMode;
    ruleVersion: string;
    includeLocked: boolean;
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
    kind: 'apply_suggestions' | 'sort_chapters';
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
    triggeredBy: number;
}): Promise<{ job: ProblemAuditJobDoc; alreadyRunning: boolean }> {
    await ensureProblemAuditIndexes();
    const { domainId, language, mode, triggeredBy } = params;
    const includeLocked = Boolean(params.includeLocked && mode === 'full');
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
    try {
        const allTrainings = await TrainingModel.getMulti(domainId, {})
            .sort({ pin: -1, _id: -1 })
            .toArray();
        const langTrainings = allTrainings.filter((t) => inferTrainingLanguage(t) === language);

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

        // 过滤实际可见且存在的条目
        const visibleEntries = entries.filter((e) => pdocById.has(e.pid));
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
                const checkedVer = String(pdoc.auditRuleVersion || '');
                const checkedAtMs = pdoc.auditCheckedAt instanceof Date ? pdoc.auditCheckedAt.getTime() : 0;
                const updatedAtMs = pdoc.updateAt instanceof Date ? pdoc.updateAt.getTime() : 0;
                const upToDate = checkedVer === ruleVersion && checkedAtMs > 0 && (!updatedAtMs || updatedAtMs <= checkedAtMs);
                if (upToDate) {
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
        recentBatches,
        lockedCount,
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
        batchesColl()
            .find({ domainId, language })
            .sort({ appliedAt: -1 })
            .limit(12)
            .toArray(),
        db.collection('document').countDocuments({ domainId, docType: 10, auditManualLock: true }),
    ]);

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

    const suggestionViews = suggestions.map((s) => ({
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
        createdAtText: formatStudyDateTime(s.createdAt),
    }));

    const batchViews = recentBatches.map((b) => ({
        id: b._id.toHexString(),
        kind: b.kind,
        kindLabel: b.kind === 'sort_chapters' ? '章节排序' : '应用体检建议',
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
            modeLabel: latestJob.mode === 'full' ? '规则更新全量扫描' : '新题增量扫描',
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
            lockedCount,
        },
        batches: batchViews,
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

    if (batch.kind === 'apply_suggestions') {
        await suggestionsColl().updateMany(
            { domainId, batchId: oid },
            { $set: { status: 'rolled_back', updatedAt: now } },
        );
    }

    return { ok: true, restoredProblems, restoredChapters };
}
