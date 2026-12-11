import { ObjectId } from 'mongodb';
import {
    ContestModel, Context, DomainModel, Logger, MessageModel, PERM, PRIV, ProblemModel, RecordModel, UserModel, db,
} from 'hydrooj';
import rating from 'hydrooj/src/lib/rating';
import {
    addProblemEntryToBuckets,
    calcArtworkEntryRaw,
    calcEffectiveRawFromBuckets,
    calcProblemEntryRaw,
    calcProblemRpFromRaw,
    canStandardProblemScoreRp,
    createEmptyRpBuckets,
    getLegacyProblemWeight,
    ProblemRpEntry,
    roundRpChange,
    RpBucketTotals,
} from 'hydrooj/src/lib/rpMath';
import { defaultTeacherDomainRole } from 'hydrooj/src/model/user';
import { loadJoycodeBaselineMap, refreshJoycodeRpForDomain } from 'dtoj-ui';

const logger = new Logger('dtoj-shop-monthly');

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Shanghai (UTC+8)
const MONTH_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const LEADERBOARD_CACHE_TTL_MS = 60 * 1000;
const LEADERBOARD_CACHE_MAX = 128;
const SETTLEMENT_INTERVAL_MS = 60 * 60 * 1000;
const SETTLEMENT_BOOT_DELAY_MS = 15 * 1000;
const SHOP_STAFF_PERMISSIONS = PERM.PERM_EDIT_DOMAIN | PERM.PERM_MANAGE_GROUP
    | PERM.PERM_MANAGE_GROUP_ALL | PERM.PERM_MANAGE_STUDENT;

export const SHOP_AWARDS_COLL = 'dtoj_shop_awards';
/** 自 2026-12 起商城月榜启用轨道二「每月归零的四车道月度活跃分」；2026-11 及更早历史月份冻结沿用旧口径不改动。 */
export const BUCKETED_RP_START_MONTH = '2026-12';

export interface MonthlyAwardTier {
    id: string;
    name: string;
    rankStart: number;
    rankEnd: number;
    minPrice: number;
    maxPrice: number;
}

export interface MonthlyLeaderboardRow {
    uid: number;
    uname: string;
    avatar: string;
    rank: number;
    rpDelta: number;
    currentRp: number;
}

export type ShopAwardStatus = 'available' | 'claimed' | 'expired' | 'revoked';

export interface ShopAwardDoc {
    _id: string;
    domainId: string;
    month: string;
    uid: number;
    uname: string;
    rank: number;
    rpDelta: number;
    tierId: string;
    tierName: string;
    minPrice: number;
    maxPrice: number;
    status: ShopAwardStatus;
    claimId?: string;
    expiresAt: Date;
    settledAt: Date;
    notifiedAt?: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_shop_awards: ShopAwardDoc;
    }
}

interface LeaderboardCacheEntry {
    expiresAt: number;
    rows: MonthlyLeaderboardRow[];
}

const leaderboardCache = new Map<string, LeaderboardCacheEntry>();

export function isShopRankingStaff(role: string, perm: bigint, priv: number): boolean {
    return role === 'root' || role === defaultTeacherDomainRole()
        || Boolean(priv & PRIV.PRIV_MANAGE_ALL_DOMAIN)
        || Boolean(perm & SHOP_STAFF_PERMISSIONS);
}

/** 计算距离领奖线的月度活跃分差额（保留最多 1 位小数，消除 IEEE-754 浮点尾数如 13.399999999999999）。 */
export function calcSprintGapToCutoff(
    inAwardZone: boolean,
    cutoffRpDelta: number | undefined,
    myRpDelta: number | undefined,
): number {
    if (inAwardZone) return 0;
    if (cutoffRpDelta === undefined || !Number.isFinite(cutoffRpDelta)) return 1;
    const myDelta = Number.isFinite(myRpDelta) ? Number(myRpDelta) : 0;
    return roundRpChange(Math.max(1, cutoffRpDelta - myDelta + 1));
}

function awardsColl() {
    return db.collection('dtoj_shop_awards');
}

function parseMonthKey(monthKey: string): { year: number; month: number } {
    const match = MONTH_KEY_RE.exec(String(monthKey || '').trim());
    if (!match) throw new Error(`Invalid monthKey: ${monthKey}`);
    return { year: Number(match[1]), month: Number(match[2]) };
}

function formatMonthKey(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
}

export function getCurrentMonthKey(now: Date | number = Date.now()): string {
    const ms = now instanceof Date ? now.getTime() : Number(now);
    const d = new Date(ms + TZ_OFFSET_MS);
    return formatMonthKey(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

export function getPreviousMonthKey(now: Date | number = Date.now()): string {
    const { year, month } = parseMonthKey(getCurrentMonthKey(now));
    return month === 1 ? formatMonthKey(year - 1, 12) : formatMonthKey(year, month - 1);
}

export function getMonthBoundsMs(monthKey: string): { startMs: number; endMs: number } {
    const { year, month } = parseMonthKey(monthKey);
    const startMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - TZ_OFFSET_MS;
    const endMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - TZ_OFFSET_MS;
    return { startMs, endMs };
}

export function getAwardExpiryDate(monthKey: string): Date {
    const { year, month } = parseMonthKey(monthKey);
    // End of the next calendar month in Asia/Shanghai (UTC+8): YYYY-(MM+1)-lastDay 23:59:59.999+08:00
    const nextNextMonthStartMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0) - TZ_OFFSET_MS;
    return new Date(nextNextMonthStartMs - 1);
}

async function computeProblemRpAtBounds(
    domainId: string,
    startMs: number,
    endMs: number,
    isCurrentMonth: boolean,
    useBucketedRp: boolean,
): Promise<{ start: Map<number, number>; end: Map<number, number> }> {
    const start = new Map<number, number>();
    const end = new Map<number, number>();
    const problems = await ProblemModel.getMulti('', {
        domainId,
        hidden: false,
        ...(!useBucketedRp ? { nAccept: { $gt: 0 } } : {}),
    }).project<ProblemRpEntry>({
        docId: 1, pid: 1, title: 1, tag: 1, owner: 1, difficulty: 1, nSubmit: 1, nAccept: 1, config: 1,
    }).toArray();
    if (!problems.length) return { start, end };

    const pmap = new Map<number, ProblemRpEntry>(problems.map((pdoc) => [pdoc.docId!, pdoc]));
    const oidStart = ObjectId.createFromTime(Math.floor(startMs / 1000));
    const oidEnd = ObjectId.createFromTime(
        isCurrentMonth ? Math.floor(endMs / 1000) + 1 : Math.floor(endMs / 1000),
    );
    const startDate = new Date(startMs);
    const endDate = new Date(endMs);

    const [rows, scratchRows, pythonArtworkRows] = await Promise.all([
        RecordModel.coll.aggregate<{
            _id: { uid: number; pid: number };
            scoreStart: number;
            scoreEnd: number;
        }>([
            { $match: {
                domainId,
                _id: { $lt: oidEnd },
                score: { $gt: 0 },
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            } },
            { $group: {
                _id: { uid: '$uid', pid: '$pid' },
                scoreEnd: { $max: '$score' },
                scoreStart: { $max: { $cond: [{ $lt: ['$_id', oidStart] }, '$score', 0] } },
            } },
        ]).toArray(),
        useBucketedRp
            ? db.collection('dtoj_scratch_problem_submission').aggregate<{
                _id: { uid: number; pid: number };
                tierEnd: number;
                tierStart: number;
            }>([
                { $match: {
                    domainId,
                    status: { $in: ['approved', 'partial'] },
                    reviewedAt: { $lt: endDate },
                } },
                { $group: {
                    _id: { uid: '$uid', pid: '$pid' },
                    tierEnd: { $max: { $cond: [{ $eq: ['$status', 'approved'] }, 2, 1] } },
                    tierStart: { $max: { $cond: [
                        { $lt: ['$reviewedAt', startDate] },
                        { $cond: [{ $eq: ['$status', 'approved'] }, 2, 1] },
                        0,
                    ] } },
                } },
            ]).toArray()
            : Promise.resolve([]),
        useBucketedRp
            ? db.collection('dtoj_turtle_artwork').aggregate<{
                _id: { uid: number; pid: number };
                tierEnd: number;
                tierStart: number;
            }>([
                { $match: {
                    domainId,
                    outcome: { $in: ['accepted', 'partial'] },
                    $or: [
                        { reviewedAt: { $lt: endDate } },
                        { reviewedAt: { $exists: false }, updatedAt: { $lt: endDate } },
                    ],
                } },
                { $group: {
                    _id: { uid: '$uid', pid: '$pid' },
                    tierEnd: { $max: { $cond: [{ $eq: ['$outcome', 'accepted'] }, 2, 1] } },
                    tierStart: { $max: { $cond: [
                        { $lt: [{ $ifNull: ['$reviewedAt', '$updatedAt'] }, startDate] },
                        { $cond: [{ $eq: ['$outcome', 'accepted'] }, 2, 1] },
                        0,
                    ] } },
                } },
            ]).toArray()
            : Promise.resolve([]),
    ]);

    if (!useBucketedRp) {
        const rawStart = new Map<number, number>();
        const rawEnd = new Map<number, number>();
        for (const row of rows) {
            const uid = row._id.uid;
            const pdoc = pmap.get(row._id.pid);
            if (!pdoc || pdoc.owner === uid) continue;
            const weight = getLegacyProblemWeight(pdoc);
            if (row.scoreStart > 0) {
                rawStart.set(uid, (rawStart.get(uid) ?? 0) + Math.min(row.scoreStart, 100) * weight);
            }
            if (row.scoreEnd > 0) {
                rawEnd.set(uid, (rawEnd.get(uid) ?? 0) + Math.min(row.scoreEnd, 100) * weight);
            }
        }
        for (const [uid, raw] of rawStart) start.set(uid, calcProblemRpFromRaw(raw));
        for (const [uid, raw] of rawEnd) end.set(uid, calcProblemRpFromRaw(raw));
        return { start, end };
    }

    // 轨道二（月度活跃分）：每月 1 号从 0 起跑，仅对本月净新增题目有效分按四车道满额线折算（不截全局 174.6），老生新生公平起跑
    const pairRaws = new Map<string, { uid: number; pid: number; rawStart: number; rawEnd: number }>();
    const upsertPairRaw = (uid: number, pid: number, rawStart: number, rawEnd: number) => {
        const key = `${uid}:${pid}`;
        const existing = pairRaws.get(key);
        if (!existing) {
            pairRaws.set(key, { uid, pid, rawStart, rawEnd });
        } else {
            if (rawStart > existing.rawStart) existing.rawStart = rawStart;
            if (rawEnd > existing.rawEnd) existing.rawEnd = rawEnd;
        }
    };
    for (const row of rows) {
        const uid = row._id.uid;
        const pdoc = pmap.get(row._id.pid);
        if (!pdoc || pdoc.owner === uid || !canStandardProblemScoreRp(pdoc)) continue;
        upsertPairRaw(
            uid,
            row._id.pid,
            row.scoreStart > 0 ? calcProblemEntryRaw(pdoc, Math.min(row.scoreStart, 100)) : 0,
            row.scoreEnd > 0 ? calcProblemEntryRaw(pdoc, Math.min(row.scoreEnd, 100)) : 0,
        );
    }
    for (const row of [...scratchRows, ...pythonArtworkRows]) {
        const uid = row._id.uid;
        const pdoc = pmap.get(row._id.pid);
        if (!pdoc || pdoc.owner === uid) continue;
        const rawStart = row.tierStart >= 2
            ? calcArtworkEntryRaw(pdoc, 'approved')
            : (row.tierStart === 1 ? calcArtworkEntryRaw(pdoc, 'partial') : 0);
        const rawEnd = row.tierEnd >= 2
            ? calcArtworkEntryRaw(pdoc, 'approved')
            : (row.tierEnd === 1 ? calcArtworkEntryRaw(pdoc, 'partial') : 0);
        if (rawStart > 0 || rawEnd > 0) upsertPairRaw(uid, row._id.pid, rawStart, rawEnd);
    }

    const monthBuckets = new Map<number, RpBucketTotals>();
    for (const item of pairRaws.values()) {
        const pdoc = pmap.get(item.pid);
        if (!pdoc) continue;
        const deltaRaw = item.rawEnd - item.rawStart;
        if (deltaRaw <= 0) continue;
        let b = monthBuckets.get(item.uid);
        if (!b) {
            b = createEmptyRpBuckets();
            monthBuckets.set(item.uid, b);
        }
        addProblemEntryToBuckets(b, pdoc, deltaRaw);
    }
    for (const [uid, b] of monthBuckets) {
        end.set(uid, calcEffectiveRawFromBuckets(b));
    }
    return { start, end };
}

async function computeContestRpAt(domainId: string, cutoffMs: number): Promise<Map<number, number>> {
    const result = new Map<number, number>();
    const contests = await ContestModel.getMulti('', {
        domainId,
        rated: true,
        endAt: { $lte: new Date(cutoffMs) },
    }).limit(10).toArray();
    if (!contests.length) return result;

    const udict: Record<number, number> = {};
    for (const tdoc of contests.reverse()) {
        const query = { docId: tdoc.docId, journal: { $ne: null } };
        // eslint-disable-next-line no-await-in-loop
        if (!await ContestModel.countStatus(tdoc.domainId, query)) continue;
        const rule = ContestModel.RULES[tdoc.rule];
        if (!rule) continue;
        const cursor = ContestModel.getMultiStatus(tdoc.domainId, query).sort(rule.statusSort);
        // eslint-disable-next-line no-await-in-loop
        const rankedTsdocs = await rule.ranked(tdoc, cursor);
        const users = rankedTsdocs.map((item) => ({
            uid: item[1].uid,
            rank: item[0],
            old: udict[item[1].uid] ?? 1500,
        }));
        for (const u of rating(users)) udict[u.uid] = u.new;
    }
    for (const [uidStr, val] of Object.entries(udict)) {
        result.set(Number(uidStr), Math.max(1, val / 4 - 375));
    }
    return result;
}

function normalizeExcludeUids(excludeUids?: number[]): number[] {
    if (!Array.isArray(excludeUids) || !excludeUids.length) return [];
    const unique = new Set<number>();
    for (const raw of excludeUids) {
        const uid = Number(raw);
        if (Number.isSafeInteger(uid) && uid > 0) unique.add(uid);
    }
    return [...unique].sort((a, b) => a - b);
}

export async function computeMonthlyDeltaLeaderboard(
    domainId: string,
    monthKey: string,
    excludeUids?: number[],
): Promise<MonthlyLeaderboardRow[]> {
    const { startMs, endMs } = getMonthBoundsMs(monthKey);
    const nowMs = Date.now();
    if (startMs > nowMs) return [];

    const isCurrentMonth = monthKey === getCurrentMonthKey(nowMs);
    const normalizedExcludes = normalizeExcludeUids(excludeUids);
    const cacheKey = `${domainId}:${monthKey}:${normalizedExcludes.join(',')}`;
    if (isCurrentMonth) {
        const cached = leaderboardCache.get(cacheKey);
        if (cached && cached.expiresAt > nowMs) {
            return cached.rows.map((r) => ({ ...r }));
        }
    }

    if (isCurrentMonth) {
        await refreshJoycodeRpForDomain(domainId);
    }

    const periodEndMs = isCurrentMonth ? nowMs : endMs;
    const startCutoffMs = startMs - 1;
    const endCutoffMs = isCurrentMonth ? periodEndMs : endMs - 1;

    const [domainUsers, roles, problemRp, contestStart, contestEnd] = await Promise.all([
        db.collection('domain.user')
            .find({ domainId, uid: { $gt: 1 }, join: true })
            .project<{ uid: number; rp?: number; role?: string; rpInfo?: Record<string, unknown> }>({
                uid: 1, rp: 1, role: 1, rpInfo: 1,
            })
            .toArray(),
        DomainModel.getRoles(domainId),
        computeProblemRpAtBounds(domainId, startMs, periodEndMs, isCurrentMonth, monthKey >= BUCKETED_RP_START_MONTH),
        computeContestRpAt(domainId, startCutoffMs),
        computeContestRpAt(domainId, endCutoffMs),
    ]);

    if (!domainUsers.length) return [];

    const excludeSet = new Set(normalizedExcludes);
    const rolePermMap = new Map<string, bigint>(
        roles.map((r: { _id: string; perm: bigint | string }) => [r._id, BigInt(r.perm)]),
    );

    const candidateDocs = domainUsers.filter((d) => !excludeSet.has(d.uid));
    if (!candidateDocs.length) return [];

    const candidateUids = candidateDocs.map((d) => d.uid);
    const udocs = await UserModel.getMulti(
        { _id: { $in: candidateUids } },
        ['_id', 'uname', 'mail', 'priv', 'avatar'],
    ).toArray();
    const udocByUid = new Map(udocs.map((u) => [u._id, u]));

    const eligibleDocs: Array<{
        uid: number;
        uname: string;
        avatar: string;
        currentRp: number;
        currentJoycodeRp: number;
    }> = [];

    for (const dudoc of candidateDocs) {
        const udoc = udocByUid.get(dudoc.uid);
        if (!udoc) continue;
        const priv = Number(udoc.priv) || 0;
        if (!(priv & PRIV.PRIV_USER_PROFILE)) continue;
        const role = dudoc.role || 'default';
        if (isShopRankingStaff(role, rolePermMap.get(role) ?? 0n, priv)) continue;

        eligibleDocs.push({
            uid: dudoc.uid,
            uname: udoc.uname,
            avatar: (udoc as any).avatar || (udoc.mail ? `gravatar:${udoc.mail}` : ''),
            currentRp: roundRpChange(Number(dudoc.rp) || 0),
            currentJoycodeRp: Number(dudoc.rpInfo?.joycode) || 0,
        });
    }

    if (!eligibleDocs.length) return [];

    const eligibleUids = eligibleDocs.map((d) => d.uid);
    const currentJoycodeByUid = new Map(eligibleDocs.map((d) => [d.uid, d.currentJoycodeRp]));
    const joycodeBaselines = await loadJoycodeBaselineMap(
        eligibleUids,
        [startCutoffMs, endCutoffMs],
        currentJoycodeByUid,
    );

    const rows: MonthlyLeaderboardRow[] = [];
    for (const doc of eligibleDocs) {
        const [joyStart, joyEnd] = joycodeBaselines.get(doc.uid) ?? [0, 0];
        const rpStart = (problemRp.start.get(doc.uid) ?? 0) + (contestStart.get(doc.uid) ?? 0) + joyStart;
        const rpEnd = (problemRp.end.get(doc.uid) ?? 0) + (contestEnd.get(doc.uid) ?? 0) + joyEnd;
        const rpDelta = roundRpChange(rpEnd - rpStart);
        if (rpDelta <= 0) continue;
        rows.push({
            uid: doc.uid,
            uname: doc.uname,
            avatar: doc.avatar,
            rank: 0,
            rpDelta,
            currentRp: doc.currentRp,
        });
    }

    rows.sort((a, b) => {
        if (b.rpDelta !== a.rpDelta) return b.rpDelta - a.rpDelta;
        if (b.currentRp !== a.currentRp) return b.currentRp - a.currentRp;
        return a.uid - b.uid;
    });
    for (let i = 0; i < rows.length; i++) {
        rows[i].rank = i + 1;
    }

    if (isCurrentMonth) {
        if (leaderboardCache.size >= LEADERBOARD_CACHE_MAX) {
            leaderboardCache.clear();
        }
        leaderboardCache.set(cacheKey, {
            expiresAt: Date.now() + LEADERBOARD_CACHE_TTL_MS,
            rows: rows.map((r) => ({ ...r })),
        });
    }

    return rows;
}

function findTierForRank(tiers: MonthlyAwardTier[], rank: number): MonthlyAwardTier | null {
    for (const tier of tiers) {
        if (tier.rankStart <= 0 || tier.rankEnd <= 0) continue;
        if (rank >= tier.rankStart && rank <= tier.rankEnd) return tier;
    }
    return null;
}

async function expireOverdueAwards(domainId: string, uid?: number): Promise<void> {
    const filter: Record<string, unknown> = {
        domainId,
        status: 'available',
        expiresAt: { $lte: new Date() },
    };
    if (typeof uid === 'number') filter.uid = uid;
    await awardsColl().updateMany(filter, { $set: { status: 'expired' } });
}

function awardDocId(domainId: string, monthKey: string, uid: number): string {
    return `${domainId}:${monthKey}:${uid}`;
}

function formatUtc8Date(date: Date): string {
    const d = new Date(date.getTime() + TZ_OFFSET_MS);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export async function notifyAwardWinners(domainId: string, awards: ShopAwardDoc[]): Promise<void> {
    if (!awards.length) return;
    const url = domainId === 'system'
        ? '/coin/shop'
        : `/d/${encodeURIComponent(domainId)}/coin/shop`;

    for (const award of awards) {
        if (award.status !== 'available') continue;
        // eslint-disable-next-line no-await-in-loop
        const locked = await awardsColl().findOneAndUpdate(
            { _id: award._id, status: 'available', notifiedAt: { $exists: false } },
            { $set: { notifiedAt: new Date() } },
        );
        if (!locked) continue;

        const expiryDate = award.expiresAt instanceof Date ? award.expiresAt : new Date(award.expiresAt);
        const expiryStr = formatUtc8Date(expiryDate);
        try {
            const content = JSON.stringify({
                message: '恭喜！你在 {0} 月度 RP 增量榜排名第 {1} 名，获得「{2}」档位礼物领奖资格（有效期至 {3}），快去神秘商店挑选心仪礼物吧！',
                params: [award.month, String(award.rank), award.tierName, expiryStr],
                url,
            });
            // eslint-disable-next-line no-await-in-loop
            await MessageModel.send(
                1,
                award.uid,
                content,
                MessageModel.FLAG_UNREAD | MessageModel.FLAG_I18N,
            );
        } catch (err) {
            logger.warn(
                'notifyAwardWinners failed for %s: %s',
                award._id,
                err instanceof Error ? err.message : String(err),
            );
            // eslint-disable-next-line no-await-in-loop
            await awardsColl().updateOne(
                { _id: award._id },
                { $unset: { notifiedAt: '' } },
            ).catch(() => {});
        }
    }
}

export async function settleMonthAwards(
    domainId: string,
    monthKey: string,
    tiers: MonthlyAwardTier[],
    excludeUids?: number[],
    options?: { force?: boolean },
): Promise<ShopAwardDoc[]> {
    parseMonthKey(monthKey);
    await expireOverdueAwards(domainId);

    const existing = await awardsColl()
        .find({ domainId, month: monthKey })
        .sort({ rank: 1, uid: 1 })
        .toArray();
    if (existing.length > 0 && !options?.force) {
        return existing;
    }
    if (!tiers.length) return existing;

    const maxRank = Math.max(...tiers.map((t) => Number(t.rankEnd) || 0));
    if (maxRank <= 0) return existing;

    const revokedUids = existing.filter((a) => a.status === 'revoked').map((a) => a.uid);
    const claimedByUid = new Map(existing.filter((a) => a.status === 'claimed').map((a) => [a.uid, a]));
    const effectiveExcludes = normalizeExcludeUids([...(excludeUids || []), ...revokedUids]);

    const leaderboard = await computeMonthlyDeltaLeaderboard(domainId, monthKey, effectiveExcludes);
    const settledAt = new Date();
    const expiresAt = getAwardExpiryDate(monthKey);
    const initialStatus: ShopAwardStatus = expiresAt.getTime() <= settledAt.getTime() ? 'expired' : 'available';

    if (options?.force) {
        await awardsColl().deleteMany({
            domainId,
            month: monthKey,
            status: { $in: ['available', 'expired'] },
        });
    }

    for (const row of leaderboard) {
        if (row.rank > maxRank) break;
        const tier = findTierForRank(tiers, row.rank);
        if (!tier) continue;
        if (claimedByUid.has(row.uid)) continue;

        const doc: ShopAwardDoc = {
            _id: awardDocId(domainId, monthKey, row.uid),
            domainId,
            month: monthKey,
            uid: row.uid,
            uname: row.uname,
            rank: row.rank,
            rpDelta: row.rpDelta,
            tierId: tier.id,
            tierName: tier.name,
            minPrice: tier.minPrice,
            maxPrice: tier.maxPrice,
            status: initialStatus,
            expiresAt,
            settledAt,
        };
        if (options?.force) {
            // eslint-disable-next-line no-await-in-loop
            await awardsColl().replaceOne({ _id: doc._id }, doc, { upsert: true });
        } else {
            // eslint-disable-next-line no-await-in-loop
            await awardsColl().updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
        }
    }

    const settled = await getMonthAwards(domainId, monthKey);
    await notifyAwardWinners(domainId, settled);
    return settled;
}

export async function getMonthAwards(domainId: string, monthKey: string): Promise<ShopAwardDoc[]> {
    parseMonthKey(monthKey);
    await expireOverdueAwards(domainId);
    return awardsColl()
        .find({ domainId, month: monthKey })
        .sort({ rank: 1, uid: 1 })
        .toArray();
}

export async function getUserAvailableAwards(domainId: string, uid: number): Promise<ShopAwardDoc[]> {
    await expireOverdueAwards(domainId, uid);
    return awardsColl()
        .find({
            domainId,
            uid,
            status: 'available',
            expiresAt: { $gt: new Date() },
        })
        .sort({ month: -1, rank: 1 })
        .toArray();
}

export async function revokeAwardAndPromote(
    domainId: string,
    monthKey: string,
    targetUid: number,
    tiers: MonthlyAwardTier[],
    excludeUids?: number[],
): Promise<{ revoked: ShopAwardDoc | null; promoted: ShopAwardDoc | null; awards: ShopAwardDoc[] }> {
    parseMonthKey(monthKey);
    await expireOverdueAwards(domainId);

    const targetId = awardDocId(domainId, monthKey, targetUid);
    const existingTarget = await awardsColl().findOne({ _id: targetId });
    if (!existingTarget) {
        return { revoked: null, promoted: null, awards: await getMonthAwards(domainId, monthKey) };
    }
    if (existingTarget.status === 'revoked') {
        return { revoked: existingTarget, promoted: null, awards: await getMonthAwards(domainId, monthKey) };
    }

    const revoked = await awardsColl().findOneAndUpdate(
        { _id: targetId },
        { $set: { status: 'revoked' } },
        { returnDocument: 'after' },
    );

    const currentAwards = await awardsColl().find({ domainId, month: monthKey }).toArray();
    const occupiedUids = new Set(currentAwards.map((a) => a.uid));
    const leaderboard = await computeMonthlyDeltaLeaderboard(domainId, monthKey, excludeUids);
    const candidate = leaderboard.find((row) => !occupiedUids.has(row.uid));

    let promoted: ShopAwardDoc | null = null;
    if (candidate) {
        const tier = findTierForRank(tiers, existingTarget.rank) ?? {
            id: existingTarget.tierId,
            name: existingTarget.tierName,
            rankStart: existingTarget.rank,
            rankEnd: existingTarget.rank,
            minPrice: existingTarget.minPrice,
            maxPrice: existingTarget.maxPrice,
        };
        const settledAt = new Date();
        const expiresAt = getAwardExpiryDate(monthKey);
        const doc: ShopAwardDoc = {
            _id: awardDocId(domainId, monthKey, candidate.uid),
            domainId,
            month: monthKey,
            uid: candidate.uid,
            uname: candidate.uname,
            rank: existingTarget.rank,
            rpDelta: candidate.rpDelta,
            tierId: tier.id,
            tierName: tier.name,
            minPrice: tier.minPrice,
            maxPrice: tier.maxPrice,
            status: expiresAt.getTime() <= settledAt.getTime() ? 'expired' : 'available',
            expiresAt,
            settledAt,
        };
        await awardsColl().updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
        promoted = doc;
        await notifyAwardWinners(domainId, [promoted]);
    }

    return {
        revoked,
        promoted,
        awards: await getMonthAwards(domainId, monthKey),
    };
}

function isAfterMonthlySettlementCutoff(nowMs = Date.now()): boolean {
    const d = new Date(nowMs + TZ_OFFSET_MS);
    return d.getUTCDate() > 1 || d.getUTCHours() > 0 || d.getUTCMinutes() >= 5;
}

export function registerMonthlySettlementJob(
    ctx: Context,
    getConfig: (domainId: string) => Promise<{ tiers: MonthlyAwardTier[]; excludeUids: number[] }>,
): void {
    const settledDomains = new Set<string>();
    let running = false;

    const runCheck = async () => {
        if (running || !isAfterMonthlySettlementCutoff()) return;
        running = true;
        try {
            const prevMonth = getPreviousMonthKey();
            const domains = await db.collection('domain')
                .find({})
                .project<{ _id: string }>({ _id: 1 })
                .toArray();
            for (const { _id: domainId } of domains) {
                if (!domainId) continue;
                const key = `${domainId}:${prevMonth}`;
                if (settledDomains.has(key)) continue;
                try {
                    // eslint-disable-next-line no-await-in-loop
                    await expireOverdueAwards(domainId);
                    // eslint-disable-next-line no-await-in-loop
                    const exists = await awardsColl().findOne(
                        { domainId, month: prevMonth },
                        { projection: { _id: 1 } },
                    );
                    if (!exists) {
                        // eslint-disable-next-line no-await-in-loop
                        const cfg = await getConfig(domainId);
                        if (cfg?.tiers?.length) {
                            // eslint-disable-next-line no-await-in-loop
                            await settleMonthAwards(domainId, prevMonth, cfg.tiers, cfg.excludeUids);
                        }
                    }
                    settledDomains.add(key);
                } catch (err) {
                    logger.warn(
                        'auto-settle %s/%s failed: %s',
                        domainId,
                        prevMonth,
                        err instanceof Error ? err.message : String(err),
                    );
                }
            }
        } catch (err) {
            logger.warn(
                'monthly settlement job failed: %s',
                err instanceof Error ? err.message : String(err),
            );
        } finally {
            running = false;
        }
    };

    const bootTimer = setTimeout(() => { void runCheck(); }, SETTLEMENT_BOOT_DELAY_MS);
    bootTimer.unref?.();
    const intervalTimer = setInterval(() => { void runCheck(); }, SETTLEMENT_INTERVAL_MS);
    intervalTimer.unref?.();

    (ctx as any)?.on?.('dispose', () => {
        clearTimeout(bootTimer);
        clearInterval(intervalTimer);
    });
}
