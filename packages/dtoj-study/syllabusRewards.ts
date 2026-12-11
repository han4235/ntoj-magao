import { getTitleById } from '../dtoj-diamond/catalog';
import type { ExamTrack, StudyLanguage, StudyPlanView, SyllabusChapterRow } from './types';

export type SyllabusRewardBandId = 'tier1' | 'tier2' | 'tier3' | 'tier4';
export type SyllabusChapterTier = 'normal' | 'focus' | 'large' | 'mega';
export type SyllabusChapterStageId = 's1' | 's2' | 's3';
export type SyllabusMilestoneId = 'm1' | 'm2' | 'm3';

export interface SyllabusRewardBandSpec {
    id: SyllabusRewardBandId;
    label: string;
    multiplier: number;
    chapterAmounts: Record<SyllabusChapterTier, number>;
    fullClearAmount: number;
}

export const SYLLABUS_REWARD_BANDS: Record<SyllabusRewardBandId, SyllabusRewardBandSpec> = {
    tier1: {
        id: 'tier1',
        label: '1.0x 基础档',
        multiplier: 1.0,
        chapterAmounts: { normal: 20, focus: 30, large: 40, mega: 50 },
        fullClearAmount: 60,
    },
    tier2: {
        id: 'tier2',
        label: '1.25x 进阶档',
        multiplier: 1.25,
        chapterAmounts: { normal: 25, focus: 35, large: 50, mega: 65 },
        fullClearAmount: 80,
    },
    tier3: {
        id: 'tier3',
        label: '1.5x 冲刺档',
        multiplier: 1.5,
        chapterAmounts: { normal: 30, focus: 45, large: 60, mega: 75 },
        fullClearAmount: 100,
    },
    tier4: {
        id: 'tier4',
        label: '2.0x 竞赛高阶档',
        multiplier: 2.0,
        chapterAmounts: { normal: 40, focus: 60, large: 80, mega: 100 },
        fullClearAmount: 150,
    },
};

export const CHAPTER_TIER_LABELS: Record<SyllabusChapterTier, string> = {
    normal: '常规章',
    focus: '重点章',
    large: '大章',
    mega: '压轴巨章',
};

const CHAPTER_STAGE_SPLITS: Record<number, [number, number, number]> = {
    20: [5, 5, 10],
    25: [5, 10, 10],
    30: [5, 10, 15],
    35: [10, 10, 15],
    40: [10, 10, 20],
    45: [10, 15, 20],
    50: [10, 15, 25],
    60: [15, 20, 25],
    65: [15, 20, 30],
    75: [15, 25, 35],
    80: [20, 25, 35],
    100: [25, 30, 45],
};

const MILESTONE_SPLITS: Record<number, [number, number, number]> = {
    60: [15, 20, 25],
    80: [20, 25, 35],
    100: [25, 35, 40],
    150: [35, 50, 65],
};

/** 将单章总紫钻严格同额拆分为 [起步, 快达标, 已通关尾款] 三段（尾款最大，占比 40%~50%） */
export function splitChapterStageAmounts(totalAmount: number): [number, number, number] {
    if (CHAPTER_STAGE_SPLITS[totalAmount]) return CHAPTER_STAGE_SPLITS[totalAmount];
    const safe = Math.max(15, Math.floor(totalAmount));
    const s1 = Math.max(5, Math.floor((safe * 0.25) / 5) * 5);
    const s2 = Math.max(5, Math.floor((safe * 0.33) / 5) * 5);
    const s3 = Math.max(5, safe - s1 - s2);
    return [s1, s2, s3];
}

/** 将顶部全考纲大奖严格同额拆分为 [30%启程, 60%过半, 80%毕业+限定称号] 三档 */
export function splitMilestoneAmounts(fullAmount: number): [number, number, number] {
    if (MILESTONE_SPLITS[fullAmount]) return MILESTONE_SPLITS[fullAmount];
    const safe = Math.max(30, Math.floor(fullAmount));
    const m1 = Math.max(5, Math.floor((safe * 0.25) / 5) * 5);
    const m2 = Math.max(5, Math.floor((safe * 0.33) / 5) * 5);
    const m3 = Math.max(5, safe - m1 - m2);
    return [m1, m2, m3];
}

export interface SyllabusPlanDescriptor {
    language?: StudyLanguage | string;
    examTrack?: ExamTrack | string;
    examLevel?: string;
    badgeText?: string;
}

/**
 * 4 档考纲难度倍率映射：
 * - 1.0x: GESP 1~2 级 / Scratch / CIE 1~2 / CUSTOM
 * - 1.25x: GESP 3~4 级 / CIE 3~4
 * - 1.5x: GESP 5~6 级 / CSP-J / CIE 5~6
 * - 2.0x: GESP 7~8 级 / CSP-S / NOIP / CIE 7~8
 */
export function resolveSyllabusRewardBand(plan: SyllabusPlanDescriptor | null | undefined): SyllabusRewardBandSpec {
    if (!plan) return SYLLABUS_REWARD_BANDS.tier1;
    const lang = String(plan.language || '').toLowerCase();
    const track = String(plan.examTrack || '').toUpperCase();
    const levelNum = Number.parseInt(String(plan.examLevel || ''), 10);

    if (lang === 'scratch') return SYLLABUS_REWARD_BANDS.tier1;
    if (track === 'CSP-S' || track === 'NOIP') return SYLLABUS_REWARD_BANDS.tier4;
    if (track === 'CSP-J') return SYLLABUS_REWARD_BANDS.tier3;

    if (track === 'GESP' || track === 'CIE') {
        if (Number.isFinite(levelNum)) {
            if (levelNum >= 7) return SYLLABUS_REWARD_BANDS.tier4;
            if (levelNum >= 5) return SYLLABUS_REWARD_BANDS.tier3;
            if (levelNum >= 3) return SYLLABUS_REWARD_BANDS.tier2;
        }
        return SYLLABUS_REWARD_BANDS.tier1;
    }

    return SYLLABUS_REWARD_BANDS.tier1;
}

/**
 * 单章 4 档分档规则：
 * - 若章节已由官方真题驱动引擎产出 sizeTier（L1/L2/L3/L4），直接按体量档位映射：
 *   L4 压轴巨章 -> mega，L3 高频大章 -> large，L2 重点中章 -> focus，L1 常规小章 -> normal；
 * - 兼容无 sizeTier 的旧数据/理论章：
 *   大章 (large): 编程实操 targetCount >= 20 或 理论专题 targetCount >= 12
 *   重点章 (focus): isHotspot || isFocused
 *   常规章 (normal): 其余
 */
export function classifyChapterTier(chapter: {
    kind: 'code' | 'theory';
    targetCount: number;
    poolCount?: number;
    isHotspot?: boolean;
    isFocused?: boolean;
    sizeTier?: 'L1' | 'L2' | 'L3' | 'L4';
}): SyllabusChapterTier {
    if (chapter.kind === 'code' && chapter.sizeTier) {
        if (chapter.sizeTier === 'L4') return 'mega';
        if (chapter.sizeTier === 'L3') return 'large';
        if (chapter.sizeTier === 'L2') return 'focus';
        return 'normal';
    }
    const target = Math.max(Number(chapter.targetCount) || 0, Number(chapter.poolCount) || 0);
    if ((chapter.kind === 'code' && target >= 20) || (chapter.kind === 'theory' && target >= 12)) {
        return 'large';
    }
    if (chapter.isHotspot || chapter.isFocused) {
        return 'focus';
    }
    return 'normal';
}

/** 解析考纲毕业（80%+ 通关）对应的级别专属限定称号 ID */
export function resolveFullClearTitleId(plan: SyllabusPlanDescriptor | null | undefined): string {
    if (!plan) return 'title_syllabus_master';
    const track = String(plan.examTrack || '').toUpperCase();
    const levelNum = Number.parseInt(String(plan.examLevel || ''), 10);

    if (track === 'GESP' && Number.isFinite(levelNum) && levelNum >= 1 && levelNum <= 8) {
        return `title_syllabus_gesp${levelNum}`;
    }
    if (track === 'CSP-J') return 'title_syllabus_csp_j';
    if (track === 'CSP-S') return 'title_syllabus_csp_s';
    if (track === 'NOIP') return 'title_syllabus_noip';
    if (track === 'CIE') return 'title_syllabus_cie';
    return 'title_syllabus_master';
}

export function buildChapterClaimKey(chapterKey: string, stageId: SyllabusChapterStageId = 's3'): string {
    const clean = String(chapterKey || '').trim();
    // s3（已通关尾款）沿用旧版 ch:<key>，天然兼容已领取过的老用户
    if (stageId === 's3') return `ch:${clean}`;
    return `ch:${clean}:${stageId}`;
}

export function buildFullClearClaimKey(
    plan: SyllabusPlanDescriptor | null | undefined,
    milestoneId: SyllabusMilestoneId = 'm3',
): string {
    const lang = String(plan?.language || 'cpp').trim().toLowerCase() || 'cpp';
    const track = String(plan?.examTrack || 'CUSTOM').trim().toUpperCase() || 'CUSTOM';
    const level = String(plan?.examLevel || 'custom').trim().toLowerCase() || 'custom';
    // m3（80% 毕业+限定称号）沿用旧版 all:...，兼容老数据
    if (milestoneId === 'm3') return `all:${lang}:${track}:${level}`;
    return `all:${lang}:${track}:${level}:${milestoneId}`;
}

export interface ChapterStageRewardView {
    stageId: SyllabusChapterStageId;
    label: string;
    claimKey: string;
    amount: number;
    targetNeed: number;
    remainingNeed: number;
    eligible: boolean;
    claimed: boolean;
    claimable: boolean;
}

export interface ChapterRewardView {
    chapterKey: string;
    chapterName: string;
    unitLabel: string;
    claimKey: string;
    tier: SyllabusChapterTier;
    tierLabel: string;
    amount: number;
    earnedAmount: number;
    claimableAmount: number;
    claimedStageCount: number;
    totalStages: number;
    stages: ChapterStageRewardView[];
    /** 当前可一键领取的阶段标签汇总（如 "起步" / "起步+快达标" / "已通关"） */
    claimableLabel: string;
    /** 下一待解锁阶段的简短提示（如 "再过 1 题领 +15" 或 "通关领 +25"） */
    nextHint: string;
    nextAmount: number;
    eligible: boolean;
    claimed: boolean;
    claimable: boolean;
}

export interface SyllabusMilestoneView {
    id: SyllabusMilestoneId;
    label: string;
    pctLabel: string;
    targetChapters: number;
    remainingChapters: number;
    claimKey: string;
    amount: number;
    grantsTitle: boolean;
    eligible: boolean;
    claimed: boolean;
    claimable: boolean;
}

export interface FullClearRewardView {
    claimKey: string;
    amount: number;
    targetChapters: number;
    titleId: string;
    titleName: string;
    titleIcon: string;
    titleRarity: string;
    titleBgStyle: string;
    titleTextColor: string;
    titleBorderColor: string;
    eligible: boolean;
    claimed: boolean;
    claimable: boolean;
}

export interface SyllabusRewardsView {
    bandId: SyllabusRewardBandId;
    bandLabel: string;
    multiplier: number;
    claimUrl: string;
    totalChapters: number;
    solidCount: number;
    claimedChapterCount: number;
    claimableChapterCount: number;
    earnedDiamonds: number;
    totalPossibleDiamonds: number;
    claimableDiamonds: number;
    byChapterKey: Record<string, ChapterRewardView>;
    milestones: SyllabusMilestoneView[];
    fullClear: FullClearRewardView;
}

export function evaluateSyllabusRewards(input: {
    plan: Pick<StudyPlanView, 'language' | 'examTrack' | 'examLevel' | 'badgeText'> | SyllabusPlanDescriptor | null | undefined;
    chapters: readonly Pick<SyllabusChapterRow, 'key' | 'name' | 'kind' | 'targetCount' | 'poolCount' | 'isHotspot' | 'isFocused' | 'status' | 'solvedCount' | 'sizeTier' | 'isArtwork'>[];
    claimedKeys: readonly string[];
    claimUrl?: string;
}): SyllabusRewardsView {
    const band = resolveSyllabusRewardBand(input.plan);
    const claimedSet = new Set((input.claimedKeys || []).map((k) => String(k || '').trim()).filter(Boolean));
    const chapters = Array.isArray(input.chapters) ? input.chapters : [];

    const byChapterKey: Record<string, ChapterRewardView> = {};
    let solidCount = 0;
    let claimedChapterCount = 0;
    let claimableChapterCount = 0;
    let earnedDiamonds = 0;
    let totalPossibleDiamonds = 0;
    let claimableDiamonds = 0;

    for (const ch of chapters) {
        const tier = classifyChapterTier(ch);
        const totalAmount = band.chapterAmounts[tier];
        const [s1Amt, s2Amt, s3Amt] = splitChapterStageAmounts(totalAmount);
        const target = Math.max(0, Number(ch.targetCount) || 0);
        const solved = Math.max(0, Number((ch as { solvedCount?: number }).solvedCount) || 0);
        const isSolid = ch.status === 'solid';
        const isArtwork = Boolean((ch as { isArtwork?: boolean }).isArtwork);
        const unitLabel = ch.kind === 'theory' ? '套' : (isArtwork ? '个作品' : '题');

        // 防题库每周扩容倒退：起步/快达标采用“比例线与绝对题数封顶取较小值”
        const s1Cap = ch.kind === 'theory' ? 4 : (isArtwork ? 2 : 8);
        const s2Cap = ch.kind === 'theory' ? 8 : (isArtwork ? 4 : 16);
        const s1Need = target <= 0 ? 1 : Math.min(target, Math.max(1, Math.min(Math.ceil(target * 0.3), s1Cap)));
        let s2Need = target <= 0 ? 1 : Math.min(target, Math.max(s1Need, Math.min(Math.ceil(target * 0.6), s2Cap)));
        if (target >= 2 && s2Need === s1Need) {
            s2Need = Math.min(target, s1Need + 1);
        }

        const s1Key = buildChapterClaimKey(ch.key, 's1');
        const s2Key = buildChapterClaimKey(ch.key, 's2');
        const s3Key = buildChapterClaimKey(ch.key, 's3');

        // 兼容老数据：若已领过旧版全额 ch:<key>，视为全部 3 段均已领，绝不重复发钻
        const legacyFullClaimed = claimedSet.has(s3Key);
        const s1Claimed = legacyFullClaimed || claimedSet.has(s1Key);
        const s2Claimed = legacyFullClaimed || claimedSet.has(s2Key);
        const s3Claimed = legacyFullClaimed;

        // 起步 & 快达标不卡错题（降低冷启动阻力）；尾款严格绑定已通关（85%+清错题）
        const s1Eligible = isSolid || solved >= s1Need;
        const s2Eligible = isSolid || solved >= s2Need;
        const s3Eligible = isSolid;

        const stages: ChapterStageRewardView[] = [
            {
                stageId: 's1',
                label: '起步',
                claimKey: s1Key,
                amount: s1Amt,
                targetNeed: s1Need,
                remainingNeed: Math.max(0, s1Need - solved),
                eligible: s1Eligible,
                claimed: s1Claimed,
                claimable: s1Eligible && !s1Claimed,
            },
            {
                stageId: 's2',
                label: '快达标',
                claimKey: s2Key,
                amount: s2Amt,
                targetNeed: s2Need,
                remainingNeed: Math.max(0, s2Need - solved),
                eligible: s2Eligible,
                claimed: s2Claimed,
                claimable: s2Eligible && !s2Claimed,
            },
            {
                stageId: 's3',
                label: '已通关',
                claimKey: s3Key,
                amount: s3Amt,
                targetNeed: target,
                remainingNeed: isSolid ? 0 : Math.max(0, Math.ceil(target * 0.85) - solved),
                eligible: s3Eligible,
                claimed: s3Claimed,
                claimable: s3Eligible && !s3Claimed,
            },
        ];

        const claimedStageCount = stages.filter((s) => s.claimed).length;
        const earnedAmount = stages.reduce((sum, s) => sum + (s.claimed ? s.amount : 0), 0);
        const claimableStages = stages.filter((s) => s.claimable);
        const claimableAmount = claimableStages.reduce((sum, s) => sum + s.amount, 0);
        const allClaimed = claimedStageCount === stages.length;

        let claimableLabel = '';
        if (claimableStages.length === 3) {
            claimableLabel = '通关全领';
        } else if (claimableStages.length > 0) {
            claimableLabel = claimableStages.map((s) => s.label).join('+');
        }

        const nextLocked = stages.find((s) => !s.claimed && !s.claimable);
        let nextHint = '';
        let nextAmount = 0;
        if (nextLocked) {
            nextAmount = nextLocked.amount;
            if (nextLocked.stageId === 's3') {
                nextHint = `通关领 +${nextLocked.amount}`;
            } else {
                nextHint = `再过 ${Math.max(1, nextLocked.remainingNeed)} ${unitLabel}领 +${nextLocked.amount}`;
            }
        }

        if (isSolid) solidCount += 1;
        if (allClaimed) claimedChapterCount += 1;
        if (claimableAmount > 0) claimableChapterCount += 1;
        earnedDiamonds += earnedAmount;
        totalPossibleDiamonds += totalAmount;
        claimableDiamonds += claimableAmount;

        byChapterKey[ch.key] = {
            chapterKey: ch.key,
            chapterName: ch.name,
            unitLabel,
            claimKey: s3Key,
            tier,
            tierLabel: CHAPTER_TIER_LABELS[tier],
            amount: totalAmount,
            earnedAmount,
            claimableAmount,
            claimedStageCount,
            totalStages: stages.length,
            stages,
            claimableLabel,
            nextHint,
            nextAmount,
            eligible: stages.some((s) => s.eligible),
            claimed: allClaimed,
            claimable: claimableAmount > 0,
        };
    }

    const totalChapters = chapters.length;
    const [m1Amt, m2Amt, m3Amt] = splitMilestoneAmounts(band.fullClearAmount);
    const m1Target = totalChapters > 0 ? Math.max(1, Math.ceil(totalChapters * 0.3)) : 0;
    const m2Target = totalChapters > 0 ? Math.min(totalChapters, Math.max(m1Target, Math.ceil(totalChapters * 0.6))) : 0;
    const m3Target = totalChapters > 0 ? Math.min(totalChapters, Math.max(m2Target, Math.ceil(totalChapters * 0.8))) : 0;

    const m1Key = buildFullClearClaimKey(input.plan, 'm1');
    const m2Key = buildFullClearClaimKey(input.plan, 'm2');
    const m3Key = buildFullClearClaimKey(input.plan, 'm3');

    // 兼容老数据：若已领过旧版全通 all:...，视为 3 档里程碑均已领
    const legacyMilestoneAll = claimedSet.has(m3Key);
    const m1Claimed = legacyMilestoneAll || claimedSet.has(m1Key);
    const m2Claimed = legacyMilestoneAll || claimedSet.has(m2Key);
    const m3Claimed = legacyMilestoneAll;

    const m1Eligible = totalChapters > 0 && solidCount >= m1Target;
    const m2Eligible = totalChapters > 0 && solidCount >= m2Target;
    const m3Eligible = totalChapters > 0 && solidCount >= m3Target;

    const milestones: SyllabusMilestoneView[] = totalChapters > 0 ? [
        {
            id: 'm1',
            label: '启程',
            pctLabel: '30%',
            targetChapters: m1Target,
            remainingChapters: Math.max(0, m1Target - solidCount),
            claimKey: m1Key,
            amount: m1Amt,
            grantsTitle: false,
            eligible: m1Eligible,
            claimed: m1Claimed,
            claimable: m1Eligible && !m1Claimed,
        },
        {
            id: 'm2',
            label: '过半',
            pctLabel: '60%',
            targetChapters: m2Target,
            remainingChapters: Math.max(0, m2Target - solidCount),
            claimKey: m2Key,
            amount: m2Amt,
            grantsTitle: false,
            eligible: m2Eligible,
            claimed: m2Claimed,
            claimable: m2Eligible && !m2Claimed,
        },
        {
            id: 'm3',
            label: '毕业',
            pctLabel: '80%',
            targetChapters: m3Target,
            remainingChapters: Math.max(0, m3Target - solidCount),
            claimKey: m3Key,
            amount: m3Amt,
            grantsTitle: true,
            eligible: m3Eligible,
            claimed: m3Claimed,
            claimable: m3Eligible && !m3Claimed,
        },
    ] : [];

    for (const m of milestones) {
        totalPossibleDiamonds += m.amount;
        if (m.claimed) earnedDiamonds += m.amount;
        if (m.claimable) claimableDiamonds += m.amount;
    }

    const fullClearTitleId = resolveFullClearTitleId(input.plan);
    const titleMeta = getTitleById(fullClearTitleId);

    return {
        bandId: band.id,
        bandLabel: band.label,
        multiplier: band.multiplier,
        claimUrl: input.claimUrl || '',
        totalChapters,
        solidCount,
        claimedChapterCount,
        claimableChapterCount,
        earnedDiamonds,
        totalPossibleDiamonds,
        claimableDiamonds,
        byChapterKey,
        milestones,
        fullClear: {
            claimKey: m3Key,
            amount: m3Amt,
            targetChapters: m3Target,
            titleId: fullClearTitleId,
            titleName: titleMeta?.name || '考纲全通大师',
            titleIcon: titleMeta?.icon || '💎',
            titleRarity: titleMeta?.rarity || 'SR',
            titleBgStyle: titleMeta?.bgStyle || 'linear-gradient(135deg,#6d28d9,#9333ea 60%,#c084fc)',
            titleTextColor: titleMeta?.textColor || '#faf5ff',
            titleBorderColor: titleMeta?.borderColor || '#e9d5ff',
            eligible: m3Eligible,
            claimed: m3Claimed,
            claimable: m3Eligible && !m3Claimed,
        },
    };
}
