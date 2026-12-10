export type DiamondTierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'star' | 'king';
export type DiamondDropBand = 'basic' | 'medium' | 'hard';
export type ItemRarity = 'N' | 'R' | 'SR' | 'SSR';
export type CatalogItemKind = 'frame' | 'title' | 'card' | 'banner';
export type DiamondProblemSource = 'code' | 'objective' | 'scratch';
export type DiamondGameId = 'box' | 'memory' | 'mines' | 'game2048' | 'snake' | 'pathfinder';
export type QuarterMedalTier = 'gold' | 'diamond' | 'star' | 'king' | 'legendary';
export type MemoryGrade = 'S' | 'A' | 'B';

export const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Shanghai (UTC+8)
export const SOFT_INHERIT_POINTS = 50;
export const KING_STAR_STEP = 60;

export const BOX_SINGLE_COST = 15;
export const BOX_FIVE_COST = 70;
export const BOX_PITY_THRESHOLD = 10;

export const MEMORY_TICKET_COST = 15;
export const MEMORY_GRID_SIZE = 16;
export const MEMORY_PAIR_COUNT = 8;

export const MINES_TICKET_COST = 20;
export const MINES_GRID_SIZE = 25;
export const MINES_BOMB_COUNT = 4;
export const MINES_BOMB_CONSOLATION = 3;
export const MINES_TREASURE_BONUS = 12;
export const MINES_MULTIPLIERS = [0.3, 0.5, 0.75, 1.05, 1.4, 1.8, 2.3, 3.0] as const;

export const RECORD_PRETEST_HEX = '000000000000000000000000';
export const RECORD_GENERATE_HEX = '000000000000000000000001';

export const DUPLICATE_REFUND: Record<ItemRarity, number> = {
    N: 5,
    R: 10,
    SR: 20,
    SSR: 40,
};

export const RARITY_ORDER: Record<ItemRarity, number> = {
    N: 0,
    R: 1,
    SR: 2,
    SSR: 3,
};

export const RARITY_LABELS: Record<ItemRarity, string> = {
    N: '普通',
    R: '稀有',
    SR: '史诗',
    SSR: '传说',
};

export interface DiamondTierDef {
    id: DiamondTierId;
    name: string;
    shortName: string;
    order: number;
    minPoints: number;
    maxPoints: number | null;
    promoteBonus: number;
    settleBonus: number;
    softInheritPoints: number;
    color: string;
    accentColor: string;
    bgGradient: string;
    unlockGameId: string;
    unlockLabel: string;
    approxProblems: string;
}

export const DIAMOND_TIERS: readonly DiamondTierDef[] = [
    {
        id: 'bronze',
        name: '倔强青铜',
        shortName: '青铜',
        order: 0,
        minPoints: 0,
        maxPoints: 49,
        promoteBonus: 0,
        settleBonus: 0,
        softInheritPoints: 0,
        color: '#b45309',
        accentColor: '#f59e0b',
        bgGradient: 'linear-gradient(135deg, #92400e 0%, #d97706 100%)',
        unlockGameId: 'box',
        unlockLabel: '解锁①紫钻盲盒',
        approxProblems: '起步',
    },
    {
        id: 'silver',
        name: '秩序白银',
        shortName: '白银',
        order: 1,
        minPoints: 50,
        maxPoints: 119,
        promoteBonus: 15,
        settleBonus: 5,
        softInheritPoints: 0,
        color: '#64748b',
        accentColor: '#cbd5e1',
        bgGradient: 'linear-gradient(135deg, #475569 0%, #94a3b8 100%)',
        unlockGameId: 'memory',
        unlockLabel: '解锁②算法记忆翻牌',
        approxProblems: '~5题',
    },
    {
        id: 'gold',
        name: '荣耀黄金',
        shortName: '黄金',
        order: 2,
        minPoints: 120,
        maxPoints: 219,
        promoteBonus: 25,
        settleBonus: 12,
        softInheritPoints: 0,
        color: '#ca8a04',
        accentColor: '#fde047',
        bgGradient: 'linear-gradient(135deg, #a16207 0%, #eab308 100%)',
        unlockGameId: 'mines',
        unlockLabel: '解锁③地牢扫雷寻宝',
        approxProblems: '~12题',
    },
    {
        id: 'platinum',
        name: '尊贵铂金',
        shortName: '铂金',
        order: 3,
        minPoints: 220,
        maxPoints: 349,
        promoteBonus: 35,
        settleBonus: 20,
        softInheritPoints: 0,
        color: '#0891b2',
        accentColor: '#67e8f9',
        bgGradient: 'linear-gradient(135deg, #0e7490 0%, #06b6d4 100%)',
        unlockGameId: 'game2048',
        unlockLabel: '解锁④合成大紫钻 2048',
        approxProblems: '~22题',
    },
    {
        id: 'diamond',
        name: '永恒钻石',
        shortName: '钻石',
        order: 4,
        minPoints: 350,
        maxPoints: 499,
        promoteBonus: 50,
        settleBonus: 35,
        softInheritPoints: SOFT_INHERIT_POINTS,
        color: '#7c3aed',
        accentColor: '#c084fc',
        bgGradient: 'linear-gradient(135deg, #6d28d9 0%, #a855f7 100%)',
        unlockGameId: 'snake',
        unlockLabel: '解锁⑤迷宫贪吃蛇 + 下月软继承',
        approxProblems: '~35题',
    },
    {
        id: 'star',
        name: '至尊星耀',
        shortName: '星耀',
        order: 5,
        minPoints: 500,
        maxPoints: 649,
        promoteBonus: 70,
        settleBonus: 50,
        softInheritPoints: SOFT_INHERIT_POINTS,
        color: '#db2777',
        accentColor: '#f472b6',
        bgGradient: 'linear-gradient(135deg, #9333ea 0%, #ec4899 100%)',
        unlockGameId: 'pathfinder',
        unlockLabel: '解锁⑥代码指令寻路 + 星耀动态池',
        approxProblems: '~50题',
    },
    {
        id: 'king',
        name: '最强王者',
        shortName: '王者',
        order: 6,
        minPoints: 650,
        maxPoints: null,
        promoteBonus: 100,
        settleBonus: 80,
        softInheritPoints: SOFT_INHERIT_POINTS,
        color: '#d97706',
        accentColor: '#fbbf24',
        bgGradient: 'linear-gradient(135deg, #7e22ce 0%, #d97706 55%, #fbbf24 100%)',
        unlockGameId: 'king_pool',
        unlockLabel: '王者印记 + 传说池 + 王者星',
        approxProblems: '~65题',
    },
] as const;

export const DIAMOND_TIER_MAP: Record<DiamondTierId, DiamondTierDef> = Object.fromEntries(
    DIAMOND_TIERS.map((t) => [t.id, t]),
) as Record<DiamondTierId, DiamondTierDef>;

export interface TierSnapshot {
    tierId: DiamondTierId;
    tierName: string;
    shortName: string;
    subTier: string;
    fullName: string;
    order: number;
    color: string;
    accentColor: string;
    bgGradient: string;
    minPoints: number;
    maxPoints: number | null;
    seasonPoints: number;
    nextTierId: DiamondTierId | null;
    nextTierName: string | null;
    nextTierPoints: number | null;
    pointsToNext: number;
    progressPercent: number;
    kingStars: number;
    softInheritEligible: boolean;
    unlockGameId: string;
    unlockLabel: string;
}

export interface MilestoneDef {
    id: 'm50' | 'm150' | 'm350' | 'm650';
    points: number;
    title: string;
    diamonds: number;
    minCardRarity: ItemRarity | null;
    rewardText: string;
}

export const MONTHLY_MILESTONES: readonly MilestoneDef[] = [
    {
        id: 'm50',
        points: 50,
        title: '白银启程礼箱',
        diamonds: 10,
        minCardRarity: null,
        rewardText: '+10 紫钻',
    },
    {
        id: 'm150',
        points: 150,
        title: '黄金冲刺礼箱',
        diamonds: 20,
        minCardRarity: null,
        rewardText: '+20 紫钻',
    },
    {
        id: 'm350',
        points: 350,
        title: '钻石珍藏礼箱',
        diamonds: 35,
        minCardRarity: 'R',
        rewardText: '+35 紫钻 + 随机 R+ 闪卡',
    },
    {
        id: 'm650',
        points: 650,
        title: '王者至尊礼箱',
        diamonds: 60,
        minCardRarity: 'SR',
        rewardText: '+60 紫钻 + 随机 SR+ 闪卡',
    },
] as const;

export interface DiamondGameMeta {
    id: DiamondGameId;
    name: string;
    subtitle: string;
    description: string;
    minTierId: DiamondTierId;
    minTierName: string;
    minTierPoints: number;
    ticketCost: number;
    multiCost?: number;
    phase: 1 | 2;
    active: boolean;
    badgeText: string;
    iconType: 'box' | 'memory' | 'mines' | 'game2048' | 'snake' | 'pathfinder';
}

export const DIAMOND_GAMES: readonly DiamondGameMeta[] = [
    {
        id: 'box',
        name: '紫钻盲盒',
        subtitle: '十连保底 · 炫彩装扮与萌宠闪卡',
        description: '开启紫晶盲盒赢取原创头像框、个性称号、算法闪卡与课堂特权券，每 10 抽必出 R+ 稀有，高段位扩大史诗/传说池！',
        minTierId: 'bronze',
        minTierName: '倔强青铜',
        minTierPoints: 0,
        ticketCost: BOX_SINGLE_COST,
        multiCost: BOX_FIVE_COST,
        phase: 1,
        active: true,
        badgeText: '一期首发 · 青铜解锁',
        iconType: 'box',
    },
    {
        id: 'memory',
        name: '算法记忆翻牌',
        subtitle: '4×4 烧脑配对 · 步数评级赢宝箱',
        description: '8 对信息学与编程萌宠卡牌服务端随机洗牌，≤12 步斩获 S 级宝箱返还 12 钻 + 稀有卡，锻炼专注力与瞬间记忆！',
        minTierId: 'silver',
        minTierName: '秩序白银',
        minTierPoints: 50,
        ticketCost: MEMORY_TICKET_COST,
        phase: 1,
        active: true,
        badgeText: '一期首发 · 白银解锁',
        iconType: 'memory',
    },
    {
        id: 'mines',
        name: '地牢扫雷寻宝',
        subtitle: '5×5 紫晶矿洞 · 倍率飙升见好就收',
        description: '矿洞暗藏 4 颗炸弹与 1 个神秘珍宝盒，每挖开安全格倍率节节攀升（最高 3.0x+），随时撤离稳稳带走奖励！',
        minTierId: 'gold',
        minTierName: '荣耀黄金',
        minTierPoints: 120,
        ticketCost: MINES_TICKET_COST,
        phase: 1,
        active: true,
        badgeText: '一期首发 · 黄金解锁',
        iconType: 'mines',
    },
    {
        id: 'game2048',
        name: '合成大紫钻 2048',
        subtitle: '4×4 紫晶进化 · 冲刺王者神钻',
        description: '滑动合并原石、水晶、紫晶直至合成 2048 王者神钻，按最高合成阶梯解锁丰厚返钻与限定收藏。',
        minTierId: 'platinum',
        minTierName: '尊贵铂金',
        minTierPoints: 220,
        ticketCost: 20,
        phase: 2,
        active: true,
        badgeText: '二期上线 · 铂金解锁',
        iconType: 'game2048',
    },
    {
        id: 'snake',
        name: '迷宫贪吃蛇·宝库',
        subtitle: '90秒极限寻宝 · 收集紫钻与钥匙',
        description: '操控霓虹小蛇穿梭算法迷宫吞吃紫钻与宝箱钥匙、灵巧避开陷阱墙，凭积分与钥匙数开启史诗宝库。',
        minTierId: 'diamond',
        minTierName: '永恒钻石',
        minTierPoints: 350,
        ticketCost: 25,
        phase: 2,
        active: true,
        badgeText: '二期上线 · 钻石解锁',
        iconType: 'snake',
    },
    {
        id: 'pathfinder',
        name: '代码指令寻路',
        subtitle: '指令块编程 · 最短路极速挑战',
        description: '用前进、转向与循环积木编排机器人走最短路径收集紫钻并躲避激光，王者段位开放专属极速高难图！',
        minTierId: 'star',
        minTierName: '至尊星耀',
        minTierPoints: 500,
        ticketCost: 25,
        phase: 2,
        active: true,
        badgeText: '二期上线 · 星耀解锁',
        iconType: 'pathfinder',
    },
] as const;

export interface DiamondDropRange {
    min: number;
    max: number;
}

export interface DiamondFocusLock {
    enabled: boolean;
    until: Date | null;
    reason: string;
    updatedBy: number;
    updatedByName: string;
    updatedAt: Date | null;
}

export interface DiamondVoucherTemplate {
    id: string;
    title: string;
    description: string;
    rarity: ItemRarity;
    enabled: boolean;
    stock: number; // -1 means unlimited
    issuedCount: number;
    dropWeight: number;
}

export interface CardShopLinkConfig {
    enabled: boolean;
    tier18Id: string;
    tier26Id: string;
    cycleCooldownDays: number;
}

export interface DiamondBoxConfig {
    /** R+ 小保底抽数（默认 10 抽，范围 3~30） */
    rPityThreshold: number;
    /** SSR 大保底抽数（0 表示关闭；开启范围 10~500） */
    ssrPityThreshold: number;
    /** 青铜~铂金段位 SSR 爆率百分比（默认 1.5%） */
    ssrRateBase: number;
    /** 永恒钻石段位 SSR 爆率百分比（默认 2.5%） */
    ssrRateDiamond: number;
    /** 至尊星耀段位 SSR 爆率百分比（默认 3.5%） */
    ssrRateStar: number;
    /** 最强王者段位 SSR 爆率百分比（默认 4.0%） */
    ssrRateKing: number;
}

export interface StudyRewardsConfig {
    /** 每日签到 · 大吉基础紫钻（默认 2） */
    checkinGreatBase: number;
    /** 每日签到 · 普通/凶签基础紫钻（默认 1） */
    checkinNormalBase: number;
    /** 每日签到 · 吉签当日首 AC 额外紫钻（默认 2） */
    checkinGoodAcBonus: number;
    /** 每日签到 · 凶签当日首 AC 逆天改命紫钻（默认 4） */
    checkinBadAcBonus: number;
    /** 周学习连胜 · 连续 1 周紫钻（默认 6） */
    streakWeek1: number;
    /** 周学习连胜 · 连续 2~3 周紫钻（默认 10） */
    streakWeek2to3: number;
    /** 周学习连胜 · 连续 4~7 周紫钻（默认 15） */
    streakWeek4to7: number;
    /** 周学习连胜 · 连续 8 周及以上紫钻（默认 20） */
    streakWeek8Plus: number;
    /** 本周闯关主线 · 4 关全通额外紫钻（默认 35） */
    weeklyQuestReward: number;
}

export const DEFAULT_STUDY_REWARDS: StudyRewardsConfig = {
    checkinGreatBase: 2,
    checkinNormalBase: 1,
    checkinGoodAcBonus: 2,
    checkinBadAcBonus: 4,
    streakWeek1: 6,
    streakWeek2to3: 10,
    streakWeek4to7: 15,
    streakWeek8Plus: 20,
    weeklyQuestReward: 35,
};

export interface DiamondBonusEventConfig {
    id: string;
    enabled: boolean;
    title: string;
    subtitle: string;
    startAt: Date | null;
    endAt: Date | null;
    /** 预热提前小时数（0=不预热，默认 24，范围 0~72） */
    preheatHours: number;
    /** 掉落倍率（中等/难题主倍率，默认 2，范围 1~5） */
    dropMultiplier: number;
    /** 入门题（难度 1~2）独立掉落倍率（防刷水题，默认 2，范围 1~5） */
    basicDropMultiplier: number;
    /** 暴击率倍率（默认 2，范围 1~5；有效暴击率安全封顶 50%） */
    critMultiplier: number;
    /** 活动期间每日首 AC 掉钻上限覆盖（null=沿用基础配置，0=不限，1~200=临时上限） */
    dailyFirstAcLimitOverride: number | null;
    updatedBy: number;
    updatedByName: string;
    updatedAt: Date | null;
}

export type BonusEventPhase = 'none' | 'scheduled' | 'preheat' | 'active' | 'ended';

export interface BonusEventStatusView {
    phase: BonusEventPhase;
    active: boolean;
    visibleInNav: boolean;
    id: string;
    title: string;
    subtitle: string;
    dropMultiplier: number;
    basicDropMultiplier: number;
    critMultiplier: number;
    baseCritPercent: number;
    effectiveCritPercent: number;
    baseDailyFirstAcLimit: number;
    effectiveDailyFirstAcLimit: number;
    dailyLimitBoosted: boolean;
    startAtMs: number;
    endAtMs: number;
    serverNowMs: number;
    startAtText: string;
    endAtText: string;
    preheatHours: number;
    isLastThreeHours: boolean;
}

export const BONUS_EVENT_MAX_CRIT_RATE = 0.5;

export interface DiamondConfig {
    enabled: boolean;
    dailyGameLimit: number;
    /** 每日首 AC 掉钻题数上限（0 表示不限，默认 15 题/天） */
    dailyFirstAcLimit: number;
    critRate: number;
    dropRanges: {
        basic: DiamondDropRange;
        medium: DiamondDropRange;
        hard: DiamondDropRange;
    };
    boxConfig: DiamondBoxConfig;
    cardShopLink: CardShopLinkConfig;
    studyRewards: StudyRewardsConfig;
    bonusEvent: DiamondBonusEventConfig;
    globalFocusLock: DiamondFocusLock;
    groupFocusLocks: Record<string, DiamondFocusLock>;
    voucherTemplates: DiamondVoucherTemplate[];
}

export interface FlashcardSeriesRewardDef {
    id: string;
    category: 'cpp' | 'python' | 'scratch' | 'algo';
    label: string;
    diamonds: number;
}

export const FLASHCARD_SERIES_REWARDS: readonly FlashcardSeriesRewardDef[] = [
    { id: 'series_cpp', category: 'cpp', label: '萌宠伙伴全集', diamonds: 50 },
    { id: 'series_python', category: 'python', label: '思维机关全集', diamonds: 50 },
    { id: 'series_scratch', category: 'scratch', label: '创意积木全集', diamonds: 50 },
    { id: 'series_algo', category: 'algo', label: '经典算法全集', diamonds: 60 },
];

export interface FlashcardShopGoalDef {
    id: 'card_shop_18' | 'card_shop_26';
    requiredCount: number;
    title: string;
    subtitle: string;
    configField: 'tier18Id' | 'tier26Id';
    defaultTierId: string;
}

export const FLASHCARD_SHOP_GOALS: readonly FlashcardShopGoalDef[] = [
    {
        id: 'card_shop_18',
        requiredCount: 16,
        title: '闪卡达人 · 闪卡小礼',
        subtitle: '本轮点亮 16 张闪卡，免费解锁 1 次神秘商店闪卡小礼资格',
        configField: 'tier18Id',
        defaultTierId: 'tier-card-18',
    },
    {
        id: 'card_shop_26',
        requiredCount: 26,
        title: '全图鉴大师 · 闪卡精选',
        subtitle: '本轮集齐全部 26 张闪卡，免费解锁 1 次神秘商店闪卡精选资格',
        configField: 'tier26Id',
        defaultTierId: 'tier-card-26',
    },
];

export interface FocusLockStatus {
    locked: boolean;
    scope: 'global' | 'group' | null;
    groupName: string;
    reason: string;
    until: Date | null;
    untilText: string;
}

export interface QuarterInfo {
    quarterKey: string;
    label: string;
    seasonName: '春' | '暑' | '秋' | '冬';
    months: [string, string, string];
    isLastMonthOfQuarter: boolean;
}

export interface QuarterMedalRecord {
    quarterKey: string;
    medalId: string;
    label: string;
    tier: QuarterMedalTier;
    bonusDiamonds: number;
    awardedAt: Date;
}

export interface SeasonHistoryEntry {
    seasonKey: string;
    seasonPoints: number;
    tierId: DiamondTierId;
    tierName: string;
    kingStars: number;
    settleBonus: number;
    settledAt: Date;
}

export interface MemoryRewardSpec {
    grade: MemoryGrade;
    label: string;
    refundDiamonds: number;
    minRarity: ItemRarity;
    maxRarity: ItemRarity;
}

export interface ProblemDropClassifierInput {
    source?: DiamondProblemSource;
    pdoc?: {
        pid?: string | number | null;
        difficulty?: unknown;
        tag?: unknown;
        config?: unknown;
    } | null;
    questionCount?: number;
}

const SEASON_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const SCRATCH_TAG_RE = /^(?:scratch|scratch作品题|图形化)$/i;
const SCRATCH_PID_RE = /^(?:SCPROG|SCWORK)/i;

export function parseSeasonKey(seasonKey: string): { year: number; month: number } {
    const m = SEASON_KEY_RE.exec(String(seasonKey || '').trim());
    if (!m) throw new Error(`Invalid seasonKey: ${seasonKey}`);
    return { year: Number(m[1]), month: Number(m[2]) };
}

export function formatSeasonKey(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
}

export function getSeasonKey(now: Date | number = Date.now()): string {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const d = new Date(ms + TZ_OFFSET_MS);
    return formatSeasonKey(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

export function getPreviousSeasonKey(seasonKey: string): string {
    const { year, month } = parseSeasonKey(seasonKey);
    return month === 1 ? formatSeasonKey(year - 1, 12) : formatSeasonKey(year, month - 1);
}

export function getNextSeasonKey(seasonKey: string): string {
    const { year, month } = parseSeasonKey(seasonKey);
    return month === 12 ? formatSeasonKey(year + 1, 1) : formatSeasonKey(year, month + 1);
}

export function compareSeasonKeys(a: string, b: string): number {
    if (a === b) return 0;
    return a < b ? -1 : 1;
}

export function getDayKey(now: Date | number = Date.now()): string {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const d = new Date(ms + TZ_OFFSET_MS);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

/** 返回 Asia/Shanghai (UTC+8) 当日 00:00:00 对应的 UTC Date */
export function getShanghaiDayStartUtc(now: Date | number = Date.now()): Date {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const dayMs = 24 * 60 * 60 * 1000;
    const shiftedDayStart = Math.floor((ms + TZ_OFFSET_MS) / dayMs) * dayMs;
    return new Date(shiftedDayStart - TZ_OFFSET_MS);
}

export function getSeasonLabel(seasonKey: string): string {
    const { year, month } = parseSeasonKey(seasonKey);
    return `${year}年${month}月赛季`;
}

export function formatDateTimeCN(date: Date | string | number | null | undefined): string {
    if (date === null || date === undefined) return '';
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const shifted = new Date(d.getTime() + TZ_OFFSET_MS);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function formatDateTimeInputCN(date: Date | string | number | null | undefined): string {
    const cn = formatDateTimeCN(date);
    return cn ? cn.replace(' ', 'T') : '';
}

/** 解析管理台 datetime-local 输入（无时区后缀时固定按 Asia/Shanghai UTC+8 解析） */
export function parseShanghaiDateTimeInput(raw: unknown): Date | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
    if (typeof raw === 'number') {
        const d = new Date(raw);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    const str = String(raw).trim();
    if (!str) return null;
    const localMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(str);
    if (localMatch) {
        const y = Number(localMatch[1]);
        const mo = Number(localMatch[2]);
        const da = Number(localMatch[3]);
        const hh = Number(localMatch[4]);
        const mm = Number(localMatch[5]);
        const ss = Number(localMatch[6] || 0);
        const utcMs = Date.UTC(y, mo - 1, da, hh, mm, ss) - TZ_OFFSET_MS;
        const d = new Date(utcMs);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 季度定义：春(3-5) / 暑(6-8) / 秋(9-11) / 冬(12-2，归属 12 月所在年份，例如 2026-12/2027-01/2027-02 为 2026-winter)。
 */
export function getQuarterInfo(seasonKey: string): QuarterInfo {
    const { year, month } = parseSeasonKey(seasonKey);
    if (month >= 3 && month <= 5) {
        return {
            quarterKey: `${year}-spring`,
            label: `${year}春季荣誉`,
            seasonName: '春',
            months: [formatSeasonKey(year, 3), formatSeasonKey(year, 4), formatSeasonKey(year, 5)],
            isLastMonthOfQuarter: month === 5,
        };
    }
    if (month >= 6 && month <= 8) {
        return {
            quarterKey: `${year}-summer`,
            label: `${year}暑期荣誉`,
            seasonName: '暑',
            months: [formatSeasonKey(year, 6), formatSeasonKey(year, 7), formatSeasonKey(year, 8)],
            isLastMonthOfQuarter: month === 8,
        };
    }
    if (month >= 9 && month <= 11) {
        return {
            quarterKey: `${year}-autumn`,
            label: `${year}秋季荣誉`,
            seasonName: '秋',
            months: [formatSeasonKey(year, 9), formatSeasonKey(year, 10), formatSeasonKey(year, 11)],
            isLastMonthOfQuarter: month === 11,
        };
    }
    const winterYear = month === 12 ? year : year - 1;
    return {
        quarterKey: `${winterYear}-winter`,
        label: `${winterYear}冬季荣誉`,
        seasonName: '冬',
        months: [
            formatSeasonKey(winterYear, 12),
            formatSeasonKey(winterYear + 1, 1),
            formatSeasonKey(winterYear + 1, 2),
        ],
        isLastMonthOfQuarter: month === 2,
    };
}

/**
 * 列出从 `fromSeasonKey` 跨到 `toSeasonKey`（不含 `toSeasonKey`）之间所有刚结束的完整季度。
 */
export function listCompletedQuartersBetween(fromSeasonKey: string, toSeasonKey: string): QuarterInfo[] {
    if (compareSeasonKeys(fromSeasonKey, toSeasonKey) >= 0) return [];
    const seen = new Set<string>();
    const out: QuarterInfo[] = [];
    let cur = fromSeasonKey;
    let guard = 0;
    while (compareSeasonKeys(cur, toSeasonKey) < 0 && guard < 120) {
        const q = getQuarterInfo(cur);
        // 季度最后一月严格早于目标新赛季，说明该季度已完全结束
        if (compareSeasonKeys(q.months[2], toSeasonKey) < 0 && !seen.has(q.quarterKey)) {
            seen.add(q.quarterKey);
            out.push(q);
        }
        cur = getNextSeasonKey(cur);
        guard += 1;
    }
    return out;
}

export function evaluateQuarterHonor(
    quarter: QuarterInfo,
    histories: readonly SeasonHistoryEntry[],
): Omit<QuarterMedalRecord, 'awardedAt'> | null {
    const monthSet = new Set<string>(quarter.months);
    const inQuarter = histories.filter((h) => monthSet.has(h.seasonKey));
    if (!inQuarter.length) return null;

    let kingCount = 0;
    let maxOrder = -1;
    for (const h of inQuarter) {
        const def = DIAMOND_TIER_MAP[h.tierId];
        if (!def) continue;
        if (def.order > maxOrder) maxOrder = def.order;
        if (h.tierId === 'king') kingCount += 1;
    }

    if (kingCount >= 2) {
        return {
            quarterKey: quarter.quarterKey,
            medalId: `qmedal_${quarter.quarterKey}_legendary`,
            label: `${quarter.label}·传奇王者勋章`,
            tier: 'legendary',
            bonusDiamonds: 180,
        };
    }
    if (kingCount >= 1) {
        return {
            quarterKey: quarter.quarterKey,
            medalId: `qmedal_${quarter.quarterKey}_king`,
            label: `${quarter.label}·荣耀王者勋章`,
            tier: 'king',
            bonusDiamonds: 120,
        };
    }
    if (maxOrder >= DIAMOND_TIER_MAP.star.order) {
        return {
            quarterKey: quarter.quarterKey,
            medalId: `qmedal_${quarter.quarterKey}_star`,
            label: `${quarter.label}·璀璨星耀勋章`,
            tier: 'star',
            bonusDiamonds: 80,
        };
    }
    if (maxOrder >= DIAMOND_TIER_MAP.diamond.order) {
        return {
            quarterKey: quarter.quarterKey,
            medalId: `qmedal_${quarter.quarterKey}_diamond`,
            label: `${quarter.label}·永恒钻石勋章`,
            tier: 'diamond',
            bonusDiamonds: 50,
        };
    }
    if (maxOrder >= DIAMOND_TIER_MAP.gold.order) {
        return {
            quarterKey: quarter.quarterKey,
            medalId: `qmedal_${quarter.quarterKey}_gold`,
            label: `${quarter.label}·黄金先锋勋章`,
            tier: 'gold',
            bonusDiamonds: 25,
        };
    }
    return null;
}

export function getTierDef(tierId: DiamondTierId): DiamondTierDef {
    return DIAMOND_TIER_MAP[tierId] || DIAMOND_TIERS[0];
}

export function isTierAtLeast(currentTierId: DiamondTierId, requiredTierId: DiamondTierId): boolean {
    return getTierDef(currentTierId).order >= getTierDef(requiredTierId).order;
}

export function getSoftInheritPoints(tierId: DiamondTierId): number {
    return getTierDef(tierId).softInheritPoints;
}

export function getTierByPoints(rawPoints: number): TierSnapshot {
    const seasonPoints = Math.max(0, Math.floor(Number(rawPoints) || 0));
    let def: DiamondTierDef = DIAMOND_TIERS[0];
    for (const candidate of DIAMOND_TIERS) {
        if (seasonPoints >= candidate.minPoints) def = candidate;
    }

    const nextDef = def.order + 1 < DIAMOND_TIERS.length ? DIAMOND_TIERS[def.order + 1] : null;
    if (!nextDef) {
        // 最强王者：650 起，每 +60 分加 1 颗王者星
        const extra = seasonPoints - def.minPoints;
        const kingStars = Math.floor(extra / KING_STAR_STEP);
        const intoStar = extra % KING_STAR_STEP;
        const nextStarPoints = def.minPoints + (kingStars + 1) * KING_STAR_STEP;
        const subTier = kingStars > 0 ? `${kingStars}★` : '王者';
        const fullName = kingStars > 0 ? `${def.name} ${kingStars}★` : def.name;
        return {
            tierId: def.id,
            tierName: def.name,
            shortName: def.shortName,
            subTier,
            fullName,
            order: def.order,
            color: def.color,
            accentColor: def.accentColor,
            bgGradient: def.bgGradient,
            minPoints: def.minPoints,
            maxPoints: null,
            seasonPoints,
            nextTierId: null,
            nextTierName: `王者 ${kingStars + 1}★`,
            nextTierPoints: nextStarPoints,
            pointsToNext: Math.max(0, nextStarPoints - seasonPoints),
            progressPercent: Math.min(100, Math.round((intoStar / KING_STAR_STEP) * 100)),
            kingStars,
            softInheritEligible: true,
            unlockGameId: def.unlockGameId,
            unlockLabel: def.unlockLabel,
        };
    }

    const span = nextDef.minPoints - def.minPoints;
    const offset = seasonPoints - def.minPoints;
    const subTier = offset < span / 3 ? 'III' : (offset < (2 * span) / 3 ? 'II' : 'I');
    const progressPercent = Math.min(100, Math.max(0, Math.round((offset / span) * 100)));
    return {
        tierId: def.id,
        tierName: def.name,
        shortName: def.shortName,
        subTier,
        fullName: `${def.name} ${subTier}`,
        order: def.order,
        color: def.color,
        accentColor: def.accentColor,
        bgGradient: def.bgGradient,
        minPoints: def.minPoints,
        maxPoints: def.maxPoints,
        seasonPoints,
        nextTierId: nextDef.id,
        nextTierName: nextDef.name,
        nextTierPoints: nextDef.minPoints,
        pointsToNext: Math.max(0, nextDef.minPoints - seasonPoints),
        progressPercent,
        kingStars: 0,
        softInheritEligible: def.softInheritPoints > 0,
        unlockGameId: def.unlockGameId,
        unlockLabel: def.unlockLabel,
    };
}

export function getCrossedTierPromotions(
    prevPoints: number,
    nextPoints: number,
    alreadyPromoted: readonly DiamondTierId[] = [],
): DiamondTierDef[] {
    const prev = Math.max(0, Math.floor(Number(prevPoints) || 0));
    const next = Math.max(0, Math.floor(Number(nextPoints) || 0));
    if (next <= prev) return [];
    const seen = new Set(alreadyPromoted);
    return DIAMOND_TIERS.filter(
        (t) => t.promoteBonus > 0 && t.minPoints > prev && t.minPoints <= next && !seen.has(t.id),
    );
}

export function isPretestOrGenerateContest(contest: unknown): boolean {
    if (!contest) return false;
    const hex = typeof contest === 'string'
        ? contest.trim().toLowerCase()
        : (typeof (contest as any).toHexString === 'function'
            ? String((contest as any).toHexString()).toLowerCase()
            : String(contest).trim().toLowerCase());
    if (!hex) return false;
    return hex === RECORD_PRETEST_HEX
        || hex === RECORD_GENERATE_HEX
        || hex.startsWith('0'.repeat(23));
}

export function isScratchProblemLike(
    pdoc: { pid?: string | number | null; tag?: unknown; config?: unknown } | null | undefined,
): boolean {
    if (!pdoc) return false;
    if (Array.isArray(pdoc.tag)) {
        for (const raw of pdoc.tag) {
            if (typeof raw === 'string' && SCRATCH_TAG_RE.test(raw.trim())) return true;
        }
    }
    const pid = typeof pdoc.pid === 'string' ? pdoc.pid.trim() : '';
    if (pid && SCRATCH_PID_RE.test(pid)) return true;
    const cfg = pdoc.config;
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
        const langs = (cfg as { langs?: unknown }).langs;
        if (Array.isArray(langs) && langs.length > 0) {
            return langs.every((l) => typeof l === 'string' && l.trim().toLowerCase().split('.')[0] === 'scratch');
        }
    }
    return false;
}

/**
 * 轻量解析客观题 config（兼容已解析对象和原始 YAML 字符串，不依赖外部包）。
 */
export function parseObjectiveConfigLite(config: unknown): { isObjective: boolean; questionCount: number } {
    if (!config) return { isObjective: false, questionCount: 0 };
    if (typeof config === 'object' && !Array.isArray(config)) {
        const obj = config as Record<string, unknown>;
        const isObjective = String(obj.type || '').trim().toLowerCase() === 'objective';
        if (!isObjective) return { isObjective: false, questionCount: 0 };
        const answers = obj.answers && typeof obj.answers === 'object' && !Array.isArray(obj.answers)
            ? Object.keys(obj.answers as Record<string, unknown>).length
            : 0;
        return { isObjective: true, questionCount: answers };
    }
    if (typeof config === 'string') {
        if (!/(?:^|\n)\s*type\s*:\s*['"]?objective['"]?\s*(?:#.*)?(?:\n|$)/i.test(config)) {
            return { isObjective: false, questionCount: 0 };
        }
        // 统计 answers: 块下缩进第一层的题号键数量
        const lines = config.split(/\r?\n/);
        let inAnswers = false;
        let baseIndent = -1;
        let childIndent = -1;
        let count = 0;
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const indent = line.length - line.trimStart().length;
            if (!inAnswers) {
                if (/^answers\s*:/.test(trimmed)) {
                    inAnswers = true;
                    baseIndent = indent;
                }
                continue;
            }
            if (indent <= baseIndent) break;
            if (childIndent === -1) childIndent = indent;
            if (indent === childIndent && /^['"]?[0-9A-Za-z_-]+['"]?\s*:/.test(trimmed)) {
                count += 1;
            }
        }
        return { isObjective: true, questionCount: count };
    }
    return { isObjective: false, questionCount: 0 };
}

export function classifyProblemDropBand(input: ProblemDropClassifierInput): DiamondDropBand {
    if (input.source === 'scratch' || isScratchProblemLike(input.pdoc)) {
        return 'medium';
    }
    const objInfo = parseObjectiveConfigLite(input.pdoc?.config);
    if (input.source === 'objective' || objInfo.isObjective) {
        const qCount = typeof input.questionCount === 'number' && input.questionCount > 0
            ? input.questionCount
            : objInfo.questionCount;
        return qCount > 10 ? 'medium' : 'basic';
    }
    const diff = Number(input.pdoc?.difficulty);
    if (Number.isFinite(diff) && diff >= 5) return 'hard';
    if (Number.isFinite(diff) && diff >= 3) return 'medium';
    return 'basic';
}

export function rollFirstAcDrop(
    band: DiamondDropBand,
    config: Pick<DiamondConfig, 'dropRanges' | 'critRate'>,
    rng: () => number = Math.random,
): { band: DiamondDropBand; baseAmount: number; isCrit: boolean; amount: number } {
    const range = config.dropRanges[band] || getDefaultDiamondConfig().dropRanges[band];
    const min = Math.max(1, Math.floor(range.min));
    const max = Math.max(min, Math.floor(range.max));
    const r1 = Math.min(0.999999999, Math.max(0, rng()));
    const baseAmount = min + Math.floor(r1 * (max - min + 1));
    const critRate = Math.min(1, Math.max(0, Number(config.critRate) || 0));
    const isCrit = rng() < critRate;
    const amount = isCrit ? baseAmount * 2 : baseAmount;
    return { band, baseAmount, isCrit, amount };
}

export function emptyFocusLock(): DiamondFocusLock {
    return {
        enabled: false,
        until: null,
        reason: '',
        updatedBy: 0,
        updatedByName: '',
        updatedAt: null,
    };
}

export function emptyBonusEvent(): DiamondBonusEventConfig {
    return {
        id: '',
        enabled: false,
        title: '节日双倍狂欢',
        subtitle: '',
        startAt: null,
        endAt: null,
        preheatHours: 24,
        dropMultiplier: 2,
        basicDropMultiplier: 2,
        critMultiplier: 2,
        dailyFirstAcLimitOverride: null,
        updatedBy: 0,
        updatedByName: '',
        updatedAt: null,
    };
}

export function normalizeBonusEvent(raw: unknown): DiamondBonusEventConfig {
    const def = emptyBonusEvent();
    if (!raw || typeof raw !== 'object') return def;
    const obj = raw as Record<string, unknown>;
    const clampMult = (val: unknown, fallback: number) => {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 1 || n > 5) return fallback;
        return Math.round(n * 10) / 10;
    };
    const rawPreheat = obj.preheatHours === undefined || obj.preheatHours === null || obj.preheatHours === ''
        ? NaN
        : Math.floor(Number(obj.preheatHours));
    const preheatHours = Number.isFinite(rawPreheat) && rawPreheat >= 0 && rawPreheat <= 72
        ? rawPreheat
        : def.preheatHours;
    const dropMultiplier = clampMult(obj.dropMultiplier, def.dropMultiplier);
    const basicDropMultiplier = obj.basicDropMultiplier === undefined || obj.basicDropMultiplier === null || obj.basicDropMultiplier === ''
        ? dropMultiplier
        : clampMult(obj.basicDropMultiplier, dropMultiplier);
    const critMultiplier = clampMult(obj.critMultiplier, def.critMultiplier);
    let dailyFirstAcLimitOverride: number | null = null;
    if (obj.dailyFirstAcLimitOverride !== undefined && obj.dailyFirstAcLimitOverride !== null && obj.dailyFirstAcLimitOverride !== '') {
        const parsed = Math.floor(Number(obj.dailyFirstAcLimitOverride));
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 200) {
            dailyFirstAcLimitOverride = parsed;
        }
    }
    return {
        id: String(obj.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48),
        enabled: Boolean(obj.enabled),
        title: String(obj.title ?? '').trim().slice(0, 40) || def.title,
        subtitle: String(obj.subtitle ?? '').trim().slice(0, 80),
        startAt: parseShanghaiDateTimeInput(obj.startAt),
        endAt: parseShanghaiDateTimeInput(obj.endAt),
        preheatHours,
        dropMultiplier,
        basicDropMultiplier,
        critMultiplier,
        dailyFirstAcLimitOverride,
        updatedBy: Math.max(0, Math.floor(Number(obj.updatedBy) || 0)),
        updatedByName: String(obj.updatedByName ?? '').trim().slice(0, 60),
        updatedAt: parseShanghaiDateTimeInput(obj.updatedAt),
    };
}

export function evaluateBonusEvent(
    config: Pick<DiamondConfig, 'enabled' | 'critRate' | 'dailyFirstAcLimit' | 'bonusEvent'>,
    nowMs = Date.now(),
): BonusEventStatusView {
    const ev = normalizeBonusEvent(config.bonusEvent);
    const baseCritRate = Math.min(1, Math.max(0, Number(config.critRate) || 0));
    const baseCritPercent = Math.round(baseCritRate * 100);
    const effectiveCritRate = Math.min(BONUS_EVENT_MAX_CRIT_RATE, baseCritRate * ev.critMultiplier);
    const effectiveCritPercent = Math.round(effectiveCritRate * 100);
    const baseDailyFirstAcLimit = Math.max(0, Math.floor(Number(config.dailyFirstAcLimit) || 0));
    const effectiveDailyFirstAcLimit = ev.dailyFirstAcLimitOverride !== null
        ? ev.dailyFirstAcLimitOverride
        : baseDailyFirstAcLimit;
    const dailyLimitBoosted = ev.dailyFirstAcLimitOverride !== null
        && (ev.dailyFirstAcLimitOverride === 0 || (baseDailyFirstAcLimit > 0 && ev.dailyFirstAcLimitOverride > baseDailyFirstAcLimit));
    const startAtMs = ev.startAt ? ev.startAt.getTime() : 0;
    const endAtMs = ev.endAt ? ev.endAt.getTime() : 0;

    let phase: BonusEventPhase = 'none';
    if (config.enabled && ev.enabled && startAtMs > 0 && endAtMs > startAtMs) {
        if (nowMs >= endAtMs) {
            phase = 'ended';
        } else if (nowMs >= startAtMs) {
            phase = 'active';
        } else if (ev.preheatHours > 0 && nowMs >= startAtMs - ev.preheatHours * 3600 * 1000) {
            phase = 'preheat';
        } else {
            phase = 'scheduled';
        }
    }
    const active = phase === 'active';
    const visibleInNav = phase === 'preheat' || phase === 'active';
    const isLastThreeHours = active && (endAtMs - nowMs) <= 3 * 3600 * 1000;

    return {
        phase,
        active,
        visibleInNav,
        id: ev.id || (startAtMs ? `evt_${startAtMs}` : ''),
        title: ev.title,
        subtitle: ev.subtitle,
        dropMultiplier: ev.dropMultiplier,
        basicDropMultiplier: ev.basicDropMultiplier,
        critMultiplier: ev.critMultiplier,
        baseCritPercent,
        effectiveCritPercent,
        baseDailyFirstAcLimit,
        effectiveDailyFirstAcLimit,
        dailyLimitBoosted,
        startAtMs,
        endAtMs,
        serverNowMs: nowMs,
        startAtText: ev.startAt ? formatDateTimeCN(ev.startAt) : '',
        endAtText: ev.endAt ? formatDateTimeCN(ev.endAt) : '',
        preheatHours: ev.preheatHours,
        isLastThreeHours,
    };
}

export interface EffectiveAcDropConfig {
    dropRanges: DiamondConfig['dropRanges'];
    critRate: number;
    dailyFirstAcLimit: number;
    bonusEvent: {
        id: string;
        title: string;
        dropMultiplier: number;
        basicDropMultiplier: number;
        critMultiplier: number;
        effectiveCritPercent: number;
        effectiveDailyFirstAcLimit: number;
    } | null;
}

/** 动态叠加限时活动 Buff 层，不污染基础掉落配置 */
export function resolveEffectiveAcDropConfig(
    config: Pick<DiamondConfig, 'enabled' | 'dropRanges' | 'critRate' | 'dailyFirstAcLimit' | 'bonusEvent'>,
    nowMs = Date.now(),
): EffectiveAcDropConfig {
    const status = evaluateBonusEvent(config, nowMs);
    if (!status.active) {
        return {
            dropRanges: config.dropRanges,
            critRate: config.critRate,
            dailyFirstAcLimit: config.dailyFirstAcLimit,
            bonusEvent: null,
        };
    }
    const scaleRange = (r: DiamondDropRange, mult: number): DiamondDropRange => {
        const min = Math.max(1, Math.round(r.min * mult));
        const max = Math.max(min, Math.round(r.max * mult));
        return { min, max };
    };
    const effectiveCritRate = Math.min(
        BONUS_EVENT_MAX_CRIT_RATE,
        Math.max(0, (Number(config.critRate) || 0) * status.critMultiplier),
    );
    return {
        dropRanges: {
            basic: scaleRange(config.dropRanges.basic, status.basicDropMultiplier),
            medium: scaleRange(config.dropRanges.medium, status.dropMultiplier),
            hard: scaleRange(config.dropRanges.hard, status.dropMultiplier),
        },
        critRate: Math.round(effectiveCritRate * 1000) / 1000,
        dailyFirstAcLimit: status.effectiveDailyFirstAcLimit,
        bonusEvent: {
            id: status.id,
            title: status.title,
            dropMultiplier: status.dropMultiplier,
            basicDropMultiplier: status.basicDropMultiplier,
            critMultiplier: status.critMultiplier,
            effectiveCritPercent: status.effectiveCritPercent,
            effectiveDailyFirstAcLimit: status.effectiveDailyFirstAcLimit,
        },
    };
}

/** 计算首 AC 计入本月赛季段位分的增量：活动期间解耦倍率与暴击，仅按日常基础区间稳定增长，防止段位膨胀 */
export function computeFirstAcSeasonPoints(
    rolled: { baseAmount: number; amount: number },
    band: DiamondDropBand,
    baseConfig: Pick<DiamondConfig, 'dropRanges'>,
    effective: Pick<EffectiveAcDropConfig, 'bonusEvent'>,
): number {
    if (!effective.bonusEvent) return rolled.amount;
    const activeMult = band === 'basic'
        ? effective.bonusEvent.basicDropMultiplier
        : effective.bonusEvent.dropMultiplier;
    const baseRange = baseConfig.dropRanges[band] || getDefaultDiamondConfig().dropRanges[band];
    const unscaled = Math.round(rolled.baseAmount / Math.max(1, activeMult));
    const clamped = Math.max(baseRange.min, Math.min(baseRange.max, unscaled));
    return Math.min(rolled.amount, clamped);
}

export function getDefaultDiamondConfig(): DiamondConfig {
    return {
        enabled: true,
        dailyGameLimit: 6,
        dailyFirstAcLimit: 15,
        critRate: 0.1,
        dropRanges: {
            basic: { min: 5, max: 10 },
            medium: { min: 7, max: 13 },
            hard: { min: 9, max: 16 },
        },
        boxConfig: {
            rPityThreshold: BOX_PITY_THRESHOLD,
            ssrPityThreshold: 80,
            ssrRateBase: 1.5,
            ssrRateDiamond: 2.5,
            ssrRateStar: 3.5,
            ssrRateKing: 4.0,
        },
        cardShopLink: {
            enabled: true,
            tier18Id: 'tier-card-18',
            tier26Id: 'tier-card-26',
            cycleCooldownDays: 150,
        },
        studyRewards: { ...DEFAULT_STUDY_REWARDS },
        bonusEvent: emptyBonusEvent(),
        globalFocusLock: emptyFocusLock(),
        groupFocusLocks: {},
        voucherTemplates: [],
    };
}

function normalizeRange(raw: unknown, fallback: DiamondDropRange): DiamondDropRange {
    const obj = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
    const rawMin = Math.floor(Number(obj.min));
    const rawMax = Math.floor(Number(obj.max));
    const min = Number.isFinite(rawMin) && rawMin >= 1 && rawMin <= 200 ? rawMin : fallback.min;
    const max = Number.isFinite(rawMax) && rawMax >= min && rawMax <= 300 ? rawMax : Math.max(min, fallback.max);
    return { min, max };
}

function normalizeFocusLock(raw: unknown): DiamondFocusLock {
    const obj = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
    const untilRaw = obj.until;
    let until: Date | null = null;
    if (untilRaw instanceof Date && !Number.isNaN(untilRaw.getTime())) {
        until = untilRaw;
    } else if (typeof untilRaw === 'string' || typeof untilRaw === 'number') {
        const d = new Date(untilRaw);
        if (!Number.isNaN(d.getTime())) until = d;
    }
    const updatedAtRaw = obj.updatedAt;
    let updatedAt: Date | null = null;
    if (updatedAtRaw instanceof Date && !Number.isNaN(updatedAtRaw.getTime())) {
        updatedAt = updatedAtRaw;
    } else if (typeof updatedAtRaw === 'string' || typeof updatedAtRaw === 'number') {
        const d = new Date(updatedAtRaw);
        if (!Number.isNaN(d.getTime())) updatedAt = d;
    }
    return {
        enabled: Boolean(obj.enabled),
        until,
        reason: String(obj.reason ?? '').trim().slice(0, 120),
        updatedBy: Math.max(0, Math.floor(Number(obj.updatedBy) || 0)),
        updatedByName: String(obj.updatedByName ?? '').trim().slice(0, 60),
        updatedAt,
    };
}

function isRarity(val: unknown): val is ItemRarity {
    return val === 'N' || val === 'R' || val === 'SR' || val === 'SSR';
}

export function normalizeVoucherTemplate(raw: unknown, index = 0): DiamondVoucherTemplate | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const title = String(obj.title ?? '').trim().slice(0, 48);
    if (!title) return null;
    const id = String(obj.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `v_${index + 1}`;
    const description = String(obj.description ?? '').trim().slice(0, 200);
    const rarity: ItemRarity = isRarity(obj.rarity) ? obj.rarity : 'R';
    const rawStock = Math.floor(Number(obj.stock));
    const stock = Number.isFinite(rawStock) && rawStock >= -1 ? rawStock : -1;
    const rawIssued = Math.floor(Number(obj.issuedCount));
    const issuedCount = Number.isFinite(rawIssued) && rawIssued >= 0 ? rawIssued : 0;
    const rawWeight = Math.floor(Number(obj.dropWeight));
    const dropWeight = Number.isFinite(rawWeight) && rawWeight >= 1 && rawWeight <= 100 ? rawWeight : 10;
    return {
        id,
        title,
        description,
        rarity,
        enabled: obj.enabled !== false,
        stock,
        issuedCount,
        dropWeight,
    };
}

export function normalizeDiamondConfig(raw: unknown): DiamondConfig {
    const def = getDefaultDiamondConfig();
    if (!raw || typeof raw !== 'object') return def;
    const obj = raw as Record<string, unknown>;
    const rawLimit = Math.floor(Number(obj.dailyGameLimit));
    const dailyGameLimit = Number.isFinite(rawLimit) && rawLimit >= 1 && rawLimit <= 100
        ? rawLimit
        : def.dailyGameLimit;
    const rawFirstAcLimit = obj.dailyFirstAcLimit === undefined || obj.dailyFirstAcLimit === ''
        ? NaN
        : Math.floor(Number(obj.dailyFirstAcLimit));
    const dailyFirstAcLimit = Number.isFinite(rawFirstAcLimit) && rawFirstAcLimit >= 0 && rawFirstAcLimit <= 200
        ? rawFirstAcLimit
        : def.dailyFirstAcLimit;
    const rawCrit = Number(obj.critRate);
    const critRate = Number.isFinite(rawCrit) && rawCrit >= 0 && rawCrit <= 1
        ? Math.round(rawCrit * 1000) / 1000
        : def.critRate;
    const rawRanges = (obj.dropRanges && typeof obj.dropRanges === 'object')
        ? obj.dropRanges as Record<string, unknown>
        : {};
    const groupFocusLocks: Record<string, DiamondFocusLock> = {};
    if (obj.groupFocusLocks && typeof obj.groupFocusLocks === 'object') {
        for (const [groupName, lockVal] of Object.entries(obj.groupFocusLocks as Record<string, unknown>)) {
            const cleanName = String(groupName || '').trim().slice(0, 120);
            if (!cleanName) continue;
            groupFocusLocks[cleanName] = normalizeFocusLock(lockVal);
        }
    }
    const rawTemplates = Array.isArray(obj.voucherTemplates) ? obj.voucherTemplates : [];
    const seenIds = new Set<string>();
    const voucherTemplates: DiamondVoucherTemplate[] = [];
    for (let i = 0; i < rawTemplates.length && voucherTemplates.length < 30; i++) {
        const tpl = normalizeVoucherTemplate(rawTemplates[i], i);
        if (!tpl || seenIds.has(tpl.id)) continue;
        seenIds.add(tpl.id);
        voucherTemplates.push(tpl);
    }
    const rawBox = (obj.boxConfig && typeof obj.boxConfig === 'object')
        ? obj.boxConfig as Record<string, unknown>
        : {};
    const clampRate = (val: unknown, fallback: number) => {
        const n = Number(val);
        if (!Number.isFinite(n) || n < 0.1 || n > 30) return fallback;
        return Math.round(n * 10) / 10;
    };
    const rawRPity = Math.floor(Number(rawBox.rPityThreshold));
    const rPityThreshold = Number.isFinite(rawRPity) && rawRPity >= 3 && rawRPity <= 30
        ? rawRPity
        : def.boxConfig.rPityThreshold;
    const rawSsrPity = rawBox.ssrPityThreshold === undefined || rawBox.ssrPityThreshold === ''
        ? NaN
        : Math.floor(Number(rawBox.ssrPityThreshold));
    const ssrPityThreshold = Number.isFinite(rawSsrPity) && (rawSsrPity === 0 || (rawSsrPity >= 10 && rawSsrPity <= 500))
        ? rawSsrPity
        : def.boxConfig.ssrPityThreshold;
    const boxConfig: DiamondBoxConfig = {
        rPityThreshold,
        ssrPityThreshold,
        ssrRateBase: clampRate(rawBox.ssrRateBase, def.boxConfig.ssrRateBase),
        ssrRateDiamond: clampRate(rawBox.ssrRateDiamond, def.boxConfig.ssrRateDiamond),
        ssrRateStar: clampRate(rawBox.ssrRateStar, def.boxConfig.ssrRateStar),
        ssrRateKing: clampRate(rawBox.ssrRateKing, def.boxConfig.ssrRateKing),
    };

    const rawCardShop = (obj.cardShopLink && typeof obj.cardShopLink === 'object')
        ? obj.cardShopLink as Record<string, unknown>
        : {};
    const tier18Id = String(rawCardShop.tier18Id ?? def.cardShopLink.tier18Id).trim().slice(0, 40) || def.cardShopLink.tier18Id;
    const tier26Id = String(rawCardShop.tier26Id ?? def.cardShopLink.tier26Id).trim().slice(0, 40) || def.cardShopLink.tier26Id;
    const rawCooldown = Math.floor(Number(rawCardShop.cycleCooldownDays));
    const cycleCooldownDays = Number.isFinite(rawCooldown) && rawCooldown >= 1 && rawCooldown <= 365
        ? rawCooldown
        : def.cardShopLink.cycleCooldownDays;

    const rawStudy = (obj.studyRewards && typeof obj.studyRewards === 'object')
        ? obj.studyRewards as Record<string, unknown>
        : {};
    const clampStudyInt = (val: unknown, fallback: number) => {
        if (val === undefined || val === null || val === '') return fallback;
        const n = Math.floor(Number(val));
        return Number.isFinite(n) && n >= 0 && n <= 200 ? n : fallback;
    };
    const studyRewards: StudyRewardsConfig = {
        checkinGreatBase: clampStudyInt(rawStudy.checkinGreatBase, def.studyRewards.checkinGreatBase),
        checkinNormalBase: clampStudyInt(rawStudy.checkinNormalBase, def.studyRewards.checkinNormalBase),
        checkinGoodAcBonus: clampStudyInt(rawStudy.checkinGoodAcBonus, def.studyRewards.checkinGoodAcBonus),
        checkinBadAcBonus: clampStudyInt(rawStudy.checkinBadAcBonus, def.studyRewards.checkinBadAcBonus),
        streakWeek1: clampStudyInt(rawStudy.streakWeek1, def.studyRewards.streakWeek1),
        streakWeek2to3: clampStudyInt(rawStudy.streakWeek2to3, def.studyRewards.streakWeek2to3),
        streakWeek4to7: clampStudyInt(rawStudy.streakWeek4to7, def.studyRewards.streakWeek4to7),
        streakWeek8Plus: clampStudyInt(rawStudy.streakWeek8Plus, def.studyRewards.streakWeek8Plus),
        weeklyQuestReward: clampStudyInt(rawStudy.weeklyQuestReward, def.studyRewards.weeklyQuestReward),
    };

    return {
        enabled: obj.enabled !== false,
        dailyGameLimit,
        dailyFirstAcLimit,
        critRate,
        dropRanges: {
            basic: normalizeRange(rawRanges.basic, def.dropRanges.basic),
            medium: normalizeRange(rawRanges.medium, def.dropRanges.medium),
            hard: normalizeRange(rawRanges.hard, def.dropRanges.hard),
        },
        boxConfig,
        cardShopLink: {
            enabled: rawCardShop.enabled !== false,
            tier18Id,
            tier26Id,
            cycleCooldownDays,
        },
        studyRewards,
        bonusEvent: normalizeBonusEvent(obj.bonusEvent),
        globalFocusLock: normalizeFocusLock(obj.globalFocusLock),
        groupFocusLocks,
        voucherTemplates,
    };
}

export function isFocusLockActive(lock: DiamondFocusLock | undefined | null, nowMs = Date.now()): boolean {
    if (!lock || !lock.enabled) return false;
    if (!lock.until) return true;
    return lock.until.getTime() > nowMs;
}

export function evaluateFocusLock(
    config: Pick<DiamondConfig, 'globalFocusLock' | 'groupFocusLocks'>,
    userGroups: readonly string[],
    nowMs = Date.now(),
): FocusLockStatus {
    if (isFocusLockActive(config.globalFocusLock, nowMs)) {
        const lock = config.globalFocusLock;
        return {
            locked: true,
            scope: 'global',
            groupName: '',
            reason: lock.reason || '全站上课专注模式已开启，做题掉钻、升段、领宝箱均不受影响',
            until: lock.until,
            untilText: lock.until ? formatDateTimeCN(lock.until) : '手动解锁前持续生效',
        };
    }
    for (const g of userGroups) {
        const lock = config.groupFocusLocks[g];
        if (isFocusLockActive(lock, nowMs)) {
            return {
                locked: true,
                scope: 'group',
                groupName: g,
                reason: lock.reason || `小组「${g}」已开启上课专注锁，做题掉钻、升段、领宝箱均不受影响`,
                until: lock.until,
                untilText: lock.until ? formatDateTimeCN(lock.until) : '手动解锁前持续生效',
            };
        }
    }
    return {
        locked: false,
        scope: null,
        groupName: '',
        reason: '',
        until: null,
        untilText: '',
    };
}

export function getGameMeta(gameId: DiamondGameId): DiamondGameMeta | undefined {
    return DIAMOND_GAMES.find((g) => g.id === gameId);
}

export function getBoxSsrRateForTier(tierOrder: number, boxConfig?: DiamondBoxConfig): number {
    const cfg = boxConfig || getDefaultDiamondConfig().boxConfig;
    if (tierOrder >= DIAMOND_TIER_MAP.king.order) return cfg.ssrRateKing;
    if (tierOrder >= DIAMOND_TIER_MAP.star.order) return cfg.ssrRateStar;
    if (tierOrder >= DIAMOND_TIER_MAP.diamond.order) return cfg.ssrRateDiamond;
    return cfg.ssrRateBase;
}

/**
 * 根据当前段位阶序与后台盲盒参数返回盲盒稀有度权重（千分制，支持 0.1% 精度）；
 * - forceSsr = true：触发 SSR 大保底，直接 100% 出 SSR
 * - forceRarePlus = true：触发 R+ 小保底，剔除 N 档确保 R 及以上
 */
export function getBoxRarityWeights(
    tierOrder: number,
    forceRarePlus = false,
    boxConfig?: DiamondBoxConfig,
    forceSsr = false,
): Record<ItemRarity, number> {
    if (forceSsr) {
        return { N: 0, R: 0, SR: 0, SSR: 1000 };
    }
    const ssrRatePct = getBoxSsrRateForTier(tierOrder, boxConfig);
    const ssrW = Math.max(1, Math.min(300, Math.round(ssrRatePct * 10)));
    let rW: number;
    let srW: number;
    if (tierOrder >= DIAMOND_TIER_MAP.king.order) {
        rW = 350;
        srW = 210;
    } else if (tierOrder >= DIAMOND_TIER_MAP.star.order) {
        rW = 340;
        srW = 180;
    } else if (tierOrder >= DIAMOND_TIER_MAP.diamond.order) {
        rW = 330;
        srW = 150;
    } else {
        rW = 300;
        srW = 100;
    }
    const nW = Math.max(0, 1000 - rW - srW - ssrW);
    if (!forceRarePlus) {
        return { N: nW, R: rW, SR: srW, SSR: ssrW };
    }
    return { N: 0, R: rW, SR: srW, SSR: ssrW };
}

export function rollWeightedRarity(
    weights: Record<ItemRarity, number>,
    rng: () => number = Math.random,
): ItemRarity {
    const order: ItemRarity[] = ['N', 'R', 'SR', 'SSR'];
    const total = order.reduce((sum, r) => sum + Math.max(0, weights[r] || 0), 0);
    if (total <= 0) return 'R';
    let cursor = Math.min(0.999999999, Math.max(0, rng())) * total;
    for (const r of order) {
        const w = Math.max(0, weights[r] || 0);
        if (w <= 0) continue;
        cursor -= w;
        if (cursor < 0) return r;
    }
    return 'R';
}

export function evaluateMemoryGrade(moves: number): MemoryRewardSpec {
    const m = Math.max(MEMORY_PAIR_COUNT, Math.floor(Number(moves) || 0));
    if (m <= 12) {
        return {
            grade: 'S',
            label: 'S 级 · 最强大脑',
            refundDiamonds: 12,
            minRarity: 'R',
            maxRarity: 'SSR',
        };
    }
    if (m <= 18) {
        return {
            grade: 'A',
            label: 'A 级 · 沉着精准',
            refundDiamonds: 8,
            minRarity: 'N',
            maxRarity: 'SR',
        };
    }
    return {
        grade: 'B',
        label: 'B 级 · 坚持通关',
        refundDiamonds: 4,
        minRarity: 'N',
        maxRarity: 'R',
    };
}

export function getMinesMultiplier(safeCount: number): number {
    const n = Math.floor(Number(safeCount) || 0);
    if (n <= 0) return 0;
    if (n <= MINES_MULTIPLIERS.length) return MINES_MULTIPLIERS[n - 1];
    return Number(Math.min(5.0, 3.0 + (n - MINES_MULTIPLIERS.length) * 0.25).toFixed(2));
}

export function calcMinesPotentialReward(
    safeCount: number,
    treasureFound: boolean,
    ticketCost = MINES_TICKET_COST,
): number {
    const mult = getMinesMultiplier(safeCount);
    if (mult <= 0) return 0;
    return Math.round(ticketCost * mult) + (treasureFound ? MINES_TREASURE_BONUS : 0);
}

/** 记忆翻牌纯服务端状态机（单次翻牌演进，方便单元测试与防作弊校验） */
export interface MemoryDeckTile {
    pairKey: string;
    cardId: string;
    name: string;
    accentColor: string;
}

export interface MemoryGameState {
    deck: MemoryDeckTile[];
    matchedIndices: number[];
    pendingIndex: number | null;
    moves: number;
}

export type MemoryFlipOutcome =
    | { ok: false; error: 'invalid_index' | 'already_matched' | 'same_card' }
    | {
        ok: true;
        phase: 'first';
        state: MemoryGameState;
        flipped: { index: number; pairKey: string; cardId: string; name: string; accentColor: string };
    }
    | {
        ok: true;
        phase: 'second';
        matched: boolean;
        finished: boolean;
        state: MemoryGameState;
        pair: [
            { index: number; pairKey: string; cardId: string; name: string; accentColor: string },
            { index: number; pairKey: string; cardId: string; name: string; accentColor: string },
        ];
    };

export function applyMemoryFlip(state: MemoryGameState, index: number): MemoryFlipOutcome {
    if (!Number.isInteger(index) || index < 0 || index >= state.deck.length) {
        return { ok: false, error: 'invalid_index' };
    }
    if (state.matchedIndices.includes(index)) {
        return { ok: false, error: 'already_matched' };
    }
    if (state.pendingIndex === index) {
        return { ok: false, error: 'same_card' };
    }

    const tile = state.deck[index];
    if (state.pendingIndex === null) {
        return {
            ok: true,
            phase: 'first',
            state: {
                ...state,
                pendingIndex: index,
            },
            flipped: { index, ...tile },
        };
    }

    const firstIndex = state.pendingIndex;
    const firstTile = state.deck[firstIndex];
    const matched = firstTile.pairKey === tile.pairKey;
    const nextMatched = matched
        ? [...state.matchedIndices, firstIndex, index].sort((a, b) => a - b)
        : state.matchedIndices.slice();
    const nextMoves = state.moves + 1;
    const finished = nextMatched.length === state.deck.length;

    return {
        ok: true,
        phase: 'second',
        matched,
        finished,
        state: {
            deck: state.deck,
            matchedIndices: nextMatched,
            pendingIndex: null,
            moves: nextMoves,
        },
        pair: [
            { index: firstIndex, ...firstTile },
            { index, ...tile },
        ],
    };
}

/** 地牢扫雷纯服务端状态机（单格揭晓演进） */
export interface MinesGameState {
    bombs: number[];
    treasureIndex: number;
    revealed: number[];
    treasureFound: boolean;
    safeCount: number;
    ticketCost: number;
}

export type MinesRevealOutcome =
    | { ok: false; error: 'invalid_index' | 'already_revealed' }
    | {
        ok: true;
        cellType: 'bomb';
        state: MinesGameState;
        consolationDiamonds: number;
    }
    | {
        ok: true;
        cellType: 'gem' | 'treasure';
        state: MinesGameState;
        multiplier: number;
        nextMultiplier: number;
        potentialReward: number;
        allCleared: boolean;
    };

export function applyMinesReveal(state: MinesGameState, index: number): MinesRevealOutcome {
    if (!Number.isInteger(index) || index < 0 || index >= MINES_GRID_SIZE) {
        return { ok: false, error: 'invalid_index' };
    }
    if (state.revealed.includes(index)) {
        return { ok: false, error: 'already_revealed' };
    }

    const nextRevealed = [...state.revealed, index];
    if (state.bombs.includes(index)) {
        return {
            ok: true,
            cellType: 'bomb',
            state: {
                ...state,
                revealed: nextRevealed,
            },
            consolationDiamonds: MINES_BOMB_CONSOLATION,
        };
    }

    const isTreasure = index === state.treasureIndex;
    const treasureFound = state.treasureFound || isTreasure;
    const safeCount = state.safeCount + 1;
    const multiplier = getMinesMultiplier(safeCount);
    const nextMultiplier = getMinesMultiplier(safeCount + 1);
    const potentialReward = calcMinesPotentialReward(safeCount, treasureFound, state.ticketCost);
    const totalSafe = MINES_GRID_SIZE - state.bombs.length;

    return {
        ok: true,
        cellType: isTreasure ? 'treasure' : 'gem',
        state: {
            ...state,
            revealed: nextRevealed,
            treasureFound,
            safeCount,
        },
        multiplier,
        nextMultiplier,
        potentialReward,
        allCleared: safeCount >= totalSafe,
    };
}

export interface DailyCheckinRewardSpec {
    baseAmount: number;
    bonusAmount: number;
    isGreat: boolean;
    isBad: boolean;
}

/** 每日签到与首 AC 返钻计算（支持管理台动态配置的 studyRewards，默认大吉 +2/其余 +1，吉签首 AC +2/凶签逆天改命 +4） */
export function resolveDailyCheckinReward(
    fortuneLevel: string,
    studyRewards?: Partial<StudyRewardsConfig>,
): DailyCheckinRewardSpec {
    const cfg: StudyRewardsConfig = { ...DEFAULT_STUDY_REWARDS, ...(studyRewards || {}) };
    const level = String(fortuneLevel || '');
    if (level.includes('大吉')) {
        return {
            baseAmount: cfg.checkinGreatBase,
            bonusAmount: cfg.checkinGoodAcBonus,
            isGreat: true,
            isBad: false,
        };
    }
    if (level.includes('凶')) {
        return {
            baseAmount: cfg.checkinNormalBase,
            bonusAmount: cfg.checkinBadAcBonus,
            isGreat: false,
            isBad: true,
        };
    }
    return {
        baseAmount: cfg.checkinNormalBase,
        bonusAmount: cfg.checkinGoodAcBonus,
        isGreat: false,
        isBad: false,
    };
}

function shiftDailyCheckinDayKey(dayKey: string, deltaDays: number): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
    if (!m) return '';
    const utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86400 * 1000;
    const d = new Date(utcMs);
    const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 计算截至 todayKey 的连续签到天数（今日已签从今日往前数，未签则保留截至昨日的连签） */
export function computeConsecutiveCheckinStreak(
    dayKeys: readonly string[],
    todayKey: string,
): number {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) return 0;
    const set = new Set<string>(dayKeys || []);
    let cursor = set.has(todayKey) ? todayKey : shiftDailyCheckinDayKey(todayKey, -1);
    let streak = 0;
    while (cursor && set.has(cursor)) {
        streak += 1;
        cursor = shiftDailyCheckinDayKey(cursor, -1);
    }
    return streak;
}

export type SiteNoticeTone = 'info' | 'event' | 'urgent';

export interface SiteNoticeItem {
    id: string;
    title: string;
    content: string;
    tone: SiteNoticeTone;
    linkText: string;
    linkUrl: string;
    startAt: string | null;
    endAt: string | null;
    enabled: boolean;
    updatedAt: string;
}

export interface SiteNoticeNavItem {
    id: string;
    title: string;
    content: string;
    tone: SiteNoticeTone;
    badgeLabel: string;
    linkText: string;
    linkUrl: string;
    timeRangeText: string;
}

function parseSafeNoticeIso(raw: unknown): string | null {
    if (!raw) return null;
    const str = String(raw).trim();
    if (!str) return null;
    // 支持 datetime-local（YYYY-MM-DDTHH:mm）按北京时间 +08:00 解析
    const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(str)
        ? `${str.length === 16 ? `${str}:00` : str}+08:00`
        : str;
    const ms = Date.parse(normalized);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms).toISOString();
}

function sanitizeNoticeLinkUrl(raw: unknown): string {
    const str = String(raw || '').trim().slice(0, 300);
    if (!str) return '';
    if (str.startsWith('/') || /^https?:\/\//i.test(str)) return str;
    return '';
}

export function normalizeSiteNotices(raw: unknown, nowIso = new Date().toISOString()): SiteNoticeItem[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: SiteNoticeItem[] = [];
    for (let i = 0; i < raw.length && out.length < 20; i++) {
        const row = raw[i];
        if (!row || typeof row !== 'object') continue;
        const obj = row as Record<string, unknown>;
        const title = String(obj.title || '').trim().slice(0, 80);
        const content = String(obj.content || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
        if (!title) continue;
        const rawId = String(obj.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
        const id = rawId && !seen.has(rawId) ? rawId : `notice_${Date.now().toString(36)}_${i}`;
        seen.add(id);
        const tone: SiteNoticeTone = obj.tone === 'event' || obj.tone === 'urgent' ? obj.tone : 'info';
        const linkUrl = sanitizeNoticeLinkUrl(obj.linkUrl);
        const linkText = linkUrl ? (String(obj.linkText || '').trim().slice(0, 24) || '查看详情') : '';
        const startAt = parseSafeNoticeIso(obj.startAt);
        const endAt = parseSafeNoticeIso(obj.endAt);
        const enabled = obj.enabled !== false && obj.enabled !== 'false' && obj.enabled !== '0' && obj.enabled !== 0;
        out.push({
            id,
            title,
            content: content || title,
            tone,
            linkText,
            linkUrl,
            startAt,
            endAt,
            enabled,
            updatedAt: parseSafeNoticeIso(obj.updatedAt) || nowIso,
        });
    }
    return out;
}

function formatNoticeTimeCN(iso: string | null): string {
    if (!iso) return '';
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms + 8 * 3600 * 1000);
    const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function getActiveSiteNotices(
    notices: readonly SiteNoticeItem[] | null | undefined,
    nowMs = Date.now(),
): SiteNoticeNavItem[] {
    if (!Array.isArray(notices) || !notices.length) return [];
    const active: SiteNoticeNavItem[] = [];
    for (const item of notices) {
        if (!item || !item.enabled || !item.title) continue;
        const startMs = item.startAt ? Date.parse(item.startAt) : NaN;
        const endMs = item.endAt ? Date.parse(item.endAt) : NaN;
        if (Number.isFinite(startMs) && nowMs < startMs) continue;
        if (Number.isFinite(endMs) && nowMs > endMs) continue;
        const badgeLabel = item.tone === 'urgent'
            ? '⚠️ 重要通告'
            : (item.tone === 'event' ? '🎉 活动通告' : '📢 站内通告');
        const startText = formatNoticeTimeCN(item.startAt);
        const endText = formatNoticeTimeCN(item.endAt);
        const timeRangeText = startText && endText
            ? `${startText} ~ ${endText}`
            : (endText ? `截止至 ${endText}` : (startText ? `${startText} 起生效` : ''));
        active.push({
            id: item.id,
            title: item.title,
            content: item.content || item.title,
            tone: item.tone,
            badgeLabel,
            linkText: item.linkText || '',
            linkUrl: item.linkUrl || '',
            timeRangeText,
        });
    }
    return active;
}
