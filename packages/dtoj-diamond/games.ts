import { randomInt } from 'node:crypto';
import { db, ObjectId } from 'hydrooj';
import {
    DIAMOND_ALL_ITEMS,
    DIAMOND_CARDS,
    getCardById,
    type DiamondCatalogItem,
} from './catalog';
import {
    applyMemoryFlip,
    applyMinesReveal,
    BOX_FIVE_COST,
    BOX_PITY_THRESHOLD,
    BOX_SINGLE_COST,
    calcMinesPotentialReward,
    DIAMOND_TIER_MAP,
    evaluateFocusLock,
    evaluateMemoryGrade,
    getBoxRarityWeights,
    getDayKey,
    getGameMeta,
    getMinesMultiplier,
    getTierByPoints,
    isTierAtLeast,
    MEMORY_GRID_SIZE,
    MEMORY_PAIR_COUNT,
    MEMORY_TICKET_COST,
    MINES_BOMB_CONSOLATION,
    MINES_BOMB_COUNT,
    MINES_GRID_SIZE,
    MINES_MULTIPLIERS,
    MINES_TICKET_COST,
    RARITY_LABELS,
    RARITY_ORDER,
    rollWeightedRarity,
    type DiamondConfig,
    type DiamondGameId,
    type DiamondTierId,
    type DiamondVoucherTemplate,
    type ItemRarity,
    type MemoryDeckTile,
    type MemoryGameState,
    type MemoryGrade,
    type MinesGameState,
    type TierSnapshot,
} from './rules';
import {
    clampAndValidateSnakeReport,
    evaluate2048Reward,
    evaluatePathfinderReward,
    evaluateSnakeReward,
    GAME2048_DURATION_SEC,
    GAME2048_MAX_MOVES,
    GAME2048_TICKET_COST,
    init2048Board,
    PATHFINDER_LEVELS,
    PATHFINDER_MAX_BLOCKS,
    PATHFINDER_TICKET_COST,
    replay2048Game,
    simulatePathfinderProgram,
    SNAKE_DURATION_SEC,
    SNAKE_MAPS,
    SNAKE_TICKET_COST,
    type Dir2048,
    type PathfinderBlock,
    type PathfinderLevelDef,
} from './phase2Rules';
import {
    appendLedger,
    DIAMOND_ACCOUNT_COLL,
    DIAMOND_GAME_SESSIONS_COLL,
    ensureDiamondIndexes,
    getOrCreateAccount,
    getUserGroupNames,
    grantCatalogItem,
    issueUserVoucher,
    listCardImageUrlsForDomain,
    listUserInventory,
    loadDiamondConfig,
    tryClaimVoucherTemplateStock,
    type DiamondAccountDoc,
    type DiamondGameSessionDoc,
} from './store';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class DiamondGameError extends Error {
    code: string;
    status: number;
    extra?: Record<string, unknown>;

    constructor(code: string, status: number, message: string, extra?: Record<string, unknown>) {
        super(message);
        this.name = 'DiamondGameError';
        this.code = code;
        this.status = status;
        this.extra = extra;
    }
}

function cryptoRng(): number {
    return randomInt(0, 1_000_000) / 1_000_000;
}

function shuffleInPlace<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = randomInt(0, i + 1);
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr;
}

interface GameTicketChargeResult {
    preview: boolean;
    account: DiamondAccountDoc;
    config: DiamondConfig;
    tier: TierSnapshot;
    dailyPlayCount: number;
    dailyGameLimit: number;
}

/**
 * 统一游玩前置校验 + 原子扣费与每日局数计数。
 * 教研试玩模式（preview: true）仅教职人员可用，不扣钻、不计入每日次数、不写入真实奖励。
 */
async function chargeGameTicket(input: {
    domainId: string;
    uid: number;
    gameId: DiamondGameId;
    cost: number;
    ticketTitle: string;
    preview: boolean;
    isStaff: boolean;
    now?: Date;
}): Promise<GameTicketChargeResult> {
    await ensureDiamondIndexes();
    const { domainId, uid, gameId, cost, preview, isStaff } = input;
    if (!Number.isInteger(uid) || uid <= 0) {
        throw new DiamondGameError('login_required', 401, '请先登录后再游玩');
    }
    const meta = getGameMeta(gameId);
    if (!meta || !meta.active) {
        throw new DiamondGameError('game_not_open', 400, '该小游戏将在第二期开放，敬请期待！');
    }

    const now = input.now || new Date();
    const [config, account] = await Promise.all([
        loadDiamondConfig(domainId),
        getOrCreateAccount(domainId, uid, now),
    ]);

    if (preview) {
        if (!isStaff) {
            throw new DiamondGameError('preview_staff_only', 403, '仅老师或管理员可开启教研试玩模式');
        }
        const today = getDayKey(now);
        const dailyPlayCount = account.dailyPlayDate === today ? (account.dailyPlayCount || 0) : 0;
        return {
            preview: true,
            account,
            config,
            tier: getTierByPoints(account.seasonPoints),
            dailyPlayCount,
            dailyGameLimit: config.dailyGameLimit,
        };
    }

    if (!config.enabled) {
        throw new DiamondGameError('system_disabled', 403, '紫钻游乐场暂未开放');
    }

    const groups = await getUserGroupNames(domainId, uid).catch(() => [] as string[]);
    const focusLock = evaluateFocusLock(config, groups, now.getTime());
    if (focusLock.locked) {
        throw new DiamondGameError('focus_locked', 403, focusLock.reason, { focusLock });
    }

    const tier = getTierByPoints(account.seasonPoints);
    if (!isTierAtLeast(tier.tierId, meta.minTierId)) {
        throw new DiamondGameError(
            'tier_locked',
            403,
            `需要本月达到「${meta.minTierName}」（${meta.minTierPoints}分）解锁「${meta.name}」`,
            { requiredTierId: meta.minTierId, requiredTierName: meta.minTierName, requiredPoints: meta.minTierPoints },
        );
    }

    const today = getDayKey(now);
    // 若跨日先重置每日次数
    await db.collection(DIAMOND_ACCOUNT_COLL).updateOne(
        { _id: account._id, dailyPlayDate: { $ne: today } },
        { $set: { dailyPlayDate: today, dailyPlayCount: 0, updatedAt: now } },
    );

    // 原子扣减紫钻余额并累加今日局数（绝不修改 seasonPoints）
    const charged = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        {
            _id: account._id,
            balance: { $gte: cost },
            dailyPlayDate: today,
            dailyPlayCount: { $lt: config.dailyGameLimit },
        },
        {
            $inc: { balance: -cost, dailyPlayCount: 1 },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );

    if (!charged) {
        const fresh = await db.collection(DIAMOND_ACCOUNT_COLL).findOne({ _id: account._id });
        const curDaily = fresh?.dailyPlayDate === today ? (fresh.dailyPlayCount || 0) : 0;
        if (curDaily >= config.dailyGameLimit) {
            throw new DiamondGameError(
                'daily_limit',
                403,
                `今日小游戏已玩满 ${config.dailyGameLimit} 局，明天再来玩吧（继续做题照常掉紫钻升段！）`,
                { dailyPlayCount: curDaily, dailyGameLimit: config.dailyGameLimit },
            );
        }
        throw new DiamondGameError(
            'insufficient_balance',
            400,
            `可用紫钻不足，本局需要 ${cost} 紫钻（当前余额 ${fresh?.balance ?? 0}）`,
            { required: cost, balance: fresh?.balance ?? 0 },
        );
    }

    await appendLedger({
        domainId,
        uid,
        kind: 'game_ticket',
        deltaBalance: -cost,
        deltaSeasonPoints: 0,
        balanceAfter: charged.balance,
        seasonPointsAfter: charged.seasonPoints,
        seasonKey: charged.seasonKey,
        title: input.ticketTitle,
        detail: `消耗 ${cost} 紫钻门票（不影响段位分）`,
        refId: gameId,
        createdAt: now,
    });

    return {
        preview: false,
        account: charged,
        config,
        tier,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: config.dailyGameLimit,
    };
}

/**
 * 发放小游戏返钻奖励：仅增加 balance 与 lifetimeEarned，严格不改变 seasonPoints！
 */
async function creditGameRewardDiamonds(input: {
    domainId: string;
    uid: number;
    amount: number;
    title: string;
    detail: string;
    refId: string;
    now?: Date;
}): Promise<{ balance: number; seasonPoints: number }> {
    const now = input.now || new Date();
    const account = await getOrCreateAccount(input.domainId, input.uid, now);
    const amount = Math.max(0, Math.floor(Number(input.amount) || 0));
    if (amount <= 0) {
        return { balance: account.balance, seasonPoints: account.seasonPoints };
    }
    const updated = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
        { _id: account._id },
        {
            $inc: { balance: amount, lifetimeEarned: amount },
            $set: { updatedAt: now },
        },
        { returnDocument: 'after' },
    );
    const balance = updated ? updated.balance : account.balance + amount;
    const seasonPoints = updated ? updated.seasonPoints : account.seasonPoints;
    await appendLedger({
        domainId: input.domainId,
        uid: input.uid,
        kind: 'game_reward',
        deltaBalance: amount,
        deltaSeasonPoints: 0,
        balanceAfter: balance,
        seasonPointsAfter: seasonPoints,
        seasonKey: account.seasonKey,
        title: input.title,
        detail: `${input.detail}（游戏返钻不计入段位分）`,
        refId: input.refId,
        createdAt: now,
    });
    return { balance, seasonPoints };
}

function pickCatalogItemForPool(
    rarity: ItemRarity,
    effectiveTierId: DiamondTierId,
    ownedIds: ReadonlySet<string>,
    allowedKinds?: ReadonlySet<'frame' | 'title' | 'card'>,
): DiamondCatalogItem {
    const isGachaPoolItem = (it: DiamondCatalogItem) => !(it.kind === 'title' && it.exclusive);
    // 盲盒全品类抽取时先按固定品类权重（50% 闪卡 / 25% 头像框 / 25% 称号）决定品类，
    // 确保扩充大量炫酷装扮后绝不稀释闪卡收集速度与神秘商店预算模型。
    let effectiveKinds = allowedKinds;
    if (!effectiveKinds || effectiveKinds.size > 1) {
        const candidates: Array<{ kind: 'card' | 'frame' | 'title'; weight: number }> = [
            { kind: 'card', weight: 50 },
            { kind: 'frame', weight: 25 },
            { kind: 'title', weight: 25 },
        ].filter((c) => {
            if (effectiveKinds && !effectiveKinds.has(c.kind)) return false;
            return DIAMOND_ALL_ITEMS.some((it) => isGachaPoolItem(it) && it.kind === c.kind && it.rarity === rarity);
        });
        if (candidates.length > 1) {
            const sumW = candidates.reduce((s, c) => s + c.weight, 0);
            let roll = randomInt(0, sumW);
            let pickedKind = candidates[0].kind;
            for (const c of candidates) {
                roll -= c.weight;
                if (roll < 0) {
                    pickedKind = c.kind;
                    break;
                }
            }
            effectiveKinds = new Set([pickedKind]);
        }
    }

    const byKind = DIAMOND_ALL_ITEMS.filter((it) => isGachaPoolItem(it) && (!effectiveKinds || effectiveKinds.has(it.kind)));
    const tierAllowed = byKind.filter(
        (it) => it.rarity === rarity && (!it.minTier || isTierAtLeast(effectiveTierId, it.minTier)),
    );
    const pool = tierAllowed.length
        ? tierAllowed
        : byKind.filter((it) => it.rarity === rarity);
    const finalPool = pool.length ? pool : byKind;

    // 未拥有的藏品权重 ×2，提升新收藏获得体验
    let totalWeight = 0;
    const weights = finalPool.map((it) => {
        const w = ownedIds.has(it.id) ? 1 : 2;
        totalWeight += w;
        return w;
    });
    let cursor = randomInt(0, totalWeight);
    for (let i = 0; i < finalPool.length; i++) {
        cursor -= weights[i];
        if (cursor < 0) return finalPool[i];
    }
    return finalPool[0];
}

function pickWeightedVoucherTemplate(templates: readonly DiamondVoucherTemplate[]): DiamondVoucherTemplate | null {
    const eligible = templates.filter((t) => t.enabled && (t.stock === -1 || t.stock > 0));
    if (!eligible.length) return null;
    const total = eligible.reduce((sum, t) => sum + Math.max(1, t.dropWeight || 10), 0);
    let cursor = randomInt(0, total);
    for (const tpl of eligible) {
        cursor -= Math.max(1, tpl.dropWeight || 10);
        if (cursor < 0) return tpl;
    }
    return eligible[0];
}

function serializeCatalogItemReward(
    item: DiamondCatalogItem,
    cardUrlMap?: Map<string, { imageUrl: string; thumbUrl: string }>,
) {
    if (item.kind === 'frame') {
        return {
            itemId: item.id,
            kind: item.kind,
            name: item.name,
            rarity: item.rarity,
            rarityLabel: RARITY_LABELS[item.rarity],
            description: item.description,
            accentColor: item.accentColor,
            animated: item.animated,
            svgMarkup: item.svgMarkup,
        };
    }
    if (item.kind === 'title') {
        return {
            itemId: item.id,
            kind: item.kind,
            name: item.name,
            rarity: item.rarity,
            rarityLabel: RARITY_LABELS[item.rarity],
            description: item.description,
            textColor: item.textColor,
            bgStyle: item.bgStyle,
            borderColor: item.borderColor,
            icon: item.icon,
        };
    }
    const cardImg = cardUrlMap?.get(item.id);
    return {
        itemId: item.id,
        kind: item.kind,
        name: item.name,
        rarity: item.rarity,
        rarityLabel: RARITY_LABELS[item.rarity],
        description: item.subtitle,
        categoryLabel: item.categoryLabel,
        lore: item.lore,
        accentColor: item.accentColor,
        bgGradient: item.bgGradient,
        svgMarkup: item.svgMarkup,
        imageUrl: cardImg?.imageUrl,
        thumbUrl: cardImg?.thumbUrl,
    };
}

export interface BlindBoxPullResult {
    pullType: 'item' | 'voucher';
    rarity: ItemRarity;
    rarityLabel: string;
    isPityTriggered: boolean;
    isDuplicate: boolean;
    refundDiamonds: number;
    item?: ReturnType<typeof serializeCatalogItemReward>;
    voucher?: {
        id: string;
        templateId: string;
        title: string;
        description: string;
        rarity: ItemRarity;
    };
}

/** 游戏①：紫钻盲盒（单抽 15 钻 / 五连 70 钻，每 10 抽保底 R+） */
export async function playBlindBox(input: {
    domainId: string;
    uid: number;
    uname: string;
    count: number;
    preview?: boolean;
    isStaff?: boolean;
    now?: Date;
}) {
    const count = Number(input.count);
    if (count !== 1 && count !== 5) {
        throw new DiamondGameError('invalid_count', 400, '盲盒仅支持单抽（1）或五连抽（5）');
    }
    const cost = count === 5 ? BOX_FIVE_COST : BOX_SINGLE_COST;
    const now = input.now || new Date();

    const charged = await chargeGameTicket({
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'box',
        cost,
        ticketTitle: count === 5 ? '紫钻盲盒 · 五连抽' : '紫钻盲盒 · 单抽',
        preview: Boolean(input.preview),
        isStaff: Boolean(input.isStaff),
        now,
    });

    const effectiveTierId: DiamondTierId = charged.preview ? 'king' : charged.tier.tierId;
    const effectiveTierOrder = DIAMOND_TIER_MAP[effectiveTierId].order;

    const [inv, cardUrlMap] = await Promise.all([
        charged.preview ? Promise.resolve([]) : listUserInventory(input.domainId, input.uid),
        listCardImageUrlsForDomain(input.domainId),
    ]);
    const ownedIds = new Set(inv.map((d) => d.itemId));

    const rPityThreshold = charged.config.boxConfig?.rPityThreshold || BOX_PITY_THRESHOLD;
    const ssrPityThreshold = charged.config.boxConfig?.ssrPityThreshold || 0;
    let pityCounter = Math.max(0, Math.min(rPityThreshold - 1, charged.account.boxPityCounter || 0));
    let ssrPityCounter = ssrPityThreshold > 0
        ? Math.max(0, Math.min(ssrPityThreshold - 1, charged.account.boxSsrPityCounter || 0))
        : 0;
    let totalRefundDiamonds = 0;
    const results: BlindBoxPullResult[] = [];

    for (let i = 0; i < count; i++) {
        const isSsrPityTriggered = ssrPityThreshold > 0 && ssrPityCounter >= ssrPityThreshold - 1;
        const isPityTriggered = isSsrPityTriggered || pityCounter >= rPityThreshold - 1;

        // 8% 概率掉落管理员开启且有库存的课堂特权券（SSR 大保底触发时不截胡）
        const enabledVouchers = charged.config.voucherTemplates.filter((t) => t.enabled && (t.stock === -1 || t.stock > 0));
        if (!isSsrPityTriggered && enabledVouchers.length > 0 && cryptoRng() < 0.08) {
            const candidate = pickWeightedVoucherTemplate(enabledVouchers);
            if (candidate) {
                if (charged.preview) {
                    if (RARITY_ORDER[candidate.rarity] >= RARITY_ORDER.R) pityCounter = 0;
                    else pityCounter += 1;
                    if (ssrPityThreshold > 0) {
                        ssrPityCounter = candidate.rarity === 'SSR' ? 0 : ssrPityCounter + 1;
                    }
                    results.push({
                        pullType: 'voucher',
                        rarity: candidate.rarity,
                        rarityLabel: RARITY_LABELS[candidate.rarity],
                        isPityTriggered,
                        isDuplicate: false,
                        refundDiamonds: 0,
                        voucher: {
                            id: 'preview',
                            templateId: candidate.id,
                            title: candidate.title,
                            description: candidate.description,
                            rarity: candidate.rarity,
                        },
                    });
                    continue;
                }
                // eslint-disable-next-line no-await-in-loop
                const claimedTpl = await tryClaimVoucherTemplateStock(input.domainId, candidate.id);
                if (claimedTpl) {
                    // eslint-disable-next-line no-await-in-loop
                    const userVoucher = await issueUserVoucher({
                        domainId: input.domainId,
                        uid: input.uid,
                        uname: input.uname,
                        template: claimedTpl,
                        source: 'box',
                        now,
                    });
                    if (RARITY_ORDER[claimedTpl.rarity] >= RARITY_ORDER.R) pityCounter = 0;
                    else pityCounter += 1;
                    if (ssrPityThreshold > 0) {
                        ssrPityCounter = claimedTpl.rarity === 'SSR' ? 0 : ssrPityCounter + 1;
                    }
                    results.push({
                        pullType: 'voucher',
                        rarity: claimedTpl.rarity,
                        rarityLabel: RARITY_LABELS[claimedTpl.rarity],
                        isPityTriggered,
                        isDuplicate: false,
                        refundDiamonds: 0,
                        voucher: {
                            id: userVoucher._id.toHexString(),
                            templateId: claimedTpl.id,
                            title: claimedTpl.title,
                            description: claimedTpl.description,
                            rarity: claimedTpl.rarity,
                        },
                    });
                    continue;
                }
            }
        }

        const weights = getBoxRarityWeights(effectiveTierOrder, isPityTriggered, charged.config.boxConfig, isSsrPityTriggered);
        const rarity = rollWeightedRarity(weights, cryptoRng);
        pityCounter = rarity === 'N' ? pityCounter + 1 : 0;
        if (ssrPityThreshold > 0) {
            ssrPityCounter = rarity === 'SSR' ? 0 : ssrPityCounter + 1;
        }

        const chosen = pickCatalogItemForPool(rarity, effectiveTierId, ownedIds);
        if (charged.preview) {
            results.push({
                pullType: 'item',
                rarity: chosen.rarity,
                rarityLabel: RARITY_LABELS[chosen.rarity],
                isPityTriggered,
                isDuplicate: false,
                refundDiamonds: 0,
                item: serializeCatalogItemReward(chosen, cardUrlMap),
            });
        } else {
            // eslint-disable-next-line no-await-in-loop
            const granted = await grantCatalogItem(input.domainId, input.uid, chosen.id, '紫钻盲盒', now);
            ownedIds.add(chosen.id);
            totalRefundDiamonds += granted.refundDiamonds;
            results.push({
                pullType: 'item',
                rarity: chosen.rarity,
                rarityLabel: RARITY_LABELS[chosen.rarity],
                isPityTriggered,
                isDuplicate: granted.isDuplicate,
                refundDiamonds: granted.refundDiamonds,
                item: serializeCatalogItemReward(chosen, cardUrlMap),
            });
        }
    }

    let finalBalance = charged.account.balance;
    let finalSeasonPoints = charged.account.seasonPoints;

    if (!charged.preview) {
        const afterAcc = await db.collection(DIAMOND_ACCOUNT_COLL).findOneAndUpdate(
            { _id: charged.account._id },
            { $set: { boxPityCounter: pityCounter, boxSsrPityCounter: ssrPityCounter, updatedAt: now } },
            { returnDocument: 'after' },
        );
        if (afterAcc) {
            finalBalance = afterAcc.balance;
            finalSeasonPoints = afterAcc.seasonPoints;
        }
    }

    return {
        preview: charged.preview,
        count,
        cost: charged.preview ? 0 : cost,
        results,
        totalRefundDiamonds,
        balance: finalBalance,
        seasonPoints: finalSeasonPoints,
        pityCounter,
        pityThreshold: rPityThreshold,
        pityRemaining: Math.max(1, rPityThreshold - pityCounter),
        ssrPityCounter,
        ssrPityThreshold,
        ssrPityRemaining: ssrPityThreshold > 0 ? Math.max(1, ssrPityThreshold - ssrPityCounter) : 0,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: charged.dailyGameLimit,
    };
}

/** 游戏②：算法记忆翻牌 — 开局（4×4=16张/8对服务端洗牌，绝不向前端下发牌面分布） */
export async function startMemoryGame(input: {
    domainId: string;
    uid: number;
    preview?: boolean;
    isStaff?: boolean;
    now?: Date;
}) {
    const now = input.now || new Date();
    const charged = await chargeGameTicket({
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'memory',
        cost: MEMORY_TICKET_COST,
        ticketTitle: '算法记忆翻牌 · 门票',
        preview: Boolean(input.preview),
        isStaff: Boolean(input.isStaff),
        now,
    });

    // 关闭该用户残留的未完成旧局，防止多局并发混淆
    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateMany(
        { domainId: input.domainId, uid: input.uid, gameId: 'memory', status: 'active' },
        { $set: { status: 'expired', updatedAt: now } },
    );

    const cardPool = shuffleInPlace(DIAMOND_CARDS.slice()).slice(0, MEMORY_PAIR_COUNT);
    const deck: MemoryDeckTile[] = [];
    for (const c of cardPool) {
        const tile: MemoryDeckTile = {
            pairKey: c.id,
            cardId: c.id,
            name: c.name,
            accentColor: c.accentColor,
        };
        deck.push({ ...tile }, { ...tile });
    }
    shuffleInPlace(deck);

    const state: MemoryGameState = {
        deck,
        matchedIndices: [],
        pendingIndex: null,
        moves: 0,
    };

    const sessionDoc: DiamondGameSessionDoc = {
        _id: new ObjectId(),
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'memory',
        preview: charged.preview,
        status: 'active',
        ticketCost: charged.preview ? 0 : MEMORY_TICKET_COST,
        state: state as unknown as Record<string, unknown>,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    };
    await db.collection(DIAMOND_GAME_SESSIONS_COLL).insertOne(sessionDoc);

    return {
        sessionId: sessionDoc._id.toHexString(),
        preview: charged.preview,
        ticketCost: sessionDoc.ticketCost,
        gridSize: MEMORY_GRID_SIZE,
        totalPairs: MEMORY_PAIR_COUNT,
        moves: 0,
        matchedCount: 0,
        matchedIndices: [] as number[],
        balance: charged.account.balance,
        seasonPoints: charged.account.seasonPoints,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: charged.dailyGameLimit,
    };
}

function decorateFlippedCard(card: { index: number; pairKey: string; cardId: string; name: string; accentColor: string }) {
    const full = getCardById(card.cardId);
    return {
        index: card.index,
        pairKey: card.pairKey,
        cardId: card.cardId,
        name: card.name,
        accentColor: card.accentColor,
        svgMarkup: full?.svgMarkup || '',
    };
}

/** 游戏②：算法记忆翻牌 — 翻开单张牌（服务端校验配对、步数与通关奖励） */
export async function flipMemoryCard(input: {
    domainId: string;
    uid: number;
    sessionId: string;
    index: number;
    now?: Date;
}) {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.sessionId)) {
        throw new DiamondGameError('invalid_session', 400, '无效的游戏会话');
    }
    const oid = new ObjectId(input.sessionId);
    const session = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOne({
        _id: oid,
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'memory',
    });
    if (!session) {
        throw new DiamondGameError('session_not_found', 404, '未找到对应的翻牌对局');
    }
    if (session.status !== 'active') {
        throw new DiamondGameError('session_not_active', 400, '该局翻牌已结束，请重新开局');
    }

    const prevState = session.state as unknown as MemoryGameState;
    const outcome = applyMemoryFlip(prevState, Number(input.index));
    if ('error' in outcome) {
        const msgMap: Record<string, string> = {
            invalid_index: '卡牌位置无效',
            already_matched: '这张卡牌已经配对成功啦',
            same_card: '请再翻开另一张不同的卡牌',
        };
        throw new DiamondGameError(outcome.error, 400, msgMap[outcome.error] || '翻牌失败');
    }

    const now = input.now || new Date();
    const concurrencyFilter = {
        _id: oid,
        status: 'active' as const,
        'state.moves': prevState.moves,
        'state.pendingIndex': prevState.pendingIndex,
    };

    if (outcome.phase === 'first') {
        const updated = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
            concurrencyFilter,
            { $set: { state: outcome.state as unknown as Record<string, unknown>, updatedAt: now } },
            { returnDocument: 'after' },
        );
        if (!updated) {
            throw new DiamondGameError('concurrent_action', 409, '手速太快啦，请稍等上一张翻牌完成');
        }
        return {
            sessionId: input.sessionId,
            preview: session.preview,
            status: 'active' as const,
            phase: 'first' as const,
            flipped: decorateFlippedCard(outcome.flipped),
            moves: outcome.state.moves,
            matchedIndices: outcome.state.matchedIndices,
            matchedCount: outcome.state.matchedIndices.length / 2,
        };
    }

    if (!outcome.finished) {
        const updated = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
            concurrencyFilter,
            { $set: { state: outcome.state as unknown as Record<string, unknown>, updatedAt: now } },
            { returnDocument: 'after' },
        );
        if (!updated) {
            throw new DiamondGameError('concurrent_action', 409, '手速太快啦，请稍等上一张翻牌完成');
        }
        return {
            sessionId: input.sessionId,
            preview: session.preview,
            status: 'active' as const,
            phase: 'second' as const,
            matched: outcome.matched,
            pair: [decorateFlippedCard(outcome.pair[0]), decorateFlippedCard(outcome.pair[1])],
            moves: outcome.state.moves,
            matchedIndices: outcome.state.matchedIndices,
            matchedCount: outcome.state.matchedIndices.length / 2,
        };
    }

    // 全部 8 对配对完成：原子置为 won，防止并发重复领奖
    const wonSession = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
        concurrencyFilter,
        {
            $set: {
                status: 'won',
                state: outcome.state as unknown as Record<string, unknown>,
                updatedAt: now,
            },
        },
        { returnDocument: 'after' },
    );
    if (!wonSession) {
        throw new DiamondGameError('session_already_settled', 409, '该局已结算');
    }

    const gradeSpec = evaluateMemoryGrade(outcome.state.moves);
    const acc = await getOrCreateAccount(input.domainId, input.uid, now);
    const tier = getTierByPoints(acc.seasonPoints);
    const effectiveTierId: DiamondTierId = session.preview ? 'king' : tier.tierId;

    // 按评级区间抽取 1 件闪卡/装扮
    const eligibleRarities: ItemRarity[] = (['N', 'R', 'SR', 'SSR'] as ItemRarity[]).filter(
        (r) => RARITY_ORDER[r] >= RARITY_ORDER[gradeSpec.minRarity]
            && RARITY_ORDER[r] <= RARITY_ORDER[gradeSpec.maxRarity],
    );
    const weights: Record<ItemRarity, number> = { N: 0, R: 0, SR: 0, SSR: 0 };
    const baseW = getBoxRarityWeights(DIAMOND_TIER_MAP[effectiveTierId].order, false);
    for (const r of eligibleRarities) weights[r] = baseW[r] || 10;
    const rolledRarity = rollWeightedRarity(weights, cryptoRng);

    const inv = session.preview ? [] : await listUserInventory(input.domainId, input.uid);
    const ownedIds = new Set(inv.map((d) => d.itemId));
    const chosenItem = pickCatalogItemForPool(rolledRarity, effectiveTierId, ownedIds);

    let isDuplicate = false;
    let duplicateRefund = 0;
    let finalBalance = acc.balance;
    let finalSeasonPoints = acc.seasonPoints;

    if (!session.preview) {
        const credited = await creditGameRewardDiamonds({
            domainId: input.domainId,
            uid: input.uid,
            amount: gradeSpec.refundDiamonds,
            title: `算法记忆翻牌通关 · ${gradeSpec.label}`,
            detail: `${outcome.state.moves} 步完成配对，返还 +${gradeSpec.refundDiamonds} 紫钻`,
            refId: input.sessionId,
            now,
        });
        const granted = await grantCatalogItem(input.domainId, input.uid, chosenItem.id, '算法记忆翻牌', now);
        isDuplicate = granted.isDuplicate;
        duplicateRefund = granted.refundDiamonds;
        finalBalance = granted.balanceAfter;
        finalSeasonPoints = credited.seasonPoints;
    }

    const rewardPayload = {
        grade: gradeSpec.grade as MemoryGrade,
        gradeLabel: gradeSpec.label,
        refundDiamonds: gradeSpec.refundDiamonds,
        item: serializeCatalogItemReward(chosenItem),
        isDuplicate,
        duplicateRefund,
        totalDiamonds: gradeSpec.refundDiamonds + duplicateRefund,
        balance: finalBalance,
        seasonPoints: finalSeasonPoints,
    };

    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateOne(
        { _id: oid },
        { $set: { result: rewardPayload, updatedAt: now } },
    );

    return {
        sessionId: input.sessionId,
        preview: session.preview,
        status: 'won' as const,
        phase: 'second' as const,
        matched: true,
        pair: [decorateFlippedCard(outcome.pair[0]), decorateFlippedCard(outcome.pair[1])],
        moves: outcome.state.moves,
        matchedIndices: outcome.state.matchedIndices,
        matchedCount: MEMORY_PAIR_COUNT,
        reward: rewardPayload,
    };
}

/** 游戏③：地牢扫雷寻宝 — 开局（5×5=25格，服务端随机埋设 4 炸弹 + 1 珍宝盒，绝不泄露给前端） */
export async function startMinesGame(input: {
    domainId: string;
    uid: number;
    preview?: boolean;
    isStaff?: boolean;
    now?: Date;
}) {
    const now = input.now || new Date();
    const charged = await chargeGameTicket({
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'mines',
        cost: MINES_TICKET_COST,
        ticketTitle: '地牢扫雷寻宝 · 门票',
        preview: Boolean(input.preview),
        isStaff: Boolean(input.isStaff),
        now,
    });

    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateMany(
        { domainId: input.domainId, uid: input.uid, gameId: 'mines', status: 'active' },
        { $set: { status: 'expired', updatedAt: now } },
    );

    const indices = shuffleInPlace(Array.from({ length: MINES_GRID_SIZE }, (_, i) => i));
    const bombs = indices.slice(0, MINES_BOMB_COUNT).sort((a, b) => a - b);
    const treasureIndex = indices[MINES_BOMB_COUNT];

    const state: MinesGameState = {
        bombs,
        treasureIndex,
        revealed: [],
        treasureFound: false,
        safeCount: 0,
        ticketCost: MINES_TICKET_COST,
    };

    const sessionDoc: DiamondGameSessionDoc = {
        _id: new ObjectId(),
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'mines',
        preview: charged.preview,
        status: 'active',
        ticketCost: charged.preview ? 0 : MINES_TICKET_COST,
        state: state as unknown as Record<string, unknown>,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    };
    await db.collection(DIAMOND_GAME_SESSIONS_COLL).insertOne(sessionDoc);

    return {
        sessionId: sessionDoc._id.toHexString(),
        preview: charged.preview,
        ticketCost: sessionDoc.ticketCost,
        gridSize: MINES_GRID_SIZE,
        bombCount: MINES_BOMB_COUNT,
        safeCount: 0,
        multiplier: 0,
        nextMultiplier: MINES_MULTIPLIERS[0],
        potentialReward: 0,
        revealed: [] as number[],
        treasureFound: false,
        multipliersTable: [...MINES_MULTIPLIERS],
        balance: charged.account.balance,
        seasonPoints: charged.account.seasonPoints,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: charged.dailyGameLimit,
    };
}

async function settleMinesCashoutInternal(
    session: DiamondGameSessionDoc,
    state: MinesGameState,
    now: Date,
) {
    const rewardDiamonds = calcMinesPotentialReward(state.safeCount, state.treasureFound, state.ticketCost);
    const multiplier = getMinesMultiplier(state.safeCount);
    const acc = await getOrCreateAccount(session.domainId, session.uid, now);
    const tier = getTierByPoints(acc.seasonPoints);
    const effectiveTierId: DiamondTierId = session.preview ? 'king' : tier.tierId;

    let bonusItem: ReturnType<typeof serializeCatalogItemReward> | null = null;
    let isDuplicate = false;
    let duplicateRefund = 0;
    let finalBalance = acc.balance;
    let finalSeasonPoints = acc.seasonPoints;

    if (!session.preview) {
        const credited = await creditGameRewardDiamonds({
            domainId: session.domainId,
            uid: session.uid,
            amount: rewardDiamonds,
            title: `地牢扫雷寻宝撤离（${state.safeCount}格 · ${multiplier}x）`,
            detail: `安全撤离带走 +${rewardDiamonds} 紫钻${state.treasureFound ? '（含珍宝盒奖励）' : ''}`,
            refId: session._id.toHexString(),
            now,
        });
        finalBalance = credited.balance;
        finalSeasonPoints = credited.seasonPoints;
    }

    // 挖到珍宝盒或安全挖掘 >= 5 格时，额外掉落 1 张闪卡/装扮
    if (state.treasureFound || state.safeCount >= 5) {
        const weights = getBoxRarityWeights(DIAMOND_TIER_MAP[effectiveTierId].order, state.treasureFound);
        const rarity = rollWeightedRarity(weights, cryptoRng);
        const inv = session.preview ? [] : await listUserInventory(session.domainId, session.uid);
        const ownedIds = new Set(inv.map((d) => d.itemId));
        const chosen = pickCatalogItemForPool(rarity, effectiveTierId, ownedIds);
        bonusItem = serializeCatalogItemReward(chosen);
        if (!session.preview) {
            const granted = await grantCatalogItem(session.domainId, session.uid, chosen.id, '地牢扫雷珍宝盒', now);
            isDuplicate = granted.isDuplicate;
            duplicateRefund = granted.refundDiamonds;
            finalBalance = granted.balanceAfter;
        }
    }

    const payload = {
        sessionId: session._id.toHexString(),
        preview: session.preview,
        status: 'cashed_out' as const,
        safeCount: state.safeCount,
        multiplier,
        rewardDiamonds,
        treasureFound: state.treasureFound,
        bonusItem,
        isDuplicate,
        duplicateRefund,
        totalDiamonds: rewardDiamonds + duplicateRefund,
        bombs: state.bombs,
        treasureIndex: state.treasureIndex,
        revealed: state.revealed,
        balance: finalBalance,
        seasonPoints: finalSeasonPoints,
    };

    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateOne(
        { _id: session._id },
        { $set: { result: payload, updatedAt: now } },
    );

    return payload;
}

/** 游戏③：地牢扫雷寻宝 — 挖开单格 */
export async function revealMinesCell(input: {
    domainId: string;
    uid: number;
    sessionId: string;
    index: number;
    now?: Date;
}) {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.sessionId)) {
        throw new DiamondGameError('invalid_session', 400, '无效的游戏会话');
    }
    const oid = new ObjectId(input.sessionId);
    const session = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOne({
        _id: oid,
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'mines',
    });
    if (!session) {
        throw new DiamondGameError('session_not_found', 404, '未找到对应的扫雷对局');
    }
    if (session.status !== 'active') {
        throw new DiamondGameError('session_not_active', 400, '该局扫雷已结束，请重新开局');
    }

    const prevState = session.state as unknown as MinesGameState;
    const cellIdx = Number(input.index);
    const outcome = applyMinesReveal(prevState, cellIdx);
    if ('error' in outcome) {
        const msgMap: Record<string, string> = {
            invalid_index: '格子坐标无效',
            already_revealed: '这个格子已经挖开过啦',
        };
        throw new DiamondGameError(outcome.error, 400, msgMap[outcome.error] || '挖掘失败');
    }

    const now = input.now || new Date();
    const atomicFilter = {
        _id: oid,
        status: 'active' as const,
        'state.safeCount': prevState.safeCount,
        'state.revealed': { $nin: [cellIdx] },
    };

    if (outcome.cellType === 'bomb') {
        const lostSession = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
            atomicFilter,
            {
                $set: {
                    status: 'lost',
                    state: outcome.state as unknown as Record<string, unknown>,
                    updatedAt: now,
                },
            },
            { returnDocument: 'after' },
        );
        if (!lostSession) {
            throw new DiamondGameError('concurrent_action', 409, '该局状态已变更，请刷新');
        }
        const acc = await getOrCreateAccount(input.domainId, input.uid, now);
        let balance = acc.balance;
        let seasonPoints = acc.seasonPoints;
        if (!session.preview) {
            const credited = await creditGameRewardDiamonds({
                domainId: input.domainId,
                uid: input.uid,
                amount: MINES_BOMB_CONSOLATION,
                title: '地牢扫雷安慰返钻',
                detail: `触发地雷未撤离，赠送 +${MINES_BOMB_CONSOLATION} 紫钻安慰返还`,
                refId: input.sessionId,
                now,
            });
            balance = credited.balance;
            seasonPoints = credited.seasonPoints;
        }
        const lostPayload = {
            sessionId: input.sessionId,
            preview: session.preview,
            status: 'lost' as const,
            index: cellIdx,
            cellType: 'bomb' as const,
            consolationDiamonds: MINES_BOMB_CONSOLATION,
            bombs: prevState.bombs,
            treasureIndex: prevState.treasureIndex,
            revealed: outcome.state.revealed,
            balance,
            seasonPoints,
        };
        await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateOne(
            { _id: oid },
            { $set: { result: lostPayload, updatedAt: now } },
        );
        return lostPayload;
    }

    if (outcome.allCleared) {
        const cleared = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
            atomicFilter,
            {
                $set: {
                    status: 'cashed_out',
                    state: outcome.state as unknown as Record<string, unknown>,
                    updatedAt: now,
                },
            },
            { returnDocument: 'after' },
        );
        if (!cleared) {
            throw new DiamondGameError('concurrent_action', 409, '该局状态已变更');
        }
        const cashoutResult = await settleMinesCashoutInternal(cleared, outcome.state, now);
        return {
            ...cashoutResult,
            index: cellIdx,
            cellType: outcome.cellType,
            allCleared: true,
        };
    }

    const updated = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
        atomicFilter,
        { $set: { state: outcome.state as unknown as Record<string, unknown>, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!updated) {
        throw new DiamondGameError('concurrent_action', 409, '手速太快啦，请稍候');
    }

    return {
        sessionId: input.sessionId,
        preview: session.preview,
        status: 'active' as const,
        index: cellIdx,
        cellType: outcome.cellType,
        safeCount: outcome.state.safeCount,
        multiplier: outcome.multiplier,
        nextMultiplier: outcome.nextMultiplier,
        potentialReward: outcome.potentialReward,
        treasureFound: outcome.state.treasureFound,
        revealed: outcome.state.revealed,
    };
}

/** 游戏③：地牢扫雷寻宝 — 见好就收安全撤离 */
export async function cashoutMinesGame(input: {
    domainId: string;
    uid: number;
    sessionId: string;
    now?: Date;
}) {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.sessionId)) {
        throw new DiamondGameError('invalid_session', 400, '无效的游戏会话');
    }
    const oid = new ObjectId(input.sessionId);
    const session = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOne({
        _id: oid,
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'mines',
    });
    if (!session) {
        throw new DiamondGameError('session_not_found', 404, '未找到对应的扫雷对局');
    }
    if (session.status !== 'active') {
        throw new DiamondGameError('session_not_active', 400, '该局已结算或已结束');
    }

    const state = session.state as unknown as MinesGameState;
    if (!state.safeCount || state.safeCount < 1) {
        throw new DiamondGameError('reveal_at_least_one', 400, '请至少先安全挖开 1 个格子再撤离！');
    }

    const now = input.now || new Date();
    const closed = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
        { _id: oid, status: 'active', 'state.safeCount': state.safeCount },
        { $set: { status: 'cashed_out', updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!closed) {
        throw new DiamondGameError('session_already_settled', 409, '该局状态已变更或已经撤离结算过了');
    }

    return settleMinesCashoutInternal(closed, closed.state as unknown as MinesGameState, now);
}

// =============================================================================
// 二期游戏通用掉落辅助（按最低保底稀有度抽取 1 件闪卡/装扮）
// =============================================================================

async function settlePhase2Drop(input: {
    domainId: string;
    uid: number;
    preview: boolean;
    effectiveTierId: DiamondTierId;
    minRarity: ItemRarity | null;
    sourceLabel: string;
    now: Date;
}): Promise<{
    bonusItem: ReturnType<typeof serializeCatalogItemReward> | null;
    isDuplicate: boolean;
    duplicateRefund: number;
    balanceAfter: number | null;
}> {
    if (!input.minRarity) {
        return { bonusItem: null, isDuplicate: false, duplicateRefund: 0, balanceAfter: null };
    }
    const minOrder = RARITY_ORDER[input.minRarity] ?? 0;
    const weights = getBoxRarityWeights(DIAMOND_TIER_MAP[input.effectiveTierId].order, minOrder >= 1);
    let rarity = rollWeightedRarity(weights, cryptoRng);
    if ((RARITY_ORDER[rarity] ?? 0) < minOrder) {
        rarity = input.minRarity;
    }
    const inv = input.preview ? [] : await listUserInventory(input.domainId, input.uid);
    const ownedIds = new Set(inv.map((d) => d.itemId));
    const chosen = pickCatalogItemForPool(rarity, input.effectiveTierId, ownedIds);
    const bonusItem = serializeCatalogItemReward(chosen);
    if (input.preview) {
        return { bonusItem, isDuplicate: false, duplicateRefund: 0, balanceAfter: null };
    }
    const granted = await grantCatalogItem(input.domainId, input.uid, chosen.id, input.sourceLabel, input.now);
    return {
        bonusItem,
        isDuplicate: granted.isDuplicate,
        duplicateRefund: granted.refundDiamonds,
        balanceAfter: granted.balanceAfter,
    };
}

// =============================================================================
// 游戏 ④：合成大紫钻 2048
// =============================================================================

export async function start2048Game(input: {
    domainId: string;
    uid: number;
    preview: boolean;
    isStaff: boolean;
    now?: Date;
}) {
    const now = input.now || new Date();
    const charged = await chargeGameTicket({
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'game2048',
        cost: GAME2048_TICKET_COST,
        ticketTitle: '合成大紫钻 2048 入场券',
        preview: input.preview,
        isStaff: input.isStaff,
        now,
    });

    const seed = randomInt(1, 2_000_000_000);
    const { board } = init2048Board(seed);
    const doc: DiamondGameSessionDoc = {
        _id: new ObjectId(),
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'game2048',
        status: 'active',
        preview: charged.preview,
        ticketCost: charged.preview ? 0 : GAME2048_TICKET_COST,
        state: {
            seed,
            initialBoard: board,
            startedAtMs: now.getTime(),
        },
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    };
    await db.collection(DIAMOND_GAME_SESSIONS_COLL).insertOne(doc);

    return {
        sessionId: doc._id.toHexString(),
        preview: charged.preview,
        durationSec: GAME2048_DURATION_SEC,
        seed,
        board,
        balance: charged.account.balance,
        seasonPoints: charged.account.seasonPoints,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: charged.dailyGameLimit,
    };
}

export async function finish2048Game(input: {
    domainId: string;
    uid: number;
    sessionId: string;
    moves: unknown;
    now?: Date;
}) {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.sessionId)) {
        throw new DiamondGameError('invalid_session', 400, '无效的游戏会话');
    }
    const oid = new ObjectId(input.sessionId);
    const now = input.now || new Date();
    const closed = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
        { _id: oid, domainId: input.domainId, uid: input.uid, gameId: 'game2048', status: 'active' },
        { $set: { status: 'finished', updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!closed) {
        throw new DiamondGameError('session_not_active', 400, '该局 2048 不存在或已结算');
    }

    const seed = Number((closed.state as Record<string, unknown>)?.seed) || 1;
    const rawMoves = Array.isArray(input.moves) ? input.moves : [];
    const safeMoves: Dir2048[] = [];
    for (let i = 0; i < Math.min(rawMoves.length, GAME2048_MAX_MOVES); i++) {
        const m = String(rawMoves[i] || '').toUpperCase();
        if (m === 'U' || m === 'D' || m === 'L' || m === 'R') safeMoves.push(m);
    }

    const replay = replay2048Game(seed, safeMoves);
    const reward = evaluate2048Reward(replay.maxTile);
    const acc = await getOrCreateAccount(input.domainId, input.uid, now);
    const tier = getTierByPoints(acc.seasonPoints);
    const effectiveTierId: DiamondTierId = closed.preview ? 'king' : tier.tierId;

    let finalBalance = acc.balance;
    let finalSeasonPoints = acc.seasonPoints;

    if (!closed.preview && reward.rewardDiamonds > 0) {
        const credited = await creditGameRewardDiamonds({
            domainId: input.domainId,
            uid: input.uid,
            amount: reward.rewardDiamonds,
            title: `合成大紫钻 2048 结算（最高 ${replay.maxTile} · ${reward.grade}）`,
            detail: `${reward.gradeTitle}，得分 ${replay.score}，返还 +${reward.rewardDiamonds} 紫钻`,
            refId: closed._id.toHexString(),
            now,
        });
        finalBalance = credited.balance;
        finalSeasonPoints = credited.seasonPoints;
    }

    const drop = await settlePhase2Drop({
        domainId: input.domainId,
        uid: input.uid,
        preview: closed.preview,
        effectiveTierId,
        minRarity: reward.dropMinRarity,
        sourceLabel: `合成大紫钻 2048（${reward.grade}）`,
        now,
    });
    if (drop.balanceAfter !== null) finalBalance = drop.balanceAfter;

    const payload = {
        sessionId: closed._id.toHexString(),
        preview: closed.preview,
        status: 'finished' as const,
        maxTile: replay.maxTile,
        score: replay.score,
        validMoves: replay.validMoves,
        grade: reward.grade,
        gradeTitle: reward.gradeTitle,
        rewardDiamonds: reward.rewardDiamonds,
        bonusItem: drop.bonusItem,
        isDuplicate: drop.isDuplicate,
        duplicateRefund: drop.duplicateRefund,
        totalDiamonds: reward.rewardDiamonds + drop.duplicateRefund,
        balance: finalBalance,
        seasonPoints: finalSeasonPoints,
    };

    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateOne(
        { _id: closed._id },
        { $set: { result: payload, updatedAt: now } },
    );

    return payload;
}

// =============================================================================
// 游戏 ⑤：迷宫贪吃蛇·宝库
// =============================================================================

export async function startSnakeGame(input: {
    domainId: string;
    uid: number;
    preview: boolean;
    isStaff: boolean;
    now?: Date;
}) {
    const now = input.now || new Date();
    const charged = await chargeGameTicket({
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'snake',
        cost: SNAKE_TICKET_COST,
        ticketTitle: '迷宫贪吃蛇·宝库入场券',
        preview: input.preview,
        isStaff: input.isStaff,
        now,
    });

    const map = SNAKE_MAPS[randomInt(0, SNAKE_MAPS.length)];
    const doc: DiamondGameSessionDoc = {
        _id: new ObjectId(),
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'snake',
        status: 'active',
        preview: charged.preview,
        ticketCost: charged.preview ? 0 : SNAKE_TICKET_COST,
        state: {
            mapId: map.id,
            startedAtMs: now.getTime(),
        },
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    };
    await db.collection(DIAMOND_GAME_SESSIONS_COLL).insertOne(doc);

    return {
        sessionId: doc._id.toHexString(),
        preview: charged.preview,
        durationSec: SNAKE_DURATION_SEC,
        map,
        balance: charged.account.balance,
        seasonPoints: charged.account.seasonPoints,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: charged.dailyGameLimit,
    };
}

export async function finishSnakeGame(input: {
    domainId: string;
    uid: number;
    sessionId: string;
    gemsEaten: number;
    keysCollected: number;
    elapsedSec: number;
    reason?: string;
    now?: Date;
}) {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.sessionId)) {
        throw new DiamondGameError('invalid_session', 400, '无效的游戏会话');
    }
    const oid = new ObjectId(input.sessionId);
    const now = input.now || new Date();
    const closed = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
        { _id: oid, domainId: input.domainId, uid: input.uid, gameId: 'snake', status: 'active' },
        { $set: { status: 'finished', updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!closed) {
        throw new DiamondGameError('session_not_active', 400, '该局贪吃蛇不存在或已结算');
    }

    const startedAtMs = Number((closed.state as Record<string, unknown>)?.startedAtMs) || closed.createdAt.getTime();
    const serverElapsedSec = Math.max(1, (now.getTime() - startedAtMs) / 1000);
    const validated = clampAndValidateSnakeReport({
        gemsEaten: input.gemsEaten,
        keysCollected: input.keysCollected,
        elapsedSec: input.elapsedSec,
        serverElapsedSec,
    });
    const reward = evaluateSnakeReward(validated.score, validated.keysCollected);
    const acc = await getOrCreateAccount(input.domainId, input.uid, now);
    const tier = getTierByPoints(acc.seasonPoints);
    const effectiveTierId: DiamondTierId = closed.preview ? 'king' : tier.tierId;

    let finalBalance = acc.balance;
    let finalSeasonPoints = acc.seasonPoints;

    if (!closed.preview && reward.rewardDiamonds > 0) {
        const credited = await creditGameRewardDiamonds({
            domainId: input.domainId,
            uid: input.uid,
            amount: reward.rewardDiamonds,
            title: `迷宫贪吃蛇·宝库结算（${validated.score}分 · ${validated.keysCollected}钥匙）`,
            detail: `${reward.gradeTitle}，吃钻 ${validated.gemsEaten} 颗，返还 +${reward.rewardDiamonds} 紫钻`,
            refId: closed._id.toHexString(),
            now,
        });
        finalBalance = credited.balance;
        finalSeasonPoints = credited.seasonPoints;
    }

    const drop = await settlePhase2Drop({
        domainId: input.domainId,
        uid: input.uid,
        preview: closed.preview,
        effectiveTierId,
        minRarity: reward.dropMinRarity,
        sourceLabel: `迷宫贪吃蛇·宝库（${reward.grade}级）`,
        now,
    });
    if (drop.balanceAfter !== null) finalBalance = drop.balanceAfter;

    const payload = {
        sessionId: closed._id.toHexString(),
        preview: closed.preview,
        status: 'finished' as const,
        gemsEaten: validated.gemsEaten,
        keysCollected: validated.keysCollected,
        score: validated.score,
        elapsedSec: validated.elapsedSec,
        grade: reward.grade,
        gradeTitle: reward.gradeTitle,
        rewardDiamonds: reward.rewardDiamonds,
        bonusItem: drop.bonusItem,
        isDuplicate: drop.isDuplicate,
        duplicateRefund: drop.duplicateRefund,
        totalDiamonds: reward.rewardDiamonds + drop.duplicateRefund,
        balance: finalBalance,
        seasonPoints: finalSeasonPoints,
    };

    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateOne(
        { _id: closed._id },
        { $set: { result: payload, updatedAt: now } },
    );

    return payload;
}

// =============================================================================
// 游戏 ⑥：代码指令寻路
// =============================================================================

export async function startPathfinderGame(input: {
    domainId: string;
    uid: number;
    difficulty?: 'standard' | 'king';
    preview: boolean;
    isStaff: boolean;
    now?: Date;
}) {
    const now = input.now || new Date();
    const wantKing = input.difficulty === 'king';

    // 王者高难图前置校验（教研试玩免校验）
    if (wantKing && !input.preview) {
        const accCheck = await getOrCreateAccount(input.domainId, input.uid, now);
        const tierCheck = getTierByPoints(accCheck.seasonPoints);
        if (!isTierAtLeast(tierCheck.tierId, 'king')) {
            throw new DiamondGameError(
                'tier_locked',
                403,
                '王者极速高难图需要达到「最强王者（当月 650 分）」才可挑战！',
            );
        }
    }

    const charged = await chargeGameTicket({
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'pathfinder',
        cost: PATHFINDER_TICKET_COST,
        ticketTitle: wantKing ? '代码指令寻路（王者高难图）入场券' : '代码指令寻路入场券',
        preview: input.preview,
        isStaff: input.isStaff,
        now,
    });

    const pool = PATHFINDER_LEVELS.filter((lv) => lv.difficulty === (wantKing ? 'king' : 'standard'));
    const level: PathfinderLevelDef = pool[randomInt(0, pool.length)] || PATHFINDER_LEVELS[0];

    const doc: DiamondGameSessionDoc = {
        _id: new ObjectId(),
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'pathfinder',
        status: 'active',
        preview: charged.preview,
        ticketCost: charged.preview ? 0 : PATHFINDER_TICKET_COST,
        state: {
            levelId: level.id,
            difficulty: level.difficulty,
        },
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    };
    await db.collection(DIAMOND_GAME_SESSIONS_COLL).insertOne(doc);

    return {
        sessionId: doc._id.toHexString(),
        preview: charged.preview,
        level,
        balance: charged.account.balance,
        seasonPoints: charged.account.seasonPoints,
        dailyPlayCount: charged.dailyPlayCount,
        dailyGameLimit: charged.dailyGameLimit,
    };
}

export async function finishPathfinderGame(input: {
    domainId: string;
    uid: number;
    sessionId: string;
    program: unknown;
    giveUp?: boolean;
    now?: Date;
}) {
    await ensureDiamondIndexes();
    if (!ObjectId.isValid(input.sessionId)) {
        throw new DiamondGameError('invalid_session', 400, '无效的游戏会话');
    }
    const oid = new ObjectId(input.sessionId);
    const now = input.now || new Date();
    const session = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOne({
        _id: oid,
        domainId: input.domainId,
        uid: input.uid,
        gameId: 'pathfinder',
    });
    if (!session) {
        throw new DiamondGameError('session_not_found', 404, '未找到对应的代码寻路对局');
    }
    if (session.status !== 'active') {
        throw new DiamondGameError('session_not_active', 400, '该局代码寻路已结算');
    }

    const levelId = String((session.state as Record<string, unknown>)?.levelId || '');
    const level = PATHFINDER_LEVELS.find((lv) => lv.id === levelId) || PATHFINDER_LEVELS[0];
    const isKing = level.difficulty === 'king';

    const program: PathfinderBlock[] = Array.isArray(input.program)
        ? (input.program.slice(0, PATHFINDER_MAX_BLOCKS) as PathfinderBlock[])
        : [];
    const sim = input.giveUp
        ? {
            solved: false,
            blocksUsed: 0,
            stepsUsed: 0,
            collectedCount: 0,
            totalGems: level.gems.length,
            reachedGoal: false,
            failReason: '已放弃本关挑战',
            frames: [],
        }
        : simulatePathfinderProgram(level, program);

    // 未通关且非放弃时，允许学生继续修改代码重试（不结束会话）！
    if (!sim.solved && !input.giveUp) {
        return {
            sessionId: session._id.toHexString(),
            preview: session.preview,
            status: 'active' as const,
            solved: false,
            failReason: sim.failReason,
            blocksUsed: sim.blocksUsed,
            stepsUsed: sim.stepsUsed,
            collectedCount: sim.collectedCount,
            totalGems: sim.totalGems,
            frames: sim.frames,
        };
    }

    const closed = await db.collection(DIAMOND_GAME_SESSIONS_COLL).findOneAndUpdate(
        { _id: oid, status: 'active' },
        { $set: { status: 'finished', updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!closed) {
        throw new DiamondGameError('session_already_settled', 409, '该局状态已变更或已结算');
    }

    const reward = evaluatePathfinderReward(isKing, sim.blocksUsed, level.parBlocks, sim.solved);
    const acc = await getOrCreateAccount(input.domainId, input.uid, now);
    const tier = getTierByPoints(acc.seasonPoints);
    const effectiveTierId: DiamondTierId = closed.preview ? 'king' : tier.tierId;

    let finalBalance = acc.balance;
    let finalSeasonPoints = acc.seasonPoints;

    if (!closed.preview && reward.rewardDiamonds > 0) {
        const credited = await creditGameRewardDiamonds({
            domainId: input.domainId,
            uid: input.uid,
            amount: reward.rewardDiamonds,
            title: `代码指令寻路结算（${level.name} · ${reward.grade}）`,
            detail: `${reward.gradeTitle}，使用 ${sim.blocksUsed} 块指令，返还 +${reward.rewardDiamonds} 紫钻`,
            refId: closed._id.toHexString(),
            now,
        });
        finalBalance = credited.balance;
        finalSeasonPoints = credited.seasonPoints;
    }

    const drop = await settlePhase2Drop({
        domainId: input.domainId,
        uid: input.uid,
        preview: closed.preview,
        effectiveTierId,
        minRarity: reward.dropMinRarity,
        sourceLabel: `代码指令寻路（${level.name}）`,
        now,
    });
    if (drop.balanceAfter !== null) finalBalance = drop.balanceAfter;

    const payload = {
        sessionId: closed._id.toHexString(),
        preview: closed.preview,
        status: 'finished' as const,
        solved: sim.solved,
        levelName: level.name,
        isKing,
        blocksUsed: sim.blocksUsed,
        parBlocks: level.parBlocks,
        stepsUsed: sim.stepsUsed,
        grade: reward.grade,
        gradeTitle: reward.gradeTitle,
        rewardDiamonds: reward.rewardDiamonds,
        bonusItem: drop.bonusItem,
        isDuplicate: drop.isDuplicate,
        duplicateRefund: drop.duplicateRefund,
        totalDiamonds: reward.rewardDiamonds + drop.duplicateRefund,
        frames: sim.frames,
        balance: finalBalance,
        seasonPoints: finalSeasonPoints,
    };

    await db.collection(DIAMOND_GAME_SESSIONS_COLL).updateOne(
        { _id: closed._id },
        { $set: { result: payload, updatedAt: now } },
    );

    return payload;
}
