import { Context, db } from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { RpTypes } from 'hydrooj/src/script/rating';
import { joycodeIntegrationConfig } from './joycodeCourse';

export const JOYCODE_RP_CACHE_COLL = 'dtoj_joycode_rp_cache';
const BATCH_UID_LIMIT = 1000;
const FETCH_TIMEOUT_MS = 8000;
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

declare module 'hydrooj' {
    interface Collections {
        dtoj_joycode_rp_cache: JoycodeRpCacheDoc;
    }
}

function roundTwoDecimals(value: unknown): number {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100) / 100;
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
        const now = new Date();
        let nonzero = 0;
        const ops = memberUids.map((uid) => {
            const entry = fetched[String(uid)];
            const rp = roundTwoDecimals(entry?.rp);
            const totalThreeStars = Math.max(0, Math.floor(Number(entry?.totalThreeStars) || 0));
            const tiers = sanitizeTiers(entry?.tiers);
            if (rp > 0) {
                udict[uid] = rp;
                nonzero++;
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

    ctx.i18n.load('zh', { rpDetailText_joycode: '闯关' });
    ctx.i18n.load('zh_TW', { rpDetailText_joycode: '闖關' });
    ctx.i18n.load('en', { rpDetailText_joycode: 'Joycode' });
    ctx.i18n.load('kr', { rpDetailText_joycode: 'Joycode' });
}
