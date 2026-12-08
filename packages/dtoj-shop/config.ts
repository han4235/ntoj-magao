import { DomainModel } from 'hydrooj';

export interface ShopTier {
    id: string;
    name: string;
    rankStart: number;
    rankEnd: number;
    minPrice: number;
    maxPrice: number;
    categories: string[];
}

export type ShopProviderType = 'none' | 'jd_union' | 'zhetaoke_jd' | 'zhetaoke_taobao' | 'zhetaoke_both';

export function isShopProviderType(value: unknown): value is ShopProviderType {
    return value === 'none'
        || value === 'jd_union'
        || value === 'zhetaoke_jd'
        || value === 'zhetaoke_taobao'
        || value === 'zhetaoke_both';
}

export interface ShopProviderConfig {
    type: ShopProviderType;
    appKey: string;
    appSecret: string;
    pid?: string;
    unionId?: string;
    taobaoSid?: string;
    enabled: boolean;
    syncIntervalHours: number;
    maxItemsPerCategory?: number;
    lastSyncAt?: string;
    lastSyncError?: string;
}

export interface MaskedShopProviderConfig {
    type: ShopProviderType;
    appKey: string;
    pid?: string;
    unionId?: string;
    taobaoSid?: string;
    enabled: boolean;
    syncIntervalHours: number;
    maxItemsPerCategory?: number;
    lastSyncAt?: string;
    lastSyncError?: string;
    hasSecret: boolean;
}

export interface ShopConfig {
    tiers: ShopTier[];
    provider: ShopProviderConfig;
    excludeUids: number[];
    flashcardTiersInitialized?: boolean;
}

export interface StudentCategoryGroup {
    group: string;
    categories: readonly string[];
}

export const STANDARD_SHOP_CATEGORIES = [
    '外设数码',
    '图书读物',
    '文具水杯',
    '益智潮玩',
    '运动户外',
    '休闲零食',
] as const;

export type StandardShopCategory = typeof STANDARD_SHOP_CATEGORIES[number];

export const STUDENT_CATEGORY_GROUPS: readonly StudentCategoryGroup[] = [
    {
        group: '推荐 6 大精准类目（按京东官方类目严格分类）',
        categories: [...STANDARD_SHOP_CATEGORIES],
    },
];

export const DEFAULT_SHOP_TIERS: readonly ShopTier[] = [
    {
        id: 'tier-1',
        name: '第 1 名专属',
        rankStart: 1,
        rankEnd: 1,
        minPrice: 60,
        maxPrice: 100,
        categories: [...STANDARD_SHOP_CATEGORIES],
    },
    {
        id: 'tier-2',
        name: '第 2-3 名',
        rankStart: 2,
        rankEnd: 3,
        minPrice: 35,
        maxPrice: 60,
        categories: [...STANDARD_SHOP_CATEGORIES],
    },
    {
        id: 'tier-3',
        name: '第 4-5 名',
        rankStart: 4,
        rankEnd: 5,
        minPrice: 20,
        maxPrice: 35,
        categories: [...STANDARD_SHOP_CATEGORIES],
    },
    {
        id: 'tier-4',
        name: '第 6-8 名',
        rankStart: 6,
        rankEnd: 8,
        minPrice: 15,
        maxPrice: 25,
        categories: ['文具水杯', '益智潮玩', '图书读物', '运动户外', '休闲零食'],
    },
    {
        id: 'tier-card-26',
        name: '闪卡精选',
        rankStart: 0,
        rankEnd: 0,
        minPrice: 35,
        maxPrice: 55,
        categories: [...STANDARD_SHOP_CATEGORIES],
    },
    {
        id: 'tier-card-18',
        name: '闪卡小礼',
        rankStart: 0,
        rankEnd: 0,
        minPrice: 15,
        maxPrice: 25,
        categories: ['文具水杯', '休闲零食', '益智潮玩', '图书读物'],
    },
];

export const DEFAULT_FLASHCARD_SHOP_TIERS: readonly ShopTier[] = DEFAULT_SHOP_TIERS.filter((t) => t.rankStart === 0);

function clip(value: unknown, maxLen: number): string {
    return String(value ?? '').trim().slice(0, maxLen);
}

function toNonNegativeInt(value: unknown, fallback: number): number {
    if (value === '' || value === undefined || value === null) return fallback;
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toNonNegativeNum(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
}

export function getDefaultShopTiers(): ShopTier[] {
    return DEFAULT_SHOP_TIERS.map((tier) => ({
        ...tier,
        categories: tier.categories.slice(),
    }));
}

export function getDefaultShopConfig(): ShopConfig {
    return {
        tiers: getDefaultShopTiers(),
        provider: {
            type: 'none',
            appKey: '',
            appSecret: '',
            pid: '',
            enabled: false,
            syncIntervalHours: 12,
            maxItemsPerCategory: 8,
        },
        excludeUids: [],
    };
}

export function normalizeShopConfig(raw: unknown): ShopConfig {
    const obj = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
    const rawTiers = Array.isArray(obj.tiers) ? obj.tiers : [];
    const seenIds = new Set<string>();
    const tiers: ShopTier[] = [];

    for (let i = 0; i < rawTiers.length && tiers.length < 10; i++) {
        const row = (rawTiers[i] && typeof rawTiers[i] === 'object')
            ? rawTiers[i] as Record<string, unknown>
            : null;
        if (!row) continue;

        const baseId = clip(row.id, 32).replace(/[^a-zA-Z0-9_-]/g, '') || `tier-${i + 1}`;
        let id = baseId;
        let suffix = 2;
        while (seenIds.has(id)) {
            id = `${baseId}-${suffix++}`;
        }
        seenIds.add(id);

        const name = clip(row.name, 40) || `档位 ${tiers.length + 1}`;
        const rankStart = toNonNegativeInt(row.rankStart, tiers.length + 1);
        const rankEnd = rankStart === 0 ? 0 : Math.max(rankStart, toNonNegativeInt(row.rankEnd, rankStart));
        const minPrice = toNonNegativeNum(row.minPrice, 0);
        const maxPrice = Math.max(minPrice, toNonNegativeNum(row.maxPrice, minPrice));

        const rawCats = Array.isArray(row.categories)
            ? row.categories
            : typeof row.categories === 'string'
                ? row.categories.split(/[,，、\s]+/)
                : [];
        const categories: string[] = [];
        for (const c of rawCats) {
            const label = clip(c, 20);
            if (label && !categories.includes(label)) {
                categories.push(label);
            }
        }

        tiers.push({ id, name, rankStart, rankEnd, minPrice, maxPrice, categories });
    }

    const rawProvider = (obj.provider && typeof obj.provider === 'object')
        ? obj.provider as Record<string, unknown>
        : {};
    const type: ShopProviderType = isShopProviderType(rawProvider.type)
        ? rawProvider.type
        : 'none';
    const rawMax = rawProvider.maxItemsPerCategory;
    const parsedMax = rawMax === '' || rawMax === undefined || rawMax === null ? NaN : Math.floor(Number(rawMax));
    const maxItemsPerCategory = Number.isFinite(parsedMax) && parsedMax >= 0 ? parsedMax : 8;
    const interval = Number(rawProvider.syncIntervalHours);

    const provider: ShopProviderConfig = {
        type,
        appKey: clip(rawProvider.appKey, 128),
        appSecret: clip(rawProvider.appSecret, 256),
        pid: clip(rawProvider.pid, 128) || undefined,
        unionId: clip(rawProvider.unionId, 64) || undefined,
        taobaoSid: clip(rawProvider.taobaoSid, 64) || undefined,
        enabled: Boolean(rawProvider.enabled) && type !== 'none',
        syncIntervalHours: Number.isSafeInteger(interval) && interval >= 1 ? interval : 12,
        maxItemsPerCategory,
        lastSyncAt: clip(rawProvider.lastSyncAt, 64) || undefined,
        lastSyncError: clip(rawProvider.lastSyncError, 300) || undefined,
    };

    const rawExclude = Array.isArray(obj.excludeUids) ? obj.excludeUids : [];
    const excludeSet = new Set<number>();
    for (const v of rawExclude) {
        const uid = Math.floor(Number(v));
        if (Number.isFinite(uid) && uid > 0) excludeSet.add(uid);
    }

    const finalTiers = tiers.length ? tiers : getDefaultShopTiers();
    const flashcardTiersInitialized = Boolean(obj.flashcardTiersInitialized);
    if (tiers.length && !flashcardTiersInitialized) {
        const existingIds = new Set(finalTiers.map((t) => t.id));
        for (const fcTier of DEFAULT_FLASHCARD_SHOP_TIERS) {
            if (!existingIds.has(fcTier.id) && finalTiers.length < 10) {
                finalTiers.push({ ...fcTier, categories: fcTier.categories.slice() });
            }
        }
    }

    return {
        tiers: finalTiers,
        provider,
        excludeUids: Array.from(excludeSet).sort((a, b) => a - b),
        flashcardTiersInitialized,
    };
}

export function maskProviderConfig(provider: ShopProviderConfig): MaskedShopProviderConfig {
    return {
        type: provider.type,
        appKey: provider.appKey,
        pid: provider.pid,
        unionId: provider.unionId,
        taobaoSid: provider.taobaoSid,
        enabled: provider.enabled,
        syncIntervalHours: provider.syncIntervalHours,
        maxItemsPerCategory: provider.maxItemsPerCategory,
        lastSyncAt: provider.lastSyncAt,
        lastSyncError: provider.lastSyncError,
        hasSecret: Boolean(provider.appSecret),
    };
}

export function getEligibleTierIds(tiers: ShopTier[], awardTierId: string): string[] {
    const target = tiers.find((t) => t.id === awardTierId);
    if (!target) return [];
    if (target.rankStart <= 0) {
        // 闪卡专属低成本档位：只允许申领本档位或更低价位的其他闪卡专属档位，严禁越级申领高价月榜档位
        return tiers
            .filter((t) => t.id === target.id || (t.rankStart <= 0 && t.maxPrice <= target.maxPrice))
            .map((t) => t.id);
    }
    return tiers
        .filter((t) => t.id === target.id || (t.rankStart > 0 && t.rankStart > target.rankStart) || t.maxPrice < target.maxPrice)
        .map((t) => t.id);
}

export async function loadShopConfig(domainId: string): Promise<ShopConfig> {
    const id = typeof domainId === 'string' ? domainId.trim() : '';
    if (!id) return getDefaultShopConfig();
    const ddoc = await DomainModel.get(id);
    return normalizeShopConfig((ddoc as any)?.dtojShopConfig);
}

export async function saveShopConfig(domainId: string, config: ShopConfig): Promise<ShopConfig> {
    const normalized = normalizeShopConfig({ ...config, flashcardTiersInitialized: true });
    await DomainModel.edit(domainId, { dtojShopConfig: normalized } as any);
    return normalized;
}
