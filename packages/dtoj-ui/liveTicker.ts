import {
    Context,
    db,
    Handler,
    param,
    PRIV,
    ProblemModel,
    RecordModel,
    Types,
    UserModel,
} from 'hydrooj';

export type LiveTickerTier = 'SSR' | 'SR' | 'R';
export type LiveTickerTheme = 'purple' | 'gold' | 'blue' | 'orange' | 'green';

export interface LiveTickerItem {
    id: string;
    tier: LiveTickerTier;
    theme: LiveTickerTheme;
    tag: string;
    uid: number;
    user: string;
    textBefore: string;
    linkText: string;
    linkUrl: string;
    textAfter: string;
    reward: string;
    createdAt: number;
    cheers: number;
}

interface CachedFeed {
    expiresAt: number;
    items: LiveTickerItem[];
}

const FEED_CACHE_TTL_MS = 15_000;
const RECENT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_FEED_ITEMS = 18;
const MAX_NORMAL_AC_ITEMS = 4;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

const feedCache = new Map<string, CachedFeed>();
const cheerCounts = new Map<string, number>();
const cheeredUsers = new Map<string, Set<string>>();

function domainPrefix(domainId: string): string {
    return domainId && domainId !== 'system' ? `/d/${encodeURIComponent(domainId)}` : '';
}

function clipText(raw: unknown, maxLen: number): string {
    const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
    return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function getShanghaiParts(ts: number): { dayKey: string; hour: number; minute: number } {
    const d = new Date(ts + SHANGHAI_OFFSET_MS);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return {
        dayKey: `${y}-${m}-${day}`,
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
    };
}

function cheerKey(domainId: string, eventId: string): string {
    return `${domainId}:${eventId}`;
}

export function getCheerCount(domainId: string, eventId: string): number {
    return cheerCounts.get(cheerKey(domainId, eventId)) || 0;
}

export function recordCheer(
    domainId: string,
    eventId: string,
    actorKey: string,
): { count: number; alreadyCheered: boolean } {
    const key = cheerKey(domainId, eventId);
    let voters = cheeredUsers.get(key);
    if (!voters) {
        if (cheeredUsers.size > 500) {
            const oldest = cheeredUsers.keys().next().value;
            if (oldest) {
                cheeredUsers.delete(oldest);
                cheerCounts.delete(oldest);
            }
        }
        voters = new Set<string>();
        cheeredUsers.set(key, voters);
    }
    if (voters.has(actorKey)) {
        return { count: cheerCounts.get(key) || 0, alreadyCheered: true };
    }
    voters.add(actorKey);
    const next = (cheerCounts.get(key) || 0) + 1;
    cheerCounts.set(key, next);
    return { count: next, alreadyCheered: false };
}

export function formatLedgerTickerItem(
    doc: any,
    domainId: string,
    userName: string,
    opts?: { attempts?: number },
): LiveTickerItem | null {
    const prefix = domainPrefix(domainId);
    const createdAt = doc?.createdAt ? new Date(doc.createdAt).getTime() : 0;
    const id = `ledger:${String(doc?._id || '')}`;
    const uid = Number(doc?.uid) || 0;
    const kind = String(doc?.kind || '');
    const delta = Number(doc?.deltaBalance) || 0;
    const title = clipText(doc?.title, 44);
    const meta = (doc?.meta && typeof doc.meta === 'object') ? doc.meta : {};
    const cheers = getCheerCount(domainId, id);

    if (!uid || !createdAt) return null;

    if (kind === 'first_ac') {
        const isCrit = Boolean(meta.isCrit);
        const pid = Number(meta.pid) || 0;
        const attempts = Math.max(0, Math.floor(Number(opts?.attempts) || 0));
        const cleanProb = clipText(
            title.replace(/^(首 AC 掉落|客观题满分|Scratch 作品通过)\s*·\s*/, '').replace(/（双倍暴击！）$/, ''),
            26,
        ) || (pid ? `题目 #${pid}` : '新题');
        const linkUrl = pid ? `${prefix}/p/${pid}` : `${prefix}/diamond`;

        if (isCrit && attempts >= 4) {
            return {
                id,
                tier: 'SSR',
                theme: 'purple',
                tag: '⚡ 绝杀暴击',
                uid,
                user: userName,
                textBefore: `死磕 ${attempts} 次绝杀`,
                linkText: cleanProb,
                linkUrl,
                textAfter: '还触发 2× 幸运暴击',
                reward: `+${delta} 💎`,
                createdAt,
                cheers,
            };
        }
        if (isCrit) {
            return {
                id,
                tier: 'SSR',
                theme: 'purple',
                tag: '⚡ 紫钻暴击',
                uid,
                user: userName,
                textBefore: '首 A 拿下',
                linkText: cleanProb,
                linkUrl,
                textAfter: '触发 2× 幸运暴击',
                reward: `+${delta} 💎`,
                createdAt,
                cheers,
            };
        }
        if (attempts >= 4) {
            return {
                id,
                tier: 'SR',
                theme: 'orange',
                tag: '🔥 错题绝杀',
                uid,
                user: userName,
                textBefore: `死磕 ${attempts} 次终于拿下`,
                linkText: cleanProb,
                linkUrl,
                textAfter: '毅力拉满收获',
                reward: delta > 0 ? `+${delta} 💎` : '逆袭 AC',
                createdAt,
                cheers,
            };
        }
        if (delta <= 0) return null;

        // 同窗在场感：深夜卷王（22:00-05:00）与清晨早鸟（05:00-07:30）
        const { hour, minute } = getShanghaiParts(createdAt);
        const isLateNight = hour >= 22 || hour < 5;
        const isEarlyBird = hour >= 5 && (hour < 7 || (hour === 7 && minute <= 30));
        if (isLateNight) {
            return {
                id,
                tier: 'SR',
                theme: 'blue',
                tag: '🌙 深夜卷王',
                uid,
                user: userName,
                textBefore: '深夜还在冲刺，一举拿下',
                linkText: cleanProb,
                linkUrl,
                textAfter: '收获掉落',
                reward: `+${delta} 💎`,
                createdAt,
                cheers,
            };
        }
        if (isEarlyBird) {
            return {
                id,
                tier: 'SR',
                theme: 'orange',
                tag: '🌅 早起打卡',
                uid,
                user: userName,
                textBefore: '清晨早起刷题，抢先拿下',
                linkText: cleanProb,
                linkUrl,
                textAfter: '收获掉落',
                reward: `+${delta} 💎`,
                createdAt,
                cheers,
            };
        }

        return {
            id,
            tier: 'R',
            theme: 'green',
            tag: '💎 首AC掉钻',
            uid,
            user: userName,
            textBefore: '首次通过',
            linkText: cleanProb,
            linkUrl,
            textAfter: '收获掉落',
            reward: `+${delta} 💎`,
            createdAt,
            cheers,
        };
    }

    if (kind === 'promote_bonus') {
        const tierMatch = title.match(/「([^」]+)」/);
        const tierName = tierMatch ? tierMatch[1] : '新段位';
        return {
            id,
            tier: 'SSR',
            theme: 'blue',
            tag: '👑 段位晋级',
            uid,
            user: userName,
            textBefore: '强势晋级',
            linkText: `「${tierName}」`,
            linkUrl: `${prefix}/diamond`,
            textAfter: '喜提晋级礼盒',
            reward: delta > 0 ? `+${delta} 💎` : '段位突破',
            createdAt,
            cheers,
        };
    }

    if (kind === 'milestone') {
        const isShopUnlock = title.includes('闪卡图鉴兑换');
        return {
            id,
            tier: isShopUnlock ? 'SSR' : 'SR',
            theme: isShopUnlock ? 'gold' : 'purple',
            tag: isShopUnlock ? '🎁 闪卡换礼' : '🏆 荣耀里程碑',
            uid,
            user: userName,
            textBefore: '达成',
            linkText: clipText(title, 24),
            linkUrl: isShopUnlock ? `${prefix}/coin/shop` : `${prefix}/diamond#cards`,
            textAfter: isShopUnlock ? '解锁神秘商店免费挑礼' : '解锁荣耀奖励',
            reward: delta > 0 ? `+${delta} 💎` : '稀缺资格',
            createdAt,
            cheers,
        };
    }

    if (kind === 'game_reward' && delta >= 5) {
        return {
            id,
            tier: delta >= 12 ? 'SSR' : 'SR',
            theme: 'purple',
            tag: '🎰 游乐场欧皇',
            uid,
            user: userName,
            textBefore: '在',
            linkText: '紫钻游乐场',
            linkUrl: `${prefix}/diamond`,
            textAfter: `${clipText(title, 18)} 赢走`,
            reward: `+${delta} 💎`,
            createdAt,
            cheers,
        };
    }

    if (kind === 'weekly_quest' || kind === 'weekly_streak') {
        return {
            id,
            tier: 'SR',
            theme: 'orange',
            tag: kind === 'weekly_quest' ? '🔥 主线全通' : '🔥 周连胜',
            uid,
            user: userName,
            textBefore: '达成',
            linkText: kind === 'weekly_quest' ? '本周 4 关闯关全通' : clipText(title.replace(/^周学习连胜奖励\s*·\s*/, ''), 20),
            linkUrl: `${prefix}/study`,
            textAfter: '斩获坚持奖励',
            reward: delta > 0 ? `+${delta} 💎` : '毅力拉满',
            createdAt,
            cheers,
        };
    }

    if (kind === 'daily_checkin') {
        const streak = Math.max(0, Math.floor(Number(meta.streak) || 0));
        const isGreat = Boolean(meta.isGreat);
        if (streak >= 3) {
            const isMajorStreak = streak >= 14;
            return {
                id,
                tier: isMajorStreak ? 'SSR' : 'SR',
                theme: isMajorStreak ? 'gold' : 'orange',
                tag: isMajorStreak ? '🔥 打卡大神' : '🔥 连续打卡',
                uid,
                user: userName,
                textBefore: isGreat ? `抽中「${clipText(meta.fortuneLevel || '大吉', 6)}」并达成` : '达成',
                linkText: `连续打卡 ${streak} 天`,
                linkUrl: `${prefix}/study`,
                textAfter: isMajorStreak ? '自律值封神' : '坚持不断签',
                reward: delta > 0 ? `+${delta} 💎` : `${streak}天连签`,
                createdAt,
                cheers,
            };
        }
        if (isGreat) {
            return {
                id,
                tier: 'R',
                theme: 'green',
                tag: '🍀 今日大吉',
                uid,
                user: userName,
                textBefore: '今日学习通行证抽中',
                linkText: `§ ${clipText(meta.fortuneLevel || '大吉', 8)} §`,
                linkUrl: `${prefix}/study`,
                textAfter: '欧气满满',
                reward: delta > 0 ? `+${delta} 💎` : '好运连连',
                createdAt,
                cheers,
            };
        }
    }

    if (kind === 'daily_checkin_fortune_bonus' && title.includes('逆天改命')) {
        return {
            id,
            tier: 'SR',
            theme: 'orange',
            tag: '⚡ 逆天改命',
            uid,
            user: userName,
            textBefore: '抽中凶签后 AC 破局',
            linkText: '逆天改命成功',
            linkUrl: `${prefix}/study`,
            textAfter: '反手拿下',
            reward: delta > 0 ? `+${delta} 💎` : '改命成功',
            createdAt,
            cheers,
        };
    }

    if (kind === 'teacher_adjust' && delta > 0) {
        return {
            id,
            tier: 'SR',
            theme: 'gold',
            tag: '🌟 课堂嘉奖',
            uid,
            user: userName,
            textBefore: '获老师课堂表扬，奖励',
            linkText: '紫钻嘉奖',
            linkUrl: `${prefix}/diamond`,
            textAfter: '',
            reward: `+${delta} 💎`,
            createdAt,
            cheers,
        };
    }

    return null;
}

export function sortAndBalanceTickerItems(rawItems: LiveTickerItem[], limit = MAX_FEED_ITEMS): LiveTickerItem[] {
    const dedup = new Map<string, LiveTickerItem>();
    for (const item of rawItems) {
        if (!item?.id || dedup.has(item.id)) continue;
        dedup.set(item.id, item);
    }

    const sorted = [...dedup.values()].sort((a, b) => b.createdAt - a.createdAt);
    const result: LiveTickerItem[] = [];
    let normalAcCount = 0;

    for (const item of sorted) {
        if (item.tag === '💎 首AC掉钻') {
            if (normalAcCount >= MAX_NORMAL_AC_ITEMS) continue;
            normalAcCount += 1;
        }
        result.push(item);
        if (result.length >= limit) break;
    }

    return result;
}

async function resolveUserDisplayNames(domainId: string, uids: number[]): Promise<Map<number, string>> {
    const clean = [...new Set(uids.filter((u) => Number.isInteger(u) && u > 0))];
    const map = new Map<number, string>();
    if (!clean.length) return map;
    try {
        const udict = await UserModel.getListForRender(domainId, clean, false);
        for (const uid of clean) {
            const u = udict[uid];
            if (u) {
                const name = String((u as any).displayName || u.uname || `#${uid}`).trim();
                map.set(uid, clipText(name, 16));
            }
        }
    } catch {
        // Fallback to raw uname if UserModel lookup fails
    }
    return map;
}

async function countSubmissionAttemptsBatch(
    domainId: string,
    pairs: Array<{ uid: number; pid: number }>,
): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!pairs.length) return map;
    const uniquePairs = [...new Map(pairs.map((p) => [`${p.uid}:${p.pid}`, p])).values()].slice(0, 24);
    try {
        const rows = await RecordModel.coll.aggregate<{ _id: { uid: number; pid: number }; count: number }>([
            {
                $match: {
                    domainId,
                    $or: uniquePairs.map((p) => ({ uid: p.uid, pid: p.pid })),
                },
            },
            {
                $group: {
                    _id: { uid: '$uid', pid: '$pid' },
                    count: { $sum: 1 },
                },
            },
        ]).toArray();
        for (const row of rows) {
            map.set(`${row._id.uid}:${row._id.pid}`, Number(row.count) || 0);
        }
    } catch {
        // 统计失败不影响主播报流
    }
    return map;
}

export async function loadLiveTickerItems(domainId: string): Promise<LiveTickerItem[]> {
    const now = Date.now();
    const cached = feedCache.get(domainId);
    if (cached && cached.expiresAt > now) {
        return cached.items.map((item) => ({
            ...item,
            cheers: getCheerCount(domainId, item.id),
        }));
    }

    const prefix = domainPrefix(domainId);
    const since = new Date(now - RECENT_WINDOW_MS);

    const [ledgerDocs, claimDocs, awardDocs, voucherDocs, mistakeDocs] = await Promise.all([
        db.collection('dtoj_diamond_ledger' as any)
            .find({
                domainId,
                createdAt: { $gte: since },
                kind: {
                    $in: [
                        'first_ac',
                        'promote_bonus',
                        'milestone',
                        'game_reward',
                        'weekly_quest',
                        'weekly_streak',
                        'daily_checkin',
                        'daily_checkin_fortune_bonus',
                        'teacher_adjust',
                    ],
                },
            })
            .sort({ createdAt: -1 })
            .limit(60)
            .toArray()
            .catch(() => [] as any[]),
        db.collection('dtoj_shop_claims' as any)
            .find({
                domainId,
                status: { $ne: 'cancelled' },
                createdAt: { $gte: new Date(now - 60 * 24 * 60 * 60 * 1000) },
            })
            .sort({ createdAt: -1 })
            .limit(10)
            .toArray()
            .catch(() => [] as any[]),
        db.collection('dtoj_shop_awards' as any)
            .find({
                domainId,
                rank: { $gte: 1, $lte: 10 },
                status: { $in: ['available', 'claimed'] },
            })
            .sort({ settledAt: -1, rank: 1 })
            .limit(8)
            .toArray()
            .catch(() => [] as any[]),
        db.collection('dtoj_diamond_vouchers' as any)
            .find({
                domainId,
                rarity: { $in: ['SSR', 'SR'] },
                createdAt: { $gte: since },
            })
            .sort({ createdAt: -1 })
            .limit(6)
            .toArray()
            .catch(() => [] as any[]),
        db.collection('dtoj_study_mistake' as any)
            .find({
                domainId,
                archived: { $ne: true },
                $or: [
                    { fixedAt: { $gte: since }, wrongCount: { $gte: 3 } },
                    { status: 'mastered', verifiedAt: { $gte: since } },
                ],
            })
            .sort({ updatedAt: -1 })
            .limit(12)
            .project({
                _id: 1,
                uid: 1,
                pid: 1,
                status: 1,
                wrongCount: 1,
                fixedAt: 1,
                verifiedAt: 1,
                updatedAt: 1,
            })
            .toArray()
            .catch(() => [] as any[]),
    ]);

    const firstAcPairs: Array<{ uid: number; pid: number }> = [];
    const uidSet = new Set<number>();
    const mistakePids = new Set<number>();

    for (const d of ledgerDocs) {
        if (d?.uid) uidSet.add(Number(d.uid));
        if (d?.kind === 'first_ac' && d?.uid && d?.meta?.pid) {
            firstAcPairs.push({ uid: Number(d.uid), pid: Number(d.meta.pid) });
        }
    }
    for (const d of claimDocs) if (d?.uid) uidSet.add(Number(d.uid));
    for (const d of awardDocs) if (d?.uid) uidSet.add(Number(d.uid));
    for (const d of voucherDocs) if (d?.uid) uidSet.add(Number(d.uid));
    for (const d of mistakeDocs) {
        if (d?.uid) uidSet.add(Number(d.uid));
        if (d?.pid) mistakePids.add(Number(d.pid));
    }

    const [nameMap, attemptsMap, mistakePdict] = await Promise.all([
        resolveUserDisplayNames(domainId, [...uidSet]),
        countSubmissionAttemptsBatch(domainId, firstAcPairs),
        mistakePids.size
            ? ProblemModel.getList(domainId, [...mistakePids], true, false, ProblemModel.PROJECTION_LIST, true).catch(() => ({} as Record<number, any>))
            : Promise.resolve({} as Record<number, any>),
    ]);

    const nameOf = (uid: number, fallback?: string) => nameMap.get(uid) || clipText(fallback || `同学#${uid}`, 16);

    const rawItems: LiveTickerItem[] = [];
    const seenProblemComeback = new Set<string>();
    const dailyAcByUserDay = new Map<string, { uid: number; dayKey: string; count: number; latestAt: number }>();

    for (const doc of ledgerDocs) {
        const uid = Number(doc?.uid) || 0;
        const pid = Number(doc?.meta?.pid) || 0;
        const attempts = (doc?.kind === 'first_ac' && uid && pid)
            ? (attemptsMap.get(`${uid}:${pid}`) || 0)
            : 0;
        if (doc?.kind === 'first_ac' && uid && doc?.createdAt) {
            const ts = new Date(doc.createdAt).getTime();
            const { dayKey } = getShanghaiParts(ts);
            const k = `${uid}:${dayKey}`;
            const cur = dailyAcByUserDay.get(k);
            if (!cur) {
                dailyAcByUserDay.set(k, { uid, dayKey, count: 1, latestAt: ts });
            } else {
                cur.count += 1;
                if (ts > cur.latestAt) cur.latestAt = ts;
            }
            if (attempts >= 4 && pid) {
                seenProblemComeback.add(`${uid}:${pid}`);
            }
        }
        const item = formatLedgerTickerItem(doc, domainId, nameOf(uid), { attempts });
        if (item) rawItems.push(item);
    }

    // 单日刷题连击（单日首 AC >= 3 题，营造同窗刷题热氛围）
    for (const stat of dailyAcByUserDay.values()) {
        if (stat.count < 3) continue;
        const id = `daily_burst:${domainId}:${stat.uid}:${stat.dayKey}`;
        rawItems.push({
            id,
            tier: stat.count >= 6 ? 'SSR' : 'SR',
            theme: 'orange',
            tag: '🔥 手感火热',
            uid: stat.uid,
            user: nameOf(stat.uid),
            textBefore: '单日连破',
            linkText: `${stat.count} 道新题`,
            linkUrl: `${prefix}/user/${stat.uid}`,
            textAfter: '火力全开中',
            reward: `连破 ${stat.count} 题`,
            createdAt: stat.latestAt + 1,
            cheers: getCheerCount(domainId, id),
        });
    }

    // 错题本绝杀 & 彻底攻克
    for (const doc of mistakeDocs) {
        const uid = Number(doc?.uid) || 0;
        const pid = Number(doc?.pid) || 0;
        if (!uid || !pid) continue;
        const pdoc = mistakePdict[pid];
        const probTitle = clipText(pdoc?.title || `题目 #${pid}`, 24);
        const probUrl = `${prefix}/p/${pdoc?.pid || pid}`;

        if (doc.status === 'mastered' && doc.verifiedAt) {
            const ts = new Date(doc.verifiedAt).getTime();
            const id = `mistake_mastered:${String(doc._id)}`;
            rawItems.push({
                id,
                tier: 'SR',
                theme: 'green',
                tag: '✨ 错题攻克',
                uid,
                user: nameOf(uid),
                textBefore: '彻底攻克了错题',
                linkText: probTitle,
                linkUrl: probUrl,
                textAfter: '错题本再消一坑',
                reward: '已掌握',
                createdAt: ts,
                cheers: getCheerCount(domainId, id),
            });
        } else if (doc.fixedAt && Number(doc.wrongCount) >= 3 && !seenProblemComeback.has(`${uid}:${pid}`)) {
            const ts = new Date(doc.fixedAt).getTime();
            const tries = Number(doc.wrongCount) + 1;
            const id = `mistake_comeback:${String(doc._id)}`;
            rawItems.push({
                id,
                tier: 'SR',
                theme: 'orange',
                tag: '🔥 错题绝杀',
                uid,
                user: nameOf(uid),
                textBefore: `死磕 ${tries} 次终于绝杀`,
                linkText: probTitle,
                linkUrl: probUrl,
                textAfter: '顽强逆袭通过',
                reward: '逆袭 AC',
                createdAt: ts,
                cheers: getCheerCount(domainId, id),
            });
        }
    }

    for (const doc of claimDocs) {
        const uid = Number(doc?.uid) || 0;
        const createdAt = doc?.createdAt ? new Date(doc.createdAt).getTime() : 0;
        if (!uid || !createdAt) continue;
        const id = `claim:${String(doc._id)}`;
        const itemTitle = clipText(doc?.itemSnapshot?.title || '神秘好礼', 22);
        rawItems.push({
            id,
            tier: 'SSR',
            theme: 'gold',
            tag: '🎁 神秘商店',
            uid,
            user: nameOf(uid, doc.uname),
            textBefore: '在神秘商店兑换了',
            linkText: itemTitle,
            linkUrl: `${prefix}/coin/shop`,
            textAfter: '全站羡慕值拉满',
            reward: clipText(doc.tierName || '稀缺兑换', 12),
            createdAt,
            cheers: getCheerCount(domainId, id),
        });
    }

    for (const doc of awardDocs) {
        const uid = Number(doc?.uid) || 0;
        const rank = Number(doc?.rank) || 0;
        const createdAt = doc?.settledAt ? new Date(doc.settledAt).getTime() : 0;
        if (!uid || !rank || !createdAt) continue;
        const id = `award:${String(doc._id)}`;
        rawItems.push({
            id,
            tier: 'SSR',
            theme: 'blue',
            tag: '🚀 实力登榜',
            uid,
            user: nameOf(uid, doc.uname),
            textBefore: `冲上 ${clipText(doc.month || '月度', 10)}`,
            linkText: `实力榜第 ${rank} 名`,
            linkUrl: `${prefix}/rank`,
            textAfter: '解锁商店挑礼特权',
            reward: doc.rpDelta ? `RP +${Math.round(Number(doc.rpDelta))}` : `TOP ${rank}`,
            createdAt,
            cheers: getCheerCount(domainId, id),
        });
    }

    for (const doc of voucherDocs) {
        const uid = Number(doc?.uid) || 0;
        const createdAt = doc?.createdAt ? new Date(doc.createdAt).getTime() : 0;
        if (!uid || !createdAt) continue;
        const id = `voucher:${String(doc._id)}`;
        rawItems.push({
            id,
            tier: String(doc.rarity) === 'SSR' ? 'SSR' : 'SR',
            theme: 'purple',
            tag: '🎫 稀有特权券',
            uid,
            user: nameOf(uid, doc.uname),
            textBefore: '在盲盒中抽中',
            linkText: clipText(doc.title || '课堂特权券', 20),
            linkUrl: `${prefix}/diamond#vouchers`,
            textAfter: '欧气爆棚',
            reward: String(doc.rarity || 'SR'),
            createdAt,
            cheers: getCheerCount(domainId, id),
        });
    }

    const items = sortAndBalanceTickerItems(rawItems, MAX_FEED_ITEMS);

    // 冷启动兜底：如果近期事件不足 3 条，补充全站实力榜前 3 名让播报带不空窗
    if (items.length < 3) {
        try {
            const topUsers = await db.collection('domain.user')
                .find({ domainId, rp: { $gt: 0 }, join: true })
                .sort({ rp: -1 })
                .limit(3)
                .project<{ uid: number; rp?: number }>({ uid: 1, rp: 1 })
                .toArray();
            if (topUsers.length) {
                const topNames = await resolveUserDisplayNames(domainId, topUsers.map((u) => u.uid));
                topUsers.forEach((u, idx) => {
                    const id = `rank_top:${domainId}:${u.uid}`;
                    items.push({
                        id,
                        tier: idx === 0 ? 'SSR' : 'SR',
                        theme: 'blue',
                        tag: '🏆 实力榜领跑',
                        uid: u.uid,
                        user: topNames.get(u.uid) || `同学#${u.uid}`,
                        textBefore: '稳居全站',
                        linkText: `实力榜第 ${idx + 1} 名`,
                        linkUrl: `${prefix}/rank`,
                        textAfter: '实力领跑中',
                        reward: `RP ${Math.round(Number(u.rp) || 0)}`,
                        createdAt: now - (idx + 1) * 60_000,
                        cheers: getCheerCount(domainId, id),
                    });
                });
            }
        } catch {
            // 兜底查询失败时静默忽略
        }
    }

    feedCache.set(domainId, {
        expiresAt: now + FEED_CACHE_TTL_MS,
        items,
    });

    return items;
}

class DtojLiveTickerHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        this.response.addHeader('Cache-Control', 'no-store');
        this.response.type = 'application/json';
        try {
            const items = await loadLiveTickerItems(domainId);
            this.response.body = { ok: true, items, updatedAt: Date.now() };
        } catch {
            this.response.body = { ok: true, items: [], updatedAt: Date.now() };
        }
    }
}

class DtojLiveTickerCheerHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    @param('eventId', Types.String)
    async post(domainId: string, eventId: string) {
        this.response.addHeader('Cache-Control', 'no-store');
        this.response.type = 'application/json';
        const cleanId = String(eventId || '').trim().slice(0, 120);
        if (!cleanId) {
            this.response.status = 400;
            this.response.body = { ok: false, error: 'invalid_event_id' };
            return;
        }
        const actorKey = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            ? `u:${this.user._id}`
            : `ip:${this.request.ip || 'guest'}`;
        const res = recordCheer(domainId, cleanId, actorKey);
        this.response.body = { ok: true, ...res };
    }
}

export function applyLiveTicker(ctx: Context) {
    ctx.Route('dtoj_live_ticker', '/dtoj/live-ticker', DtojLiveTickerHandler);
    ctx.Route('dtoj_live_ticker_cheer', '/dtoj/live-ticker/cheer', DtojLiveTickerCheerHandler);
}
