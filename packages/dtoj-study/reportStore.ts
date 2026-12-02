import {
    db,
    Logger,
    ObjectId,
    ProblemModel,
    RecordModel,
    STATUS,
    UserModel,
    type Handler,
} from 'hydrooj';
import { requestHomeworkAiFeedback } from '../dtoj-ui/homeworkGrading';
import { splitObjectiveQuestions } from '../dtoj-ui/homeworkObjective';
import {
    buildAiCacheKey,
    buildMistakeDiagnosisPrompt,
    buildReportNarrativePrompt,
    buildRuleBasedReportNarrative,
    renderSafeMarkdownHtml,
    resolveReportPeriod,
    utc8DateKey,
} from './aiPrompts';
import { buildStudyAnalyticsView } from './planStore';
import {
    computeOverviewStats,
    extractObjectiveMistakes,
    formatObjectiveAnswer,
    isObjectiveProblem,
    parseObjectiveConfig,
    summarizeFailedCases,
} from './rules';
import {
    ensureUserBackfill,
    formatStudyDateTime,
    getMistakeDoc,
    recordStatusLabel,
} from './store';
import { formatPlanBadge } from './syllabus';
import {
    AI_DIAGNOSIS_PROMPT_VERSION,
    difficultyLabel,
    ERROR_REASON_MAP,
    MISTAKE_KIND_LABELS,
    MISTAKE_STATUS_META,
    STUDENT_AI_DAILY_LIMIT,
    STUDY_AI_CACHE_COLL,
    STUDY_AI_USAGE_COLL,
    STUDY_MISTAKE_COLL,
    STUDY_PLAN_COLL,
    STUDY_REPORT_COLL,
    tagFamilyLabel,
    type StudyAiCacheDoc,
    type StudyAiDiagnosisView,
    type StudyAiQuotaStatus,
    type StudyAiUsageDoc,
    type StudyMistakeDoc,
    type StudyPlanDoc,
    type StudyReportDetailView,
    type StudyReportDirectionSnapshot,
    type StudyReportDoc,
    type StudyReportHighlightMistake,
    type StudyReportListItem,
    type StudyReportMetricsSnapshot,
} from './types';

declare module 'hydrooj' {
    interface Collections {
        dtoj_study_ai_cache: StudyAiCacheDoc;
        dtoj_study_ai_usage: StudyAiUsageDoc;
        dtoj_study_report: StudyReportDoc;
    }
}

const logger = new Logger('dtoj-study-report-store');
const DEFAULT_AI_TIMEOUT_MS = 120_000;
const MAX_REPORT_LIST_LIMIT = 30;
const MAX_HIGHLIGHT_MISTAKES = 6;
const MAX_TEACHER_REMARK_CHARS = 1000;
const inflightReportAi = new Set<string>();

type UrlBuilder = Pick<Handler, 'url'>;

let reportIndexPromise: Promise<void> | null = null;

function aiCacheColl() {
    return db.collection(STUDY_AI_CACHE_COLL);
}

function aiUsageColl() {
    return db.collection(STUDY_AI_USAGE_COLL);
}

function reportColl() {
    return db.collection(STUDY_REPORT_COLL);
}

function mistakeColl() {
    return db.collection(STUDY_MISTAKE_COLL);
}

function planColl() {
    return db.collection(STUDY_PLAN_COLL);
}

function userNameOf(udict: Record<number, any>, uid?: number): string {
    if (!uid) return '';
    const u = udict[uid];
    return u?.displayName || u?.uname || `#${uid}`;
}

function toTimestampMs(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        const ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : NaN;
    }
    return NaN;
}

function aiStatusLabelOf(aiStatus: StudyReportDoc['aiStatus']): string {
    if (aiStatus === 'ai') return 'AI 评述';
    if (aiStatus === 'generating') return 'AI 润色中';
    if (aiStatus === 'fallback') return '规则兜底';
    return '规则引擎';
}

function formatFriendlyAiError(err: unknown): string {
    const raw = (err instanceof Error ? err.message : String(err || '')).trim();
    if (!raw) return 'AI 服务暂时不可用，已展示规则版完整报告';
    if (/超时|timeout|aborted/i.test(raw)) return 'AI 服务响应超时（>120s），已自动展示规则版，可随时点击「重新生成 AI 评述」';
    if (/ECONNREFUSED|fetch failed|ENOTFOUND|network/i.test(raw)) return '暂时无法连接到 AI 服务，请稍后重试';
    return raw.slice(0, 180);
}

/** 后台异步执行 AI 学情评述润色，避免阻塞 HTTP 请求或触发网关超时。 */
function dispatchReportAiRefresh(
    domainId: string,
    reportId: ObjectId,
    snapshot: StudyReportMetricsSnapshot,
    actor: { uid: number; isTeacher: boolean },
    quotaDayKey: string,
): void {
    const key = `${domainId}:${reportId.toHexString()}`;
    if (inflightReportAi.has(key)) return;
    inflightReportAi.add(key);

    void (async () => {
        try {
            const prompt = buildReportNarrativePrompt(snapshot);
            const aiText = await callAiWithTimeout(prompt, DEFAULT_AI_TIMEOUT_MS);
            await reportColl().updateOne(
                { _id: reportId, domainId },
                {
                    $set: {
                        aiStatus: 'ai',
                        aiSummaryMarkdown: aiText,
                        aiError: '',
                        updatedAt: new Date(),
                    },
                },
            );
            if (!actor.isTeacher) {
                await consumeAiQuota(domainId, actor.uid, quotaDayKey);
            }
        } catch (err) {
            logger.warn('generateStudyReport async AI call failed, falling back to rule narrative: %o', err);
            await reportColl().updateOne(
                { _id: reportId, domainId },
                {
                    $set: {
                        aiStatus: 'fallback',
                        aiError: formatFriendlyAiError(err),
                        updatedAt: new Date(),
                    },
                },
            ).catch(() => undefined);
        } finally {
            inflightReportAi.delete(key);
        }
    })();
}

/** 从题目原始 content 中提取中文（或首个可用语言）纯 Markdown 文本。 */
function extractProblemStatementText(rawContent: unknown): string {
    if (typeof rawContent !== 'string') return '';
    const trimmed = rawContent.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const record = parsed as Record<string, unknown>;
                if (typeof record.zh === 'string' && record.zh.trim()) {
                    return record.zh.trim();
                }
                for (const val of Object.values(record)) {
                    if (typeof val === 'string' && val.trim()) {
                        return val.trim();
                    }
                }
            }
        } catch {
            // 非 JSON 多语言字典时按普通 Markdown 文本返回
        }
    }
    return trimmed;
}

/** 从客观题原题与错题记录中安全提取对应小题题干、学生作答与标准答案（rawConfig 兼容）。 */
function extractObjectiveDiagnosisContext(
    mistakeDoc: StudyMistakeDoc,
    pdoc: any,
    wrongRdoc: any,
): { markdown: string; studentAnswer: string; correctAnswer: string } {
    const parsedCfg = parseObjectiveConfig(pdoc?.config);
    const answerKeys = Object.keys(parsedCfg.answers || {});
    const resolvedKey = (mistakeDoc.subKey && Object.hasOwn(parsedCfg.answers, mistakeDoc.subKey))
        ? mistakeDoc.subKey
        : (answerKeys.length === 1 ? answerKeys[0] : (mistakeDoc.subKey || answerKeys[0] || '1'));

    let markdown = '';
    let extractedStudentAnswer = '';
    let extractedCorrectAnswer = '';

    if (pdoc?.content && parsedCfg.isObjective) {
        try {
            const split = splitObjectiveQuestions(String(pdoc.content), parsedCfg.answers);
            const hit = split.find((q) => q.answerKey === resolvedKey)
                || (split.length === 1 ? split[0] : undefined);
            if (hit) {
                markdown = hit.content.zh || Object.values(hit.content)[0] || '';
            }
        } catch {
            // 题面拆分失败时优雅降级
        }
    }

    if (pdoc && wrongRdoc && (!mistakeDoc.wrongAnswer || !mistakeDoc.correctAnswer || !markdown)) {
        try {
            const extracted = extractObjectiveMistakes(pdoc, wrongRdoc);
            const matchItem = extracted.wrongItems.find((item) => item.answerKey === resolvedKey)
                || (extracted.wrongItems.length === 1 ? extracted.wrongItems[0] : undefined);
            if (matchItem) {
                if (!markdown && matchItem.markdown) markdown = matchItem.markdown;
                extractedStudentAnswer = matchItem.studentAnswer || '';
                extractedCorrectAnswer = matchItem.correctAnswer || '';
            } else if (wrongRdoc.code && resolvedKey) {
                const rawCode = String(wrongRdoc.code || '').trim();
                if (rawCode) {
                    const escapedKey = resolvedKey.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
                    const matchLine = rawCode.match(
                        new RegExp(`(?:^|\\n)\\s*['"]?${escapedKey}['"]?\\s*:\\s*([^\\n]+)`),
                    );
                    if (matchLine?.[1]) {
                        extractedStudentAnswer = matchLine[1].trim().replace(/^['"]|['"]$/g, '');
                    }
                }
            }
        } catch {
            // 忽略解析异常，继续使用兜底展示
        }
    }

    if (!markdown) markdown = mistakeDoc.questionPreview || '';
    const fallbackCorrect = Object.hasOwn(parsedCfg.answers, resolvedKey)
        ? formatObjectiveAnswer(parsedCfg.answers[resolvedKey])
        : '';

    return {
        markdown,
        studentAnswer: mistakeDoc.wrongAnswer || extractedStudentAnswer || '',
        correctAnswer: mistakeDoc.correctAnswer || extractedCorrectAnswer || fallbackCorrect,
    };
}

/** 幂等建立 AI 缓存、每日额度与阶段学情报告索引。 */
export async function ensureReportIndexes(): Promise<void> {
    if (reportIndexPromise) return reportIndexPromise;
    reportIndexPromise = Promise.all([
        aiCacheColl().createIndex({ domainId: 1, cacheKey: 1 }, { unique: true }),
        aiUsageColl().createIndex({ domainId: 1, uid: 1, dayKey: 1 }, { unique: true }),
        reportColl().createIndex({ domainId: 1, uid: 1, createdAt: -1 }),
    ]).then(() => undefined).catch((err) => {
        reportIndexPromise = null;
        throw err;
    });
    return reportIndexPromise;
}

/** 带超时的 AI 调用封装，防止上游阻塞拖垮 HTTP 处理线程。 */
async function callAiWithTimeout(prompt: string, timeoutMs = DEFAULT_AI_TIMEOUT_MS): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            reject(new Error('AI 服务响应超时，请稍后重试'));
        }, timeoutMs);
    });
    try {
        return await Promise.race([requestHomeworkAiFeedback(prompt), timeoutPromise]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** 查询当前操作者今日（UTC+8）AI 调用额度状态。 */
export async function getAiQuotaStatus(
    domainId: string,
    uid: number,
    isTeacher: boolean,
): Promise<StudyAiQuotaStatus> {
    await ensureReportIndexes();
    const dayKey = utc8DateKey();
    const doc = await aiUsageColl().findOne({ domainId, uid, dayKey });
    const used = Math.max(0, Number(doc?.count || 0));

    if (isTeacher) {
        return {
            unlimited: true,
            limit: STUDENT_AI_DAILY_LIMIT,
            used,
            remaining: 999,
            dayKey,
        };
    }

    return {
        unlimited: false,
        limit: STUDENT_AI_DAILY_LIMIT,
        used,
        remaining: Math.max(0, STUDENT_AI_DAILY_LIMIT - used),
        dayKey,
    };
}

/** 原子扣减 1 次当日 AI 额度（仅在真实 AI 请求成功后调用，失败或命中缓存绝不扣费）。 */
export async function consumeAiQuota(
    domainId: string,
    uid: number,
    dayKey: string,
): Promise<void> {
    await ensureReportIndexes();
    const now = new Date();
    await aiUsageColl().updateOne(
        { domainId, uid, dayKey },
        {
            $inc: { count: 1 },
            $set: { updatedAt: now },
            $setOnInsert: {
                _id: new ObjectId(),
                domainId,
                uid,
                dayKey,
            },
        },
        { upsert: true },
    );
}

/** 按错题键与最近错误记录读取已缓存的 AI 诊断结果。 */
export async function getCachedMistakeDiagnosis(
    domainId: string,
    mistakeKey: string,
    wrongRid?: ObjectId,
): Promise<StudyAiDiagnosisView | null> {
    await ensureReportIndexes();
    const cacheKey = buildAiCacheKey(mistakeKey, wrongRid?.toHexString());
    const doc = await aiCacheColl().findOne({ domainId, cacheKey });
    if (!doc || !doc.content) return null;

    return {
        cacheKey: doc.cacheKey,
        content: doc.content,
        html: renderSafeMarkdownHtml(doc.content),
        createdAtText: formatStudyDateTime(doc.updatedAt || doc.createdAt),
        fromCache: true,
    };
}

/** 生成（或命中缓存返回）单道错题的 AI 启发式诊断。 */
export async function generateMistakeAiDiagnosis(
    domainId: string,
    mistakeId: ObjectId,
    actor: { uid: number; isTeacher: boolean },
    options?: { forceRefresh?: boolean },
): Promise<
    | { ok: true; diagnosis: StudyAiDiagnosisView; fromCache: boolean; quota: StudyAiQuotaStatus }
    | { ok: false; error: 'not_found' | 'quota_exceeded' | 'ai_unavailable'; message: string; quota?: StudyAiQuotaStatus }
> {
    await ensureReportIndexes();
    const mistakeDoc = await getMistakeDoc(domainId, mistakeId);
    if (!mistakeDoc) {
        return { ok: false, error: 'not_found', message: '未找到错题' };
    }

    const wrongRid = mistakeDoc.lastWrongRid || mistakeDoc.firstWrongRid;
    const cacheKey = buildAiCacheKey(mistakeDoc.mistakeKey, wrongRid?.toHexString());
    const quota = await getAiQuotaStatus(domainId, actor.uid, actor.isTeacher);

    if (!options?.forceRefresh) {
        const cached = await getCachedMistakeDiagnosis(domainId, mistakeDoc.mistakeKey, wrongRid);
        if (cached) {
            return { ok: true, diagnosis: cached, fromCache: true, quota };
        }
    }

    if (!actor.isTeacher && quota.remaining <= 0) {
        return {
            ok: false,
            error: 'quota_exceeded',
            message: `今日 AI 错因诊断次数已达上限（${STUDENT_AI_DAILY_LIMIT} 次/天），明日自动刷新。`,
            quota,
        };
    }

    const [pdoc, wrongRdoc, activePlan] = await Promise.all([
        ProblemModel.get(domainId, mistakeDoc.pid, ProblemModel.PROJECTION_PUBLIC, true),
        wrongRid ? RecordModel.coll.findOne({ domainId, _id: wrongRid }) : Promise.resolve(null),
        planColl().findOne({ domainId, uid: mistakeDoc.uid, active: true }, { sort: { updatedAt: -1 } }) as Promise<StudyPlanDoc | null>,
    ]);

    const rawStatement = extractProblemStatementText(pdoc?.content);
    const objectiveCtx = mistakeDoc.kind === 'objective'
        ? extractObjectiveDiagnosisContext(mistakeDoc, pdoc, wrongRdoc)
        : null;

    const tags = Array.isArray(pdoc?.tag) && pdoc.tag.length
        ? pdoc.tag.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)
        : (mistakeDoc.tagFamilies || []).map((id) => tagFamilyLabel(id));

    const wrongVerdict = typeof wrongRdoc?.status === 'number'
        ? recordStatusLabel(wrongRdoc.status)
        : (typeof mistakeDoc.lastStatus === 'number' ? recordStatusLabel(mistakeDoc.lastStatus) : '');

    const errorReasonLabels = (mistakeDoc.errorReasons || [])
        .map((k) => ERROR_REASON_MAP[k]?.label || '')
        .filter(Boolean);

    const prompt = buildMistakeDiagnosisPrompt({
        kind: mistakeDoc.kind,
        problemTitle: String(pdoc?.title || `题目 #${mistakeDoc.pid}`),
        problemSlug: pdoc?.pid || mistakeDoc.pid,
        difficultyText: difficultyLabel(mistakeDoc.difficulty ?? pdoc?.difficulty),
        tags,
        planBadge: activePlan ? formatPlanBadge(activePlan) : undefined,
        // 理论题已拆分出精确小题题干时不再混入整卷其余小题，避免干扰 AI 判断
        statementText: objectiveCtx?.markdown ? '' : rawStatement,
        wrongCode: mistakeDoc.kind !== 'objective' && typeof wrongRdoc?.code === 'string'
            ? wrongRdoc.code
            : undefined,
        wrongVerdict: wrongVerdict || undefined,
        failedCaseSummary: wrongRdoc ? summarizeFailedCases(wrongRdoc) : undefined,
        objectiveMarkdown: objectiveCtx?.markdown || undefined,
        studentAnswer: objectiveCtx?.studentAnswer || undefined,
        correctAnswer: objectiveCtx?.correctAnswer || undefined,
        errorReasonLabels,
        studentNote: (mistakeDoc.studentNote || '').trim() || undefined,
    });

    let content: string;
    try {
        content = await callAiWithTimeout(prompt, DEFAULT_AI_TIMEOUT_MS);
    } catch (err) {
        logger.warn('generateMistakeAiDiagnosis AI call failed for mistake=%s: %o', mistakeId.toHexString(), err);
        return {
            ok: false,
            error: 'ai_unavailable',
            message: (err instanceof Error && err.message) ? err.message : 'AI 服务暂时不可用，请稍后重试',
            quota,
        };
    }

    const now = new Date();
    await aiCacheColl().updateOne(
        { domainId, cacheKey },
        {
            $set: {
                mistakeKey: mistakeDoc.mistakeKey,
                pid: mistakeDoc.pid,
                ...(wrongRid ? { wrongRid } : {}),
                promptVersion: AI_DIAGNOSIS_PROMPT_VERSION,
                content,
                createdBy: actor.uid,
                updatedAt: now,
            },
            $setOnInsert: {
                _id: new ObjectId(),
                domainId,
                cacheKey,
                createdAt: now,
            },
        },
        { upsert: true },
    );

    if (!actor.isTeacher) {
        await consumeAiQuota(domainId, actor.uid, quota.dayKey);
    }

    const updatedQuota = actor.isTeacher
        ? quota
        : await getAiQuotaStatus(domainId, actor.uid, false);

    return {
        ok: true,
        diagnosis: {
            cacheKey,
            content,
            html: renderSafeMarkdownHtml(content),
            createdAtText: formatStudyDateTime(now),
            fromCache: false,
        },
        fromCache: false,
        quota: updatedQuota,
    };
}

/** 列出指定学生的阶段学情报告存档（最近 30 条，按创建时间倒序）。 */
export async function listUserReports(
    domainId: string,
    uid: number,
    handler: UrlBuilder,
    uidQuery = '',
): Promise<StudyReportListItem[]> {
    await ensureReportIndexes();
    const docs = await reportColl()
        .find({ domainId, uid })
        .sort({ createdAt: -1 })
        .limit(MAX_REPORT_LIST_LIMIT)
        .toArray();
    if (!docs.length) return [];

    const uids = [...new Set(docs.map((d) => d.generatedBy).filter((u) => Number.isSafeInteger(u) && u > 0))];
    const udict = uids.length ? await UserModel.getList(domainId, uids) : {};

    return docs.map((doc) => {
        const id = doc._id.toHexString();
        const snap = doc.metricsSnapshot;
        return {
            id,
            periodLabel: doc.periodLabel,
            periodRangeText: `${snap.periodStartText} ~ ${snap.periodEndText}`,
            planBadge: snap.planBadge || '',
            aiStatus: doc.aiStatus,
            aiStatusLabel: aiStatusLabelOf(doc.aiStatus),
            aiError: doc.aiError || '',
            periodSolvedCount: Number(snap.periodSolvedCount || 0),
            periodMistakeAdded: Number(snap.periodMistakeAdded || 0),
            periodMistakeMastered: Number(snap.periodMistakeMastered || 0),
            totalActiveMistakes: Number(snap.totalActiveMistakes || 0),
            overallMasteryRate: Number(snap.overallMasteryRate || 0),
            hasTeacherRemark: Boolean((doc.teacherRemark || '').trim()),
            generatedByName: userNameOf(udict, doc.generatedBy),
            createdAtText: formatStudyDateTime(doc.createdAt),
            detailUrl: `${handler.url('dtoj_study_report_detail', { id })}${uidQuery}`,
            printUrl: `${handler.url('dtoj_study_report_print', { id })}${uidQuery}`,
        };
    });
}

/** 按时间窗口相关度与未掌握紧迫度筛选最具代表性的最多 6 道重点错题。 */
function pickHighlightMistakes(
    mistakes: StudyMistakeDoc[],
    startMs: number,
    endMs: number,
): StudyMistakeDoc[] {
    const scoreOf = (m: StudyMistakeDoc): number => {
        const createdMs = toTimestampMs(m.createdAt);
        const updatedMs = toTimestampMs(m.updatedAt);
        const inPeriod = (Number.isFinite(createdMs) && createdMs >= startMs && createdMs <= endMs)
            || (Number.isFinite(updatedMs) && updatedMs >= startMs && updatedMs <= endMs);
        let score = 0;
        if (m.status === 'unmastered') score += 40;
        else if (m.status === 'consolidating') score += 30;
        else if (m.status === 'pending_review') score += 15;
        else score += 5;
        if (inPeriod) score += 25;
        score += Math.min(20, (m.wrongCount || 1) * 3);
        score += Math.min(10, (m.relapseCount || 0) * 5);
        return score;
    };

    return [...mistakes]
        .sort((a, b) => {
            const diff = scoreOf(b) - scoreOf(a);
            if (diff !== 0) return diff;
            return toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt);
        })
        .slice(0, MAX_HIGHLIGHT_MISTAKES);
}

/** 生成并存档阶段学情报告（AI 不可用或额度不足时自动降级为纯规则引擎，绝不阻断存档）。 */
export async function generateStudyReport(
    domainId: string,
    uid: number,
    actor: { uid: number; role: 'student' | 'teacher'; isTeacher: boolean },
    options: { preset?: string; startDate?: string; endDate?: string; withAi?: boolean },
    handler: UrlBuilder,
    uidQuery = '',
): Promise<{ report: StudyReportDoc; quotaUsed: boolean; aiFallbackReason?: string }> {
    await ensureReportIndexes();

    const nowMs = Date.now();
    const period = resolveReportPeriod(options.preset || '7d', options.startDate, options.endDate, nowMs);
    const startMs = period.startDate.getTime();
    const endMs = period.endDate.getTime();

    await ensureUserBackfill(domainId, uid, 'recent90');

    // ObjectId 仅精确到秒，查询范围前后各留 1 秒余量，随后按毫秒精确过滤
    const startOid = ObjectId.createFromTime(Math.max(0, Math.floor((startMs - 1000) / 1000)));
    const endOid = ObjectId.createFromTime(Math.max(0, Math.ceil((endMs + 1000) / 1000)));

    const [analytics, targetUser, allMistakes, periodAcRecords] = await Promise.all([
        buildStudyAnalyticsView(domainId, uid, handler, uidQuery),
        UserModel.getById(domainId, uid),
        mistakeColl()
            .find({ domainId, uid, archived: { $ne: true } })
            .sort({ updatedAt: -1 })
            .toArray(),
        RecordModel.coll
            .find({
                domainId,
                uid,
                status: STATUS.STATUS_ACCEPTED,
                _id: { $gte: startOid, $lte: endOid },
            })
            .project<{ _id: ObjectId; pid: number }>({ pid: 1, _id: 1 })
            .toArray(),
    ]);

    const periodSolvedPidSet = new Set<number>();
    for (const rec of periodAcRecords) {
        const atMs = rec?._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN;
        if (!Number.isFinite(atMs) || atMs < startMs || atMs > endMs) continue;
        const pid = Number(rec.pid);
        if (Number.isSafeInteger(pid) && pid > 0) {
            periodSolvedPidSet.add(pid);
        }
    }

    const pickedMistakes = pickHighlightMistakes(allMistakes, startMs, endMs);

    // 合并周期 AC 题号与重点错题题号，一次批量查库避免重复 round-trip
    const neededPidSet = new Set<number>(periodSolvedPidSet);
    for (const m of pickedMistakes) {
        if (Number.isSafeInteger(m.pid) && m.pid > 0) neededPidSet.add(m.pid);
    }

    const pdict: Record<number, any> = {};
    if (neededPidSet.size) {
        const pdocs = await ProblemModel.getMulti(
            domainId,
            { docId: { $in: [...neededPidSet] } },
            ['docId', 'pid', 'title', 'config'] as any,
        ).toArray();
        for (const pdoc of pdocs) {
            const docId = Number(pdoc?.docId);
            if (Number.isSafeInteger(docId) && docId > 0) pdict[docId] = pdoc;
        }
    }

    let periodCodeSolved = 0;
    let periodTheorySolved = 0;
    for (const pid of periodSolvedPidSet) {
        if (isObjectiveProblem(pdict[pid])) periodTheorySolved += 1;
        else periodCodeSolved += 1;
    }

    let periodMistakeAdded = 0;
    let periodMistakeMastered = 0;
    for (const m of allMistakes) {
        const createdMs = toTimestampMs(m.createdAt);
        if (Number.isFinite(createdMs) && createdMs >= startMs && createdMs <= endMs) {
            periodMistakeAdded += 1;
        }
        if (m.status === 'mastered') {
            const masteredMs = toTimestampMs(m.verifiedAt ?? m.updatedAt);
            if (Number.isFinite(masteredMs) && masteredMs >= startMs && masteredMs <= endMs) {
                periodMistakeMastered += 1;
            }
        }
    }

    const overviewStats = computeOverviewStats(allMistakes, nowMs);

    const highlightMistakes: StudyReportHighlightMistake[] = pickedMistakes.map((m) => {
        const pdoc = pdict[m.pid];
        const statusMeta = MISTAKE_STATUS_META[m.status] || MISTAKE_STATUS_META.unmastered;
        const subQuestionText = m.kind === 'objective'
            ? (m.questionNumber
                ? `第 ${m.questionNumber} 小题${m.questionPreview ? `：${m.questionPreview}` : ''}`
                : (m.questionPreview || ''))
            : undefined;
        return {
            mistakeId: m._id.toHexString(),
            pid: m.pid,
            slug: pdoc?.pid || m.pid,
            title: String(pdoc?.title || `题目 #${m.pid}`),
            kindLabel: MISTAKE_KIND_LABELS[m.kind] || m.kind,
            statusLabel: statusMeta.label,
            statusTone: statusMeta.tone,
            wrongCount: m.wrongCount || 1,
            errorReasonLabels: (m.errorReasons || [])
                .map((k) => ERROR_REASON_MAP[k]?.shortLabel || ERROR_REASON_MAP[k]?.label || '')
                .filter(Boolean),
            ...(subQuestionText ? { subQuestionText } : {}),
        };
    });

    const recommendedDirections: StudyReportDirectionSnapshot[] = analytics.directions
        .slice(0, 3)
        .map((d) => ({
            rank: d.rank,
            title: d.title,
            focusChapter: d.focusChapter,
            priorityLabel: d.priorityLabel,
            reasonSummary: d.reasonSummary,
            errorPitfallHint: d.errorPitfallHint,
            problems: (d.problems || []).slice(0, 5).map((p) => ({
                docId: p.docId,
                slug: p.slug,
                title: p.title,
                difficultyText: p.difficultyText,
                badgeLabel: p.badgeLabel,
            })),
        }));

    const snapshot: StudyReportMetricsSnapshot = {
        periodPreset: period.preset,
        periodLabel: period.label,
        periodStartText: period.startInput,
        periodEndText: period.endInput,
        studentName: targetUser?.displayName || targetUser?.uname || `#${uid}`,
        studentUname: targetUser?.uname || '',
        planBadge: analytics.plan?.badgeText || '',
        examDateText: analytics.plan?.examDateText || '',
        daysRemaining: analytics.plan ? analytics.plan.daysRemaining : null,
        syllabusCoveragePct: analytics.plan ? analytics.syllabusSummary.coveragePct : null,
        hotspotGapCount: analytics.plan ? analytics.syllabusSummary.hotspotGapCount : 0,
        periodSolvedCount: periodCodeSolved + periodTheorySolved,
        periodCodeSolved,
        periodTheorySolved,
        periodMistakeAdded,
        periodMistakeMastered,
        currentUnmastered: overviewStats.unmasteredCount,
        currentConsolidating: overviewStats.consolidatingCount,
        currentPendingReview: overviewStats.pendingReviewCount,
        currentMastered: overviewStats.masteredCount,
        totalActiveMistakes: overviewStats.totalActive,
        overallMasteryRate: overviewStats.masteryRate,
        topWeakTopics: overviewStats.weakTopics.map((row) => ({
            label: row.label,
            unmastered: row.unmastered,
            consolidating: row.consolidating,
            weakRate: row.weakRate,
        })),
        topErrorReasons: analytics.topErrorReasons.map((r) => ({
            label: r.label,
            count: r.count,
            hint: r.hint,
        })),
        highlightMistakes,
        recommendedDirections,
    };

    // 始终先生成家长友好的规则引擎版本作为秒出基线；启用 AI 时后台异步润色，避免请求超时
    const ruleMd = buildRuleBasedReportNarrative(snapshot);
    let aiStatus: StudyReportDoc['aiStatus'] = 'rule';
    let aiError = '';
    const aiSummaryMarkdown = ruleMd;
    const quotaUsed = false;
    let aiFallbackReason: string | undefined;
    let shouldDispatchAi = false;
    let quotaDayKey = utc8DateKey();

    if (options.withAi !== false) {
        const quota = await getAiQuotaStatus(domainId, actor.uid, actor.isTeacher);
        quotaDayKey = quota.dayKey;
        if (!actor.isTeacher && quota.remaining <= 0) {
            aiStatus = 'fallback';
            aiFallbackReason = 'quota_exceeded';
            aiError = `今日 AI 额度已用完（学生每日 ${quota.limit} 次），已生成规则版完整报告`;
        } else {
            aiStatus = 'generating';
            shouldDispatchAi = true;
        }
    }

    const now = new Date();
    const report: StudyReportDoc = {
        _id: new ObjectId(),
        domainId,
        uid,
        periodPreset: period.preset,
        periodLabel: period.label,
        periodStart: period.startDate,
        periodEnd: period.endDate,
        generatedBy: actor.uid,
        generatedByRole: actor.role,
        aiStatus,
        ...(aiError ? { aiError } : {}),
        metricsSnapshot: snapshot,
        aiSummaryMarkdown,
        teacherRemark: '',
        createdAt: now,
        updatedAt: now,
    };

    await reportColl().insertOne(report);
    if (shouldDispatchAi) {
        dispatchReportAiRefresh(domainId, report._id, snapshot, actor, quotaDayKey);
    }
    return { report, quotaUsed, aiFallbackReason };
}

/** 在已有报告快照上重新触发后台 AI 评述润色（无需删除重来）。 */
export async function retryStudyReportAi(
    domainId: string,
    reportId: ObjectId,
    actor: { uid: number; isTeacher: boolean },
): Promise<{ started: boolean; reason?: 'not_found' | 'quota_exceeded' | 'already_generating' }> {
    const doc = await getStudyReportDoc(domainId, reportId);
    if (!doc) return { started: false, reason: 'not_found' };

    const key = `${domainId}:${reportId.toHexString()}`;
    if (doc.aiStatus === 'generating' && inflightReportAi.has(key)) {
        return { started: false, reason: 'already_generating' };
    }

    const quota = await getAiQuotaStatus(domainId, actor.uid, actor.isTeacher);
    if (!actor.isTeacher && quota.remaining <= 0) {
        return { started: false, reason: 'quota_exceeded' };
    }

    await reportColl().updateOne(
        { _id: reportId, domainId },
        {
            $set: {
                aiStatus: 'generating',
                aiError: '',
                updatedAt: new Date(),
            },
        },
    );
    dispatchReportAiRefresh(domainId, reportId, doc.metricsSnapshot, actor, quota.dayKey);
    return { started: true };
}

/** 查询报告 AI 润色实时状态（供详情页前端轻量轮询）。 */
export async function getStudyReportAiStatus(
    domainId: string,
    reportId: ObjectId,
): Promise<{ aiStatus: StudyReportDoc['aiStatus']; aiStatusLabel: string; aiError: string } | null> {
    await ensureReportIndexes();
    const doc = await reportColl().findOne(
        { _id: reportId, domainId },
        { projection: { aiStatus: 1, aiError: 1 } },
    );
    if (!doc) return null;
    return {
        aiStatus: doc.aiStatus,
        aiStatusLabel: aiStatusLabelOf(doc.aiStatus),
        aiError: doc.aiError || '',
    };
}

/** 按 ID 读取阶段学情报告原始文档。 */
export async function getStudyReportDoc(
    domainId: string,
    reportId: ObjectId,
): Promise<StudyReportDoc | null> {
    await ensureReportIndexes();
    return reportColl().findOne({ _id: reportId, domainId });
}

/** 构造阶段学情报告详情页及打印页完整视图模型。 */
export async function getStudyReportDetail(
    domainId: string,
    reportId: ObjectId,
    handler: UrlBuilder,
    uidQuery = '',
): Promise<StudyReportDetailView | null> {
    const doc = await getStudyReportDoc(domainId, reportId);
    if (!doc) return null;

    const uids = [...new Set(
        [doc.generatedBy, doc.teacherRemarkBy].filter((u): u is number => Number.isSafeInteger(u) && (u as number) > 0),
    )];
    const udict = uids.length ? await UserModel.getList(domainId, uids) : {};

    const problemUrlMap: Record<number, string> = {};
    const mistakeUrlMap: Record<string, string> = {};

    for (const hm of doc.metricsSnapshot.highlightMistakes || []) {
        if (Number.isSafeInteger(hm.pid) && hm.pid > 0) {
            problemUrlMap[hm.pid] = handler.url('problem_detail', { pid: hm.slug || hm.pid });
        }
        if (hm.mistakeId) {
            mistakeUrlMap[hm.mistakeId] = `${handler.url('dtoj_study_mistake_detail', { id: hm.mistakeId })}${uidQuery}`;
        }
    }

    for (const dir of doc.metricsSnapshot.recommendedDirections || []) {
        for (const prob of dir.problems || []) {
            if (Number.isSafeInteger(prob.docId) && prob.docId > 0) {
                problemUrlMap[prob.docId] = handler.url('problem_detail', { pid: prob.slug || prob.docId });
            }
        }
    }

    const id = doc._id.toHexString();
    return {
        id,
        uid: doc.uid,
        periodLabel: doc.periodLabel,
        periodRangeText: `${doc.metricsSnapshot.periodStartText} ~ ${doc.metricsSnapshot.periodEndText}`,
        aiStatus: doc.aiStatus,
        aiStatusLabel: aiStatusLabelOf(doc.aiStatus),
        aiError: doc.aiError || '',
        metrics: doc.metricsSnapshot,
        summaryMarkdown: doc.aiSummaryMarkdown || '',
        summaryHtml: renderSafeMarkdownHtml(doc.aiSummaryMarkdown || ''),
        teacherRemark: doc.teacherRemark || '',
        teacherRemarkByName: doc.teacherRemarkBy ? userNameOf(udict, doc.teacherRemarkBy) : '',
        teacherRemarkAtText: doc.teacherRemarkAt ? formatStudyDateTime(doc.teacherRemarkAt) : '',
        generatedByName: userNameOf(udict, doc.generatedBy),
        generatedByRoleLabel: doc.generatedByRole === 'teacher' ? '教师生成' : '自主生成',
        createdAtText: formatStudyDateTime(doc.createdAt),
        detailUrl: `${handler.url('dtoj_study_report_detail', { id })}${uidQuery}`,
        printUrl: `${handler.url('dtoj_study_report_print', { id })}${uidQuery}`,
        statusUrl: `${handler.url('dtoj_study_report_status', { id })}${uidQuery}`,
        retryAiUrl: `${handler.url('dtoj_study_report_retry_ai', { id })}${uidQuery}`,
        backListUrl: `${handler.url('dtoj_study_reports')}${uidQuery}`,
        problemUrlMap,
        mistakeUrlMap,
    };
}

/** 保存（或清空）阶段学情报告的教师寄语。 */
export async function saveReportTeacherRemark(
    domainId: string,
    reportId: ObjectId,
    teacherUid: number,
    remark: string,
): Promise<boolean> {
    await ensureReportIndexes();
    const trimmed = String(remark ?? '').trim().slice(0, MAX_TEACHER_REMARK_CHARS);
    const now = new Date();

    const updateDoc = trimmed
        ? {
            $set: {
                teacherRemark: trimmed,
                teacherRemarkBy: teacherUid,
                teacherRemarkAt: now,
                updatedAt: now,
            },
        }
        : {
            $set: {
                teacherRemark: '',
                updatedAt: now,
            },
            $unset: {
                teacherRemarkBy: 1 as const,
                teacherRemarkAt: 1 as const,
            },
        };

    const res = await reportColl().updateOne({ _id: reportId, domainId }, updateDoc);
    return res.matchedCount > 0;
}

/** 删除一份阶段学情报告存档。 */
export async function deleteStudyReport(
    domainId: string,
    reportId: ObjectId,
): Promise<boolean> {
    await ensureReportIndexes();
    const res = await reportColl().deleteOne({ _id: reportId, domainId });
    return res.deletedCount > 0;
}
