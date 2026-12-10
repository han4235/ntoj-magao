import { getTitleById } from '../dtoj-diamond/catalog';
import type { ExamTrack, StudyLanguage, StudyPlanView, SyllabusChapterRow } from './types';

export type SyllabusRewardBandId = 'tier1' | 'tier2' | 'tier3' | 'tier4';
export type SyllabusChapterTier = 'normal' | 'focus' | 'large';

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
        chapterAmounts: { normal: 20, focus: 30, large: 40 },
        fullClearAmount: 60,
    },
    tier2: {
        id: 'tier2',
        label: '1.25x 进阶档',
        multiplier: 1.25,
        chapterAmounts: { normal: 25, focus: 35, large: 50 },
        fullClearAmount: 80,
    },
    tier3: {
        id: 'tier3',
        label: '1.5x 冲刺档',
        multiplier: 1.5,
        chapterAmounts: { normal: 30, focus: 45, large: 60 },
        fullClearAmount: 100,
    },
    tier4: {
        id: 'tier4',
        label: '2.0x 竞赛高阶档',
        multiplier: 2.0,
        chapterAmounts: { normal: 40, focus: 60, large: 80 },
        fullClearAmount: 150,
    },
};

export const CHAPTER_TIER_LABELS: Record<SyllabusChapterTier, string> = {
    normal: '常规章',
    focus: '重点章',
    large: '大章',
};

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
 * 单章 3 档分档规则（大章优先于重点章，重点章优先于常规章）：
 * - 大章 (large): 编程实操 targetCount >= 20 或 理论专题 targetCount >= 12
 * - 重点章 (focus): isHotspot || isFocused
 * - 常规章 (normal): 其余
 */
export function classifyChapterTier(chapter: {
    kind: 'code' | 'theory';
    targetCount: number;
    isHotspot?: boolean;
    isFocused?: boolean;
}): SyllabusChapterTier {
    const target = Number(chapter.targetCount) || 0;
    if ((chapter.kind === 'code' && target >= 20) || (chapter.kind === 'theory' && target >= 12)) {
        return 'large';
    }
    if (chapter.isHotspot || chapter.isFocused) {
        return 'focus';
    }
    return 'normal';
}

/** 解析全考纲 100% 通关对应的级别专属限定称号 ID */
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

export function buildChapterClaimKey(chapterKey: string): string {
    return `ch:${String(chapterKey || '').trim()}`;
}

export function buildFullClearClaimKey(plan: SyllabusPlanDescriptor | null | undefined): string {
    const lang = String(plan?.language || 'cpp').trim().toLowerCase() || 'cpp';
    const track = String(plan?.examTrack || 'CUSTOM').trim().toUpperCase() || 'CUSTOM';
    const level = String(plan?.examLevel || 'custom').trim().toLowerCase() || 'custom';
    return `all:${lang}:${track}:${level}`;
}

export interface ChapterRewardView {
    chapterKey: string;
    chapterName: string;
    claimKey: string;
    tier: SyllabusChapterTier;
    tierLabel: string;
    amount: number;
    eligible: boolean;
    claimed: boolean;
    claimable: boolean;
}

export interface FullClearRewardView {
    claimKey: string;
    amount: number;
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
    fullClear: FullClearRewardView;
}

export function evaluateSyllabusRewards(input: {
    plan: Pick<StudyPlanView, 'language' | 'examTrack' | 'examLevel' | 'badgeText'> | SyllabusPlanDescriptor | null | undefined;
    chapters: readonly Pick<SyllabusChapterRow, 'key' | 'name' | 'kind' | 'targetCount' | 'isHotspot' | 'isFocused' | 'status'>[];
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
        const amount = band.chapterAmounts[tier];
        const claimKey = buildChapterClaimKey(ch.key);
        const eligible = ch.status === 'solid';
        const claimed = claimedSet.has(claimKey);
        const claimable = eligible && !claimed;

        if (eligible) solidCount += 1;
        if (claimed) {
            claimedChapterCount += 1;
            earnedDiamonds += amount;
        }
        if (claimable) {
            claimableChapterCount += 1;
            claimableDiamonds += amount;
        }
        totalPossibleDiamonds += amount;

        byChapterKey[ch.key] = {
            chapterKey: ch.key,
            chapterName: ch.name,
            claimKey,
            tier,
            tierLabel: CHAPTER_TIER_LABELS[tier],
            amount,
            eligible,
            claimed,
            claimable,
        };
    }

    const totalChapters = chapters.length;
    const fullClearKey = buildFullClearClaimKey(input.plan);
    const fullClearTitleId = resolveFullClearTitleId(input.plan);
    const titleMeta = getTitleById(fullClearTitleId);
    const fullEligible = totalChapters > 0 && solidCount === totalChapters;
    const fullClaimed = claimedSet.has(fullClearKey);
    const fullClaimable = fullEligible && !fullClaimed;

    if (totalChapters > 0) {
        totalPossibleDiamonds += band.fullClearAmount;
        if (fullClaimed) earnedDiamonds += band.fullClearAmount;
        if (fullClaimable) claimableDiamonds += band.fullClearAmount;
    }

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
        fullClear: {
            claimKey: fullClearKey,
            amount: band.fullClearAmount,
            titleId: fullClearTitleId,
            titleName: titleMeta?.name || '考纲全通大师',
            titleIcon: titleMeta?.icon || '💎',
            titleRarity: titleMeta?.rarity || 'SR',
            titleBgStyle: titleMeta?.bgStyle || 'linear-gradient(135deg,#6d28d9,#9333ea 60%,#c084fc)',
            titleTextColor: titleMeta?.textColor || '#faf5ff',
            titleBorderColor: titleMeta?.borderColor || '#e9d5ff',
            eligible: fullEligible,
            claimed: fullClaimed,
            claimable: fullClaimable,
        },
    };
}
