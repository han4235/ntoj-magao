/**
 * 学习中心「周节奏连胜 + 错题补签盾」纯函数计算模块
 *
 * 业务规则：
 * 1. 按 Asia/Shanghai (UTC+8) 自然周（周一 00:00 ~ 周日 23:59:59）统计；
 * 2. 每天有至少 1 次 AC 提交或 1 次错题本订正，计为当天的「活跃学习日」；
 * 3. 一周内累计 >= 3 个活跃日即算本周达标，周连胜 +1；
 * 4. 错题补签盾：若某周活跃日恰好为 2 天且该周累计完成 >= 2 道错题本订正，
 *    自动点亮补签盾为该周补齐第 3 天，保住周连胜不断（每周最多触发 1 次）；
 * 5. 周连胜紫钻阶梯奖励：
 *    - 连续 1 周：+6 紫钻
 *    - 连续 2~3 周：+10 紫钻
 *    - 连续 4~7 周：+15 紫钻
 *    - 连续 8 周及以上：+20 紫钻
 */

export const WEEKLY_STREAK_TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Shanghai (UTC+8)
export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

export const WEEKLY_TARGET_ACTIVE_DAYS = 3;
export const SHIELD_ELIGIBLE_ACTIVE_DAYS = 2;
export const SHIELD_REQUIRED_MISTAKE_FIXES = 2;
export const WEEKLY_QUEST_HOMEWORK_TARGET_PCT = 60;
export const WEEKLY_QUEST_SYLLABUS_GROWTH_TARGET_PCT = 6;

export const WEEKDAY_SHORT_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;
export const WEEKDAY_FULL_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

export interface MistakeFixEvent {
    timestamp: Date | number;
    /** 可选错题标识，用于同一周内对同一道错题的多次状态时间去重计数 */
    mistakeId?: string;
}

export interface WeeklyStreakRewardTiers {
    week1: number;
    week2to3: number;
    week4to7: number;
    week8Plus: number;
}

export const DEFAULT_WEEKLY_STREAK_REWARD_TIERS: WeeklyStreakRewardTiers = {
    week1: 6,
    week2to3: 10,
    week4to7: 15,
    week8Plus: 20,
};

export interface WeeklyStreakInput {
    acTimestamps: Array<Date | number>;
    mistakeFixEvents: MistakeFixEvent[];
    now?: Date | number;
    claimedWeekKeys?: Iterable<string>;
    rewardTiers?: Partial<WeeklyStreakRewardTiers>;
}

export type WeeklyDayStatus = 'active' | 'shield' | 'missed' | 'upcoming';

export interface WeeklyStreakDayView {
    dayKey: string;
    dayIndex: number; // 0 = 周一 .. 6 = 周日
    shortLabel: string;
    weekdayLabel: string;
    status: WeeklyDayStatus;
    isToday: boolean;
    acCount: number;
    mistakeFixCount: number;
}

export interface WeekEvaluation {
    weekKey: string; // 本周周一日期 YYYY-MM-DD (Asia/Shanghai)
    weekStartMs: number;
    activeDays: number;
    effectiveDays: number;
    mistakeFixCount: number;
    qualifiedNaturally: boolean;
    shieldTriggered: boolean;
    qualified: boolean;
    activeDayIndices: Set<number>;
}

export interface WeeklyStreakSummary {
    weekKey: string;
    todayKey: string;
    todayDayIndex: number;
    /** 当前连续达标周数（若本周未达标，保留截至上周的连胜周数） */
    currentStreak: number;
    /** 本周是否已达标（自然达标或补签盾生效） */
    currentWeekQualified: boolean;
    /** 本周是否通过自然 >= 3 活跃日达标 */
    currentWeekQualifiedNaturally: boolean;
    /** 本周是否触发了错题补签盾 */
    shieldTriggered: boolean;
    /** 本周实际活跃天数（0..7） */
    activeDays: number;
    /** 本周展示进度天数（补签盾触发时为 3，否则为 activeDays） */
    displayDays: number;
    /** 周达标目标天数（3） */
    targetDays: number;
    /** 距离自然达标还差几天（0..3） */
    daysRemaining: number;
    /** 本周已完成错题订正题数（按 mistakeId 去重） */
    weekMistakeFixCount: number;
    /** 若当前周活跃 2 天但错题订正不足 2 道，距离触发补签盾还差几道错题（否则为 0） */
    shieldNeededMistakes: number;
    /** 周一到周日 7 天打卡状态点 */
    days: WeeklyStreakDayView[];
    /** 本周达标后的实际奖励紫钻额（本周未达标时为 0） */
    rewardAmount: number;
    /** 本周若达标可获得的紫钻额（已达标时等于 rewardAmount；未达标时按 currentStreak + 1 计算） */
    potentialRewardAmount: number;
    /** 本周奖励是否已领取 */
    rewardClaimed: boolean;
    /** 本周是否可立即领取奖励 */
    canClaimReward: boolean;
    /** 当前生效的周连胜阶梯奖励配置 */
    rewardTiers: WeeklyStreakRewardTiers;
}

function toMs(value: Date | number | undefined): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return value;
    return NaN;
}

function pad2(n: number): string {
    return n < 10 ? `0${n}` : String(n);
}

/** 将时间戳转为 Asia/Shanghai 的 YYYY-MM-DD */
export function getShanghaiDayKey(ts: Date | number): string {
    const ms = toMs(ts);
    const shifted = new Date(ms + WEEKLY_STREAK_TZ_OFFSET_MS);
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** 返回 ts 所在 Asia/Shanghai 自然日 00:00:00 的 UTC 毫秒时间戳 */
export function startOfShanghaiDayMs(ts: Date | number): number {
    const ms = toMs(ts);
    const shifted = ms + WEEKLY_STREAK_TZ_OFFSET_MS;
    const dayStartShifted = Math.floor(shifted / DAY_MS) * DAY_MS;
    return dayStartShifted - WEEKLY_STREAK_TZ_OFFSET_MS;
}

/** 返回 ts 所在 Asia/Shanghai 自然周（周一 00:00:00）的 UTC 毫秒时间戳 */
export function startOfShanghaiWeekMs(ts: Date | number): number {
    const dayStartUtc = startOfShanghaiDayMs(ts);
    const shifted = new Date(dayStartUtc + WEEKLY_STREAK_TZ_OFFSET_MS);
    const utcDay = shifted.getUTCDay(); // 0=周日, 1=周一 .. 6=周六
    const offsetFromMonday = (utcDay + 6) % 7; // 0=周一 .. 6=周日
    return dayStartUtc - offsetFromMonday * DAY_MS;
}

/** 返回 ts 所在 Asia/Shanghai 自然周的 weekKey（该周周一 YYYY-MM-DD） */
export function getShanghaiWeekKey(ts: Date | number): string {
    return getShanghaiDayKey(startOfShanghaiWeekMs(ts));
}

/** 校验 weekKey 是否为合法 YYYY-MM-DD 格式 */
export function isValidWeekKey(weekKey: string): boolean {
    return /^\d{4}-\d{2}-\d{2}$/.test(weekKey);
}

/**
 * 周连胜紫钻阶梯奖励：
 * - 1 周: +6
 * - 2~3 周: +10
 * - 4~7 周: +15
 * - >= 8 周: +20
 */
export function resolveWeeklyStreakRewardTiers(
    rewardTiers?: Partial<WeeklyStreakRewardTiers>,
): WeeklyStreakRewardTiers {
    return {
        week1: rewardTiers?.week1 ?? DEFAULT_WEEKLY_STREAK_REWARD_TIERS.week1,
        week2to3: rewardTiers?.week2to3 ?? DEFAULT_WEEKLY_STREAK_REWARD_TIERS.week2to3,
        week4to7: rewardTiers?.week4to7 ?? DEFAULT_WEEKLY_STREAK_REWARD_TIERS.week4to7,
        week8Plus: rewardTiers?.week8Plus ?? DEFAULT_WEEKLY_STREAK_REWARD_TIERS.week8Plus,
    };
}

export function getWeeklyStreakRewardAmount(
    streakWeeks: number,
    rewardTiers?: Partial<WeeklyStreakRewardTiers>,
): number {
    const n = Math.floor(Number(streakWeeks) || 0);
    if (n <= 0) return 0;
    const tiers = resolveWeeklyStreakRewardTiers(rewardTiers);
    if (n === 1) return tiers.week1;
    if (n <= 3) return tiers.week2to3;
    if (n <= 7) return tiers.week4to7;
    return tiers.week8Plus;
}

interface WeekBucket {
    weekStartMs: number;
    weekKey: string;
    activeDayIndices: Set<number>;
    acCountByDay: number[];
    mistakeCountByDay: number[];
    mistakeIds: Set<string>;
    anonymousMistakeFixes: number;
}

function getOrCreateBucket(buckets: Map<number, WeekBucket>, weekStartMs: number): WeekBucket {
    let bucket = buckets.get(weekStartMs);
    if (!bucket) {
        bucket = {
            weekStartMs,
            weekKey: getShanghaiDayKey(weekStartMs),
            activeDayIndices: new Set<number>(),
            acCountByDay: [0, 0, 0, 0, 0, 0, 0],
            mistakeCountByDay: [0, 0, 0, 0, 0, 0, 0],
            mistakeIds: new Set<string>(),
            anonymousMistakeFixes: 0,
        };
        buckets.set(weekStartMs, bucket);
    }
    return bucket;
}

function evaluateWeekBucket(weekStartMs: number, bucket?: WeekBucket): WeekEvaluation {
    const weekKey = bucket ? bucket.weekKey : getShanghaiDayKey(weekStartMs);
    const activeDayIndices = bucket ? bucket.activeDayIndices : new Set<number>();
    const activeDays = activeDayIndices.size;
    const mistakeFixCount = bucket ? (bucket.mistakeIds.size + bucket.anonymousMistakeFixes) : 0;
    const qualifiedNaturally = activeDays >= WEEKLY_TARGET_ACTIVE_DAYS;
    const shieldTriggered = !qualifiedNaturally
        && activeDays === SHIELD_ELIGIBLE_ACTIVE_DAYS
        && mistakeFixCount >= SHIELD_REQUIRED_MISTAKE_FIXES;
    const qualified = qualifiedNaturally || shieldTriggered;
    const effectiveDays = shieldTriggered ? WEEKLY_TARGET_ACTIVE_DAYS : activeDays;

    return {
        weekKey,
        weekStartMs,
        activeDays,
        effectiveDays,
        mistakeFixCount,
        qualifiedNaturally,
        shieldTriggered,
        qualified,
        activeDayIndices,
    };
}

/** 选择补签盾在 7 天状态点中的展示位置 */
function pickShieldDayIndex(activeDayIndices: Set<number>, todayDayIndex: number): number {
    // 优先标在今天（若今天未活跃），否则标在最近一个过去的未活跃日，再否则标在第一个未来日
    if (!activeDayIndices.has(todayDayIndex)) {
        return todayDayIndex;
    }
    for (let i = todayDayIndex - 1; i >= 0; i -= 1) {
        if (!activeDayIndices.has(i)) return i;
    }
    for (let i = todayDayIndex + 1; i < 7; i += 1) {
        if (!activeDayIndices.has(i)) return i;
    }
    return -1;
}

/**
 * 计算用户的周学习节奏、错题补签盾与周连胜紫钻奖励状态
 */
export function computeWeeklyStreak(input: WeeklyStreakInput): WeeklyStreakSummary {
    const nowMs = toMs(input.now ?? Date.now());
    const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();

    const currentWeekStartMs = startOfShanghaiWeekMs(safeNowMs);
    const currentWeekKey = getShanghaiDayKey(currentWeekStartMs);
    const todayStartMs = startOfShanghaiDayMs(safeNowMs);
    const todayKey = getShanghaiDayKey(todayStartMs);
    const todayDayIndex = Math.max(0, Math.min(6, Math.round((todayStartMs - currentWeekStartMs) / DAY_MS)));

    const buckets = new Map<number, WeekBucket>();
    let earliestWeekStartMs = currentWeekStartMs;

    for (const rawTs of input.acTimestamps || []) {
        const ms = toMs(rawTs);
        if (!Number.isFinite(ms) || ms > currentWeekStartMs + WEEK_MS - 1) continue;
        const weekStartMs = startOfShanghaiWeekMs(ms);
        const dayStartMs = startOfShanghaiDayMs(ms);
        const dayIdx = Math.max(0, Math.min(6, Math.round((dayStartMs - weekStartMs) / DAY_MS)));
        const bucket = getOrCreateBucket(buckets, weekStartMs);
        bucket.activeDayIndices.add(dayIdx);
        bucket.acCountByDay[dayIdx] += 1;
        if (weekStartMs < earliestWeekStartMs) earliestWeekStartMs = weekStartMs;
    }

    for (const evt of input.mistakeFixEvents || []) {
        if (!evt) continue;
        const ms = toMs(evt.timestamp);
        if (!Number.isFinite(ms) || ms > currentWeekStartMs + WEEK_MS - 1) continue;
        const weekStartMs = startOfShanghaiWeekMs(ms);
        const dayStartMs = startOfShanghaiDayMs(ms);
        const dayIdx = Math.max(0, Math.min(6, Math.round((dayStartMs - weekStartMs) / DAY_MS)));
        const bucket = getOrCreateBucket(buckets, weekStartMs);
        bucket.activeDayIndices.add(dayIdx);
        bucket.mistakeCountByDay[dayIdx] += 1;
        const id = typeof evt.mistakeId === 'string' ? evt.mistakeId.trim() : '';
        if (id) bucket.mistakeIds.add(id);
        else bucket.anonymousMistakeFixes += 1;
        if (weekStartMs < earliestWeekStartMs) earliestWeekStartMs = weekStartMs;
    }

    const currentEval = evaluateWeekBucket(currentWeekStartMs, buckets.get(currentWeekStartMs));

    // 从当前周（若已达标）或上周（若本周进行中尚未达标）往前统计连续达标周数
    let currentStreak = 0;
    let cursorWeekStartMs = currentEval.qualified
        ? currentWeekStartMs
        : currentWeekStartMs - WEEK_MS;

    while (cursorWeekStartMs >= earliestWeekStartMs) {
        const ev = evaluateWeekBucket(cursorWeekStartMs, buckets.get(cursorWeekStartMs));
        if (!ev.qualified) break;
        currentStreak += 1;
        cursorWeekStartMs -= WEEK_MS;
    }

    const currentBucket = buckets.get(currentWeekStartMs);
    const shieldDayIndex = currentEval.shieldTriggered
        ? pickShieldDayIndex(currentEval.activeDayIndices, todayDayIndex)
        : -1;

    const days: WeeklyStreakDayView[] = [];
    for (let i = 0; i < 7; i += 1) {
        const dayMs = currentWeekStartMs + i * DAY_MS;
        const isActive = currentEval.activeDayIndices.has(i);
        let status: WeeklyDayStatus;
        if (isActive) {
            status = 'active';
        } else if (i === shieldDayIndex) {
            status = 'shield';
        } else if (i <= todayDayIndex) {
            status = 'missed';
        } else {
            status = 'upcoming';
        }
        days.push({
            dayKey: getShanghaiDayKey(dayMs),
            dayIndex: i,
            shortLabel: WEEKDAY_SHORT_LABELS[i],
            weekdayLabel: WEEKDAY_FULL_LABELS[i],
            status,
            isToday: i === todayDayIndex,
            acCount: currentBucket ? currentBucket.acCountByDay[i] : 0,
            mistakeFixCount: currentBucket ? currentBucket.mistakeCountByDay[i] : 0,
        });
    }

    const shieldNeededMistakes = (!currentEval.qualified && currentEval.activeDays === SHIELD_ELIGIBLE_ACTIVE_DAYS)
        ? Math.max(0, SHIELD_REQUIRED_MISTAKE_FIXES - currentEval.mistakeFixCount)
        : 0;

    const rewardTiers = resolveWeeklyStreakRewardTiers(input.rewardTiers);
    const claimedSet = new Set<string>(input.claimedWeekKeys || []);
    const rewardClaimed = claimedSet.has(currentWeekKey);
    const rewardAmount = currentEval.qualified ? getWeeklyStreakRewardAmount(currentStreak, rewardTiers) : 0;
    const potentialRewardAmount = currentEval.qualified
        ? rewardAmount
        : getWeeklyStreakRewardAmount(currentStreak + 1, rewardTiers);
    const canClaimReward = currentEval.qualified && !rewardClaimed && rewardAmount > 0;

    return {
        weekKey: currentWeekKey,
        todayKey,
        todayDayIndex,
        currentStreak,
        currentWeekQualified: currentEval.qualified,
        currentWeekQualifiedNaturally: currentEval.qualifiedNaturally,
        shieldTriggered: currentEval.shieldTriggered,
        activeDays: currentEval.activeDays,
        displayDays: currentEval.effectiveDays,
        targetDays: WEEKLY_TARGET_ACTIVE_DAYS,
        daysRemaining: Math.max(0, WEEKLY_TARGET_ACTIVE_DAYS - currentEval.effectiveDays),
        weekMistakeFixCount: currentEval.mistakeFixCount,
        shieldNeededMistakes,
        days,
        rewardAmount,
        potentialRewardAmount,
        rewardClaimed,
        canClaimReward,
        rewardTiers,
    };
}

export interface HomeworkQuestInput {
    totalHomeworks: number;
    totalItems: number;
    doneItems: number;
}

export interface HomeworkQuestEvaluation {
    done: boolean;
    hasActiveHomeworks: boolean;
    totalHomeworks: number;
    totalItems: number;
    doneItems: number;
    completionPct: number;
    targetPct: number;
}

export interface WeeklyQuotaQuestInput {
    codeDone: number;
    codeTarget: number;
    theoryDone: number;
    theoryTarget: number;
    reviewDone: number;
    reviewTarget: number;
    overallPct?: number;
}

export interface WeeklyQuotaQuestEvaluation {
    done: boolean;
    hasPlan: boolean;
    codeDone: number;
    codeTarget: number;
    theoryDone: number;
    theoryTarget: number;
    reviewDone: number;
    reviewTarget: number;
    overallPct: number;
}

export interface SyllabusGrowthQuestInput {
    hasPlan: boolean;
    currentPct: number;
    beforePct: number;
}

export interface SyllabusGrowthQuestEvaluation {
    done: boolean;
    hasPlan: boolean;
    currentPct: number;
    beforePct: number;
    growthPct: number;
    targetGrowthPct: number;
}

export interface WeeklyQuestsEvaluation {
    homework: HomeworkQuestEvaluation;
    streak: {
        done: boolean;
        activeDays: number;
        displayDays: number;
        targetDays: number;
        daysRemaining: number;
        shieldTriggered: boolean;
        shieldNeededMistakes: number;
        currentStreak: number;
        rewardAmount: number;
        rewardClaimed: boolean;
    };
    quota: WeeklyQuotaQuestEvaluation;
    syllabus: SyllabusGrowthQuestEvaluation;
    completedCount: number;
    totalCount: number;
    allCleared: boolean;
}

/** 第 1 关：本周进行中课后作业完成度 >= 60%（无进行中作业或无必做项默认 100% 通关） */
export function evaluateHomeworkQuest(input: HomeworkQuestInput): HomeworkQuestEvaluation {
    const totalHomeworks = Math.max(0, Math.floor(Number(input.totalHomeworks) || 0));
    const totalItems = Math.max(0, Math.floor(Number(input.totalItems) || 0));
    if (totalHomeworks <= 0 || totalItems <= 0) {
        return {
            done: true,
            hasActiveHomeworks: false,
            totalHomeworks,
            totalItems: 0,
            doneItems: 0,
            completionPct: 100,
            targetPct: WEEKLY_QUEST_HOMEWORK_TARGET_PCT,
        };
    }
    const doneItems = Math.max(0, Math.min(totalItems, Math.floor(Number(input.doneItems) || 0)));
    const completionPct = Math.round((doneItems * 100) / totalItems);
    return {
        done: completionPct >= WEEKLY_QUEST_HOMEWORK_TARGET_PCT,
        hasActiveHomeworks: true,
        totalHomeworks,
        totalItems,
        doneItems,
        completionPct,
        targetPct: WEEKLY_QUEST_HOMEWORK_TARGET_PCT,
    };
}

/** 第 3 关：存在生效学习规划且所有已设定每周训练配额（target > 0）分项均已达成 */
export function evaluateWeeklyQuotaQuest(
    quota: WeeklyQuotaQuestInput | null | undefined,
): WeeklyQuotaQuestEvaluation {
    if (!quota) {
        return {
            done: false,
            hasPlan: false,
            codeDone: 0,
            codeTarget: 0,
            theoryDone: 0,
            theoryTarget: 0,
            reviewDone: 0,
            reviewTarget: 0,
            overallPct: 0,
        };
    }
    const codeDone = Math.max(0, Math.floor(Number(quota.codeDone) || 0));
    const codeTarget = Math.max(0, Math.floor(Number(quota.codeTarget) || 0));
    const theoryDone = Math.max(0, Math.floor(Number(quota.theoryDone) || 0));
    const theoryTarget = Math.max(0, Math.floor(Number(quota.theoryTarget) || 0));
    const reviewDone = Math.max(0, Math.floor(Number(quota.reviewDone) || 0));
    const reviewTarget = Math.max(0, Math.floor(Number(quota.reviewTarget) || 0));
    const totalTarget = codeTarget + theoryTarget + reviewTarget;

    const codeOk = codeTarget <= 0 || codeDone >= codeTarget;
    const theoryOk = theoryTarget <= 0 || theoryDone >= theoryTarget;
    const reviewOk = reviewTarget <= 0 || reviewDone >= reviewTarget;
    const done = totalTarget > 0 && codeOk && theoryOk && reviewOk;

    const cappedDone = Math.min(codeDone, codeTarget)
        + Math.min(theoryDone, theoryTarget)
        + Math.min(reviewDone, reviewTarget);
    const overallPct = typeof quota.overallPct === 'number' && Number.isFinite(quota.overallPct)
        ? Math.max(0, Math.min(100, Math.round(quota.overallPct)))
        : (totalTarget > 0 ? Math.min(100, Math.round((cappedDone * 100) / totalTarget)) : 0);

    return {
        done,
        hasPlan: true,
        codeDone,
        codeTarget,
        theoryDone,
        theoryTarget,
        reviewDone,
        reviewTarget,
        overallPct,
    };
}

/** 第 4 关：存在生效学习规划，且本周考纲覆盖增长 >= 6%（或当前已达 100% 满覆盖） */
export function evaluateSyllabusGrowthQuest(input: SyllabusGrowthQuestInput): SyllabusGrowthQuestEvaluation {
    if (!input.hasPlan) {
        return {
            done: false,
            hasPlan: false,
            currentPct: 0,
            beforePct: 0,
            growthPct: 0,
            targetGrowthPct: WEEKLY_QUEST_SYLLABUS_GROWTH_TARGET_PCT,
        };
    }
    const currentPct = Math.max(0, Math.min(100, Number(input.currentPct) || 0));
    const beforePct = Math.max(0, Math.min(100, Number(input.beforePct) || 0));
    const growthPct = Math.max(0, Number((currentPct - beforePct).toFixed(1)));
    const done = growthPct >= WEEKLY_QUEST_SYLLABUS_GROWTH_TARGET_PCT || currentPct >= 100;
    return {
        done,
        hasPlan: true,
        currentPct,
        beforePct,
        growthPct,
        targetGrowthPct: WEEKLY_QUEST_SYLLABUS_GROWTH_TARGET_PCT,
    };
}

/** 统一汇总本周闯关主线 4 关通关状态（供总览页渲染与领奖接口强校验共用） */
export function evaluateWeeklyQuests(input: {
    homework: HomeworkQuestInput;
    streak: WeeklyStreakSummary | null;
    quota: WeeklyQuotaQuestInput | null | undefined;
    syllabus: SyllabusGrowthQuestInput;
}): WeeklyQuestsEvaluation {
    const homework = evaluateHomeworkQuest(input.homework);
    const streakDone = Boolean(input.streak?.currentWeekQualified);
    const streak = {
        done: streakDone,
        activeDays: input.streak?.activeDays ?? 0,
        displayDays: input.streak?.displayDays ?? 0,
        targetDays: input.streak?.targetDays ?? WEEKLY_TARGET_ACTIVE_DAYS,
        daysRemaining: input.streak?.daysRemaining ?? WEEKLY_TARGET_ACTIVE_DAYS,
        shieldTriggered: Boolean(input.streak?.shieldTriggered),
        shieldNeededMistakes: input.streak?.shieldNeededMistakes ?? 0,
        currentStreak: input.streak?.currentStreak ?? 0,
        rewardAmount: input.streak?.rewardAmount ?? 0,
        rewardClaimed: Boolean(input.streak?.rewardClaimed),
    };
    const quota = evaluateWeeklyQuotaQuest(input.quota);
    const syllabus = evaluateSyllabusGrowthQuest(input.syllabus);

    const completedCount = (streak.done ? 1 : 0)
        + (quota.done ? 1 : 0)
        + (syllabus.done ? 1 : 0);

    return {
        homework,
        streak,
        quota,
        syllabus,
        completedCount,
        totalCount: 3,
        allCleared: completedCount === 3,
    };
}

export type AnalyticsMissionStepId = 'hw_half' | 'mistake_start' | 'hw_full' | 'mistake_deep' | 'grand_all';

export const ANALYTICS_MISSION_STEP_IDS: readonly AnalyticsMissionStepId[] = [
    'hw_half',
    'mistake_start',
    'hw_full',
    'mistake_deep',
    'grand_all',
] as const;

/** /study/analytics 作业与错题 4 步领钻主线默认奖励（单周合计 100 紫钻，与 /study 35 钻分工零重叠） */
export const ANALYTICS_MISSION_REWARDS: Record<AnalyticsMissionStepId, number> = {
    hw_half: 15,
    mistake_start: 15,
    hw_full: 20,
    mistake_deep: 20,
    grand_all: 30,
};

export interface AnalyticsMissionStepState {
    id: Exclude<AnalyticsMissionStepId, 'grand_all'>;
    index: number;
    icon: string;
    title: string;
    category: 'homework' | 'mistake';
    reward: number;
    done: boolean;
    claimed: boolean;
    canClaim: boolean;
    progressText: string;
    targetDesc: string;
    usingFallback: boolean;
}

export interface AnalyticsMissionSummary {
    weekKey: string;
    steps: AnalyticsMissionStepState[];
    completedCount: number;
    totalCount: number;
    allCleared: boolean;
    totalPossibleReward: number;
    totalClaimedReward: number;
    claimableRewardNow: number;
    grandReward: {
        id: 'grand_all';
        reward: number;
        done: boolean;
        claimed: boolean;
        canClaim: boolean;
    };
    claimUrl: string;
}

export function isAnalyticsMissionStepId(value: string): value is AnalyticsMissionStepId {
    return (ANALYTICS_MISSION_STEP_IDS as readonly string[]).includes(value);
}

/**
 * 纯函数评估 `/study/analytics` 作业与错题 4 步领钻主线：
 * - 第 1 步（+20）：课后作业 ≥50%（无进行中作业时，本周真实完成 ≥2 题 AC/有效挑战替代）
 * - 第 2 步（+20）：本周订正 ≥2 道错题（错题本本就为空时，本周真实完成 ≥1 题替代）
 * - 第 3 步（+30）：课后作业 100% 全清（无进行中作业时，本周真实完成 ≥4 题替代）
 * - 第 4 步（+30）：本周订正 ≥5 道错题或全部清零（错题本本就为空时，本周真实完成 ≥3 题替代）
 * - 终极大宝箱（+60）：4 步全部达成即可领取，单周满额 160 紫钻
 */
export function evaluateAnalyticsMissionChain(input: {
    weekKey: string;
    homework: HomeworkQuestInput;
    totalUnmasteredMistakes: number;
    weekReviewedMistakes: number;
    weekSolvedCount: number;
    claimedKeys: string[];
    claimUrl?: string;
}): AnalyticsMissionSummary {
    const weekKey = input.weekKey;
    const claimedSet = new Set(input.claimedKeys || []);
    const isClaimed = (stepId: AnalyticsMissionStepId) => claimedSet.has(`${weekKey}:${stepId}`);

    const totalHomeworks = Math.max(0, Math.floor(Number(input.homework.totalHomeworks) || 0));
    const totalHwItems = Math.max(0, Math.floor(Number(input.homework.totalItems) || 0));
    const doneHwItems = Math.max(0, Math.min(totalHwItems, Math.floor(Number(input.homework.doneItems) || 0)));
    const hasActiveHw = totalHomeworks > 0 && totalHwItems > 0;
    const hwPct = hasActiveHw ? Math.round((doneHwItems / totalHwItems) * 100) : 0;
    // Match the existing half-completion threshold, which uses the rounded percentage.
    const halfHwTarget = Math.ceil((totalHwItems * 99) / 200);

    const unmastered = Math.max(0, Math.floor(Number(input.totalUnmasteredMistakes) || 0));
    const weekReviewed = Math.max(0, Math.floor(Number(input.weekReviewedMistakes) || 0));
    const weekSolved = Math.max(0, Math.floor(Number(input.weekSolvedCount) || 0));
    const hasMistakeWork = unmastered > 0 || weekReviewed > 0;

    const step1Done = hasActiveHw ? hwPct >= 50 : weekSolved >= 2;
    const step2Done = hasMistakeWork
        ? (weekReviewed >= 2 || (unmastered === 0 && weekReviewed >= 1))
        : weekSolved >= 1;
    const step3Done = hasActiveHw ? doneHwItems >= totalHwItems : weekSolved >= 4;
    const step4Done = hasMistakeWork
        ? (weekReviewed >= 5 || (unmastered === 0 && weekReviewed >= 1))
        : weekSolved >= 3;

    const formatCountProgress = (done: number, target: number, prefix: string, donePrefix: string) => (
        done >= target ? `${donePrefix} ${done} 题（目标 ${target} 题）` : `${prefix} ${done}/${target} 题`
    );

    const steps: AnalyticsMissionStepState[] = [
        {
            id: 'hw_half',
            index: 1,
            icon: '📝',
            title: '作业起步',
            category: 'homework',
            reward: ANALYTICS_MISSION_REWARDS.hw_half,
            done: step1Done,
            claimed: isClaimed('hw_half'),
            canClaim: step1Done && !isClaimed('hw_half'),
            progressText: hasActiveHw
                ? `已完成 ${doneHwItems} 题（目标 ${halfHwTarget} 题）`
                : formatCountProgress(weekSolved, 2, '无作业 · 本周做题', '无作业 · 已做'),
            targetDesc: hasActiveHw ? '课后作业达 50%' : '本周完成 2 题替代',
            usingFallback: !hasActiveHw,
        },
        {
            id: 'mistake_start',
            index: 2,
            icon: '🛠️',
            title: '错题起步',
            category: 'mistake',
            reward: ANALYTICS_MISSION_REWARDS.mistake_start,
            done: step2Done,
            claimed: isClaimed('mistake_start'),
            canClaim: step2Done && !isClaimed('mistake_start'),
            progressText: hasMistakeWork
                ? (unmastered === 0 && weekReviewed >= 1
                    ? `已清零 · 本周订正 ${weekReviewed} 题`
                    : formatCountProgress(weekReviewed, 2, '本周订正', '已订正'))
                : formatCountProgress(weekSolved, 1, '无积压 · 本周做题', '无积压 · 已做'),
            targetDesc: hasMistakeWork ? '订正 2 道错题或清零' : '本周完成 1 题替代',
            usingFallback: !hasMistakeWork,
        },
        {
            id: 'hw_full',
            index: 3,
            icon: '🏆',
            title: '作业全清',
            category: 'homework',
            reward: ANALYTICS_MISSION_REWARDS.hw_full,
            done: step3Done,
            claimed: isClaimed('hw_full'),
            canClaim: step3Done && !isClaimed('hw_full'),
            progressText: hasActiveHw
                ? `已完成 ${doneHwItems} 题（目标 ${totalHwItems} 题）`
                : formatCountProgress(weekSolved, 4, '无作业 · 本周做题', '无作业 · 已做'),
            targetDesc: hasActiveHw ? '课后作业 100% 全清' : '本周完成 4 题替代',
            usingFallback: !hasActiveHw,
        },
        {
            id: 'mistake_deep',
            index: 4,
            icon: '✨',
            title: '错题深清',
            category: 'mistake',
            reward: ANALYTICS_MISSION_REWARDS.mistake_deep,
            done: step4Done,
            claimed: isClaimed('mistake_deep'),
            canClaim: step4Done && !isClaimed('mistake_deep'),
            progressText: hasMistakeWork
                ? (unmastered === 0 && weekReviewed >= 1
                    ? `已全部清零（本周 ${weekReviewed} 题）`
                    : formatCountProgress(weekReviewed, 5, '本周订正', '已订正'))
                : formatCountProgress(weekSolved, 3, '无积压 · 本周做题', '无积压 · 已做'),
            targetDesc: hasMistakeWork ? '订正 5 道错题或清零' : '本周完成 3 题替代',
            usingFallback: !hasMistakeWork,
        },
    ];

    const completedCount = steps.filter((s) => s.done).length;
    const allCleared = completedCount === steps.length;
    const grandClaimed = isClaimed('grand_all');
    const grandReward = {
        id: 'grand_all' as const,
        reward: ANALYTICS_MISSION_REWARDS.grand_all,
        done: allCleared,
        claimed: grandClaimed,
        canClaim: allCleared && !grandClaimed,
    };

    const totalPossibleReward = steps.reduce((sum, s) => sum + s.reward, 0) + grandReward.reward;
    const totalClaimedReward = steps.reduce((sum, s) => sum + (s.claimed ? s.reward : 0), 0)
        + (grandReward.claimed ? grandReward.reward : 0);
    const claimableRewardNow = steps.reduce((sum, s) => sum + (s.canClaim ? s.reward : 0), 0)
        + (grandReward.canClaim ? grandReward.reward : 0);

    return {
        weekKey,
        steps,
        completedCount,
        totalCount: steps.length,
        allCleared,
        totalPossibleReward,
        totalClaimedReward,
        claimableRewardNow,
        grandReward,
        claimUrl: input.claimUrl || '/study/analytics/mission/claim',
    };
}
