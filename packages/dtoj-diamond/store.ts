import { createHash, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
    db,
    DomainModel,
    Logger,
    MessageModel,
    ObjectId,
    PERM,
    PRIV,
    UserModel,
} from 'hydrooj';
import { defaultTeacherDomainRole } from 'hydrooj/src/model/user';
import {
    CHALLENGE_PARTIAL_MIN_SCORE,
    isChallengePartialEligibleProblem,
    resolveProblemDifficultyNum,
} from 'hydrooj/src/lib/rpMath';
import { canManageGroups, manageableGroups, managesAllGroups } from 'dtoj-ui';
import {
    BANNER_CATEGORIES,
    DIAMOND_ALL_ITEMS,
    DIAMOND_BANNERS,
    DIAMOND_CARDS,
    DIAMOND_FRAMES,
    DIAMOND_TITLES,
    getBannerById,
    getCardById,
    getCatalogItemById,
    getFrameById,
    getTitleById,
    type BannerCategory,
    type DiamondBannerItem,
    type DiamondCardItem,
    type DiamondCatalogItem,
    type DiamondFrameItem,
    type DiamondTitleItem,
} from './catalog';
import {
    BOX_PITY_THRESHOLD,
    classifyProblemDropBand,
    computeConsecutiveCheckinStreak,
    computeFirstAcSeasonPoints,
    DEFAULT_STUDY_REWARDS,
    DIAMOND_TIERS,
    DUPLICATE_REFUND,
    emptyBonusEvent,
    evaluateFocusLock,
    formatDateTimeCN,
    getBoxSsrRateForTier,
    getCrossedTierPromotions,
    getDayKey,
    getDefaultDiamondConfig,
    getPreviousSeasonKey,
    getQuarterInfo,
    getSeasonKey,
    getSeasonLabel,
    getShanghaiDayStartUtc,
    getSoftInheritPoints,
    getTierByPoints,
    getTierDef,
    MONTHLY_MILESTONES,
    normalizeBonusEvent,
    normalizeDiamondConfig,
    normalizeSiteNotices,
    normalizeVoucherTemplate,
    parseShanghaiDateTimeInput,
    RARITY_ORDER,
    resolveDailyCheckinReward,
    resolveEffectiveAcDropConfig,
    FLASHCARD_SERIES_REWARDS,
    FLASHCARD_SHOP_GOALS,
    rollFirstAcDrop,
    type CardShopLinkConfig,
    type CatalogItemKind,
    type DailyCheckinRewardSpec,
    type DiamondBonusEventConfig,
    type DiamondBoxConfig,
    type DiamondConfig,
    type DiamondDropBand,
    type DiamondFocusLock,
    type DiamondProblemSource,
    type DiamondTierId,
    type DiamondVoucherTemplate,
    type FocusLockStatus,
    type ItemRarity,
    type QuarterMedalRecord,
    type SeasonHistoryEntry,
    type SiteNoticeItem,
    type StudyRewardsConfig,
    type TierSnapshot,
} from './rules';
import { settleAccountIfNeeded } from './season';

const logger = new Logger('dtoj-diamond-store');

export const DIAMOND_ACCOUNT_COLL = 'dtoj_diamond_account';
export const DIAMOND_LEDGER_COLL = 'dtoj_diamond_ledger';
export const DIAMOND_FIRST_AC_COLL = 'dtoj_diamond_first_ac';
export const DIAMOND_PARTIAL_CHALLENGE_COLL = 'dtoj_diamond_partial_challenge';
export const DIAMOND_INVENTORY_COLL = 'dtoj_diamond_inventory';
export const DIAMOND_VOUCHERS_COLL = 'dtoj_diamond_vouchers';
export const DIAMOND_GAME_SESSIONS_COLL = 'dtoj_diamond_game_sessions';
export const DIAMOND_CONFIG_COLL = 'dtoj_diamond_config';
export const DIAMOND_CUSTOM_BANNERS_COLL = 'dtoj_diamond_custom_banners';
export const DIAMOND_CARD_ASSETS_COLL = 'dtoj_diamond_card_assets';

const DIAMOND_STAFF_PERMISSIONS = PERM.PERM_EDIT_DOMAIN
    | PERM.PERM_MANAGE_GROUP
    | PERM.PERM_MANAGE_GROUP_ALL
    | PERM.PERM_MANAGE_STUDENT;

export type DiamondLedgerKind =
    | 'first_ac'
    | 'partial_challenge'
    | 'promote_bonus'
    | 'milestone'
    | 'season_settle'
    | 'quarter_bonus'
    | 'game_ticket'
    | 'game_reward'
    | 'duplicate_refund'
    | 'teacher_adjust'
    | 'onboarding'
    | 'weekly_streak'
    | 'weekly_quest'
    | 'analytics_mission'
    | 'syllabus_reward'
    | 'daily_checkin'
    | 'daily_checkin_fortune_bonus'
    | 'banner_unlock';

export type UserVoucherStatus = 'owned' | 'pending' | 'fulfilled' | 'rejected';

export interface DiamondAccountDoc {
    _id: string;
    domainId: string;
    uid: number;
    balance: number;
    seasonPoints: number;
    seasonKey: string;
    lifetimeEarned: number;
    highestTierId: DiamondTierId;
    highestTierOrder: number;
    kingMarks: string[];
    quarterMedals: QuarterMedalRecord[];
    claimedMilestones: string[];
    claimedCardRewards?: string[];
    claimedWeeklyStreaks?: string[];
    claimedWeeklyQuests?: string[];
    claimedAnalyticsMissions?: string[];
    claimedSyllabusRewards?: string[];
    checkedInDays?: string[];
    claimedCheckinBonusDays?: string[];
    cardDexCycle?: number;
    cardDexCompletedCount?: number;
    cardDexCycleStartedAt?: Date;
    promotedTiers: DiamondTierId[];
    boxPityCounter: number;
    boxSsrPityCounter?: number;
    equippedFrameId: string;
    equippedTitleId: string;
    equippedBannerId?: string;
    equippedCardId?: string;
    dailyPlayDate: string;
    dailyPlayCount: number;
    seasonHistory: SeasonHistoryEntry[];
    onboardingAwarded?: boolean;
    createdAt: Date;
    updatedAt: Date;
}

export interface DiamondLedgerDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    kind: DiamondLedgerKind;
    deltaBalance: number;
    deltaSeasonPoints: number;
    balanceAfter: number;
    seasonPointsAfter: number;
    seasonKey: string;
    title: string;
    detail?: string;
    refId?: string;
    meta?: Record<string, unknown>;
    createdAt: Date;
}

export interface FirstAcBonusEventTag {
    id: string;
    title: string;
    dropMultiplier: number;
    basicDropMultiplier: number;
    critMultiplier: number;
    effectiveCritPercent: number;
    effectiveDailyFirstAcLimit: number;
}

export interface DiamondFirstAcDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    pid: number;
    source: DiamondProblemSource | 'onboarding';
    rid?: string;
    problemTitle?: string;
    band: DiamondDropBand;
    baseAmount: number;
    isCrit: boolean;
    amount: number;
    seasonPointsDelta?: number;
    bonusEvent?: FirstAcBonusEventTag | null;
    promotedTo?: {
        tierId: DiamondTierId;
        tierName: string;
        bonus: number;
        unlockLabel: string;
    } | null;
    seasonKey: string;
    createdAt: Date;
}

export interface DiamondInventoryDoc {
    _id: string;
    domainId: string;
    uid: number;
    itemId: string;
    kind: CatalogItemKind;
    rarity: ItemRarity;
    count: number;
    firstObtainedAt: Date;
    lastObtainedAt: Date;
}

export interface DiamondUserVoucherDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    uname: string;
    templateId: string;
    title: string;
    description: string;
    rarity: ItemRarity;
    status: UserVoucherStatus;
    studentNote: string;
    staffNote: string;
    source: string;
    requestedAt?: Date;
    fulfilledAt?: Date;
    fulfilledBy?: number;
    fulfilledByName?: string;
    createdAt: Date;
    updatedAt: Date;
}

export interface DiamondGameSessionDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    gameId: 'memory' | 'mines';
    preview: boolean;
    status: 'active' | 'won' | 'lost' | 'cashed_out' | 'expired';
    ticketCost: number;
    state: Record<string, unknown>;
    result?: Record<string, unknown>;
    createdAt: Date;
    updatedAt: Date;
    expiresAt: Date;
}

interface StoredGroupFocusLockEntry {
    groupName: string;
    lock: DiamondFocusLock;
}

const DIAMOND_CONFIG_SCHEMA_VERSION = 2;

export interface DiamondConfigDoc {
    _id: string;
    domainId: string;
    configSchemaVersion?: number;
    enabled: boolean;
    dailyGameLimit: number;
    dailyFirstAcLimit?: number;
    critRate: number;
    dropRanges: DiamondConfig['dropRanges'];
    boxConfig?: DiamondBoxConfig;
    cardShopLink?: CardShopLinkConfig;
    studyRewards?: StudyRewardsConfig;
    bonusEvent?: DiamondBonusEventConfig;
    siteNotices?: SiteNoticeItem[];
    globalFocusLock: DiamondFocusLock;
    /** 使用数组存储小组专注锁，规避组名中可能包含 `.` 或 `$` 导致的 MongoDB 字段路径问题 */
    groupFocusLocksList?: StoredGroupFocusLockEntry[];
    groupFocusLocks?: Record<string, DiamondFocusLock>;
    voucherTemplates: DiamondVoucherTemplate[];
    updatedAt: Date;
}

export interface DiamondCustomBannerDoc {
    _id: string;
    domainId: string;
    bannerId: string;
    isCustom: boolean;
    name?: string;
    category?: BannerCategory;
    categoryLabel?: string;
    rarity?: ItemRarity;
    description?: string;
    unlockType?: 'free' | 'diamond' | 'tier';
    price?: number;
    minTier?: DiamondTierId;
    minTierLabel?: string;
    accentColor?: string;
    animated?: boolean;
    tone?: 'light' | 'dark';
    hidden?: boolean;
    hasImage?: boolean;
    imageCleared?: boolean;
    imageDataUrl?: string;
    imageMime?: string;
    imageExt?: string;
    hasThumb?: boolean;
    thumbDataUrl?: string;
    thumbMime?: string;
    thumbExt?: string;
    createdAt?: Date;
    updatedAt: Date;
}

export interface DiamondCardAssetDoc {
    _id: string;
    domainId: string;
    cardId: string;
    hasImage: boolean;
    imageCleared?: boolean;
    imageDataUrl?: string;
    imageMime?: string;
    imageExt?: string;
    hasThumb?: boolean;
    thumbDataUrl?: string;
    thumbMime?: string;
    thumbExt?: string;
    updatedAt: Date;
}

export interface DiamondPartialChallengeDoc {
    _id: ObjectId;
    domainId: string;
    uid: number;
    pid: number;
    source: DiamondProblemSource;
    rid?: string;
    problemTitle: string;
    difficulty: number;
    amount: number;
    seasonPointsDelta: number;
    promotedTo?: FirstAcPromotionInfo | null;
    seasonKey: string;
    createdAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_diamond_account: DiamondAccountDoc;
        dtoj_diamond_ledger: DiamondLedgerDoc;
        dtoj_diamond_first_ac: DiamondFirstAcDoc;
        dtoj_diamond_partial_challenge: DiamondPartialChallengeDoc;
        dtoj_diamond_inventory: DiamondInventoryDoc;
        dtoj_diamond_vouchers: DiamondUserVoucherDoc;
        dtoj_diamond_game_sessions: DiamondGameSessionDoc;
        dtoj_diamond_config: DiamondConfigDoc;
        dtoj_diamond_custom_banners: DiamondCustomBannerDoc;
        dtoj_diamond_card_assets: DiamondCardAssetDoc;
    }
}

let indexesPromise: Promise<void> | null = null;

export async function ensureDiamondIndexes(): Promise<void> {
    if (!indexesPromise) {
        indexesPromise = Promise.all([
            db.collection(DIAMOND_ACCOUNT_COLL).createIndex({ domainId: 1, uid: 1 }, { unique: true }),
            db.collection(DIAMOND_ACCOUNT_COLL).createIndex({ domainId: 1, seasonKey: 1, seasonPoints: -1 }),
            db.collection(DIAMOND_LEDGER_COLL).createIndex({ domainId: 1, uid: 1, createdAt: -1 }),
            db.collection(DIAMOND_LEDGER_COLL).createIndex({ domainId: 1, createdAt: -1 }),
            db.collection(DIAMOND_FIRST_AC_COLL).createIndex({ domainId: 1, uid: 1, pid: 1 }, { unique: true }),
            db.collection(DIAMOND_FIRST_AC_COLL).createIndex({ domainId: 1, uid: 1, createdAt: -1 }),
            db.collection(DIAMOND_FIRST_AC_COLL).createIndex({ domainId: 1, rid: 1 }),
            db.collection(DIAMOND_PARTIAL_CHALLENGE_COLL).createIndex({ domainId: 1, uid: 1, pid: 1 }, { unique: true }),
            db.collection(DIAMOND_PARTIAL_CHALLENGE_COLL).createIndex({ domainId: 1, rid: 1 }),
            db.collection(DIAMOND_INVENTORY_COLL).createIndex({ domainId: 1, uid: 1, kind: 1 }),
            db.collection(DIAMOND_VOUCHERS_COLL).createIndex({ domainId: 1, uid: 1, createdAt: -1 }),
            db.collection(DIAMOND_VOUCHERS_COLL).createIndex({ domainId: 1, status: 1, createdAt: -1 }),
            db.collection(DIAMOND_GAME_SESSIONS_COLL).createIndex({ domainId: 1, uid: 1, gameId: 1, status: 1 }),
            db.collection(DIAMOND_GAME_SESSIONS_COLL).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
            db.collection(DIAMOND_CUSTOM_BANNERS_COLL).createIndex({ domainId: 1, updatedAt: -1 }),
            db.collection(DIAMOND_CARD_ASSETS_COLL).createIndex({ domainId: 1, updatedAt: -1 }),
        ]).then(() => migrateLegacyDiamondConfigs()).catch((err) => {
            indexesPromise = null;
            throw err;
        });
    }
    await indexesPromise;
}

/** 一次性幂等迁移旧版默认配置（将未手动改过的旧默认值 dailyGameLimit=10 -> 6、ssrPityThreshold=0 -> 80，并补齐新字段） */
async function migrateLegacyDiamondConfigs(): Promise<void> {
    const coll = db.collection(DIAMOND_CONFIG_COLL);
    const legacyDocs = await coll.find({
        $or: [
            { configSchemaVersion: { $exists: false } },
            { configSchemaVersion: { $lt: DIAMOND_CONFIG_SCHEMA_VERSION } },
        ],
    }).toArray();
    const now = new Date();
    for (const doc of legacyDocs) {
        const $set: Record<string, unknown> = {
            configSchemaVersion: DIAMOND_CONFIG_SCHEMA_VERSION,
            updatedAt: now,
        };
        if (doc.dailyGameLimit === 10) {
            $set.dailyGameLimit = 6;
        }
        if (doc.dailyFirstAcLimit === undefined) {
            $set.dailyFirstAcLimit = 15;
        }
        if (!doc.boxConfig || doc.boxConfig.ssrPityThreshold === 0 || doc.boxConfig.ssrPityThreshold === undefined) {
            $set['boxConfig.ssrPityThreshold'] = 80;
        }
        if (!doc.studyRewards) {
            $set.studyRewards = { ...DEFAULT_STUDY_REWARDS };
        }
        await coll.updateOne({ _id: doc._id }, { $set });
    }
}

export function accountDocId(domainId: string, uid: number): string {
    return `${domainId}:${uid}`;
}

export function inventoryDocId(domainId: string, uid: number, itemId: string): string {
    return `${domainId}:${uid}:${itemId}`;
}

function domainDiamondUrl(domainId: string, hash = ''): string {
    const base = domainId === 'system'
        ? '/diamond'
        : `/d/${encodeURIComponent(domainId)}/diamond`;
    return hash ? `${base}#${hash}` : base;
}

export async function getUserGroupNames(domainId: string, uid: number): Promise<string[]> {
    const groups = await UserModel.listGroup(domainId);
    return groups.filter((gdoc) => Array.isArray(gdoc.uids) && gdoc.uids.includes(uid)).map((gdoc) => gdoc.name);
}

/** 与 dtoj-shop/monthly.ts 中 isShopRankingStaff 完全同口径的教职/管理员判断 */
export function isDiamondStaffRole(role: string, perm: bigint, priv: number): boolean {
    return role === 'root'
        || role === defaultTeacherDomainRole()
        || Boolean(priv & PRIV.PRIV_MANAGE_ALL_DOMAIN)
        || Boolean(perm & DIAMOND_STAFF_PERMISSIONS);
}

/** 判断指定 uid 在域内是否为教职/管理员或不可计入学生掉落的系统账号 */
export async function isDiamondStaffUid(domainId: string, uid: number): Promise<boolean> {
    if (!Number.isInteger(uid) || uid <= 1) return true;
    const [dudoc, udoc, roles] = await Promise.all([
        db.collection('domain.user').findOne(
            { domainId, uid },
            { projection: { role: 1 } },
        ),
        UserModel.getById(domainId, uid).catch(() => null),
        DomainModel.getRoles(domainId),
    ]);
    if (!udoc) return true;
    const priv = Number((udoc as any).priv) || 0;
    if (!(priv & PRIV.PRIV_USER_PROFILE)) return true;
    const role = String((dudoc as any)?.role || (udoc as any).role || 'default');
    const roleEntry = roles.find((r: { _id: string; perm: bigint | string }) => r._id === role);
    const perm = roleEntry ? BigInt(roleEntry.perm) : 0n;
    return isDiamondStaffRole(role, perm, priv);
}

export function isUserActorStaff(user: {
    _id?: number;
    role?: string;
    priv?: number;
    hasPerm?: (...perms: bigint[]) => boolean;
    hasPriv?: (priv: number) => boolean;
} | null | undefined): boolean {
    if (!user || !user._id) return false;
    const role = String(user.role || '');
    if (role === 'root' || role === defaultTeacherDomainRole()) return true;
    if (user.hasPriv?.(PRIV.PRIV_MANAGE_ALL_DOMAIN)) return true;
    if (user.hasPerm?.(PERM.PERM_EDIT_DOMAIN, PERM.PERM_MANAGE_GROUP, PERM.PERM_MANAGE_GROUP_ALL, PERM.PERM_MANAGE_STUDENT)) {
        return true;
    }
    return false;
}

export interface DiamondManagerScope {
    isAdmin: boolean;
    isAllGroupManager: boolean;
    canManage: boolean;
    managedGroups: Array<{ name: string; uids: number[] }>;
    managedGroupNames: string[];
    managedStudentUids: Set<number> | null; // null means unrestricted (all students in domain)
}

export async function resolveDiamondManagerScope(
    domainId: string,
    actor: { _id: number; hasPerm(...perms: bigint[]): boolean },
): Promise<DiamondManagerScope> {
    const isAdmin = actor.hasPerm(PERM.PERM_EDIT_DOMAIN);
    const isAllGroupManager = isAdmin || managesAllGroups(actor);
    const canManage = isAllGroupManager || canManageGroups(actor);
    if (!canManage) {
        return {
            isAdmin: false,
            isAllGroupManager: false,
            canManage: false,
            managedGroups: [],
            managedGroupNames: [],
            managedStudentUids: new Set(),
        };
    }
    const groups = isAllGroupManager
        ? await UserModel.listGroup(domainId)
        : await manageableGroups(domainId, actor);
    const managedGroups = groups.map((g) => ({
        name: g.name,
        uids: Array.isArray(g.uids) ? g.uids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0) : [],
    }));
    const managedGroupNames = managedGroups.map((g) => g.name);
    if (isAllGroupManager) {
        return {
            isAdmin,
            isAllGroupManager: true,
            canManage: true,
            managedGroups,
            managedGroupNames,
            managedStudentUids: null,
        };
    }
    const uidSet = new Set<number>();
    for (const g of managedGroups) {
        for (const uid of g.uids) uidSet.add(uid);
    }
    return {
        isAdmin: false,
        isAllGroupManager: false,
        canManage: true,
        managedGroups,
        managedGroupNames,
        managedStudentUids: uidSet,
    };
}

function configDocToConfig(doc: DiamondConfigDoc | null | undefined): DiamondConfig {
    if (!doc) return getDefaultDiamondConfig();
    const mergedLocks: Record<string, DiamondFocusLock> = { ...(doc.groupFocusLocks || {}) };
    if (Array.isArray(doc.groupFocusLocksList)) {
        for (const row of doc.groupFocusLocksList) {
            if (row?.groupName) mergedLocks[row.groupName] = row.lock;
        }
    }
    return normalizeDiamondConfig({
        ...doc,
        groupFocusLocks: mergedLocks,
    });
}

function groupLocksToList(map: Record<string, DiamondFocusLock>): StoredGroupFocusLockEntry[] {
    return Object.entries(map)
        .filter(([name]) => Boolean(name.trim()))
        .map(([groupName, lock]) => ({ groupName, lock }));
}

export async function loadDiamondConfig(domainId: string): Promise<DiamondConfig> {
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_CONFIG_COLL).findOne({ _id: domainId });
    return configDocToConfig(doc);
}

export async function saveDiamondConfig(
    domainId: string,
    patch: Partial<Pick<DiamondConfig, 'enabled' | 'dailyGameLimit' | 'dailyFirstAcLimit' | 'critRate' | 'dropRanges' | 'boxConfig' | 'cardShopLink' | 'studyRewards'>>,
): Promise<DiamondConfig> {
    await ensureDiamondIndexes();
    const current = await loadDiamondConfig(domainId);
    const next = normalizeDiamondConfig({
        ...current,
        ...patch,
        dropRanges: patch.dropRanges ? { ...current.dropRanges, ...patch.dropRanges } : current.dropRanges,
        boxConfig: patch.boxConfig ? { ...current.boxConfig, ...patch.boxConfig } : current.boxConfig,
        cardShopLink: patch.cardShopLink ? { ...current.cardShopLink, ...patch.cardShopLink } : current.cardShopLink,
        studyRewards: patch.studyRewards ? { ...current.studyRewards, ...patch.studyRewards } : current.studyRewards,
    });
    const now = new Date();
    await db.collection(DIAMOND_CONFIG_COLL).updateOne(
        { _id: domainId },
        {
            $set: {
                domainId,
                configSchemaVersion: DIAMOND_CONFIG_SCHEMA_VERSION,
                enabled: next.enabled,
                dailyGameLimit: next.dailyGameLimit,
                dailyFirstAcLimit: next.dailyFirstAcLimit,
                critRate: next.critRate,
                dropRanges: next.dropRanges,
                boxConfig: next.boxConfig,
                cardShopLink: next.cardShopLink,
                studyRewards: next.studyRewards,
                bonusEvent: next.bonusEvent,
                globalFocusLock: next.globalFocusLock,
                groupFocusLocksList: groupLocksToList(next.groupFocusLocks),
                voucherTemplates: next.voucherTemplates,
                updatedAt: now,
            },
            $unset: { groupFocusLocks: '' },
        },
        { upsert: true },
    );
    return next;
}

export async function saveDiamondBonusEvent(
    domainId: string,
    input: {
        action: 'save' | 'stop';
        title?: string;
        subtitle?: string;
        enabled?: boolean;
        startAt?: unknown;
        endAt?: unknown;
        preheatHours?: number;
        dropMultiplier?: number;
        basicDropMultiplier?: number;
        critMultiplier?: number;
        dailyFirstAcLimitOverride?: number | null | '';
        actorUid: number;
        actorName: string;
    },
): Promise<DiamondConfig> {
    await ensureDiamondIndexes();
    const current = await loadDiamondConfig(domainId);
    const prev = current.bonusEvent || emptyBonusEvent();
    const now = new Date();
    let nextEvent: DiamondBonusEventConfig;

    if (input.action === 'stop') {
        nextEvent = {
            ...prev,
            enabled: false,
            updatedBy: input.actorUid,
            updatedByName: String(input.actorName ?? '').trim().slice(0, 60),
            updatedAt: now,
        };
    } else {
        const enabled = Boolean(input.enabled);
        const parsedStart = parseShanghaiDateTimeInput(input.startAt);
        const parsedEnd = parseShanghaiDateTimeInput(input.endAt);
        if (enabled && (!parsedStart || !parsedEnd)) {
            throw new Error('invalid_event_time');
        }
        if (parsedStart && parsedEnd && parsedEnd.getTime() <= parsedStart.getTime()) {
            throw new Error('end_before_start');
        }
        const titleClean = String(input.title ?? '').trim().slice(0, 40) || prev.title || '节日双倍狂欢';
        const prevStartMs = prev.startAt ? prev.startAt.getTime() : 0;
        const nextStartMs = parsedStart ? parsedStart.getTime() : 0;
        const needNewId = !prev.id || titleClean !== prev.title || nextStartMs !== prevStartMs;
        const eventId = needNewId ? `evt_${Date.now().toString(36)}_${randomInt(100, 999)}` : prev.id;
        nextEvent = normalizeBonusEvent({
            id: eventId,
            enabled,
            title: titleClean,
            subtitle: input.subtitle,
            startAt: parsedStart,
            endAt: parsedEnd,
            preheatHours: input.preheatHours,
            dropMultiplier: input.dropMultiplier,
            basicDropMultiplier: input.basicDropMultiplier,
            critMultiplier: input.critMultiplier,
            dailyFirstAcLimitOverride: input.dailyFirstAcLimitOverride,
            updatedBy: input.actorUid,
            updatedByName: input.actorName,
            updatedAt: now,
        });
    }

    await db.collection(DIAMOND_CONFIG_COLL).updateOne(
        { _id: domainId },
        {
            $set: {
                domainId,
                bonusEvent: nextEvent,
                updatedAt: now,
            },
        },
        { upsert: true },
    );
    return { ...current, bonusEvent: nextEvent };
}

export async function loadSiteNotices(domainId: string): Promise<SiteNoticeItem[]> {
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_CONFIG_COLL).findOne(
        { _id: domainId },
        { projection: { siteNotices: 1 } },
    );
    return normalizeSiteNotices(doc?.siteNotices);
}

export async function saveSiteNotices(
    domainId: string,
    rawNotices: unknown,
): Promise<SiteNoticeItem[]> {
    await ensureDiamondIndexes();
    const now = new Date();
    const normalized = normalizeSiteNotices(rawNotices, now.toISOString());
    await db.collection(DIAMOND_CONFIG_COLL).updateOne(
        { _id: domainId },
        {
            $set: {
                domainId,
                siteNotices: normalized,
                updatedAt: now,
            },
        },
        { upsert: true },
    );
    return normalized;
}

export async function setDiamondFocusLock(
    domainId: string,
    input: {
        scope: 'global' | 'group';
        groupName?: string;
        enabled: boolean;
        durationHours?: number; // 0 or omitted => manual unlock
        reason?: string;
        actorUid: number;
        actorName: string;
    },
): Promise<DiamondConfig> {
    await ensureDiamondIndexes();
    const current = await loadDiamondConfig(domainId);
    const now = new Date();
    const hours = Number(input.durationHours) || 0;
    const until = input.enabled && hours > 0
        ? new Date(now.getTime() + Math.min(24, hours) * 3600 * 1000)
        : null;
    const lockObj: DiamondFocusLock = {
        enabled: Boolean(input.enabled),
        until,
        reason: String(input.reason ?? '').trim().slice(0, 120),
        updatedBy: input.actorUid,
        updatedByName: String(input.actorName ?? '').trim().slice(0, 60),
        updatedAt: now,
    };

    if (input.scope === 'global') {
        current.globalFocusLock = lockObj;
    } else {
        const gName = String(input.groupName ?? '').trim().slice(0, 120);
        if (!gName) throw new Error('groupName_required');
        if (lockObj.enabled) {
            current.groupFocusLocks[gName] = lockObj;
        } else {
            delete current.groupFocusLocks[gName];
        }
    }

    await db.collection(DIAMOND_CONFIG_COLL).updateOne(
        { _id: domainId },
        {
            $set: {
                domainId,
                enabled: current.enabled,
                dailyGameLimit: current.dailyGameLimit,
                critRate: current.critRate,
                dropRanges: current.dropRanges,
                globalFocusLock: current.globalFocusLock,
                groupFocusLocksList: groupLocksToList(current.groupFocusLocks),
                voucherTemplates: current.voucherTemplates,
                updatedAt: now,
            },
            $unset: { groupFocusLocks: '' },
        },
        { upsert: true },
    );
    return current;
}

export async function saveVoucherTemplate(
    domainId: string,
    input: {
        action: 'save' | 'toggle' | 'delete';
        id?: string;
        title?: string;
        description?: string;
        rarity?: ItemRarity;
        enabled?: boolean;
        stock?: number;
        dropWeight?: number;
    },
): Promise<DiamondConfig> {
    await ensureDiamondIndexes();
    const current = await loadDiamondConfig(domainId);
    const list = current.voucherTemplates.slice();
    const targetId = String(input.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);

    if (input.action === 'delete') {
        if (!targetId) throw new Error('invalid_template_id');
        current.voucherTemplates = list.filter((t) => t.id !== targetId);
    } else if (input.action === 'toggle') {
        const idx = list.findIndex((t) => t.id === targetId);
        if (idx < 0) throw new Error('template_not_found');
        list[idx] = { ...list[idx], enabled: typeof input.enabled === 'boolean' ? input.enabled : !list[idx].enabled };
        current.voucherTemplates = list;
    } else {
        const existingIdx = targetId ? list.findIndex((t) => t.id === targetId) : -1;
        const tplId = existingIdx >= 0
            ? list[existingIdx].id
            : (targetId || `v_${Date.now().toString(36)}_${randomInt(100, 999)}`);
        const normalized = normalizeVoucherTemplate({
            id: tplId,
            title: input.title,
            description: input.description,
            rarity: input.rarity,
            enabled: input.enabled !== false,
            stock: input.stock ?? -1,
            issuedCount: existingIdx >= 0 ? list[existingIdx].issuedCount : 0,
            dropWeight: input.dropWeight ?? 10,
        });
        if (!normalized) throw new Error('invalid_template_title');
        if (existingIdx >= 0) {
            list[existingIdx] = normalized;
        } else {
            if (list.length >= 30) throw new Error('too_many_templates');
            list.push(normalized);
        }
        current.voucherTemplates = list;
    }

    const now = new Date();
    await db.collection(DIAMOND_CONFIG_COLL).updateOne(
        { _id: domainId },
        {
            $set: {
                domainId,
                enabled: current.enabled,
                dailyGameLimit: current.dailyGameLimit,
                critRate: current.critRate,
                dropRanges: current.dropRanges,
                globalFocusLock: current.globalFocusLock,
                groupFocusLocksList: groupLocksToList(current.groupFocusLocks),
                voucherTemplates: current.voucherTemplates,
                updatedAt: now,
            },
            $unset: { groupFocusLocks: '' },
        },
        { upsert: true },
    );
    return current;
}

/** 原子扣减特权券库存并增加已发放数；若库存为 -1（不限）则直接通过。 */
export async function tryClaimVoucherTemplateStock(
    domainId: string,
    templateId: string,
): Promise<DiamondVoucherTemplate | null> {
    await ensureDiamondIndexes();
    // 先尝试限量库存 (>0)
    const limited = await db.collection(DIAMOND_CONFIG_COLL).findOneAndUpdate(
        {
            _id: domainId,
            voucherTemplates: { $elemMatch: { id: templateId, enabled: true, stock: { $gt: 0 } } },
        },
        {
            $inc: {
                'voucherTemplates.$.stock': -1,
                'voucherTemplates.$.issuedCount': 1,
            },
            $set: { updatedAt: new Date() },
        },
        { returnDocument: 'after' },
    );
    if (limited) {
        return configDocToConfig(limited).voucherTemplates.find((t) => t.id === templateId) || null;
    }
    // 再尝试无限库存 (-1)
    const unlimited = await db.collection(DIAMOND_CONFIG_COLL).findOneAndUpdate(
        {
            _id: domainId,
            voucherTemplates: { $elemMatch: { id: templateId, enabled: true, stock: -1 } },
        },
        {
            $inc: { 'voucherTemplates.$.issuedCount': 1 },
            $set: { updatedAt: new Date() },
        },
        { returnDocument: 'after' },
    );
    if (unlimited) {
        return configDocToConfig(unlimited).voucherTemplates.find((t) => t.id === templateId) || null;
    }
    return null;
}

export async function getOrCreateAccount(
    domainId: string,
    uid: number,
    now: Date = new Date(),
): Promise<DiamondAccountDoc> {
    await ensureDiamondIndexes();
    const id = accountDocId(domainId, uid);
    const currentSeasonKey = getSeasonKey(now);
    const today = getDayKey(now);
    const existing = await db.collection(DIAMOND_ACCOUNT_COLL).findOne({ _id: id });
    if (existing) {
        return settleAccountIfNeeded(existing, now);
    }

    const fresh: DiamondAccountDoc = {
        _id: id,
        domainId,
        uid,
        balance: 0,
        seasonPoints: 0,
        seasonKey: currentSeasonKey,
        lifetimeEarned: 0,
        highestTierId: 'bronze',
        highestTierOrder: 0,
        kingMarks: [],
        quarterMedals: [],
        claimedMilestones: [],
        promotedTiers: [],
        boxPityCounter: 0,
        equippedFrameId: '',
        equippedTitleId: '',
        equippedBannerId: '',
        equippedCardId: '',
        dailyPlayDate: today,
        dailyPlayCount: 0,
        seasonHistory: [],
        createdAt: now,
        updatedAt: now,
    };

    await db.collection(DIAMOND_ACCOUNT_COLL).updateOne(
        { _id: id },
        { $setOnInsert: fresh },
        { upsert: true },
    );
    const doc = await db.collection(DIAMOND_ACCOUNT_COLL).findOne({ _id: id });
    return settleAccountIfNeeded(doc || fresh, now);
}

export async function appendLedger(entry: Omit<DiamondLedgerDoc, '_id'>): Promise<DiamondLedgerDoc> {
    await ensureDiamondIndexes();
    const doc: DiamondLedgerDoc = { _id: new ObjectId(), ...entry };
    await db.collection(DIAMOND_LEDGER_COLL).insertOne(doc);
    return doc;
}

export interface AwardFirstAcInput {
    domainId: string;
    uid: number;
    pid: number;
    source: DiamondProblemSource;
    rid?: string | ObjectId;
    pdoc?: {
        docId?: number;
        pid?: string | number | null;
        title?: string;
        difficulty?: unknown;
        owner?: number;
        tag?: unknown;
        config?: unknown;
    } | null;
    questionCount?: number;
    skipStaffCheck?: boolean;
    now?: Date;
}

export interface FirstAcPromotionInfo {
    tierId: DiamondTierId;
    tierName: string;
    bonus: number;
    unlockLabel: string;
}

export interface FirstAcDropResult {
    awarded: boolean;
    reason?: string;
    drop?: {
        domainId: string;
        uid: number;
        pid: number;
        rid?: string;
        source: DiamondProblemSource;
        band: DiamondDropBand;
        baseAmount: number;
        isCrit: boolean;
        amount: number;
        seasonPointsDelta: number;
        bonusEvent: FirstAcBonusEventTag | null;
        balanceAfter: number;
        seasonPointsAfter: number;
        tier: TierSnapshot;
        promotedTo: FirstAcPromotionInfo | null;
        totalBonus: number;
        createdAt: Date;
    };
}

/**
 * 首 AC 掉钻主入口：被 record/judge 监听与 scratchTraining 审核通过回调共同调用。
 * 保证：(1) 唯一索引原子防重；(2) 暴击/段位晋级礼盒自动入账；(3) 晋级礼盒仅增 balance 不增 seasonPoints。
 */
export async function awardFirstAcDiamond(input: AwardFirstAcInput): Promise<FirstAcDropResult> {
    await ensureDiamondIndexes();
    const { domainId, uid, pid, source } = input;
    if (!domainId || !Number.isInteger(uid) || uid <= 1 || !Number.isInteger(pid) || pid <= 0) {
        return { awarded: false, reason: 'invalid_params' };
    }
    if (input.pdoc && input.pdoc.owner === uid) {
        return { awarded: false, reason: 'problem_owner' };
    }

    const config = await loadDiamondConfig(domainId);
    if (!config.enabled) {
        return { awarded: false, reason: 'disabled' };
    }
    if (!input.skipStaffCheck) {
        const isStaff = await isDiamondStaffUid(domainId, uid);
        if (isStaff) return { awarded: false, reason: 'staff_excluded' };
    }
    const forfeitedFirstAc = await db.collection('dtoj_code_verify_state' as any).findOne(
        { _id: `${domainId}:${uid}:${pid}`, diamondForfeited: true },
        { projection: { _id: 1 } },
    );
    if (forfeitedFirstAc) {
        return { awarded: false, reason: 'verify_diamond_forfeited' };
    }

    const now = input.now || new Date();
    const effective = resolveEffectiveAcDropConfig(config, now.getTime());
    if (effective.dailyFirstAcLimit > 0) {
        const existingFirstAc = await db.collection(DIAMOND_FIRST_AC_COLL).findOne(
            { domainId, uid, pid },
            { projection: { _id: 1 } },
        );
        if (existingFirstAc) {
            return { awarded: false, reason: 'already_awarded' };
        }
        const dayStartUtc = getShanghaiDayStartUtc(now);
        const todayDropCount = await db.collection(DIAMOND_FIRST_AC_COLL).countDocuments({
            domainId,
            uid,
            createdAt: { $gte: dayStartUtc },
        });
        if (todayDropCount >= effective.dailyFirstAcLimit) {
            return { awarded: false, reason: 'daily_first_ac_limit' };
        }
    }
    const account = await getOrCreateAccount(domainId, uid, now);
    const seasonKey = account.seasonKey;

    const band = classifyProblemDropBand({
        source,
        pdoc: input.pdoc,
        questionCount: input.questionCount,
    });
    const rolled = rollFirstAcDrop(band, effective);
    const rawSeasonPointsDelta = computeFirstAcSeasonPoints(rolled, band, config, effective);
    const prePartial = await db.collection(DIAMOND_PARTIAL_CHALLENGE_COLL).findOne(
        { domainId, uid, pid },
        { projection: { amount: 1, seasonPointsDelta: 1 } },
    );
    const deductedAmount = prePartial && Number(prePartial.amount) > 0 ? Number(prePartial.amount) : 0;
    const deductedSeasonPoints = prePartial && Number(prePartial.seasonPointsDelta) > 0 ? Number(prePartial.seasonPointsDelta) : 0;
    const netAmount = deductedAmount > 0 ? Math.max(1, rolled.amount - deductedAmount) : rolled.amount;
    const seasonPointsDelta = deductedSeasonPoints > 0
        ? Math.max(1, rawSeasonPointsDelta - deductedSeasonPoints)
        : rawSeasonPointsDelta;
    const ridHex = input.rid ? String(input.rid) : undefined;
    const problemTitle = String(input.pdoc?.title || `题目 #${pid}`).slice(0, 100);

    const firstAcDoc: DiamondFirstAcDoc = {
        _id: new ObjectId(),
        domainId,
        uid,
        pid,
        source,
        ...(ridHex ? { rid: ridHex } : {}),
        problemTitle,
        band: rolled.band,
        baseAmount: rolled.baseAmount,
        isCrit: rolled.isCrit,
        amount: netAmount,
        seasonPointsDelta,
        bonusEvent: effective.bonusEvent,
        promotedTo: null,
        seasonKey,
        createdAt: now,
    };

    try {
        await db.collection(DIAMOND_FIRST_AC_COLL).insertOne(firstAcDoc);
    } catch (err: any) {
        if (err?.code === 11000) {
            return { awarded: false, reason: 'already_awarded' };
        }
        throw err;
    }

    const updatedAcc = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id },
        {
            $inc: {
                balance: netAmount,
                seasonPoints: seasonPointsDelta,
                lifetimeEarned: netAmount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    const afterDrop = updatedAcc || {
        ...account,
        balance: account.balance + netAmount,
        seasonPoints: account.seasonPoints + seasonPointsDelta,
        lifetimeEarned: account.lifetimeEarned + netAmount,
    };
    const prevPoints = Math.max(0, afterDrop.seasonPoints - seasonPointsDelta);
    const newPoints = afterDrop.seasonPoints;
    const tierSnap = getTierByPoints(newPoints);

    // 写入首 AC 流水
    const sourceLabel = source === 'scratch' ? 'Scratch 作品通过' : (source === 'objective' ? '客观题满分' : '首 AC 掉落');
    const eventSuffix = effective.bonusEvent ? ` · 🔥 ${effective.bonusEvent.title}` : '';
    const critSuffix = rolled.isCrit
        ? (effective.bonusEvent ? '（节日超级暴击！）' : '（双倍暴击！）')
        : '';
    const partialDeductSuffix = deductedAmount > 0 ? ` · 已扣减破冰预支 ${deductedAmount} 钻` : '';
    await appendLedger({
        domainId,
        uid,
        kind: 'first_ac',
        deltaBalance: netAmount,
        deltaSeasonPoints: seasonPointsDelta,
        balanceAfter: afterDrop.balance,
        seasonPointsAfter: newPoints,
        seasonKey,
        title: `${sourceLabel} · ${problemTitle}${eventSuffix}${critSuffix}`,
        detail: `基础 +${rolled.baseAmount}${rolled.isCrit ? ' × 2 暴击' : ''}${effective.bonusEvent ? ` · 活动 ×${band === 'basic' ? effective.bonusEvent.basicDropMultiplier : effective.bonusEvent.dropMultiplier}` : ''}${partialDeductSuffix}${seasonPointsDelta !== netAmount ? ` · 段位分 +${seasonPointsDelta}` : ''}`,
        refId: ridHex || `p:${pid}`,
        meta: {
            pid,
            source,
            band: rolled.band,
            baseAmount: rolled.baseAmount,
            isCrit: rolled.isCrit,
            deductedAmount,
            seasonPointsDelta,
            ...(effective.bonusEvent ? { bonusEvent: effective.bonusEvent } : {}),
        },
        createdAt: now,
    });

    // 检查段位晋级礼盒、历史最高段位与王者印记
    const crossed = getCrossedTierPromotions(prevPoints, newPoints, afterDrop.promotedTiers || []);
    let totalBonus = 0;
    let promotedTo: FirstAcPromotionInfo | null = null;
    let finalBalance = afterDrop.balance;

    const addPromotedIds: DiamondTierId[] = [];
    for (const t of crossed) {
        totalBonus += t.promoteBonus;
        addPromotedIds.push(t.id);
        promotedTo = {
            tierId: t.id,
            tierName: t.name,
            bonus: totalBonus,
            unlockLabel: t.unlockLabel,
        };
    }

    const needHighestUpdate = tierSnap.order > (afterDrop.highestTierOrder || 0);
    const needKingMark = tierSnap.tierId === 'king' && !(afterDrop.kingMarks || []).includes(seasonKey);

    if (totalBonus > 0 || needHighestUpdate || needKingMark) {
        const setFields: Record<string, unknown> = { updatedAt: now };
        if (needHighestUpdate) {
            setFields.highestTierId = tierSnap.tierId;
            setFields.highestTierOrder = tierSnap.order;
        }
        const updateOps: Record<string, unknown> = { $set: setFields };
        if (totalBonus > 0) {
            // 晋级礼盒仅增加可用紫钻与累计产钻，不增加当月赛季分
            updateOps.$inc = { balance: totalBonus, lifetimeEarned: totalBonus };
        }
        const addToSet: Record<string, unknown> = {};
        if (addPromotedIds.length) addToSet.promotedTiers = { $each: addPromotedIds };
        if (needKingMark) addToSet.kingMarks = seasonKey;
        if (Object.keys(addToSet).length) updateOps.$addToSet = addToSet;

        const afterPromo = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: account._id },
            updateOps as any,
            { returnDocument: 'after' },
        );
        if (afterPromo) finalBalance = afterPromo.balance;

        if (totalBonus > 0 && promotedTo) {
            await appendLedger({
                domainId,
                uid,
                kind: 'promote_bonus',
                deltaBalance: totalBonus,
                deltaSeasonPoints: 0,
                balanceAfter: finalBalance,
                seasonPointsAfter: newPoints,
                seasonKey,
                title: `晋级「${promotedTo.tierName}」礼盒`,
                detail: `${promotedTo.unlockLabel}，礼盒 +${totalBonus} 紫钻`,
                refId: `${seasonKey}:${promotedTo.tierId}`,
                meta: { crossedTiers: addPromotedIds },
                createdAt: now,
            });
            await db.collection(DIAMOND_FIRST_AC_COLL).updateOne(
                { _id: firstAcDoc._id },
                { $set: { promotedTo } },
            );
        }
    }

    return {
        awarded: true,
        drop: {
            domainId,
            uid,
            pid,
            rid: ridHex,
            source,
            band: rolled.band,
            baseAmount: rolled.baseAmount,
            isCrit: rolled.isCrit,
            amount: netAmount,
            seasonPointsDelta,
            bonusEvent: effective.bonusEvent,
            balanceAfter: finalBalance,
            seasonPointsAfter: newPoints,
            tier: tierSnap,
            promotedTo,
            totalBonus,
            createdAt: now,
        },
    };
}

export interface AwardPartialChallengeInput {
    domainId: string;
    uid: number;
    pid: number;
    source: DiamondProblemSource;
    rid?: string | ObjectId;
    pdoc?: any;
    score?: number;
    isArtwork?: boolean;
    now?: Date;
    skipStaffCheck?: boolean;
}

export interface PartialChallengeDropResult {
    awarded: boolean;
    reason?: string;
    drop?: {
        domainId: string;
        uid: number;
        pid: number;
        rid?: string;
        source: DiamondProblemSource;
        difficulty: number;
        amount: number;
        seasonPointsDelta: number;
        balanceAfter: number;
        seasonPointsAfter: number;
        tier: TierSnapshot;
        promotedTo: FirstAcPromotionInfo | null;
        totalBonus: number;
        createdAt: Date;
    };
}

/**
 * 中高阶题（d3+）挑战破冰紫钻掉落：
 * - 自动评测题首次达到 >=50 分（未 AC）或人工审核作品题首次获评「基础达标」时触发；
 * - d2 发 2 紫钻 + 2 段位分，d3/d4 发 3 紫钻 + 4 段位分，d5+ 发 6 紫钻 + 8 段位分；
 * - 唯一索引 (domainId, uid, pid) 原子防重，后续 AC/满贯时在 awardFirstAcDiamond 中自动扣减预支，零通胀。
 */
export async function awardPartialChallengeDiamond(
    input: AwardPartialChallengeInput,
): Promise<PartialChallengeDropResult> {
    await ensureDiamondIndexes();
    const { domainId, uid, pid, source } = input;
    if (!domainId || !Number.isInteger(uid) || uid <= 1 || !Number.isInteger(pid) || pid <= 0) {
        return { awarded: false, reason: 'invalid_params' };
    }
    if (!input.pdoc || input.pdoc.owner === uid) {
        return { awarded: false, reason: 'problem_owner' };
    }
    if (!isChallengePartialEligibleProblem(input.pdoc)) {
        return { awarded: false, reason: 'not_eligible_difficulty' };
    }
    if (!input.isArtwork) {
        const sc = Number(input.score) || 0;
        if (sc < CHALLENGE_PARTIAL_MIN_SCORE || sc >= 100) {
            return { awarded: false, reason: 'score_out_of_range' };
        }
    }
    const config = await loadDiamondConfig(domainId);
    if (!config.enabled) {
        return { awarded: false, reason: 'disabled' };
    }
    if (!input.skipStaffCheck) {
        const isStaff = await isDiamondStaffUid(domainId, uid);
        if (isStaff) return { awarded: false, reason: 'staff_excluded' };
    }
    const forfeitedPartial = await db.collection('dtoj_code_verify_state' as any).findOne(
        { _id: `${domainId}:${uid}:${pid}`, diamondForfeited: true },
        { projection: { _id: 1 } },
    );
    if (forfeitedPartial) {
        return { awarded: false, reason: 'verify_diamond_forfeited' };
    }
    const existingFirstAc = await db.collection(DIAMOND_FIRST_AC_COLL).findOne(
        { domainId, uid, pid },
        { projection: { _id: 1 } },
    );
    if (existingFirstAc) {
        return { awarded: false, reason: 'already_first_ac' };
    }

    const now = input.now || new Date();
    const difficulty = resolveProblemDifficultyNum(input.pdoc);
    const amount = difficulty >= 5 ? 6 : (difficulty >= 3 ? 3 : 2);
    const seasonPointsDelta = difficulty >= 5 ? 8 : (difficulty >= 3 ? 4 : 2);
    const account = await getOrCreateAccount(domainId, uid, now);
    const seasonKey = account.seasonKey;
    const ridHex = input.rid ? String(input.rid) : undefined;
    const problemTitle = String(input.pdoc?.title || `题目 #${pid}`).slice(0, 100);

    const partialDoc: DiamondPartialChallengeDoc = {
        _id: new ObjectId(),
        domainId,
        uid,
        pid,
        source,
        ...(ridHex ? { rid: ridHex } : {}),
        problemTitle,
        difficulty,
        amount,
        seasonPointsDelta,
        promotedTo: null,
        seasonKey,
        createdAt: now,
    };

    try {
        await db.collection(DIAMOND_PARTIAL_CHALLENGE_COLL).insertOne(partialDoc);
    } catch (err: any) {
        if (err?.code === 11000) {
            return { awarded: false, reason: 'already_awarded' };
        }
        throw err;
    }

    const updatedAcc = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id },
        {
            $inc: {
                balance: amount,
                seasonPoints: seasonPointsDelta,
                lifetimeEarned: amount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );
    const afterDrop = updatedAcc || {
        ...account,
        balance: account.balance + amount,
        seasonPoints: account.seasonPoints + seasonPointsDelta,
        lifetimeEarned: account.lifetimeEarned + amount,
    };
    const prevPoints = Math.max(0, afterDrop.seasonPoints - seasonPointsDelta);
    const newPoints = afterDrop.seasonPoints;
    const tierSnap = getTierByPoints(newPoints);

    const label = input.isArtwork
        ? (source === 'scratch' ? 'Scratch 作品基础达标' : 'Python 作品基础达标')
        : '高阶题挑战破冰';
    await appendLedger({
        domainId,
        uid,
        kind: 'partial_challenge',
        deltaBalance: amount,
        deltaSeasonPoints: seasonPointsDelta,
        balanceAfter: afterDrop.balance,
        seasonPointsAfter: newPoints,
        seasonKey,
        title: `${label} · ${problemTitle}`,
        detail: `挑战破冰 +${amount} 紫钻 · 段位分 +${seasonPointsDelta}（AC/满贯后补齐剩余掉落）`,
        refId: ridHex || `partial:${pid}`,
        meta: {
            pid,
            source,
            difficulty,
            score: input.score,
            isArtwork: Boolean(input.isArtwork),
            seasonPointsDelta,
        },
        createdAt: now,
    });

    const crossed = getCrossedTierPromotions(prevPoints, newPoints, afterDrop.promotedTiers || []);
    let totalBonus = 0;
    let promotedTo: FirstAcPromotionInfo | null = null;
    let finalBalance = afterDrop.balance;
    const addPromotedIds: DiamondTierId[] = [];
    for (const t of crossed) {
        totalBonus += t.promoteBonus;
        addPromotedIds.push(t.id);
        promotedTo = {
            tierId: t.id,
            tierName: t.name,
            bonus: totalBonus,
            unlockLabel: t.unlockLabel,
        };
    }
    const needHighestUpdate = tierSnap.order > (afterDrop.highestTierOrder || 0);
    const needKingMark = tierSnap.tierId === 'king' && !(afterDrop.kingMarks || []).includes(seasonKey);
    if (totalBonus > 0 || needHighestUpdate || needKingMark) {
        const setFields: Record<string, unknown> = { updatedAt: now };
        if (needHighestUpdate) {
            setFields.highestTierId = tierSnap.tierId;
            setFields.highestTierOrder = tierSnap.order;
        }
        const updateOps: Record<string, unknown> = { $set: setFields };
        if (totalBonus > 0) {
            updateOps.$inc = { balance: totalBonus, lifetimeEarned: totalBonus };
        }
        const addToSet: Record<string, unknown> = {};
        if (addPromotedIds.length) addToSet.promotedTiers = { $each: addPromotedIds };
        if (needKingMark) addToSet.kingMarks = seasonKey;
        if (Object.keys(addToSet).length) updateOps.$addToSet = addToSet;
        const afterPromo = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: account._id },
            updateOps as any,
            { returnDocument: 'after' },
        );
        if (afterPromo) finalBalance = afterPromo.balance;
        if (totalBonus > 0 && promotedTo) {
            await appendLedger({
                domainId,
                uid,
                kind: 'promote_bonus',
                deltaBalance: totalBonus,
                deltaSeasonPoints: 0,
                balanceAfter: finalBalance,
                seasonPointsAfter: newPoints,
                seasonKey,
                title: `晋级「${promotedTo.tierName}」礼盒`,
                detail: `${promotedTo.unlockLabel}，礼盒 +${totalBonus} 紫钻`,
                refId: `${seasonKey}:${promotedTo.tierId}`,
                meta: { crossedTiers: addPromotedIds },
                createdAt: now,
            });
            await db.collection(DIAMOND_PARTIAL_CHALLENGE_COLL).updateOne(
                { _id: partialDoc._id },
                { $set: { promotedTo } },
            );
        }
    }

    return {
        awarded: true,
        drop: {
            domainId,
            uid,
            pid,
            rid: ridHex,
            source,
            difficulty,
            amount,
            seasonPointsDelta,
            balanceAfter: finalBalance,
            seasonPointsAfter: newPoints,
            tier: tierSnap,
            promotedTo,
            totalBonus,
            createdAt: now,
        },
    };
}

export interface RecordDiamondDropView {
    rid: string;
    pid: number;
    uid: number;
    source: DiamondProblemSource | 'onboarding';
    band: DiamondDropBand;
    baseAmount: number;
    isCrit: boolean;
    amount: number;
    seasonPointsDelta: number;
    bonusEvent: FirstAcBonusEventTag | null;
    promotedTo: FirstAcPromotionInfo | null;
    isPartialChallenge?: boolean;
    createdAt: string;
}

export async function getRecordDiamondDrop(
    domainId: string,
    rid: string | ObjectId,
    uid?: number,
): Promise<RecordDiamondDropView | null> {
    await ensureDiamondIndexes();
    const ridHex = String(rid || '').trim();
    if (!ridHex) return null;
    const query: Record<string, unknown> = { domainId, rid: ridHex };
    if (typeof uid === 'number' && uid > 0) query.uid = uid;
    const doc = await db.collection(DIAMOND_FIRST_AC_COLL).findOne(query as any);
    if (doc) {
        return {
            rid: doc.rid || ridHex,
            pid: doc.pid,
            uid: doc.uid,
            source: doc.source,
            band: doc.band,
            baseAmount: doc.baseAmount,
            isCrit: doc.isCrit,
            amount: doc.amount,
            seasonPointsDelta: typeof doc.seasonPointsDelta === 'number' ? doc.seasonPointsDelta : doc.amount,
            bonusEvent: doc.bonusEvent || null,
            promotedTo: doc.promotedTo || null,
            createdAt: formatDateTimeCN(doc.createdAt),
        };
    }
    const partialDoc = await db.collection(DIAMOND_PARTIAL_CHALLENGE_COLL).findOne(query as any);
    if (!partialDoc) return null;
    return {
        rid: partialDoc.rid || ridHex,
        pid: partialDoc.pid,
        uid: partialDoc.uid,
        source: partialDoc.source,
        band: partialDoc.difficulty >= 5 ? 'advanced' : 'medium',
        baseAmount: partialDoc.amount,
        isCrit: false,
        amount: partialDoc.amount,
        seasonPointsDelta: partialDoc.seasonPointsDelta,
        bonusEvent: null,
        promotedTo: partialDoc.promotedTo || null,
        isPartialChallenge: true,
        createdAt: formatDateTimeCN(partialDoc.createdAt),
    };
}

export interface GrantCatalogItemResult {
    item: DiamondCatalogItem;
    isDuplicate: boolean;
    refundDiamonds: number;
    balanceAfter: number;
}

/**
 * 发放装扮或闪卡；若学生已拥有，自动折算返钻入 balance（绝不改变 seasonPoints）。
 */
export async function grantCatalogItem(
    domainId: string,
    uid: number,
    itemId: string,
    sourceLabel: string,
    now: Date = new Date(),
): Promise<GrantCatalogItemResult> {
    await ensureDiamondIndexes();
    const item = getCatalogItemById(itemId);
    if (!item) throw new Error(`Unknown catalog item: ${itemId}`);

    const invId = inventoryDocId(domainId, uid, item.id);
    const before = await db.collection(DIAMOND_INVENTORY_COLL).findOneAndUpdate(
        { _id: invId },
        {
            $inc: { count: 1 },
            $set: { lastObtainedAt: now },
            $setOnInsert: {
                domainId,
                uid,
                itemId: item.id,
                kind: item.kind,
                rarity: item.rarity,
                firstObtainedAt: now,
            },
        },
        { upsert: true, returnDocument: 'before' },
    );

    const isDuplicate = Boolean(before);
    const refundDiamonds = isDuplicate ? DUPLICATE_REFUND[item.rarity] : 0;
    const account = await getOrCreateAccount(domainId, uid, now);
    let balanceAfter = account.balance;

    if (refundDiamonds > 0) {
        const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: account._id },
            {
                $inc: { balance: refundDiamonds, lifetimeEarned: refundDiamonds },
                $set: { updatedAt: now },
            },
            { returnDocument: 'after' },
        );
        balanceAfter = updated ? updated.balance : account.balance + refundDiamonds;
        await appendLedger({
            domainId,
            uid,
            kind: 'duplicate_refund',
            deltaBalance: refundDiamonds,
            deltaSeasonPoints: 0,
            balanceAfter,
            seasonPointsAfter: account.seasonPoints,
            seasonKey: account.seasonKey,
            title: `重复收藏折算 · ${item.name}`,
            detail: `${sourceLabel}抽到重复 ${item.rarity} 收藏，自动折算 +${refundDiamonds} 紫钻`,
            refId: item.id,
            meta: { itemId: item.id, rarity: item.rarity, kind: item.kind },
            createdAt: now,
        });
    }

    return { item, isDuplicate, refundDiamonds, balanceAfter };
}

export async function listUserInventory(domainId: string, uid: number): Promise<DiamondInventoryDoc[]> {
    await ensureDiamondIndexes();
    return db.collection(DIAMOND_INVENTORY_COLL)
        .find({ domainId, uid })
        .toArray();
}

export async function equipUserCosmetic(
    domainId: string,
    uid: number,
    kind: 'frame' | 'title' | 'card',
    itemId: string,
    allowAnyOwned = false,
): Promise<{
    equippedFrameId: string;
    equippedTitleId: string;
    equippedCardId: string;
    frame: DiamondFrameItem | null;
    title: DiamondTitleItem | null;
    card: DiamondCardItem | null;
}> {
    await ensureDiamondIndexes();
    const account = await getOrCreateAccount(domainId, uid);
    const cleanId = String(itemId || '').trim();
    if (cleanId) {
        const item = getCatalogItemById(cleanId);
        if (!item || item.kind !== kind) {
            throw new Error('invalid_cosmetic');
        }
        if (kind === 'card' && item.rarity !== 'SR' && item.rarity !== 'SSR') {
            throw new Error('card_rarity_too_low');
        }
        if (!allowAnyOwned) {
            const owned = await db.collection(DIAMOND_INVENTORY_COLL).findOne({
                _id: inventoryDocId(domainId, uid, cleanId),
            });
            if (!owned) {
                throw new Error('not_owned');
            }
        }
    }

    const field = kind === 'frame' ? 'equippedFrameId' : (kind === 'title' ? 'equippedTitleId' : 'equippedCardId');
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id },
        { $set: { [field]: cleanId, updatedAt: new Date() } },
        { returnDocument: 'after' },
    );
    const equippedFrameId = updated?.equippedFrameId ?? (kind === 'frame' ? cleanId : account.equippedFrameId);
    const equippedTitleId = updated?.equippedTitleId ?? (kind === 'title' ? cleanId : account.equippedTitleId);
    const equippedCardId = updated?.equippedCardId ?? (kind === 'card' ? cleanId : (account.equippedCardId || ''));
    const cardRaw = getCardById(equippedCardId);
    const cardUrlMap = cardRaw ? await listCardImageUrlsForDomain(domainId) : null;
    return {
        equippedFrameId,
        equippedTitleId,
        equippedCardId,
        frame: getFrameById(equippedFrameId),
        title: getTitleById(equippedTitleId),
        card: cardRaw && cardUrlMap ? resolveCardWithImages(cardRaw, cardUrlMap) : cardRaw,
    };
}

export const BANNER_ASSETS_DIRS = [
    path.resolve(__dirname, '..', 'dtoj-home', 'assets', 'banners'),
    path.join(__dirname, 'assets', 'banners'),
];
export const BANNER_ASSETS_DIR = BANNER_ASSETS_DIRS[0];
const BANNER_IMG_EXTS = ['.webp', '.jpg', '.jpeg', '.png'];
const BANNER_MIME_BY_EXT: Record<string, string> = {
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
};
const BANNER_MAX_BYTES = 6 * 1024 * 1024;
let bannerFileCache: { expiresAt: number; map: Map<string, { file: string; mtimeMs: number }> } = {
    expiresAt: 0,
    map: new Map(),
};

export function invalidateBannerFileCache(): void {
    bannerFileCache = { expiresAt: 0, map: new Map() };
}

function bannerDocId(domainId: string, bannerId: string): string {
    return `${domainId}:${bannerId}`;
}

function getLocalBannerFileMap(): Map<string, { file: string; mtimeMs: number }> {
    const now = Date.now();
    if (bannerFileCache.expiresAt > now) return bannerFileCache.map;
    const map = new Map<string, { file: string; mtimeMs: number }>();
    for (const dir of BANNER_ASSETS_DIRS) {
        try {
            if (!fs.existsSync(dir)) continue;
            const files = fs.readdirSync(dir);
            for (const ext of BANNER_IMG_EXTS) {
                for (const file of files) {
                    if (!file.toLowerCase().endsWith(ext)) continue;
                    const base = file.slice(0, -ext.length);
                    if (map.has(base)) continue;
                    let mtimeMs = 0;
                    try { mtimeMs = fs.statSync(path.join(dir, file)).mtimeMs; } catch { /* ignore */ }
                    map.set(base, { file, mtimeMs });
                }
            }
        } catch {
            // 本地插画目录读取失败时优雅回退
        }
    }
    bannerFileCache = { expiresAt: now + 3_000, map };
    return map;
}

export function resolveBannerAssetFilePath(filename: string): string | null {
    const clean = String(filename || '').trim();
    if (!/^[a-z0-9_-]+\.(?:webp|jpg|jpeg|png)$/i.test(clean)) return null;
    for (const dir of BANNER_ASSETS_DIRS) {
        const fullPath = path.join(dir, clean);
        if (fullPath.startsWith(dir) && fs.existsSync(fullPath)) {
            return fullPath;
        }
    }
    return null;
}

function parseBannerDataUrl(dataUrl: string): { ext: string; mime: string; buf: Buffer; normalizedDataUrl: string } {
    const trimmed = String(dataUrl || '').trim();
    const match = /^data:image\/(webp|jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
    if (!match) throw new Error('invalid_image_format');
    const rawType = match[1].toLowerCase();
    const ext = rawType === 'jpeg' || rawType === 'jpg' ? '.jpg' : (rawType === 'png' ? '.png' : '.webp');
    const mime = BANNER_MIME_BY_EXT[ext] || 'image/webp';
    const cleanB64 = match[2].replace(/\s+/g, '');
    const buf = Buffer.from(cleanB64, 'base64');
    if (!buf.length || buf.length > BANNER_MAX_BYTES) throw new Error('image_too_large');
    return { ext, mime, buf, normalizedDataUrl: `data:${mime};base64,${cleanB64}` };
}

const BANNER_ASSET_CACHE_MAX = 160;
const bannerAssetMemCache = new Map<string, { buf: Buffer; mime: string; etag: string }>();

function computeBannerEtag(buf: Buffer): string {
    return `"${createHash('sha1').update(buf).digest('base64url').slice(0, 20)}"`;
}

function setBannerAssetMemCache(key: string, entry: { buf: Buffer; mime: string; etag: string }): void {
    if (bannerAssetMemCache.has(key)) bannerAssetMemCache.delete(key);
    bannerAssetMemCache.set(key, entry);
    if (bannerAssetMemCache.size > BANNER_ASSET_CACHE_MAX) {
        const oldestKey = bannerAssetMemCache.keys().next().value;
        if (oldestKey) bannerAssetMemCache.delete(oldestKey);
    }
}

export function invalidateBannerAssetCache(domainId?: string, bannerId?: string): void {
    if (!domainId || !bannerId) {
        bannerAssetMemCache.clear();
        return;
    }
    const prefix = `${domainId}:${bannerId}:`;
    for (const key of bannerAssetMemCache.keys()) {
        if (key.startsWith(prefix)) bannerAssetMemCache.delete(key);
    }
}

function buildBannerAssetUrl(domainId: string, filename: string, versionMs?: number, isThumb = false): string {
    const prefix = domainId && domainId !== 'system' ? `/d/${encodeURIComponent(domainId)}` : '';
    const params: string[] = [];
    if (versionMs) params.push(`v=${Math.floor(versionMs)}`);
    if (isThumb) params.push('thumb=1');
    const qs = params.length ? `?${params.join('&')}` : '';
    return `${prefix}/diamond/banner-asset/${encodeURIComponent(filename)}${qs}`;
}

async function loadDomainBannerMetaDocs(domainId: string): Promise<Map<string, DiamondCustomBannerDoc>> {
    await ensureDiamondIndexes();
    const docs = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL)
        .find({ domainId })
        .project<DiamondCustomBannerDoc>({ imageDataUrl: 0, thumbDataUrl: 0 })
        .toArray();
    return new Map(docs.map((d) => [d.bannerId, d]));
}

function customDocToBannerItem(
    domainId: string,
    doc: DiamondCustomBannerDoc,
    fileMap: Map<string, { file: string; mtimeMs: number }>,
): DiamondBannerItem & { isCustom: boolean; hidden: boolean } {
    const cat = BANNER_CATEGORIES.find((c) => c.id === doc.category) || BANNER_CATEGORIES[0];
    const rarity: ItemRarity = (doc.rarity === 'N' || doc.rarity === 'R' || doc.rarity === 'SR' || doc.rarity === 'SSR')
        ? doc.rarity
        : 'SR';
    const unlockType: 'free' | 'diamond' | 'tier' = (doc.unlockType === 'diamond' || doc.unlockType === 'tier')
        ? doc.unlockType
        : 'free';
    const minTier = unlockType === 'tier' && doc.minTier ? doc.minTier : undefined;
    const minTierLabel = minTier ? (doc.minTierLabel || getTierDef(minTier).name) : undefined;
    const verMs = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
    let imageUrl = '';
    let thumbUrl = '';
    if (doc.hasImage && doc.imageExt) {
        imageUrl = buildBannerAssetUrl(domainId, `${doc.bannerId}${doc.imageExt}`, verMs);
        thumbUrl = doc.hasThumb
            ? buildBannerAssetUrl(domainId, `${doc.bannerId}${doc.imageExt}`, verMs, true)
            : imageUrl;
    } else if (!doc.imageCleared) {
        const local = fileMap.get(doc.bannerId);
        if (local) {
            imageUrl = buildBannerAssetUrl(domainId, local.file, local.mtimeMs);
            thumbUrl = imageUrl;
        }
    }
    return {
        id: doc.bannerId,
        kind: 'banner',
        category: cat.id,
        categoryLabel: doc.categoryLabel || cat.label,
        name: doc.name || '自定义壁纸',
        rarity,
        description: doc.description || '管理员上传的自定义主页壁纸。',
        unlockType,
        price: unlockType === 'free' ? 0 : Math.max(0, Math.floor(Number(doc.price) || 0)),
        ...(cat.seriesMinTier ? { seriesMinTier: cat.seriesMinTier, seriesMinTierLabel: cat.seriesMinTierLabel || getTierDef(cat.seriesMinTier).name } : {}),
        ...(minTier ? { minTier, minTierLabel } : {}),
        accentColor: doc.accentColor || '#7c3aed',
        animated: Boolean(doc.animated),
        tone: doc.tone === 'dark' ? 'dark' : 'light',
        cssClass: '',
        imageUrl: imageUrl || undefined,
        thumbUrl: thumbUrl || undefined,
        svgMarkup: '',
        isCustom: true,
        hidden: Boolean(doc.hidden),
    };
}

function applyBannerMeta(
    domainId: string,
    raw: DiamondBannerItem,
    meta: DiamondCustomBannerDoc | undefined,
    fileMap: Map<string, { file: string; mtimeMs: number }>,
): DiamondBannerItem & { isCustom: boolean; hidden: boolean } {
    let imageUrl = '';
    let thumbUrl = '';
    if (meta?.hasImage && meta.imageExt) {
        const verMs = meta.updatedAt ? new Date(meta.updatedAt).getTime() : 0;
        imageUrl = buildBannerAssetUrl(domainId, `${raw.id}${meta.imageExt}`, verMs);
        thumbUrl = meta.hasThumb
            ? buildBannerAssetUrl(domainId, `${raw.id}${meta.imageExt}`, verMs, true)
            : imageUrl;
    } else if (!meta?.imageCleared) {
        const local = fileMap.get(raw.id);
        if (local) {
            imageUrl = buildBannerAssetUrl(domainId, local.file, local.mtimeMs);
            thumbUrl = imageUrl;
        }
    }
    const cat = meta?.category ? (BANNER_CATEGORIES.find((c) => c.id === meta.category) || null) : null;
    const effectiveCat = cat || BANNER_CATEGORIES.find((c) => c.id === raw.category) || null;
    const seriesMinTier = effectiveCat?.seriesMinTier || (!cat ? raw.seriesMinTier : undefined);
    const seriesMinTierLabel = seriesMinTier
        ? (effectiveCat?.seriesMinTierLabel || (!cat ? raw.seriesMinTierLabel : undefined) || getTierDef(seriesMinTier).name)
        : undefined;
    const rarity: ItemRarity = (meta?.rarity === 'N' || meta?.rarity === 'R' || meta?.rarity === 'SR' || meta?.rarity === 'SSR')
        ? meta.rarity
        : raw.rarity;
    const unlockType: 'free' | 'diamond' | 'tier' = (meta?.unlockType === 'free' || meta?.unlockType === 'diamond' || meta?.unlockType === 'tier')
        ? meta.unlockType
        : raw.unlockType;
    const price = unlockType === 'free'
        ? 0
        : (typeof meta?.price === 'number' ? Math.max(0, Math.floor(meta.price)) : raw.price);
    const minTier = unlockType === 'tier'
        ? (meta?.minTier || raw.minTier || 'diamond')
        : undefined;
    const minTierLabel = minTier
        ? (meta?.minTier ? (meta.minTierLabel || getTierDef(minTier).name) : (raw.minTierLabel || getTierDef(minTier).name))
        : undefined;
    const merged: DiamondBannerItem & { isCustom: boolean; hidden: boolean } = {
        ...raw,
        name: meta?.name || raw.name,
        category: cat ? cat.id : raw.category,
        categoryLabel: cat ? (meta?.categoryLabel || cat.label) : raw.categoryLabel,
        rarity,
        description: typeof meta?.description === 'string' ? meta.description : raw.description,
        unlockType,
        price,
        animated: typeof meta?.animated === 'boolean' ? meta.animated : raw.animated,
        tone: (meta?.tone === 'light' || meta?.tone === 'dark') ? meta.tone : raw.tone,
        imageUrl: imageUrl || undefined,
        thumbUrl: thumbUrl || undefined,
        isCustom: false,
        hidden: Boolean(meta?.hidden),
    };
    if (seriesMinTier) {
        merged.seriesMinTier = seriesMinTier;
        merged.seriesMinTierLabel = seriesMinTierLabel;
    } else {
        delete merged.seriesMinTier;
        delete merged.seriesMinTierLabel;
    }
    if (minTier) {
        merged.minTier = minTier;
        merged.minTierLabel = minTierLabel;
    } else {
        delete merged.minTier;
        delete merged.minTierLabel;
        delete merged.minKingStars;
    }
    return merged;
}

export async function readBannerAssetBuffer(
    domainId: string,
    filename: string,
    isThumb = false,
): Promise<{ buf: Buffer; mime: string; etag: string } | null> {
    const clean = String(filename || '').trim();
    const match = /^([a-z0-9_-]+)(\.(?:webp|jpg|jpeg|png))$/i.exec(clean);
    if (!match) return null;
    const bannerId = match[1];
    const ext = match[2].toLowerCase();
    const cacheKey = `${domainId}:${bannerId}:${isThumb ? 'thumb' : 'full'}`;
    const cached = bannerAssetMemCache.get(cacheKey);
    if (cached) {
        bannerAssetMemCache.delete(cacheKey);
        bannerAssetMemCache.set(cacheKey, cached);
        return cached;
    }
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).findOne(
        { _id: bannerDocId(domainId, bannerId) },
        { projection: { imageDataUrl: 1, imageMime: 1, hasImage: 1, thumbDataUrl: 1, thumbMime: 1, hasThumb: 1 } },
    );
    if (isThumb && doc?.hasThumb && doc.thumbDataUrl) {
        try {
            const parsed = parseBannerDataUrl(doc.thumbDataUrl);
            const entry = { buf: parsed.buf, mime: doc.thumbMime || parsed.mime, etag: computeBannerEtag(parsed.buf) };
            setBannerAssetMemCache(cacheKey, entry);
            return entry;
        } catch {
            // 缩略图数据异常时回退主图
        }
    }
    if (doc?.hasImage && doc.imageDataUrl) {
        try {
            const parsed = parseBannerDataUrl(doc.imageDataUrl);
            const entry = { buf: parsed.buf, mime: doc.imageMime || parsed.mime, etag: computeBannerEtag(parsed.buf) };
            setBannerAssetMemCache(cacheKey, entry);
            return entry;
        } catch {
            // 数据损坏时回退磁盘
        }
    }
    const filePath = resolveBannerAssetFilePath(clean);
    if (!filePath) return null;
    try {
        const buf = fs.readFileSync(filePath);
        const entry = {
            buf,
            mime: BANNER_MIME_BY_EXT[ext] || 'application/octet-stream',
            etag: computeBannerEtag(buf),
        };
        setBannerAssetMemCache(cacheKey, entry);
        return entry;
    } catch {
        return null;
    }
}

export const CARD_ASSETS_DIR = path.join(__dirname, 'assets', 'cards');
const cardAssetMemCache = new Map<string, { buf: Buffer; mime: string; etag: string }>();
const CARD_ASSET_CACHE_MAX = 64;
let cardFileCache: { expiresAt: number; map: Map<string, { file: string; mtimeMs: number }> } = {
    expiresAt: 0,
    map: new Map(),
};

function cardDocId(domainId: string, cardId: string): string {
    return `${domainId}:${cardId}`;
}

function setCardAssetMemCache(key: string, entry: { buf: Buffer; mime: string; etag: string }): void {
    if (cardAssetMemCache.has(key)) cardAssetMemCache.delete(key);
    cardAssetMemCache.set(key, entry);
    if (cardAssetMemCache.size > CARD_ASSET_CACHE_MAX) {
        const oldestKey = cardAssetMemCache.keys().next().value;
        if (oldestKey) cardAssetMemCache.delete(oldestKey);
    }
}

export function invalidateCardAssetCache(domainId?: string, cardId?: string): void {
    cardFileCache.expiresAt = 0;
    if (!domainId || !cardId) {
        cardAssetMemCache.clear();
        return;
    }
    const prefix = `${domainId}:${cardId}:`;
    for (const key of cardAssetMemCache.keys()) {
        if (key.startsWith(prefix)) cardAssetMemCache.delete(key);
    }
}

function getLocalCardFileMap(): Map<string, { file: string; mtimeMs: number }> {
    const now = Date.now();
    if (now < cardFileCache.expiresAt) return cardFileCache.map;
    const map = new Map<string, { file: string; mtimeMs: number }>();
    try {
        if (fs.existsSync(CARD_ASSETS_DIR)) {
            for (const entry of fs.readdirSync(CARD_ASSETS_DIR)) {
                const ext = path.extname(entry).toLowerCase();
                if (!BANNER_IMG_EXTS.includes(ext)) continue;
                const id = entry.slice(0, -ext.length);
                if (!id || map.has(id)) continue;
                try {
                    const st = fs.statSync(path.join(CARD_ASSETS_DIR, entry));
                    if (st.isFile() && st.size > 0) map.set(id, { file: entry, mtimeMs: st.mtimeMs });
                } catch { /* ignore */ }
            }
        }
    } catch { /* ignore */ }
    cardFileCache = { expiresAt: now + 15000, map };
    return map;
}

function buildCardAssetUrl(domainId: string, filename: string, versionMs?: number, isThumb = false): string {
    const prefix = domainId && domainId !== 'system' ? `/d/${encodeURIComponent(domainId)}` : '';
    const params: string[] = [];
    if (versionMs) params.push(`v=${Math.floor(versionMs)}`);
    if (isThumb) params.push('thumb=1');
    const qs = params.length ? `?${params.join('&')}` : '';
    return `${prefix}/diamond/card-asset/${encodeURIComponent(filename)}${qs}`;
}

export async function listCardImageUrlsForDomain(
    domainId: string,
): Promise<Map<string, { imageUrl: string; thumbUrl: string }>> {
    await ensureDiamondIndexes();
    const docs = await db.collection(DIAMOND_CARD_ASSETS_COLL)
        .find({ domainId })
        .project<DiamondCardAssetDoc>({ imageDataUrl: 0, thumbDataUrl: 0 })
        .toArray();
    const docMap = new Map(docs.map((d) => [d.cardId, d]));
    const fileMap = getLocalCardFileMap();
    const urlMap = new Map<string, { imageUrl: string; thumbUrl: string }>();
    for (const card of DIAMOND_CARDS) {
        const doc = docMap.get(card.id);
        if (doc?.hasImage && doc.imageExt) {
            const verMs = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
            const imageUrl = buildCardAssetUrl(domainId, `${card.id}${doc.imageExt}`, verMs);
            const thumbUrl = doc.hasThumb
                ? buildCardAssetUrl(domainId, `${card.id}${doc.imageExt}`, verMs, true)
                : imageUrl;
            urlMap.set(card.id, { imageUrl, thumbUrl });
        } else if (!doc?.imageCleared) {
            const local = fileMap.get(card.id);
            if (local) {
                const imageUrl = buildCardAssetUrl(domainId, local.file, local.mtimeMs);
                urlMap.set(card.id, { imageUrl, thumbUrl: imageUrl });
            }
        }
    }
    return urlMap;
}

export function resolveCardWithImages(
    card: DiamondCardItem,
    urlMap: Map<string, { imageUrl: string; thumbUrl: string }>,
): DiamondCardItem {
    const urls = urlMap.get(card.id);
    if (!urls) return card;
    return { ...card, imageUrl: urls.imageUrl, thumbUrl: urls.thumbUrl };
}

export async function readCardAssetBuffer(
    domainId: string,
    filename: string,
    isThumb = false,
): Promise<{ buf: Buffer; mime: string; etag: string } | null> {
    const clean = String(filename || '').trim();
    const match = /^([a-z0-9_-]+)(\.(?:webp|jpg|jpeg|png))$/i.exec(clean);
    if (!match) return null;
    const cardId = match[1];
    const ext = match[2].toLowerCase();
    const cacheKey = `${domainId}:${cardId}:${isThumb ? 'thumb' : 'full'}`;
    const cached = cardAssetMemCache.get(cacheKey);
    if (cached) {
        cardAssetMemCache.delete(cacheKey);
        cardAssetMemCache.set(cacheKey, cached);
        return cached;
    }
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_CARD_ASSETS_COLL).findOne(
        { _id: cardDocId(domainId, cardId) },
        { projection: { imageDataUrl: 1, imageMime: 1, hasImage: 1, thumbDataUrl: 1, thumbMime: 1, hasThumb: 1 } },
    );
    if (isThumb && doc?.hasThumb && doc.thumbDataUrl) {
        try {
            const parsed = parseBannerDataUrl(doc.thumbDataUrl);
            const entry = { buf: parsed.buf, mime: doc.thumbMime || parsed.mime, etag: computeBannerEtag(parsed.buf) };
            setCardAssetMemCache(cacheKey, entry);
            return entry;
        } catch { /* fallback */ }
    }
    if (doc?.hasImage && doc.imageDataUrl) {
        try {
            const parsed = parseBannerDataUrl(doc.imageDataUrl);
            const entry = { buf: parsed.buf, mime: doc.imageMime || parsed.mime, etag: computeBannerEtag(parsed.buf) };
            setCardAssetMemCache(cacheKey, entry);
            return entry;
        } catch { /* fallback */ }
    }
    const fullPath = path.join(CARD_ASSETS_DIR, clean);
    if (!fullPath.startsWith(CARD_ASSETS_DIR) || !fs.existsSync(fullPath)) return null;
    try {
        const buf = fs.readFileSync(fullPath);
        const entry = {
            buf,
            mime: BANNER_MIME_BY_EXT[ext] || 'application/octet-stream',
            etag: computeBannerEtag(buf),
        };
        setCardAssetMemCache(cacheKey, entry);
        return entry;
    } catch {
        return null;
    }
}

export async function saveLocalCardImage(
    domainId: string,
    cardId: string,
    dataUrl: string,
    thumbDataUrl?: string,
): Promise<{ cardId: string; imageUrl: string; thumbUrl: string }> {
    await ensureDiamondIndexes();
    const card = getCardById(cardId);
    if (!card) throw new Error('invalid_card');
    const parsed = parseBannerDataUrl(dataUrl);
    let parsedThumb: { mime: string; ext: string; buf: Buffer; normalizedDataUrl: string } | null = null;
    if (thumbDataUrl && typeof thumbDataUrl === 'string' && thumbDataUrl.startsWith('data:image/')) {
        try { parsedThumb = parseBannerDataUrl(thumbDataUrl); } catch { parsedThumb = null; }
    }
    const now = new Date();
    await db.collection(DIAMOND_CARD_ASSETS_COLL).updateOne(
        { _id: cardDocId(domainId, card.id) },
        {
            $set: {
                domainId,
                cardId: card.id,
                hasImage: true,
                imageCleared: false,
                imageDataUrl: parsed.normalizedDataUrl,
                imageMime: parsed.mime,
                imageExt: parsed.ext,
                hasThumb: Boolean(parsedThumb),
                thumbDataUrl: parsedThumb ? parsedThumb.normalizedDataUrl : '',
                thumbMime: parsedThumb ? parsedThumb.mime : '',
                thumbExt: parsedThumb ? parsedThumb.ext : '',
                updatedAt: now,
            },
        },
        { upsert: true },
    );
    try {
        fs.mkdirSync(CARD_ASSETS_DIR, { recursive: true });
        for (const oldExt of BANNER_IMG_EXTS) {
            const oldPath = path.join(CARD_ASSETS_DIR, `${card.id}${oldExt}`);
            if (oldPath.startsWith(CARD_ASSETS_DIR) && fs.existsSync(oldPath)) {
                try { fs.unlinkSync(oldPath); } catch { /* ignore */ }
            }
        }
        fs.writeFileSync(path.join(CARD_ASSETS_DIR, `${card.id}${parsed.ext}`), parsed.buf);
    } catch { /* ignore */ }
    invalidateCardAssetCache(domainId, card.id);
    const verMs = now.getTime();
    const imageUrl = buildCardAssetUrl(domainId, `${card.id}${parsed.ext}`, verMs);
    const thumbUrl = parsedThumb ? buildCardAssetUrl(domainId, `${card.id}${parsed.ext}`, verMs, true) : imageUrl;
    return { cardId: card.id, imageUrl, thumbUrl };
}

export async function deleteLocalCardImage(domainId: string, cardId: string): Promise<boolean> {
    await ensureDiamondIndexes();
    const card = getCardById(cardId);
    if (!card) throw new Error('invalid_card');
    await db.collection(DIAMOND_CARD_ASSETS_COLL).updateOne(
        { _id: cardDocId(domainId, card.id) },
        {
            $set: {
                domainId,
                cardId: card.id,
                hasImage: false,
                imageCleared: true,
                imageDataUrl: '',
                imageMime: '',
                imageExt: '',
                hasThumb: false,
                thumbDataUrl: '',
                thumbMime: '',
                thumbExt: '',
                updatedAt: new Date(),
            },
        },
        { upsert: true },
    );
    for (const ext of BANNER_IMG_EXTS) {
        const filePath = path.join(CARD_ASSETS_DIR, `${card.id}${ext}`);
        if (filePath.startsWith(CARD_ASSETS_DIR) && fs.existsSync(filePath)) {
            try { fs.unlinkSync(filePath); } catch { /* ignore */ }
        }
    }
    invalidateCardAssetCache(domainId, card.id);
    return true;
}

export async function listAllBannersForDomain(
    domainId: string,
    includeHidden = false,
): Promise<Array<DiamondBannerItem & { isCustom: boolean; hidden: boolean }>> {
    const metaMap = await loadDomainBannerMetaDocs(domainId);
    const fileMap = getLocalBannerFileMap();
    const builtIns = DIAMOND_BANNERS.map((raw) => applyBannerMeta(domainId, raw, metaMap.get(raw.id), fileMap));
    const customs = [...metaMap.values()]
        .filter((d) => d.isCustom)
        .sort((a, b) => new Date(b.createdAt || b.updatedAt).getTime() - new Date(a.createdAt || a.updatedAt).getTime())
        .map((d) => customDocToBannerItem(domainId, d, fileMap));
    const all = [...customs, ...builtIns];
    return includeHidden ? all : all.filter((b) => !b.hidden);
}

export async function getBannerByIdForDomain(
    domainId: string,
    bannerId: string | null | undefined,
    requireImage = false,
): Promise<(DiamondBannerItem & { isCustom: boolean }) | null> {
    const clean = String(bannerId || '').trim();
    if (!clean) return null;
    const fileMap = getLocalBannerFileMap();
    const builtIn = getBannerById(clean);
    if (builtIn) {
        await ensureDiamondIndexes();
        const meta = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).findOne(
            { _id: bannerDocId(domainId, builtIn.id) },
            { projection: { imageDataUrl: 0 } },
        );
        const resolved = applyBannerMeta(domainId, builtIn, meta || undefined, fileMap);
        return requireImage && !resolved.imageUrl ? null : resolved;
    }
    await ensureDiamondIndexes();
    const customDoc = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).findOne(
        { _id: bannerDocId(domainId, clean), isCustom: true },
        { projection: { imageDataUrl: 0 } },
    );
    if (!customDoc) return null;
    const resolved = customDocToBannerItem(domainId, customDoc, fileMap);
    return requireImage && !resolved.imageUrl ? null : resolved;
}

function writeLocalBannerDiskCopy(bannerId: string, ext: string, buf: Buffer): void {
    try {
        fs.mkdirSync(BANNER_ASSETS_DIR, { recursive: true });
        for (const dir of BANNER_ASSETS_DIRS) {
            for (const oldExt of BANNER_IMG_EXTS) {
                const oldPath = path.join(dir, `${bannerId}${oldExt}`);
                if (oldPath.startsWith(dir) && fs.existsSync(oldPath)) {
                    try { fs.unlinkSync(oldPath); } catch { /* ignore */ }
                }
            }
        }
        fs.writeFileSync(path.join(BANNER_ASSETS_DIR, `${bannerId}${ext}`), buf);
    } catch {
        // 容器文件系统只读时以 MongoDB 持久化为准
    }
    invalidateBannerFileCache();
}

function unlinkLocalBannerDiskCopy(bannerId: string): number {
    let deleted = 0;
    for (const dir of BANNER_ASSETS_DIRS) {
        for (const ext of BANNER_IMG_EXTS) {
            const filePath = path.join(dir, `${bannerId}${ext}`);
            if (filePath.startsWith(dir) && fs.existsSync(filePath)) {
                try {
                    fs.unlinkSync(filePath);
                    deleted += 1;
                } catch { /* ignore */ }
            }
        }
    }
    invalidateBannerFileCache();
    return deleted;
}

export async function saveLocalBannerImage(
    domainId: string,
    bannerId: string,
    dataUrl: string,
    thumbDataUrl?: string,
): Promise<DiamondBannerItem & { isCustom: boolean }> {
    await ensureDiamondIndexes();
    const builtIn = getBannerById(bannerId);
    const targetId = builtIn ? builtIn.id : String(bannerId || '').trim();
    if (!builtIn) {
        const existingCustom = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).findOne(
            { _id: bannerDocId(domainId, targetId), isCustom: true },
            { projection: { _id: 1 } },
        );
        if (!existingCustom) throw new Error('invalid_banner');
    }
    const parsed = parseBannerDataUrl(dataUrl);
    let parsedThumb: ReturnType<typeof parseBannerDataUrl> | null = null;
    if (thumbDataUrl && String(thumbDataUrl).trim()) {
        try {
            parsedThumb = parseBannerDataUrl(thumbDataUrl);
        } catch {
            parsedThumb = null;
        }
    }
    const now = new Date();
    const $set: Record<string, unknown> = {
        domainId,
        bannerId: targetId,
        hasImage: true,
        imageCleared: false,
        imageDataUrl: parsed.normalizedDataUrl,
        imageMime: parsed.mime,
        imageExt: parsed.ext,
        hasThumb: Boolean(parsedThumb),
        updatedAt: now,
    };
    const updateOp: Record<string, unknown> = {
        $set,
        $setOnInsert: {
            isCustom: false,
            createdAt: now,
        },
    };
    if (parsedThumb) {
        $set.thumbDataUrl = parsedThumb.normalizedDataUrl;
        $set.thumbMime = parsedThumb.mime;
        $set.thumbExt = parsedThumb.ext;
    } else {
        updateOp.$unset = { thumbDataUrl: '', thumbMime: '', thumbExt: '' };
    }
    await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).updateOne(
        { _id: bannerDocId(domainId, targetId) },
        updateOp as any,
        { upsert: true },
    );
    writeLocalBannerDiskCopy(targetId, parsed.ext, parsed.buf);
    invalidateBannerAssetCache(domainId, targetId);
    const resolved = await getBannerByIdForDomain(domainId, targetId, false);
    if (!resolved) throw new Error('invalid_banner');
    return resolved;
}

export interface CreateCustomBannerInput {
    name: string;
    category?: string;
    rarity?: string;
    unlockType?: string;
    price?: number;
    minTier?: string;
    tone?: string;
    description?: string;
    dataUrl: string;
    thumbDataUrl?: string;
}

export async function createCustomBanner(
    domainId: string,
    input: CreateCustomBannerInput,
): Promise<DiamondBannerItem & { isCustom: boolean }> {
    await ensureDiamondIndexes();
    const name = String(input.name || '').trim().slice(0, 28);
    if (!name) throw new Error('name_required');
    const parsed = parseBannerDataUrl(input.dataUrl);
    let parsedThumb: ReturnType<typeof parseBannerDataUrl> | null = null;
    if (input.thumbDataUrl && String(input.thumbDataUrl).trim()) {
        try {
            parsedThumb = parseBannerDataUrl(input.thumbDataUrl);
        } catch {
            parsedThumb = null;
        }
    }
    const cat = BANNER_CATEGORIES.find((c) => c.id === input.category) || BANNER_CATEGORIES[0];
    const rarity: ItemRarity = (input.rarity === 'N' || input.rarity === 'R' || input.rarity === 'SR' || input.rarity === 'SSR')
        ? input.rarity
        : 'SR';
    const unlockType: 'free' | 'diamond' | 'tier' = (input.unlockType === 'diamond' || input.unlockType === 'tier')
        ? input.unlockType
        : 'free';
    const price = unlockType === 'free' ? 0 : Math.min(9999, Math.max(0, Math.floor(Number(input.price) || 0)));
    const tierDef = unlockType === 'tier'
        ? (DIAMOND_TIERS.find((t) => t.id === input.minTier) || DIAMOND_TIERS.find((t) => t.id === 'diamond'))
        : undefined;
    const tone: 'light' | 'dark' = input.tone === 'dark' ? 'dark' : 'light';
    const description = String(input.description || '').trim().slice(0, 80) || `${cat.label}精选自定义主页壁纸`;
    const bannerId = `banner_custom_${Date.now().toString(36)}_${randomInt(1000, 9999)}`;
    const now = new Date();

    const doc: DiamondCustomBannerDoc = {
        _id: bannerDocId(domainId, bannerId),
        domainId,
        bannerId,
        isCustom: true,
        name,
        category: cat.id,
        categoryLabel: cat.label,
        rarity,
        description,
        unlockType,
        price,
        ...(tierDef ? { minTier: tierDef.id, minTierLabel: tierDef.name } : {}),
        accentColor: '#7c3aed',
        animated: rarity === 'SSR',
        tone,
        hasImage: true,
        imageCleared: false,
        imageDataUrl: parsed.normalizedDataUrl,
        imageMime: parsed.mime,
        imageExt: parsed.ext,
        ...(parsedThumb ? {
            hasThumb: true,
            thumbDataUrl: parsedThumb.normalizedDataUrl,
            thumbMime: parsedThumb.mime,
            thumbExt: parsedThumb.ext,
        } : { hasThumb: false }),
        createdAt: now,
        updatedAt: now,
    };
    await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).insertOne(doc);
    writeLocalBannerDiskCopy(bannerId, parsed.ext, parsed.buf);
    invalidateBannerAssetCache(domainId, bannerId);
    return customDocToBannerItem(domainId, doc, getLocalBannerFileMap());
}

export interface UpdateBannerConfigInput {
    name?: string;
    category?: string;
    rarity?: string;
    unlockType?: string;
    price?: number;
    minTier?: string;
    tone?: string;
    description?: string;
    hidden?: boolean;
    dataUrl?: string;
    thumbDataUrl?: string;
    resetDefault?: boolean;
}

export async function updateBannerConfig(
    domainId: string,
    bannerId: string,
    input: UpdateBannerConfigInput,
): Promise<DiamondBannerItem & { isCustom: boolean; hidden: boolean }> {
    await ensureDiamondIndexes();
    const builtIn = getBannerById(bannerId);
    const targetId = builtIn ? builtIn.id : String(bannerId || '').trim();
    if (!targetId) throw new Error('invalid_banner');
    if (!builtIn) {
        const existingCustom = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).findOne(
            { _id: bannerDocId(domainId, targetId), isCustom: true },
            { projection: { _id: 1 } },
        );
        if (!existingCustom) throw new Error('invalid_banner');
    }

    const now = new Date();
    if (input.resetDefault) {
        if (!builtIn) throw new Error('cannot_reset_custom');
        await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).updateOne(
            { _id: bannerDocId(domainId, targetId) },
            {
                $unset: {
                    name: '',
                    category: '',
                    categoryLabel: '',
                    rarity: '',
                    description: '',
                    unlockType: '',
                    price: '',
                    minTier: '',
                    minTierLabel: '',
                    tone: '',
                    animated: '',
                    hidden: '',
                },
                $set: { updatedAt: now },
            },
        );
        const restored = await getBannerByIdForDomain(domainId, targetId, false);
        if (!restored) throw new Error('invalid_banner');
        return restored;
    }

    const name = String(input.name || '').trim().slice(0, 28);
    if (!name) throw new Error('name_required');
    const cat = BANNER_CATEGORIES.find((c) => c.id === input.category) || BANNER_CATEGORIES[0];
    const rarity: ItemRarity = (input.rarity === 'N' || input.rarity === 'R' || input.rarity === 'SR' || input.rarity === 'SSR')
        ? input.rarity
        : 'SR';
    const unlockType: 'free' | 'diamond' | 'tier' = (input.unlockType === 'diamond' || input.unlockType === 'tier')
        ? input.unlockType
        : 'free';
    const price = unlockType === 'free' ? 0 : Math.min(9999, Math.max(0, Math.floor(Number(input.price) || 0)));
    const tierDef = unlockType === 'tier'
        ? (DIAMOND_TIERS.find((t) => t.id === input.minTier) || DIAMOND_TIERS.find((t) => t.id === 'diamond'))
        : undefined;
    const tone: 'light' | 'dark' = input.tone === 'dark' ? 'dark' : 'light';
    const description = String(input.description || '').trim().slice(0, 80);

    const $set: Record<string, unknown> = {
        domainId,
        bannerId: targetId,
        name,
        category: cat.id,
        categoryLabel: cat.label,
        rarity,
        description,
        unlockType,
        price,
        animated: rarity === 'SSR',
        tone,
        hidden: Boolean(input.hidden),
        updatedAt: now,
    };
    const $unset: Record<string, string> = {};
    if (tierDef) {
        $set.minTier = tierDef.id;
        $set.minTierLabel = tierDef.name;
    } else {
        $unset.minTier = '';
        $unset.minTierLabel = '';
    }

    let diskWrite: { ext: string; buf: Buffer } | null = null;
    if (input.dataUrl && String(input.dataUrl).trim()) {
        const parsed = parseBannerDataUrl(input.dataUrl);
        $set.hasImage = true;
        $set.imageCleared = false;
        $set.imageDataUrl = parsed.normalizedDataUrl;
        $set.imageMime = parsed.mime;
        $set.imageExt = parsed.ext;
        let parsedThumb: ReturnType<typeof parseBannerDataUrl> | null = null;
        if (input.thumbDataUrl && String(input.thumbDataUrl).trim()) {
            try {
                parsedThumb = parseBannerDataUrl(input.thumbDataUrl);
            } catch {
                parsedThumb = null;
            }
        }
        if (parsedThumb) {
            $set.hasThumb = true;
            $set.thumbDataUrl = parsedThumb.normalizedDataUrl;
            $set.thumbMime = parsedThumb.mime;
            $set.thumbExt = parsedThumb.ext;
        } else {
            $set.hasThumb = false;
            $unset.thumbDataUrl = '';
            $unset.thumbMime = '';
            $unset.thumbExt = '';
        }
        diskWrite = { ext: parsed.ext, buf: parsed.buf };
    }

    const updateOp: Record<string, unknown> = {
        $set,
        $setOnInsert: {
            isCustom: !builtIn,
            createdAt: now,
        },
    };
    if (Object.keys($unset).length) updateOp.$unset = $unset;

    await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).updateOne(
        { _id: bannerDocId(domainId, targetId) },
        updateOp as any,
        { upsert: true },
    );
    if (diskWrite) {
        writeLocalBannerDiskCopy(targetId, diskWrite.ext, diskWrite.buf);
        invalidateBannerAssetCache(domainId, targetId);
    }
    const resolved = await getBannerByIdForDomain(domainId, targetId, false);
    if (!resolved) throw new Error('invalid_banner');
    return resolved;
}

export async function deleteLocalBannerImage(
    domainId: string,
    bannerId: string,
    deleteBanner = false,
): Promise<number> {
    await ensureDiamondIndexes();
    let deleted = 0;
    if (bannerId === '__all__') {
        for (const b of DIAMOND_BANNERS) {
            deleted += unlinkLocalBannerDiskCopy(b.id);
        }
        await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).updateMany(
            { domainId, isCustom: false },
            { $set: { hasImage: false, hasThumb: false, imageCleared: true, updatedAt: new Date() }, $unset: { imageDataUrl: '', thumbDataUrl: '', thumbMime: '', thumbExt: '' } },
        );
        invalidateBannerAssetCache();
        return deleted;
    }
    const builtIn = getBannerById(bannerId);
    const targetId = builtIn ? builtIn.id : String(bannerId || '').trim();
    if (builtIn) {
        deleted += unlinkLocalBannerDiskCopy(targetId);
        await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).updateOne(
            { _id: bannerDocId(domainId, targetId) },
            {
                $set: { domainId, bannerId: targetId, isCustom: false, hasImage: false, hasThumb: false, imageCleared: true, updatedAt: new Date() },
                $unset: { imageDataUrl: '', thumbDataUrl: '', thumbMime: '', thumbExt: '' },
            },
            { upsert: true },
        );
        invalidateBannerAssetCache(domainId, targetId);
        return Math.max(1, deleted);
    }
    const customDoc = await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).findOne(
        { _id: bannerDocId(domainId, targetId), isCustom: true },
        { projection: { _id: 1 } },
    );
    if (!customDoc) throw new Error('invalid_banner');
    deleted += unlinkLocalBannerDiskCopy(targetId);
    if (deleteBanner) {
        await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).deleteOne({ _id: customDoc._id });
    } else {
        await db.collection(DIAMOND_CUSTOM_BANNERS_COLL).updateOne(
            { _id: customDoc._id },
            { $set: { hasImage: false, hasThumb: false, imageCleared: true, updatedAt: new Date() }, $unset: { imageDataUrl: '', thumbDataUrl: '', thumbMime: '', thumbExt: '' } },
        );
    }
    invalidateBannerAssetCache(domainId, targetId);
    return Math.max(1, deleted);
}

export interface UserBannerView extends DiamondBannerItem {
    seriesUnlocked: boolean;
    owned: boolean;
    unlockedByTier: boolean;
    equipped: boolean;
    canAfford: boolean;
    hasImage: boolean;
    isCustom: boolean;
    hidden: boolean;
}

function getUserMaxKingStars(account: DiamondAccountDoc, tier: TierSnapshot): number {
    let maxStars = tier.tierId === 'king' ? Math.max(0, Number(tier.kingStars || 0)) : 0;
    if (Array.isArray(account.seasonHistory)) {
        for (const h of account.seasonHistory) {
            const s = Number(h?.kingStars || 0);
            if (s > maxStars) maxStars = s;
        }
    }
    return maxStars;
}

function evaluateBannerTierAccess(
    banner: DiamondBannerItem,
    highestOrder: number,
    maxKingStars: number,
    isStaff: boolean,
): { seriesUnlocked: boolean; unlockedByTier: boolean } {
    const seriesReqOrder = banner.seriesMinTier ? getTierDef(banner.seriesMinTier).order : -1;
    const seriesUnlocked = isStaff || seriesReqOrder < 0 || highestOrder >= seriesReqOrder;
    if (!seriesUnlocked) {
        return { seriesUnlocked: false, unlockedByTier: false };
    }
    if (banner.unlockType !== 'tier') {
        return { seriesUnlocked: true, unlockedByTier: false };
    }
    const reqOrder = banner.minTier ? getTierDef(banner.minTier).order : 99;
    const minStars = Math.max(0, Math.floor(Number(banner.minKingStars || 0)));
    const tierReached = highestOrder >= reqOrder && (minStars <= 0 || maxKingStars >= minStars);
    return { seriesUnlocked: true, unlockedByTier: tierReached };
}

export async function listUserBannersState(
    domainId: string,
    uid: number,
    isStaff = false,
    includeEmpty = isStaff,
    now: Date = new Date(),
): Promise<{
    balance: number;
    tier: TierSnapshot;
    highestTierOrder: number;
    equippedBannerId: string;
    banners: UserBannerView[];
}> {
    await ensureDiamondIndexes();
    const includeHidden = Boolean(isStaff && includeEmpty);
    const [account, inventory, domainBanners] = await Promise.all([
        getOrCreateAccount(domainId, uid, now),
        listUserInventory(domainId, uid),
        listAllBannersForDomain(domainId, includeHidden),
    ]);
    const tier = getTierByPoints(account.seasonPoints || 0);
    const highestOrder = Math.max(tier.order, Number(account.highestTierOrder || 0));
    const maxKingStars = getUserMaxKingStars(account, tier);
    const ownedIds = new Set(inventory.filter((d) => d.kind === 'banner').map((d) => d.itemId));
    const equippedBannerId = account.equippedBannerId || '';
    const balance = Number(account.balance || 0);

    const allBanners: UserBannerView[] = domainBanners.map((b) => {
        const { seriesUnlocked, unlockedByTier } = evaluateBannerTierAccess(b, highestOrder, maxKingStars, isStaff);
        const owned = (seriesUnlocked && (b.unlockType === 'free' || ownedIds.has(b.id) || unlockedByTier)) || isStaff;
        const hasImage = Boolean(b.imageUrl);
        return {
            ...b,
            seriesUnlocked,
            owned,
            unlockedByTier,
            equipped: equippedBannerId === b.id && hasImage,
            canAfford: owned || (seriesUnlocked && balance >= b.price),
            hasImage,
        };
    });

    const banners = includeEmpty ? allBanners : allBanners.filter((b) => b.hasImage);

    return {
        balance,
        tier,
        highestTierOrder: highestOrder,
        equippedBannerId: banners.some((b) => b.id === equippedBannerId && b.hasImage) ? equippedBannerId : '',
        banners,
    };
}

export async function unlockOrEquipUserBanner(
    domainId: string,
    uid: number,
    bannerId: string,
    allowAnyOwned = false,
    now: Date = new Date(),
): Promise<{
    equippedBannerId: string;
    banner: DiamondBannerItem | null;
    unlockedNow: boolean;
    spentDiamonds: number;
    balance: number;
}> {
    await ensureDiamondIndexes();
    const account = await getOrCreateAccount(domainId, uid, now);
    const cleanId = String(bannerId || '').trim();
    if (!cleanId) {
        const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: account._id },
            { $set: { equippedBannerId: '', updatedAt: now } },
            { returnDocument: 'after' },
        );
        return {
            equippedBannerId: '',
            banner: null,
            unlockedNow: false,
            spentDiamonds: 0,
            balance: Number(updated?.balance ?? account.balance ?? 0),
        };
    }

    const banner = await getBannerByIdForDomain(domainId, cleanId, false);
    if (!banner) {
        throw new Error('invalid_banner');
    }

    const tier = getTierByPoints(account.seasonPoints || 0);
    const highestOrder = Math.max(tier.order, Number(account.highestTierOrder || 0));
    const maxKingStars = getUserMaxKingStars(account, tier);
    const { seriesUnlocked, unlockedByTier } = evaluateBannerTierAccess(banner, highestOrder, maxKingStars, allowAnyOwned);
    if (!seriesUnlocked && !allowAnyOwned) {
        throw new Error('series_tier_locked');
    }
    const invId = inventoryDocId(domainId, uid, banner.id);
    const invDoc = (banner.unlockType === 'free' || unlockedByTier || allowAnyOwned)
        ? null
        : await db.collection(DIAMOND_INVENTORY_COLL).findOne({ _id: invId });
    const alreadyOwned = banner.unlockType === 'free' || unlockedByTier || allowAnyOwned || Boolean(invDoc);

    if (!alreadyOwned) {
        const cost = Math.max(0, Math.floor(Number(banner.price) || 0));
        if (cost <= 0) throw new Error('not_owned');
        const deducted = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: account._id, balance: { $gte: cost } },
            {
                $inc: { balance: -cost },
                $set: { equippedBannerId: banner.id, updatedAt: now },
            },
            { returnDocument: 'after' },
        );
        if (!deducted) {
            throw new Error('insufficient_balance');
        }
        await db.collection(DIAMOND_INVENTORY_COLL).updateOne(
            { _id: invId },
            {
                $inc: { count: 1 },
                $set: { lastObtainedAt: now },
                $setOnInsert: {
                    domainId,
                    uid,
                    itemId: banner.id,
                    kind: 'banner',
                    rarity: banner.rarity,
                    firstObtainedAt: now,
                },
            },
            { upsert: true },
        );
        await appendLedger({
            domainId,
            uid,
            kind: 'banner_unlock',
            deltaBalance: -cost,
            deltaSeasonPoints: 0,
            balanceAfter: deducted.balance,
            seasonPointsAfter: deducted.seasonPoints,
            seasonKey: deducted.seasonKey,
            title: `解锁主页壁纸 · ${banner.name}`,
            detail: `消耗 ${cost} 紫钻永久解锁 ${banner.rarity} 壁纸「${banner.name}」（花钻不掉段）`,
            refId: banner.id,
            meta: { itemId: banner.id, kind: 'banner', rarity: banner.rarity, cost },
            createdAt: now,
        });
        return {
            equippedBannerId: banner.id,
            banner,
            unlockedNow: true,
            spentDiamonds: cost,
            balance: deducted.balance,
        };
    }

    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id },
        { $set: { equippedBannerId: banner.id, updatedAt: now } },
        { returnDocument: 'after' },
    );
    return {
        equippedBannerId: banner.id,
        banner,
        unlockedNow: false,
        spentDiamonds: 0,
        balance: Number(updated?.balance ?? account.balance ?? 0),
    };
}

export interface ClaimMilestoneResult {
    milestoneId: string;
    title: string;
    diamonds: number;
    card: DiamondCardItem | null;
    isDuplicate: boolean;
    duplicateRefund: number;
    totalDiamonds: number;
    balance: number;
    seasonPoints: number;
}

export async function claimMonthlyMilestone(
    domainId: string,
    uid: number,
    milestoneId: string,
    now: Date = new Date(),
): Promise<ClaimMilestoneResult> {
    await ensureDiamondIndexes();
    const milestone = MONTHLY_MILESTONES.find((m) => m.id === milestoneId);
    if (!milestone) throw new Error('invalid_milestone');

    const account = await getOrCreateAccount(domainId, uid, now);
    if (account.seasonPoints < milestone.points) {
        throw new Error('milestone_not_reached');
    }

    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            seasonKey: account.seasonKey,
            claimedMilestones: { $ne: milestone.id },
        },
        {
            $addToSet: { claimedMilestones: milestone.id },
            $inc: {
                balance: milestone.diamonds,
                lifetimeEarned: milestone.diamonds,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );
    if (!updated) {
        throw new Error('milestone_already_claimed');
    }

    let finalBalance = updated.balance;
    await appendLedger({
        domainId,
        uid,
        kind: 'milestone',
        deltaBalance: milestone.diamonds,
        deltaSeasonPoints: 0,
        balanceAfter: finalBalance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title: `领取月度宝箱 · ${milestone.title}`,
        detail: `${milestone.points}分里程碑达成，获得 +${milestone.diamonds} 紫钻`,
        refId: `${updated.seasonKey}:${milestone.id}`,
        createdAt: now,
    });

    let awardedCard: DiamondCardItem | null = null;
    let isDuplicate = false;
    let duplicateRefund = 0;

    if (milestone.minCardRarity) {
        const minOrd = RARITY_ORDER[milestone.minCardRarity];
        const inv = await listUserInventory(domainId, uid);
        const ownedIds = new Set(inv.map((d) => d.itemId));
        const pool = DIAMOND_CARDS.filter((c) => RARITY_ORDER[c.rarity] >= minOrd);
        const unowned = pool.filter((c) => !ownedIds.has(c.id));
        const pickFrom = unowned.length ? unowned : pool;
        const chosen = pickFrom[randomInt(0, pickFrom.length)];
        if (chosen) {
            const grant = await grantCatalogItem(domainId, uid, chosen.id, milestone.title, now);
            awardedCard = chosen;
            isDuplicate = grant.isDuplicate;
            duplicateRefund = grant.refundDiamonds;
            finalBalance = grant.balanceAfter;
        }
    }

    return {
        milestoneId: milestone.id,
        title: milestone.title,
        diamonds: milestone.diamonds,
        card: awardedCard,
        isDuplicate,
        duplicateRefund,
        totalDiamonds: milestone.diamonds + duplicateRefund,
        balance: finalBalance,
        seasonPoints: updated.seasonPoints,
    };
}

export interface ClaimWeeklyStreakRewardInput {
    domainId: string;
    uid: number;
    weekKey: string;
    streakWeeks: number;
    amount: number;
    activeDays: number;
    shieldTriggered: boolean;
    now?: Date;
}

export interface ClaimWeeklyStreakRewardResult {
    claimed: boolean;
    alreadyClaimed: boolean;
    weekKey: string;
    streakWeeks: number;
    amount: number;
    balanceAfter: number;
}

/** 只读查询用户已领取过周连胜奖励的 weekKey 列表（不触发创建账户） */
export async function getClaimedWeeklyStreakKeys(domainId: string, uid: number): Promise<string[]> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1) return [];
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
        { _id: accountDocId(domainId, uid) },
        { projection: { claimedWeeklyStreaks: 1 } },
    );
    return Array.isArray(doc?.claimedWeeklyStreaks)
        ? doc.claimedWeeklyStreaks.map((k) => String(k)).filter(Boolean)
        : [];
}

/**
 * 幂等发放「学习中心周连胜」紫钻奖励：
 * - 按 domainId + uid + weekKey 原子防重（依托账户文档唯一键 domainId:uid 与 claimedWeeklyStreaks）；
 * - 复用标准 balance / lifetimeEarned / dtoj_diamond_ledger 账本字段。
 */
export async function claimWeeklyStreakReward(
    input: ClaimWeeklyStreakRewardInput,
): Promise<ClaimWeeklyStreakRewardResult> {
    await ensureDiamondIndexes();
    const domainId = String(input.domainId || '').trim();
    const uid = Number(input.uid);
    const weekKey = String(input.weekKey || '').trim();
    const streakWeeks = Math.max(1, Math.floor(Number(input.streakWeeks) || 0));
    const amount = Math.floor(Number(input.amount) || 0);
    const activeDays = Math.max(0, Math.floor(Number(input.activeDays) || 0));
    const shieldTriggered = Boolean(input.shieldTriggered);
    const now = input.now || new Date();

    if (!domainId || !Number.isInteger(uid) || uid <= 1) {
        throw new Error('invalid_user');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) {
        throw new Error('invalid_week_key');
    }
    if (amount <= 0) {
        throw new Error('invalid_reward_amount');
    }

    const account = await getOrCreateAccount(domainId, uid, now);
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            claimedWeeklyStreaks: { $nin: [weekKey] },
        },
        {
            $addToSet: { claimedWeeklyStreaks: weekKey },
            $inc: {
                balance: amount,
                lifetimeEarned: amount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!updated) {
        const latest = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
            { _id: account._id },
            { projection: { balance: 1 } },
        );
        return {
            claimed: false,
            alreadyClaimed: true,
            weekKey,
            streakWeeks,
            amount,
            balanceAfter: Number(latest?.balance ?? account.balance) || 0,
        };
    }

    const detail = shieldTriggered
        ? `第 ${weekKey} 周活跃 ${activeDays} 天（错题补签盾补齐第 3 天），连续 ${streakWeeks} 周达标，获得 +${amount} 紫钻`
        : `第 ${weekKey} 周活跃 ${activeDays} 天，连续 ${streakWeeks} 周达标，获得 +${amount} 紫钻`;

    await appendLedger({
        domainId,
        uid,
        kind: 'weekly_streak',
        deltaBalance: amount,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title: `周学习连胜奖励 · 连续 ${streakWeeks} 周`,
        detail,
        refId: `weekly_streak:${domainId}:${uid}:${weekKey}`,
        meta: {
            weekKey,
            streakWeeks,
            activeDays,
            shieldTriggered,
        },
        createdAt: now,
    });

    return {
        claimed: true,
        alreadyClaimed: false,
        weekKey,
        streakWeeks,
        amount,
        balanceAfter: updated.balance,
    };
}

export const WEEKLY_QUEST_REWARD_AMOUNT = 35;

export interface ClaimWeeklyQuestRewardInput {
    domainId: string;
    uid: number;
    weekKey: string;
    amount?: number;
    now?: Date;
}

export interface ClaimWeeklyQuestRewardResult {
    claimed: boolean;
    alreadyClaimed: boolean;
    weekKey: string;
    amount: number;
    balanceAfter: number;
}

/** 只读查询用户已领取过「本周闯关主线 4 关全通」奖励的 weekKey 列表 */
export async function getClaimedWeeklyQuestKeys(domainId: string, uid: number): Promise<string[]> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1) return [];
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
        { _id: accountDocId(domainId, uid) },
        { projection: { claimedWeeklyQuests: 1 } },
    );
    return Array.isArray(doc?.claimedWeeklyQuests)
        ? doc.claimedWeeklyQuests.map((k) => String(k)).filter(Boolean)
        : [];
}

/**
 * 幂等发放「本周闯关主线 4 关全通」额外紫钻奖励（默认每周 +15 紫钻）：
 * - 按 domainId + uid + weekKey 原子防重（依托账户唯一键与 claimedWeeklyQuests）；
 * - 复用标准 balance / lifetimeEarned / dtoj_diamond_ledger 账本字段。
 */
export async function claimWeeklyQuestReward(
    input: ClaimWeeklyQuestRewardInput,
): Promise<ClaimWeeklyQuestRewardResult> {
    await ensureDiamondIndexes();
    const domainId = String(input.domainId || '').trim();
    const uid = Number(input.uid);
    const weekKey = String(input.weekKey || '').trim();
    const resolvedDefaultAmount = input.amount === undefined
        ? (await loadDiamondConfig(domainId)).studyRewards.weeklyQuestReward
        : input.amount;
    const amount = Math.floor(Number(resolvedDefaultAmount ?? WEEKLY_QUEST_REWARD_AMOUNT) || 0);
    const now = input.now || new Date();

    if (!domainId || !Number.isInteger(uid) || uid <= 1) {
        throw new Error('invalid_user');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) {
        throw new Error('invalid_week_key');
    }
    if (amount <= 0) {
        throw new Error('invalid_reward_amount');
    }

    const account = await getOrCreateAccount(domainId, uid, now);
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            claimedWeeklyQuests: { $nin: [weekKey] },
        },
        {
            $addToSet: { claimedWeeklyQuests: weekKey },
            $inc: {
                balance: amount,
                lifetimeEarned: amount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!updated) {
        const latest = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
            { _id: account._id },
            { projection: { balance: 1 } },
        );
        return {
            claimed: false,
            alreadyClaimed: true,
            weekKey,
            amount,
            balanceAfter: Number(latest?.balance ?? account.balance) || 0,
        };
    }

    await appendLedger({
        domainId,
        uid,
        kind: 'weekly_quest',
        deltaBalance: amount,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title: '本周闯关主线 · 4 关全通奖励',
        detail: `第 ${weekKey} 周完成全部 4 项闯关主线任务，额外获得 +${amount} 紫钻`,
        refId: `weekly_quest:${domainId}:${uid}:${weekKey}`,
        meta: { weekKey, amount },
        createdAt: now,
    });

    return {
        claimed: true,
        alreadyClaimed: false,
        weekKey,
        amount,
        balanceAfter: updated.balance,
    };
}

/** 读取用户在当前域已领取的 /study/analytics 作业与错题闯关步骤 key（格式：weekKey:stepId） */
export async function getClaimedAnalyticsMissionKeys(
    domainId: string,
    uid: number,
): Promise<string[]> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1) return [];
    const doc = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
        { _id: accountDocId(domainId, uid) },
        { projection: { claimedAnalyticsMissions: 1 } },
    );
    return Array.isArray(doc?.claimedAnalyticsMissions)
        ? doc.claimedAnalyticsMissions.filter((k): k is string => typeof k === 'string')
        : [];
}

/**
 * 发放 `/study/analytics` 作业与错题 4 步闯关单步/终极大宝箱紫钻（仅发可消费紫钻，不计段位分）。
 * 依托 `claimedAnalyticsMissions` 原子 `$nin + $addToSet` 防重，同一自然周每步限领 1 次。
 */
export async function claimAnalyticsMissionReward(params: {
    domainId: string;
    uid: number;
    weekKey: string;
    stepId: string;
    amount: number;
    title: string;
    detail: string;
    now?: Date;
}): Promise<{
    claimed: boolean;
    alreadyClaimed: boolean;
    weekKey: string;
    stepId: string;
    amount: number;
    balanceAfter: number;
}> {
    const { domainId, uid, weekKey, stepId, title, detail } = params;
    const now = params.now || new Date();
    const amount = Math.max(0, Math.floor(Number(params.amount) || 0));
    if (!domainId || !Number.isInteger(uid) || uid <= 1) {
        throw new Error('invalid_user');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey) || !stepId) {
        throw new Error('invalid_mission_key');
    }
    if (amount <= 0) {
        throw new Error('invalid_reward_amount');
    }

    const claimKey = `${weekKey}:${stepId}`;
    const account = await getOrCreateAccount(domainId, uid, now);
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            claimedAnalyticsMissions: { $nin: [claimKey] },
        },
        {
            $addToSet: { claimedAnalyticsMissions: claimKey },
            $inc: {
                balance: amount,
                lifetimeEarned: amount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!updated) {
        const latest = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
            { _id: account._id },
            { projection: { balance: 1 } },
        );
        return {
            claimed: false,
            alreadyClaimed: true,
            weekKey,
            stepId,
            amount,
            balanceAfter: Number(latest?.balance ?? account.balance) || 0,
        };
    }

    await appendLedger({
        domainId,
        uid,
        kind: 'analytics_mission',
        deltaBalance: amount,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title,
        detail,
        refId: `analytics_mission:${domainId}:${uid}:${claimKey}`,
        meta: { weekKey, stepId, amount },
        createdAt: now,
    });

    return {
        claimed: true,
        alreadyClaimed: false,
        weekKey,
        stepId,
        amount,
        balanceAfter: updated.balance,
    };
}

/** 查询某用户在当前域已领取过的考纲通关奖励 key 列表（如 ch:... / all:...） */
export async function getClaimedSyllabusRewardKeys(
    domainId: string,
    uid: number,
): Promise<string[]> {
    if (!domainId || !Number.isInteger(uid) || uid <= 1) return [];
    const doc = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
        { _id: accountDocId(domainId, uid) },
        { projection: { claimedSyllabusRewards: 1 } },
    );
    return Array.isArray(doc?.claimedSyllabusRewards)
        ? doc.claimedSyllabusRewards.filter((k): k is string => typeof k === 'string')
        : [];
}

/**
 * 发放 `/study/analytics` 考纲通关地图单章达标紫钻或全考纲 100% 通关奖励（紫钻 + 可选级别限定称号）。
 * 仅发可消费紫钻，不计段位分（deltaSeasonPoints: 0）；依托 `claimedSyllabusRewards` 原子 `$nin + $addToSet` 终身防重。
 */
export async function claimSyllabusReward(params: {
    domainId: string;
    uid: number;
    claimKey: string;
    amount: number;
    title: string;
    detail: string;
    grantTitleId?: string;
    now?: Date;
}): Promise<{
    claimed: boolean;
    alreadyClaimed: boolean;
    claimKey: string;
    amount: number;
    balanceAfter: number;
    grantedTitle: { id: string; name: string; icon: string; rarity: string } | null;
}> {
    const { domainId, uid, claimKey, title, detail, grantTitleId } = params;
    const now = params.now || new Date();
    const amount = Math.max(0, Math.floor(Number(params.amount) || 0));
    if (!domainId || !Number.isInteger(uid) || uid <= 1) {
        throw new Error('invalid_user');
    }
    if (!claimKey || claimKey.length > 160) {
        throw new Error('invalid_claim_key');
    }
    if (amount <= 0) {
        throw new Error('invalid_reward_amount');
    }

    const account = await getOrCreateAccount(domainId, uid, now);
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            claimedSyllabusRewards: { $nin: [claimKey] },
        },
        {
            $addToSet: { claimedSyllabusRewards: claimKey },
            $inc: {
                balance: amount,
                lifetimeEarned: amount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!updated) {
        const latest = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
            { _id: account._id },
            { projection: { balance: 1 } },
        );
        return {
            claimed: false,
            alreadyClaimed: true,
            claimKey,
            amount,
            balanceAfter: Number(latest?.balance ?? account.balance) || 0,
            grantedTitle: null,
        };
    }

    await appendLedger({
        domainId,
        uid,
        kind: 'syllabus_reward',
        deltaBalance: amount,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title,
        detail,
        refId: `syllabus_reward:${domainId}:${uid}:${claimKey}`,
        meta: { claimKey, amount, grantTitleId: grantTitleId || null },
        createdAt: now,
    });

    let balanceAfter = updated.balance;
    let grantedTitle: { id: string; name: string; icon: string; rarity: string } | null = null;
    if (grantTitleId) {
        const titleItem = getTitleById(grantTitleId);
        if (titleItem) {
            const granted = await grantCatalogItem(domainId, uid, titleItem.id, '考纲全通限定奖励', now);
            balanceAfter = granted.balanceAfter;
            grantedTitle = {
                id: titleItem.id,
                name: titleItem.name,
                icon: titleItem.icon,
                rarity: titleItem.rarity,
            };
        }
    }

    return {
        claimed: true,
        alreadyClaimed: false,
        claimKey,
        amount,
        balanceAfter,
        grantedTitle,
    };
}

export {
    computeConsecutiveCheckinStreak,
    resolveDailyCheckinReward,
    type DailyCheckinRewardSpec,
};

export interface UserDailyCheckinStatus {
    checkedInToday: boolean;
    streak: number;
    baseAmount: number;
    bonusAmount: number;
    isGreat: boolean;
    isBad: boolean;
    bonusClaimed: boolean;
    balance: number;
}

/** 只读查询用户当日签到与凶签改命领奖状态（不强制创建账户） */
export async function getUserDailyCheckinStatus(
    domainId: string,
    uid: number,
    todayKey: string,
    fortuneLevel: string,
): Promise<UserDailyCheckinStatus> {
    const config = domainId ? await loadDiamondConfig(domainId).catch(() => getDefaultDiamondConfig()) : getDefaultDiamondConfig();
    const reward = resolveDailyCheckinReward(fortuneLevel, config.studyRewards);
    if (!domainId || !Number.isInteger(uid) || uid <= 1 || !/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
        return {
            checkedInToday: false,
            streak: 0,
            baseAmount: reward.baseAmount,
            bonusAmount: reward.bonusAmount,
            isGreat: reward.isGreat,
            isBad: reward.isBad,
            bonusClaimed: false,
            balance: 0,
        };
    }
    await ensureDiamondIndexes();
    const doc = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
        { _id: accountDocId(domainId, uid) },
        { projection: { checkedInDays: 1, claimedCheckinBonusDays: 1, balance: 1 } },
    );
    const checkedInDays = Array.isArray(doc?.checkedInDays) ? doc!.checkedInDays.map(String) : [];
    const claimedBonusDays = Array.isArray(doc?.claimedCheckinBonusDays)
        ? doc!.claimedCheckinBonusDays.map(String)
        : [];
    return {
        checkedInToday: checkedInDays.includes(todayKey),
        streak: computeConsecutiveCheckinStreak(checkedInDays, todayKey),
        baseAmount: reward.baseAmount,
        bonusAmount: reward.bonusAmount,
        isGreat: reward.isGreat,
        isBad: reward.isBad,
        bonusClaimed: claimedBonusDays.includes(todayKey),
        balance: Number(doc?.balance) || 0,
    };
}

export interface PerformDailyCheckinResult {
    ok: boolean;
    alreadyCheckedIn: boolean;
    amount: number;
    balance: number;
    streak: number;
    isGreat: boolean;
    isBad: boolean;
    bonusAmount: number;
}

/** 每日签到幂等入库发钻（按 domainId + uid + dayKey 原子防重） */
export async function performDailyCheckin(input: {
    domainId: string;
    uid: number;
    dayKey: string;
    fortuneLevel: string;
    now?: Date;
}): Promise<PerformDailyCheckinResult> {
    await ensureDiamondIndexes();
    const domainId = String(input.domainId || '').trim();
    const uid = Number(input.uid);
    const dayKey = String(input.dayKey || '').trim();
    const fortuneLevel = String(input.fortuneLevel || '').trim() || '吉';
    const now = input.now || new Date();

    if (!domainId || !Number.isInteger(uid) || uid <= 1) {
        throw new Error('invalid_user');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        throw new Error('invalid_day_key');
    }

    const config = await loadDiamondConfig(domainId);
    const reward = resolveDailyCheckinReward(fortuneLevel, config.studyRewards);
    const account = await getOrCreateAccount(domainId, uid, now);
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            checkedInDays: { $nin: [dayKey] },
        },
        {
            $addToSet: { checkedInDays: dayKey },
            $inc: {
                balance: reward.baseAmount,
                lifetimeEarned: reward.baseAmount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!updated) {
        const latest = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
            { _id: account._id },
            { projection: { balance: 1, checkedInDays: 1 } },
        );
        const days = Array.isArray(latest?.checkedInDays) ? latest!.checkedInDays.map(String) : [];
        return {
            ok: true,
            alreadyCheckedIn: true,
            amount: reward.baseAmount,
            balance: Number(latest?.balance ?? account.balance) || 0,
            streak: computeConsecutiveCheckinStreak(days, dayKey),
            isGreat: reward.isGreat,
            isBad: reward.isBad,
            bonusAmount: reward.bonusAmount,
        };
    }

    const days = Array.isArray(updated.checkedInDays) ? updated.checkedInDays.map(String) : [dayKey];
    const streak = computeConsecutiveCheckinStreak(days, dayKey);
    const detail = reward.isGreat
        ? `${dayKey} 签到抽中「${fortuneLevel}」，基础奖励 +${reward.baseAmount} 紫钻（当日 AC 1 题再返 +${reward.bonusAmount} 紫钻）`
        : reward.isBad
            ? `${dayKey} 签到抽中「${fortuneLevel}」，基础奖励 +${reward.baseAmount} 紫钻（当日 AC 1 题可逆天改命再返 +${reward.bonusAmount} 紫钻）`
            : `${dayKey} 每日学习签到（${fortuneLevel}），基础奖励 +${reward.baseAmount} 紫钻（当日 AC 1 题再返 +${reward.bonusAmount} 紫钻）`;

    await appendLedger({
        domainId,
        uid,
        kind: 'daily_checkin',
        deltaBalance: reward.baseAmount,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title: `每日学习签到 · ${fortuneLevel}`,
        detail,
        refId: `daily_checkin:${domainId}:${uid}:${dayKey}`,
        meta: {
            dayKey,
            fortuneLevel,
            baseAmount: reward.baseAmount,
            isGreat: reward.isGreat,
            isBad: reward.isBad,
            streak,
        },
        createdAt: now,
    });

    return {
        ok: true,
        alreadyCheckedIn: false,
        amount: reward.baseAmount,
        balance: updated.balance,
        streak,
        isGreat: reward.isGreat,
        isBad: reward.isBad,
        bonusAmount: reward.bonusAmount,
    };
}

export interface ClaimBadFortuneBonusResult {
    ok: boolean;
    alreadyClaimed: boolean;
    amount: number;
    balance: number;
}

/** 每日签到首 AC 额外奖励（吉签 +2 / 凶签逆天改命 +4，当日已签到 + 当日有 AC 时按 domainId + uid + dayKey 原子幂等防重） */
export async function claimBadFortuneBonus(input: {
    domainId: string;
    uid: number;
    dayKey: string;
    fortuneLevel: string;
    now?: Date;
}): Promise<ClaimBadFortuneBonusResult> {
    await ensureDiamondIndexes();
    const domainId = String(input.domainId || '').trim();
    const uid = Number(input.uid);
    const dayKey = String(input.dayKey || '').trim();
    const fortuneLevel = String(input.fortuneLevel || '').trim();
    const now = input.now || new Date();

    if (!domainId || !Number.isInteger(uid) || uid <= 1) {
        throw new Error('invalid_user');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        throw new Error('invalid_day_key');
    }
    const config = await loadDiamondConfig(domainId);
    const reward = resolveDailyCheckinReward(fortuneLevel, config.studyRewards);
    if (reward.bonusAmount <= 0) {
        throw new Error('no_checkin_bonus');
    }

    const account = await getOrCreateAccount(domainId, uid, now);
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            checkedInDays: dayKey,
            claimedCheckinBonusDays: { $nin: [dayKey] },
        },
        {
            $addToSet: { claimedCheckinBonusDays: dayKey },
            $inc: {
                balance: reward.bonusAmount,
                lifetimeEarned: reward.bonusAmount,
            },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!updated) {
        const latest = await db.collection(DIAMOND_ACCOUNT_COLL).findOne(
            { _id: account._id },
            { projection: { balance: 1, checkedInDays: 1, claimedCheckinBonusDays: 1 } },
        );
        const days = Array.isArray(latest?.checkedInDays) ? latest!.checkedInDays.map(String) : [];
        const claimedDays = Array.isArray(latest?.claimedCheckinBonusDays)
            ? latest!.claimedCheckinBonusDays.map(String)
            : [];
        if (!days.includes(dayKey)) {
            throw new Error('not_checked_in');
        }
        if (claimedDays.includes(dayKey)) {
            return {
                ok: true,
                alreadyClaimed: true,
                amount: reward.bonusAmount,
                balance: Number(latest?.balance ?? account.balance) || 0,
            };
        }
        throw new Error('claim_failed');
    }

    await appendLedger({
        domainId,
        uid,
        kind: 'daily_checkin_fortune_bonus',
        deltaBalance: reward.bonusAmount,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title: reward.isBad ? `凶签逆天改命奖励 · ${fortuneLevel}` : `每日签到首 AC 加成 · ${fortuneLevel}`,
        detail: reward.isBad
            ? `${dayKey} 抽中「${fortuneLevel}」后完成 AC 逆天改命，额外获得 +${reward.bonusAmount} 紫钻`
            : `${dayKey} 签到后完成今日 AC，额外获得 +${reward.bonusAmount} 紫钻`,
        refId: `daily_checkin_bonus:${domainId}:${uid}:${dayKey}`,
        meta: {
            dayKey,
            fortuneLevel,
            bonusAmount: reward.bonusAmount,
        },
        createdAt: now,
    });

    return {
        ok: true,
        alreadyClaimed: false,
        amount: reward.bonusAmount,
        balance: updated.balance,
    };
}

export interface ShopTierBrief {
    id: string;
    name: string;
    minPrice: number;
    maxPrice: number;
}

export async function loadAvailableShopTiers(domainId: string): Promise<ShopTierBrief[]> {
    try {
        const { loadShopConfig } = await import('../dtoj-shop/config');
        const cfg = await loadShopConfig(domainId);
        if (cfg && Array.isArray(cfg.tiers) && cfg.tiers.length) {
            return cfg.tiers.map((t) => ({
                id: t.id,
                name: t.name,
                minPrice: t.minPrice,
                maxPrice: t.maxPrice,
            }));
        }
    } catch {
        // dtoj-shop 未加载时退回默认档位元数据
    }
    return [
        { id: 'tier-1', name: '第 1 名专属', minPrice: 60, maxPrice: 100 },
        { id: 'tier-2', name: '第 2-3 名', minPrice: 35, maxPrice: 60 },
        { id: 'tier-3', name: '第 4-5 名', minPrice: 20, maxPrice: 35 },
        { id: 'tier-4', name: '第 6-8 名', minPrice: 15, maxPrice: 25 },
        { id: 'tier-card-26', name: '闪卡精选', minPrice: 35, maxPrice: 55 },
        { id: 'tier-card-18', name: '闪卡小礼', minPrice: 15, maxPrice: 25 },
    ];
}

export interface CardDexRewardsState {
    shopLinkEnabled: boolean;
    shopUrl: string;
    ownedCardCount: number;
    totalCardCount: number;
    cycle: number;
    completedCount: number;
    cooldownDays: number;
    cycleStartedAt: string;
    cycleEndsAt: string;
    remainingCooldownMs: number;
    remainingCooldownDays: number;
    canResetCycle: boolean;
    resetHint: string;
    series: Array<{
        id: string;
        category: string;
        label: string;
        owned: number;
        total: number;
        diamonds: number;
        eligible: boolean;
        claimed: boolean;
    }>;
    shopGoals: Array<{
        id: string;
        requiredCount: number;
        ownedCount: number;
        title: string;
        subtitle: string;
        tierId: string;
        tierName: string;
        priceLabel: string;
        enabled: boolean;
        eligible: boolean;
        claimed: boolean;
    }>;
}

export function computeCardDexRewards(
    domainId: string,
    ownedCardIds: ReadonlySet<string>,
    claimedIds: readonly string[],
    config: DiamondConfig,
    shopTiers: readonly ShopTierBrief[],
    cycleInfo?: {
        cycle?: number;
        completedCount?: number;
        cycleStartedAt?: Date | null;
        now?: Date;
    },
): CardDexRewardsState {
    const claimedSet = new Set(claimedIds || []);
    const totalCardCount = DIAMOND_CARDS.length;
    const ownedCardCount = DIAMOND_CARDS.filter((c) => ownedCardIds.has(c.id)).length;
    const shopUrl = domainId === 'system' ? '/coin/shop' : `/d/${encodeURIComponent(domainId)}/coin/shop`;

    const series = FLASHCARD_SERIES_REWARDS.map((def) => {
        const inCat = DIAMOND_CARDS.filter((c) => c.category === def.category);
        const owned = inCat.filter((c) => ownedCardIds.has(c.id)).length;
        const total = inCat.length;
        const claimed = claimedSet.has(def.id);
        return {
            id: def.id,
            category: def.category,
            label: def.label,
            owned,
            total,
            diamonds: def.diamonds,
            eligible: !claimed && total > 0 && owned >= total,
            claimed,
        };
    });

    const fallbackTier = shopTiers[shopTiers.length - 1] || { id: 'tier-card-18', name: '闪卡小礼', minPrice: 15, maxPrice: 25 };
    const shopGoals = FLASHCARD_SHOP_GOALS.map((g) => {
        const wantTierId = config.cardShopLink?.[g.configField] || g.defaultTierId;
        const matched = shopTiers.find((t) => t.id === wantTierId) || fallbackTier;
        const claimed = claimedSet.has(g.id);
        const requiredCount = Math.min(g.requiredCount, totalCardCount);
        return {
            id: g.id,
            requiredCount,
            ownedCount: ownedCardCount,
            title: g.title,
            subtitle: g.subtitle,
            tierId: matched.id,
            tierName: matched.name,
            priceLabel: `${matched.minPrice}~${matched.maxPrice}元档`,
            enabled: Boolean(config.cardShopLink?.enabled !== false),
            eligible: Boolean(config.cardShopLink?.enabled !== false) && !claimed && ownedCardCount >= requiredCount,
            claimed,
        };
    });

    const cycle = Math.max(1, Math.floor(Number(cycleInfo?.cycle) || 1));
    const completedCount = Math.max(0, Math.floor(Number(cycleInfo?.completedCount) || 0));
    const cooldownDays = Math.max(1, Math.floor(Number(config.cardShopLink?.cycleCooldownDays) || 150));
    const nowMs = (cycleInfo?.now || new Date()).getTime();
    const startMs = cycleInfo?.cycleStartedAt ? new Date(cycleInfo.cycleStartedAt).getTime() : nowMs;
    const cycleEndsAtMs = startMs + cooldownDays * 24 * 60 * 60 * 1000;
    const remainingCooldownMs = Math.max(0, cycleEndsAtMs - nowMs);
    const remainingCooldownDays = remainingCooldownMs <= 0
        ? 0
        : Math.ceil(remainingCooldownMs / (24 * 60 * 60 * 1000));
    const allCardsOwned = ownedCardCount >= totalCardCount;
    const allShopClaimed = shopGoals.every((g) => !g.enabled || g.claimed);
    const canResetCycle = allCardsOwned && allShopClaimed && remainingCooldownMs === 0;
    let resetHint = '';
    if (!allCardsOwned) {
        resetHint = `集齐全部 ${totalCardCount} 张并领完本轮礼物，且周期冷却结束后可开启第 ${cycle + 1} 轮`;
    } else if (!allShopClaimed) {
        resetHint = '请先领取本轮已解锁的神秘商店礼物，再开启新一轮集卡';
    } else if (remainingCooldownMs > 0) {
        resetHint = `本轮集卡已圆满！冷却结束后即可归档荣誉开启第 ${cycle + 1} 轮`;
    } else {
        resetHint = `可归档本轮全图鉴荣誉（点亮全图鉴 ×${completedCount + 1}），清空闪卡开启第 ${cycle + 1} 轮全新收集！`;
    }

    return {
        shopLinkEnabled: Boolean(config.cardShopLink?.enabled !== false),
        shopUrl,
        ownedCardCount,
        totalCardCount,
        cycle,
        completedCount,
        cooldownDays,
        cycleStartedAt: new Date(startMs).toISOString(),
        cycleEndsAt: new Date(cycleEndsAtMs).toISOString(),
        remainingCooldownMs,
        remainingCooldownDays,
        canResetCycle,
        resetHint,
        series,
        shopGoals,
    };
}

export async function claimCardDexReward(input: {
    domainId: string;
    uid: number;
    uname: string;
    rewardId: string;
    isStaff?: boolean;
    now?: Date;
}): Promise<{
    rewardId: string;
    kind: 'series' | 'shop';
    title: string;
    diamonds: number;
    tierName?: string;
    shopUrl?: string;
    balanceAfter: number;
}> {
    await ensureDiamondIndexes();
    const now = input.now || new Date();
    const rewardId = String(input.rewardId || '').trim();
    const [account, inv, config, shopTiers] = await Promise.all([
        getOrCreateAccount(input.domainId, input.uid, now),
        listUserInventory(input.domainId, input.uid),
        loadDiamondConfig(input.domainId),
        loadAvailableShopTiers(input.domainId),
    ]);
    const ownedCardIds = new Set(inv.filter((d) => d.kind === 'card').map((d) => d.itemId));
    const claimedIds = Array.isArray(account.claimedCardRewards) ? account.claimedCardRewards : [];
    const shopUrl = input.domainId === 'system' ? '/coin/shop' : `/d/${encodeURIComponent(input.domainId)}/coin/shop`;

    const seriesDef = FLASHCARD_SERIES_REWARDS.find((s) => s.id === rewardId);
    if (seriesDef) {
        const inCat = DIAMOND_CARDS.filter((c) => c.category === seriesDef.category);
        const owned = inCat.filter((c) => ownedCardIds.has(c.id)).length;
        if (owned < inCat.length) throw new Error('card_reward_not_reached');
        if (claimedIds.includes(rewardId)) throw new Error('card_reward_already_claimed');

        const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: account._id, claimedCardRewards: { $nin: [rewardId] } },
            {
                $addToSet: { claimedCardRewards: rewardId },
                $inc: { balance: seriesDef.diamonds, lifetimeEarned: seriesDef.diamonds },
                $set: { updatedAt: now },
            },
            { returnDocument: 'after' },
        );
        if (!updated) throw new Error('card_reward_already_claimed');
        await appendLedger({
            domainId: input.domainId,
            uid: input.uid,
            kind: 'milestone',
            deltaBalance: seriesDef.diamonds,
            deltaSeasonPoints: 0,
            balanceAfter: updated.balance,
            seasonPointsAfter: updated.seasonPoints,
            seasonKey: updated.seasonKey,
            title: `闪卡图鉴羁绊 · ${seriesDef.label}`,
            detail: `集齐「${seriesDef.label}」全部 ${inCat.length} 张闪卡，奖励 +${seriesDef.diamonds} 紫钻`,
            refId: `card_dex:${rewardId}`,
            createdAt: now,
        });
        return {
            rewardId,
            kind: 'series',
            title: seriesDef.label,
            diamonds: seriesDef.diamonds,
            balanceAfter: updated.balance,
        };
    }

    const shopGoal = FLASHCARD_SHOP_GOALS.find((g) => g.id === rewardId);
    if (!shopGoal) throw new Error('invalid_card_reward');
    if (input.isStaff) throw new Error('staff_cannot_claim_shop');
    if (config.cardShopLink?.enabled === false) throw new Error('card_shop_disabled');

    const totalCardCount = DIAMOND_CARDS.length;
    const ownedCardCount = DIAMOND_CARDS.filter((c) => ownedCardIds.has(c.id)).length;
    const requiredCount = Math.min(shopGoal.requiredCount, totalCardCount);
    if (ownedCardCount < requiredCount) throw new Error('card_reward_not_reached');
    if (claimedIds.includes(rewardId)) throw new Error('card_reward_already_claimed');

    const wantTierId = config.cardShopLink?.[shopGoal.configField] || shopGoal.defaultTierId;
    const fallbackTier = shopTiers[shopTiers.length - 1] || { id: 'tier-3', name: '三档小礼', minPrice: 10, maxPrice: 30 };
    const tier = shopTiers.find((t) => t.id === wantTierId) || fallbackTier;

    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id, claimedCardRewards: { $nin: [rewardId] } },
        {
            $addToSet: { claimedCardRewards: rewardId },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );
    if (!updated) throw new Error('card_reward_already_claimed');

    const cycle = Math.max(1, Math.floor(Number(account.cardDexCycle) || 1));
    const awardId = `${input.domainId}:diamond_dex:c${cycle}:${rewardId}:${input.uid}`;
    const expiresAt = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
    const tierDisplayName = `${tier.name}（第${cycle}轮闪卡图鉴）`;
    await db.collection('dtoj_shop_awards' as any).updateOne(
        { _id: awardId },
        {
            $setOnInsert: {
                _id: awardId,
                domainId: input.domainId,
                month: getSeasonKey(now),
                uid: input.uid,
                uname: input.uname,
                rank: 0,
                rpDelta: 0,
                tierId: tier.id,
                tierName: tierDisplayName,
                minPrice: tier.minPrice,
                maxPrice: tier.maxPrice,
                status: 'available',
                expiresAt,
                settledAt: now,
                notifiedAt: now,
            },
        },
        { upsert: true },
    );

    await appendLedger({
        domainId: input.domainId,
        uid: input.uid,
        kind: 'milestone',
        deltaBalance: 0,
        deltaSeasonPoints: 0,
        balanceAfter: updated.balance,
        seasonPointsAfter: updated.seasonPoints,
        seasonKey: updated.seasonKey,
        title: `闪卡图鉴兑换 · ${tierDisplayName}`,
        detail: `点亮 ${ownedCardCount}/${totalCardCount} 张闪卡，已发放神秘商店「${tier.name}」领奖资格（60 天内有效）`,
        refId: awardId,
        createdAt: now,
    });

    try {
        await MessageModel.send(
            1,
            input.uid,
            `🎉 恭喜你集齐 ${ownedCardCount} 张闪卡，成功解锁 1 次神秘商店【${tier.name}】免费挑礼资格！\n请在 60 天内前往 [神秘商店](${shopUrl}) 挑选心仪礼物并提交申领。`,
            MessageModel.FLAG_UNREAD,
        );
    } catch {
        // 站内信失败不影响领奖资格生效
    }

    return {
        rewardId,
        kind: 'shop',
        title: shopGoal.title,
        diamonds: 0,
        tierName: tier.name,
        shopUrl,
        balanceAfter: updated.balance,
    };
}

export async function resetCardDexCycle(input: {
    domainId: string;
    uid: number;
    isStaff?: boolean;
    now?: Date;
}): Promise<{
    nextCycle: number;
    completedCount: number;
    clearedCards: number;
}> {
    await ensureDiamondIndexes();
    if (input.isStaff) throw new Error('staff_cannot_reset_cycle');
    const now = input.now || new Date();
    const [account, inv, config, shopTiers] = await Promise.all([
        getOrCreateAccount(input.domainId, input.uid, now),
        listUserInventory(input.domainId, input.uid),
        loadDiamondConfig(input.domainId),
        loadAvailableShopTiers(input.domainId),
    ]);
    const ownedCardIds = new Set(inv.filter((d) => d.kind === 'card').map((d) => d.itemId));
    const state = computeCardDexRewards(
        input.domainId,
        ownedCardIds,
        Array.isArray(account.claimedCardRewards) ? account.claimedCardRewards : [],
        config,
        shopTiers,
        {
            cycle: account.cardDexCycle,
            completedCount: account.cardDexCompletedCount,
            cycleStartedAt: account.cardDexCycleStartedAt || account.createdAt,
            now,
        },
    );
    if (state.ownedCardCount < state.totalCardCount) {
        throw new Error('cycle_cards_incomplete');
    }
    if (!state.shopGoals.every((g) => !g.enabled || g.claimed)) {
        throw new Error('cycle_rewards_unclaimed');
    }
    if (state.remainingCooldownDays > 0) {
        throw new Error(`cycle_cooldown:${state.remainingCooldownDays}`);
    }

    const delRes = await db.collection(DIAMOND_INVENTORY_COLL).deleteMany({
        domainId: input.domainId,
        uid: input.uid,
        kind: 'card',
    });
    const nextCycle = state.cycle + 1;
    const completedCount = state.completedCount + 1;
    await db.collection(DIAMOND_ACCOUNT_COLL).updateOne(
        { _id: account._id },
        {
            $set: {
                cardDexCycle: nextCycle,
                cardDexCompletedCount: completedCount,
                cardDexCycleStartedAt: now,
                claimedCardRewards: [],
                updatedAt: now,
            },
        },
    );
    await appendLedger({
        domainId: input.domainId,
        uid: input.uid,
        kind: 'milestone',
        deltaBalance: 0,
        deltaSeasonPoints: 0,
        balanceAfter: account.balance,
        seasonPointsAfter: account.seasonPoints,
        seasonKey: account.seasonKey,
        title: `闪卡图鉴归档 · 开启第 ${nextCycle} 轮`,
        detail: `已点亮「全图鉴荣誉 ×${completedCount}」，清空 ${delRes.deletedCount} 张闪卡开启新一轮收集（装扮与紫钻全部保留）`,
        refId: `card_cycle:${nextCycle}`,
        createdAt: now,
    });
    return {
        nextCycle,
        completedCount,
        clearedCards: delRes.deletedCount,
    };
}

export async function issueUserVoucher(input: {
    domainId: string;
    uid: number;
    uname: string;
    template: DiamondVoucherTemplate;
    source: string;
    now?: Date;
}): Promise<DiamondUserVoucherDoc> {
    await ensureDiamondIndexes();
    const now = input.now || new Date();
    const doc: DiamondUserVoucherDoc = {
        _id: new ObjectId(),
        domainId: input.domainId,
        uid: input.uid,
        uname: input.uname || `User#${input.uid}`,
        templateId: input.template.id,
        title: input.template.title,
        description: input.template.description,
        rarity: input.template.rarity,
        status: 'owned',
        studentNote: '',
        staffNote: '',
        source: input.source,
        createdAt: now,
        updatedAt: now,
    };
    await db.collection(DIAMOND_VOUCHERS_COLL).insertOne(doc);
    return doc;
}

export async function listUserVouchers(domainId: string, uid: number, limit = 50): Promise<DiamondUserVoucherDoc[]> {
    await ensureDiamondIndexes();
    return db.collection(DIAMOND_VOUCHERS_COLL)
        .find({ domainId, uid })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
}

export async function requestVoucherRedeem(
    domainId: string,
    uid: number,
    userVoucherId: string,
    note = '',
): Promise<DiamondUserVoucherDoc> {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(userVoucherId)) throw new Error('invalid_voucher_id');
    const now = new Date();
    const updated = await db.collection(DIAMOND_VOUCHERS_COLL).findOneAndUpdate(
        { _id: new ObjectId(userVoucherId), domainId, uid, status: 'owned' },
        {
            $set: {
                status: 'pending',
                studentNote: String(note || '').trim().slice(0, 200),
                requestedAt: now,
                updatedAt: now,
            },
        },
        { returnDocument: 'after' },
    );
    if (!updated) throw new Error('voucher_not_redeemable');
    return updated;
}

export async function fulfillUserVoucher(input: {
    domainId: string;
    userVoucherId: string;
    action: 'fulfill' | 'reject';
    staffUid: number;
    staffName: string;
    staffNote?: string;
    allowedUids: Set<number> | null;
}): Promise<DiamondUserVoucherDoc> {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.userVoucherId)) throw new Error('invalid_voucher_id');
    const oid = new ObjectId(input.userVoucherId);
    const existing = await db.collection(DIAMOND_VOUCHERS_COLL).findOne({
        _id: oid,
        domainId: input.domainId,
    });
    if (!existing) throw new Error('voucher_not_found');
    if (input.allowedUids !== null && !input.allowedUids.has(existing.uid)) {
        throw new Error('forbidden_student_scope');
    }
    if (existing.status !== 'pending' && existing.status !== 'owned') {
        throw new Error('voucher_already_handled');
    }

    const now = new Date();
    const nextStatus: UserVoucherStatus = input.action === 'fulfill' ? 'fulfilled' : 'rejected';
    const cleanNote = String(input.staffNote || '').trim().slice(0, 200);
    const updated = await db.collection(DIAMOND_VOUCHERS_COLL).findOneAndUpdate(
        { _id: oid, domainId: input.domainId, status: { $in: ['pending', 'owned'] } },
        {
            $set: {
                status: nextStatus,
                staffNote: cleanNote,
                fulfilledAt: now,
                fulfilledBy: input.staffUid,
                fulfilledByName: String(input.staffName || '').slice(0, 60),
                updatedAt: now,
            },
        },
        { returnDocument: 'after' },
    );
    if (!updated) throw new Error('voucher_already_handled');

    try {
        const url = domainDiamondUrl(input.domainId, 'vouchers');
        const msg = nextStatus === 'fulfilled'
            ? '【特权券已核销】老师已核销你的「{0}」{1}'
            : '【特权券申请已驳回】你的「{0}」申领未通过{1}';
        const detail = cleanNote ? `（备注：${cleanNote}）` : '！';
        await MessageModel.send(
            1,
            updated.uid,
            JSON.stringify({ message: msg, params: [updated.title, detail], url }),
            MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
        );
    } catch (err) {
        logger.warn('notify voucher fulfill failed: %o', err);
    }

    return updated;
}

export async function adjustUserDiamonds(input: {
    domainId: string;
    targetUid: number;
    deltaBalance: number;
    includeSeasonPoints: boolean;
    reason: string;
    actorUid: number;
    actorName: string;
    allowedUids: Set<number> | null;
    now?: Date;
}): Promise<{
    uid: number;
    deltaBalance: number;
    deltaSeasonPoints: number;
    balanceAfter: number;
    seasonPointsAfter: number;
    tier: TierSnapshot;
}> {
    await ensureDiamondIndexes();
    const reason = String(input.reason || '').trim().slice(0, 160);
    if (!reason) throw new Error('reason_required');
    const rawDelta = Math.trunc(Number(input.deltaBalance));
    if (!Number.isSafeInteger(rawDelta) || rawDelta === 0 || Math.abs(rawDelta) > 10000) {
        throw new Error('invalid_delta');
    }
    if (!Number.isInteger(input.targetUid) || input.targetUid <= 1) {
        throw new Error('invalid_target_uid');
    }
    if (input.allowedUids !== null && !input.allowedUids.has(input.targetUid)) {
        throw new Error('forbidden_student_scope');
    }
    const targetIsStaff = await isDiamondStaffUid(input.domainId, input.targetUid);
    if (targetIsStaff) {
        throw new Error('cannot_adjust_staff');
    }

    const now = input.now || new Date();
    const account = await getOrCreateAccount(input.domainId, input.targetUid, now);

    // 扣钻不能扣成负数；余额已为 0 时明确拒绝扣减；赛季分只允许正向课堂奖钻增加（花钻/扣钻均不掉段）
    if (rawDelta < 0 && account.balance <= 0) {
        throw new Error('insufficient_balance');
    }
    const appliedDeltaBalance = rawDelta < 0
        ? -Math.min(account.balance, Math.abs(rawDelta))
        : rawDelta;
    const appliedDeltaSeason = (rawDelta > 0 && input.includeSeasonPoints) ? rawDelta : 0;

    const incFields: Record<string, number> = {
        balance: appliedDeltaBalance,
    };
    if (appliedDeltaBalance > 0) incFields.lifetimeEarned = appliedDeltaBalance;
    if (appliedDeltaSeason > 0) incFields.seasonPoints = appliedDeltaSeason;

    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id },
        {
            $inc: incFields,
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    const afterAcc = updated || {
        ...account,
        balance: Math.max(0, account.balance + appliedDeltaBalance),
        seasonPoints: account.seasonPoints + appliedDeltaSeason,
    };

    await appendLedger({
        domainId: input.domainId,
        uid: input.targetUid,
        kind: 'teacher_adjust',
        deltaBalance: appliedDeltaBalance,
        deltaSeasonPoints: appliedDeltaSeason,
        balanceAfter: afterAcc.balance,
        seasonPointsAfter: afterAcc.seasonPoints,
        seasonKey: afterAcc.seasonKey,
        title: `${rawDelta > 0 ? '老师奖励紫钻' : '老师调整扣除'}（${input.actorName}）`,
        detail: `${reason}${appliedDeltaSeason > 0 ? ` · 同步计入本月段位分 +${appliedDeltaSeason}` : ''}`,
        refId: `staff:${input.actorUid}`,
        meta: { actorUid: input.actorUid, actorName: input.actorName, includeSeasonPoints: appliedDeltaSeason > 0 },
        createdAt: now,
    });

    let finalBalance = afterAcc.balance;
    const tierSnap = getTierByPoints(afterAcc.seasonPoints);

    // 若老师正向加分触发段位晋级，也补发晋级礼盒与记录王者印记
    if (appliedDeltaSeason > 0) {
        const prevPoints = Math.max(0, afterAcc.seasonPoints - appliedDeltaSeason);
        const crossed = getCrossedTierPromotions(prevPoints, afterAcc.seasonPoints, afterAcc.promotedTiers || []);
        const totalBonus = crossed.reduce((sum, t) => sum + t.promoteBonus, 0);
        const needHighest = tierSnap.order > (afterAcc.highestTierOrder || 0);
        const needKingMark = tierSnap.tierId === 'king' && !(afterAcc.kingMarks || []).includes(afterAcc.seasonKey);
        if (totalBonus > 0 || needHighest || needKingMark) {
            const setFields: Record<string, unknown> = { updatedAt: now };
            if (needHighest) {
                setFields.highestTierId = tierSnap.tierId;
                setFields.highestTierOrder = tierSnap.order;
            }
            const updateOps: Record<string, unknown> = { $set: setFields };
            if (totalBonus > 0) updateOps.$inc = { balance: totalBonus, lifetimeEarned: totalBonus };
            const addToSet: Record<string, unknown> = {};
            if (crossed.length) addToSet.promotedTiers = { $each: crossed.map((t) => t.id) };
            if (needKingMark) addToSet.kingMarks = afterAcc.seasonKey;
            if (Object.keys(addToSet).length) updateOps.$addToSet = addToSet;
            const afterPromo = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
                { _id: account._id },
                updateOps as any,
                { returnDocument: 'after' },
            );
            if (afterPromo) finalBalance = afterPromo.balance;
            if (totalBonus > 0) {
                const top = crossed[crossed.length - 1];
                await appendLedger({
                    domainId: input.domainId,
                    uid: input.targetUid,
                    kind: 'promote_bonus',
                    deltaBalance: totalBonus,
                    deltaSeasonPoints: 0,
                    balanceAfter: finalBalance,
                    seasonPointsAfter: afterAcc.seasonPoints,
                    seasonKey: afterAcc.seasonKey,
                    title: `晋级「${top.name}」礼盒`,
                    detail: `${top.unlockLabel}，礼盒 +${totalBonus} 紫钻`,
                    refId: `${afterAcc.seasonKey}:${top.id}`,
                    createdAt: now,
                });
            }
        }
    }

    try {
        const url = domainDiamondUrl(input.domainId, 'ledger');
        const actionText = rawDelta > 0
            ? `奖励了 +${appliedDeltaBalance} 紫钻${appliedDeltaSeason > 0 ? `（含段位分 +${appliedDeltaSeason}）` : ''}`
            : `调整扣除了 ${Math.abs(appliedDeltaBalance)} 紫钻`;
        await MessageModel.send(
            1,
            input.targetUid,
            JSON.stringify({
                message: '【紫钻通知】{0} 老师为你{1}，原因：{2}',
                params: [input.actorName, actionText, reason],
                url,
            }),
            MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
        );
    } catch (err) {
        logger.warn('notify manual diamond adjust failed: %o', err);
    }

    return {
        uid: input.targetUid,
        deltaBalance: appliedDeltaBalance,
        deltaSeasonPoints: appliedDeltaSeason,
        balanceAfter: finalBalance,
        seasonPointsAfter: afterAcc.seasonPoints,
        tier: tierSnap,
    };
}

export async function listUserLedger(domainId: string, uid: number, limit = 50): Promise<DiamondLedgerDoc[]> {
    await ensureDiamondIndexes();
    return db.collection(DIAMOND_LEDGER_COLL)
        .find({ domainId, uid })
        .sort({ createdAt: -1 })
        .limit(Math.min(100, Math.max(1, limit)))
        .toArray();
}

export interface UserDiamondSummary {
    uid: number;
    seasonKey: string;
    seasonLabel: string;
    balance: number;
    seasonPoints: number;
    lifetimeEarned: number;
    tier: TierSnapshot;
    highestTier: {
        tierId: DiamondTierId;
        tierName: string;
        color: string;
        bgGradient: string;
    };
    kingMarks: string[];
    kingMarkCount: number;
    quarterMedals: Array<QuarterMedalRecord & { awardedAtText: string }>;
    currentQuarter: {
        quarterKey: string;
        label: string;
        seasonName: string;
    };
    milestones: Array<{
        id: 'm50' | 'm150' | 'm350' | 'm650';
        points: number;
        title: string;
        diamonds: number;
        minCardRarity: ItemRarity | null;
        rewardText: string;
        reached: boolean;
        claimed: boolean;
        claimable: boolean;
    }>;
    equippedFrameId: string;
    equippedTitleId: string;
    equippedBannerId: string;
    equippedCardId: string;
    equippedFrame: DiamondFrameItem | null;
    equippedTitle: DiamondTitleItem | null;
    equippedBanner: DiamondBannerItem | null;
    equippedCard: DiamondCardItem | null;
    boxPityCounter: number;
    pityThreshold: number;
    pityRemaining: number;
    boxSsrPityCounter: number;
    ssrPityThreshold: number;
    ssrPityRemaining: number;
    boxSsrRatePercent: number;
    dailyPlayCount: number;
    dailyGameLimit: number;
    dailyRemaining: number;
    focusLock: FocusLockStatus;
    collectionStats: {
        framesOwned: number;
        framesTotal: number;
        titlesOwned: number;
        titlesTotal: number;
        cardsOwned: number;
        cardsTotal: number;
        bannersOwned: number;
        bannersTotal: number;
    };
    seasonHistory: Array<SeasonHistoryEntry & { settledAtText: string }>;
}

export async function getUserDiamondSummary(
    domainId: string,
    uid: number,
    now: Date = new Date(),
): Promise<UserDiamondSummary> {
    await ensureDiamondIndexes();
    const [account, config, inventory, groups, domainBanners, cardUrlMap] = await Promise.all([
        getOrCreateAccount(domainId, uid, now),
        loadDiamondConfig(domainId),
        listUserInventory(domainId, uid),
        getUserGroupNames(domainId, uid).catch(() => [] as string[]),
        listAllBannersForDomain(domainId),
        listCardImageUrlsForDomain(domainId),
    ]);

    const tier = getTierByPoints(account.seasonPoints);
    const highestDef = getTierDef(account.highestTierId || tier.tierId);
    const claimedSet = new Set(account.claimedMilestones || []);
    const today = getDayKey(now);
    const dailyPlayCount = account.dailyPlayDate === today ? (account.dailyPlayCount || 0) : 0;
    const focusLock = evaluateFocusLock(config, groups, now.getTime());
    const quarter = getQuarterInfo(account.seasonKey);

    let framesOwned = 0;
    let titlesOwned = 0;
    let cardsOwned = 0;
    const ownedBannerIds = new Set<string>();
    for (const doc of inventory) {
        if (doc.kind === 'frame') framesOwned += 1;
        else if (doc.kind === 'title') titlesOwned += 1;
        else if (doc.kind === 'card') cardsOwned += 1;
        else if (doc.kind === 'banner') ownedBannerIds.add(doc.itemId);
    }
    const highestOrder = Math.max(tier.order, Number(account.highestTierOrder || 0));
    const maxKingStars = getUserMaxKingStars(account, tier);
    const bannersOwned = domainBanners.filter((b) => {
        const { seriesUnlocked, unlockedByTier } = evaluateBannerTierAccess(b, highestOrder, maxKingStars, false);
        return seriesUnlocked && (b.unlockType === 'free' || ownedBannerIds.has(b.id) || unlockedByTier);
    }).length;
    const equippedBannerRaw = account.equippedBannerId
        ? (domainBanners.find((b) => b.id === account.equippedBannerId) || null)
        : null;
    const equippedBanner = equippedBannerRaw && equippedBannerRaw.imageUrl ? equippedBannerRaw : null;

    const pityThreshold = config.boxConfig?.rPityThreshold || BOX_PITY_THRESHOLD;
    const ssrPityThreshold = config.boxConfig?.ssrPityThreshold || 0;
    const boxPityCounter = Math.max(0, Math.min(pityThreshold - 1, account.boxPityCounter || 0));
    const boxSsrPityCounter = ssrPityThreshold > 0
        ? Math.max(0, Math.min(ssrPityThreshold - 1, account.boxSsrPityCounter || 0))
        : 0;
    const boxSsrRatePercent = getBoxSsrRateForTier(tier.tierOrder, config.boxConfig);

    return {
        uid,
        seasonKey: account.seasonKey,
        seasonLabel: getSeasonLabel(account.seasonKey),
        balance: account.balance || 0,
        seasonPoints: account.seasonPoints || 0,
        lifetimeEarned: account.lifetimeEarned || 0,
        tier,
        highestTier: {
            tierId: highestDef.id,
            tierName: highestDef.name,
            color: highestDef.color,
            bgGradient: highestDef.bgGradient,
        },
        kingMarks: Array.isArray(account.kingMarks) ? account.kingMarks : [],
        kingMarkCount: Array.isArray(account.kingMarks) ? account.kingMarks.length : 0,
        quarterMedals: (account.quarterMedals || []).map((m) => ({
            ...m,
            awardedAtText: formatDateTimeCN(m.awardedAt),
        })),
        currentQuarter: {
            quarterKey: quarter.quarterKey,
            label: quarter.label,
            seasonName: quarter.seasonName,
        },
        milestones: MONTHLY_MILESTONES.map((m) => {
            const reached = account.seasonPoints >= m.points;
            const claimed = claimedSet.has(m.id);
            return {
                ...m,
                reached,
                claimed,
                claimable: reached && !claimed,
            };
        }),
        equippedFrameId: account.equippedFrameId || '',
        equippedTitleId: account.equippedTitleId || '',
        equippedBannerId: account.equippedBannerId || '',
        equippedCardId: account.equippedCardId || '',
        equippedFrame: getFrameById(account.equippedFrameId),
        equippedTitle: getTitleById(account.equippedTitleId),
        equippedBanner,
        equippedCard: (() => { const c = getCardById(account.equippedCardId); return c ? resolveCardWithImages(c, cardUrlMap) : null; })(),
        boxPityCounter,
        pityThreshold,
        pityRemaining: Math.max(1, pityThreshold - boxPityCounter),
        boxSsrPityCounter,
        ssrPityThreshold,
        ssrPityRemaining: ssrPityThreshold > 0 ? Math.max(1, ssrPityThreshold - boxSsrPityCounter) : 0,
        boxSsrRatePercent,
        dailyPlayCount,
        dailyGameLimit: config.dailyGameLimit,
        dailyRemaining: Math.max(0, config.dailyGameLimit - dailyPlayCount),
        focusLock,
        collectionStats: {
            framesOwned,
            framesTotal: DIAMOND_FRAMES.length,
            titlesOwned,
            titlesTotal: DIAMOND_TITLES.length,
            cardsOwned,
            cardsTotal: DIAMOND_CARDS.length,
            bannersOwned,
            bannersTotal: domainBanners.length,
        },
        seasonHistory: (account.seasonHistory || []).slice().reverse().map((h) => ({
            ...h,
            settledAtText: formatDateTimeCN(h.settledAt),
        })),
    };
}

export interface UserDiamondBadge {
    uid: number;
    tierId: DiamondTierId;
    tierName: string;
    subTier: string;
    fullTierName: string;
    tierColor: string;
    tierBgGradient: string;
    seasonPoints: number;
    kingStars: number;
    kingMarkCount: number;
    frame: DiamondFrameItem | null;
    title: DiamondTitleItem | null;
    banner: DiamondBannerItem | null;
    card: DiamondCardItem | null;
}

/**
 * 批量读取多用户紫钻段位徽章、穿戴头像框、个性称号、主页壁纸与本命闪卡（一次 MongoDB $in 查询，杜绝 N+1）。
 */
export async function getUserDiamondBadgesBatch(
    domainId: string,
    uids: readonly number[],
    now: Date = new Date(),
): Promise<Record<number, UserDiamondBadge>> {
    await ensureDiamondIndexes();
    const cleanUids = [...new Set(uids.map((u) => Number(u)).filter((u) => Number.isInteger(u) && u > 0))];
    if (!cleanUids.length) return {};

    const [docs, domainBanners, cardUrlMap] = await Promise.all([
        db.collection(DIAMOND_ACCOUNT_COLL)
            .find({ domainId, uid: { $in: cleanUids } })
            .project<Pick<
                DiamondAccountDoc,
                'uid' | 'seasonKey' | 'seasonPoints' | 'kingMarks' | 'equippedFrameId' | 'equippedTitleId' | 'equippedBannerId' | 'equippedCardId'
            >>({
                uid: 1,
                seasonKey: 1,
                seasonPoints: 1,
                kingMarks: 1,
                equippedFrameId: 1,
                equippedTitleId: 1,
                equippedBannerId: 1,
                equippedCardId: 1,
            })
            .toArray(),
        listAllBannersForDomain(domainId),
        listCardImageUrlsForDomain(domainId),
    ]);
    const bannerMap = new Map(domainBanners.map((b) => [b.id, b]));

    const currentSeasonKey = getSeasonKey(now);
    const prevSeasonKey = getPreviousSeasonKey(currentSeasonKey);
    const result: Record<number, UserDiamondBadge> = {};

    for (const doc of docs) {
        let effectivePoints = doc.seasonPoints || 0;
        if (doc.seasonKey && doc.seasonKey < currentSeasonKey) {
            if (doc.seasonKey === prevSeasonKey) {
                const prevTier = getTierByPoints(doc.seasonPoints || 0);
                effectivePoints = getSoftInheritPoints(prevTier.tierId);
            } else {
                effectivePoints = 0;
            }
        }
        const tier = getTierByPoints(effectivePoints);
        const bResolved = doc.equippedBannerId ? (bannerMap.get(doc.equippedBannerId) || null) : null;
        const cRaw = getCardById(doc.equippedCardId);
        result[doc.uid] = {
            uid: doc.uid,
            tierId: tier.tierId,
            tierName: tier.tierName,
            subTier: tier.subTier,
            fullTierName: tier.fullName,
            tierColor: tier.color,
            tierBgGradient: tier.bgGradient,
            seasonPoints: effectivePoints,
            kingStars: tier.kingStars,
            kingMarkCount: Array.isArray(doc.kingMarks) ? doc.kingMarks.length : 0,
            frame: getFrameById(doc.equippedFrameId),
            title: getTitleById(doc.equippedTitleId),
            banner: bResolved && bResolved.imageUrl ? bResolved : null,
            card: cRaw ? resolveCardWithImages(cRaw, cardUrlMap) : null,
        };
    }

    return result;
}

export interface DiamondManageOverview {
    stats: {
        activeStudents: number;
        monthEarned: number;
        monthKings: number;
        pendingVouchers: number;
    };
    students: Array<{
        uid: number;
        uname: string;
        displayName: string;
        balance: number;
        seasonPoints: number;
        tierName: string;
        tierColor: string;
        tierBgGradient: string;
        kingMarkCount: number;
        groups: string[];
    }>;
    vouchers: Array<{
        _id: string;
        uid: number;
        uname: string;
        title: string;
        description: string;
        rarity: ItemRarity;
        status: UserVoucherStatus;
        statusLabel: string;
        studentNote: string;
        staffNote: string;
        createdAtText: string;
        requestedAtText: string;
        fulfilledByName: string;
    }>;
    recentAdjusts: Array<{
        uid: number;
        uname: string;
        deltaBalance: number;
        deltaSeasonPoints: number;
        title: string;
        detail: string;
        createdAtText: string;
    }>;
}

const VOUCHER_STATUS_LABELS: Record<UserVoucherStatus, string> = {
    owned: '学生持有中',
    pending: '待核销',
    fulfilled: '已核销',
    rejected: '已驳回',
};

export async function getDiamondManageOverview(
    domainId: string,
    scope: DiamondManagerScope,
    now: Date = new Date(),
): Promise<DiamondManageOverview> {
    await ensureDiamondIndexes();
    const seasonKey = getSeasonKey(now);
    const uidFilter = scope.managedStudentUids !== null
        ? { uid: { $in: [...scope.managedStudentUids] } }
        : {};

    const [domainUsers, roles, allGroups, accounts, vouchers, adjusts, monthEarnedAgg] = await Promise.all([
        db.collection('domain.user')
            .find({ domainId, uid: { $gt: 1 }, join: true, ...uidFilter })
            .project<{ uid: number; role?: string }>({ uid: 1, role: 1 })
            .toArray(),
        DomainModel.getRoles(domainId),
        UserModel.listGroup(domainId),
        db.collection(DIAMOND_ACCOUNT_COLL)
            .find({ domainId, ...uidFilter })
            .toArray(),
        db.collection(DIAMOND_VOUCHERS_COLL)
            .find({ domainId, ...uidFilter })
            .sort({ status: -1, createdAt: -1 })
            .limit(100)
            .toArray(),
        db.collection(DIAMOND_LEDGER_COLL)
            .find({ domainId, kind: 'teacher_adjust', ...uidFilter })
            .sort({ createdAt: -1 })
            .limit(30)
            .toArray(),
        db.collection(DIAMOND_LEDGER_COLL)
            .aggregate<{ _id: null; total: number }>([
                { $match: { domainId, seasonKey, deltaBalance: { $gt: 0 }, ...uidFilter } },
                { $group: { _id: null, total: { $sum: '$deltaBalance' } } },
            ])
            .toArray(),
    ]);

    const rolePermMap = new Map<string, bigint>(
        roles.map((r: { _id: string; perm: bigint | string }) => [r._id, BigInt(r.perm)]),
    );
    const allCandidateUids = [...new Set([
        ...domainUsers.map((d) => d.uid),
        ...accounts.map((a) => a.uid),
        ...adjusts.map((l) => l.uid),
    ])];
    const udocs = allCandidateUids.length
        ? await UserModel.getMulti({ _id: { $in: allCandidateUids } }, ['_id', 'uname', 'priv']).toArray()
        : [];
    const udocMap = new Map(udocs.map((u) => [u._id, u]));

    const userGroupsMap = new Map<number, string[]>();
    for (const g of allGroups) {
        for (const u of (g.uids || [])) {
            const arr = userGroupsMap.get(u) || [];
            arr.push(g.name);
            userGroupsMap.set(u, arr);
        }
    }

    const accountMap = new Map<number, DiamondAccountDoc>(accounts.map((a) => [a.uid, a]));
    const prevSeasonKey = getPreviousSeasonKey(seasonKey);

    const students: DiamondManageOverview['students'] = [];
    let activeStudents = 0;
    let monthKings = 0;

    for (const du of domainUsers) {
        const udoc = udocMap.get(du.uid);
        if (!udoc) continue;
        const priv = Number(udoc.priv) || 0;
        if (!(priv & PRIV.PRIV_USER_PROFILE)) continue;
        const role = du.role || 'default';
        if (isDiamondStaffRole(role, rolePermMap.get(role) ?? 0n, priv)) continue;

        const acc = accountMap.get(du.uid);
        let effPoints = 0;
        if (acc) {
            if (acc.seasonKey === seasonKey) effPoints = acc.seasonPoints || 0;
            else if (acc.seasonKey === prevSeasonKey) {
                effPoints = getSoftInheritPoints(getTierByPoints(acc.seasonPoints || 0).tierId);
            }
        }
        const tier = getTierByPoints(effPoints);
        if (acc && (acc.lifetimeEarned > 0 || effPoints > 0)) activeStudents += 1;
        if (tier.tierId === 'king') monthKings += 1;

        students.push({
            uid: du.uid,
            uname: udoc.uname,
            displayName: (udoc as any).displayName || udoc.uname,
            balance: acc?.balance || 0,
            seasonPoints: effPoints,
            tierName: tier.fullName,
            tierColor: tier.color,
            tierBgGradient: tier.bgGradient,
            kingMarkCount: acc?.kingMarks?.length || 0,
            groups: userGroupsMap.get(du.uid) || [],
        });
    }

    students.sort((a, b) => b.seasonPoints - a.seasonPoints || b.balance - a.balance || a.uid - b.uid);

    const pendingVouchers = vouchers.filter((v) => v.status === 'pending').length;
    // 把 pending 排在最前面方便老师一眼核销
    const statusWeight: Record<UserVoucherStatus, number> = {
        pending: 0,
        owned: 1,
        fulfilled: 2,
        rejected: 3,
    };
    const sortedVouchers = vouchers.slice().sort(
        (a, b) => statusWeight[a.status] - statusWeight[b.status]
            || b.createdAt.getTime() - a.createdAt.getTime(),
    );

    return {
        stats: {
            activeStudents,
            monthEarned: monthEarnedAgg[0]?.total || 0,
            monthKings,
            pendingVouchers,
        },
        students,
        vouchers: sortedVouchers.map((v) => ({
            _id: v._id.toHexString(),
            uid: v.uid,
            uname: v.uname || udocMap.get(v.uid)?.uname || `#${v.uid}`,
            title: v.title,
            description: v.description,
            rarity: v.rarity,
            status: v.status,
            statusLabel: VOUCHER_STATUS_LABELS[v.status] || v.status,
            studentNote: v.studentNote || '',
            staffNote: v.staffNote || '',
            createdAtText: formatDateTimeCN(v.createdAt),
            requestedAtText: formatDateTimeCN(v.requestedAt),
            fulfilledByName: v.fulfilledByName || '',
        })),
        recentAdjusts: adjusts.map((l) => ({
            uid: l.uid,
            uname: udocMap.get(l.uid)?.uname || `#${l.uid}`,
            deltaBalance: l.deltaBalance,
            deltaSeasonPoints: l.deltaSeasonPoints,
            title: l.title,
            detail: l.detail || '',
            createdAtText: formatDateTimeCN(l.createdAt),
        })),
    };
}

export type DiamondManageLeaderboardSort = 'balance' | 'todayEarned' | 'seasonPoints' | 'lifetimeEarned';
export type DiamondManageLeaderboardTab = 'all' | 'silent' | 'hoard';

export interface DiamondManageLeaderboardItem {
    rank: number;
    uid: number;
    uname: string;
    displayName: string;
    groups: string[];
    balance: number;
    seasonPoints: number;
    lifetimeEarned: number;
    tierName: string;
    tierColor: string;
    tierBgGradient: string;
    kingMarkCount: number;
    todayEarned: number;
    todaySpent: number;
    todayFirstAc: number;
    earn7d: number;
    spend7d: number;
    cardCount: number;
    cardTotal: number;
    lastEarnedAtText: string;
    isSilent: boolean;
    isHoard: boolean;
}

export interface DiamondManageLeaderboardResult {
    updatedAt: number;
    updatedAtText: string;
    dailyFirstAcLimit: number;
    bonusActive: boolean;
    bonusTitle: string;
    groups: string[];
    economy: {
        studentCount: number;
        holdersCount: number;
        totalBalance: number;
        todayEarned: number;
        todaySpent: number;
        recycleRate: number;
        todayActiveEarners: number;
        nearCapCount: number;
    };
    counts: {
        all: number;
        silent: number;
        hoard: number;
    };
    page: number;
    pageSize: number;
    totalPages: number;
    totalFiltered: number;
    items: DiamondManageLeaderboardItem[];
}

export async function getDiamondManageLeaderboard(
    domainId: string,
    scope: DiamondManagerScope,
    options: {
        sort?: string;
        tab?: string;
        group?: string;
        q?: string;
        page?: number;
        limit?: number;
    } = {},
    now: Date = new Date(),
): Promise<DiamondManageLeaderboardResult> {
    await ensureDiamondIndexes();
    const seasonKey = getSeasonKey(now);
    const prevSeasonKey = getPreviousSeasonKey(seasonKey);
    const dayStartUtc = getShanghaiDayStartUtc(now);
    const sevenDaysAgoUtc = new Date(dayStartUtc.getTime() - 6 * 86400 * 1000);
    const uidFilter = scope.managedStudentUids !== null
        ? { uid: { $in: [...scope.managedStudentUids] } }
        : {};

    const [
        domainUsers,
        roles,
        allGroups,
        accounts,
        config,
        todayLedgerAgg,
        weekLedgerAgg,
        lastEarnAgg,
        todayFirstAcAgg,
        cardCountAgg,
    ] = await Promise.all([
        db.collection('domain.user')
            .find({ domainId, uid: { $gt: 1 }, join: true, ...uidFilter })
            .project<{ uid: number; role?: string }>({ uid: 1, role: 1 })
            .toArray(),
        DomainModel.getRoles(domainId),
        UserModel.listGroup(domainId),
        db.collection(DIAMOND_ACCOUNT_COLL)
            .find({ domainId, ...uidFilter })
            .toArray(),
        loadDiamondConfig(domainId),
        db.collection(DIAMOND_LEDGER_COLL)
            .aggregate<{ _id: number; earned: number; spent: number }>([
                { $match: { domainId, createdAt: { $gte: dayStartUtc }, ...uidFilter } },
                {
                    $group: {
                        _id: '$uid',
                        earned: {
                            $sum: { $cond: [{ $gt: ['$deltaBalance', 0] }, '$deltaBalance', 0] },
                        },
                        spent: {
                            $sum: { $cond: [{ $lt: ['$deltaBalance', 0] }, { $abs: '$deltaBalance' }, 0] },
                        },
                    },
                },
            ])
            .toArray(),
        db.collection(DIAMOND_LEDGER_COLL)
            .aggregate<{ _id: number; earn7d: number; spend7d: number }>([
                { $match: { domainId, createdAt: { $gte: sevenDaysAgoUtc }, ...uidFilter } },
                {
                    $group: {
                        _id: '$uid',
                        earn7d: {
                            $sum: { $cond: [{ $gt: ['$deltaBalance', 0] }, '$deltaBalance', 0] },
                        },
                        spend7d: {
                            $sum: { $cond: [{ $lt: ['$deltaBalance', 0] }, { $abs: '$deltaBalance' }, 0] },
                        },
                    },
                },
            ])
            .toArray(),
        db.collection(DIAMOND_LEDGER_COLL)
            .aggregate<{ _id: number; lastAt: Date }>([
                { $match: { domainId, deltaBalance: { $gt: 0 }, ...uidFilter } },
                { $group: { _id: '$uid', lastAt: { $max: '$createdAt' } } },
            ])
            .toArray(),
        db.collection(DIAMOND_FIRST_AC_COLL)
            .aggregate<{ _id: number; cnt: number }>([
                { $match: { domainId, createdAt: { $gte: dayStartUtc }, ...uidFilter } },
                { $group: { _id: '$uid', cnt: { $sum: 1 } } },
            ])
            .toArray(),
        db.collection(DIAMOND_INVENTORY_COLL)
            .aggregate<{ _id: number; cardIds: string[] }>([
                { $match: { domainId, kind: 'card', ...uidFilter } },
                { $group: { _id: '$uid', cardIds: { $addToSet: '$itemId' } } },
            ])
            .toArray(),
    ]);

    const effective = resolveEffectiveAcDropConfig(config, now.getTime());
    const dailyFirstAcLimit = effective.dailyFirstAcLimit;
    const bonusActive = Boolean(effective.bonusEvent);
    const bonusTitle = bonusActive ? (effective.bonusEvent?.title || config.bonusEvent.title || '限时双倍活动') : '';

    const rolePermMap = new Map<string, bigint>(
        roles.map((r: { _id: string; perm: bigint | string }) => [r._id, BigInt(r.perm)]),
    );
    const candidateUids = [...new Set(domainUsers.map((d) => d.uid))];
    const udocs = candidateUids.length
        ? await UserModel.getMulti({ _id: { $in: candidateUids } }, ['_id', 'uname', 'priv']).toArray()
        : [];
    const udocMap = new Map(udocs.map((u) => [u._id, u]));

    const userGroupsMap = new Map<number, string[]>();
    for (const g of allGroups) {
        for (const u of (g.uids || [])) {
            const arr = userGroupsMap.get(u) || [];
            arr.push(g.name);
            userGroupsMap.set(u, arr);
        }
    }

    const accountMap = new Map<number, DiamondAccountDoc>(accounts.map((a) => [a.uid, a]));
    const todayMap = new Map(todayLedgerAgg.map((r) => [r._id, r]));
    const weekMap = new Map(weekLedgerAgg.map((r) => [r._id, r]));
    const lastEarnMap = new Map(lastEarnAgg.map((r) => [r._id, r.lastAt]));
    const firstAcMap = new Map(todayFirstAcAgg.map((r) => [r._id, r.cnt]));
    const validCardSet = new Set(DIAMOND_CARDS.map((c) => c.id));
    const cardCountMap = new Map(
        cardCountAgg.map((r) => [
            r._id,
            (r.cardIds || []).filter((id) => validCardSet.has(id)).length,
        ]),
    );

    const allStudents: Omit<DiamondManageLeaderboardItem, 'rank'>[] = [];
    const groupSet = new Set<string>();

    for (const du of domainUsers) {
        const udoc = udocMap.get(du.uid);
        if (!udoc) continue;
        const priv = Number(udoc.priv) || 0;
        if (!(priv & PRIV.PRIV_USER_PROFILE)) continue;
        const role = du.role || 'default';
        if (isDiamondStaffRole(role, rolePermMap.get(role) ?? 0n, priv)) continue;

        const acc = accountMap.get(du.uid);
        let effPoints = 0;
        if (acc) {
            if (acc.seasonKey === seasonKey) effPoints = acc.seasonPoints || 0;
            else if (acc.seasonKey === prevSeasonKey) {
                effPoints = getSoftInheritPoints(getTierByPoints(acc.seasonPoints || 0).tierId);
            }
        }
        const tier = getTierByPoints(effPoints);
        const groups = userGroupsMap.get(du.uid) || [];
        for (const gn of groups) groupSet.add(gn);

        const balance = acc?.balance || 0;
        const lifetimeEarned = acc?.lifetimeEarned || 0;
        const today = todayMap.get(du.uid);
        const week = weekMap.get(du.uid);
        const todayEarned = today?.earned || 0;
        const todaySpent = today?.spent || 0;
        const earn7d = week?.earn7d || 0;
        const spend7d = week?.spend7d || 0;
        const todayFirstAc = firstAcMap.get(du.uid) || 0;
        const lastAt = lastEarnMap.get(du.uid);

        allStudents.push({
            uid: du.uid,
            uname: udoc.uname,
            displayName: (udoc as any).displayName || udoc.uname,
            groups,
            balance,
            seasonPoints: effPoints,
            lifetimeEarned,
            tierName: tier.fullName,
            tierColor: tier.color,
            tierBgGradient: tier.bgGradient,
            kingMarkCount: acc?.kingMarks?.length || 0,
            todayEarned,
            todaySpent,
            todayFirstAc,
            earn7d,
            spend7d,
            cardCount: cardCountMap.get(du.uid) || 0,
            cardTotal: DIAMOND_CARDS.length,
            lastEarnedAtText: lastAt ? formatDateTimeCN(lastAt) : '从未进账',
            isSilent: earn7d <= 0,
            isHoard: balance >= 300 && spend7d <= 0,
        });
    }

    const groupFilter = String(options.group || '').trim();
    const scoped = groupFilter
        ? allStudents.filter((s) => s.groups.includes(groupFilter))
        : allStudents;

    let totalBalance = 0;
    let holdersCount = 0;
    let totalTodayEarned = 0;
    let totalTodaySpent = 0;
    let todayActiveEarners = 0;
    let nearCapCount = 0;
    let silentCount = 0;
    let hoardCount = 0;

    for (const s of scoped) {
        totalBalance += s.balance;
        if (s.balance > 0) holdersCount += 1;
        totalTodayEarned += s.todayEarned;
        totalTodaySpent += s.todaySpent;
        if (s.todayEarned > 0) todayActiveEarners += 1;
        if (dailyFirstAcLimit > 0 && s.todayFirstAc >= Math.max(1, dailyFirstAcLimit - 2)) {
            nearCapCount += 1;
        }
        if (s.isSilent) silentCount += 1;
        if (s.isHoard) hoardCount += 1;
    }

    const recycleRate = totalTodayEarned > 0
        ? Math.round((totalTodaySpent / totalTodayEarned) * 100)
        : (totalTodaySpent > 0 ? 100 : 0);

    const rawTab = String(options.tab || 'all');
    const tab: DiamondManageLeaderboardTab = rawTab === 'silent' || rawTab === 'hoard' ? rawTab : 'all';
    const rawSort = String(options.sort || 'balance');
    const sort: DiamondManageLeaderboardSort = (
        rawSort === 'todayEarned' || rawSort === 'seasonPoints' || rawSort === 'lifetimeEarned'
    ) ? rawSort : 'balance';
    const kw = String(options.q || '').trim().toLowerCase();
    const pageSize = Math.max(10, Math.min(200, Math.floor(Number(options.limit) || 20)));

    let filtered = scoped;
    if (tab === 'silent') filtered = filtered.filter((s) => s.isSilent);
    else if (tab === 'hoard') filtered = filtered.filter((s) => s.isHoard);

    if (kw) {
        filtered = filtered.filter((s) => {
            const hay = `${s.uid} ${s.uname} ${s.displayName} ${s.groups.join(' ')}`.toLowerCase();
            return hay.includes(kw);
        });
    }

    filtered = filtered.slice().sort((a, b) => {
        if (sort === 'todayEarned') {
            return b.todayEarned - a.todayEarned
                || b.todayFirstAc - a.todayFirstAc
                || b.balance - a.balance
                || a.uid - b.uid;
        }
        if (sort === 'seasonPoints') {
            return b.seasonPoints - a.seasonPoints
                || b.balance - a.balance
                || b.todayEarned - a.todayEarned
                || a.uid - b.uid;
        }
        if (sort === 'lifetimeEarned') {
            return b.lifetimeEarned - a.lifetimeEarned
                || b.balance - a.balance
                || a.uid - b.uid;
        }
        return b.balance - a.balance
            || b.todayEarned - a.todayEarned
            || b.seasonPoints - a.seasonPoints
            || a.uid - b.uid;
    });

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
    const page = Math.max(1, Math.min(totalPages, Math.floor(Number(options.page) || 1)));
    const startIdx = (page - 1) * pageSize;
    const items: DiamondManageLeaderboardItem[] = filtered.slice(startIdx, startIdx + pageSize).map((s, idx) => ({
        ...s,
        rank: startIdx + idx + 1,
    }));

    return {
        updatedAt: now.getTime(),
        updatedAtText: formatDateTimeCN(now),
        dailyFirstAcLimit,
        bonusActive,
        bonusTitle,
        groups: [...groupSet].sort((a, b) => a.localeCompare(b, 'zh-CN')),
        economy: {
            studentCount: scoped.length,
            holdersCount,
            totalBalance,
            todayEarned: totalTodayEarned,
            todaySpent: totalTodaySpent,
            recycleRate,
            todayActiveEarners,
            nearCapCount,
        },
        counts: {
            all: scoped.length,
            silent: silentCount,
            hoard: hoardCount,
        },
        page,
        pageSize,
        totalPages,
        totalFiltered,
        items,
    };
}


export { DIAMOND_ALL_ITEMS, DIAMOND_TIERS };
