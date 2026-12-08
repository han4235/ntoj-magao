import type { Collection } from 'mongodb';
import { db, DomainModel, MessageModel, ObjectId } from 'hydrooj';
import { getEligibleTierIds, loadShopConfig, type ShopConfig } from './config';

export type ShopPlatform = 'taobao' | 'jd';
export type ShopItemSource = 'api' | 'manual';
export type ShopClaimStatus = 'pending' | 'ordered' | 'fulfilled' | 'cancelled';

export interface ShopItemDoc {
    _id: ObjectId;
    domainId: string;
    tierId: string;
    category: string;
    platform: ShopPlatform;
    source: ShopItemSource;
    externalId?: string;
    pinned: boolean;
    title: string;
    price: number;
    sales?: number;
    image: string;
    link: string;
    couponUrl?: string;
    couponAmount?: number;
    createdAt?: Date;
    syncedAt: Date;
}

export interface ShopItemFilter {
    tierId?: string;
    category?: string;
    source?: ShopItemSource;
    platform?: ShopPlatform;
}

export interface ManualShopItemInput {
    id?: string;
    tierId: string;
    category: string;
    platform: ShopPlatform;
    title: string;
    price: number;
    image: string;
    link: string;
    pinned?: boolean;
    sales?: number;
}

export interface ApiShopItemInput {
    externalId: string;
    platform: ShopPlatform;
    title: string;
    price: number;
    sales: number;
    image: string;
    link: string;
    category: string;
    couponUrl?: string;
    couponAmount?: number;
}

export interface ShopClaimItemSnapshot {
    title: string;
    price: number;
    image: string;
    link: string;
    platform: ShopPlatform;
    category: string;
}

export interface ShopClaimDoc {
    _id: ObjectId;
    domainId: string;
    month: string;
    uid: number;
    uname: string;
    rank: number;
    awardId: string;
    tierId: string;
    tierName: string;
    itemId: string;
    itemSnapshot: ShopClaimItemSnapshot;
    studentNote: string;
    status: ShopClaimStatus;
    trackingNo: string;
    adminNote: string;
    createdAt: Date;
    updatedAt: Date;
}

export interface ShopClaimFilter {
    status?: ShopClaimStatus;
    month?: string;
    uid?: number;
}

export interface ShopClaimStatusPatch {
    status: ShopClaimStatus;
    trackingNo?: string;
    adminNote?: string;
}

interface ShopAwardRecord {
    _id: string;
    domainId: string;
    month: string;
    uid: number;
    uname: string;
    rank: number;
    tierId: string;
    tierName: string;
    status: 'available' | 'claimed' | 'expired' | 'revoked';
    claimId?: string;
    expiresAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_shop_items: ShopItemDoc;
        dtoj_shop_claims: ShopClaimDoc;
    }
}

const ITEMS_COLL = 'dtoj_shop_items';
const CLAIMS_COLL = 'dtoj_shop_claims';
const AWARDS_COLL = 'dtoj_shop_awards';
const VALID_CLAIM_STATUSES = new Set<ShopClaimStatus>(['pending', 'ordered', 'fulfilled', 'cancelled']);

let indexesEnsured = false;

async function ensureIndexes() {
    if (indexesEnsured) return;
    await Promise.all([
        db.collection(ITEMS_COLL).createIndex({ domainId: 1, tierId: 1, pinned: -1, sales: -1, syncedAt: -1 }),
        db.collection(ITEMS_COLL).createIndex({ domainId: 1, source: 1, tierId: 1, category: 1, externalId: 1 }),
        db.collection(CLAIMS_COLL).createIndex({ domainId: 1, uid: 1, createdAt: -1 }),
        db.collection(CLAIMS_COLL).createIndex({ domainId: 1, status: 1, createdAt: -1 }),
        db.collection(CLAIMS_COLL).createIndex({ domainId: 1, month: 1, createdAt: -1 }),
        db.collection(CLAIMS_COLL).createIndex({ domainId: 1, awardId: 1 }),
    ]);
    indexesEnsured = true;
}

function awardsColl(): Collection<ShopAwardRecord> {
    return db.collection(AWARDS_COLL as any) as unknown as Collection<ShopAwardRecord>;
}

function clip(value: unknown, maxLen: number): string {
    return String(value ?? '').trim().slice(0, maxLen);
}

function httpUrl(value: unknown): string {
    const s = clip(value, 500);
    return /^https?:\/\//i.test(s) ? s : '';
}

function parseObjectId(id: string): ObjectId | null {
    return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

async function migrateLegacyShopItems(domainId: string): Promise<void> {
    const existingCount = await db.collection(ITEMS_COLL).countDocuments({ domainId });
    if (existingCount > 0) return;

    const ddoc = await DomainModel.get(domainId);
    const legacy = Array.isArray((ddoc as any)?.dtojShop) ? (ddoc as any).dtojShop : [];
    if (!legacy.length) return;

    const config = await loadShopConfig(domainId);
    const fallbackTierId = config.tiers[config.tiers.length - 1]?.id || 'tier-3';
    const now = new Date();
    const docs: ShopItemDoc[] = [];

    for (const cat of legacy) {
        if (!cat || typeof cat !== 'object') continue;
        const category = clip((cat as any).label, 20);
        if (!category) continue;
        const platform: ShopPlatform = (cat as any).platform === 'jd' ? 'jd' : 'taobao';
        const matchedTier = config.tiers.find((t) => t.categories.includes(category));
        const tierId = matchedTier?.id || fallbackTierId;
        const items = Array.isArray((cat as any).items) ? (cat as any).items : [];
        for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            const title = clip((item as any).title, 80);
            const image = httpUrl((item as any).image);
            const link = httpUrl((item as any).link);
            if (!title || !image || !link) continue;
            docs.push({
                _id: new ObjectId(),
                domainId,
                tierId,
                category,
                platform,
                source: 'manual',
                pinned: false,
                title,
                price: 0,
                sales: 0,
                image,
                link,
                syncedAt: now,
            });
        }
    }

    if (docs.length) {
        await db.collection(ITEMS_COLL).insertMany(docs);
    }
}

export async function hasNewShopItems(domainId: string, withinHours = 48): Promise<boolean> {
    await ensureIndexes();
    const cutoff = new Date(Date.now() - withinHours * 3600 * 1000);
    const cutoffOid = ObjectId.createFromTime(Math.floor(cutoff.getTime() / 1000));
    const doc = await db.collection(ITEMS_COLL).findOne(
        {
            domainId,
            $or: [
                { createdAt: { $gt: cutoff } },
                { createdAt: { $exists: false }, _id: { $gt: cutoffOid } },
            ],
        },
        { projection: { _id: 1 } },
    );
    return Boolean(doc);
}

export async function getShopItemById(domainId: string, itemId: string): Promise<ShopItemDoc | null> {
    await ensureIndexes();
    if (!ObjectId.isValid(itemId)) return null;
    return db.collection(ITEMS_COLL).findOne({
        domainId,
        _id: new ObjectId(itemId),
    }) as Promise<ShopItemDoc | null>;
}

export async function getShopClaimById(domainId: string, claimId: string): Promise<ShopClaimDoc | null> {
    await ensureIndexes();
    if (!ObjectId.isValid(claimId)) return null;
    return db.collection(CLAIMS_COLL).findOne({
        domainId,
        _id: new ObjectId(claimId),
    }) as Promise<ShopClaimDoc | null>;
}

export async function listShopItems(domainId: string, filter: ShopItemFilter = {}): Promise<ShopItemDoc[]> {
    await ensureIndexes();
    await migrateLegacyShopItems(domainId);

    const query: Record<string, unknown> = { domainId };
    if (filter.tierId) query.tierId = filter.tierId;
    if (filter.category) query.category = filter.category;
    if (filter.source) query.source = filter.source;
    if (filter.platform) query.platform = filter.platform;

    return await db.collection(ITEMS_COLL)
        .find(query)
        .sort({ pinned: -1, sales: -1, syncedAt: -1 })
        .toArray();
}

export async function upsertManualItem(domainId: string, input: ManualShopItemInput): Promise<ShopItemDoc> {
    await ensureIndexes();

    const tierId = clip(input.tierId, 32);
    const category = clip(input.category, 20);
    const platform: ShopPlatform = input.platform === 'jd' ? 'jd' : 'taobao';
    const title = clip(input.title, 80);
    const image = httpUrl(input.image);
    const link = httpUrl(input.link);
    const price = Math.round(Number(input.price) * 100) / 100;
    const sales = Number.isFinite(Number(input.sales)) && Number(input.sales) >= 0
        ? Math.floor(Number(input.sales))
        : 0;

    if (!tierId) throw new Error('请选择商品档位');
    if (!category) throw new Error('请填写商品分类');
    if (!title) throw new Error('请填写商品标题');
    if (!image) throw new Error('请填写有效的商品头图链接（http/https）');
    if (!link) throw new Error('请填写有效的商品跳转链接（http/https）');
    if (!Number.isFinite(price) || price < 0) throw new Error('请填写有效的参考价格');

    const now = new Date();
    const oid = input.id ? parseObjectId(input.id) : null;
    if (oid) {
        const updated = await db.collection(ITEMS_COLL).findOneAndUpdate(
            { _id: oid, domainId, source: 'manual' },
            {
                $set: {
                    tierId,
                    category,
                    platform,
                    title,
                    price,
                    sales,
                    image,
                    link,
                    pinned: Boolean(input.pinned),
                    syncedAt: now,
                },
            },
            { returnDocument: 'after' },
        );
        if (updated) return updated;
    }

    const doc: ShopItemDoc = {
        _id: new ObjectId(),
        domainId,
        tierId,
        category,
        platform,
        source: 'manual',
        pinned: Boolean(input.pinned),
        title,
        price,
        sales,
        image,
        link,
        createdAt: now,
        syncedAt: now,
    };
    await db.collection(ITEMS_COLL).insertOne(doc);
    return doc;
}

export interface UpsertApiItemsOptions {
    getDedupKeys?: (title: string, image?: string, category?: string) => string[];
    pruneOverflow?: boolean;
}

export async function upsertApiItems(
    domainId: string,
    tierId: string,
    category: string,
    items: ApiShopItemInput[],
    maxPerCategory = 12,
    options?: UpsertApiItemsOptions,
): Promise<{ synced: number; added: number; skippedDuplicates: number }> {
    await ensureIndexes();
    if (!items.length) return { synced: 0, added: 0, skippedDuplicates: 0 };

    const getDedupKeys = options?.getDedupKeys;
    const existingDocs = await db.collection(ITEMS_COLL)
        .find({ domainId, tierId })
        .project({ source: 1, category: 1, externalId: 1, title: 1, image: 1 })
        .toArray();

    const existingApiExternalIds = new Set<string>();
    const existingTierDedupKeys = new Set<string>();
    for (const doc of existingDocs) {
        if (doc.source === 'api' && doc.category === category && doc.externalId) {
            existingApiExternalIds.add(String(doc.externalId));
        }
        if (getDedupKeys) {
            const keys = getDedupKeys(
                String(doc.title || ''),
                String(doc.image || ''),
                String(doc.category || ''),
            );
            for (const k of keys) existingTierDedupKeys.add(k);
        }
    }

    const now = new Date();
    let synced = 0;
    let added = 0;
    let skippedDuplicates = 0;

    for (const item of items) {
        const externalId = clip(item.externalId, 128);
        const title = clip(item.title, 80);
        const image = httpUrl(item.image);
        const link = httpUrl(item.link);
        const price = Math.round(Number(item.price) * 100) / 100;
        const sales = Number.isFinite(Number(item.sales)) && Number(item.sales) >= 0
            ? Math.floor(Number(item.sales))
            : 0;
        if (!externalId || !title || !image || !link || !Number.isFinite(price)) continue;

        const isExistingSameExternalId = existingApiExternalIds.has(externalId);
        const dedupKeys = getDedupKeys ? getDedupKeys(title, image, category) : [];
        if (!isExistingSameExternalId && dedupKeys.some((k) => existingTierDedupKeys.has(k))) {
            skippedDuplicates++;
            continue;
        }

        const couponUrl = item.couponUrl ? httpUrl(item.couponUrl) : '';
        const couponAmount = Number.isFinite(Number(item.couponAmount)) && Number(item.couponAmount) > 0
            ? Math.round(Number(item.couponAmount) * 100) / 100
            : 0;

        const $set: Record<string, unknown> = {
            platform: item.platform === 'jd' ? 'jd' : 'taobao',
            title,
            price,
            sales,
            image,
            link,
            syncedAt: now,
        };
        const $unset: Record<string, ''> = {};
        if (couponUrl) {
            $set.couponUrl = couponUrl;
        } else {
            $unset.couponUrl = '';
        }
        if (couponAmount > 0) {
            $set.couponAmount = couponAmount;
        } else {
            $unset.couponAmount = '';
        }

        const updateDoc: Record<string, unknown> = {
            $set,
            $setOnInsert: {
                _id: new ObjectId(),
                domainId,
                tierId,
                category,
                source: 'api',
                externalId,
                pinned: false,
                createdAt: now,
            },
        };
        if (Object.keys($unset).length) {
            updateDoc.$unset = $unset;
        }

        const res = await db.collection(ITEMS_COLL).updateOne(
            { domainId, tierId, category, source: 'api', externalId },
            updateDoc,
            { upsert: true },
        );
        synced++;
        existingApiExternalIds.add(externalId);
        for (const k of dedupKeys) existingTierDedupKeys.add(k);
        if (res.upsertedCount > 0 || Boolean(res.upsertedId)) {
            added++;
        }
    }

    if (options?.pruneOverflow && maxPerCategory > 0) {
        const cap = Math.floor(maxPerCategory);
        const overflow = await db.collection(ITEMS_COLL)
            .find({ domainId, tierId, category, source: 'api', pinned: { $ne: true } })
            .sort({ sales: -1, syncedAt: -1 })
            .skip(cap)
            .project({ _id: 1 })
            .toArray();

        if (overflow.length) {
            await db.collection(ITEMS_COLL).deleteMany({
                domainId,
                source: 'api',
                pinned: { $ne: true },
                _id: { $in: overflow.map((d) => d._id) },
            });
        }
    }

    return { synced, added, skippedDuplicates };
}

export async function cleanupApiItems(
    domainId: string,
    config: ShopConfig,
    isBlacklisted: (text: string, category?: string) => boolean,
    ttlDays = 7,
    getDedupKeys?: (title: string, image?: string, category?: string) => string[],
): Promise<number> {
    await ensureIndexes();
    const cutoffMs = Date.now() - Math.max(1, ttlDays) * 86400_000;
    const tierMap = new Map(config.tiers.map((t) => [t.id, t]));

    const docs = await db.collection(ITEMS_COLL)
        .find({ domainId, source: 'api', pinned: { $ne: true } })
        .project({ _id: 1, tierId: 1, category: 1, price: 1, sales: 1, title: 1, image: 1, syncedAt: 1 })
        .toArray();

    const staleIds: ObjectId[] = [];
    const survivingDocs: any[] = [];
    for (const doc of docs) {
        const syncedMs = doc.syncedAt ? new Date(doc.syncedAt).getTime() : 0;
        const tier = tierMap.get(String(doc.tierId || ''));
        const expired = !Number.isFinite(syncedMs) || syncedMs < cutoffMs;
        const invalidSlot = !tier || !tier.categories.includes(String(doc.category || ''));
        const outOfPrice = Boolean(tier) && (
            typeof doc.price !== 'number'
            || !Number.isFinite(doc.price)
            || doc.price < tier!.minPrice
            || doc.price > tier!.maxPrice
        );
        const blacklisted = isBlacklisted(String(doc.title || ''), String(doc.category || ''));
        if (expired || invalidSlot || outOfPrice || blacklisted) {
            staleIds.push(doc._id);
        } else if (getDedupKeys) {
            survivingDocs.push(doc);
        }
    }

    if (getDedupKeys && survivingDocs.length > 1) {
        // Sort best-first (lowest price, highest sales, newest syncedAt), then keep first occurrence per tierId+key
        survivingDocs.sort((a, b) => {
            const pa = Number(a.price ?? Infinity);
            const pb = Number(b.price ?? Infinity);
            if (pa !== pb) return pa - pb;
            const sa = Number(a.sales ?? 0);
            const sb = Number(b.sales ?? 0);
            if (sa !== sb) return sb - sa;
            const ta = a.syncedAt ? new Date(a.syncedAt).getTime() : 0;
            const tb = b.syncedAt ? new Date(b.syncedAt).getTime() : 0;
            return tb - ta;
        });

        const seenByTier = new Map<string, Set<string>>();
        for (const doc of survivingDocs) {
            const tierId = String(doc.tierId || '');
            const keys = getDedupKeys(
                String(doc.title || ''),
                String(doc.image || ''),
                String(doc.category || ''),
            );
            if (!keys.length) continue;
            let tierSeen = seenByTier.get(tierId);
            if (!tierSeen) {
                tierSeen = new Set<string>();
                seenByTier.set(tierId, tierSeen);
            }
            const isDup = keys.some((k) => tierSeen!.has(k));
            if (isDup) {
                staleIds.push(doc._id);
            } else {
                for (const k of keys) tierSeen.add(k);
            }
        }
    }

    if (!staleIds.length) return 0;
    const res = await db.collection(ITEMS_COLL).deleteMany({
        domainId,
        source: 'api',
        pinned: { $ne: true },
        _id: { $in: staleIds },
    });
    return res.deletedCount;
}

export async function clearUnpinnedApiItems(domainId: string): Promise<number> {
    await ensureIndexes();
    const res = await db.collection(ITEMS_COLL).deleteMany({
        domainId,
        source: 'api',
        pinned: { $ne: true },
    });
    return res.deletedCount;
}

export function makeApiItemKey(tierId: string, category: string, externalId: string): string {
    return `${tierId}\u0000${category}\u0000${externalId}`;
}

export async function pruneStaleApiItems(domainId: string, keepKeys: Set<string>): Promise<number> {
    await ensureIndexes();
    const existing = await db.collection(ITEMS_COLL)
        .find({ domainId, source: 'api' })
        .project({ _id: 1, tierId: 1, category: 1, externalId: 1 })
        .toArray();

    const staleIds: ObjectId[] = [];
    for (const doc of existing) {
        const key = makeApiItemKey(
            String(doc.tierId || ''),
            String(doc.category || ''),
            String(doc.externalId || ''),
        );
        if (!keepKeys.has(key)) {
            staleIds.push(doc._id);
        }
    }

    if (!staleIds.length) return 0;
    const res = await db.collection(ITEMS_COLL).deleteMany({
        domainId,
        source: 'api',
        _id: { $in: staleIds },
    });
    return res.deletedCount;
}

export async function deleteShopItem(domainId: string, itemId: string): Promise<boolean> {
    await ensureIndexes();
    const oid = parseObjectId(itemId);
    if (!oid) return false;
    const res = await db.collection(ITEMS_COLL).deleteOne({ _id: oid, domainId });
    return res.deletedCount > 0;
}

export async function togglePinShopItem(domainId: string, itemId: string): Promise<ShopItemDoc | null> {
    await ensureIndexes();
    const oid = parseObjectId(itemId);
    if (!oid) return null;
    const existing = await db.collection(ITEMS_COLL).findOne({ _id: oid, domainId });
    if (!existing) return null;
    return await db.collection(ITEMS_COLL).findOneAndUpdate(
        { _id: oid, domainId },
        { $set: { pinned: !existing.pinned } },
        { returnDocument: 'after' },
    );
}

export async function createClaim(
    domainId: string,
    uid: number,
    uname: string,
    awardId: string,
    itemId: string,
    studentNote = '',
): Promise<ShopClaimDoc> {
    await ensureIndexes();

    const cleanAwardId = clip(awardId, 128);
    const itemOid = parseObjectId(itemId);
    if (!cleanAwardId || !itemOid) {
        throw new Error('申领参数无效');
    }

    const [award, item, config] = await Promise.all([
        awardsColl().findOne({ _id: cleanAwardId, domainId }),
        db.collection(ITEMS_COLL).findOne({ _id: itemOid, domainId }),
        loadShopConfig(domainId),
    ]);

    if (!award || award.uid !== uid) {
        throw new Error('未找到属于你的获奖资格');
    }
    if (award.status !== 'available') {
        throw new Error('该获奖资格当前不可申领');
    }
    const now = new Date();
    if (!award.expiresAt || new Date(award.expiresAt).getTime() <= now.getTime()) {
        throw new Error('该获奖资格已过期');
    }
    if (!item) {
        throw new Error('所选商品不存在或已下架');
    }

    const eligibleTierIds = getEligibleTierIds(config.tiers, award.tierId);
    if (!eligibleTierIds.includes(item.tierId)) {
        throw new Error('当前获奖档位不可申领该高档位商品');
    }

    const claimId = new ObjectId();
    const claimedAward = await awardsColl().findOneAndUpdate(
        {
            _id: cleanAwardId,
            domainId,
            uid,
            status: 'available',
            expiresAt: { $gt: now },
        },
        {
            $set: {
                status: 'claimed',
                claimId: claimId.toHexString(),
            },
        },
        { returnDocument: 'after' },
    );

    if (!claimedAward) {
        throw new Error('该获奖资格已被申领或已过期');
    }

    const claimDoc: ShopClaimDoc = {
        _id: claimId,
        domainId,
        month: claimedAward.month,
        uid,
        uname: clip(uname || claimedAward.uname, 64),
        rank: claimedAward.rank,
        awardId: cleanAwardId,
        tierId: claimedAward.tierId,
        tierName: claimedAward.tierName,
        itemId: item._id.toHexString(),
        itemSnapshot: {
            title: item.title,
            price: item.price,
            image: item.image,
            link: item.link,
            platform: item.platform,
            category: item.category,
        },
        studentNote: clip(studentNote, 300),
        status: 'pending',
        trackingNo: '',
        adminNote: '',
        createdAt: now,
        updatedAt: now,
    };

    try {
        await db.collection(CLAIMS_COLL).insertOne(claimDoc);
    } catch (err) {
        await awardsColl().updateOne(
            { _id: cleanAwardId, domainId, status: 'claimed', claimId: claimId.toHexString() },
            { $set: { status: 'available' }, $unset: { claimId: '' } },
        );
        throw err;
    }

    return claimDoc;
}

export async function listUserClaims(domainId: string, uid: number): Promise<ShopClaimDoc[]> {
    await ensureIndexes();
    return await db.collection(CLAIMS_COLL)
        .find({ domainId, uid })
        .sort({ createdAt: -1 })
        .toArray();
}

export async function listDomainClaims(domainId: string, filter: ShopClaimFilter = {}): Promise<ShopClaimDoc[]> {
    await ensureIndexes();
    const query: Record<string, unknown> = { domainId };
    if (filter.status && VALID_CLAIM_STATUSES.has(filter.status)) query.status = filter.status;
    if (filter.month) query.month = clip(filter.month, 16);
    if (Number.isFinite(Number(filter.uid)) && Number(filter.uid) > 0) query.uid = Math.floor(Number(filter.uid));

    return await db.collection(CLAIMS_COLL)
        .find(query)
        .sort({ createdAt: -1 })
        .toArray();
}

export async function updateClaimStatus(
    domainId: string,
    claimId: string,
    patch: ShopClaimStatusPatch,
): Promise<ShopClaimDoc | null> {
    await ensureIndexes();
    const oid = parseObjectId(claimId);
    if (!oid) return null;
    if (!VALID_CLAIM_STATUSES.has(patch.status)) {
        throw new Error('无效的申领状态');
    }

    const existing = await db.collection(CLAIMS_COLL).findOne({ _id: oid, domainId });
    if (!existing) return null;

    const now = new Date();
    const $set: Record<string, unknown> = {
        status: patch.status,
        updatedAt: now,
    };
    if (patch.trackingNo !== undefined) $set.trackingNo = clip(patch.trackingNo, 128);
    if (patch.adminNote !== undefined) $set.adminNote = clip(patch.adminNote, 300);

    const updated = await db.collection(CLAIMS_COLL).findOneAndUpdate(
        { _id: oid, domainId },
        { $set },
        { returnDocument: 'after' },
    );

    if (updated && existing.status !== 'cancelled' && patch.status === 'cancelled') {
        await awardsColl().updateOne(
            {
                _id: existing.awardId,
                domainId,
                status: 'claimed',
                expiresAt: { $gt: now },
            },
            {
                $set: { status: 'available' },
                $unset: { claimId: '' },
            },
        );
    }

    const meaningfulChange = Boolean(updated) && (
        existing.status !== updated!.status
        || existing.trackingNo !== updated!.trackingNo
        || existing.adminNote !== updated!.adminNote
    );

    if (
        updated
        && meaningfulChange
        && (updated.status === 'ordered' || updated.status === 'fulfilled' || updated.status === 'cancelled')
    ) {
        try {
            const url = domainId === 'system'
                ? '/coin/shop'
                : `/d/${encodeURIComponent(domainId)}/coin/shop`;
            const title = updated.itemSnapshot?.title || '神秘商店礼物';
            let message = '';
            let detail = '';
            if (updated.status === 'ordered') {
                message = '你在神秘商店申领的礼物「{0}」老师已下单采购！{1}';
                detail = updated.trackingNo || updated.adminNote || '请耐心等待发货。';
            } else if (updated.status === 'fulfilled') {
                message = '你在神秘商店申领的礼物「{0}」已发放！{1}';
                detail = updated.trackingNo
                    ? `快递/发放信息：${updated.trackingNo}`
                    : (updated.adminNote || '请注意查收。');
            } else {
                message = '你在神秘商店申领的礼物「{0}」已由老师取消{1}，如资格未过期已自动退回，可重新挑选。';
                detail = updated.adminNote ? `（说明：${updated.adminNote}）` : '';
            }
            await MessageModel.send(
                1,
                updated.uid,
                JSON.stringify({ message, params: [title, detail], url }),
                MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
            );
        } catch (err) {
            console.error('[dtoj-shop] claim status notify failed:', err);
        }
    }

    return updated;
}

export async function cancelUserPendingClaim(
    domainId: string,
    uid: number,
    claimId: string,
): Promise<ShopClaimDoc | null> {
    await ensureIndexes();
    const oid = parseObjectId(claimId);
    if (!oid || !Number.isInteger(uid) || uid <= 0) return null;

    const now = new Date();
    const updated = await db.collection(CLAIMS_COLL).findOneAndUpdate(
        { _id: oid, domainId, uid, status: 'pending' },
        { $set: { status: 'cancelled', updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!updated) return null;

    await awardsColl().updateOne(
        {
            _id: updated.awardId,
            domainId,
            uid,
            status: 'claimed',
            claimId: updated._id.toHexString(),
            expiresAt: { $gt: now },
        },
        {
            $set: { status: 'available' },
            $unset: { claimId: '' },
        },
    );

    return updated;
}
