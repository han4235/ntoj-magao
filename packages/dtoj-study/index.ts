import {
    Context,
    db,
    ForbiddenError,
    Logger,
    NotFoundError,
    ObjectId,
    param,
    PERM,
    PRIV,
    ProblemModel,
    Types,
    UserModel,
    ValidationError,
    type Handler,
} from 'hydrooj';
import {
    DtojPageHandler,
    getAllowedSubjectTracks,
    myPendingHomework,
    type SubjectTrack,
} from 'dtoj-ui';
import { canManageGroups, manageableGroups, managesAllGroups } from '../dtoj-ui/userGroups';
import { DIAMOND_DECORATION_CSS } from '../dtoj-diamond/catalog';
import {
    claimAnalyticsMissionReward,
    claimBadFortuneBonus,
    claimSyllabusReward,
    claimWeeklyQuestReward,
    claimWeeklyStreakReward,
    getClaimedSyllabusRewardKeys,
    getClaimedWeeklyQuestKeys,
    getUserDailyCheckinStatus,
    getUserDiamondBadgesBatch,
    getUserDiamondSummary,
    performDailyCheckin,
    WEEKLY_QUEST_REWARD_AMOUNT,
} from '../dtoj-diamond/store';
import { getUserRankHonor } from '../dtoj-rank/index';
import { getShanghaiDayKey, isAnalyticsMissionStepId } from './weeklyStreak';
import { evaluateSyllabusRewards } from './syllabusRewards';
import { buildCheckinEvents, checkinCalendar } from '../dtoj-home/checkin';
import { checkinFortunes, fortuneIndexForDay } from '../dtoj-home/fortunes';
import { loadHomeConfig } from '../dtoj-home/store';
import {
    scheduleNotifyStudentBatchVerifyResult,
    scheduleNotifyStudentCustomConsolidation,
    scheduleNotifyStudentTeacherNote,
    scheduleNotifyStudentVerifyResult,
    setStudyNotifyContext,
} from './notify';
import { resolveReportPeriod } from './aiPrompts';
import {
    deleteStudyReport,
    ensureReportIndexes,
    generateMistakeAiDiagnosis,
    generateStudyReport,
    getAiQuotaStatus,
    getCachedMistakeDiagnosis,
    getStudyReportAiStatus,
    getStudyReportDetail,
    getStudyReportDoc,
    listUserReports,
    retryStudyReportAi,
    saveReportTeacherRemark,
} from './reportStore';
import {
    collapseObjectivePapers,
    collapseTeacherPendingByPaper,
    computeOverviewStats,
    filterMistakesForPlan,
    groupMistakes,
    parseBackfillDateRange,
} from './rules';
import {
    activateArchivedPlan,
    applyTemplateToGroups,
    archiveActivePlan,
    buildRoadmapCatalogByLanguage,
    buildStudyAnalyticsView,
    deleteArchivedPlan,
    deletePlanTemplate,
    ensurePlanIndexes,
    getActivePlanMistakeScopes,
    getActivePlanSummary,
    getBatchStudentPlanMetrics,
    getUserPlans,
    listDomainTrainingsForPlan,
    listPlanTemplates,
    savePlanTemplate,
    saveStudentPlan,
    setPrimaryPlan,
} from './planStore';
import {
    buildChapterPresetsMap,
    defaultFocusChapterSuggestions,
} from './syllabus';
import {
    addTeacherNote,
    batchToggleMistakeArchive,
    countTeacherPending,
    ensureStudyIndexes,
    ensureUserBackfill,
    getMistakeDetailView,
    getMistakeDoc,
    getMistakeDocsByIds,
    getProblemWidgetData,
    getTeacherManagedStudents,
    getUserMistakeNavCountsLite,
    getUserMistakesAndMeta,
    getUserAnalyticsMissionSummary,
    getUserWeeklyQuestsSummary,
    getUserWeeklyStreakSummary,
    hasUserAcOnShanghaiDay,
    handleHomeworkReviewed,
    handleRecordJudged,
    listTeacherWorkspaceData,
    toggleManualMistake,
    updateConsolidationPids,
    updateStudentAnnotation,
    userInAnyGroup,
    verifyMistakeBatch,
    verifyMistakeMastery,
} from './store';
import {
    ERROR_REASONS,
    EXAM_LEVEL_OPTIONS,
    EXAM_SCOPE_LABELS,
    EXAM_TRACK_LABELS,
    MAX_ACTIVE_PLANS,
    MISTAKE_KIND_LABELS,
    MISTAKE_SOURCE_LABELS,
    MISTAKE_STATUS_META,
    STUDY_LANGUAGE_LABELS,
    tagFamilyLabel,
    type MistakeCardView,
    type MistakeStatus,
    type StudyNavCounts,
    type StudyShellContext,
} from './types';
import {
    AUDIT_LANGUAGE_LABELS,
    AUDIT_RULE_VERSIONS,
    type AuditLanguage,
} from './problemAuditRubric';
import {
    applyAuditSuggestions,
    clearPendingAuditSuggestions,
    ensureProblemAuditIndexes,
    migrateAuditSuggestions,
    getAuditJobStatus,
    getProblemAuditDashboard,
    parseAuditLanguage,
    rejectAuditSuggestions,
    rollbackAuditBatch,
    sortAllChaptersForLanguage,
    startProblemAiReviewJob,
    startProblemAuditJob,
} from './problemAuditStore';

const logger = new Logger('dtoj-study');

const GESP_LEVEL_LABELS: Record<string, string[]> = {
    gesp1: ['GESP一级', 'GESP 1级', 'GESP1级'],
    gesp2: ['GESP二级', 'GESP 2级', 'GESP2级'],
    gesp3: ['GESP三级', 'GESP 3级', 'GESP3级'],
    gesp4: ['GESP四级', 'GESP 4级', 'GESP4级'],
    gesp5: ['GESP五级', 'GESP 5级', 'GESP5级'],
    gesp6: ['GESP六级', 'GESP 6级', 'GESP6级'],
    gesp7: ['GESP七级', 'GESP 7级', 'GESP7级'],
    gesp8: ['GESP八级', 'GESP 8级', 'GESP8级'],
};

const FLASH_OK_MAP: Record<string, string> = {
    added: '已加入错题本。',
    restored: '已从归档恢复到错题本。',
    archived: '已将该错题移出活跃列表（可在「显示已移出」中随时恢复）。',
    archived_batch: '已将本卷错题全部移出活跃列表（可在「显示已移出」中随时恢复）。',
    restored_batch: '已将本卷错题全部恢复到错题本。',
    annotated: '错因标签、文件夹与复盘笔记已保存。',
    classification_saved: '错因标签和分类文件夹已保存。',
    teacher_note: '教师批注已添加。',
    consolidation_refreshed: '已重新为你匹配同考点迁移巩固题。',
    consolidation_pool_exhausted: '当前考点同级别未 AC 题已全部展示（不降级推荐），请先完成当前巩固题或由老师手动指定。',
    consolidation_updated: '已更新该错题的迁移巩固题。',
    verified_confirm: '已确认掌握，错题进入已掌握状态。',
    verified_reject: '已打回至待巩固状态，并更新了迁移巩固题。',
    verified_batch_confirm: '已批量确认本卷全部待验收错题为已掌握。',
    verified_batch_reject: '已批量打回本卷错题至待巩固状态。',
    backfill_done: '历史错题扫描已完成。',
    plan_saved: '学习规划已保存并生效。',
    plan_added: '新的并行目标已添加并生效。',
    plan_primary_set: '已切换为主目标（总览与考纲页默认优先展示）。',
    plan_archived: '已将该目标归档（可在下方历史规划中随时恢复）。',
    plan_activated: '已恢复启用该历史规划为并行目标。',
    plan_deleted: '规划记录已删除。',
    template_saved: '班级规划模板已保存。',
    template_deleted: '班级规划模板已删除。',
    template_applied: '班级规划模板已下发。',
    ai_diagnosed: 'AI 启发式错因诊断已生成。',
    report_generated: '阶段学情报告已生成并存档。',
    report_generated_async: '学情报告已秒速存档！AI 教练正在后台为您润色家长易懂版评述，完成后将自动更新。',
    report_ai_retrying: '已重新启动 AI 评述润色，完成后页面将自动更新。',
    report_generated_fallback: '阶段学情报告已存档（AI 暂不可用或额度不足，已自动使用规则引擎生成完整评述）。',
    report_remark_saved: '教师寄语已保存到该学情报告。',
    report_deleted: '学情报告已删除。',
    audit_scan_started: '后台题库体检已启动，进度将自动刷新。',
    audit_scan_running: '当前语言已有正在进行的扫描任务，已为你切换到实时进度。',
    audit_applied: '已应用选中的难度修正，并自动重排受影响章节（支持一键回滚）。',
    audit_nothing_applied: '没有可自动应用的有效难度修正项。',
    audit_rejected: '已驳回选中建议。',
    audit_cleared: '已清空当前语言全部待审核建议。',
    audit_migrated: '已按建议完成题目迁移并重排目标章节（支持一键回滚）。',
    audit_nothing_migrated: '没有可按建议迁移的条目（请确认所选建议具备目标章节）。',
    audit_sorted: '已完成当前语言章节由易到难一键重排（支持一键回滚）。',
    audit_no_sort_needed: '当前语言所有非锁定章节均已按难度由易到难排好，无需变动。',
    audit_rolled_back: '已成功回滚该批次，原题目难度与章节顺序均已恢复。',
    audit_ai_started: 'AI 语义深度复核已在后台启动，进度将自动刷新（复核结论不自动覆盖原题，需人工确认）。',
    audit_ai_running: '当前语言已有正在进行的体检/复核任务，已为你切换到实时进度。',
};

const FLASH_ERR_MAP: Record<string, string> = {
    invalid_params: '提交参数不完整或格式无效，请检查后重试。',
    invalid_date_range: '自定义时间段格式无效或开始日期晚于结束日期，请重新选择后重试。',
    not_found: '未找到对应的错题或题目。',
    empty_note: '批注内容不能为空。',
    empty_name: '模板名称不能为空。',
    no_groups: '请至少选择一个要下发的班级小组。',
    invalid_pids: '未找到有效题号，请输入如 P1001 或 1001 后重试。',
    classification_required: '请选择并保存至少一个错因标签，再提交验收。',
    forbidden: '你没有权限执行该操作。',
    action_failed: '操作未能完成，请刷新页面后重试。',
    max_active_plans: `最多同时启用 ${MAX_ACTIVE_PLANS} 个并行目标，请先归档已完成的目标后再新增或恢复。`,
    ai_quota_exceeded: '今日 AI 诊断额度已用完（学生每日 5 次，已缓存错题重复查看不计次）。',
    ai_unavailable: 'AI 服务暂时不可用，请稍后重试。',
};

interface ResolvedTarget {
    domainId: string;
    targetUid: number;
    targetName: string;
    targetUname: string;
    isSelf: boolean;
    isTeacherViewer: boolean;
    canManageAnyStudent: boolean;
    uidQuery: string;
}

function clip(raw: unknown, maxLen: number): string {
    if (Array.isArray(raw)) return String(raw[0] ?? '').trim().slice(0, maxLen);
    return String(raw ?? '').trim().slice(0, maxLen);
}

function safeJsonForScript(value: unknown): string {
    return JSON.stringify(value).replace(/</g, '\\u003c');
}

function buildPlanFormOptions(allowedTracks?: readonly SubjectTrack[]) {
    const entries = Object.entries(STUDY_LANGUAGE_LABELS)
        .filter(([value]) => !allowedTracks || allowedTracks.includes(value as SubjectTrack));
    return {
        languageOptions: entries.map(([value, label]) => ({
            key: value,
            value,
            label,
        })),
        trackOptions: Object.entries(EXAM_TRACK_LABELS).map(([value, label]) => ({
            key: value,
            value,
            label,
        })),
        scopeOptions: Object.entries(EXAM_SCOPE_LABELS).map(([value, label]) => ({
            key: value,
            value,
            label,
        })),
        levelOptionsJson: safeJsonForScript(EXAM_LEVEL_OPTIONS),
        chapterPresetsJson: safeJsonForScript(buildChapterPresetsMap()),
    };
}

function parseGroupNamesInput(raw: unknown): string[] {
    if (raw === undefined || raw === null || raw === '') return [];
    const tokens = Array.isArray(raw)
        ? raw.flatMap((v) => String(v ?? '').split(/[,，\r\n]+/))
        : String(raw).split(/[,，\r\n]+/);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const token of tokens) {
        const name = token.trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        out.push(name);
    }
    return out;
}

function isTruthyFlag(raw: unknown): boolean {
    if (raw === true || raw === 1) return true;
    const s = String(raw ?? '').trim().toLowerCase();
    return s === '1' || s === 'true' || s === 'on' || s === 'yes';
}

function parseWithAiOption(body: Record<string, unknown>): boolean {
    const mode = clip(body.mode, 20).toLowerCase();
    if (mode === 'rule') return false;
    if (mode === 'ai') return true;
    const raw = body.withAi;
    if (raw === undefined || raw === null || raw === '') return true;
    if (Array.isArray(raw)) {
        return raw.some((v) => isTruthyFlag(v));
    }
    return isTruthyFlag(raw);
}

function domainIdOf(handler: Handler): string {
    return String(handler.args?.domainId || handler.domain?._id || 'system');
}

function readFlashMessages(handler: Handler): { flashOk: string; flashErr: string } {
    const query = (handler.request.query || {}) as Record<string, unknown>;
    const okKey = clip(query.ok, 40);
    const errKey = clip(query.err, 40);
    const nVal = Number(query.n);
    const skipVal = Number(query.skip);
    let flashOk = FLASH_OK_MAP[okKey] || '';
    if (okKey === 'backfill_done' && Number.isFinite(nVal)) {
        flashOk = `历史错题扫描已完成，新增收录 ${Math.max(0, Math.floor(nVal))} 条错题。`;
    } else if (okKey === 'archived_batch' && Number.isFinite(nVal)) {
        flashOk = `已将本卷 ${Math.max(0, Math.floor(nVal))} 道错题全部移出错题本（可在「显示已移出」中随时恢复）。`;
    } else if (okKey === 'restored_batch' && Number.isFinite(nVal)) {
        flashOk = `已将本卷 ${Math.max(0, Math.floor(nVal))} 道错题全部恢复到错题本。`;
    } else if (okKey === 'template_applied' && Number.isFinite(nVal)) {
        const applied = Math.max(0, Math.floor(nVal));
        const skipped = Number.isFinite(skipVal) ? Math.max(0, Math.floor(skipVal)) : 0;
        flashOk = skipped > 0
            ? `已向 ${applied} 名学生下发班级规划模板（保留了 ${skipped} 名学生的自主规划）。`
            : `已向 ${applied} 名学生下发班级规划模板。`;
    } else if (okKey === 'audit_cleared' && Number.isFinite(nVal)) {
        flashOk = `已清空当前语言 ${Math.max(0, Math.floor(nVal))} 条待审核建议（不影响已应用记录与人工锁定）。`;
    } else if (okKey === 'audit_migrated' && Number.isFinite(nVal)) {
        const migrated = Math.max(0, Math.floor(nVal));
        flashOk = `已按建议迁移 ${migrated} 道题目并自动重排目标章节（支持一键回滚）。`;
    }
    const flashErr = FLASH_ERR_MAP[errKey] || '';
    return { flashOk, flashErr };
}

/** 将相对路径安全拼入查询参数，避免开放重定向并清理旧 flash 参数。 */
function withQueryParams(basePath: string, params: Record<string, string | number | undefined>): string {
    const safeBase = basePath.startsWith('/') && !basePath.startsWith('//') ? basePath : '/study/mistakes';
    const [pathname, rawSearch = ''] = safeBase.split('?');
    const search = new URLSearchParams(rawSearch);
    search.delete('ok');
    search.delete('err');
    search.delete('n');
    search.delete('skip');
    for (const [key, val] of Object.entries(params)) {
        if (val === undefined || val === '') search.delete(key);
        else search.set(key, String(val));
    }
    const qs = search.toString();
    return qs ? `${pathname}?${qs}` : pathname;
}

/** 从提交字段或同源 Referer 提取安全的站内回跳相对路径。 */
function resolveSafeBackPath(handler: Handler, fallback: string, explicit?: string): string {
    if (explicit && explicit.startsWith('/') && !explicit.startsWith('//')) {
        return explicit;
    }
    const referer = String(handler.request.headers?.referer || '');
    if (referer) {
        try {
            const parsed = new URL(referer);
            const pathWithSearch = `${parsed.pathname}${parsed.search}`;
            if (pathWithSearch.startsWith('/') && !pathWithSearch.startsWith('//')) {
                return pathWithSearch;
            }
        } catch {
            // Referer 格式异常时回退到默认地址
        }
    }
    return fallback;
}

function wantsJsonResponse(handler: Handler): boolean {
    const accept = String(handler.request.headers?.accept || '');
    const xhr = String(handler.request.headers?.['x-requested-with'] || '');
    const body = (handler.request.body || {}) as Record<string, unknown>;
    return body.format === 'json'
        || xhr.toLowerCase() === 'xmlhttprequest'
        || (accept.includes('application/json') && !accept.includes('text/html'));
}

/** 判断当前用户是否具备教师权限以管理目标学生（含管理员全量权限与教师自管小组权限）。 */
async function canActAsTeacherFor(domainId: string, actor: Handler['user'], studentUid: number): Promise<boolean> {
    if (!canManageGroups(actor)) return false;
    if (managesAllGroups(actor)) return true;
    if (actor._id === studentUid) return true;
    const groups = await manageableGroups(domainId, actor);
    return groups.some((g) => Array.isArray(g.uids) && g.uids.includes(studentUid));
}

/**
 * 解析当前请求的目标学生视角，并严格校验教师跨账号访问权限：
 * - 未指定 uid 或等于本人：返回本人视角；
 * - 指定他人 uid：必须具备 managesAllGroups，或目标 uid 落在本人名下 manageableGroups 中。
 */
async function resolveStudentTarget(handler: Handler, overrideUid?: number): Promise<ResolvedTarget> {
    const domainId = domainIdOf(handler);
    const selfUid = Number(handler.user._id);
    const query = (handler.request.query || {}) as Record<string, unknown>;
    const body = (handler.request.body || {}) as Record<string, unknown>;
    const rawUid = overrideUid !== undefined ? overrideUid : (query.uid ?? body.uid);
    const canManage = canManageGroups(handler.user);

    const parsedUid = rawUid !== undefined && rawUid !== null && String(rawUid).trim() !== ''
        ? Number(rawUid)
        : selfUid;

    if (!Number.isSafeInteger(parsedUid) || parsedUid <= 0) {
        throw new ValidationError('uid');
    }

    if (parsedUid === selfUid) {
        return {
            domainId,
            targetUid: selfUid,
            targetName: handler.user.displayName || handler.user.uname || `#${selfUid}`,
            targetUname: handler.user.uname || '',
            isSelf: true,
            isTeacherViewer: canManage,
            canManageAnyStudent: canManage,
            uidQuery: '',
        };
    }

    const allowed = await canActAsTeacherFor(domainId, handler.user, parsedUid);
    if (!allowed) throw new ForbiddenError();

    const targetUser = await UserModel.getById(domainId, parsedUid);
    if (!targetUser) throw new NotFoundError('User');

    return {
        domainId,
        targetUid: parsedUid,
        targetName: targetUser.displayName || targetUser.uname || `#${parsedUid}`,
        targetUname: targetUser.uname || '',
        isSelf: false,
        isTeacherViewer: true,
        canManageAnyStudent: canManage,
        uidQuery: `?uid=${parsedUid}`,
    };
}

function buildShell(
    activeSection: StudyShellContext['activeSection'],
    target: ResolvedTarget,
    counts: StudyNavCounts,
    backfillInfo: StudyShellContext['backfillInfo'],
    teacherPending: number,
): StudyShellContext {
    return {
        activeSection,
        targetUid: target.targetUid,
        targetName: target.targetName,
        targetUname: target.targetUname,
        isSelf: target.isSelf,
        isTeacherViewer: target.isTeacherViewer,
        canManageAnyStudent: target.canManageAnyStudent,
        uidQuery: target.uidQuery,
        counts: {
            ...counts,
            teacherPending,
        },
        backfillInfo,
    };
}

function cardMatchesGesp(card: MistakeCardView, needle: string): boolean {
    const lower = needle.trim().toLowerCase();
    if (!lower) return true;
    for (const lv of card.gespLevels || []) {
        if (lv.toLowerCase() === lower || lv.toLowerCase().includes(lower)) return true;
        const aliases = GESP_LEVEL_LABELS[lv] || [];
        if (aliases.some((a) => a.toLowerCase().includes(lower) || lower.includes(a.toLowerCase()))) {
            return true;
        }
    }
    return false;
}

function cardMatchesSearch(card: MistakeCardView, needle: string): boolean {
    const lower = needle.trim().toLowerCase();
    if (!lower) return true;
    if (String(card.pid).includes(lower)) return true;
    if (String(card.problemSlug).toLowerCase().includes(lower)) return true;
    if (card.problemTitle.toLowerCase().includes(lower)) return true;
    if (card.questionPreview.toLowerCase().includes(lower)) return true;
    if (card.studentNoteExcerpt.toLowerCase().includes(lower)) return true;
    if (card.folders.some((f) => f.toLowerCase().includes(lower))) return true;
    if (card.tagFamilies.some((f) => f.id.toLowerCase().includes(lower) || f.label.toLowerCase().includes(lower))) {
        return true;
    }
    if (cardMatchesGesp(card, lower)) return true;
    return false;
}

/** 1. 学习中心总览 `/study` */
class DtojStudyOverviewHandler extends DtojPageHandler {
    async get() {
        const target = await resolveStudentTarget(this);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const selectedPlanId = clip(query.planId, 32);

        const [data, teacherPending, managed, plans, planSummary, planScopes, weeklyStreak, homeCfg, claimedQuestKeys] = await Promise.all([
            getUserMistakesAndMeta(target.domainId, target.targetUid, this, target.uidQuery),
            target.canManageAnyStudent ? countTeacherPending(target.domainId, this.user) : Promise.resolve(0),
            target.canManageAnyStudent ? getTeacherManagedStudents(target.domainId, this.user) : Promise.resolve(null),
            getUserPlans(target.domainId, target.targetUid, selectedPlanId),
            getActivePlanSummary(target.domainId, target.targetUid, this, target.uidQuery, selectedPlanId),
            getActivePlanMistakeScopes(target.domainId, target.targetUid, selectedPlanId),
            getUserWeeklyStreakSummary(target.domainId, target.targetUid).catch((err) => {
                logger.warn('getUserWeeklyStreakSummary failed: %o', err);
                return null;
            }),
            loadHomeConfig(target.domainId).catch(() => null),
            getClaimedWeeklyQuestKeys(target.domainId, target.targetUid).catch(() => [] as string[]),
        ]);

        const rawLangParam = clip(query.lang, 16).toLowerCase();
        const selectedLang: '' | 'cpp' | 'python' | 'scratch' = (
            rawLangParam === 'cpp' || rawLangParam === 'python' || rawLangParam === 'scratch'
        ) ? rawLangParam : '';
        const primaryPlanLanguage = planSummary?.plan?.language || plans.activePlan?.language || '';

        const langCountMap: Record<'cpp' | 'python' | 'scratch', number> = { cpp: 0, python: 0, scratch: 0 };
        const cardLangById = new Map<string, string>();
        for (const card of data.cards) {
            if (card.languageTrack) cardLangById.set(card.id, card.languageTrack);
            if (!card.archived && card.languageTrack && Object.hasOwn(langCountMap, card.languageTrack)) {
                langCountMap[card.languageTrack as 'cpp' | 'python' | 'scratch'] += 1;
            }
        }
        const allowedTracks = await getAllowedSubjectTracks(target.domainId, this.user);
        const visibleTrackList = allowedTracks;
        const languageFilterOptions = visibleTrackList.map((key) => ({
            key,
            value: key,
            label: STUDY_LANGUAGE_LABELS[key],
            count: langCountMap[key],
        }));

        const rawScopeParam = clip(query.scope, 16);
        const hasActivePlan = Boolean(planScopes.selected);
        const overviewScope: 'plan' | 'all_plans' | 'all' = !hasActivePlan
            ? 'all'
            : rawScopeParam === 'all'
                ? 'all'
                : (rawScopeParam === 'all_plans' && planScopes.all.length > 1)
                    ? 'all_plans'
                    : 'plan';

        const activeDocs = data.docs.filter((d) => !d.archived);
        const planScopedDocs = planScopes.selected
            ? filterMistakesForPlan(activeDocs, planScopes.selected)
            : activeDocs;

        let allPlansScopedDocs = planScopedDocs;
        if (planScopes.all.length > 1) {
            const unionIds = new Set<string>();
            for (const sc of planScopes.all) {
                for (const doc of filterMistakesForPlan(activeDocs, sc)) {
                    unionIds.add(doc._id.toHexString());
                }
            }
            allPlansScopedDocs = activeDocs.filter((d) => unionIds.has(d._id.toHexString()));
        }

        const baseScopedDocs = overviewScope === 'plan'
            ? planScopedDocs
            : overviewScope === 'all_plans'
                ? allPlansScopedDocs
                : activeDocs;
        const scopedDocs = selectedLang
            ? baseScopedDocs.filter((d) => cardLangById.get(d._id.toHexString()) === selectedLang)
            : baseScopedDocs;
        const stats = (overviewScope === 'all' && !selectedLang) ? data.stats : computeOverviewStats(scopedDocs);

        const scopedIdSet = new Set(scopedDocs.map((d) => d._id.toHexString()));
        const shell = buildShell('overview', target, data.counts, data.backfillInfo, teacherPending);
        const activeCards = data.cards.filter((c) => (
            !c.archived
            && (!selectedLang || c.languageTrack === selectedLang)
            && (overviewScope === 'all' || scopedIdSet.has(c.id))
        ));
        const recentCandidates = [
            ...activeCards.filter((c) => c.status !== 'mastered'),
            ...activeCards.filter((c) => c.status === 'mastered'),
        ];
        const recentEntries = collapseObjectivePapers(recentCandidates).slice(0, 8);
        const recentMistakes = recentCandidates.slice(0, 8);
        const overviewBase = this.url('dtoj_study');
        const teacherSwitchOptions = (managed?.students || []).map((s) => ({
            uid: s.uid,
            name: s.name,
            uname: s.uname,
            label: s.note ? `${s.name} · ${s.note}` : s.name,
            url: `${overviewBase}?uid=${s.uid}`,
        }));

        const checkinZone = 'Asia/Shanghai';
        const checkinCal = checkinCalendar(checkinZone);
        const checkinUid = Number(target.targetUid) || 0;
        const checkinFortune = checkinFortunes[fortuneIndexForDay(checkinUid, checkinCal.dayKey)] || checkinFortunes[0];
        const [rawCheckinStatus, hasAcToday] = await Promise.all([
            getUserDailyCheckinStatus(target.domainId, checkinUid, checkinCal.dayKey, checkinFortune.level).catch(() => null),
            hasUserAcOnShanghaiDay(target.domainId, checkinUid).catch(() => false),
        ]);
        const dailyCheckinStatus = {
            checkedInToday: Boolean(rawCheckinStatus?.checkedInToday),
            streak: rawCheckinStatus?.streak ?? 0,
            hasAcToday,
            baseAmount: rawCheckinStatus?.baseAmount ?? 1,
            bonusAmount: rawCheckinStatus?.bonusAmount ?? 2,
            bonusClaimed: Boolean(rawCheckinStatus?.bonusClaimed),
            canClaimBonus: Boolean(
                rawCheckinStatus?.checkedInToday
                && (rawCheckinStatus?.bonusAmount ?? 0) > 0
                && !rawCheckinStatus?.bonusClaimed
                && hasAcToday,
            ),
            isGreat: Boolean(rawCheckinStatus?.isGreat),
            isBad: Boolean(rawCheckinStatus?.isBad),
            checkinUrl: this.url('dtoj_study_daily_checkin'),
            bonusUrl: this.url('dtoj_study_daily_checkin_bonus'),
            ticketNo: checkinCal.dayKey.replace(/-/g, ''),
            stampDate: checkinCal.dayKey.slice(5).replace('-', '.'),
        };
        const checkinData = {
            uid: checkinUid,
            who: target.targetName || target.targetUname || '同学',
            dayKey: checkinCal.dayKey,
            calendar: checkinCal,
            events: homeCfg ? buildCheckinEvents(homeCfg.countdowns, checkinZone) : [],
            streak: dailyCheckinStatus.streak,
            fortune: checkinFortune,
            fortuneJson: safeJsonForScript(checkinFortune),
            welcomeText: homeCfg?.checkin?.welcomeText || '欢迎回到学习中心，',
            fortuneSuffix: homeCfg?.checkin?.fortuneTitleSuffix || ' 的今日运势',
            footerTemplate: homeCfg?.checkin?.footerTemplate || '已连续签到 {{streak}} 天',
            emptyEventsText: homeCfg?.checkin?.emptyEventsText || '保持节奏，每天进步一点点',
            goodColor: homeCfg?.checkin?.goodColor || '#047857',
            badColor: homeCfg?.checkin?.badColor || '#6d28d9',
        };
        const hasAnalyticsFilterParam = Boolean(rawScopeParam || rawLangParam || selectedPlanId);
        const weeklyQuests = await getUserWeeklyQuestsSummary(target.domainId, target.targetUid, {
            claimUrl: this.url('dtoj_study_weekly_quest_claim'),
            weeklyStreak,
            planSummary,
            claimedQuestKeys,
        });

        const { flashOk, flashErr } = readFlashMessages(this);
        this.view('dtoj_study_overview', {
            pageName: 'dtoj_study',
            shell,
            stats,
            planSummary,
            activePlans: plans.activePlans,
            selectedPlanId: planSummary?.plan?.id || plans.activePlan?.id || '',
            selectedLang,
            primaryPlanLanguage,
            languageFilterOptions,
            hasActivePlan,
            overviewScope,
            allActiveCount: activeDocs.length,
            planScopedCount: planScopedDocs.length,
            allPlansScopedCount: allPlansScopedDocs.length,
            recentEntries,
            recentMistakes,
            teacherSwitchOptions,
            weeklyStreak,
            weeklyStreakClaimUrl: this.url('dtoj_study_weekly_streak_claim'),
            weeklyQuests,
            weeklyQuestReward: weeklyQuests.reward,
            checkinData,
            dailyCheckinStatus,
            hasAnalyticsFilterParam,
            flashOk,
            flashErr,
        });
    }
}

/** 1b. 领取本周学习连胜紫钻奖励 `/study/weekly-streak/claim`（仅本人可领，服务端强校验与幂等防重） */
class DtojStudyWeeklyStreakClaimHandler extends DtojPageHandler {
    async post() {
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawUid = body.uid !== undefined && body.uid !== '' ? body.uid : query.uid;
        const requestedUid = rawUid !== undefined && rawUid !== '' ? Number(rawUid) : this.user._id;

        this.response.type = 'application/json';
        if (!Number.isInteger(this.user?._id) || this.user._id <= 1 || requestedUid !== this.user._id) {
            this.response.status = 403;
            this.response.body = {
                ok: false,
                error: 'forbidden_proxy_claim',
                message: '仅本人可领取周连胜紫钻奖励，不支持代领',
            };
            return;
        }

        try {
            const summary = await getUserWeeklyStreakSummary(domainId, this.user._id);
            if (!summary.currentWeekQualified || summary.rewardAmount <= 0) {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'not_qualified',
                    message: '本周尚未达标，再活跃学习即可解锁本周紫钻奖励',
                };
                return;
            }

            const result = await claimWeeklyStreakReward({
                domainId,
                uid: this.user._id,
                weekKey: summary.weekKey,
                streakWeeks: summary.currentStreak,
                amount: summary.rewardAmount,
                activeDays: summary.activeDays,
                shieldTriggered: summary.shieldTriggered,
            });

            this.response.body = {
                ok: true,
                claimed: result.claimed,
                alreadyClaimed: result.alreadyClaimed,
                weekKey: result.weekKey,
                streakWeeks: result.streakWeeks,
                amount: result.amount,
                balance: result.balanceAfter,
            };
        } catch (err) {
            logger.warn('DtojStudyWeeklyStreakClaimHandler failed: %o', err);
            this.response.status = 500;
            this.response.body = {
                ok: false,
                error: 'claim_failed',
                message: '领取失败，请稍后重试',
            };
        }
    }
}

/** 1c. 领取「本周闯关主线 4 关全通」额外紫钻奖励 `/study/weekly-quest/claim`（仅本人可领，服务端独立重算 4 关与幂等防重） */
class DtojStudyWeeklyQuestClaimHandler extends DtojPageHandler {
    async post() {
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawUid = body.uid !== undefined && body.uid !== '' ? body.uid : query.uid;
        const requestedUid = rawUid !== undefined && rawUid !== '' ? Number(rawUid) : this.user._id;

        this.response.type = 'application/json';
        if (!Number.isInteger(this.user?._id) || this.user._id <= 1 || requestedUid !== this.user._id) {
            this.response.status = 403;
            this.response.body = {
                ok: false,
                error: 'forbidden_proxy_claim',
                message: '仅本人可领取本周 4 关全通紫钻奖励，不支持代领',
            };
            return;
        }

        try {
            const planSummary = await getActivePlanSummary(domainId, this.user._id, this, '');
            const quests = await getUserWeeklyQuestsSummary(domainId, this.user._id, {
                claimUrl: this.url('dtoj_study_weekly_quest_claim'),
                planSummary,
            });

            if (!quests.allCleared) {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'quests_not_cleared',
                    message: '本周 4 关尚未全部通关，完成全部关卡后再来领取额外紫钻吧',
                };
                return;
            }

            const result = await claimWeeklyQuestReward({
                domainId,
                uid: this.user._id,
                weekKey: quests.weekKey,
                amount: quests.reward.amount,
            });

            this.response.body = {
                ok: true,
                claimed: result.claimed,
                alreadyClaimed: result.alreadyClaimed,
                weekKey: result.weekKey,
                amount: result.amount,
                balance: result.balanceAfter,
            };
        } catch (err) {
            logger.warn('DtojStudyWeeklyQuestClaimHandler failed: %o', err);
            this.response.status = 500;
            this.response.body = {
                ok: false,
                error: 'claim_failed',
                message: '领取失败，请稍后重试',
            };
        }
    }
}

/** 1d. 每日签到真实入库发钻 `/study/daily-checkin`（仅本人可签，按 Asia/Shanghai 运势幂等发钻） */
class DtojStudyDailyCheckinHandler extends DtojPageHandler {
    async post() {
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawUid = body.uid !== undefined && body.uid !== '' ? body.uid : query.uid;
        const requestedUid = rawUid !== undefined && rawUid !== '' ? Number(rawUid) : this.user._id;

        this.response.type = 'application/json';
        if (!Number.isInteger(this.user?._id) || this.user._id <= 1 || requestedUid !== this.user._id) {
            this.response.status = 403;
            this.response.body = {
                ok: false,
                error: 'forbidden_proxy_checkin',
                message: '仅登录用户本人可完成每日签到',
            };
            return;
        }

        try {
            const now = new Date();
            const dayKey = getShanghaiDayKey(now);
            const fortune = checkinFortunes[fortuneIndexForDay(this.user._id, dayKey)] || checkinFortunes[0];
            const [result, hasAcToday] = await Promise.all([
                performDailyCheckin({
                    domainId,
                    uid: this.user._id,
                    dayKey,
                    fortuneLevel: fortune.level,
                    now,
                }),
                hasUserAcOnShanghaiDay(domainId, this.user._id, now).catch(() => false),
            ]);

            this.response.body = {
                ok: true,
                dayKey,
                alreadyCheckedIn: result.alreadyCheckedIn,
                amount: result.amount,
                balance: result.balance,
                streak: result.streak,
                isGreat: result.isGreat,
                isBad: result.isBad,
                bonusAmount: result.bonusAmount,
                hasAcToday,
                fortune,
            };
        } catch (err) {
            logger.warn('DtojStudyDailyCheckinHandler failed: %o', err);
            this.response.status = 500;
            this.response.body = {
                ok: false,
                error: 'checkin_failed',
                message: '签到失败，请稍后重试',
            };
        }
    }
}

/** 1e. 每日签到首 AC 额外紫钻 `/study/daily-checkin/fortune-bonus`（吉签 +2 / 凶签逆天改命 +4，需当日已签到且有 AC） */
class DtojStudyDailyCheckinBonusHandler extends DtojPageHandler {
    async post() {
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawUid = body.uid !== undefined && body.uid !== '' ? body.uid : query.uid;
        const requestedUid = rawUid !== undefined && rawUid !== '' ? Number(rawUid) : this.user._id;

        this.response.type = 'application/json';
        if (!Number.isInteger(this.user?._id) || this.user._id <= 1 || requestedUid !== this.user._id) {
            this.response.status = 403;
            this.response.body = {
                ok: false,
                error: 'forbidden_proxy_claim',
                message: '仅本人可领取每日首 AC 紫钻加成',
            };
            return;
        }

        try {
            const now = new Date();
            const dayKey = getShanghaiDayKey(now);
            const fortune = checkinFortunes[fortuneIndexForDay(this.user._id, dayKey)] || checkinFortunes[0];
            const isBad = String(fortune.level || '').includes('凶');

            const hasAcToday = await hasUserAcOnShanghaiDay(domainId, this.user._id, now);
            if (!hasAcToday) {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'no_ac_today',
                    message: isBad
                        ? '今日还没有 AC 提交，快去 AC 1 题触发逆天改命吧！'
                        : '今日还没有 AC 提交，快去 AC 1 题解锁首 AC 加成吧！',
                };
                return;
            }

            const result = await claimBadFortuneBonus({
                domainId,
                uid: this.user._id,
                dayKey,
                fortuneLevel: fortune.level,
                now,
            });

            this.response.body = {
                ok: true,
                dayKey,
                alreadyClaimed: result.alreadyClaimed,
                amount: result.amount,
                balance: result.balance,
            };
        } catch (err: any) {
            if (err?.message === 'not_checked_in') {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'not_checked_in',
                    message: '请先完成今日签到，再领取逆天改命奖励',
                };
                return;
            }
            logger.warn('DtojStudyDailyCheckinBonusHandler failed: %o', err);
            this.response.status = 500;
            this.response.body = {
                ok: false,
                error: 'bonus_claim_failed',
                message: '领取失败，请稍后重试',
            };
        }
    }
}

/** 2. 错题本列表与多维归拢 `/study/mistakes` */
class DtojStudyMistakesHandler extends DtojPageHandler {
    async get() {
        const target = await resolveStudentTarget(this);
        const [data, teacherPending] = await Promise.all([
            getUserMistakesAndMeta(target.domainId, target.targetUid, this, target.uidQuery),
            target.canManageAnyStudent ? countTeacherPending(target.domainId, this.user) : Promise.resolve(0),
        ]);

        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawView = clip(query.view || query.groupBy, 20);
        const view: 'list' | 'topic' | 'reason' | 'gesp' = (
            rawView === 'list' || rawView === 'topic' || rawView === 'reason'
        ) ? rawView : 'gesp';

        const rawPids = clip(query.pids, 600);
        const pidList = rawPids
            ? [...new Set(
                rawPids
                    .split(',')
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isSafeInteger(n) && n > 0),
            )].slice(0, 80)
            : [];
        const pidSet = pidList.length > 0 ? new Set(pidList) : null;

        const rawLang = clip(query.lang, 16).toLowerCase();
        const lang: '' | 'cpp' | 'python' | 'scratch' = (
            rawLang === 'cpp' || rawLang === 'python' || rawLang === 'scratch'
        ) ? rawLang : '';

        const filters = {
            q: clip(query.q, 80),
            lang,
            kind: clip(query.kind, 20),
            status: clip(query.status, 24),
            family: clip(query.family, 40),
            reason: clip(query.reason, 32),
            folder: clip(query.folder, 40),
            source: clip(query.source, 24),
            gesp: clip(query.gesp, 24),
            pids: pidList.join(','),
            chapter: clip(query.chapter, 80),
            view,
            showArchived: query.showArchived === '1' || query.showArchived === 'true' || query.status === 'archived',
        };

        const filtered = data.cards.filter((card) => {
            if (!filters.showArchived && card.archived) return false;
            if (filters.status === 'archived') {
                if (!card.archived) return false;
            } else if (filters.status && card.status !== filters.status) {
                return false;
            }
            if (filters.lang && card.languageTrack !== filters.lang) return false;
            if (filters.kind && card.kind !== filters.kind) return false;
            if (filters.source && card.source !== filters.source) return false;
            if (filters.family && !card.tagFamilies.some((f) => f.id === filters.family)) return false;
            if (filters.reason && !card.errorReasons.some((r) => r.key === filters.reason)) return false;
            if (filters.folder && !card.folders.includes(filters.folder)) return false;
            if (filters.gesp && !cardMatchesGesp(card, filters.gesp)) return false;
            if (pidSet && !pidSet.has(Number(card.pid))) return false;
            if (filters.q && !cardMatchesSearch(card, filters.q)) return false;
            return true;
        });

        const entries = view === 'list' ? collapseObjectivePapers(filtered) : [];
        const groups = view === 'list'
            ? []
            : groupMistakes(filtered, view).map((g) => ({
                ...g,
                entries: collapseObjectivePapers(g.items),
            }));
        const totalEntries = view === 'list'
            ? entries.length
            : groups.reduce((acc, g) => acc + g.entries.length, 0);

        // 从当前用户的活跃错题汇总可选知识点族与语言分轨计数
        const familyMap = new Map<string, { id: string; value: string; label: string; count: number }>();
        const langCountMap: Record<'cpp' | 'python' | 'scratch', number> = { cpp: 0, python: 0, scratch: 0 };
        for (const card of data.cards) {
            if (card.archived) continue;
            if (card.languageTrack && Object.hasOwn(langCountMap, card.languageTrack)) {
                langCountMap[card.languageTrack as 'cpp' | 'python' | 'scratch'] += 1;
            }
            for (const fam of card.tagFamilies) {
                const entry = familyMap.get(fam.id);
                if (entry) entry.count += 1;
                else familyMap.set(fam.id, { id: fam.id, value: fam.id, label: fam.label, count: 1 });
            }
        }
        if (filters.family && !familyMap.has(filters.family)) {
            familyMap.set(filters.family, {
                id: filters.family,
                value: filters.family,
                label: tagFamilyLabel(filters.family),
                count: 0,
            });
        }
        const families = [...familyMap.values()].sort(
            (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-Hans-CN'),
        );
        const languages = (['cpp', 'python', 'scratch'] as const).map((key) => ({
            key,
            value: key,
            label: STUDY_LANGUAGE_LABELS[key],
            count: langCountMap[key],
        }));

        const statuses: MistakeStatus[] = ['unmastered', 'consolidating', 'pending_review', 'mastered'];
        const filterOptions = {
            languages,
            kinds: Object.entries(MISTAKE_KIND_LABELS).map(([key, label]) => ({ key, value: key, label })),
            statuses: statuses.map((key) => ({ key, value: key, label: MISTAKE_STATUS_META[key].label })),
            families,
            reasons: ERROR_REASONS,
            folders: data.allFolders,
            sources: Object.entries(MISTAKE_SOURCE_LABELS).map(([key, label]) => ({ key, value: key, label })),
        };

        const shell = buildShell('mistakes', target, data.counts, data.backfillInfo, teacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        this.view('dtoj_study_mistakes', {
            pageName: 'dtoj_study_mistakes',
            shell,
            cards: filtered,
            entries,
            groups,
            filters,
            filterOptions,
            totalMatched: filtered.length,
            totalEntries,
            flashOk,
            flashErr,
        });
    }
}

/** 3. 错题详情与双轨批注页 `/study/mistakes/:id` */
class DtojStudyMistakeDetailHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async get(domainId: string, id: ObjectId) {
        const doc = await getMistakeDoc(domainId, id);
        if (!doc) throw new NotFoundError('Mistake');

        const target = await resolveStudentTarget(this, doc.uid);
        const isTeacherViewer = canManageGroups(this.user);
        const [detail, metaData, teacherPending, canTeacherAct, inAnyGroup, aiDiagnosis, aiQuota] = await Promise.all([
            getMistakeDetailView(domainId, id, this, target.uidQuery),
            getUserMistakesAndMeta(domainId, doc.uid, this, target.uidQuery),
            target.canManageAnyStudent ? countTeacherPending(domainId, this.user) : Promise.resolve(0),
            canActAsTeacherFor(domainId, this.user, doc.uid),
            doc.uid === this.user._id ? userInAnyGroup(domainId, doc.uid) : Promise.resolve(true),
            getCachedMistakeDiagnosis(domainId, doc.mistakeKey, doc.lastWrongRid || doc.firstWrongRid),
            getAiQuotaStatus(domainId, this.user._id, isTeacherViewer),
        ]);
        if (!detail) throw new NotFoundError('Mistake');

        const canEditStudent = doc.uid === this.user._id;
        // 未归属任何教师小组的独立学员，在迁移巩固达标进入 pending_review 后允许自主确认掌握
        const canSelfConfirmFallback = canEditStudent && !canTeacherAct && !inAnyGroup;
        const canRunAi = canEditStudent || canTeacherAct;
        const shell = buildShell('mistakes', target, metaData.counts, metaData.backfillInfo, teacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        this.view('dtoj_study_mistake_detail', {
            pageName: 'dtoj_study_mistake_detail',
            shell,
            detail,
            aiDiagnosis,
            aiQuota,
            canRunAi,
            canEditStudent,
            canEditClassification: canEditStudent || canTeacherAct,
            awaitingClassification: doc.status === 'consolidating' && Boolean(doc.consolidation?.passedAt),
            canTeacherAct,
            canSelfConfirmFallback,
            flashOk,
            flashErr,
        });
    }
}

/** 4. 手动加入 / 移出 / 恢复错题 `/study/mistakes/toggle` */
class DtojStudyMistakeToggleHandler extends DtojPageHandler {
    async post() {
        const target = await resolveStudentTarget(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const rawId = clip(body.id, 64);
        const idObj = rawId && ObjectId.isValid(rawId) ? new ObjectId(rawId) : undefined;
        const mistakeKey = clip(body.mistakeKey, 120) || undefined;
        const rawRid = clip(body.rid, 64);
        const ridObj = rawRid && ObjectId.isValid(rawRid) ? new ObjectId(rawRid) : undefined;
        const subKey = clip(body.subKey, 32) || undefined;
        const rawAction = clip(body.action, 20);
        const action = (rawAction === 'add' || rawAction === 'archive' || rawAction === 'restore')
            ? rawAction
            : undefined;

        let pid = Number(body.pid);
        if ((!Number.isSafeInteger(pid) || pid <= 0) && body.pid) {
            const pdoc = await ProblemModel.get(target.domainId, clip(body.pid, 64), ProblemModel.PROJECTION_LIST);
            if (pdoc) pid = pdoc.docId;
        }

        const fallbackUrl = `${this.url('dtoj_study_mistakes')}${target.uidQuery}`;
        const backPath = resolveSafeBackPath(this, fallbackUrl, clip(body.redirect || body.returnUrl, 400));

        if (!idObj && (!Number.isSafeInteger(pid) || pid <= 0)) {
            if (wantsJsonResponse(this)) {
                this.response.type = 'application/json';
                this.response.body = { ok: false, error: 'invalid_params' };
                return;
            }
            this.response.redirect = withQueryParams(backPath, { err: 'invalid_params' });
            return;
        }

        try {
            const result = await toggleManualMistake(target.domainId, target.targetUid, Number.isSafeInteger(pid) ? pid : 0, {
                id: idObj,
                mistakeKey,
                rid: ridObj,
                subKey,
                action,
            });
            if (wantsJsonResponse(this)) {
                this.response.type = 'application/json';
                this.response.body = {
                    ok: true,
                    action: result.action,
                    inBook: result.action !== 'archived',
                    mistakeId: result.mistake ? result.mistake._id.toHexString() : '',
                    status: result.mistake?.status || '',
                    statusLabel: result.mistake ? MISTAKE_STATUS_META[result.mistake.status].label : '',
                    detailUrl: result.mistake
                        ? `${this.url('dtoj_study_mistake_detail', { id: result.mistake._id.toHexString() })}${target.uidQuery}`
                        : '',
                };
                return;
            }
            this.response.redirect = withQueryParams(backPath, { ok: result.action });
        } catch (err) {
            logger.warn('toggleManualMistake failed: %o', err);
            if (wantsJsonResponse(this)) {
                this.response.type = 'application/json';
                this.response.body = { ok: false, error: 'action_failed' };
                return;
            }
            this.response.redirect = withQueryParams(backPath, { err: 'action_failed' });
        }
    }
}

/** 4b. 批量移出 / 恢复多条错题（理论试卷一键全部移出/恢复） `/study/mistakes/toggle-batch` */
class DtojStudyMistakeToggleBatchHandler extends DtojPageHandler {
    async post() {
        const target = await resolveStudentTarget(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const rawIds = Array.isArray(body.ids)
            ? body.ids.map((x) => String(x || ''))
            : String(body.ids ?? '').split(/[,，\s]+/);
        const seen = new Set<string>();
        const objectIds: ObjectId[] = [];
        for (const raw of rawIds) {
            const hex = raw.trim();
            if (!hex || seen.has(hex) || !ObjectId.isValid(hex)) continue;
            seen.add(hex);
            objectIds.push(new ObjectId(hex));
            if (objectIds.length >= 200) break;
        }

        const rawAction = clip(body.action, 20);
        const action: 'archive' | 'restore' = rawAction === 'restore' ? 'restore' : 'archive';
        const fallbackUrl = `${this.url('dtoj_study_mistakes')}${target.uidQuery}`;
        const backPath = resolveSafeBackPath(this, fallbackUrl, clip(body.redirect || body.returnUrl, 400));

        if (!objectIds.length) {
            if (wantsJsonResponse(this)) {
                this.response.type = 'application/json';
                this.response.body = { ok: false, error: 'invalid_params' };
                return;
            }
            this.response.redirect = withQueryParams(backPath, { err: 'invalid_params' });
            return;
        }

        try {
            const res = await batchToggleMistakeArchive(target.domainId, target.targetUid, objectIds, action);
            const count = res.matchedCount;
            if (wantsJsonResponse(this)) {
                this.response.type = 'application/json';
                this.response.body = {
                    ok: true,
                    action,
                    count,
                    modifiedCount: res.modifiedCount,
                };
                return;
            }
            this.response.redirect = withQueryParams(backPath, {
                ok: action === 'archive' ? 'archived_batch' : 'restored_batch',
                n: count,
            });
        } catch (err) {
            logger.warn('batchToggleMistakeArchive failed: %o', err);
            if (wantsJsonResponse(this)) {
                this.response.type = 'application/json';
                this.response.body = { ok: false, error: 'action_failed' };
                return;
            }
            this.response.redirect = withQueryParams(backPath, { err: 'action_failed' });
        }
    }
}

/** 5. 手动触发更早历史错题扫描 `/study/mistakes/backfill` */
class DtojStudyBackfillHandler extends DtojPageHandler {
    async post() {
        const target = await resolveStudentTarget(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const rawMode = clip(body.mode, 20);
        const fallbackUrl = `${this.url('dtoj_study_mistakes')}${target.uidQuery}`;
        const backPath = resolveSafeBackPath(this, fallbackUrl, clip(body.redirect, 400));

        if (rawMode === 'range') {
            const parsedRange = parseBackfillDateRange({
                fromDate: body.fromDate,
                toDate: body.toDate,
                days: body.days,
            });
            if (!parsedRange) {
                this.response.redirect = withQueryParams(backPath, { err: 'invalid_date_range' });
                return;
            }
            try {
                const { addedCount } = await ensureUserBackfill(target.domainId, target.targetUid, {
                    mode: 'range',
                    startMs: parsedRange.startMs,
                    endMs: parsedRange.endMs,
                });
                this.response.redirect = withQueryParams(backPath, { ok: 'backfill_done', n: addedCount });
            } catch (err) {
                logger.error('ensureUserBackfill(range) failed: %o', err);
                this.response.redirect = withQueryParams(backPath, { err: 'action_failed' });
            }
            return;
        }

        const mode = rawMode === 'recent90' ? 'recent90' : 'all';
        try {
            const { addedCount } = await ensureUserBackfill(target.domainId, target.targetUid, mode);
            this.response.redirect = withQueryParams(backPath, { ok: 'backfill_done', n: addedCount });
        } catch (err) {
            logger.error('ensureUserBackfill failed: %o', err);
            this.response.redirect = withQueryParams(backPath, { err: 'action_failed' });
        }
    }
}

/** 6. 保存错因分类及学生本人的复盘笔记 `/study/mistakes/:id/annotate` */
class DtojStudyMistakeAnnotateHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getMistakeDoc(domainId, id);
        if (!doc) throw new NotFoundError('Mistake');
        const isSelf = doc.uid === this.user._id;
        if (!isSelf && !(await canActAsTeacherFor(domainId, this.user, doc.uid))) throw new ForbiddenError();

        const body = (this.request.body || {}) as Record<string, unknown>;
        const folderParts = [body.folders, body.customFolders, body.newFolder]
            .flatMap((v) => (Array.isArray(v) ? v : v !== undefined && v !== null ? [v] : []))
            .map((v) => String(v))
            .join(',');

        const detailUrl = this.url('dtoj_study_mistake_detail', { id: id.toHexString() });
        const uid = isSelf ? undefined : doc.uid;
        try {
            const saved = await updateStudentAnnotation(domainId, id, doc.uid, {
                errorReasons: body.errorReasons,
                folders: folderParts,
                ...(isSelf ? { studentNote: String(body.studentNote ?? '') } : {}),
            });
            this.response.redirect = withQueryParams(detailUrl, saved
                ? { uid, ok: isSelf ? 'annotated' : 'classification_saved' }
                : { uid, err: 'not_found' });
        } catch (err) {
            logger.warn('updateStudentAnnotation failed: %o', err);
            const errKey = err instanceof ValidationError && err.params?.[0] === 'errorReasons'
                ? 'classification_required' : 'action_failed';
            this.response.redirect = withQueryParams(detailUrl, { uid, err: errKey });
        }
    }
}

/** 7. 教师追加批注 `/study/mistakes/:id/teacher-note` */
class DtojStudyMistakeTeacherNoteHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getMistakeDoc(domainId, id);
        if (!doc) throw new NotFoundError('Mistake');
        if (!(await canActAsTeacherFor(domainId, this.user, doc.uid))) {
            throw new ForbiddenError();
        }

        const uidParam = doc.uid === this.user._id ? undefined : doc.uid;
        const detailUrl = this.url('dtoj_study_mistake_detail', { id: id.toHexString() });
        const body = (this.request.body || {}) as Record<string, unknown>;
        const content = String(body.content ?? '').trim();

        if (!content) {
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, err: 'empty_note' });
            return;
        }

        try {
            await addTeacherNote(domainId, id, this.user._id, content);
            if (doc.uid !== this.user._id) {
                scheduleNotifyStudentTeacherNote({
                    domainId,
                    teacherUid: this.user._id,
                    studentUid: doc.uid,
                    mistakeId: id,
                    pid: doc.pid,
                    questionNumber: doc.questionNumber,
                    subKey: doc.subKey,
                    noteContent: content,
                }, this.ctx);
            }
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, ok: 'teacher_note' });
        } catch (err) {
            logger.warn('addTeacherNote failed: %o', err);
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

/** 8. 刷新或自定义迁移巩固题 `/study/mistakes/:id/consolidation` */
class DtojStudyMistakeConsolidationHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getMistakeDoc(domainId, id);
        if (!doc) throw new NotFoundError('Mistake');

        const body = (this.request.body || {}) as Record<string, unknown>;
        const mode = body.mode === 'custom' ? 'custom' : 'refresh';
        const isOwner = doc.uid === this.user._id;
        const isTeacher = await canActAsTeacherFor(domainId, this.user, doc.uid);

        if (mode === 'custom' ? !isTeacher : (!isOwner && !isTeacher)) {
            throw new ForbiddenError();
        }

        const uidParam = isOwner ? undefined : doc.uid;
        const detailUrl = this.url('dtoj_study_mistake_detail', { id: id.toHexString() });

        try {
            const res = await updateConsolidationPids(
                domainId,
                id,
                mode,
                String(body.pids ?? body.customPids ?? ''),
                isTeacher,
            );
            if (mode === 'custom' && isTeacher && doc.uid !== this.user._id) {
                scheduleNotifyStudentCustomConsolidation({
                    domainId,
                    teacherUid: this.user._id,
                    studentUid: doc.uid,
                    mistakeId: id,
                    pid: doc.pid,
                    questionNumber: doc.questionNumber,
                    subKey: doc.subKey,
                    assignedPids: res.pids,
                }, this.ctx);
            }
            const okKey = mode === 'custom'
                ? 'consolidation_updated'
                : res.exhausted
                    ? 'consolidation_pool_exhausted'
                    : 'consolidation_refreshed';
            this.response.redirect = withQueryParams(detailUrl, {
                uid: uidParam,
                ok: okKey,
            });
        } catch (err) {
            const errKey = err instanceof ValidationError ? 'invalid_pids' : 'action_failed';
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, err: errKey });
        }
    }
}

/** 9. 教师验收确认掌握 / 打回重练（含无师独立学生自评确认兜底） `/study/mistakes/:id/verify` */
class DtojStudyMistakeVerifyHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getMistakeDoc(domainId, id);
        if (!doc) throw new NotFoundError('Mistake');

        const body = (this.request.body || {}) as Record<string, unknown>;
        const decision = body.decision === 'reject' ? 'reject' : 'confirm';
        const isTeacher = await canActAsTeacherFor(domainId, this.user, doc.uid);
        const isSelfFallback = !isTeacher
            && decision === 'confirm'
            && doc.uid === this.user._id
            && doc.status === 'pending_review'
            && !(await userInAnyGroup(domainId, doc.uid));

        if (!isTeacher && !isSelfFallback) {
            throw new ForbiddenError();
        }

        const fromTeacherQueue = clip(body.from, 20) === 'teacher';
        const uidParam = doc.uid === this.user._id ? undefined : doc.uid;
        const defaultRedirect = fromTeacherQueue
            ? this.url('dtoj_study_teacher')
            : this.url('dtoj_study_mistake_detail', { id: id.toHexString() });
        const redirectTarget = clip(body.redirect, 400) || defaultRedirect;
        if (decision === 'confirm' && doc.status === 'consolidating' && doc.consolidation?.passedAt) {
            this.response.redirect = withQueryParams(redirectTarget, { uid: uidParam, err: 'classification_required' });
            return;
        }

        try {
            const noteText = String(body.note ?? '');
            await verifyMistakeMastery(domainId, id, this.user._id, decision, {
                note: noteText,
                customPids: String(body.pids ?? body.customPids ?? ''),
            });
            if (isTeacher && doc.uid !== this.user._id) {
                scheduleNotifyStudentVerifyResult({
                    domainId,
                    teacherUid: this.user._id,
                    studentUid: doc.uid,
                    mistakeId: id,
                    pid: doc.pid,
                    questionNumber: doc.questionNumber,
                    subKey: doc.subKey,
                    decision,
                    note: noteText,
                }, this.ctx);
            }
            this.response.redirect = withQueryParams(redirectTarget, {
                ...(fromTeacherQueue ? {} : { uid: uidParam }),
                ok: decision === 'confirm' ? 'verified_confirm' : 'verified_reject',
            });
        } catch (err) {
            const errKey = err instanceof ValidationError ? 'invalid_pids' : 'action_failed';
            this.response.redirect = withQueryParams(redirectTarget, {
                ...(fromTeacherQueue ? {} : { uid: uidParam }),
                err: errKey,
            });
        }
    }
}

/** 9a. 教师按理论试卷批量验收 `/study/mistakes/verify-batch` */
class DtojStudyMistakeVerifyBatchHandler extends DtojPageHandler {
    async post({ domainId }: { domainId: string }) {
        const body = (this.request.body || {}) as Record<string, unknown>;
        const rawIds = Array.isArray(body.ids)
            ? body.ids.map((x) => String(x || ''))
            : String(body.ids ?? '').split(/[,，\s]+/);
        const seen = new Set<string>();
        const objectIds: ObjectId[] = [];
        for (const raw of rawIds) {
            const hex = raw.trim();
            if (!hex || seen.has(hex) || !ObjectId.isValid(hex)) continue;
            seen.add(hex);
            objectIds.push(new ObjectId(hex));
            if (objectIds.length >= 100) break;
        }

        const defaultRedirect = this.url('dtoj_study_teacher');
        const redirectTarget = clip(body.redirect, 400) || defaultRedirect;
        if (!objectIds.length) {
            this.response.redirect = withQueryParams(redirectTarget, { err: 'invalid_params' });
            return;
        }

        const docs = await getMistakeDocsByIds(domainId, objectIds);
        if (!docs.length) {
            this.response.redirect = withQueryParams(redirectTarget, { err: 'not_found' });
            return;
        }

        const distinctUids = [...new Set(docs.map((d) => d.uid))];
        for (const uid of distinctUids) {
            const allowed = await canActAsTeacherFor(domainId, this.user, uid);
            if (!allowed) throw new ForbiddenError();
        }

        const decision = body.decision === 'reject' ? 'reject' : 'confirm';
        if (decision === 'confirm' && docs.some((doc) => doc.status === 'consolidating' && doc.consolidation?.passedAt)) {
            this.response.redirect = withQueryParams(redirectTarget, { err: 'classification_required' });
            return;
        }
        const noteText = String(body.note ?? '');
        try {
            await verifyMistakeBatch(domainId, docs.map((d) => d._id), this.user._id, decision, {
                note: noteText,
            });
            scheduleNotifyStudentBatchVerifyResult({
                domainId,
                teacherUid: this.user._id,
                docs,
                decision,
                note: noteText,
            }, this.ctx);
            this.response.redirect = withQueryParams(redirectTarget, {
                ok: decision === 'confirm' ? 'verified_batch_confirm' : 'verified_batch_reject',
            });
        } catch {
            this.response.redirect = withQueryParams(redirectTarget, { err: 'action_failed' });
        }
    }
}

/** 9b. 单题 AI 启发式错因诊断 `/study/mistakes/:id/ai-diagnose` */
class DtojStudyMistakeAiDiagnoseHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getMistakeDoc(domainId, id);
        if (!doc) throw new NotFoundError('Mistake');

        const isOwner = doc.uid === this.user._id;
        const isTeacherForStudent = await canActAsTeacherFor(domainId, this.user, doc.uid);
        if (!isOwner && !isTeacherForStudent) {
            throw new ForbiddenError();
        }

        const isTeacher = isTeacherForStudent || canManageGroups(this.user);
        const body = (this.request.body || {}) as Record<string, unknown>;
        // 仅教师允许强制刷新，学生同记录命中缓存时不重复消耗每日额度
        const forceRefresh = isTeacher && isTruthyFlag(body.force);

        const result = await generateMistakeAiDiagnosis(
            domainId,
            id,
            { uid: this.user._id, isTeacher },
            { forceRefresh },
        );

        if (wantsJsonResponse(this)) {
            this.response.type = 'application/json';
            this.response.body = result.ok
                ? {
                    ok: true,
                    diagnosis: result.diagnosis,
                    fromCache: result.fromCache,
                    quota: result.quota,
                }
                : {
                    ok: false,
                    error: result.error,
                    message: result.message,
                    quota: result.quota,
                };
            return;
        }

        const uidParam = isOwner ? undefined : doc.uid;
        const detailUrl = this.url('dtoj_study_mistake_detail', { id: id.toHexString() });
        if (result.ok) {
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, ok: 'ai_diagnosed' });
        } else {
            const errKey = result.error === 'quota_exceeded'
                ? 'ai_quota_exceeded'
                : result.error === 'not_found'
                    ? 'not_found'
                    : 'ai_unavailable';
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, err: errKey });
        }
    }
}

/** 10. 教师班级验收与学情工作台 `/study/teacher` */
class DtojStudyTeacherHandler extends DtojPageHandler {
    async get() {
        if (!canManageGroups(this.user)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawTab = clip(query.tab, 20);
        const activeTab: 'pending' | 'students' | 'templates' = rawTab === 'students'
            ? 'students'
            : rawTab === 'templates'
                ? 'templates'
                : 'pending';
        const selectedGroup = clip(query.group, 64);
        const searchQ = clip(query.q, 80);

        const [workspace, ownMeta, totalTeacherPending, templates, trainingOptions, roadmapCatalogByLang] = await Promise.all([
            listTeacherWorkspaceData(domainId, this.user, { group: selectedGroup, q: searchQ }, this),
            getUserMistakesAndMeta(domainId, this.user._id, this, ''),
            countTeacherPending(domainId, this.user),
            listPlanTemplates(domainId, this.user),
            listDomainTrainingsForPlan(domainId),
            buildRoadmapCatalogByLanguage(domainId),
        ]);
        const gespRoadmapByLevel = roadmapCatalogByLang.cpp;

        const rowUids = workspace.studentRows.map((r) => r.uid);
        const planMetrics = rowUids.length
            ? await getBatchStudentPlanMetrics(domainId, rowUids)
            : {};
        const studentRows = workspace.studentRows.map((row) => {
            const metric = planMetrics[row.uid];
            return metric ? { ...row, ...metric } : row;
        });

        const selfTarget: ResolvedTarget = {
            domainId,
            targetUid: this.user._id,
            targetName: this.user.displayName || this.user.uname || `#${this.user._id}`,
            targetUname: this.user.uname || '',
            isSelf: true,
            isTeacherViewer: true,
            canManageAnyStudent: true,
            uidQuery: '',
        };
        const shell = buildShell('teacher', selfTarget, ownMeta.counts, ownMeta.backfillInfo, totalTeacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        const pendingEntries = collapseTeacherPendingByPaper(workspace.pendingItems);
        const managedUids = studentRows.map((s: any) => Number(s.uid)).filter((u: number) => Number.isInteger(u) && u > 1);
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const [rawVerifyAlerts, codeVerifyConfigDoc] = await Promise.all([
            managedUids.length
                ? db.collection('dtoj_code_verify_challenge' as any)
                    .find({ domainId, uid: { $in: managedUids }, status: 'failed', createdAt: { $gte: sevenDaysAgo } })
                    .sort({ createdAt: -1 })
                    .limit(20)
                    .toArray()
                : Promise.resolve([]),
            db.collection('dtoj_code_verify_config' as any).findOne(
                { _id: domainId },
                { projection: { enabled: 1 } },
            ),
        ]);
        const codeVerifyEnabled = codeVerifyConfigDoc ? codeVerifyConfigDoc.enabled !== false : true;
        const studentNameByUid = new Map<number, string>(studentRows.map((s: any) => [Number(s.uid), String(s.displayName || s.uname || `#${s.uid}`)]));
        const codeVerifyAlerts = rawVerifyAlerts.map((doc: any) => ({
            id: doc._id.toHexString(),
            uid: doc.uid,
            studentName: studentNameByUid.get(doc.uid) || `#${doc.uid}`,
            pid: doc.pid,
            problemTitle: doc.problemTitle || `P${doc.pid}`,
            riskScore: doc.riskScore || 0,
            riskReasons: Array.isArray(doc.riskReasons) ? doc.riskReasons : [],
            failReason: doc.failReason || 'wrong_answer',
            question: doc.question?.question || '',
            teacherReviewed: doc.teacherReviewed || '',
            createdAt: doc.createdAt,
            overrideUrl: this.url('dtoj_code_verify_override', { cid: doc._id }),
        }));

        this.view('dtoj_study_teacher', {
            pageName: 'dtoj_study_teacher',
            shell,
            activeTab,
            selectedGroup: workspace.selectedGroup,
            searchQ,
            groupOptions: workspace.groupOptions,
            ownedGroupOptions: workspace.ownedGroupOptions,
            otherGroupOptions: workspace.otherGroupOptions,
            isAdmin: workspace.isAdmin,
            effectiveGroupScope: workspace.effectiveGroupScope,
            effectiveGroupCount: workspace.effectiveGroupCount,
            pendingItems: workspace.pendingItems,
            pendingEntries,
            studentRows,
            codeVerifyAlerts,
            codeVerifyEnabled,
            codeVerifyConfigUrl: this.url('dtoj_code_verify_config'),
            summary: workspace.summary,
            templates,
            trainingOptions,
            gespRoadmapByLevel,
            gespRoadmapJson: safeJsonForScript(gespRoadmapByLevel),
            roadmapCatalogByLang,
            roadmapCatalogByLangJson: safeJsonForScript(roadmapCatalogByLang),
            ...buildPlanFormOptions(),
            flashOk,
            flashErr,
        });
    }
}

/** 10b. 保存班级规划模板 `/study/teacher/templates/save` */
class DtojStudyTemplateSaveHandler extends DtojPageHandler {
    async post() {
        if (!canManageGroups(this.user)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const teacherUrl = this.url('dtoj_study_teacher');

        if (!clip(body.name, 60)) {
            this.response.redirect = withQueryParams(teacherUrl, { tab: 'templates', err: 'empty_name' });
            return;
        }

        try {
            const allowedGroupNames = managesAllGroups(this.user)
                ? null
                : new Set((await manageableGroups(domainId, this.user)).map((g) => g.name));
            await savePlanTemplate(domainId, this.user._id, body, allowedGroupNames);
            this.response.redirect = withQueryParams(teacherUrl, { tab: 'templates', ok: 'template_saved' });
        } catch (err) {
            logger.warn('savePlanTemplate failed: %o', err);
            const errKey = err instanceof ValidationError
                ? (err.params?.[0] === 'name' ? 'empty_name' : 'invalid_params')
                : err instanceof NotFoundError
                    ? 'not_found'
                    : err instanceof ForbiddenError
                        ? 'forbidden'
                        : 'action_failed';
            this.response.redirect = withQueryParams(teacherUrl, { tab: 'templates', err: errKey });
        }
    }
}

/** 10c. 批量下发班级规划模板到小组 `/study/teacher/templates/:id/apply` */
class DtojStudyTemplateApplyHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        if (!canManageGroups(this.user)) throw new ForbiddenError();
        const body = (this.request.body || {}) as Record<string, unknown>;
        const teacherUrl = this.url('dtoj_study_teacher');
        const groupNames = parseGroupNamesInput(body.groupNames ?? body.groups);

        if (!groupNames.length) {
            this.response.redirect = withQueryParams(teacherUrl, { tab: 'templates', err: 'no_groups' });
            return;
        }

        try {
            const res = await applyTemplateToGroups(domainId, id, this.user, {
                groupNames,
                overwriteStudentPlan: isTruthyFlag(body.overwriteStudentPlan),
            });
            this.response.redirect = withQueryParams(teacherUrl, {
                tab: 'templates',
                ok: 'template_applied',
                n: res.appliedCount,
                skip: res.skippedCount > 0 ? res.skippedCount : undefined,
            });
        } catch (err) {
            logger.warn('applyTemplateToGroups failed: %o', err);
            const errKey = err instanceof ValidationError
                ? 'no_groups'
                : err instanceof NotFoundError
                    ? 'not_found'
                    : err instanceof ForbiddenError
                        ? 'forbidden'
                        : 'action_failed';
            this.response.redirect = withQueryParams(teacherUrl, { tab: 'templates', err: errKey });
        }
    }
}

/** 10d. 删除班级规划模板 `/study/teacher/templates/:id/delete` */
class DtojStudyTemplateDeleteHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        if (!canManageGroups(this.user)) throw new ForbiddenError();
        const teacherUrl = this.url('dtoj_study_teacher');
        try {
            const deleted = await deletePlanTemplate(domainId, id, this.user);
            this.response.redirect = withQueryParams(teacherUrl, {
                tab: 'templates',
                ...(deleted ? { ok: 'template_deleted' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('deletePlanTemplate failed: %o', err);
            const errKey = err instanceof ForbiddenError ? 'forbidden' : 'action_failed';
            this.response.redirect = withQueryParams(teacherUrl, { tab: 'templates', err: errKey });
        }
    }
}

/** 11. 学情与考纲进度 `/study/analytics` */
class DtojStudyAnalyticsHandler extends DtojPageHandler {
    async get() {
        const target = await resolveStudentTarget(this);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawFilter = clip(query.filter, 20);
        const normalizedFilter = rawFilter === 'focus' ? 'focused' : rawFilter;
        const chapterFilter: 'all' | 'gap' | 'hotspot' | 'focused' | 'weak' | 'solid' = (
            normalizedFilter === 'gap'
            || normalizedFilter === 'hotspot'
            || normalizedFilter === 'focused'
            || normalizedFilter === 'weak'
            || normalizedFilter === 'solid'
        ) ? normalizedFilter : 'all';

        const selectedPlanId = clip(query.planId, 32);

        const claimedSyllabusKeys = await getClaimedSyllabusRewardKeys(target.domainId, target.targetUid);
        const [metaData, plans, analytics, teacherPending, analyticsMission] = await Promise.all([
            getUserMistakesAndMeta(target.domainId, target.targetUid, this, target.uidQuery),
            getUserPlans(target.domainId, target.targetUid, selectedPlanId),
            buildStudyAnalyticsView(target.domainId, target.targetUid, this, target.uidQuery, selectedPlanId, claimedSyllabusKeys),
            target.canManageAnyStudent ? countTeacherPending(target.domainId, this.user) : Promise.resolve(0),
            getUserAnalyticsMissionSummary(target.domainId, target.targetUid, {
                claimUrl: this.url('dtoj_study_analytics_mission_claim'),
            }),
        ]);

        const syllabusRewards = evaluateSyllabusRewards({
            plan: analytics.plan,
            chapters: analytics.chapters,
            claimedKeys: claimedSyllabusKeys,
            claimUrl: this.url('dtoj_study_analytics_syllabus_claim'),
        });

        const shell = buildShell('analytics', target, metaData.counts, metaData.backfillInfo, teacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        this.view('dtoj_study_analytics', {
            pageName: 'dtoj_study_analytics',
            shell,
            analytics,
            analyticsMission,
            syllabusRewards,
            activePlans: plans.activePlans,
            selectedPlanId: analytics.plan?.id || plans.activePlan?.id || '',
            chapterFilter,
            flashOk,
            flashErr,
        });
    }
}

/** 11b. 领取 `/study/analytics` 作业与错题 4 步闯关紫钻（每步独立可领，单周最高 160 紫钻） */
class DtojStudyAnalyticsMissionClaimHandler extends DtojPageHandler {
    async post() {
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawUid = body.uid !== undefined && body.uid !== '' ? body.uid : query.uid;
        const requestedUid = rawUid !== undefined && rawUid !== '' ? Number(rawUid) : this.user._id;
        const stepId = String(body.stepId ?? query.stepId ?? '').trim();

        this.response.type = 'application/json';
        if (!Number.isInteger(this.user?._id) || this.user._id <= 1 || requestedUid !== this.user._id) {
            this.response.status = 403;
            this.response.body = {
                ok: false,
                error: 'only_self_can_claim',
                message: '仅学生本人可以领取闯关紫钻奖励',
            };
            return;
        }
        if (!isAnalyticsMissionStepId(stepId)) {
            this.response.status = 400;
            this.response.body = {
                ok: false,
                error: 'invalid_step',
                message: '未知的闯关奖励步骤',
            };
            return;
        }

        try {
            const mission = await getUserAnalyticsMissionSummary(domainId, this.user._id, {
                claimUrl: this.url('dtoj_study_analytics_mission_claim'),
            });

            let done = false;
            let amount = 0;
            let title = '';
            let detail = '';

            if (stepId === 'grand_all') {
                done = mission.grandReward.done;
                amount = mission.grandReward.reward;
                title = '作业与错题闯关 · 4 步全清终极大宝箱';
                detail = `第 ${mission.weekKey} 周完成全部 4 步作业与错题订正闯关，额外获得 +${amount} 紫钻`;
            } else {
                const step = mission.steps.find((s) => s.id === stepId);
                if (!step) {
                    this.response.status = 400;
                    this.response.body = { ok: false, error: 'invalid_step', message: '未知的闯关步骤' };
                    return;
                }
                done = step.done;
                amount = step.reward;
                title = `作业与错题闯关 · 第 ${step.index} 步「${step.title}」`;
                detail = `第 ${mission.weekKey} 周达成「${step.title}」（${step.progressText}），领取 +${amount} 紫钻`;
            }

            if (!done) {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'step_not_completed',
                    message: '该步骤尚未达成，先去完成对应任务再来领钻吧',
                };
                return;
            }

            const result = await claimAnalyticsMissionReward({
                domainId,
                uid: this.user._id,
                weekKey: mission.weekKey,
                stepId,
                amount,
                title,
                detail,
            });

            this.response.body = {
                ok: true,
                claimed: result.claimed,
                alreadyClaimed: result.alreadyClaimed,
                weekKey: result.weekKey,
                stepId: result.stepId,
                amount: result.amount,
                balance: result.balanceAfter,
            };
        } catch (err) {
            logger.warn('DtojStudyAnalyticsMissionClaimHandler failed: %o', err);
            this.response.status = 500;
            this.response.body = {
                ok: false,
                error: 'claim_failed',
                message: '领取失败，请稍后重试',
            };
        }
    }
}

/** 11c. 领取 `/study/analytics` 考纲通关地图单章紫钻或全考纲 100% 通关大奖（紫钻 + 级别限定称号） */
class DtojStudyAnalyticsSyllabusClaimHandler extends DtojPageHandler {
    async post() {
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rawUid = body.uid !== undefined && body.uid !== '' ? body.uid : query.uid;
        const requestedUid = rawUid !== undefined && rawUid !== '' ? Number(rawUid) : this.user._id;
        const kind = String(body.kind ?? query.kind ?? '').trim();
        const chapterKey = String(body.chapterKey ?? query.chapterKey ?? '').trim();
        const milestoneId = String(body.milestoneId ?? query.milestoneId ?? (kind === 'full_clear' ? 'm3' : '')).trim();
        const planId = clip(body.planId ?? query.planId, 32);

        this.response.type = 'application/json';
        if (!Number.isInteger(this.user?._id) || this.user._id <= 1 || requestedUid !== this.user._id) {
            this.response.status = 403;
            this.response.body = {
                ok: false,
                error: 'only_self_can_claim',
                message: '仅学生本人可以领取考纲通关紫钻奖励',
            };
            return;
        }
        if (kind !== 'chapter' && kind !== 'milestone' && kind !== 'full_clear') {
            this.response.status = 400;
            this.response.body = {
                ok: false,
                error: 'invalid_kind',
                message: '未知的考纲奖励类型',
            };
            return;
        }

        try {
            const claimedKeys = await getClaimedSyllabusRewardKeys(domainId, this.user._id);
            const analytics = await buildStudyAnalyticsView(domainId, this.user._id, this, '', planId, claimedKeys);
            const rewards = evaluateSyllabusRewards({
                plan: analytics.plan,
                chapters: analytics.chapters,
                claimedKeys,
                claimUrl: this.url('dtoj_study_analytics_syllabus_claim'),
            });
            const planLabel = analytics.plan?.badgeText || '当前考纲';

            if (kind === 'chapter') {
                const chReward = rewards.byChapterKey[chapterKey];
                if (!chReward) {
                    this.response.status = 400;
                    this.response.body = {
                        ok: false,
                        error: 'invalid_chapter',
                        message: '未找到对应的考纲章节',
                    };
                    return;
                }
                const claimableStages = chReward.stages.filter((s) => s.claimable);
                if (!claimableStages.length) {
                    if (chReward.claimed) {
                        this.response.body = {
                            ok: true,
                            claimed: false,
                            alreadyClaimed: true,
                            kind,
                            chapterKey,
                            amount: 0,
                            claimedStageIds: [],
                            claimedStageCount: chReward.claimedStageCount,
                            totalStages: chReward.totalStages,
                            allStagesClaimed: true,
                            nextHint: '',
                            totalAmount: chReward.amount,
                        };
                        return;
                    }
                    this.response.status = 400;
                    this.response.body = {
                        ok: false,
                        error: 'chapter_stage_not_ready',
                        message: '当前章节尚未达到下一阶段领奖条件，继续刷题即可解锁',
                    };
                    return;
                }

                let totalClaimedAmount = 0;
                let finalBalance: number | undefined;
                const claimedStageIds: string[] = [];
                for (const st of claimableStages) {
                    const result = await claimSyllabusReward({
                        domainId,
                        uid: this.user._id,
                        claimKey: st.claimKey,
                        amount: st.amount,
                        title: `考纲章节${st.label} · ${chReward.chapterName}`,
                        detail: `${planLabel}「${chReward.chapterName}」（${chReward.tierLabel} · ${st.label}阶段）达标，领取 +${st.amount} 紫钻`,
                    });
                    finalBalance = result.balanceAfter;
                    if (result.claimed) {
                        totalClaimedAmount += result.amount;
                        claimedStageIds.push(st.stageId);
                    }
                }

                const newClaimedCount = Math.min(chReward.totalStages, chReward.claimedStageCount + claimedStageIds.length);
                const allStagesClaimed = newClaimedCount >= chReward.totalStages;
                const nextLocked = chReward.stages.find((s) => !s.claimed && !claimedStageIds.includes(s.stageId));
                let nextHint = '';
                if (nextLocked) {
                    nextHint = nextLocked.stageId === 's3'
                        ? `通关领 +${nextLocked.amount}`
                        : `再过 ${Math.max(1, nextLocked.remainingNeed)} ${chReward.unitLabel}领 +${nextLocked.amount}`;
                }

                this.response.body = {
                    ok: true,
                    claimed: totalClaimedAmount > 0,
                    alreadyClaimed: totalClaimedAmount === 0,
                    kind,
                    chapterKey,
                    amount: totalClaimedAmount,
                    balance: finalBalance,
                    claimedStageIds,
                    claimedStageCount: newClaimedCount,
                    totalStages: chReward.totalStages,
                    allStagesClaimed,
                    nextHint,
                    totalAmount: chReward.amount,
                };
                return;
            }

            const milestone = rewards.milestones.find((m) => m.id === milestoneId);
            if (!milestone) {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'invalid_milestone',
                    message: '未知的考纲里程碑档位',
                };
                return;
            }
            if (!milestone.eligible) {
                this.response.status = 400;
                this.response.body = {
                    ok: false,
                    error: 'milestone_not_reached',
                    message: `通关 ${milestone.targetChapters} 章（${milestone.pctLabel}）后即可领取该档里程碑奖励`,
                };
                return;
            }
            const result = await claimSyllabusReward({
                domainId,
                uid: this.user._id,
                claimKey: milestone.claimKey,
                amount: milestone.amount,
                title: `考纲${milestone.label}里程碑（${milestone.pctLabel}）· ${planLabel}`,
                detail: milestone.grantsTitle
                    ? `${planLabel} 已通关 ${rewards.solidCount}/${rewards.totalChapters} 章（达 ${milestone.pctLabel} 毕业线），领取 +${milestone.amount} 紫钻与限定称号「${rewards.fullClear.titleName}」`
                    : `${planLabel} 已通关 ${rewards.solidCount}/${rewards.totalChapters} 章（达 ${milestone.pctLabel} ${milestone.label}线），领取 +${milestone.amount} 紫钻`,
                grantTitleId: milestone.grantsTitle ? rewards.fullClear.titleId : undefined,
            });
            this.response.body = {
                ok: true,
                claimed: result.claimed,
                alreadyClaimed: result.alreadyClaimed,
                kind: 'milestone',
                milestoneId: milestone.id,
                claimKey: result.claimKey,
                amount: result.amount,
                balance: result.balanceAfter,
                grantedTitle: result.grantedTitle,
            };
        } catch (err) {
            logger.warn('DtojStudyAnalyticsSyllabusClaimHandler failed: %o', err);
            this.response.status = 500;
            this.response.body = {
                ok: false,
                error: 'claim_failed',
                message: '领取失败，请稍后重试',
            };
        }
    }
}

/** 12. 个性化学习规划配置页 `/study/plan` */
class DtojStudyPlanHandler extends DtojPageHandler {
    async get() {
        const target = await resolveStudentTarget(this);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const selectedPlanId = clip(query.planId, 32);
        const canEditPlan = target.isTeacherViewer;
        const isAddMode = canEditPlan && clip(query.mode, 16) === 'add';

        const [metaData, plans, allTrainings, roadmapCatalogByLang, teacherPending] = await Promise.all([
            getUserMistakesAndMeta(target.domainId, target.targetUid, this, target.uidQuery),
            getUserPlans(target.domainId, target.targetUid, selectedPlanId),
            listDomainTrainingsForPlan(target.domainId),
            buildRoadmapCatalogByLanguage(target.domainId),
            target.canManageAnyStudent ? countTeacherPending(target.domainId, this.user) : Promise.resolve(0),
        ]);
        const gespRoadmapByLevel = roadmapCatalogByLang.cpp;

        const canAddParallel = plans.activePlans.length < MAX_ACTIVE_PLANS;
        const effectiveAddMode = isAddMode && canAddParallel;
        const editingPlan = effectiveAddMode ? null : plans.activePlan;

        const selectedSet = new Set((editingPlan?.linkedTrainingIds || []).map((id) => id.toLowerCase()));
        const trainingOptions = allTrainings.map((item) => ({
            ...item,
            selected: selectedSet.has(item.id.toLowerCase()),
        }));
        const suggestedChapters = defaultFocusChapterSuggestions(
            editingPlan?.language || 'cpp',
            editingPlan?.examTrack || 'GESP',
            editingPlan?.examLevel || '1',
            editingPlan?.examScope || 'both',
        );

        const shell = buildShell('plan', target, metaData.counts, metaData.backfillInfo, teacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        this.view('dtoj_study_plan', {
            pageName: 'dtoj_study_plan',
            shell,
            activePlan: editingPlan,
            activePlans: plans.activePlans,
            archivedPlans: plans.archivedPlans,
            isAddMode: effectiveAddMode,
            canAddParallel,
            maxActivePlans: MAX_ACTIVE_PLANS,
            canEditPlan,
            ...buildPlanFormOptions(),
            trainingOptions,
            gespRoadmapByLevel,
            gespRoadmapJson: safeJsonForScript(gespRoadmapByLevel),
            roadmapCatalogByLang,
            roadmapCatalogByLangJson: safeJsonForScript(roadmapCatalogByLang),
            suggestedChapters,
            flashOk,
            flashErr,
        });
    }
}

/** 12b. 保存学生学习规划 `/study/plan/save` */
class DtojStudyPlanSaveHandler extends DtojPageHandler {
    async post() {
        const target = await resolveStudentTarget(this);
        if (!target.isTeacherViewer) throw new ForbiddenError();
        const body = (this.request.body || {}) as Record<string, unknown>;
        const planUrl = this.url('dtoj_study_plan');
        const uidParam = target.isSelf ? undefined : target.targetUid;

        const rawPlanId = clip(body.planId, 32);
        const planId = (rawPlanId && ObjectId.isValid(rawPlanId)) ? new ObjectId(rawPlanId) : undefined;
        const addParallel = isTruthyFlag(body.addParallel);

        try {
            const saved = await saveStudentPlan(target.domainId, target.targetUid, body, {
                uid: this.user._id,
                role: 'teacher',
                planId,
                addParallel,
                createNew: isTruthyFlag(body.createNew),
            });
            this.response.redirect = withQueryParams(planUrl, {
                uid: uidParam,
                planId: saved._id.toHexString(),
                ok: addParallel ? 'plan_added' : 'plan_saved',
            });
        } catch (err) {
            logger.warn('saveStudentPlan failed: %o', err);
            const errKey = err instanceof ValidationError
                ? (String((err as any).params?.[0] || '') === 'max_active_plans' ? 'max_active_plans' : 'invalid_params')
                : 'action_failed';
            this.response.redirect = withQueryParams(planUrl, { uid: uidParam, err: errKey });
        }
    }
}

/** 12c. 启用历史归档学习规划 `/study/plan/:id/activate` */
class DtojStudyPlanActivateHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(_domainId: string, id: ObjectId) {
        const target = await resolveStudentTarget(this);
        if (!target.isTeacherViewer) throw new ForbiddenError();
        const planUrl = this.url('dtoj_study_plan');
        const uidParam = target.isSelf ? undefined : target.targetUid;

        try {
            const ok = await activateArchivedPlan(target.domainId, target.targetUid, id);
            this.response.redirect = withQueryParams(planUrl, {
                uid: uidParam,
                ...(ok ? { ok: 'plan_activated' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('activateArchivedPlan failed: %o', err);
            const errKey = err instanceof ValidationError ? 'max_active_plans' : 'action_failed';
            this.response.redirect = withQueryParams(planUrl, { uid: uidParam, err: errKey });
        }
    }
}

/** 12c-2. 将生效目标设为主目标 `/study/plan/:id/primary` */
class DtojStudyPlanPrimaryHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(_domainId: string, id: ObjectId) {
        const target = await resolveStudentTarget(this);
        if (!target.isTeacherViewer) throw new ForbiddenError();
        const planUrl = this.url('dtoj_study_plan');
        const uidParam = target.isSelf ? undefined : target.targetUid;
        try {
            const ok = await setPrimaryPlan(target.domainId, target.targetUid, id);
            this.response.redirect = withQueryParams(planUrl, {
                uid: uidParam,
                ...(ok ? { planId: id.toHexString(), ok: 'plan_primary_set' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('setPrimaryPlan failed: %o', err);
            this.response.redirect = withQueryParams(planUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

/** 12c-3. 归档单条生效目标 `/study/plan/:id/archive` */
class DtojStudyPlanArchiveHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(_domainId: string, id: ObjectId) {
        const target = await resolveStudentTarget(this);
        if (!target.isTeacherViewer) throw new ForbiddenError();
        const planUrl = this.url('dtoj_study_plan');
        const uidParam = target.isSelf ? undefined : target.targetUid;
        try {
            const ok = await archiveActivePlan(target.domainId, target.targetUid, id);
            this.response.redirect = withQueryParams(planUrl, {
                uid: uidParam,
                ...(ok ? { ok: 'plan_archived' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('archiveActivePlan failed: %o', err);
            this.response.redirect = withQueryParams(planUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

/** 12d. 删除历史归档学习规划 `/study/plan/:id/delete` */
class DtojStudyPlanDeleteHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(_domainId: string, id: ObjectId) {
        const target = await resolveStudentTarget(this);
        if (!target.isTeacherViewer) throw new ForbiddenError();
        const planUrl = this.url('dtoj_study_plan');
        const uidParam = target.isSelf ? undefined : target.targetUid;

        try {
            const ok = await deleteArchivedPlan(target.domainId, target.targetUid, id);
            this.response.redirect = withQueryParams(planUrl, {
                uid: uidParam,
                ...(ok ? { ok: 'plan_deleted' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('deleteArchivedPlan failed: %o', err);
            this.response.redirect = withQueryParams(planUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

/** 13. 阶段学情报告存档列表与生成器 `/study/reports` */
class DtojStudyReportsHandler extends DtojPageHandler {
    async get() {
        const target = await resolveStudentTarget(this);
        const [metaData, reports, aiQuota, plans, teacherPending] = await Promise.all([
            getUserMistakesAndMeta(target.domainId, target.targetUid, this, target.uidQuery),
            listUserReports(target.domainId, target.targetUid, this, target.uidQuery),
            target.isTeacherViewer ? getAiQuotaStatus(target.domainId, this.user._id, target.canManageAnyStudent) : Promise.resolve(null),
            getUserPlans(target.domainId, target.targetUid),
            target.canManageAnyStudent ? countTeacherPending(target.domainId, this.user) : Promise.resolve(0),
        ]);

        const defaultPeriod = resolveReportPeriod('7d');
        const activePlanBadge = plans.activePlan?.badgeText || '';
        const shell = buildShell('reports', target, metaData.counts, metaData.backfillInfo, teacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        this.view('dtoj_study_reports', {
            pageName: 'dtoj_study_reports',
            shell,
            reports,
            aiQuota,
            activePlanBadge,
            defaultCustomStart: defaultPeriod.startInput,
            defaultCustomEnd: defaultPeriod.endInput,
            canGenerate: target.isTeacherViewer,
            flashOk,
            flashErr,
        });
    }
}

/** 13b. 生成并存档阶段学情报告 `/study/reports/generate` */
class DtojStudyReportGenerateHandler extends DtojPageHandler {
    async post() {
        const target = await resolveStudentTarget(this);
        if (!target.isTeacherViewer) {
            throw new ForbiddenError();
        }

        const body = (this.request.body || {}) as Record<string, unknown>;
        const preset = clip(body.preset, 20) || '7d';
        const startDate = clip(body.startDate, 20);
        const endDate = clip(body.endDate, 20);
        const withAi = parseWithAiOption(body);
        const uidParam = target.isSelf ? undefined : target.targetUid;
        const reportsUrl = this.url('dtoj_study_reports');

        try {
            const res = await generateStudyReport(
                target.domainId,
                target.targetUid,
                {
                    uid: this.user._id,
                    role: 'teacher',
                    isTeacher: target.canManageAnyStudent,
                },
                { preset, startDate, endDate, withAi },
                this,
                target.uidQuery,
            );
            const detailUrl = this.url('dtoj_study_report_detail', { id: res.report._id.toHexString() });
            const okKey = res.report.aiStatus === 'generating'
                ? 'report_generated_async'
                : res.report.aiStatus === 'fallback'
                    ? 'report_generated_fallback'
                    : 'report_generated';
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, ok: okKey });
        } catch (err) {
            logger.warn('generateStudyReport failed: %o', err);
            this.response.redirect = withQueryParams(reportsUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

/** 13c. 阶段学情报告详情页 `/study/reports/:id` */
class DtojStudyReportDetailHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async get(domainId: string, id: ObjectId) {
        const doc = await getStudyReportDoc(domainId, id);
        if (!doc) throw new NotFoundError('StudyReport');

        const target = await resolveStudentTarget(this, doc.uid);
        const [report, metaData, teacherPending, canTeacherAct] = await Promise.all([
            getStudyReportDetail(domainId, id, this, target.uidQuery),
            getUserMistakesAndMeta(domainId, doc.uid, this, target.uidQuery),
            target.canManageAnyStudent ? countTeacherPending(domainId, this.user) : Promise.resolve(0),
            canActAsTeacherFor(domainId, this.user, doc.uid),
        ]);
        if (!report) throw new NotFoundError('StudyReport');

        const shell = buildShell('reports', target, metaData.counts, metaData.backfillInfo, teacherPending);
        const { flashOk, flashErr } = readFlashMessages(this);

        this.view('dtoj_study_report_detail', {
            pageName: 'dtoj_study_report_detail',
            shell,
            report,
            canEditRemark: canTeacherAct,
            canRetryAi: canTeacherAct,
            canDelete: canTeacherAct,
            flashOk,
            flashErr,
        });
    }
}

/** 13d. 阶段学情报告打印/导出页 `/study/reports/:id/print` */
class DtojStudyReportPrintHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async get(domainId: string, id: ObjectId) {
        const doc = await getStudyReportDoc(domainId, id);
        if (!doc) throw new NotFoundError('StudyReport');

        const target = await resolveStudentTarget(this, doc.uid);
        const report = await getStudyReportDetail(domainId, id, this, target.uidQuery);
        if (!report) throw new NotFoundError('StudyReport');

        this.view('dtoj_study_report_print', {
            pageName: 'dtoj_study_report_print',
            report,
            domainName: this.domain?.name || '青石练习场',
        });
    }
}

/** 13e. 保存学情报告教师寄语 `/study/reports/:id/remark` */
class DtojStudyReportRemarkHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getStudyReportDoc(domainId, id);
        if (!doc) throw new NotFoundError('StudyReport');
        if (!(await canActAsTeacherFor(domainId, this.user, doc.uid))) {
            throw new ForbiddenError();
        }

        const body = (this.request.body || {}) as Record<string, unknown>;
        const remark = String(body.teacherRemark ?? body.remark ?? '').trim();
        const uidParam = doc.uid === this.user._id ? undefined : doc.uid;
        const detailUrl = this.url('dtoj_study_report_detail', { id: id.toHexString() });

        try {
            const saved = await saveReportTeacherRemark(domainId, id, this.user._id, remark);
            this.response.redirect = withQueryParams(detailUrl, {
                uid: uidParam,
                ...(saved ? { ok: 'report_remark_saved' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('saveReportTeacherRemark failed: %o', err);
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

/** 13g. 查询学情报告 AI 润色状态（JSON 轮询） `/study/reports/:id/status` */
class DtojStudyReportStatusHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async get(domainId: string, id: ObjectId) {
        const doc = await getStudyReportDoc(domainId, id);
        if (!doc) throw new NotFoundError('StudyReport');
        await resolveStudentTarget(this, doc.uid);
        const status = await getStudyReportAiStatus(domainId, id);
        if (!status) throw new NotFoundError('StudyReport');
        this.response.body = status;
    }
}

/** 13h. 重新触发报告 AI 评述润色 `/study/reports/:id/retry-ai` */
class DtojStudyReportRetryAiHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getStudyReportDoc(domainId, id);
        if (!doc) throw new NotFoundError('StudyReport');
        const isOwner = doc.uid === this.user._id;
        const isTeacher = await canActAsTeacherFor(domainId, this.user, doc.uid);
        if (!isTeacher) throw new ForbiddenError();

        const uidParam = isOwner ? undefined : doc.uid;
        const detailUrl = this.url('dtoj_study_report_detail', { id: id.toHexString() });
        const res = await retryStudyReportAi(domainId, id, {
            uid: this.user._id,
            isTeacher: canManageGroups(this.user),
        });
        if (!res.started && res.reason === 'quota_exceeded') {
            this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, err: 'ai_quota_exceeded' });
            return;
        }
        this.response.redirect = withQueryParams(detailUrl, { uid: uidParam, ok: 'report_ai_retrying' });
    }
}

/** 13f. 删除阶段学情报告 `/study/reports/:id/delete` */
class DtojStudyReportDeleteHandler extends DtojPageHandler {
    @param('id', Types.ObjectId)
    async post(domainId: string, id: ObjectId) {
        const doc = await getStudyReportDoc(domainId, id);
        if (!doc) throw new NotFoundError('StudyReport');

        const isOwner = doc.uid === this.user._id;
        const isTeacher = await canActAsTeacherFor(domainId, this.user, doc.uid);
        if (!isTeacher) {
            throw new ForbiddenError();
        }

        const uidParam = isOwner ? undefined : doc.uid;
        const reportsUrl = this.url('dtoj_study_reports');

        try {
            const deleted = await deleteStudyReport(domainId, id);
            this.response.redirect = withQueryParams(reportsUrl, {
                uid: uidParam,
                ...(deleted ? { ok: 'report_deleted' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.warn('deleteStudyReport failed: %o', err);
            this.response.redirect = withQueryParams(reportsUrl, { uid: uidParam, err: 'action_failed' });
        }
    }
}

function buildLearningUrls(
    handler: Handler,
    language: SubjectTrack,
): NonNullable<StudyShellContext['learningUrls']> {
    const route = language === 'python'
        ? 'dtoj_training_python'
        : (language === 'scratch' ? 'dtoj_scratch_training' : 'training_main');
    const base = handler.url(route);
    const sep = base.includes('?') ? '&' : '?';
    return {
        roadmap: `${base}${sep}view=roadmap`,
        courses: `${base}${sep}view=courses`,
        classroom: `${base}${sep}view=classroom`,
        homework: `${base}${sep}view=homework`,
    };
}

async function loadShellProfile(domainId: string, uid: number) {
    const [udoc, diamondSummary, badgeMap, rankHonor] = await Promise.all([
        UserModel.getById(domainId, uid).catch(() => null),
        getUserDiamondSummary(domainId, uid).catch(() => null),
        getUserDiamondBadgesBatch(domainId, [uid]).catch(() => ({} as Record<number, any>)),
        getUserRankHonor(domainId, uid).catch(() => null),
    ]);
    if (!udoc) return null;
    const rpInfo = (udoc.rpInfo || {}) as Record<string, unknown>;
    return {
        uid: udoc._id,
        uname: udoc.uname || '',
        displayName: udoc.displayName || udoc.uname || `#${uid}`,
        avatar: udoc.avatar || '',
        nAccept: Number(udoc.nAccept) || 0,
        nSubmit: Number(udoc.nSubmit) || 0,
        rp: Number(udoc.rp) || 0,
        rank: typeof udoc.rank === 'number' ? udoc.rank : null,
        rpInfo: {
            problem: Number(rpInfo.problem) || 0,
            joycode: Number(rpInfo.joycode) || 0,
            contest: Number(rpInfo.contest) || 0,
        },
        diamondBadge: (badgeMap && typeof (badgeMap as any).get === 'function' ? (badgeMap as any).get(uid) : (badgeMap as any)?.[uid]) || null,
        diamondSummary,
        rankHonor,
    };
}

async function enrichLearningWorkspaceShell(
    that: any,
    defaultSection?: StudyShellContext['activeSection'],
) {
    const body = that.response?.body as Record<string, any> | undefined;
    if (!body || !that.user?.hasPriv(PRIV.PRIV_USER_PROFILE)) return;
    const domainId = domainIdOf(that);

    let shell = body.shell as StudyShellContext | undefined;
    if (!shell) {
        const canManage = canManageGroups(that.user);
        const [counts, teacherPending] = await Promise.all([
            getUserMistakeNavCountsLite(domainId, that.user._id).catch(() => ({
                unmastered: 0,
                consolidating: 0,
                pendingReview: 0,
                mastered: 0,
                teacherPending: 0,
            })),
            canManage ? countTeacherPending(domainId, that.user).catch(() => 0) : Promise.resolve(0),
        ]);
        const rawView = String(body.trainingView || '').trim();
        const section: StudyShellContext['activeSection'] = (
            rawView === 'roadmap' || rawView === 'courses' || rawView === 'classroom' || rawView === 'homework'
        )
            ? rawView
            : (defaultSection || 'courses');
        shell = {
            activeSection: section,
            targetUid: that.user._id,
            targetName: that.user.displayName || that.user.uname || `#${that.user._id}`,
            targetUname: that.user.uname || '',
            isSelf: true,
            isTeacherViewer: canManage,
            canManageAnyStudent: canManage,
            uidQuery: '',
            counts: {
                ...counts,
                teacherPending,
            },
            backfillInfo: {
                hasScannedAll: false,
                recent90Backfilled: true,
            },
        };
        body.shell = shell;
    }

    const [profile, pendingHw, allowedTracks] = await Promise.all([
        loadShellProfile(domainId, shell.targetUid),
        myPendingHomework(domainId, shell.targetUid).catch(() => []),
        Array.isArray(body.allowedTracks)
            ? Promise.resolve(body.allowedTracks as SubjectTrack[])
            : getAllowedSubjectTracks(domainId, that.user).catch(() => [] as SubjectTrack[]),
    ]);

    const visibleTracks: SubjectTrack[] = allowedTracks;
    const rawPreferred = String(
        body.language
        || body.selectedLang
        || body.primaryPlanLanguage
        || '',
    ).toLowerCase();
    const activeLanguage: SubjectTrack = (
        (rawPreferred === 'cpp' || rawPreferred === 'python' || rawPreferred === 'scratch')
        && visibleTracks.includes(rawPreferred)
    )
        ? rawPreferred
        : (visibleTracks[0] || 'cpp');

    shell.counts.pendingHomework = Array.isArray(pendingHw) ? pendingHw.length : 0;
    shell.canEditDomain = Boolean(that.user?.hasPerm?.(PERM.PERM_EDIT_DOMAIN));
    shell.profile = profile;
    shell.allowedTracks = visibleTracks;
    shell.activeLanguage = activeLanguage;
    shell.learningUrls = buildLearningUrls(that, activeLanguage);
    body.diamondDecorationCss = DIAMOND_DECORATION_CSS;
}

/** 14. 管理员题库体检与章节自动排序工作台 `/study/problem-audit` */
class DtojStudyProblemAuditHandler extends DtojPageHandler {
    async get() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(query.lang);
        const confidence = clip(query.confidence, 16);
        const issueType = clip(query.issueType, 40);

        const [dashboard, ownMeta, teacherPending] = await Promise.all([
            getProblemAuditDashboard({ domainId, language, confidence, issueType }),
            getUserMistakesAndMeta(domainId, this.user._id, this, ''),
            canManageGroups(this.user) ? countTeacherPending(domainId, this.user) : Promise.resolve(0),
        ]);

        const selfTarget: ResolvedTarget = {
            domainId,
            targetUid: this.user._id,
            targetName: this.user.displayName || this.user.uname || `#${this.user._id}`,
            targetUname: this.user.uname || '',
            isSelf: true,
            isTeacherViewer: true,
            canManageAnyStudent: canManageGroups(this.user),
            uidQuery: '',
        };
        const shell = buildShell('problem_audit', selfTarget, ownMeta.counts, ownMeta.backfillInfo, teacherPending);
        shell.canEditDomain = true;
        const { flashOk, flashErr } = readFlashMessages(this);
        const languageTabs = (['cpp', 'python', 'scratch'] as AuditLanguage[]).map((key) => ({
            key,
            label: AUDIT_LANGUAGE_LABELS[key],
            ruleVersion: AUDIT_RULE_VERSIONS[key],
        }));

        this.view('dtoj_study_problem_audit', {
            pageName: 'dtoj_study_problem_audit',
            shell,
            dashboard,
            languageTabs,
            flashOk,
            flashErr,
        });
    }
}

class DtojStudyProblemAuditScanHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const mode = clip(body.mode, 20) === 'full' ? 'full' : 'incremental';
        const includeLocked = isTruthyFlag(body.includeLocked);
        const includeObjective = isTruthyFlag(body.includeObjective);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            const { alreadyRunning } = await startProblemAuditJob({
                domainId,
                language,
                mode,
                includeLocked,
                includeObjective,
                triggeredBy: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ok: alreadyRunning ? 'audit_scan_running' : 'audit_scan_started',
            });
        } catch (err) {
            logger.error('startProblemAuditJob failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditStatusHandler extends DtojPageHandler {
    async get() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const jobId = clip(query.jobId, 40);
        const language = parseAuditLanguage(query.lang);
        const job = await getAuditJobStatus(domainId, jobId || undefined, language);
        this.response.type = 'application/json';
        this.response.body = { ok: true, job };
    }
}

class DtojStudyProblemAuditApplyHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const applyAllHighSafe = isTruthyFlag(body.applyAllHighSafe);
        const byPassRate = isTruthyFlag(body.byPassRate);
        const rawIds = Array.isArray(body.ids)
            ? body.ids.map((v) => String(v || '').trim())
            : (body.ids ? [String(body.ids).trim()] : []);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            const res = await applyAuditSuggestions({
                domainId,
                language,
                suggestionIds: rawIds,
                applyAllHighSafe,
                byPassRate,
                actorUid: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ok: res.appliedCount > 0 ? 'audit_applied' : 'audit_nothing_applied',
            });
        } catch (err) {
            logger.error('applyAuditSuggestions failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditRejectHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const manualLock = isTruthyFlag(body.manualLock);
        const rawIds = Array.isArray(body.ids)
            ? body.ids.map((v) => String(v || '').trim())
            : (body.ids ? [String(body.ids).trim()] : []);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            await rejectAuditSuggestions({
                domainId,
                language,
                suggestionIds: rawIds,
                manualLock,
                actorUid: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, { lang: language, ok: 'audit_rejected' });
        } catch (err) {
            logger.error('rejectAuditSuggestions failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditMigrateHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const migrateAllSuggested = isTruthyFlag(body.migrateAllSuggested);
        const byPassRate = isTruthyFlag(body.byPassRate);
        const rawIds = Array.isArray(body.ids)
            ? body.ids.map((v) => String(v || '').trim())
            : (body.ids ? [String(body.ids).trim()] : []);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            const res = await migrateAuditSuggestions({
                domainId,
                language,
                suggestionIds: rawIds,
                migrateAllSuggested,
                byPassRate,
                actorUid: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ok: res.migratedCount > 0 ? 'audit_migrated' : 'audit_nothing_migrated',
                n: res.migratedCount > 0 ? res.migratedCount : undefined,
            });
        } catch (err) {
            logger.error('migrateAuditSuggestions failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditClearHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            const res = await clearPendingAuditSuggestions({ domainId, language });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ok: 'audit_cleared',
                n: res.deletedCount,
            });
        } catch (err) {
            logger.error('clearPendingAuditSuggestions failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditSortHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const byPassRate = isTruthyFlag(body.byPassRate);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            const res = await sortAllChaptersForLanguage({
                domainId,
                language,
                byPassRate,
                actorUid: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ok: res.sortedChaptersCount > 0 ? 'audit_sorted' : 'audit_no_sort_needed',
            });
        } catch (err) {
            logger.error('sortAllChaptersForLanguage failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditRollbackHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const batchId = clip(body.batchId, 40);
        const auditUrl = this.url('dtoj_study_problem_audit');

        try {
            const res = await rollbackAuditBatch({
                domainId,
                batchId,
                actorUid: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ...(res.ok ? { ok: 'audit_rolled_back' } : { err: 'not_found' }),
            });
        } catch (err) {
            logger.error('rollbackAuditBatch failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

class DtojStudyProblemAuditAiReviewHandler extends DtojPageHandler {
    async post() {
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) throw new ForbiddenError();
        const domainId = domainIdOf(this);
        const body = (this.request.body || {}) as Record<string, unknown>;
        const language = parseAuditLanguage(body.lang);
        const rawScope = clip(body.scope, 24);
        const maxCount = Number(body.maxCount) || 20;
        const rawIds = Array.isArray(body.ids)
            ? body.ids.map((v) => String(v || '').trim()).filter(Boolean)
            : (body.ids ? [String(body.ids).trim()].filter(Boolean) : []);
        const rawChapterKeys = Array.isArray(body.chapterKeys)
            ? body.chapterKeys.map((v) => String(v || '').trim()).filter(Boolean)
            : (body.chapterKeys ? [String(body.chapterKeys).trim()].filter(Boolean) : []);
        const problemTokensRaw = body.problemTokens;
        const auditUrl = this.url('dtoj_study_problem_audit');

        const scope = rawIds.length > 0
            ? 'selected'
            : (rawScope === 'all_pending' || rawScope === 'chapters' || rawScope === 'problems' ? rawScope : 'auto_batch');

        if (scope === 'chapters' && rawChapterKeys.length === 0) {
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'invalid_params' });
            return;
        }
        if (scope === 'problems' && !String(problemTokensRaw ?? '').trim()) {
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'invalid_params' });
            return;
        }

        try {
            const { alreadyRunning } = await startProblemAiReviewJob({
                domainId,
                language,
                scope,
                suggestionIds: rawIds.length ? rawIds : undefined,
                chapterKeys: rawChapterKeys.length ? rawChapterKeys : undefined,
                problemTokensRaw,
                maxCount,
                triggeredBy: this.user._id,
            });
            this.response.redirect = withQueryParams(auditUrl, {
                lang: language,
                ok: alreadyRunning ? 'audit_ai_running' : 'audit_ai_started',
            });
        } catch (err) {
            logger.error('startProblemAiReviewJob failed: %o', err);
            this.response.redirect = withQueryParams(auditUrl, { lang: language, err: 'action_failed' });
        }
    }
}

const titles = {
    dtoj_study: '学习中心',
    dtoj_study_mistakes: '错题本',
    dtoj_study_mistake_detail: '错题详情',
    dtoj_study_teacher: '班级验收与学情',
    dtoj_study_analytics: '学情与考纲',
    dtoj_study_plan: '学习规划',
    dtoj_study_reports: '学情报告',
    dtoj_study_report_detail: '学情报告详情',
    dtoj_study_report_print: '打印学情报告',
    dtoj_study_problem_audit: '题库体检',
};

export async function apply(ctx: Context) {
    ensureStudyIndexes().catch((err) => {
        logger.error('ensureStudyIndexes on startup failed: %o', err);
    });
    ensurePlanIndexes().catch((err) => {
        logger.error('ensurePlanIndexes on startup failed: %o', err);
    });
    ensureReportIndexes().catch((err) => {
        logger.error('ensureReportIndexes on startup failed: %o', err);
    });
    ensureProblemAuditIndexes().catch((err) => {
        logger.error('ensureProblemAuditIndexes on startup failed: %o', err);
    });

    // 静态子路径务必先于 :id 参数路径注册，避免 /toggle、/backfill、/save、/generate 等被误匹配
    ctx.Route('dtoj_study', '/study', DtojStudyOverviewHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_weekly_streak_claim', '/study/weekly-streak/claim', DtojStudyWeeklyStreakClaimHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_weekly_quest_claim', '/study/weekly-quest/claim', DtojStudyWeeklyQuestClaimHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_daily_checkin', '/study/daily-checkin', DtojStudyDailyCheckinHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_daily_checkin_bonus', '/study/daily-checkin/fortune-bonus', DtojStudyDailyCheckinBonusHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistakes', '/study/mistakes', DtojStudyMistakesHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_toggle', '/study/mistakes/toggle', DtojStudyMistakeToggleHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_toggle_batch', '/study/mistakes/toggle-batch', DtojStudyMistakeToggleBatchHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_backfill', '/study/mistakes/backfill', DtojStudyBackfillHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_verify_batch', '/study/mistakes/verify-batch', DtojStudyMistakeVerifyBatchHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_annotate', '/study/mistakes/:id/annotate', DtojStudyMistakeAnnotateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_teacher_note', '/study/mistakes/:id/teacher-note', DtojStudyMistakeTeacherNoteHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_consolidation', '/study/mistakes/:id/consolidation', DtojStudyMistakeConsolidationHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_verify', '/study/mistakes/:id/verify', DtojStudyMistakeVerifyHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_ai_diagnose', '/study/mistakes/:id/ai-diagnose', DtojStudyMistakeAiDiagnoseHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_mistake_detail', '/study/mistakes/:id', DtojStudyMistakeDetailHandler, PRIV.PRIV_USER_PROFILE);

    ctx.Route('dtoj_study_teacher', '/study/teacher', DtojStudyTeacherHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_template_save', '/study/teacher/templates/save', DtojStudyTemplateSaveHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_template_apply', '/study/teacher/templates/:id/apply', DtojStudyTemplateApplyHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_template_delete', '/study/teacher/templates/:id/delete', DtojStudyTemplateDeleteHandler, PRIV.PRIV_USER_PROFILE);

    ctx.Route('dtoj_study_analytics', '/study/analytics', DtojStudyAnalyticsHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_analytics_mission_claim', '/study/analytics/mission/claim', DtojStudyAnalyticsMissionClaimHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_analytics_syllabus_claim', '/study/analytics/syllabus/claim', DtojStudyAnalyticsSyllabusClaimHandler, PRIV.PRIV_USER_PROFILE);

    ctx.Route('dtoj_study_plan', '/study/plan', DtojStudyPlanHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_plan_save', '/study/plan/save', DtojStudyPlanSaveHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_plan_primary', '/study/plan/:id/primary', DtojStudyPlanPrimaryHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_plan_archive', '/study/plan/:id/archive', DtojStudyPlanArchiveHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_plan_activate', '/study/plan/:id/activate', DtojStudyPlanActivateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_plan_delete', '/study/plan/:id/delete', DtojStudyPlanDeleteHandler, PRIV.PRIV_USER_PROFILE);

    ctx.Route('dtoj_study_reports', '/study/reports', DtojStudyReportsHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_generate', '/study/reports/generate', DtojStudyReportGenerateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_print', '/study/reports/:id/print', DtojStudyReportPrintHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_status', '/study/reports/:id/status', DtojStudyReportStatusHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_retry_ai', '/study/reports/:id/retry-ai', DtojStudyReportRetryAiHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_remark', '/study/reports/:id/remark', DtojStudyReportRemarkHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_delete', '/study/reports/:id/delete', DtojStudyReportDeleteHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_study_report_detail', '/study/reports/:id', DtojStudyReportDetailHandler, PRIV.PRIV_USER_PROFILE);

    ctx.Route('dtoj_study_problem_audit', '/study/problem-audit', DtojStudyProblemAuditHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_scan', '/study/problem-audit/scan', DtojStudyProblemAuditScanHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_status', '/study/problem-audit/status', DtojStudyProblemAuditStatusHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_apply', '/study/problem-audit/apply', DtojStudyProblemAuditApplyHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_migrate', '/study/problem-audit/migrate', DtojStudyProblemAuditMigrateHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_reject', '/study/problem-audit/reject', DtojStudyProblemAuditRejectHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_clear', '/study/problem-audit/clear', DtojStudyProblemAuditClearHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_sort', '/study/problem-audit/sort-chapters', DtojStudyProblemAuditSortHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_rollback', '/study/problem-audit/rollback', DtojStudyProblemAuditRollbackHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_study_problem_audit_ai_review', '/study/problem-audit/ai-review', DtojStudyProblemAuditAiReviewHandler, PERM.PERM_EDIT_DOMAIN);

    setStudyNotifyContext(ctx);
    ctx.on('dispose', () => setStudyNotifyContext(null));

    // 评测完成自动采集错题并推进迁移巩固状态
    ctx.on('record/judge', async (rdoc, _updated, pdoc) => {
        try {
            await handleRecordJudged(rdoc, pdoc);
        } catch (err) {
            logger.error('handleRecordJudged failed: %o', err);
        }
    });

    // 作业批改退回/通过联动错题本
    ctx.on('dtoj/homework-review' as any, async (payload: any) => {
        try {
            await handleHomeworkReviewed(payload);
        } catch (err) {
            logger.error('handleHomeworkReviewed failed: %o', err);
        }
    });

    // 题目详情页侧栏错题状态卡片
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (body?.page_name !== 'problem_detail' || !body.pdoc) return;
        if (!that.user?.hasPriv(PRIV.PRIV_USER_PROFILE)) return;
        try {
            const domainId = domainIdOf(that);
            body.studyMistake = await getProblemWidgetData(domainId, that.user._id, body.pdoc.docId, that);
        } catch (err) {
            logger.error('ProblemDetail studyMistake hook failed: %o', err);
        }
    });

    // 评测记录详情页侧栏错题状态卡片（仅本人记录注入；同时兼容 DtojRecordDetail 与 RecordDetail 事件名）
    const attachRecordStudyWidget = async (that: any) => {
        const body = that.response?.body as Record<string, any> | undefined;
        if (!body?.rdoc || !body.pdoc || body.studyMistake) return;
        if (!that.user?.hasPriv(PRIV.PRIV_USER_PROFILE)) return;
        if (body.rdoc.uid !== that.user._id) return;
        try {
            const domainId = domainIdOf(that);
            body.studyMistake = await getProblemWidgetData(
                domainId,
                that.user._id,
                body.pdoc.docId,
                that,
                body.rdoc._id,
            );
        } catch (err) {
            logger.error('RecordDetail studyMistake hook failed: %o', err);
        }
    };
    ctx.on('handler/after/DtojRecordDetail#get' as any, attachRecordStudyWidget);
    ctx.on('handler/after/RecordDetail#get' as any, attachRecordStudyWidget);

    // 统一学习工作台可收缩左侧栏与个人装扮名片数据注入（按渲染模板匹配，覆盖学习中心、课程路线、课堂练习、课后作业）
    const WORKSPACE_TEMPLATES = new Set([
        'dtoj_study_overview.html',
        'dtoj_study_mistakes.html',
        'dtoj_study_mistake_detail.html',
        'dtoj_study_teacher.html',
        'dtoj_study_analytics.html',
        'dtoj_study_plan.html',
        'dtoj_study_reports.html',
        'dtoj_study_report_detail.html',
        'dtoj_study_problem_audit.html',
        'dtoj_training.html',
        'homework_main.html',
    ]);
    ctx.on('handler/after' as any, async (that: any) => {
        if (String(that.request?.method || '').toUpperCase() !== 'GET') return;
        const tpl = String(that.response?.template || '');
        if (!WORKSPACE_TEMPLATES.has(tpl)) return;
        const defaultSection: StudyShellContext['activeSection'] | undefined = tpl === 'homework_main.html'
            ? 'homework'
            : (tpl === 'dtoj_training.html' ? 'courses' : undefined);
        try {
            await enrichLearningWorkspaceShell(that, defaultSection);
        } catch (err) {
            logger.error(`enrichLearningWorkspaceShell failed on ${tpl}: %o`, err);
        }
    });

    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
