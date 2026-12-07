import { Context, PERM, PRIV } from 'hydrooj';
import { DtojDataHandler, DtojPageHandler } from 'dtoj-ui';
import { canManageGroups } from '../dtoj-ui/userGroups';
import { places } from './data';
import {
    getDefaultShopTiers,
    getEligibleTierIds,
    isShopProviderType,
    loadShopConfig,
    maskProviderConfig,
    saveShopConfig,
    STUDENT_CATEGORY_GROUPS,
    type ShopConfig,
    type ShopProviderType,
    type ShopTier,
} from './config';
import {
    computeMonthlyDeltaLeaderboard,
    getCurrentMonthKey,
    getMonthAwards,
    getPreviousMonthKey,
    getUserAvailableAwards,
    isShopRankingStaff,
    registerMonthlySettlementJob,
    revokeAwardAndPromote,
    settleMonthAwards,
    type ShopAwardDoc,
    type ShopAwardStatus,
} from './monthly';
import {
    getShopSyncStatus,
    registerProductSyncJob,
    resolveCouponPurchase,
    startShopSyncJob,
} from './provider';
import {
    cancelUserPendingClaim,
    createClaim,
    deleteShopItem,
    getShopClaimById,
    getShopItemById,
    hasNewShopItems,
    listDomainClaims,
    listShopItems,
    listUserClaims,
    togglePinShopItem,
    updateClaimStatus,
    upsertManualItem,
    type ShopClaimDoc,
    type ShopClaimStatus,
} from './store';

const AWARD_STATUS_LABELS: Record<ShopAwardStatus, string> = {
    available: '待领奖',
    claimed: '已申领',
    expired: '已过期',
    revoked: '已撤销',
};

const CLAIM_STATUS_LABELS: Record<ShopClaimStatus, string> = {
    pending: '待采购',
    ordered: '已下单',
    fulfilled: '已发放',
    cancelled: '已取消',
};

const FLASH_SUCCESS_MAP: Record<string, string> = {
    claimed: '领奖申请已提交，等待老师采购发放！',
    claim_cancelled: '已撤回申领并退回领奖资格，你可以重新挑选礼物！',
    config_saved: '档位与榜单排除配置已保存。',
    preset_applied: '已一键套用中小学生热门三档预设。',
    preset_synced: '已套用中小学生热门预设并完成商品同步。',
    provider_saved: '数据源配置已保存。',
    synced: '商品同步已完成。',
    sync_started: '已启动后台商品同步任务，正在分批拉取中，下方会实时刷新进度。',
    sync_running: '当前已有同步任务在后台运行，请稍候查看下方进度。',
    config_sync_started: '档位配置已保存，并已启动后台商品同步。',
    preset_sync_started: '已套用中小学生热门预设，并已启动后台商品同步。',
    provider_sync_started: '数据源配置已保存，并已启动后台商品同步。',
    reset_sync_started: '已启动后台清空并重新同步任务，下方会实时刷新进度。',
    item_added: '手动商品已添加到橱窗。',
    item_pinned: '商品置顶状态已更新。',
    item_deleted: '商品已删除。',
    claim_updated: '申领核销状态已更新。',
    month_settled: '月度榜单结算已完成。',
    award_revoked: '已撤销该用户获奖资格并尝试顺延下一名。',
};

const FLASH_ERROR_MAP: Record<string, string> = {
    login_required: '请先登录后再申领礼物。',
    invalid_params: '提交参数不完整或格式无效，请检查后重试。',
    claim_failed: '申领失败：该获奖资格可能已被使用、已过期或与商品档位不匹配。',
    cancel_failed: '撤回失败：仅未下单的待采购申领可自行撤回。',
    preview_mode: '当前为管理员预览模式，不会真实提交领奖申请。',
    sync_failed: '同步失败：请检查联盟 API 配置或查看下方错误信息。',
    invalid_item: '商品信息不完整（标题、价格及 https:// 链接和头图均为必填）。',
    action_failed: '操作未能完成，请刷新页面后重试。',
};

function clip(v: unknown, n: number): string {
    return String(v ?? '').trim().slice(0, n);
}

function formatDateTimeCN(date: Date | string | undefined): string {
    if (!date) return '—';
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '—';
    const shifted = new Date(d.getTime() + 8 * 3600 * 1000);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
}

function formatDateCN(date: Date | string | undefined): string {
    const full = formatDateTimeCN(date);
    return full === '—' ? full : full.slice(0, 10);
}

function formatSales(sales: number | undefined): string {
    const n = Number(sales) || 0;
    if (n <= 0) return '';
    if (n >= 10000) return `${(n / 10000).toFixed(1)}万+`;
    return `${n}+`;
}

function parseMonthParam(raw: unknown, fallback: string): string {
    const s = clip(raw, 7);
    return /^\d{4}-\d{2}$/.test(s) ? s : fallback;
}

function parseStatusFilter(raw: unknown): ShopClaimStatus | '' {
    const s = clip(raw, 20);
    if (s === 'pending' || s === 'ordered' || s === 'fulfilled' || s === 'cancelled') return s;
    return '';
}

function parseExcludeUids(raw: unknown): number[] {
    const parts = String(raw ?? '').split(/[,，\s]+/);
    const set = new Set<number>();
    for (const p of parts) {
        const n = Math.floor(Number(p));
        if (Number.isFinite(n) && n > 0) set.add(n);
    }
    return [...set];
}

function parseTiersFromBody(body: Record<string, unknown>, fallback: ShopTier[]): ShopTier[] {
    const count = Math.min(12, Math.max(0, Math.floor(Number(body.tierCount) || 0)));
    const out: ShopTier[] = [];
    for (let i = 0; i < count; i++) {
        const id = clip(body[`tier_${i}_id`], 32) || `tier-${i + 1}`;
        const name = clip(body[`tier_${i}_name`], 30);
        if (!name) continue;
        const rankStart = Math.max(1, Math.floor(Number(body[`tier_${i}_rankStart`]) || 1));
        const rankEnd = Math.max(rankStart, Math.floor(Number(body[`tier_${i}_rankEnd`]) || rankStart));
        const minPrice = Math.max(1, Math.round(Number(body[`tier_${i}_minPrice`]) || 1));
        const maxPrice = Math.max(minPrice, Math.round(Number(body[`tier_${i}_maxPrice`]) || minPrice));
        const categories = String(body[`tier_${i}_categories`] ?? '')
            .split(/[,，]+/)
            .map((s) => s.trim().slice(0, 20))
            .filter(Boolean);
        out.push({ id, name, rankStart, rankEnd, minPrice, maxPrice, categories });
    }
    return out.length ? out : fallback;
}

function findTierForRank(tiers: ShopTier[], rank: number): ShopTier | undefined {
    return tiers.find((t) => rank >= t.rankStart && rank <= t.rankEnd);
}

function formatClaimView(c: ShopClaimDoc) {
    return {
        _id: String(c._id),
        month: c.month,
        uid: c.uid,
        uname: c.uname,
        rank: c.rank,
        tierName: c.tierName,
        itemTitle: c.itemSnapshot?.title || '未知商品',
        itemPrice: c.itemSnapshot?.price ?? 0,
        itemLink: c.itemSnapshot?.link || '#',
        itemPlatform: c.itemSnapshot?.platform || 'taobao',
        studentNote: c.studentNote || '',
        status: c.status,
        statusLabel: CLAIM_STATUS_LABELS[c.status] || c.status,
        trackingNo: c.trackingNo || '',
        adminNote: c.adminNote || '',
        createdAtText: formatDateTimeCN(c.createdAt),
    };
}

function formatAwardView(a: ShopAwardDoc, tiers?: ShopTier[]) {
    const liveTier = tiers?.length
        ? (tiers.find((t) => t.id === a.tierId) || findTierForRank(tiers, a.rank))
        : undefined;
    return {
        ...a,
        tierName: liveTier?.name || a.tierName,
        minPrice: liveTier ? liveTier.minPrice : a.minPrice,
        maxPrice: liveTier ? liveTier.maxPrice : a.maxPrice,
        statusLabel: AWARD_STATUS_LABELS[a.status] || a.status,
        expiresAtText: formatDateCN(a.expiresAt),
    };
}

const SHOP_PAGE_SIZE = 20;

interface ShopDisplayItem {
    _id: string;
    title: string;
    price: number | null;
    couponAmount: number;
    image: string;
    link: string;
    platform: string;
    category: string;
    pinned: boolean;
    isNew: boolean;
    createdMs: number;
    salesText: string;
    dedupKey: string;
    categoryRank: number;
}

function buildTierOrderedItems(
    tier: ShopTier,
    docs: Awaited<ReturnType<typeof listShopItems>>,
    showPriceInfo: boolean,
    newCutoffMs: number,
) {
    const mapped = docs.map((it) => {
        const createdMs = it.createdAt instanceof Date
            ? it.createdAt.getTime()
            : (typeof it._id?.getTimestamp === 'function' ? it._id.getTimestamp().getTime() : 0);
        return {
            _id: String(it._id),
            title: it.title,
            price: showPriceInfo ? it.price : null,
            couponAmount: Number(it.couponAmount || 0),
            image: it.image,
            link: showPriceInfo ? it.link : '',
            platform: it.platform,
            category: it.category,
            pinned: it.pinned,
            isNew: createdMs > newCutoffMs,
            createdMs,
            salesText: showPriceInfo ? formatSales(it.sales) : '',
            dedupKey: it.externalId || (showPriceInfo ? it.link : '') || it.title || String(it._id),
        };
    });

    const uniqueCount = new Set(mapped.map((it) => it.dedupKey)).size;
    const populatedCats = new Set(mapped.map((it) => it.category).filter(Boolean));
    const newCats = new Set(mapped.filter((it) => it.isNew).map((it) => it.category).filter(Boolean));
    const catSet = new Set<string>();
    for (const c of tier.categories) if (c && populatedCats.has(c)) catSet.add(c);
    for (const c of populatedCats) catSet.add(c);
    const categoryRanks = new Map([...catSet].map((name, rank) => [name, rank]));

    const ordered: ShopDisplayItem[] = mapped.map((item) => ({
        ...item,
        categoryRank: categoryRanks.get(item.category) ?? categoryRanks.size,
    })).sort((a, b) => a.categoryRank - b.categoryRank
        || Number(b.isNew) - Number(a.isNew)
        || Number(b.pinned) - Number(a.pinned)
        || (a.isNew ? b.createdMs - a.createdMs : 0));

    return { ordered, uniqueCount, catSet, newCats };
}

function filterAndPaginateTierItems(
    ordered: ShopDisplayItem[],
    cat: string,
    page: number,
    pageSize = SHOP_PAGE_SIZE,
) {
    const matched: ShopDisplayItem[] = [];
    if (!cat) {
        const seen = new Set<string>();
        for (const item of ordered) {
            if (item.dedupKey && seen.has(item.dedupKey)) continue;
            if (item.dedupKey) seen.add(item.dedupKey);
            matched.push(item);
        }
    } else {
        for (const item of ordered) {
            if (item.category === cat) matched.push(item);
        }
    }

    const safeSize = Math.min(Math.max(1, Math.floor(pageSize) || SHOP_PAGE_SIZE), 50);
    const total = matched.length;
    const totalPages = Math.max(1, Math.ceil(total / safeSize));
    const currentPage = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
    const startIdx = (currentPage - 1) * safeSize;
    return {
        items: matched.slice(startIdx, startIdx + safeSize),
        total,
        page: currentPage,
        pageSize: safeSize,
        totalPages,
    };
}

class DtojPlaceHandler extends DtojPageHandler {
    place = 'shop';
    pageName = 'dtoj_shop';

    async get() {
        this.view('dtoj_place', { ...places[this.place], pageName: this.pageName });
    }
}

class DtojShopHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const base = places.shop;
        const config = await loadShopConfig(domainId);
        const currMonthKey = getCurrentMonthKey();
        const prevMonthKey = getPreviousMonthKey();
        const currentUid = this.user?._id ? Number(this.user._id) : 0;

        let prevAwards = await getMonthAwards(domainId, prevMonthKey);
        if (!prevAwards.length) {
            prevAwards = await settleMonthAwards(domainId, prevMonthKey, config.tiers, config.excludeUids);
        }

        const [items, sprintAll, availableAwards, myClaims] = await Promise.all([
            listShopItems(domainId),
            computeMonthlyDeltaLeaderboard(domainId, currMonthKey, config.excludeUids),
            currentUid ? getUserAvailableAwards(domainId, currentUid) : Promise.resolve([] as ShopAwardDoc[]),
            currentUid ? listUserClaims(domainId, currentUid) : Promise.resolve([] as ShopClaimDoc[]),
        ]);

        const maxAwardRank = config.tiers.reduce((m, t) => Math.max(m, t.rankEnd), 0) || 5;
        const sprintTop10 = sprintAll.slice(0, 10).map((r) => ({
            ...r,
            tierName: findTierForRank(config.tiers, r.rank)?.name || '',
        }));

        let mySprint: {
            rank: number;
            rpDelta: number;
            cutoffRank: number;
            inAwardZone: boolean;
            gapToCutoff: number;
        } | null = null;
        if (currentUid && !isShopRankingStaff(this.user.role, this.user.perm, this.user.priv)) {
            const myRow = sprintAll.find((r) => r.uid === currentUid);
            const cutoffRow = sprintAll[maxAwardRank - 1];
            const inAwardZone = Boolean(myRow && myRow.rank <= maxAwardRank);
            const gapToCutoff = inAwardZone
                ? 0
                : cutoffRow
                    ? Math.max(1, cutoffRow.rpDelta - (myRow?.rpDelta ?? 0) + 1)
                    : 1;
            mySprint = {
                rank: myRow?.rank || 0,
                rpDelta: myRow?.rpDelta || 0,
                cutoffRank: maxAwardRank,
                inAwardZone,
                gapToCutoff,
            };
        }

        const canEdit = this.user.hasPerm(PERM.PERM_EDIT_DOMAIN);
        const isStaff = canEdit || canManageGroups(this.user);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const isPreviewMode = Boolean(canEdit && query.preview_award === '1');
        const showPriceInfo = isStaff && !isPreviewMode;
        const firstTier = config.tiers[0];
        const displayAwards = isPreviewMode
            ? [{
                _id: '__preview__',
                domainId,
                month: prevMonthKey,
                uid: currentUid,
                uname: this.user.uname || '预览管理员',
                rank: 1,
                rpDelta: 100,
                tierId: firstTier?.id || 'tier-1',
                tierName: firstTier?.name || '第 1 名专属',
                minPrice: firstTier?.minPrice ?? 80,
                maxPrice: firstTier?.maxPrice ?? 150,
                status: 'available' as ShopAwardStatus,
                statusLabel: AWARD_STATUS_LABELS.available,
                expiresAtText: '次月月底（预览示例）',
            }]
            : availableAwards.map((a) => formatAwardView(a, config.tiers));

        // Map each tier to the best matching available award (exact tier first, then downward-eligible)
        const newCutoffMs = Date.now() - 48 * 3600 * 1000;
        const tiersView = config.tiers.map((tier, idx) => {
            const tierDocs = items.filter((it) => it.tierId === tier.id);
            const { ordered, uniqueCount, catSet, newCats } = buildTierOrderedItems(
                tier,
                tierDocs,
                showPriceInfo,
                newCutoffMs,
            );
            const firstPage = idx === 0
                ? filterAndPaginateTierItems(ordered, '', 1, SHOP_PAGE_SIZE)
                : { items: [], total: uniqueCount, page: 1, pageSize: SHOP_PAGE_SIZE, totalPages: Math.max(1, Math.ceil(uniqueCount / SHOP_PAGE_SIZE)) };
            const exactAward = displayAwards.find((a) => a.tierId === tier.id);
            const fallbackAward = displayAwards.find((a) =>
                getEligibleTierIds(config.tiers, a.tierId).includes(tier.id));
            return {
                ...tier,
                items: firstPage.items,
                loaded: idx === 0,
                initialTotal: firstPage.total,
                initialTotalPages: firstPage.totalPages,
                uniqueCount,
                hasNew: newCats.size > 0,
                filterCategories: [...catSet].map((name) => ({ name, isNew: newCats.has(name) })),
                hasLowerTier: idx < config.tiers.length - 1,
                claimAward: exactAward || fallbackAward || null,
            };
        });

        const flashSuccess = query.claimed === '1'
            ? FLASH_SUCCESS_MAP.claimed
            : (FLASH_SUCCESS_MAP[clip(query.ok, 30)] || '');
        const flashError = FLASH_ERROR_MAP[clip(query.err, 30)] || '';

        const myClaimsView = myClaims.map((c) => {
            const view = formatClaimView(c);
            return showPriceInfo ? view : { ...view, itemPrice: null, itemLink: '' };
        });

        this.view('dtoj_shop', {
            ...base,
            pageName: 'dtoj_shop',
            canEdit,
            showPriceInfo,
            isPreviewMode,
            maxAwardRank,
            currentUid,
            currMonthKey,
            prevMonthKey,
            prevAwards: prevAwards.map((a) => formatAwardView(a, config.tiers)),
            sprintTop10,
            mySprint,
            availableAwards: displayAwards,
            tiers: tiersView,
            myClaims: myClaimsView,
            flashSuccess,
            flashError,
        });
    }
}

class DtojShopAwardBadgeHandler extends DtojDataHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const uid = this.user?._id ? Number(this.user._id) : 0;
        this.response.type = 'application/json';
        this.response.addHeader('Cache-Control', 'no-store');
        try {
            const [awards, hasNew] = await Promise.all([
                uid ? getUserAvailableAwards(domainId, uid) : Promise.resolve([]),
                hasNewShopItems(domainId, 48),
            ]);
            this.response.body = { count: awards.length, hasNew };
        } catch {
            this.response.body = { count: 0, hasNew: false };
        }
    }
}

class DtojShopClaimHandler extends DtojDataHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const uid = this.user?._id ? Number(this.user._id) : 0;
        if (!uid) {
            this.response.redirect = `${this.url('dtoj_shop')}?err=login_required`;
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const awardId = clip(body.awardId, 120);
        const itemId = clip(body.itemId, 64);
        const studentNote = clip(body.studentNote, 200);
        if (awardId === '__preview__') {
            this.response.redirect = `${this.url('dtoj_shop')}?preview_award=1&err=preview_mode`;
            return;
        }
        if (!awardId || !itemId) {
            this.response.redirect = `${this.url('dtoj_shop')}?err=invalid_params`;
            return;
        }
        try {
            await createClaim(domainId, uid, this.user.uname || `User#${uid}`, awardId, itemId, studentNote);
            this.response.redirect = `${this.url('dtoj_shop')}?claimed=1`;
        } catch {
            this.response.redirect = `${this.url('dtoj_shop')}?err=claim_failed`;
        }
    }
}

class DtojShopClaimCancelHandler extends DtojDataHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const uid = this.user?._id ? Number(this.user._id) : 0;
        if (!uid) {
            this.response.redirect = `${this.url('dtoj_shop')}?err=login_required`;
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const claimId = clip(body.claimId, 64);
        if (!claimId) {
            this.response.redirect = `${this.url('dtoj_shop')}?err=invalid_params`;
            return;
        }
        try {
            const cancelled = await cancelUserPendingClaim(domainId, uid, claimId);
            this.response.redirect = cancelled
                ? `${this.url('dtoj_shop')}?ok=claim_cancelled`
                : `${this.url('dtoj_shop')}?err=cancel_failed`;
        } catch {
            this.response.redirect = `${this.url('dtoj_shop')}?err=cancel_failed`;
        }
    }
}

class DtojShopEditHandler extends DtojDataHandler {
    async get() {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const domainId = String(this.args.domainId || 'system');
        const config = await loadShopConfig(domainId);
        const maskedProvider = maskProviderConfig(config.provider);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const okKey = clip(query.ok, 30);
        const syncedCount = Number(query.n);
        const addedCount = Number(query.added);
        const hasAdded = query.added !== undefined && query.added !== '' && Number.isFinite(addedCount);
        const addedSuffix = hasAdded ? `，其中新增 ${addedCount} 件` : '';
        const flashSuccess = okKey === 'synced' && Number.isFinite(syncedCount)
            ? `商品同步已完成，共同步 ${syncedCount} 件商品${addedSuffix}。`
            : okKey === 'preset_synced' && Number.isFinite(syncedCount)
                ? `已套用中小学生热门预设并同步 ${syncedCount} 件商品${addedSuffix}。`
                : okKey === 'config_synced' && Number.isFinite(syncedCount)
                    ? `档位配置已保存，并已自动同步 ${syncedCount} 条商品记录${addedSuffix}。`
                    : okKey === 'reset_synced' && Number.isFinite(syncedCount)
                        ? `已清空非置顶 API 缓存并重新同步 ${syncedCount} 条商品记录${addedSuffix}。`
                        : (FLASH_SUCCESS_MAP[okKey] || '');
        const errKey = clip(query.err, 30);
        const baseFlashError = FLASH_ERROR_MAP[errKey] || '';
        const flashError = (errKey === 'sync_failed' && config.provider.lastSyncError)
            ? `同步失败：${config.provider.lastSyncError}`
            : baseFlashError;

        this.view('dtoj_shop_edit', {
            pageName: 'dtoj_shop_edit',
            config: {
                tiers: config.tiers.map((t) => ({ ...t, categoriesText: t.categories.join(', ') })),
                provider: maskedProvider,
                excludeUids: config.excludeUids,
            },
            studentCategoryGroups: STUDENT_CATEGORY_GROUPS,
            hasAppSecret: maskedProvider.hasSecret,
            excludeUidsText: config.excludeUids.join(', '),
            syncStatus: getShopSyncStatus(domainId),
            flashSuccess,
            flashError,
        });
    }

    async post() {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const action = clip(body.action, 30);
        const editUrl = this.url('dtoj_shop_edit');

        try {
            if (action === 'save_config') {
                const current = await loadShopConfig(domainId);
                const nextConfig: ShopConfig = {
                    tiers: parseTiersFromBody(body, current.tiers),
                    provider: current.provider,
                    excludeUids: parseExcludeUids(body.excludeUids),
                };
                await saveShopConfig(domainId, nextConfig);
                if (nextConfig.provider.enabled && nextConfig.provider.type !== 'none' && nextConfig.provider.appKey) {
                    const job = startShopSyncJob(domainId, nextConfig, { mode: 'config' });
                    this.response.redirect = `${editUrl}?ok=${job.alreadyRunning ? 'sync_running' : 'config_sync_started'}`;
                    return;
                }
                this.response.redirect = `${editUrl}?ok=config_saved`;
                return;
            }

            if (action === 'apply_student_preset') {
                const current = await loadShopConfig(domainId);
                const nextConfig: ShopConfig = {
                    ...current,
                    tiers: getDefaultShopTiers(),
                };
                await saveShopConfig(domainId, nextConfig);
                if (nextConfig.provider.enabled && nextConfig.provider.type !== 'none' && nextConfig.provider.appKey) {
                    const job = startShopSyncJob(domainId, nextConfig, { reset: true, mode: 'preset' });
                    this.response.redirect = `${editUrl}?ok=${job.alreadyRunning ? 'sync_running' : 'preset_sync_started'}`;
                    return;
                }
                this.response.redirect = `${editUrl}?ok=preset_applied`;
                return;
            }

            if (action === 'save_provider') {
                const current = await loadShopConfig(domainId);
                const syncIntervalHours = Number(body.syncIntervalHours ?? current.provider.syncIntervalHours);
                if (!Number.isSafeInteger(syncIntervalHours) || syncIntervalHours < 1) {
                    this.response.redirect = `${editUrl}?err=invalid_params`;
                    return;
                }
                const rawType = clip(body.providerType, 32);
                const type: ShopProviderType = isShopProviderType(rawType) ? rawType : 'none';
                const rawSecret = clip(body.appSecret, 200);
                const rawMax = String(body.maxItemsPerCategory ?? '').trim();
                const parsedMax = rawMax === '' ? 12 : Math.floor(Number(rawMax));
                const maxItemsPerCategory = (Number.isFinite(parsedMax) && parsedMax >= 0) ? parsedMax : 12;
                const nextConfig: ShopConfig = {
                    ...current,
                    provider: {
                        ...current.provider,
                        type,
                        appKey: clip(body.appKey, 120),
                        appSecret: rawSecret || current.provider.appSecret,
                        pid: clip(body.pid, 120),
                        unionId: clip(body.unionId, 64),
                        taobaoSid: clip(body.taobaoSid, 64),
                        enabled: body.enabled === '1' || body.enabled === 'on' || body.enabled === true,
                        syncIntervalHours,
                        maxItemsPerCategory,
                    },
                };
                await saveShopConfig(domainId, nextConfig);
                if (nextConfig.provider.enabled && nextConfig.provider.type !== 'none' && nextConfig.provider.appKey) {
                    const job = startShopSyncJob(domainId, nextConfig, { mode: 'sync' });
                    this.response.redirect = `${editUrl}?ok=${job.alreadyRunning ? 'sync_running' : 'provider_sync_started'}`;
                    return;
                }
                this.response.redirect = `${editUrl}?ok=provider_saved`;
                return;
            }

            if (action === 'sync_now') {
                const job = startShopSyncJob(domainId, undefined, { manual: true, mode: 'sync' });
                this.response.redirect = `${editUrl}?ok=${job.alreadyRunning ? 'sync_running' : 'sync_started'}`;
                return;
            }

            if (action === 'reset_sync') {
                const job = startShopSyncJob(domainId, undefined, { reset: true, manual: true, mode: 'reset' });
                this.response.redirect = `${editUrl}?ok=${job.alreadyRunning ? 'sync_running' : 'reset_sync_started'}`;
                return;
            }

            if (action === 'add_item') {
                const price = Number(body.price);
                const title = clip(body.title, 80);
                const image = clip(body.image, 500);
                const link = clip(body.link, 500);
                if (!title || !Number.isFinite(price) || price <= 0 || !/^https?:\/\//.test(image) || !/^https?:\/\//.test(link)) {
                    this.response.redirect = `${editUrl}?err=invalid_item`;
                    return;
                }
                await upsertManualItem(domainId, {
                    tierId: clip(body.tierId, 32),
                    category: clip(body.category, 20) || '精选',
                    platform: body.platform === 'jd' ? 'jd' : 'taobao',
                    title,
                    price,
                    image,
                    link,
                    pinned: body.pinned === '1' || body.pinned === 'on' || body.pinned === true,
                });
                this.response.redirect = `${editUrl}?ok=item_added`;
                return;
            }

            const wantsJson = body.ajax === '1'
                || String(this.request.headers?.accept || '').includes('application/json');

            if (action === 'toggle_pin') {
                const updated = await togglePinShopItem(domainId, clip(body.itemId, 64));
                if (wantsJson) {
                    this.response.type = 'application/json';
                    this.response.body = { ok: Boolean(updated), pinned: Boolean(updated?.pinned) };
                    return;
                }
                this.response.redirect = `${editUrl}?ok=item_pinned`;
                return;
            }

            if (action === 'delete_item') {
                const deleted = await deleteShopItem(domainId, clip(body.itemId, 64));
                if (wantsJson) {
                    this.response.type = 'application/json';
                    this.response.body = { ok: deleted, deleted };
                    return;
                }
                this.response.redirect = `${editUrl}?ok=item_deleted`;
                return;
            }

            this.response.redirect = `${editUrl}?err=invalid_params`;
        } catch {
            this.response.redirect = `${editUrl}?err=action_failed`;
        }
    }
}

class DtojShopClaimsHandler extends DtojDataHandler {
    async get() {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const domainId = String(this.args.domainId || 'system');
        const query = (this.request.query || {}) as Record<string, unknown>;
        const selectedMonth = parseMonthParam(query.month, getPreviousMonthKey());
        const statusFilter = parseStatusFilter(query.status);

        const [monthAwards, claims, config] = await Promise.all([
            getMonthAwards(domainId, selectedMonth),
            listDomainClaims(domainId, statusFilter ? { status: statusFilter } : undefined),
            loadShopConfig(domainId),
        ]);

        const statusFilters = [
            { value: '', label: '全部' },
            { value: 'pending', label: '待采购' },
            { value: 'ordered', label: '已下单' },
            { value: 'fulfilled', label: '已发放' },
            { value: 'cancelled', label: '已取消' },
        ];

        this.view('dtoj_shop_claims', {
            pageName: 'dtoj_shop_claims',
            selectedMonth,
            statusFilter,
            statusFilters,
            monthAwards: monthAwards.map((a) => formatAwardView(a, config.tiers)),
            claims: claims.map(formatClaimView),
            flashSuccess: FLASH_SUCCESS_MAP[clip(query.ok, 30)] || '',
            flashError: FLASH_ERROR_MAP[clip(query.err, 30)] || '',
        });
    }

    async post() {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const action = clip(body.action, 30);
        const month = parseMonthParam(body.month, getPreviousMonthKey());
        const statusFilter = parseStatusFilter(body.statusFilter);
        const baseQs = `month=${encodeURIComponent(month)}&status=${encodeURIComponent(statusFilter)}`;
        const claimsUrl = this.url('dtoj_shop_claims');

        try {
            if (action === 'update_claim') {
                const claimId = clip(body.claimId, 64);
                const status = parseStatusFilter(body.status);
                if (!claimId || !status) {
                    this.response.redirect = `${claimsUrl}?${baseQs}&err=invalid_params`;
                    return;
                }
                await updateClaimStatus(domainId, claimId, {
                    status,
                    trackingNo: clip(body.trackingNo, 80),
                    adminNote: clip(body.adminNote, 200),
                });
                this.response.redirect = `${claimsUrl}?${baseQs}&ok=claim_updated`;
                return;
            }

            if (action === 'settle_month') {
                const config = await loadShopConfig(domainId);
                const force = body.force === '1' || body.force === 'on' || body.force === true;
                await settleMonthAwards(domainId, month, config.tiers, config.excludeUids, { force });
                this.response.redirect = `${claimsUrl}?${baseQs}&ok=month_settled`;
                return;
            }

            if (action === 'revoke_award') {
                const targetUid = Math.floor(Number(body.targetUid) || 0);
                if (!targetUid) {
                    this.response.redirect = `${claimsUrl}?${baseQs}&err=invalid_params`;
                    return;
                }
                const config = await loadShopConfig(domainId);
                await revokeAwardAndPromote(domainId, month, targetUid, config.tiers, config.excludeUids);
                this.response.redirect = `${claimsUrl}?${baseQs}&ok=award_revoked`;
                return;
            }

            this.response.redirect = `${claimsUrl}?${baseQs}&err=invalid_params`;
        } catch {
            this.response.redirect = `${claimsUrl}?${baseQs}&err=action_failed`;
        }
    }
}

class DtojShopGoHandler extends DtojDataHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const query = (this.request.query || {}) as Record<string, unknown>;
        const itemId = clip(query.itemId, 64);
        const claimId = clip(query.claimId, 64);
        const shopUrl = this.url('dtoj_shop');

        const config = await loadShopConfig(domainId);
        let target: {
            platform: 'jd' | 'taobao';
            externalId?: string;
            link: string;
            couponUrl?: string;
            title?: string;
            price?: number;
            image?: string;
            couponAmount?: number;
        } | null = null;

        if (claimId) {
            const claim = await getShopClaimById(domainId, claimId);
            if (claim) {
                const linkedItem = claim.itemId ? await getShopItemById(domainId, claim.itemId) : null;
                if (linkedItem) {
                    target = {
                        platform: linkedItem.platform,
                        externalId: linkedItem.externalId,
                        link: linkedItem.link,
                        couponUrl: linkedItem.couponUrl,
                        title: linkedItem.title,
                        price: linkedItem.price,
                        image: linkedItem.image,
                        couponAmount: linkedItem.couponAmount,
                    };
                } else if (claim.itemSnapshot?.link) {
                    target = {
                        platform: claim.itemSnapshot.platform,
                        link: claim.itemSnapshot.link,
                        title: claim.itemSnapshot.title,
                        price: claim.itemSnapshot.price,
                        image: claim.itemSnapshot.image,
                    };
                }
            }
        } else if (itemId) {
            const item = await getShopItemById(domainId, itemId);
            if (item) {
                target = {
                    platform: item.platform,
                    externalId: item.externalId,
                    link: item.link,
                    couponUrl: item.couponUrl,
                    title: item.title,
                    price: item.price,
                    image: item.image,
                    couponAmount: item.couponAmount,
                };
            }
        }

        if (!target || !target.link) {
            this.response.redirect = shopUrl;
            return;
        }

        const resolved = await resolveCouponPurchase(config.provider, target);
        const ua = String(this.request.headers?.['user-agent'] || '');
        const isMobile = /Mobile|Android|iPhone|iPad|iPod|MicroMessenger/i.test(ua);

        if (resolved.isTaobaoCoupon && !isMobile) {
            let qrDataUrl = '';
            try {
                // eslint-disable-next-line global-require, @typescript-eslint/no-var-requires
                const QRCode = require('qrcode');
                qrDataUrl = await QRCode.toDataURL(resolved.url, { width: 240, margin: 1 });
            } catch {
                qrDataUrl = '';
            }
            const directPcUrl = target.externalId && /^\d+$/.test(target.externalId)
                ? `https://item.taobao.com/item.htm?id=${target.externalId}`
                : (resolved.fallbackUrl || target.link);
            this.view('dtoj_shop_go', {
                pageName: 'dtoj_shop_go',
                itemTitle: target.title || '淘宝商品',
                itemPrice: target.price,
                itemImage: target.image || '',
                couponAmount: target.couponAmount || 0,
                couponInfo: resolved.couponInfo || '',
                couponUrl: resolved.url,
                directPcUrl,
                tkl: resolved.tkl || '',
                qrDataUrl,
            });
            return;
        }

        this.response.redirect = resolved.url || target.link || shopUrl;
    }
}

class DtojShopItemsHandler extends DtojDataHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const query = (this.request.query || {}) as Record<string, unknown>;
        const tierId = clip(query.tierId, 32);
        const cat = clip(query.cat, 20);
        const page = Math.max(1, Math.floor(Number(query.page) || 1));
        const pageSize = Math.min(Math.max(1, Math.floor(Number(query.pageSize) || SHOP_PAGE_SIZE)), 50);

        const config = await loadShopConfig(domainId);
        const tier = config.tiers.find((t) => t.id === tierId);
        if (!tier) {
            this.response.status = 404;
            this.response.type = 'application/json';
            this.response.body = { error: 'tier_not_found' };
            return;
        }

        const currentUid = this.user?._id ? Number(this.user._id) : 0;
        const canEdit = this.user.hasPerm(PERM.PERM_EDIT_DOMAIN);
        const isStaff = canEdit || canManageGroups(this.user);
        const isPreviewMode = Boolean(canEdit && query.preview_award === '1');
        const showPriceInfo = isStaff && !isPreviewMode;

        const [tierDocs, availableAwards] = await Promise.all([
            listShopItems(domainId, { tierId: tier.id }),
            currentUid ? getUserAvailableAwards(domainId, currentUid) : Promise.resolve([] as ShopAwardDoc[]),
        ]);

        const firstTier = config.tiers[0];
        const displayAwards = isPreviewMode
            ? [{
                _id: '__preview__',
                tierId: firstTier?.id || 'tier-1',
            }]
            : availableAwards.map((a) => ({ _id: String(a._id), tierId: a.tierId }));
        const exactAward = displayAwards.find((a) => a.tierId === tier.id);
        const fallbackAward = displayAwards.find((a) =>
            getEligibleTierIds(config.tiers, a.tierId).includes(tier.id));
        const claimAward = exactAward || fallbackAward || null;

        const newCutoffMs = Date.now() - 48 * 3600 * 1000;
        const { ordered, uniqueCount } = buildTierOrderedItems(tier, tierDocs, showPriceInfo, newCutoffMs);
        const paged = filterAndPaginateTierItems(ordered, cat, page, pageSize);

        this.response.type = 'application/json';
        this.response.body = {
            tierId: tier.id,
            tierName: tier.name,
            rankEnd: tier.rankEnd,
            cat,
            page: paged.page,
            pageSize: paged.pageSize,
            total: paged.total,
            totalPages: paged.totalPages,
            uniqueCount,
            canEdit,
            showPriceInfo,
            claimAwardId: claimAward ? String(claimAward._id) : '',
            items: paged.items,
        };
    }
}

class DtojShopSyncStatusHandler extends DtojDataHandler {
    async get() {
        this.checkPerm(PERM.PERM_EDIT_DOMAIN);
        const domainId = String(this.args.domainId || 'system');
        const config = await loadShopConfig(domainId);
        this.response.type = 'application/json';
        this.response.body = {
            status: getShopSyncStatus(domainId),
            lastSyncAt: config.provider.lastSyncAt || '',
            lastSyncError: config.provider.lastSyncError || '',
        };
    }
}

class DtojThemeHandler extends DtojPlaceHandler {
    place = 'theme';
    pageName = 'dtoj_theme';
}

class DtojCardHandler extends DtojPlaceHandler {
    place = 'card';
    pageName = 'dtoj_card';
}

const titles = {
    dtoj_place: '说明',
    dtoj_shop: '神秘商店',
    dtoj_shop_go: '扫码领券下单',
    dtoj_shop_edit: '配置商店橱窗',
    dtoj_shop_claims: '发奖核销台',
    dtoj_theme: '主题商店',
    dtoj_card: '闪卡',
};

export async function apply(ctx: Context) {
    ctx.Route('dtoj_shop', '/coin/shop', DtojShopHandler);
    ctx.Route('dtoj_shop_items', '/coin/shop/items', DtojShopItemsHandler);
    ctx.Route('dtoj_shop_go', '/coin/shop/go', DtojShopGoHandler);
    ctx.Route('dtoj_shop_award_badge', '/coin/shop/award-badge', DtojShopAwardBadgeHandler);
    ctx.Route('dtoj_shop_claim', '/coin/shop/claim', DtojShopClaimHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_shop_claim_cancel', '/coin/shop/claim/cancel', DtojShopClaimCancelHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_shop_edit', '/coin/shop/edit', DtojShopEditHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_shop_sync_status', '/coin/shop/sync-status', DtojShopSyncStatusHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_shop_claims', '/coin/shop/claims', DtojShopClaimsHandler, PERM.PERM_EDIT_DOMAIN);
    ctx.Route('dtoj_theme', '/coin/theme', DtojThemeHandler);
    ctx.Route('dtoj_card', '/coin/cards', DtojCardHandler);

    registerMonthlySettlementJob(ctx, async (domainId) => {
        const config = await loadShopConfig(domainId);
        return { tiers: config.tiers, excludeUids: config.excludeUids };
    });
    registerProductSyncJob(ctx);

    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
