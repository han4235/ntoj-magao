import { timingSafeEqual } from 'node:crypto';
import {
    ContestModel, db, DomainModel, Handler, ObjectId, PERM, PermissionError, SystemModel, UserModel,
} from 'hydrooj';
import { Logger } from 'hydrooj/src/logger';
import { myHomeworkGroups } from './homeworkScope';
import {
    CONTEST_ID_RE, DEFAULT_JOYCODE_ORIGIN, DOMAIN_ID_RE, JoycodeCatalog, JoycodeContestProgressResponse,
    JoycodeContestStudentProgress, JoycodeProgressResponse, JoycodeStudentProgress,
    normalizeJoycodeLang, parseJoycodeLevelIds, resolveHydroOrigin,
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

export async function fetchJoycodeContestProgress(
    contestKey: string,
    ojUids: number[],
    levelIds: string[],
): Promise<JoycodeContestProgressResponse | null> {
    const config = joycodeIntegrationConfig();
    if (!config) return null;
    const cleanUids = [...new Set(ojUids.filter((uid) => Number.isSafeInteger(uid) && uid > 0))];
    const cleanLevels = parseJoycodeLevelIds(levelIds);
    const levelStats: Record<string, { nSubmit: number, nAccept: number }> = {};
    for (const lid of cleanLevels) levelStats[lid] = { nSubmit: 0, nAccept: 0 };
    if (!cleanLevels.length || !cleanUids.length) {
        return { contestKey, levelStats, students: {} };
    }

    try {
        const students: Record<string, JoycodeContestStudentProgress> = {};
        for (let u = 0; u < cleanUids.length; u += 500) {
            const uidChunk = cleanUids.slice(u, u + 500);
            // eslint-disable-next-line no-await-in-loop
            const response = await fetch(`${config.publicUrl}/api/oj/contest-progress`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    'X-Joycode-SSO-Secret': config.secret,
                },
                body: JSON.stringify({ contestKey, ojUids: uidChunk, levelIds: cleanLevels }),
                signal: AbortSignal.timeout(4000),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            // eslint-disable-next-line no-await-in-loop
            const json: any = await response.json();
            const data = json?.data;
            if (!json?.ok || !data || typeof data.students !== 'object') {
                throw new Error('Invalid Joycode contest-progress response');
            }
            for (const [lid, stat] of Object.entries<any>(data.levelStats || {})) {
                if (!levelStats[lid]) continue;
                levelStats[lid].nSubmit += Number(stat?.nSubmit) || 0;
                levelStats[lid].nAccept += Number(stat?.nAccept) || 0;
            }
            for (const [uidStr, stu] of Object.entries<any>(data.students || {})) {
                students[uidStr] = {
                    linked: !!stu?.linked,
                    nickname: typeof stu?.nickname === 'string' ? stu.nickname : undefined,
                    levels: { ...(stu?.levels || {}) },
                };
            }
        }
        return { contestKey, levelStats, students };
    } catch (err) {
        logger.warn('fetchJoycodeContestProgress failed: %s', err instanceof Error ? err.message : String(err));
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
        if (
            !canManageGroups(this.user)
            && !this.user.hasPerm(
                PERM.PERM_CREATE_HOMEWORK,
                PERM.PERM_EDIT_HOMEWORK,
                PERM.PERM_CREATE_CONTEST,
                PERM.PERM_EDIT_CONTEST,
                PERM.PERM_EDIT_CONTEST_SELF,
            )
        ) {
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

export class DtojJoycodeContestContextHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId: routeDomain }: { domainId: string }) {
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

        const rawTid = Array.isArray(this.request.query.tid)
            ? String(this.request.query.tid[0] || '')
            : String(this.request.query.tid || '');
        const rawDomain = Array.isArray(this.request.query.domainId)
            ? String(this.request.query.domainId[0] || '')
            : String(this.request.query.domainId || '');
        const rawUid = Array.isArray(this.request.query.ojUid)
            ? String(this.request.query.ojUid[0] || '')
            : String(this.request.query.ojUid || '');

        const targetDomain = (rawDomain.trim() || routeDomain || 'system');
        if (!CONTEST_ID_RE.test(rawTid) || !DOMAIN_ID_RE.test(targetDomain) || !/^\d+$/.test(rawUid)) {
            jsonReply(this, 400, { ok: false, message: 'Invalid contest context parameters' });
            return;
        }
        const ojUid = Number(rawUid);
        if (!Number.isSafeInteger(ojUid) || ojUid <= 0) {
            jsonReply(this, 400, { ok: false, message: 'Invalid ojUid' });
            return;
        }

        const tid = new ObjectId(rawTid);
        const tdoc = await ContestModel.get(targetDomain, tid).catch(() => null);
        if (!tdoc || tdoc.rule !== 'joycode') {
            jsonReply(this, 404, { ok: false, message: '比赛不存在' });
            return;
        }

        const member = await DomainModel.getMultiUserInDomain(targetDomain, { uid: ojUid, join: true }).limit(1).next();
        const udoc = member ? await UserModel.getById(targetDomain, ojUid) : null;
        if (!udoc) {
            jsonReply(this, 403, { ok: false, message: '当前 Hydro 账号未加入该域' });
            return;
        }

        if (tdoc.assign?.length && !udoc.own(tdoc) && !udoc.hasPerm(PERM.PERM_VIEW_HIDDEN_CONTEST)) {
            const groups = await UserModel.listGroup(targetDomain, ojUid);
            if (!new Set(tdoc.assign).intersection(new Set(groups.map((g) => g.name))).size) {
                jsonReply(this, 403, { ok: false, message: '未获授权参加该定向比赛' });
                return;
            }
        }

        const tsdoc = await ContestModel.getStatus(targetDomain, tid, ojUid);
        const canEdit = udoc.own(tdoc)
            ? udoc.hasPerm(PERM.PERM_EDIT_CONTEST_SELF)
            : udoc.hasPerm(PERM.PERM_EDIT_CONTEST);
        const attended = !!tsdoc?.attend;
        const notStarted = ContestModel.isNotStarted(tdoc);
        const paused = ContestModel.isPaused(tdoc, tsdoc);
        const now = new Date();

        let canView = false;
        let reason = '';
        if (canEdit) {
            canView = true;
        } else if (notStarted) {
            reason = '比赛尚未开始';
        } else if (!attended && !ContestModel.isDone(tdoc, tsdoc)) {
            reason = '请先在 Hydro 比赛页面点击「参加比赛」';
        } else {
            canView = true;
        }

        if (canView && attended && !notStarted && !paused && !tsdoc?.startAt && now < tdoc.endAt) {
            await ContestModel.setStatus(targetDomain, tid, ojUid, { startAt: now });
            tsdoc.startAt = now;
        }

        const done = ContestModel.isDone(tdoc, tsdoc);
        const ongoing = ContestModel.isOngoing(tdoc, tsdoc);
        const canSubmit = attended && !paused && ongoing;
        const phase = notStarted ? 'not_started' : (done ? 'ended' : 'live');
        const pausedMs = ContestModel.pausedTime(tsdoc, now.getTime());
        const effectiveStartAt = (tsdoc?.startAt || tdoc.beginAt).toISOString();
        const personalEnd = (tdoc.allowPause || tdoc.duration)
            ? ContestModel.personalEndAt(tdoc, tsdoc, now.getTime())
            : null;
        const effectiveEndAt = (personalEnd || tdoc.endAt).toISOString();

        const serverUrl = resolveHydroOrigin(
            String(SystemModel.get('server.url') || ''),
            process.env.HYDRO_PUBLIC_URL,
            String(this.request.host || ''),
            String(this.request.headers['x-forwarded-proto'] || ''),
        );
        const tidHex = tid.toHexString();
        const prefix = targetDomain === 'system' ? '' : `/d/${targetDomain}`;
        const urlOf = (path: string) => `${serverUrl}${prefix}${path}`;
        const canOpenProblemList = (attended || done) && !notStarted;
        const showBoard = ContestModel.canShowScoreboard.call({ user: udoc, tsdoc }, tdoc, true);

        jsonReply(this, 200, {
            ok: true,
            canView,
            canSubmit,
            paused,
            allowPause: !!tdoc.allowPause,
            phase,
            reason,
            title: String(tdoc.title || ''),
            levelIds: parseJoycodeLevelIds(tdoc.joycodeLevels),
            requiredLang: normalizeJoycodeLang(tdoc.joycodeLang),
            effectiveStartAt,
            effectiveEndAt,
            pausedMs,
            urls: {
                detail: urlOf(`/contest/${tidHex}`),
                problems: urlOf(canOpenProblemList ? `/contest/${tidHex}/problems` : `/contest/${tidHex}?part=problems`),
                scoreboard: showBoard ? urlOf(`/contest/${tidHex}/scoreboard`) : '',
            },
        });
    }
}
