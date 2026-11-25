import { timingSafeEqual } from 'node:crypto';
import {
    ContestModel, db, Handler, PERM, PermissionError,
} from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { myHomeworkGroups } from './homeworkScope';
import {
    DEFAULT_JOYCODE_ORIGIN, JoycodeCatalog, JoycodeProgressResponse,
    JoycodeStudentProgress, parseJoycodeLevelIds,
} from './joycodeCoursePure';
import { canManageGroups } from './userGroups';

export * from './joycodeCoursePure';

const logger = new Logger('dtoj-joycode');
const CATALOG_CACHE_MS = 5 * 60 * 1000;

let catalogCache: { data: JoycodeCatalog, fetchedAt: number } | null = null;
let catalogInflight: Promise<JoycodeCatalog | null> | null = null;

export function joycodeIntegrationConfig(): { secret: string, publicUrl: string } | null {
    const secret = process.env.JOYCODE_SSO_SECRET || '';
    const raw = (process.env.JOYCODE_PUBLIC_URL || DEFAULT_JOYCODE_ORIGIN).replace(/\/+$/, '');
    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.origin !== raw || secret.length < 32) return null;
        return { secret, publicUrl: raw };
    } catch {
        return null;
    }
}

export function joycodeIntegrationConfigured(): boolean {
    return !!joycodeIntegrationConfig();
}

export async function fetchJoycodeCatalog(forceRefresh = false): Promise<JoycodeCatalog | null> {
    const config = joycodeIntegrationConfig();
    if (!config) return null;
    if (!forceRefresh && catalogCache && Date.now() - catalogCache.fetchedAt < CATALOG_CACHE_MS) {
        return catalogCache.data;
    }
    if (!forceRefresh && catalogInflight) return catalogInflight;

    const load = (async (): Promise<JoycodeCatalog | null> => {
        try {
            const response = await fetch(`${config.publicUrl}/api/oj/catalog`, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    'X-Joycode-SSO-Secret': config.secret,
                },
                signal: AbortSignal.timeout(3000),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const json: any = await response.json();
            const chapters = json?.data?.chapters;
            if (!json?.ok || !Array.isArray(chapters)) throw new Error('Invalid Joycode catalog response');
            const catalog: JoycodeCatalog = { chapters };
            catalogCache = { data: catalog, fetchedAt: Date.now() };
            return catalog;
        } catch (err) {
            logger.warn('fetchJoycodeCatalog failed: %s', err instanceof Error ? err.message : String(err));
            return catalogCache?.data || null;
        } finally {
            catalogInflight = null;
        }
    })();

    catalogInflight = load;
    return load;
}

export async function fetchJoycodeProgress(
    ojUids: number[],
    levelIds: string[],
): Promise<JoycodeProgressResponse | null> {
    const config = joycodeIntegrationConfig();
    if (!config) return null;
    const cleanUids = [...new Set(ojUids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    const cleanLevels = parseJoycodeLevelIds(levelIds);
    if (!cleanUids.length || !cleanLevels.length) {
        return { thresholds: {}, students: {} };
    }

    try {
        const thresholds: Record<string, number> = {};
        const students: Record<string, JoycodeStudentProgress> = {};
        for (let u = 0; u < cleanUids.length; u += 500) {
            const uidChunk = cleanUids.slice(u, u + 500);
            for (let l = 0; l < cleanLevels.length; l += 200) {
                const levelChunk = cleanLevels.slice(l, l + 200);
                // eslint-disable-next-line no-await-in-loop
                const response = await fetch(`${config.publicUrl}/api/oj/progress`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        'X-Joycode-SSO-Secret': config.secret,
                    },
                    body: JSON.stringify({ ojUids: uidChunk, levelIds: levelChunk }),
                    signal: AbortSignal.timeout(4000),
                });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                // eslint-disable-next-line no-await-in-loop
                const json: any = await response.json();
                const data = json?.data;
                if (!json?.ok || !data || typeof data.students !== 'object') {
                    throw new Error('Invalid Joycode progress response');
                }
                Object.assign(thresholds, data.thresholds || {});
                for (const [uidStr, stu] of Object.entries<any>(data.students || {})) {
                    const prev = students[uidStr];
                    if (!prev) {
                        students[uidStr] = {
                            linked: !!stu?.linked,
                            nickname: typeof stu?.nickname === 'string' ? stu.nickname : undefined,
                            levels: { ...(stu?.levels || {}) },
                        };
                    } else {
                        prev.linked ||= !!stu?.linked;
                        Object.assign(prev.levels, stu?.levels || {});
                    }
                }
            }
        }
        return { thresholds, students };
    } catch (err) {
        logger.warn('fetchJoycodeProgress failed: %s', err instanceof Error ? err.message : String(err));
        return null;
    }
}

export async function collectActiveJoycodeUnlocks(
    domainId: string,
    ojUid: number,
    now = new Date(),
): Promise<string[]> {
    const groups = await myHomeworkGroups(domainId, ojUid);
    const [lessons, homeworks] = await Promise.all([
        groups.length
            ? db.collection('dtoj_lesson_prep').find({
                domainId,
                group: { $in: groups },
                startAt: { $lte: now },
                'joycodeLevels.0': { $exists: true },
            }).project({ joycodeLevels: 1 }).toArray()
            : Promise.resolve([]),
        ContestModel.getMulti(domainId, {
            rule: 'homework',
            beginAt: { $lte: now },
            'joycodeLevels.0': { $exists: true },
            $or: [
                { assign: { $exists: false } },
                { assign: { $size: 0 } },
                ...(groups.length ? [{ assign: { $in: groups } }] : []),
            ],
        }).toArray(),
    ]);

    const raw: string[] = [];
    for (const lesson of lessons as any[]) {
        for (const lid of lesson.joycodeLevels || []) raw.push(String(lid));
    }
    for (const hw of homeworks as any[]) {
        for (const lid of hw.joycodeLevels || []) raw.push(String(lid));
    }
    return parseJoycodeLevelIds(raw);
}

function noStore(handler: Handler) {
    handler.response.addHeader('Cache-Control', 'no-store');
    handler.response.addHeader('Referrer-Policy', 'no-referrer');
}

function jsonReply(handler: Handler, status: number, body: object) {
    handler.response.status = status;
    handler.response.type = 'application/json';
    handler.response.body = body;
}

export class DtojJoycodeCatalogHandler extends Handler {
    notUsage = true;

    async get() {
        if (!canManageGroups(this.user) && !this.user.hasPerm(PERM.PERM_CREATE_HOMEWORK, PERM.PERM_EDIT_HOMEWORK)) {
            throw new PermissionError(PERM.PERM_CREATE_HOMEWORK);
        }
        noStore(this);
        const forceRefresh = this.request.query.refresh === '1';
        const configured = joycodeIntegrationConfigured();
        const catalog = configured ? await fetchJoycodeCatalog(forceRefresh) : null;
        jsonReply(this, 200, { ok: true, configured, catalog });
    }
}

export class DtojJoycodeUnlocksHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        noStore(this);
        const config = joycodeIntegrationConfig();
        if (!config) {
            jsonReply(this, 503, { ok: false, message: 'Joycode integration not configured' });
            return;
        }

        const supplied = String(this.request.headers['x-joycode-sso-secret'] || '');
        const expected = Buffer.from(config.secret);
        const actual = Buffer.from(supplied);
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
            jsonReply(this, 401, { ok: false });
            return;
        }

        const rawUid = Array.isArray(this.request.query.ojUid)
            ? String(this.request.query.ojUid[0] || '')
            : String(this.request.query.ojUid || '');
        if (!/^\d+$/.test(rawUid)) {
            jsonReply(this, 400, { ok: false, message: 'Invalid ojUid' });
            return;
        }
        const ojUid = Number(rawUid);
        if (!Number.isSafeInteger(ojUid) || ojUid <= 0) {
            jsonReply(this, 400, { ok: false, message: 'Invalid ojUid' });
            return;
        }

        const levelIds = await collectActiveJoycodeUnlocks(domainId, ojUid);
        jsonReply(this, 200, { ok: true, ojUid, levelIds });
    }
}
