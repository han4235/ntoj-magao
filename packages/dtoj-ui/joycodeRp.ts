import { ObjectId } from 'mongodb';
import { Context, db } from 'hydrooj';
import { resolveJoycodeBaseline, roundTwoDecimals } from 'hydrooj/src/lib/rpMath';
import { Logger } from 'hydrooj/src/logger';
import { RpTypes, syncUsersRpPart } from 'hydrooj/src/script/rating';
import { joycodeIntegrationConfig } from './joycodeCourse';

export { resolveJoycodeBaseline };

export const JOYCODE_RP_CACHE_COLL = 'dtoj_joycode_rp_cache';
export const JOYCODE_RP_HISTORY_COLL = 'dtoj_joycode_rp_history';
const BATCH_UID_LIMIT = 1000;
const FETCH_TIMEOUT_MS = 8000;
const DEFAULT_REFRESH_TTL_MS = 3 * 60 * 1000;
const DEFAULT_DOMAIN_WAIT_MS = 1500;
const DEFAULT_USER_WAIT_MS = 1000;
const logger = new Logger('dtoj-joycode-rp');

export interface JoycodeRpStudentSummary {
    totalThreeStars: number;
    tiers: Record<string, number>;
    rp: number;
}

export interface JoycodeRpCacheDoc {
    _id: number;
    rp: number;
    totalThreeStars: number;
    tiers: Record<string, number>;
    updatedAt: Date;
}

export interface JoycodeRpHistoryDoc {
    _id?: ObjectId;
    uid: number;
    rp: number;
    recordedAt: Date;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_joycode_rp_cache: JoycodeRpCacheDoc;
        dtoj_joycode_rp_history: JoycodeRpHistoryDoc;
    }
}

function sanitizeTiers(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const count = Math.floor(Number(v));
        if (Number.isFinite(count) && count > 0) out[String(k)] = count;
    }
    return out;
}

/**
 * 批量从 Joycode 拉取已核验 3 星主线闯关 RP 汇总。
 * 任意分片请求失败或格式异常时整批返回 null，由调用方回退本地缓存快照。
 */
export async function fetchJoycodeRpSummary(
    ojUids: number[],
): Promise<Record<string, JoycodeRpStudentSummary> | null> {
    const config = joycodeIntegrationConfig();
    if (!config) return null;

    const cleanUids = [...new Set(ojUids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    if (!cleanUids.length) return {};

    const students: Record<string, JoycodeRpStudentSummary> = {};
    try {
        for (let i = 0; i < cleanUids.length; i += BATCH_UID_LIMIT) {
            const chunk = cleanUids.slice(i, i + BATCH_UID_LIMIT);
            // eslint-disable-next-line no-await-in-loop
            const response = await fetch(`${config.publicUrl}/api/oj/rp-summary`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-Joycode-SSO-Secret': config.secret,
                },
                body: JSON.stringify({ ojUids: chunk }),
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            // eslint-disable-next-line no-await-in-loop
            const json: any = await response.json();
            const data = json?.data;
            if (!json?.ok || !data || typeof data.students !== 'object' || data.students === null) {
                throw new Error('Invalid Joycode rp-summary response');
            }
            for (const [uidStr, entry] of Object.entries<any>(data.students)) {
                students[uidStr] = {
                    totalThreeStars: Math.max(0, Math.floor(Number(entry?.totalThreeStars) || 0)),
                    tiers: sanitizeTiers(entry?.tiers),
                    rp: roundTwoDecimals(entry?.rp),
                };
            }
        }
        return students;
    } catch (err) {
        logger.warn('fetchJoycodeRpSummary failed: %s', err instanceof Error ? err.message : String(err));
        return null;
    }
}

async function persistJoycodeRpAndHistory(
    memberUids: number[],
    fetched: Record<string, JoycodeRpStudentSummary>,
    now = new Date(),
): Promise<{ updates: Map<number, number>; nonzero: number }> {
    const cacheColl = db.collection(JOYCODE_RP_CACHE_COLL);
    const historyColl = db.collection(JOYCODE_RP_HISTORY_COLL);
    const [existingCaches, existingHistoryUids] = await Promise.all([
        cacheColl.find({ _id: { $in: memberUids } }).toArray(),
        historyColl.distinct('uid', { uid: { $in: memberUids } }),
    ]);
    const prevMap = new Map(existingCaches.map((doc) => [doc._id, doc]));
    const hasHistory = new Set<number>(existingHistoryUids.map((uid) => Number(uid)));
    const updates = new Map<number, number>();
    const historyDocs: JoycodeRpHistoryDoc[] = [];
    let nonzero = 0;

    const ops = memberUids.map((uid) => {
        const entry = fetched[String(uid)];
        const rp = roundTwoDecimals(entry?.rp);
        const totalThreeStars = Math.max(0, Math.floor(Number(entry?.totalThreeStars) || 0));
        const tiers = sanitizeTiers(entry?.tiers);
        const prev = prevMap.get(uid);
        updates.set(uid, rp);
        if (rp > 0) nonzero++;

        if (!hasHistory.has(uid)) {
            if (prev && Math.abs(roundTwoDecimals(prev.rp) - rp) >= 1e-9 && prev.updatedAt && prev.updatedAt.getTime() < now.getTime()) {
                historyDocs.push({ uid, rp: roundTwoDecimals(prev.rp), recordedAt: prev.updatedAt });
                historyDocs.push({ uid, rp, recordedAt: now });
            } else {
                historyDocs.push({ uid, rp, recordedAt: prev?.updatedAt || now });
            }
        } else if (!prev || Math.abs(roundTwoDecimals(prev.rp) - rp) >= 1e-9) {
            historyDocs.push({ uid, rp, recordedAt: now });
        }

        return {
            updateOne: {
                filter: { _id: uid },
                update: { $set: { rp, totalThreeStars, tiers, updatedAt: now } },
                upsert: true,
            },
        };
    });

    if (ops.length) await cacheColl.bulkWrite(ops);
    if (historyDocs.length) await historyColl.insertMany(historyDocs);
    return { updates, nonzero };
}

export async function loadJoycodeBaselineMap(
    uids: number[],
    cutoffMsList: number[],
    currentJoycodeRpByUid: Map<number, number>,
): Promise<Map<number, number[]>> {
    const result = new Map<number, number[]>();
    if (!uids.length) return result;
    const historyColl = db.collection(JOYCODE_RP_HISTORY_COLL);
    const docs = await historyColl
        .find({ uid: { $in: uids } })
        .sort({ uid: 1, recordedAt: 1 })
        .project<{ uid: number; rp: number; recordedAt: Date }>({ uid: 1, rp: 1, recordedAt: 1 })
        .toArray();
    const byUid = new Map<number, Array<{ recordedAt: Date; rp: number }>>();
    for (const doc of docs) {
        let list = byUid.get(doc.uid);
        if (!list) {
            list = [];
            byUid.set(doc.uid, list);
        }
        list.push({ recordedAt: doc.recordedAt, rp: doc.rp });
    }
    for (const uid of uids) {
        const list = byUid.get(uid) || [];
        const currentRp = currentJoycodeRpByUid.get(uid) ?? 0;
        result.set(uid, cutoffMsList.map((cutoffMs) => resolveJoycodeBaseline(list, cutoffMs, currentRp)));
    }
    return result;
}

const lastDomainRefreshAt = new Map<string, number>();
const inFlightDomainRefresh = new Map<string, Promise<void>>();
const lastUserRefreshAt = new Map<string, number>();
const inFlightUserRefresh = new Map<string, Promise<void>>();

function waitWithCap(promise: Promise<void>, waitMs: number): Promise<void> {
    if (waitMs <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve();
            }
        }, waitMs);
        timer.unref?.();
        promise.finally(() => {
            clearTimeout(timer);
            if (!settled) {
                settled = true;
                resolve();
            }
        });
    });
}

export async function refreshJoycodeRpForDomain(
    domainId: string,
    options: { ttlMs?: number; waitMs?: number } = {},
): Promise<void> {
    if (!domainId || !joycodeIntegrationConfig()) return;
    const ttlMs = options.ttlMs ?? DEFAULT_REFRESH_TTL_MS;
    const waitMs = options.waitMs ?? DEFAULT_DOMAIN_WAIT_MS;
    const nowMs = Date.now();
    const existing = inFlightDomainRefresh.get(domainId);
    if (existing) {
        await waitWithCap(existing, waitMs);
        return;
    }
    if (nowMs - (lastDomainRefreshAt.get(domainId) || 0) < ttlMs) return;

    const job = (async () => {
        try {
            const members = await db.collection('domain.user')
                .find({ domainId, join: true, uid: { $gt: 1 } })
                .project<{ uid: number }>({ uid: 1 })
                .toArray();
            const memberUids = [...new Set(
                members.map((doc) => Number(doc.uid)).filter((uid) => Number.isSafeInteger(uid) && uid > 1),
            )];
            if (!memberUids.length) {
                lastDomainRefreshAt.set(domainId, Date.now());
                return;
            }
            const fetched = await fetchJoycodeRpSummary(memberUids);
            lastDomainRefreshAt.set(domainId, Date.now());
            if (fetched === null) return;
            const { updates } = await persistJoycodeRpAndHistory(memberUids, fetched, new Date());
            await syncUsersRpPart(domainId, 'joycode', updates);
        } catch (err) {
            logger.warn('refreshJoycodeRpForDomain(%s) failed: %s', domainId, err instanceof Error ? err.message : String(err));
        } finally {
            inFlightDomainRefresh.delete(domainId);
        }
    })();
    inFlightDomainRefresh.set(domainId, job);
    await waitWithCap(job, waitMs);
}

export async function refreshJoycodeRpForUser(
    domainId: string,
    uid: number,
    options: { ttlMs?: number; waitMs?: number } = {},
): Promise<void> {
    if (!domainId || !Number.isSafeInteger(uid) || uid <= 1 || !joycodeIntegrationConfig()) return;
    const ttlMs = options.ttlMs ?? DEFAULT_REFRESH_TTL_MS;
    const waitMs = options.waitMs ?? DEFAULT_USER_WAIT_MS;
    const key = `${domainId}:${uid}`;
    const nowMs = Date.now();
    const existing = inFlightUserRefresh.get(key);
    if (existing) {
        await waitWithCap(existing, waitMs);
        return;
    }
    if (nowMs - (lastUserRefreshAt.get(key) || 0) < ttlMs) return;

    const job = (async () => {
        try {
            const fetched = await fetchJoycodeRpSummary([uid]);
            lastUserRefreshAt.set(key, Date.now());
            if (fetched === null) return;
            const { updates } = await persistJoycodeRpAndHistory([uid], fetched, new Date());
            await syncUsersRpPart(domainId, 'joycode', updates);
        } catch (err) {
            logger.warn('refreshJoycodeRpForUser(%s, %d) failed: %s', domainId, uid, err instanceof Error ? err.message : String(err));
        } finally {
            inFlightUserRefresh.delete(key);
        }
    })();
    inFlightUserRefresh.set(key, job);
    await waitWithCap(job, waitMs);
}

export async function runJoycodeRp(
    domainIds: string[],
    udict: Record<string, number>,
    report: (data: any) => any,
): Promise<void> {
    if (!domainIds.length) return;
    const members = await db.collection('domain.user')
        .find({ domainId: { $in: domainIds }, join: true, uid: { $gt: 1 } })
        .project<{ uid: number }>({ uid: 1 })
        .toArray();
    const memberUids = [...new Set(
        members.map((doc) => Number(doc.uid)).filter((uid) => Number.isSafeInteger(uid) && uid > 1),
    )];
    if (!memberUids.length) return;

    const config = joycodeIntegrationConfig();
    if (!config) {
        await report({ message: `Joycode RP skipped in ${domainIds[0]}: integration not configured` });
        return;
    }

    const fetched = await fetchJoycodeRpSummary(memberUids);
    const cacheColl = db.collection(JOYCODE_RP_CACHE_COLL);

    if (fetched !== null) {
        const { updates, nonzero } = await persistJoycodeRpAndHistory(memberUids, fetched, new Date());
        for (const [uid, rp] of updates) {
            if (rp > 0) udict[uid] = rp;
        }
        await report({ message: `Joycode RP synced: ${nonzero}/${memberUids.length} users in ${domainIds[0]}` });
        return;
    }

    const cached = await cacheColl
        .find({ _id: { $in: memberUids }, rp: { $gt: 0 } })
        .toArray();
    for (const doc of cached) {
        const rp = roundTwoDecimals(doc.rp);
        if (rp > 0) udict[doc._id] = rp;
    }
    await report({
        message: `Joycode RP fetch failed, fell back to cached values for ${cached.length} users in ${domainIds[0]}`,
    });
}

export function applyJoycodeRp(ctx: Context): void {
    const register = () => {
        const def = {
            run: runJoycodeRp,
            hidden: false,
            base: 0,
        };
        if (RpTypes) RpTypes.joycode = def;
        if (global.Hydro?.model?.rp && global.Hydro.model.rp !== RpTypes) {
            global.Hydro.model.rp.joycode = def;
        }
    };
    register();
    ctx.on('app/started', register);
    ctx.on('app/started', async () => {
        await db.ensureIndexes(
            db.collection(JOYCODE_RP_HISTORY_COLL),
            { name: 'joycode_rp_history_uid_time', key: { uid: 1, recordedAt: 1 } },
        );
    });
    ctx.on('user/detail/before' as any, async (domainId: string, uid: number) => {
        await refreshJoycodeRpForUser(domainId, uid);
    });

    ctx.i18n.load('zh', { rpDetailText_joycode: '闯关' });
    ctx.i18n.load('zh_TW', { rpDetailText_joycode: '闖關' });
    ctx.i18n.load('en', { rpDetailText_joycode: 'Joycode' });
    ctx.i18n.load('kr', { rpDetailText_joycode: 'Joycode' });
}
