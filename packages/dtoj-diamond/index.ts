import fs from 'node:fs';
import path from 'node:path';
import {
    Context,
    ForbiddenError,
    Logger,
    PERM,
    PRIV,
    ProblemModel,
    RecordModel,
    STATUS,
} from 'hydrooj';
import { DtojPageHandler } from 'dtoj-ui';
import {
    BANNER_CATEGORIES,
    DIAMOND_BANNERS,
    DIAMOND_CARDS,
    DIAMOND_DECORATION_CSS,
    DIAMOND_FRAMES,
    DIAMOND_SVG_ICON,
    DIAMOND_TITLES,
} from './catalog';
import {
    cashoutMinesGame,
    DiamondGameError,
    finish2048Game,
    finishPathfinderGame,
    finishSnakeGame,
    flipMemoryCard,
    playBlindBox,
    revealMinesCell,
    start2048Game,
    startMemoryGame,
    startMinesGame,
    startPathfinderGame,
    startSnakeGame,
} from './games';
import {
    DIAMOND_GAMES,
    DIAMOND_TIERS,
    DUPLICATE_REFUND,
    evaluateBonusEvent,
    formatDateTimeCN,
    formatDateTimeInputCN,
    getActiveSiteNotices,
    getSeasonKey,
    getSeasonLabel,
    isFocusLockActive,
    isPretestOrGenerateContest,
    isScratchProblemLike,
    MINES_MULTIPLIERS,
    parseObjectiveConfigLite,
    type ItemRarity,
} from './rules';
import { registerDiamondSeasonJob } from './season';
import {
    adjustUserDiamonds,
    awardFirstAcDiamond,
    awardPartialChallengeDiamond,
    claimCardDexReward,
    claimMonthlyMilestone,
    computeCardDexRewards,
    createCustomBanner,
    deleteLocalBannerImage,
    deleteLocalCardImage,
    ensureDiamondIndexes,
    equipUserCosmetic,
    fulfillUserVoucher,
    getDiamondManageLeaderboard,
    getDiamondManageOverview,
    getOrCreateAccount,
    getRecordDiamondDrop,
    getUserDiamondBadgesBatch,
    getUserDiamondSummary,
    isUserActorStaff,
    listCardImageUrlsForDomain,
    listUserBannersState,
    listUserInventory,
    listUserLedger,
    listUserVouchers,
    loadAvailableShopTiers,
    loadDiamondConfig,
    loadSiteNotices,
    readBannerAssetBuffer,
    readCardAssetBuffer,
    requestVoucherRedeem,
    resetCardDexCycle,
    resolveDiamondManagerScope,
    saveDiamondBonusEvent,
    saveDiamondConfig,
    saveLocalBannerImage,
    saveLocalCardImage,
    saveSiteNotices,
    saveVoucherTemplate,
    setDiamondFocusLock,
    unlockOrEquipUserBanner,
    updateBannerConfig,
} from './store';

export {
    awardFirstAcDiamond,
    DIAMOND_DECORATION_CSS,
    DIAMOND_SVG_ICON,
    ensureDiamondIndexes,
    getRecordDiamondDrop,
    getUserDiamondBadgesBatch,
    getUserDiamondSummary,
};
export { getTierByPoints } from './rules';

const logger = new Logger('dtoj-diamond');

const VOUCHER_STATUS_LABELS: Record<string, string> = {
    owned: '可使用',
    pending: '待老师核销',
    fulfilled: '已核销',
    rejected: '已驳回',
};

const MANAGE_FLASH_OK: Record<string, string> = {
    config_saved: '全局紫钻参数配置已保存。',
    bonus_event_saved: '限时双倍活动配置已保存。',
    bonus_event_stopped: '限时双倍活动已立即结束，掉落已恢复为基础配置。',
    site_notices_saved: '全站顶部通告已保存并生效。',
    focus_saved: '上课专注锁状态已更新。',
    adjusted: '学生紫钻余额已调整并已发送站内信通知。',
    template_saved: '课堂特权券模板已保存。',
    template_toggled: '课堂特权券启用状态已切换。',
    template_deleted: '课堂特权券模板已删除。',
    voucher_fulfilled: '学生特权券已核销并已通知学生。',
    voucher_rejected: '学生特权券申请已驳回并已通知学生。',
};

const MANAGE_FLASH_ERR: Record<string, string> = {
    forbidden: '无权执行此操作。',
    forbidden_group: '只能管理自己名下小组的专注锁。',
    forbidden_student_scope: '只能调整或核销本组内学生的紫钻与特权券。',
    invalid_params: '提交参数无效，请检查后重试。',
    invalid_event_time: '请填写完整的活动开始与结束时间。',
    end_before_start: '活动结束时间必须晚于开始时间。',
    reason_required: '请填写调整原因（将写入流水并通知学生）。',
    insufficient_balance: '该学生当前可用紫钻为 0，无法继续扣减。',
    cannot_adjust_staff: '教职或管理员账号不参与学生紫钻账本调整。',
    action_failed: '操作未成功，请刷新页面后重试。',
};

function clip(value: unknown, maxLen: number): string {
    return String(value ?? '').trim().slice(0, maxLen);
}

function safeJsonForHtml(obj: unknown): string {
    return JSON.stringify(obj)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026');
}

function wantsJson(handler: DtojPageHandler): boolean {
    const accept = String(handler.request.headers?.accept || '');
    const contentType = String(handler.request.headers?.['content-type'] || '');
    const xhr = String(handler.request.headers?.['x-requested-with'] || '');
    return accept.includes('application/json')
        || contentType.includes('application/json')
        || xhr.toLowerCase() === 'xmlhttprequest';
}

function sendJson(handler: DtojPageHandler, payload: unknown, status = 200): void {
    handler.response.status = status;
    handler.response.type = 'application/json';
    handler.response.addHeader('Cache-Control', 'no-store');
    handler.response.body = payload;
}

function sendGameError(handler: DtojPageHandler, err: unknown): void {
    if (err instanceof DiamondGameError) {
        sendJson(handler, {
            ok: false,
            error: err.code,
            message: err.message,
            ...(err.extra || {}),
        }, err.status);
        return;
    }
    const code = err instanceof Error ? err.message : 'action_failed';
    logger.warn('diamond api error: %o', err);
    sendJson(handler, { ok: false, error: code, message: '操作失败，请稍后重试' }, 400);
}

function parseBool(value: unknown): boolean {
    return value === true || value === 'true' || value === '1' || value === 1 || value === 'on';
}

function buildHallUrls(handler: DtojPageHandler) {
    return {
        home: handler.url('homepage'),
        hall: handler.url('dtoj_diamond'),
        manage: handler.url('dtoj_diamond_manage'),
        nav: handler.url('dtoj_diamond_nav'),
        summary: handler.url('dtoj_diamond_summary'),
        recordDrop: handler.url('dtoj_diamond_record_drop'),
        box: handler.url('dtoj_diamond_api_box'),
        memoryStart: handler.url('dtoj_diamond_api_memory_start'),
        memoryFlip: handler.url('dtoj_diamond_api_memory_flip'),
        minesStart: handler.url('dtoj_diamond_api_mines_start'),
        minesReveal: handler.url('dtoj_diamond_api_mines_reveal'),
        minesCashout: handler.url('dtoj_diamond_api_mines_cashout'),
        game2048Start: handler.url('dtoj_diamond_api_game2048_start'),
        game2048Finish: handler.url('dtoj_diamond_api_game2048_finish'),
        snakeStart: handler.url('dtoj_diamond_api_snake_start'),
        snakeFinish: handler.url('dtoj_diamond_api_snake_finish'),
        pathfinderStart: handler.url('dtoj_diamond_api_pathfinder_start'),
        pathfinderFinish: handler.url('dtoj_diamond_api_pathfinder_finish'),
        equip: handler.url('dtoj_diamond_api_equip'),
        bannerUpload: handler.url('dtoj_diamond_api_banners_upload'),
        bannerCreate: handler.url('dtoj_diamond_api_banners_create'),
        bannerUpdate: handler.url('dtoj_diamond_api_banners_update'),
        bannerDeleteImage: handler.url('dtoj_diamond_api_banners_delete_image'),
        cardUpload: handler.url('dtoj_diamond_api_cards_upload'),
        cardDeleteImage: handler.url('dtoj_diamond_api_cards_delete_image'),
        claimMilestone: handler.url('dtoj_diamond_api_claim_milestone'),
        claimCardReward: handler.url('dtoj_diamond_api_claim_card_reward'),
        resetCardCycle: handler.url('dtoj_diamond_api_reset_card_cycle'),
        voucherRedeem: handler.url('dtoj_diamond_api_voucher_redeem'),
        login: handler.url('user_login'),
    };
}

async function buildStudentHallPayload(domainId: string, uid: number, isStaff = false) {
    const [config, account, summary, inventory, userVouchers, ledgerDocs, shopTiers, bannerState, cardUrlMap] = await Promise.all([
        loadDiamondConfig(domainId),
        getOrCreateAccount(domainId, uid),
        getUserDiamondSummary(domainId, uid),
        listUserInventory(domainId, uid),
        listUserVouchers(domainId, uid, 50),
        listUserLedger(domainId, uid, 50),
        loadAvailableShopTiers(domainId),
        listUserBannersState(domainId, uid, isStaff),
        listCardImageUrlsForDomain(domainId),
    ]);

    const invMap = new Map(inventory.map((d) => [d.itemId, d]));
    const catalog = {
        frames: DIAMOND_FRAMES.map((f) => {
            const ownedDoc = invMap.get(f.id);
            return {
                ...f,
                owned: Boolean(ownedDoc),
                count: ownedDoc?.count || 0,
                equipped: summary.equippedFrameId === f.id,
            };
        }),
        titles: DIAMOND_TITLES.map((t) => {
            const ownedDoc = invMap.get(t.id);
            return {
                ...t,
                owned: Boolean(ownedDoc),
                count: ownedDoc?.count || 0,
                equipped: summary.equippedTitleId === t.id,
            };
        }),
        banners: bannerState.banners,
        cards: DIAMOND_CARDS.map((c) => {
            const ownedDoc = invMap.get(c.id);
            const urls = cardUrlMap.get(c.id);
            return {
                ...c,
                imageUrl: urls?.imageUrl,
                thumbUrl: urls?.thumbUrl,
                hasImage: Boolean(urls?.imageUrl),
                owned: Boolean(ownedDoc),
                count: ownedDoc?.count || 0,
                equipped: summary.equippedCardId === c.id,
            };
        }),
    };

    const vouchers = userVouchers.map((v) => ({
        _id: v._id.toHexString(),
        templateId: v.templateId,
        title: v.title,
        description: v.description,
        rarity: v.rarity,
        status: v.status,
        statusLabel: VOUCHER_STATUS_LABELS[v.status] || v.status,
        studentNote: v.studentNote || '',
        staffNote: v.staffNote || '',
        createdAtText: formatDateTimeCN(v.createdAt),
        requestedAtText: formatDateTimeCN(v.requestedAt),
        fulfilledAtText: formatDateTimeCN(v.fulfilledAt),
    }));

    const ledger = ledgerDocs.map((l) => ({
        _id: l._id.toHexString(),
        kind: l.kind,
        deltaBalance: l.deltaBalance,
        deltaSeasonPoints: l.deltaSeasonPoints,
        balanceAfter: l.balanceAfter,
        seasonPointsAfter: l.seasonPointsAfter,
        title: l.title,
        detail: l.detail || '',
        createdAtText: formatDateTimeCN(l.createdAt),
    }));

    const activeVoucherTemplates = config.voucherTemplates
        .filter((t) => t.enabled && (t.stock === -1 || t.stock > 0))
        .map((t) => ({
            id: t.id,
            title: t.title,
            description: t.description,
            rarity: t.rarity,
            stock: t.stock,
        }));

    const ownedCardIds = new Set(inventory.filter((d) => d.kind === 'card').map((d) => d.itemId));
    const cardDexRewards = computeCardDexRewards(
        domainId,
        ownedCardIds,
        Array.isArray(account.claimedCardRewards) ? account.claimedCardRewards : [],
        config,
        shopTiers,
        {
            cycle: account.cardDexCycle,
            completedCount: account.cardDexCompletedCount,
            cycleStartedAt: account.cardDexCycleStartedAt || account.createdAt,
        },
    );

    return {
        config,
        summary,
        catalog,
        cardDexRewards,
        vouchers,
        ledger,
        activeVoucherTemplates,
    };
}

/** GET /diamond — 紫钻升级之路大厅 + 游乐场 + 装扮与闪卡图鉴 + 我的卡券 + 账单 */
class DtojDiamondHallHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const loggedIn = Boolean(this.user?.hasPriv(PRIV.PRIV_USER_PROFILE) && this.user?._id);
        const uid = loggedIn ? Number(this.user._id) : 0;
        const isStaff = loggedIn ? isUserActorStaff(this.user) : false;
        const scope = loggedIn ? await resolveDiamondManagerScope(domainId, this.user) : null;
        const canManage = Boolean(scope?.canManage);
        const urls = buildHallUrls(this);

        if (!loggedIn) {
            const [config, cardUrlMap] = await Promise.all([
                loadDiamondConfig(domainId),
                listCardImageUrlsForDomain(domainId),
            ]);
            const guestCatalog = {
                frames: DIAMOND_FRAMES.map((f) => ({ ...f, owned: false, count: 0, equipped: false })),
                titles: DIAMOND_TITLES.map((t) => ({ ...t, owned: false, count: 0, equipped: false })),
                banners: DIAMOND_BANNERS.map((b) => ({ ...b, seriesUnlocked: !b.seriesMinTier, owned: !b.seriesMinTier && b.unlockType === 'free', unlockedByTier: false, equipped: false, canAfford: !b.seriesMinTier && b.unlockType === 'free' })),
                cards: DIAMOND_CARDS.map((c) => {
                    const urls = cardUrlMap.get(c.id);
                    return {
                        ...c,
                        imageUrl: urls?.imageUrl,
                        thumbUrl: urls?.thumbUrl,
                        hasImage: Boolean(urls?.imageUrl),
                        owned: false,
                        count: 0,
                        equipped: false,
                    };
                }),
            };
            const initialData = {
                loggedIn: false,
                isStaff: false,
                canManage: false,
                diamondEnabled: config.enabled,
                summary: null,
                tiers: DIAMOND_TIERS,
                games: DIAMOND_GAMES,
                bannerCategories: BANNER_CATEGORIES,
                minesMultipliers: MINES_MULTIPLIERS,
                duplicateRefund: DUPLICATE_REFUND,
                catalog: guestCatalog,
                vouchers: [],
                ledger: [],
                activeVoucherTemplates: [],
                urls,
            };
            this.view('dtoj_diamond', {
                pageName: 'dtoj_diamond',
                loggedIn: false,
                isStaff: false,
                canManage: false,
                diamondEnabled: config.enabled,
                diamondSvgIcon: DIAMOND_SVG_ICON,
                diamondDecorationCss: DIAMOND_DECORATION_CSS,
                summary: null,
                tiers: DIAMOND_TIERS,
                games: DIAMOND_GAMES,
                minesMultipliers: MINES_MULTIPLIERS,
                duplicateRefund: DUPLICATE_REFUND,
                catalog: guestCatalog,
                vouchers: [],
                ledger: [],
                activeVoucherTemplates: [],
                urls,
                initialDataJson: safeJsonForHtml(initialData),
            });
            return;
        }

        const payload = await buildStudentHallPayload(domainId, uid, isStaff);
        const initialData = {
            loggedIn: true,
            isStaff,
            canManage,
            diamondEnabled: payload.config.enabled,
            summary: payload.summary,
            tiers: DIAMOND_TIERS,
            games: DIAMOND_GAMES,
            bannerCategories: BANNER_CATEGORIES,
            minesMultipliers: MINES_MULTIPLIERS,
            duplicateRefund: DUPLICATE_REFUND,
            catalog: payload.catalog,
            cardDexRewards: payload.cardDexRewards,
            vouchers: payload.vouchers,
            ledger: payload.ledger,
            activeVoucherTemplates: payload.activeVoucherTemplates,
            urls,
        };

        this.view('dtoj_diamond', {
            pageName: 'dtoj_diamond',
            loggedIn: true,
            isStaff,
            canManage,
            diamondEnabled: payload.config.enabled,
            diamondSvgIcon: DIAMOND_SVG_ICON,
            diamondDecorationCss: DIAMOND_DECORATION_CSS,
            summary: payload.summary,
            tiers: DIAMOND_TIERS,
            games: DIAMOND_GAMES,
            minesMultipliers: MINES_MULTIPLIERS,
            duplicateRefund: DUPLICATE_REFUND,
            catalog: payload.catalog,
            cardDexRewards: payload.cardDexRewards,
            vouchers: payload.vouchers,
            ledger: payload.ledger,
            activeVoucherTemplates: payload.activeVoucherTemplates,
            urls,
            initialDataJson: safeJsonForHtml(initialData),
        });
    }
}

/** GET /diamond/api/nav — 顶栏紫钻胶囊轻量数据 */
class DtojDiamondNavHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const loggedIn = Boolean(this.user?.hasPriv(PRIV.PRIV_USER_PROFILE) && this.user?._id);
        const buildNavBonusEvent = (cfg: Awaited<ReturnType<typeof loadDiamondConfig>>) => {
            const st = evaluateBonusEvent(cfg);
            return st.visibleInNav ? { ...st, problemUrl: `${this.url('training_main')}?view=homework` } : null;
        };
        if (!loggedIn) {
            const [config, rawNotices] = await Promise.all([
                loadDiamondConfig(domainId).catch(() => null),
                loadSiteNotices(domainId).catch(() => []),
            ]);
            sendJson(this, {
                loggedIn: false,
                enabled: config ? config.enabled : true,
                balance: 0,
                tierId: 'bronze',
                tierName: '倔强青铜',
                tierColor: '#b45309',
                tierBgGradient: 'linear-gradient(135deg, #92400e 0%, #d97706 100%)',
                subTier: 'III',
                fullTierName: '倔强青铜 III',
                seasonPoints: 0,
                nextTierPoints: 50,
                focusLocked: false,
                focusLockReason: '',
                isStaff: false,
                bonusEvent: config ? buildNavBonusEvent(config) : null,
                siteNotices: getActiveSiteNotices(rawNotices),
            });
            return;
        }
        try {
            const uid = Number(this.user._id);
            const [config, summary, rawNotices] = await Promise.all([
                loadDiamondConfig(domainId),
                getUserDiamondSummary(domainId, uid),
                loadSiteNotices(domainId).catch(() => []),
            ]);
            sendJson(this, {
                loggedIn: true,
                enabled: config.enabled,
                balance: summary.balance,
                tierId: summary.tier.tierId,
                tierName: summary.tier.tierName,
                tierColor: summary.tier.color,
                tierBgGradient: summary.tier.bgGradient,
                subTier: summary.tier.subTier,
                fullTierName: summary.tier.fullName,
                seasonPoints: summary.seasonPoints,
                nextTierPoints: summary.tier.nextTierPoints,
                kingStars: summary.tier.kingStars,
                kingMarkCount: summary.kingMarkCount,
                frame: summary.equippedFrame
                    ? {
                        id: summary.equippedFrame.id,
                        name: summary.equippedFrame.name,
                        rarity: summary.equippedFrame.rarity,
                        cssClass: summary.equippedFrame.cssClass,
                        svgMarkup: summary.equippedFrame.svgMarkup,
                    }
                    : null,
                title: summary.equippedTitle
                    ? {
                        id: summary.equippedTitle.id,
                        name: summary.equippedTitle.name,
                        rarity: summary.equippedTitle.rarity,
                        icon: summary.equippedTitle.icon,
                        textColor: summary.equippedTitle.textColor,
                        bgStyle: summary.equippedTitle.bgStyle,
                        borderColor: summary.equippedTitle.borderColor,
                    }
                    : null,
                focusLocked: summary.focusLock.locked,
                focusLockReason: summary.focusLock.reason,
                isStaff: isUserActorStaff(this.user),
                bonusEvent: buildNavBonusEvent(config),
                siteNotices: getActiveSiteNotices(rawNotices),
            });
        } catch (err) {
            logger.warn('diamond nav api failed: %o', err);
            sendJson(this, {
                loggedIn: true,
                enabled: true,
                balance: 0,
                tierId: 'bronze',
                tierName: '倔强青铜',
                tierColor: '#b45309',
                subTier: 'III',
                seasonPoints: 0,
                nextTierPoints: 50,
                focusLocked: false,
                focusLockReason: '',
                isStaff: isUserActorStaff(this.user),
            });
        }
    }
}

/** GET /diamond/api/record-drop?rid=... — 查询某次评测记录是否触发了首次 AC 紫钻掉落 */
class DtojDiamondRecordDropHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const loggedIn = Boolean(this.user?.hasPriv(PRIV.PRIV_USER_PROFILE) && this.user?._id);
        const query = (this.request.query || {}) as Record<string, unknown>;
        const rid = clip(query.rid, 64);
        if (!loggedIn || !rid) {
            sendJson(this, { drop: null });
            return;
        }
        try {
            const isStaff = isUserActorStaff(this.user);
            const drop = await getRecordDiamondDrop(
                domainId,
                rid,
                isStaff ? undefined : Number(this.user._id),
            );
            sendJson(this, { drop });
        } catch (err) {
            logger.warn('diamond record-drop api failed: %o', err);
            sendJson(this, { drop: null });
        }
    }
}

/** GET /diamond/api/summary — 完整学生紫钻大厅 JSON */
class DtojDiamondSummaryHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const loggedIn = Boolean(this.user?.hasPriv(PRIV.PRIV_USER_PROFILE) && this.user?._id);
        if (!loggedIn) {
            const config = await loadDiamondConfig(domainId);
            sendJson(this, {
                loggedIn: false,
                enabled: config.enabled,
                tiers: DIAMOND_TIERS,
                games: DIAMOND_GAMES,
            });
            return;
        }
        const uid = Number(this.user._id);
        const isStaff = isUserActorStaff(this.user);
        const [payload, scope] = await Promise.all([
            buildStudentHallPayload(domainId, uid, isStaff),
            resolveDiamondManagerScope(domainId, this.user),
        ]);
        sendJson(this, {
            loggedIn: true,
            enabled: payload.config.enabled,
            isStaff: isUserActorStaff(this.user),
            canManage: scope.canManage,
            summary: payload.summary,
            tiers: DIAMOND_TIERS,
            games: DIAMOND_GAMES,
            bannerCategories: BANNER_CATEGORIES,
            minesMultipliers: MINES_MULTIPLIERS,
            duplicateRefund: DUPLICATE_REFUND,
            catalog: payload.catalog,
            cardDexRewards: payload.cardDexRewards,
            vouchers: payload.vouchers,
            ledger: payload.ledger,
            activeVoucherTemplates: payload.activeVoucherTemplates,
        });
    }
}

/** POST /diamond/api/box */
class DtojDiamondBoxHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await playBlindBox({
                domainId,
                uid: Number(this.user._id),
                uname: String(this.user.uname || `User#${this.user._id}`),
                count: Number(body.count ?? 1),
                preview: parseBool(body.preview),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/memory/start */
class DtojDiamondMemoryStartHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await startMemoryGame({
                domainId,
                uid: Number(this.user._id),
                preview: parseBool(body.preview),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/memory/flip */
class DtojDiamondMemoryFlipHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await flipMemoryCard({
                domainId,
                uid: Number(this.user._id),
                sessionId: clip(body.sessionId, 64),
                index: Number(body.index),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/mines/start */
class DtojDiamondMinesStartHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await startMinesGame({
                domainId,
                uid: Number(this.user._id),
                preview: parseBool(body.preview),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/mines/reveal */
class DtojDiamondMinesRevealHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await revealMinesCell({
                domainId,
                uid: Number(this.user._id),
                sessionId: clip(body.sessionId, 64),
                index: Number(body.index),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/mines/cashout */
class DtojDiamondMinesCashoutHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await cashoutMinesGame({
                domainId,
                uid: Number(this.user._id),
                sessionId: clip(body.sessionId, 64),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/game2048/start */
class DtojDiamondGame2048StartHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await start2048Game({
                domainId,
                uid: Number(this.user._id),
                preview: parseBool(body.preview),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/game2048/finish */
class DtojDiamondGame2048FinishHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await finish2048Game({
                domainId,
                uid: Number(this.user._id),
                sessionId: clip(body.sessionId, 64),
                moves: body.moves,
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/snake/start */
class DtojDiamondSnakeStartHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await startSnakeGame({
                domainId,
                uid: Number(this.user._id),
                preview: parseBool(body.preview),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/snake/finish */
class DtojDiamondSnakeFinishHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await finishSnakeGame({
                domainId,
                uid: Number(this.user._id),
                sessionId: clip(body.sessionId, 64),
                gemsEaten: Number(body.gemsEaten || 0),
                keysCollected: Number(body.keysCollected || 0),
                elapsedSec: Number(body.elapsedSec || 0),
                reason: clip(body.reason, 32),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/pathfinder/start */
class DtojDiamondPathfinderStartHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const difficulty = clip(body.difficulty, 16) === 'king' ? 'king' : 'standard';
        try {
            const result = await startPathfinderGame({
                domainId,
                uid: Number(this.user._id),
                difficulty,
                preview: parseBool(body.preview),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

/** POST /diamond/api/pathfinder/finish */
class DtojDiamondPathfinderFinishHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const result = await finishPathfinderGame({
                domainId,
                uid: Number(this.user._id),
                sessionId: clip(body.sessionId, 64),
                program: body.program,
                giveUp: parseBool(body.giveUp),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            sendGameError(this, err);
        }
    }
}

const BANNER_ASSET_MIME: Record<string, string> = {
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
};

/** GET /diamond/banner-asset/:filename — 纯离线本地 + MongoDB 持久化壁纸插画服务 */
class DtojDiamondBannerAssetHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const raw = String(this.args.filename || '').trim();
        const isThumb = String(this.request.query?.thumb || '') === '1';
        const asset = await readBannerAssetBuffer(domainId, raw, isThumb);
        if (!asset) {
            this.response.status = 404;
            this.response.body = 'Not Found';
            return;
        }
        const hasVersion = Boolean(this.request.query?.v);
        const cacheControl = hasVersion
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600';
        this.response.addHeader('ETag', asset.etag);
        this.response.addHeader('Cache-Control', cacheControl);
        const inm = String(this.request.headers?.['if-none-match'] || '').trim();
        if (inm && (inm === asset.etag || inm === `W/${asset.etag}`)) {
            this.response.status = 304;
            this.response.body = '';
            return;
        }
        this.response.type = asset.mime;
        this.response.body = asset.buf;
    }
}

/** GET /diamond/api/banners — 获取主页「换背景」弹窗壁纸列表（仅展示已上传图片） */
class DtojDiamondBannersListHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        try {
            const isStaff = isUserActorStaff(this.user);
            const state = await listUserBannersState(domainId, Number(this.user._id), isStaff, false);
            sendJson(this, { ok: true, isStaff, bannerCategories: BANNER_CATEGORIES, ...state });
        } catch (err) {
            logger.warn('diamond banners list api failed: %o', err);
            sendJson(this, { ok: false, error: 'load_failed', message: '壁纸列表加载失败，请稍后重试' }, 500);
        }
    }
}

/** POST /diamond/api/banners/equip — 免费直装、段位免解锁、或消耗紫钻永久解锁并穿戴壁纸 */
class DtojDiamondBannerEquipHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const bannerId = clip(body.bannerId ?? body.itemId, 64);
        try {
            const allowAnyOwned = isUserActorStaff(this.user);
            const result = await unlockOrEquipUserBanner(domainId, Number(this.user._id), bannerId, allowAnyOwned);
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'equip_failed';
            const msgMap: Record<string, string> = {
                invalid_banner: '无效的壁纸主题',
                series_tier_locked: '尚未达到该限定系列的段位开启门槛，继续刷题冲段位解锁吧！',
                insufficient_balance: '可用紫钻不足，去 AC 新题或完成签到攒钻吧！',
                not_owned: '暂未解锁这款壁纸',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '壁纸切换失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/banners/upload — 管理员一键上传/替换壁纸插画（MongoDB 持久化） */
class DtojDiamondBannerUploadHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!isUserActorStaff(this.user)) {
            sendJson(this, { ok: false, error: 'forbidden', message: '仅管理员或老师可上传壁纸图片' }, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const bannerId = clip(body.bannerId, 64);
        const dataUrl = String(body.dataUrl || '');
        const thumbDataUrl = typeof body.thumbDataUrl === 'string' ? body.thumbDataUrl : '';
        try {
            const banner = await saveLocalBannerImage(domainId, bannerId, dataUrl, thumbDataUrl);
            sendJson(this, { ok: true, bannerId: banner.id, imageUrl: banner.imageUrl || '', thumbUrl: banner.thumbUrl || '', banner });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'upload_failed';
            const msgMap: Record<string, string> = {
                invalid_banner: '无效的壁纸 ID',
                invalid_image_format: '仅支持 WebP / JPG / PNG 图片格式',
                image_too_large: '图片体积过大（请控制在 6MB 以内）',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '上传失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/banners/create — 管理员动态新增自定义壁纸 */
class DtojDiamondBannerCreateHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!isUserActorStaff(this.user)) {
            sendJson(this, { ok: false, error: 'forbidden', message: '仅管理员或老师可新增壁纸' }, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const banner = await createCustomBanner(domainId, {
                name: clip(body.name, 28),
                category: clip(body.category, 16),
                rarity: clip(body.rarity, 8),
                unlockType: clip(body.unlockType, 16),
                price: Number(body.price || 0),
                minTier: clip(body.minTier, 16),
                tone: clip(body.tone, 12),
                description: clip(body.description, 80),
                dataUrl: String(body.dataUrl || ''),
                thumbDataUrl: typeof body.thumbDataUrl === 'string' ? body.thumbDataUrl : '',
            });
            sendJson(this, { ok: true, banner });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'create_failed';
            const msgMap: Record<string, string> = {
                name_required: '请填写壁纸名称',
                invalid_image_format: '请选择有效的 WebP / JPG / PNG 图片',
                image_too_large: '图片体积过大（请控制在 6MB 以内）',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '新增壁纸失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/banners/update — 管理员编辑任意壁纸配置（内置/自定义均支持，含隐藏与恢复默认） */
class DtojDiamondBannerUpdateHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!isUserActorStaff(this.user)) {
            sendJson(this, { ok: false, error: 'forbidden', message: '仅管理员或老师可编辑壁纸配置' }, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const bannerId = clip(body.bannerId, 64);
        try {
            const banner = await updateBannerConfig(domainId, bannerId, {
                name: clip(body.name, 28),
                category: clip(body.category, 16),
                rarity: clip(body.rarity, 8),
                unlockType: clip(body.unlockType, 16),
                price: Number(body.price || 0),
                minTier: clip(body.minTier, 16),
                tone: clip(body.tone, 12),
                description: clip(body.description, 80),
                hidden: parseBool(body.hidden),
                dataUrl: typeof body.dataUrl === 'string' ? body.dataUrl : '',
                thumbDataUrl: typeof body.thumbDataUrl === 'string' ? body.thumbDataUrl : '',
                resetDefault: parseBool(body.resetDefault),
            });
            sendJson(this, { ok: true, banner });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'update_failed';
            const msgMap: Record<string, string> = {
                invalid_banner: '无效的壁纸 ID',
                name_required: '请填写壁纸名称',
                cannot_reset_custom: '仅内置壁纸支持恢复默认配置',
                invalid_image_format: '请选择有效的 WebP / JPG / PNG 图片',
                image_too_large: '图片体积过大（请控制在 6MB 以内）',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '保存配置失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/banners/delete-image — 管理员清空内置壁纸图片或删除自定义壁纸 */
class DtojDiamondBannerDeleteImageHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!isUserActorStaff(this.user)) {
            sendJson(this, { ok: false, error: 'forbidden', message: '仅管理员或老师可删除壁纸图片' }, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const bannerId = clip(body.bannerId, 64);
        const deleteBanner = parseBool(body.deleteBanner);
        try {
            const deleted = await deleteLocalBannerImage(domainId, bannerId, deleteBanner);
            sendJson(this, { ok: true, bannerId, deleted, deleteBanner });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'delete_failed';
            sendJson(this, { ok: false, error: code, message: '删除失败，请稍后重试' }, 400);
        }
    }
}

/** GET /diamond/card-asset/:filename — 闪卡高清卡面服务（MongoDB + 本地磁盘 + 内存 LRU + ETag） */
class DtojDiamondCardAssetHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const raw = String(this.args.filename || '').trim();
        const isThumb = String(this.request.query?.thumb || '') === '1';
        const asset = await readCardAssetBuffer(domainId, raw, isThumb);
        if (!asset) {
            this.response.status = 404;
            this.response.body = 'Not Found';
            return;
        }
        const hasVersion = Boolean(this.request.query?.v);
        const cacheControl = hasVersion
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600';
        this.response.addHeader('ETag', asset.etag);
        this.response.addHeader('Cache-Control', cacheControl);
        const inm = String(this.request.headers?.['if-none-match'] || '').trim();
        if (inm && (inm === asset.etag || inm === `W/${asset.etag}`)) {
            this.response.status = 304;
            this.response.body = '';
            return;
        }
        this.response.type = asset.mime;
        this.response.body = asset.buf;
    }
}

/** POST /diamond/api/cards/upload — 管理员上传单张闪卡高清卡面 */
class DtojDiamondCardUploadHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!isUserActorStaff(this.user)) {
            sendJson(this, { ok: false, error: 'forbidden', message: '仅管理员或老师可上传闪卡卡面' }, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const cardId = clip(body.cardId, 64);
        const dataUrl = String(body.dataUrl || '');
        const thumbDataUrl = typeof body.thumbDataUrl === 'string' ? body.thumbDataUrl : '';
        try {
            const saved = await saveLocalCardImage(domainId, cardId, dataUrl, thumbDataUrl);
            sendJson(this, { ok: true, ...saved });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'upload_failed';
            const msgMap: Record<string, string> = {
                invalid_card: '无效的闪卡 ID',
                invalid_image_format: '请选择有效的 WebP / JPG / PNG 图片',
                image_too_large: '图片体积过大（请控制在 6MB 以内）',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '上传失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/cards/delete-image — 管理员清空闪卡高清卡面（回退矢量图） */
class DtojDiamondCardDeleteImageHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!isUserActorStaff(this.user)) {
            sendJson(this, { ok: false, error: 'forbidden', message: '仅管理员或老师可删除闪卡卡面' }, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const cardId = clip(body.cardId, 64);
        try {
            await deleteLocalCardImage(domainId, cardId);
            sendJson(this, { ok: true, cardId });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'delete_failed';
            sendJson(this, { ok: false, error: code, message: '删除失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/equip */
class DtojDiamondEquipHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const kind = clip(body.kind, 16);
        const itemId = clip(body.itemId, 64);
        if (kind === 'banner') {
            try {
                const allowAnyOwned = isUserActorStaff(this.user);
                const result = await unlockOrEquipUserBanner(domainId, Number(this.user._id), itemId, allowAnyOwned);
                sendJson(this, { ok: true, ...result });
            } catch (err) {
                const code = err instanceof Error ? err.message : 'equip_failed';
                const msgMap: Record<string, string> = {
                    invalid_banner: '无效的壁纸主题',
                    series_tier_locked: '尚未达到该限定系列的段位开启门槛，继续刷题冲段位解锁吧！',
                    insufficient_balance: '可用紫钻不足，去 AC 新题或完成签到攒钻吧！',
                    not_owned: '暂未解锁这款壁纸',
                };
                sendJson(this, { ok: false, error: code, message: msgMap[code] || '壁纸切换失败' }, 400);
            }
            return;
        }
        if (kind !== 'frame' && kind !== 'title' && kind !== 'card') {
            sendJson(this, { ok: false, error: 'invalid_kind', message: '装扮类型无效' }, 400);
            return;
        }
        try {
            const allowAnyOwned = isUserActorStaff(this.user);
            const result = await equipUserCosmetic(domainId, Number(this.user._id), kind, itemId, allowAnyOwned);
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'equip_failed';
            const msgMap: Record<string, string> = {
                not_owned: kind === 'card' ? '你还没有点亮这张闪卡哦' : '你还没有获得这件装扮哦',
                card_rarity_too_low: '仅 SR 或 SSR 稀有度闪卡可设为本命展示卡',
            };
            sendJson(this, { ok: false, error: msg, message: msgMap[msg] || '切换失败，请稍后重试' }, 400);
        }
    }
}

/** POST /diamond/api/claim-milestone */
class DtojDiamondClaimMilestoneHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const milestoneId = clip(body.milestoneId, 20);
        try {
            const result = await claimMonthlyMilestone(domainId, Number(this.user._id), milestoneId);
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'claim_failed';
            const msgMap: Record<string, string> = {
                invalid_milestone: '无效的里程碑宝箱',
                milestone_not_reached: '本月段位分尚未达到该宝箱门槛',
                milestone_already_claimed: '这个里程碑宝箱本月已经领过啦',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '领取失败' }, 400);
        }
    }
}

/** POST /diamond/api/claim-card-reward — 领取闪卡系列羁绊紫钻或神秘商店实物领奖资格 */
class DtojDiamondClaimCardRewardHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const rewardId = clip(body.rewardId, 48);
        try {
            const result = await claimCardDexReward({
                domainId,
                uid: Number(this.user._id),
                uname: String(this.user.uname || `User#${this.user._id}`),
                rewardId,
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'claim_failed';
            const msgMap: Record<string, string> = {
                invalid_card_reward: '无效的闪卡图鉴奖励',
                card_reward_not_reached: '尚未达到对应闪卡收集数量',
                card_reward_already_claimed: '该闪卡奖励已经领取过了',
                card_shop_disabled: '管理员暂未开启闪卡兑换神秘商店礼物',
                staff_cannot_claim_shop: '教职账号不参与实物奖品申领，仅可预览图鉴',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '领取失败' }, 400);
        }
    }
}

/** POST /diamond/api/reset-card-cycle — 集齐 26 张且过冷却期后归档荣誉开启新一轮集卡 */
class DtojDiamondResetCardCycleHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        try {
            const result = await resetCardDexCycle({
                domainId,
                uid: Number(this.user._id),
                isStaff: isUserActorStaff(this.user),
            });
            sendJson(this, { ok: true, ...result });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'reset_failed';
            if (code.startsWith('cycle_cooldown:')) {
                const days = code.split(':')[1] || '?';
                sendJson(this, { ok: false, error: 'cycle_cooldown', message: `距离开启新一轮还需冷却 ${days} 天` }, 400);
                return;
            }
            const msgMap: Record<string, string> = {
                staff_cannot_reset_cycle: '教职账号为全览模式，无需轮回重置',
                cycle_cards_incomplete: '需先集齐全部 26 张闪卡才能归档开启新一轮',
                cycle_rewards_unclaimed: '请先领取本轮已解锁的神秘商店礼物后再开启新一轮',
            };
            sendJson(this, { ok: false, error: code, message: msgMap[code] || '开启新一轮失败' }, 400);
        }
    }
}

/** POST /diamond/api/voucher/redeem */
class DtojDiamondVoucherRedeemHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const body = (this.request.body || {}) as Record<string, unknown>;
        const userVoucherId = clip(body.userVoucherId, 64);
        const note = clip(body.note, 200);
        try {
            const updated = await requestVoucherRedeem(domainId, Number(this.user._id), userVoucherId, note);
            sendJson(this, {
                ok: true,
                voucher: {
                    _id: updated._id.toHexString(),
                    status: updated.status,
                    statusLabel: VOUCHER_STATUS_LABELS[updated.status] || updated.status,
                    studentNote: updated.studentNote,
                    requestedAtText: formatDateTimeCN(updated.requestedAt),
                },
            });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'redeem_failed';
            sendJson(this, { ok: false, error: code, message: '该特权券当前不可提交申请' }, 400);
        }
    }
}

/** GET /diamond/manage — 管理员与管组老师管理台 */
class DtojDiamondManageHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const scope = await resolveDiamondManagerScope(domainId, this.user);
        if (!scope.canManage) {
            throw new ForbiddenError('仅管理员或负责小组的老师可访问紫钻管理台');
        }

        const now = new Date();
        const [config, overview, shopTiers] = await Promise.all([
            loadDiamondConfig(domainId),
            getDiamondManageOverview(domainId, scope, now),
            loadAvailableShopTiers(domainId),
        ]);

        const nowMs = now.getTime();
        const globalFocusActive = isFocusLockActive(config.globalFocusLock, nowMs);
        const managedGroups = scope.managedGroups.map((g) => {
            const lock = config.groupFocusLocks[g.name];
            const active = isFocusLockActive(lock, nowMs);
            return {
                name: g.name,
                memberCount: g.uids.length,
                lockActive: active,
                lockReason: active ? (lock.reason || '') : '',
                lockUntilText: active ? (lock.until ? formatDateTimeCN(lock.until) : '手动解锁') : '',
                lockUpdatedBy: active ? (lock.updatedByName || '') : '',
            };
        });

        const query = (this.request.query || {}) as Record<string, unknown>;
        const okKey = clip(query.ok, 40);
        const errKey = clip(query.err, 40);
        const seasonKey = getSeasonKey(now);

        const bonusEventStatus = evaluateBonusEvent(config, nowMs);
        const bonusEventForm = {
            ...config.bonusEvent,
            startAtInput: formatDateTimeInputCN(config.bonusEvent.startAt),
            endAtInput: formatDateTimeInputCN(config.bonusEvent.endAt),
            dailyFirstAcLimitOverrideStr: config.bonusEvent.dailyFirstAcLimitOverride !== null
                ? String(config.bonusEvent.dailyFirstAcLimitOverride)
                : '',
        };

        const siteNotices = (await loadSiteNotices(domainId).catch(() => [])).map((n) => ({
            ...n,
            startAtInput: n.startAt ? formatDateTimeInputCN(n.startAt) : '',
            endAtInput: n.endAt ? formatDateTimeInputCN(n.endAt) : '',
        }));

        const urls = {
            hall: this.url('dtoj_diamond'),
            manage: this.url('dtoj_diamond_manage'),
            leaderboard: this.url('dtoj_diamond_manage_leaderboard'),
            saveConfig: this.url('dtoj_diamond_manage_config'),
            saveBonusEvent: this.url('dtoj_diamond_manage_bonus_event'),
            saveSiteNotices: this.url('dtoj_diamond_manage_notices'),
            saveFocus: this.url('dtoj_diamond_manage_focus'),
            adjust: this.url('dtoj_diamond_manage_adjust'),
            voucherTemplate: this.url('dtoj_diamond_manage_voucher_template'),
            voucherFulfill: this.url('dtoj_diamond_manage_voucher_fulfill'),
        };

        this.view('dtoj_diamond_manage', {
            pageName: 'dtoj_diamond_manage',
            isAdmin: scope.isAdmin,
            isAllGroupManager: scope.isAllGroupManager,
            diamondSvgIcon: DIAMOND_SVG_ICON,
            diamondDecorationCss: DIAMOND_DECORATION_CSS,
            seasonKey,
            seasonLabel: getSeasonLabel(seasonKey),
            config: {
                ...config,
                critPercent: Math.round(config.critRate * 100),
                globalFocusActive,
                globalFocusUntilText: globalFocusActive
                    ? (config.globalFocusLock.until ? formatDateTimeCN(config.globalFocusLock.until) : '手动解锁')
                    : '',
            },
            bonusEventStatus,
            bonusEventForm,
            siteNotices,
            siteNoticesJson: JSON.stringify(siteNotices).replace(/</g, '\\u003c'),
            managedGroups,
            shopTiers,
            overview,
            urls,
            flashSuccess: MANAGE_FLASH_OK[okKey] || '',
            flashError: MANAGE_FLASH_ERR[errKey] || '',
        });
    }
}

function respondManage(handler: DtojPageHandler, ok: boolean, code: string, data: Record<string, unknown> = {}, status = 200) {
    if (wantsJson(handler)) {
        sendJson(handler, ok ? { ok: true, code, ...data } : { ok: false, error: code, message: MANAGE_FLASH_ERR[code] || code, ...data }, ok ? 200 : status);
        return;
    }
    const manageUrl = handler.url('dtoj_diamond_manage');
    handler.response.redirect = ok
        ? `${manageUrl}?ok=${encodeURIComponent(code)}`
        : `${manageUrl}?err=${encodeURIComponent(code)}`;
}

/** GET /diamond/manage/leaderboard — 管理员 / 带班老师实时学生紫钻排行榜与经济仪表盘 */
class DtojDiamondManageLeaderboardHandler extends DtojPageHandler {
    async get() {
        const domainId = String(this.args.domainId || 'system');
        const scope = await resolveDiamondManagerScope(domainId, this.user);
        if (!scope.canManage) {
            sendJson(this, { ok: false, message: '无权限访问紫钻实时排行榜' }, 403);
            return;
        }
        try {
            const query = (this.request.query || {}) as Record<string, unknown>;
            const data = await getDiamondManageLeaderboard(domainId, scope, {
                sort: clip(query.sort, 24),
                tab: clip(query.tab, 16),
                group: clip(query.group, 64),
                q: clip(query.q, 64),
                page: Number(query.page) || 1,
                limit: Number(query.limit) || 20,
            });
            sendJson(this, { ok: true, ...data });
        } catch (err) {
            logger.warn('diamond manage leaderboard api failed: %o', err);
            sendJson(this, { ok: false, message: '实时排行榜加载失败，请稍后重试' }, 500);
        }
    }
}

/** POST /diamond/manage/config — 仅管理员：全局掉落区间、暴击率、每日游玩上限、总开关 */
class DtojDiamondManageConfigHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        try {
            const critRateRaw = body.critPercent !== undefined && body.critPercent !== ''
                ? Number(body.critPercent) / 100
                : Number(body.critRate ?? 0.1);
            const parseOptInt = (val: unknown, fallback: number) => (
                val !== undefined && val !== null && val !== '' ? Math.floor(Number(val)) : fallback
            );
            const updated = await saveDiamondConfig(domainId, {
                enabled: body.enabled === undefined ? true : parseBool(body.enabled),
                dailyGameLimit: parseOptInt(body.dailyGameLimit, 6),
                dailyFirstAcLimit: parseOptInt(body.dailyFirstAcLimit, 15),
                critRate: Number.isFinite(critRateRaw) ? critRateRaw : 0.1,
                dropRanges: {
                    basic: { min: Number(body.basicMin ?? 5), max: Number(body.basicMax ?? 10) },
                    medium: { min: Number(body.mediumMin ?? 7), max: Number(body.mediumMax ?? 13) },
                    hard: { min: Number(body.hardMin ?? 9), max: Number(body.hardMax ?? 16) },
                },
                boxConfig: {
                    rPityThreshold: parseOptInt(body.boxRPityThreshold, 10),
                    ssrPityThreshold: parseOptInt(body.boxSsrPityThreshold, 80),
                    ssrRateBase: Number(body.boxSsrRateBase ?? 1.5),
                    ssrRateDiamond: Number(body.boxSsrRateDiamond ?? 2.5),
                    ssrRateStar: Number(body.boxSsrRateStar ?? 3.5),
                    ssrRateKing: Number(body.boxSsrRateKing ?? 4.0),
                },
                cardShopLink: {
                    enabled: body.cardShopEnabled === undefined ? true : parseBool(body.cardShopEnabled),
                    tier18Id: clip(body.cardShopTier18, 40) || 'tier-card-18',
                    tier26Id: clip(body.cardShopTier26, 40) || 'tier-card-26',
                    cycleCooldownDays: parseOptInt(body.cardCycleCooldownDays, 150),
                },
                studyRewards: {
                    checkinGreatBase: parseOptInt(body.studyCheckinGreatBase, 2),
                    checkinNormalBase: parseOptInt(body.studyCheckinNormalBase, 1),
                    checkinGoodAcBonus: parseOptInt(body.studyCheckinGoodAcBonus, 2),
                    checkinBadAcBonus: parseOptInt(body.studyCheckinBadAcBonus, 4),
                    streakWeek1: parseOptInt(body.studyStreakWeek1, 6),
                    streakWeek2to3: parseOptInt(body.studyStreakWeek2to3, 10),
                    streakWeek4to7: parseOptInt(body.studyStreakWeek4to7, 15),
                    streakWeek8Plus: parseOptInt(body.studyStreakWeek8Plus, 20),
                    weeklyQuestReward: parseOptInt(body.studyWeeklyQuestReward, 35),
                },
            });
            respondManage(this, true, 'config_saved', { config: updated });
        } catch (err) {
            logger.warn('manage config save failed: %o', err);
            respondManage(this, false, 'invalid_params', {}, 400);
        }
    }
}

/** POST /diamond/manage/bonus-event — 仅管理员：节假日限时双倍活动配置与一键停止 */
class DtojDiamondManageBonusEventHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const action = clip(body.action, 16) === 'stop' ? 'stop' : 'save';
        try {
            const rawCapOverride = body.dailyFirstAcLimitOverride;
            const capOverride = (rawCapOverride === undefined || rawCapOverride === null || String(rawCapOverride).trim() === '')
                ? null
                : Math.floor(Number(rawCapOverride));
            const updated = await saveDiamondBonusEvent(domainId, {
                action,
                title: clip(body.title, 40),
                subtitle: clip(body.subtitle, 80),
                enabled: body.enabled === undefined ? true : parseBool(body.enabled),
                startAt: body.startAt,
                endAt: body.endAt,
                preheatHours: body.preheatHours !== undefined && body.preheatHours !== '' ? Math.floor(Number(body.preheatHours)) : 24,
                dropMultiplier: body.dropMultiplier !== undefined && body.dropMultiplier !== '' ? Number(body.dropMultiplier) : 2,
                basicDropMultiplier: body.basicDropMultiplier !== undefined && body.basicDropMultiplier !== '' ? Number(body.basicDropMultiplier) : undefined,
                critMultiplier: body.critMultiplier !== undefined && body.critMultiplier !== '' ? Number(body.critMultiplier) : 2,
                dailyFirstAcLimitOverride: capOverride,
                actorUid: Number(this.user._id),
                actorName: String(this.user.uname || `User#${this.user._id}`),
            });
            respondManage(
                this,
                true,
                action === 'stop' ? 'bonus_event_stopped' : 'bonus_event_saved',
                { bonusEvent: updated.bonusEvent, status: evaluateBonusEvent(updated) },
            );
        } catch (err) {
            const code = err instanceof Error ? err.message : 'invalid_params';
            logger.warn('manage bonus event save failed: %o', err);
            respondManage(this, false, code, {}, 400);
        }
    }
}

/** POST /diamond/manage/notices — 管理员配置全站顶部滚动通告 */
class DtojDiamondManageNoticesHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const scope = await resolveDiamondManagerScope(domainId, this.user);
        if (!scope.isAdmin) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        let rawNotices: unknown = body.notices;
        if (typeof rawNotices === 'string') {
            try {
                rawNotices = JSON.parse(rawNotices);
            } catch {
                rawNotices = [];
            }
        }
        try {
            const saved = await saveSiteNotices(domainId, rawNotices);
            respondManage(this, true, 'site_notices_saved', {
                siteNotices: saved,
                activeCount: getActiveSiteNotices(saved).length,
            });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'invalid_params';
            logger.warn('manage site notices save failed: %o', err);
            respondManage(this, false, code, {}, 400);
        }
    }
}

/** POST /diamond/manage/focus — 上课专注锁（管理员支持全站或任意组，老师仅限本组） */
class DtojDiamondManageFocusHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const scope = await resolveDiamondManagerScope(domainId, this.user);
        if (!scope.canManage) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const targetScope = clip(body.scope, 16) === 'global' ? 'global' : 'group';
        const groupName = clip(body.groupName, 120);
        const enabled = parseBool(body.enabled);
        const durationHours = Number(body.durationHours ?? 0);
        const reason = clip(body.reason, 120);

        if (targetScope === 'global' && !scope.isAdmin) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        if (targetScope === 'group') {
            if (!groupName || !scope.managedGroupNames.includes(groupName)) {
                respondManage(this, false, 'forbidden_group', {}, 403);
                return;
            }
        }

        try {
            const config = await setDiamondFocusLock(domainId, {
                scope: targetScope,
                groupName,
                enabled,
                durationHours,
                reason,
                actorUid: Number(this.user._id),
                actorName: String(this.user.uname || `User#${this.user._id}`),
            });
            respondManage(this, true, 'focus_saved', {
                globalFocusLock: config.globalFocusLock,
                groupFocusLocks: config.groupFocusLocks,
            });
        } catch (err) {
            logger.warn('manage focus lock failed: %o', err);
            respondManage(this, false, 'action_failed', {}, 400);
        }
    }
}

/** POST /diamond/manage/adjust — 老师/管理员人工发钻/扣钻（老师仅限本组学生） */
class DtojDiamondManageAdjustHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const scope = await resolveDiamondManagerScope(domainId, this.user);
        if (!scope.canManage) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const targetUid = Math.floor(Number(body.uid ?? body.targetUid));
        const deltaBalance = Math.trunc(Number(body.delta ?? body.deltaBalance));
        const includeSeasonPoints = parseBool(body.includeSeasonPoints);
        const reason = clip(body.reason, 160);

        if (!Number.isSafeInteger(targetUid) || targetUid <= 1 || !Number.isSafeInteger(deltaBalance) || deltaBalance === 0) {
            respondManage(this, false, 'invalid_params', {}, 400);
            return;
        }
        if (!reason) {
            respondManage(this, false, 'reason_required', {}, 400);
            return;
        }

        try {
            const result = await adjustUserDiamonds({
                domainId,
                targetUid,
                deltaBalance,
                includeSeasonPoints,
                reason,
                actorUid: Number(this.user._id),
                actorName: String(this.user.uname || `User#${this.user._id}`),
                allowedUids: scope.managedStudentUids,
            });
            respondManage(this, true, 'adjusted', { result });
        } catch (err) {
            const code = err instanceof Error ? err.message : 'action_failed';
            const status = code === 'forbidden_student_scope' ? 403 : 400;
            respondManage(this, false, code, {}, status);
        }
    }
}

/** POST /diamond/manage/voucher-template — 仅管理员：新增/编辑/启停/删除课堂特权券模板 */
class DtojDiamondManageVoucherTemplateHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        if (!this.user.hasPerm(PERM.PERM_EDIT_DOMAIN)) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const rawAction = clip(body.action, 20);
        const action = rawAction === 'delete' ? 'delete' : (rawAction === 'toggle' ? 'toggle' : 'save');
        const rawRarity = clip(body.rarity, 8);
        const rarity: ItemRarity = (rawRarity === 'N' || rawRarity === 'R' || rawRarity === 'SR' || rawRarity === 'SSR')
            ? rawRarity
            : 'R';
        const rawStock = String(body.stock ?? '').trim();
        const stock = rawStock === '' ? -1 : Math.floor(Number(rawStock));

        try {
            const config = await saveVoucherTemplate(domainId, {
                action,
                id: clip(body.id, 40),
                title: clip(body.title, 48),
                description: clip(body.description, 200),
                rarity,
                enabled: body.enabled === undefined ? true : parseBool(body.enabled),
                stock: Number.isFinite(stock) ? stock : -1,
                dropWeight: Math.floor(Number(body.dropWeight ?? 10)),
            });
            const okCode = action === 'delete'
                ? 'template_deleted'
                : (action === 'toggle' ? 'template_toggled' : 'template_saved');
            respondManage(this, true, okCode, { voucherTemplates: config.voucherTemplates });
        } catch (err) {
            logger.warn('manage voucher template failed: %o', err);
            respondManage(this, false, 'invalid_params', {}, 400);
        }
    }
}

/** POST /diamond/manage/voucher-fulfill — 老师/管理员核销或驳回学生特权券申领 */
class DtojDiamondManageVoucherFulfillHandler extends DtojPageHandler {
    async post() {
        const domainId = String(this.args.domainId || 'system');
        const scope = await resolveDiamondManagerScope(domainId, this.user);
        if (!scope.canManage) {
            respondManage(this, false, 'forbidden', {}, 403);
            return;
        }
        const body = (this.request.body || {}) as Record<string, unknown>;
        const userVoucherId = clip(body.userVoucherId, 64);
        const rawAction = clip(body.action, 16);
        const action: 'fulfill' | 'reject' = rawAction === 'reject' ? 'reject' : 'fulfill';
        const staffNote = clip(body.staffNote, 200);

        if (!userVoucherId) {
            respondManage(this, false, 'invalid_params', {}, 400);
            return;
        }

        try {
            const updated = await fulfillUserVoucher({
                domainId,
                userVoucherId,
                action,
                staffUid: Number(this.user._id),
                staffName: String(this.user.uname || `User#${this.user._id}`),
                staffNote,
                allowedUids: scope.managedStudentUids,
            });
            respondManage(
                this,
                true,
                action === 'fulfill' ? 'voucher_fulfilled' : 'voucher_rejected',
                {
                    voucher: {
                        _id: updated._id.toHexString(),
                        status: updated.status,
                        staffNote: updated.staffNote,
                    },
                },
            );
        } catch (err) {
            const code = err instanceof Error ? err.message : 'action_failed';
            const status = code === 'forbidden_student_scope' ? 403 : 400;
            respondManage(this, false, code, {}, status);
        }
    }
}

const titles = {
    dtoj_diamond: '紫钻升级之路',
    dtoj_diamond_manage: '紫钻管理台',
};

export async function apply(ctx: Context) {
    ensureDiamondIndexes().catch((err) => {
        logger.error('ensureDiamondIndexes on startup failed: %o', err);
    });

    // 页面路由
    ctx.Route('dtoj_diamond', '/diamond', DtojDiamondHallHandler);
    ctx.Route('dtoj_diamond_manage', '/diamond/manage', DtojDiamondManageHandler, PRIV.PRIV_USER_PROFILE);

    // 读取 API
    ctx.Route('dtoj_diamond_nav', '/diamond/api/nav', DtojDiamondNavHandler);
    ctx.Route('dtoj_diamond_record_drop', '/diamond/api/record-drop', DtojDiamondRecordDropHandler);
    ctx.Route('dtoj_diamond_summary', '/diamond/api/summary', DtojDiamondSummaryHandler);

    // 游戏与学生操作 API（独立子路径，避免 Hydro operation 路由分发陷阱）
    ctx.Route('dtoj_diamond_api_box', '/diamond/api/box', DtojDiamondBoxHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_memory_start', '/diamond/api/memory/start', DtojDiamondMemoryStartHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_memory_flip', '/diamond/api/memory/flip', DtojDiamondMemoryFlipHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_mines_start', '/diamond/api/mines/start', DtojDiamondMinesStartHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_mines_reveal', '/diamond/api/mines/reveal', DtojDiamondMinesRevealHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_mines_cashout', '/diamond/api/mines/cashout', DtojDiamondMinesCashoutHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_game2048_start', '/diamond/api/game2048/start', DtojDiamondGame2048StartHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_game2048_finish', '/diamond/api/game2048/finish', DtojDiamondGame2048FinishHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_snake_start', '/diamond/api/snake/start', DtojDiamondSnakeStartHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_snake_finish', '/diamond/api/snake/finish', DtojDiamondSnakeFinishHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_pathfinder_start', '/diamond/api/pathfinder/start', DtojDiamondPathfinderStartHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_pathfinder_finish', '/diamond/api/pathfinder/finish', DtojDiamondPathfinderFinishHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_banner_asset', '/diamond/banner-asset/:filename', DtojDiamondBannerAssetHandler);
    ctx.Route('dtoj_diamond_api_banners', '/diamond/api/banners', DtojDiamondBannersListHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_banners_equip', '/diamond/api/banners/equip', DtojDiamondBannerEquipHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_banners_upload', '/diamond/api/banners/upload', DtojDiamondBannerUploadHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_banners_create', '/diamond/api/banners/create', DtojDiamondBannerCreateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_banners_update', '/diamond/api/banners/update', DtojDiamondBannerUpdateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_banners_delete_image', '/diamond/api/banners/delete-image', DtojDiamondBannerDeleteImageHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_card_asset', '/diamond/card-asset/:filename', DtojDiamondCardAssetHandler);
    ctx.Route('dtoj_diamond_api_cards_upload', '/diamond/api/cards/upload', DtojDiamondCardUploadHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_cards_delete_image', '/diamond/api/cards/delete-image', DtojDiamondCardDeleteImageHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_equip', '/diamond/api/equip', DtojDiamondEquipHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_claim_milestone', '/diamond/api/claim-milestone', DtojDiamondClaimMilestoneHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_claim_card_reward', '/diamond/api/claim-card-reward', DtojDiamondClaimCardRewardHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_reset_card_cycle', '/diamond/api/reset-card-cycle', DtojDiamondResetCardCycleHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_api_voucher_redeem', '/diamond/api/voucher/redeem', DtojDiamondVoucherRedeemHandler, PRIV.PRIV_USER_PROFILE);

    // 管理台实时榜单 & 写操作 API（全部使用清晰独立子路径）
    ctx.Route('dtoj_diamond_manage_leaderboard', '/diamond/manage/leaderboard', DtojDiamondManageLeaderboardHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_config', '/diamond/manage/config', DtojDiamondManageConfigHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_bonus_event', '/diamond/manage/bonus-event', DtojDiamondManageBonusEventHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_notices', '/diamond/manage/notices', DtojDiamondManageNoticesHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_focus', '/diamond/manage/focus', DtojDiamondManageFocusHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_adjust', '/diamond/manage/adjust', DtojDiamondManageAdjustHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_voucher_template', '/diamond/manage/voucher-template', DtojDiamondManageVoucherTemplateHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_diamond_manage_voucher_fulfill', '/diamond/manage/voucher-fulfill', DtojDiamondManageVoucherFulfillHandler, PRIV.PRIV_USER_PROFILE);

    // 监听评测完成事件：编程题 AC / 客观题满分触发首次 AC 掉钻；d3+ 编程题首次达 >=50 分触发挑战破冰紫钻
    ctx.on('record/judge', async (rdoc, _updated, pdoc, callback: any) => {
        try {
            if (!rdoc) return;
            const isAccepted = rdoc.status === STATUS.STATUS_ACCEPTED;
            const score = Number(rdoc.score) || 0;
            if (!isAccepted && score < 50) return;
            if (callback?.meta?.rejudge) return;
            if (
                isPretestOrGenerateContest(rdoc.contest)
                || (rdoc.contest && (RecordModel.RECORD_PRETEST.equals(rdoc.contest) || RecordModel.RECORD_GENERATE.equals(rdoc.contest)))
            ) {
                return;
            }
            if (!rdoc.uid || !rdoc.pid) return;

            const problemDoc = pdoc || await ProblemModel.get(rdoc.domainId, rdoc.pid, undefined, true);
            if (!problemDoc || problemDoc.owner === rdoc.uid) return;

            const objInfo = parseObjectiveConfigLite(problemDoc.config);
            const source = isScratchProblemLike(problemDoc)
                ? 'scratch'
                : (objInfo.isObjective ? 'objective' : 'code');

            if (isAccepted) {
                await awardFirstAcDiamond({
                    domainId: rdoc.domainId,
                    uid: rdoc.uid,
                    pid: rdoc.pid,
                    source,
                    rid: rdoc._id,
                    pdoc: problemDoc,
                    questionCount: objInfo.isObjective ? objInfo.questionCount : undefined,
                });
            } else if (!objInfo.isObjective && score >= 50) {
                await awardPartialChallengeDiamond({
                    domainId: rdoc.domainId,
                    uid: rdoc.uid,
                    pid: rdoc.pid,
                    source,
                    rid: rdoc._id,
                    pdoc: problemDoc,
                    score,
                });
            }
        } catch (err) {
            logger.error('record/judge diamond drop failed: %o', err);
        }
    });

    // 跨月自动赛季结算 + 季度荣誉定时巡检
    registerDiamondSeasonJob(ctx);

    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
