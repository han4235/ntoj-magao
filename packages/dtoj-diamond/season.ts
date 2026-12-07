import { Context, db, Logger, MessageModel, ObjectId } from 'hydrooj';
import {
    compareSeasonKeys,
    evaluateQuarterHonor,
    getPreviousSeasonKey,
    getSeasonKey,
    getSeasonLabel,
    getSoftInheritPoints,
    getTierByPoints,
    getTierDef,
    listCompletedQuartersBetween,
    SOFT_INHERIT_POINTS,
    type DiamondTierId,
    type QuarterMedalRecord,
    type SeasonHistoryEntry,
} from './rules';
import type { DiamondAccountDoc, DiamondLedgerDoc } from './store';

const logger = new Logger('dtoj-diamond-season');

const ACCOUNT_COLL = 'dtoj_diamond_account';
const LEDGER_COLL = 'dtoj_diamond_ledger';
const SETTLEMENT_BOOT_DELAY_MS = 20 * 1000;
const SETTLEMENT_INTERVAL_MS = 60 * 60 * 1000;
const SETTLEMENT_BATCH_SIZE = 200;

function domainDiamondUrl(domainId: string): string {
    return domainId === 'system'
        ? '/diamond'
        : `/d/${encodeURIComponent(domainId)}/diamond`;
}

/**
 * 懒结算单个账户到当前自然月赛季（UTC+8）。
 * 使用原子 CAS 条件 `{ _id, seasonKey: oldSeasonKey }` 保证并发访问绝不重复发奖。
 */
export async function settleAccountIfNeeded(
    account: DiamondAccountDoc,
    now: Date = new Date(),
): Promise<DiamondAccountDoc> {
    const currentSeasonKey = getSeasonKey(now);
    if (!account.seasonKey || compareSeasonKeys(account.seasonKey, currentSeasonKey) >= 0) {
        return account;
    }

    const settledSeasonKey = account.seasonKey;
    const settledTier = getTierByPoints(account.seasonPoints);
    const settledDef = getTierDef(settledTier.tierId);
    const settleBonus = settledDef.settleBonus;

    const highestTierOrder = Math.max(account.highestTierOrder || 0, settledTier.order);
    const highestTierId: DiamondTierId = settledTier.order >= (account.highestTierOrder || 0)
        ? settledTier.tierId
        : (account.highestTierId || 'bronze');

    const kingMarks = Array.isArray(account.kingMarks) ? account.kingMarks.slice() : [];
    if (settledTier.tierId === 'king' && !kingMarks.includes(settledSeasonKey)) {
        kingMarks.push(settledSeasonKey);
        kingMarks.sort();
    }

    const prevHistory = Array.isArray(account.seasonHistory) ? account.seasonHistory.slice() : [];
    const entry: SeasonHistoryEntry = {
        seasonKey: settledSeasonKey,
        seasonPoints: account.seasonPoints,
        tierId: settledTier.tierId,
        tierName: settledTier.tierName,
        kingStars: settledTier.kingStars,
        settleBonus,
        settledAt: now,
    };
    const historyBySeason = new Map<string, SeasonHistoryEntry>();
    for (const h of prevHistory) historyBySeason.set(h.seasonKey, h);
    historyBySeason.set(settledSeasonKey, entry);
    const nextHistory = [...historyBySeason.values()]
        .sort((a, b) => compareSeasonKeys(a.seasonKey, b.seasonKey))
        .slice(-24);

    // 季度荣誉勋章判定（跨越季度末月时自动结算）
    const existingQuarterMedals = Array.isArray(account.quarterMedals) ? account.quarterMedals.slice() : [];
    const existingQuarterKeys = new Set(existingQuarterMedals.map((m) => m.quarterKey));
    const completedQuarters = listCompletedQuartersBetween(settledSeasonKey, currentSeasonKey);
    const newQuarterMedals: QuarterMedalRecord[] = [];
    let quarterBonusTotal = 0;
    for (const q of completedQuarters) {
        if (existingQuarterKeys.has(q.quarterKey)) continue;
        const honor = evaluateQuarterHonor(q, nextHistory);
        if (honor) {
            newQuarterMedals.push({ ...honor, awardedAt: now });
            quarterBonusTotal += honor.bonusDiamonds;
        }
    }

    // 软继承：仅紧邻上月达到钻石/星耀/王者时，新月以白银 50 分起步
    const prevOfCurrent = getPreviousSeasonKey(currentSeasonKey);
    const softInherit = settledSeasonKey === prevOfCurrent
        ? getSoftInheritPoints(settledTier.tierId)
        : 0;

    const totalBalanceAdd = settleBonus + quarterBonusTotal;
    const nextPromotedTiers: DiamondTierId[] = softInherit >= SOFT_INHERIT_POINTS ? ['silver'] : [];

    const accounts = db.collection(ACCOUNT_COLL as any);
    const updated = await accounts.findOneAndUpdate(
        { _id: account._id, seasonKey: settledSeasonKey } as any,
        {
            $inc: {
                balance: totalBalanceAdd,
                lifetimeEarned: totalBalanceAdd,
            },
            $set: {
                seasonKey: currentSeasonKey,
                seasonPoints: softInherit,
                highestTierId,
                highestTierOrder,
                kingMarks,
                quarterMedals: [...existingQuarterMedals, ...newQuarterMedals],
                claimedMilestones: [],
                promotedTiers: nextPromotedTiers,
                seasonHistory: nextHistory,
                updatedAt: now,
            },
        } as any,
        { returnDocument: 'after' },
    ) as unknown as DiamondAccountDoc | null;

    if (!updated) {
        const latest = await accounts.findOne({ _id: account._id } as any) as unknown as DiamondAccountDoc | null;
        return latest || account;
    }

    const ledgerDocs: DiamondLedgerDoc[] = [];
    let runningBalance = (account.balance || 0);
    if (settleBonus > 0 || softInherit > 0 || account.seasonPoints > 0) {
        runningBalance += settleBonus;
        const parts = [`上月最终段位：${settledTier.fullName}（${account.seasonPoints}分）`];
        if (settleBonus > 0) parts.push(`赛季结算礼包 +${settleBonus} 紫钻`);
        if (softInherit > 0) parts.push(`触发软继承，新赛季白银 ${softInherit} 分起步`);
        ledgerDocs.push({
            _id: new ObjectId(),
            domainId: account.domainId,
            uid: account.uid,
            kind: 'season_settle',
            deltaBalance: settleBonus,
            deltaSeasonPoints: 0,
            balanceAfter: runningBalance,
            seasonPointsAfter: softInherit,
            seasonKey: currentSeasonKey,
            title: `${getSeasonLabel(settledSeasonKey)}结算`,
            detail: parts.join('；'),
            refId: settledSeasonKey,
            meta: {
                settledSeasonKey,
                settledTierId: settledTier.tierId,
                settledPoints: account.seasonPoints,
                softInherit,
            },
            createdAt: now,
        });
    }

    for (const medal of newQuarterMedals) {
        runningBalance += medal.bonusDiamonds;
        ledgerDocs.push({
            _id: new ObjectId(),
            domainId: account.domainId,
            uid: account.uid,
            kind: 'quarter_bonus',
            deltaBalance: medal.bonusDiamonds,
            deltaSeasonPoints: 0,
            balanceAfter: runningBalance,
            seasonPointsAfter: softInherit,
            seasonKey: currentSeasonKey,
            title: `荣获${medal.label}`,
            detail: `季度荣誉礼包 +${medal.bonusDiamonds} 紫钻，永久勋章已存入荣誉墙`,
            refId: medal.quarterKey,
            meta: { medalId: medal.medalId, tier: medal.tier },
            createdAt: now,
        });
    }

    if (ledgerDocs.length) {
        await db.collection(LEDGER_COLL as any).insertMany(ledgerDocs as any[]).catch((err) => {
            logger.warn('insert season settlement ledger failed: %o', err);
        });
    }

    if (totalBalanceAdd > 0 || newQuarterMedals.length > 0) {
        try {
            const url = domainDiamondUrl(account.domainId);
            const extras: string[] = [];
            if (settleBonus > 0) extras.push(`赛季礼包 +${settleBonus} 紫钻`);
            if (softInherit > 0) extras.push(`本月白银 ${softInherit} 分软继承起步`);
            for (const m of newQuarterMedals) {
                extras.push(`永久「${m.label}」+${m.bonusDiamonds} 紫钻`);
            }
            await MessageModel.send(
                1,
                account.uid,
                JSON.stringify({
                    message: '【紫钻赛季结算】你在 {0} 达到「{1}」，获得 {2}，快去紫钻大厅查看吧！',
                    params: [getSeasonLabel(settledSeasonKey), settledTier.fullName, extras.join('、')],
                    url,
                }),
                MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
            );
        } catch (err) {
            logger.warn('send season settlement notice failed for uid=%d: %o', account.uid, err);
        }
    }

    return updated;
}

/**
 * 扫描并批量结算停留在旧赛季的账户（供定时任务或运维调用）。
 */
export async function settlePendingAccounts(now: Date = new Date(), limit = SETTLEMENT_BATCH_SIZE): Promise<number> {
    const currentSeasonKey = getSeasonKey(now);
    const stale = await db.collection(ACCOUNT_COLL as any)
        .find({ seasonKey: { $lt: currentSeasonKey } })
        .limit(limit)
        .toArray() as unknown as DiamondAccountDoc[];
    let settled = 0;
    for (const acc of stale) {
        try {
            // eslint-disable-next-line no-await-in-loop
            await settleAccountIfNeeded(acc, now);
            settled += 1;
        } catch (err) {
            logger.warn('settle account %s failed: %o', acc._id, err);
        }
    }
    return settled;
}

/**
 * 注册 UTC+8 跨月自动结算后台任务（每小时检查一次；与访问时懒结算双保险）。
 */
export function registerDiamondSeasonJob(ctx: Context): void {
    let running = false;
    const runTick = async () => {
        if (running) return;
        running = true;
        try {
            const count = await settlePendingAccounts(new Date(), SETTLEMENT_BATCH_SIZE);
            if (count > 0) {
                logger.info('auto-settled %d diamond accounts to season %s', count, getSeasonKey());
            }
        } catch (err) {
            logger.warn('diamond season auto-settle tick failed: %o', err);
        } finally {
            running = false;
        }
    };

    const bootTimer = setTimeout(() => { void runTick(); }, SETTLEMENT_BOOT_DELAY_MS);
    bootTimer.unref?.();
    const intervalTimer = setInterval(() => { void runTick(); }, SETTLEMENT_INTERVAL_MS);
    intervalTimer.unref?.();

    (ctx as any)?.on?.('dispose', () => {
        clearTimeout(bootTimer);
        clearInterval(intervalTimer);
    });
}
