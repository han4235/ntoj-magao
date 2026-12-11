import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { db, DomainModel, ObjectId } from 'hydrooj';
import type { ShopConfig } from './config';
import { calcSprintGapToCutoff } from './monthly';
import {
    formatSyncScopeLabel,
    getItemDedupKeys,
    selectSyncTasks,
    syncShopProducts,
    type ProviderItem,
    type ShopProductProvider,
} from './provider';
import { upsertApiItems, type ShopItemDoc } from './store';

function createMemoryItemsCollection(initialDocs: ShopItemDoc[] = []) {
    const docs: ShopItemDoc[] = initialDocs.map((d) => ({ ...d }));

    const matches = (doc: Record<string, any>, query: Record<string, any>) => {
        for (const [k, cond] of Object.entries(query)) {
            const val = doc[k];
            if (cond && typeof cond === 'object' && !(cond instanceof ObjectId) && !(cond instanceof Date)) {
                if ('$ne' in cond && val === cond.$ne) return false;
                if ('$in' in cond && !cond.$in.some((x: any) => String(x) === String(val))) return false;
            } else if (String(val) !== String(cond)) {
                return false;
            }
        }
        return true;
    };

    return {
        docs,
        async createIndex() {
            return 'ok';
        },
        find(query: Record<string, any>) {
            let result = docs.filter((d) => matches(d, query));
            return {
                project() {
                    return this;
                },
                sort() {
                    return this;
                },
                skip(n: number) {
                    result = result.slice(n);
                    return this;
                },
                async toArray() {
                    return result.map((d) => ({ ...d }));
                },
            };
        },
        async updateOne(
            filter: Record<string, any>,
            update: { $set?: Record<string, any>; $unset?: Record<string, any>; $setOnInsert?: Record<string, any> },
            options?: { upsert?: boolean },
        ) {
            const idx = docs.findIndex((d) => matches(d, filter));
            if (idx >= 0) {
                const next: Record<string, any> = { ...docs[idx], ...(update.$set || {}) };
                if (update.$unset) {
                    for (const k of Object.keys(update.$unset)) delete next[k];
                }
                docs[idx] = next as ShopItemDoc;
                return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null };
            }
            if (options?.upsert) {
                const inserted: Record<string, any> = {
                    ...(update.$setOnInsert || {}),
                    ...(update.$set || {}),
                };
                if (update.$unset) {
                    for (const k of Object.keys(update.$unset)) delete inserted[k];
                }
                docs.push(inserted as ShopItemDoc);
                return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: inserted._id };
            }
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null };
        },
        async deleteMany(filter: Record<string, any>) {
            let deletedCount = 0;
            for (let i = docs.length - 1; i >= 0; i--) {
                if (matches(docs[i], filter)) {
                    docs.splice(i, 1);
                    deletedCount++;
                }
            }
            return { deletedCount };
        },
    };
}

function makeConfig(): ShopConfig {
    return {
        tiers: [
            {
                id: 'tier-1',
                name: '第 1 名专属',
                rankStart: 1,
                rankEnd: 1,
                minPrice: 60,
                maxPrice: 120,
                categories: ['外设数码', '图书读物'],
            },
            {
                id: 'tier-2',
                name: '第 2-3 名',
                rankStart: 2,
                rankEnd: 3,
                minPrice: 30,
                maxPrice: 60,
                categories: ['外设数码', '文具水杯'],
            },
        ],
        provider: {
            type: 'zhetaoke_both',
            appKey: 'test-key',
            appSecret: '',
            pid: '',
            unionId: '12345',
            taobaoSid: '',
            enabled: true,
            syncIntervalHours: 72,
            maxItemsPerCategory: 2,
        },
        excludeUids: [],
    };
}

describe('dtoj-shop incremental sync strategy', () => {
    it('selects tasks accurately for full, single-category, single-tier, and combined filters', () => {
        const { tiers } = makeConfig();
        assert.equal(selectSyncTasks(tiers).length, 4);

        const byCategory = selectSyncTasks(tiers, { category: '外设数码' });
        assert.deepEqual(byCategory.map((t) => `${t.tier.id}:${t.category}`), [
            'tier-1:外设数码',
            'tier-2:外设数码',
        ]);
        assert.equal(formatSyncScopeLabel(tiers, { category: '外设数码' }), '外设数码（全部档位）');

        const byTier = selectSyncTasks(tiers, { tierId: 'tier-1' });
        assert.deepEqual(byTier.map((t) => `${t.tier.id}:${t.category}`), [
            'tier-1:外设数码',
            'tier-1:图书读物',
        ]);
        assert.equal(formatSyncScopeLabel(tiers, { tierId: 'tier-1' }), '第 1 名专属（全部品类）');

        const exact = selectSyncTasks(tiers, { tierId: 'tier-2', category: '文具水杯' });
        assert.deepEqual(exact.map((t) => `${t.tier.id}:${t.category}`), ['tier-2:文具水杯']);
        assert.equal(formatSyncScopeLabel(tiers, { tierId: 'tier-2', category: '文具水杯' }), '第 2-3 名 / 文具水杯');

        assert.deepEqual(selectSyncTasks(tiers, { tierId: 'tier-1', category: '文具水杯' }), []);
    });

    it('updates existing externalId in place (including clearing expired coupons), skips same-tier duplicates, and never deletes old items', async () => {
        const oldDate = new Date('2025-01-01T00:00:00.000Z');
        const mem = createMemoryItemsCollection([
            {
                _id: new ObjectId(),
                domainId: 'test',
                tierId: 'tier-1',
                category: '外设数码',
                platform: 'jd',
                source: 'api',
                externalId: 'sku-existing',
                pinned: true,
                title: '罗技 G102 鼠标',
                price: 99,
                sales: 1000,
                image: 'https://img.example.com/g102.jpg',
                link: 'https://item.jd.com/old.html',
                couponUrl: 'https://coupon.jd.com/old',
                couponAmount: 10,
                createdAt: oldDate,
                syncedAt: oldDate,
            },
            {
                _id: new ObjectId(),
                domainId: 'test',
                tierId: 'tier-1',
                category: '外设数码',
                platform: 'jd',
                source: 'api',
                externalId: 'sku-old-untouched',
                pinned: false,
                title: '雷蛇鼠标垫',
                price: 69,
                sales: 100,
                image: 'https://img.example.com/pad.jpg',
                link: 'https://item.jd.com/pad.html',
                createdAt: oldDate,
                syncedAt: oldDate,
            },
            {
                _id: new ObjectId(),
                domainId: 'test',
                tierId: 'tier-1',
                category: '外设数码',
                platform: 'taobao',
                source: 'manual',
                pinned: false,
                title: 'Cherry 机械键盘',
                price: 119,
                sales: 50,
                image: 'https://img.example.com/cherry.jpg',
                link: 'https://item.taobao.com/cherry',
                createdAt: oldDate,
                syncedAt: oldDate,
            },
        ]);

        const origCollection = db.collection.bind(db);
        (db as any).collection = (name: string) => (name === 'dtoj_shop_items' ? mem : origCollection(name as any));
        try {
            const res = await upsertApiItems(
                'test',
                'tier-1',
                '外设数码',
                [
                    {
                        externalId: 'sku-existing',
                        platform: 'jd',
                        title: '罗技 G102 鼠标（新款）',
                        price: 89,
                        sales: 2500,
                        image: 'https://img.example.com/g102-new.jpg',
                        link: 'https://item.jd.com/new.html',
                        category: '外设数码',
                    },
                    {
                        externalId: 'sku-dup-of-manual',
                        platform: 'jd',
                        title: '【官方旗舰店】Cherry 机械键盘 包邮',
                        price: 109,
                        sales: 900,
                        image: 'https://img.example.com/cherry-other.jpg',
                        link: 'https://item.jd.com/cherry2.html',
                        category: '外设数码',
                    },
                    {
                        externalId: 'sku-brand-new',
                        platform: 'taobao',
                        title: '漫步者蓝牙耳机',
                        price: 105,
                        sales: 3200,
                        image: 'https://img.example.com/edifier.jpg',
                        link: 'https://item.taobao.com/edifier',
                        category: '外设数码',
                        couponUrl: 'https://uland.taobao.com/edifier',
                        couponAmount: 15,
                    },
                ],
                2,
                { getDedupKeys: getItemDedupKeys, pruneOverflow: false },
            );

            assert.equal(res.synced, 2);
            assert.equal(res.added, 1);
            assert.equal(res.skippedDuplicates, 1);
            assert.equal(mem.docs.length, 4);
            assert.ok(mem.docs.some((d) => d.externalId === 'sku-old-untouched'));

            const updated = mem.docs.find((d) => d.externalId === 'sku-existing')!;
            assert.equal(updated.price, 89);
            assert.equal(updated.sales, 2500);
            assert.equal(updated.link, 'https://item.jd.com/new.html');
            assert.equal(updated.pinned, true);
            assert.equal(updated.createdAt?.toISOString(), oldDate.toISOString());
            assert.equal(updated.couponUrl, undefined);
            assert.equal(updated.couponAmount, undefined);

            assert.equal(mem.docs.some((d) => d.externalId === 'sku-dup-of-manual'), false);

            const inserted = mem.docs.find((d) => d.externalId === 'sku-brand-new')!;
            assert.equal(inserted.couponAmount, 15);
            assert.equal(inserted.couponUrl, 'https://uland.taobao.com/edifier');
        } finally {
            (db as any).collection = origCollection;
        }
    });

    it('keeps old items during partial and full sync, and only updates lastSyncAt on full sync', async () => {
        const oldDate = new Date('2025-01-01T00:00:00.000Z');
        const mem = createMemoryItemsCollection([
            {
                _id: new ObjectId(),
                domainId: 'test',
                tierId: 'tier-1',
                category: '外设数码',
                platform: 'jd',
                source: 'api',
                externalId: 'old-api-unpinned',
                pinned: false,
                title: '旧款无线鼠标',
                price: 75,
                sales: 100,
                image: 'https://img.example.com/old-mouse.jpg',
                link: 'https://item.jd.com/old-mouse.html',
                createdAt: oldDate,
                syncedAt: oldDate,
            },
        ]);

        const fetchedCalls: string[] = [];
        const fakeProvider: ShopProductProvider = {
            platform: 'jd',
            async fetchHotItems(params): Promise<ProviderItem[]> {
                fetchedCalls.push(`${params.keyword}:${params.minPrice}-${params.maxPrice}`);
                return [{
                    externalId: `new-${params.keyword}-${params.minPrice}`,
                    platform: 'jd',
                    title: `新品-${params.keyword}-${params.minPrice}`,
                    price: params.minPrice + 5,
                    sales: 500,
                    image: `https://img.example.com/${encodeURIComponent(params.keyword)}-${params.minPrice}.jpg`,
                    link: `https://item.jd.com/${params.minPrice}.html`,
                    category: params.keyword,
                }];
            },
        };

        const domainEdits: Array<Record<string, unknown>> = [];
        const origCollection = db.collection.bind(db);
        const origDomainEdit = DomainModel.edit.bind(DomainModel);
        (db as any).collection = (name: string) => (name === 'dtoj_shop_items' ? mem : origCollection(name as any));
        (DomainModel as any).edit = async (_domainId: string, patch: Record<string, unknown>) => {
            domainEdits.push(patch);
        };

        try {
            const config = makeConfig();

            const partialRes = await syncShopProducts('test', config, {
                manual: true,
                category: '外设数码',
                providerClient: fakeProvider,
            });
            assert.equal(partialRes.error, undefined);
            assert.equal(partialRes.added, 2);
            assert.deepEqual(fetchedCalls, ['外设数码:60-120', '外设数码:30-60']);
            assert.equal('dtojShopConfig.provider.lastSyncAt' in domainEdits[0], false);
            assert.ok(mem.docs.some((d) => d.externalId === 'old-api-unpinned'));

            fetchedCalls.length = 0;
            const fullRes = await syncShopProducts('test', config, {
                manual: false,
                providerClient: fakeProvider,
            });
            assert.equal(fullRes.error, undefined);
            assert.equal(fetchedCalls.length, 4);
            assert.equal('dtojShopConfig.provider.lastSyncAt' in domainEdits[1], true);
            assert.ok(mem.docs.some((d) => d.externalId === 'old-api-unpinned'));
        } finally {
            (db as any).collection = origCollection;
            (DomainModel as any).edit = origDomainEdit;
        }
    });

    it('clears unpinned API items while preserving pinned API items on reset sync', async () => {
        const oldDate = new Date('2025-01-01T00:00:00.000Z');
        const mem = createMemoryItemsCollection([
            {
                _id: new ObjectId(),
                domainId: 'test',
                tierId: 'tier-1',
                category: '外设数码',
                platform: 'jd',
                source: 'api',
                externalId: 'old-api-unpinned',
                pinned: false,
                title: '旧款无线鼠标',
                price: 75,
                sales: 100,
                image: 'https://img.example.com/old-mouse.jpg',
                link: 'https://item.jd.com/old-mouse.html',
                createdAt: oldDate,
                syncedAt: oldDate,
            },
            {
                _id: new ObjectId(),
                domainId: 'test',
                tierId: 'tier-1',
                category: '外设数码',
                platform: 'jd',
                source: 'api',
                externalId: 'old-api-pinned',
                pinned: true,
                title: '置顶机械键盘',
                price: 95,
                sales: 200,
                image: 'https://img.example.com/pinned-kb.jpg',
                link: 'https://item.jd.com/pinned-kb.html',
                createdAt: oldDate,
                syncedAt: oldDate,
            },
        ]);

        const fakeProvider: ShopProductProvider = {
            platform: 'jd',
            async fetchHotItems(params): Promise<ProviderItem[]> {
                return [{
                    externalId: `fresh-${params.keyword}-${params.minPrice}`,
                    platform: 'jd',
                    title: `全新-${params.keyword}-${params.minPrice}`,
                    price: params.minPrice + 10,
                    sales: 800,
                    image: `https://img.example.com/fresh-${encodeURIComponent(params.keyword)}-${params.minPrice}.jpg`,
                    link: `https://item.jd.com/fresh-${params.minPrice}.html`,
                    category: params.keyword,
                }];
            },
        };

        const origCollection = db.collection.bind(db);
        const origDomainEdit = DomainModel.edit.bind(DomainModel);
        (db as any).collection = (name: string) => (name === 'dtoj_shop_items' ? mem : origCollection(name as any));
        (DomainModel as any).edit = async () => {};

        try {
            const res = await syncShopProducts('test', makeConfig(), {
                reset: true,
                manual: true,
                providerClient: fakeProvider,
            });
            assert.equal(res.error, undefined);
            assert.equal(mem.docs.some((d) => d.externalId === 'old-api-unpinned'), false);
            assert.equal(mem.docs.some((d) => d.externalId === 'old-api-pinned'), true);
            assert.equal(mem.docs.some((d) => d.externalId === 'fresh-外设数码-60'), true);
        } finally {
            (db as any).collection = origCollection;
            (DomainModel as any).edit = origDomainEdit;
        }
    });
});

describe('calcSprintGapToCutoff', () => {
    it('rounds IEEE-754 float gaps to at most 1 decimal place', () => {
        assert.equal(calcSprintGapToCutoff(false, 21.4, 9), 13.4);
        assert.equal(calcSprintGapToCutoff(false, 10.3, 9.1), 2.2);
        assert.equal(calcSprintGapToCutoff(false, 20, 9), 12);
        assert.equal(calcSprintGapToCutoff(true, 21.4, 25), 0);
        assert.equal(calcSprintGapToCutoff(false, undefined, 0), 1);
        assert.equal(calcSprintGapToCutoff(false, 9.2, 9.2), 1);
    });
});
