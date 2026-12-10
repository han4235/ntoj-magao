import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
    Context, db, DomainModel, GDoc, Handler, Logger, PERM, PRIV, UserModel,
} from 'hydrooj';
import {
    buildJoycodeDashboardSsoUrl,
    buildJoycodeHelpWechatPayloads,
    type HelpGroupLike,
    normalizeHelpNotifyInput,
    resolveHelpTargetTeachers,
} from './joycodeHelpWechat';

const logger = new Logger('dtoj-joycode-sso');

interface JoycodeGrant {
    _id: string;
    uid: number;
    domainId: string;
    challenge: string;
    expiresAt: Date;
}

interface JoycodeGroupSummary {
    name: string;
    displayName: string;
    ownerUid: number | null;
    maintainerUids: number[];
    createdAtMs: number;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_joycode_grant: JoycodeGrant;
    }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const validNonce = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
let grantIndex: Promise<string> | undefined;

function config() {
    const secret = process.env.JOYCODE_SSO_SECRET || '';
    const origin = process.env.JOYCODE_PUBLIC_URL || 'https://joycode.anosm.com';
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin || secret.length < 32) return null;
    return { secret, origin, callback: `${origin}/api/auth/oj/callback` };
}

function readConfig() {
    try {
        return config();
    } catch {
        return null;
    }
}

function verifySecret(handler: Handler, secret: string) {
    const supplied = String(handler.request.headers['x-joycode-sso-secret'] || '');
    const expected = Buffer.from(secret);
    const actual = Buffer.from(supplied);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function reply(handler: Handler, status: number, body: object) {
    handler.response.status = status;
    handler.response.type = 'application/json';
    handler.response.body = body;
}

function noStore(handler: Handler) {
    handler.response.addHeader('Cache-Control', 'no-store');
    handler.response.addHeader('Referrer-Policy', 'no-referrer');
}

function positiveInt(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function groupCreatedAtMs(gdoc: Pick<GDoc, '_id'>): number {
    const id = gdoc._id as unknown as { getTimestamp?: () => Date } | undefined;
    if (id && typeof id.getTimestamp === 'function') {
        const ts = id.getTimestamp();
        if (ts instanceof Date && Number.isFinite(ts.getTime())) return ts.getTime();
    }
    return 0;
}

function formatGroup(gdoc: GDoc): JoycodeGroupSummary | null {
    const name = typeof gdoc.name === 'string' ? gdoc.name.trim() : '';
    if (!name) return null;
    const rawDisplay = typeof gdoc.displayName === 'string' ? gdoc.displayName.trim() : '';
    const ownerUid = positiveInt(gdoc.owner);
    const maintainerUids: number[] = [];
    const seen = new Set<number>();
    if (Array.isArray(gdoc.maintainers)) {
        for (const item of gdoc.maintainers) {
            const uid = positiveInt(item);
            if (uid && !seen.has(uid)) {
                seen.add(uid);
                maintainerUids.push(uid);
            }
        }
    }
    return {
        name,
        displayName: rawDisplay || name,
        ownerUid,
        maintainerUids,
        createdAtMs: groupCreatedAtMs(gdoc),
    };
}

async function listMemberGroups(domainId: string, uid: number): Promise<JoycodeGroupSummary[]> {
    const docs = await db.collection('user.group').find({ domainId, uids: uid }).toArray();
    const groups: JoycodeGroupSummary[] = [];
    for (const gdoc of docs) {
        const formatted = formatGroup(gdoc);
        if (formatted) groups.push(formatted);
    }
    groups.sort((a, b) => (b.createdAtMs - a.createdAtMs) || a.name.localeCompare(b.name));
    return groups;
}

async function identity(domainId: string, uid: number, includeGroups = false) {
    const [member, user, groups] = await Promise.all([
        DomainModel.getMultiUserInDomain(domainId, { uid, join: true }).limit(1).next(),
        UserModel.getById(domainId, uid),
        includeGroups ? listMemberGroups(domainId, uid) : Promise.resolve<JoycodeGroupSummary[] | undefined>(undefined),
    ]);
    if (!member) return null;
    if (!user?.hasPriv(PRIV.PRIV_USER_PROFILE)) return null;
    const base = {
        uid: user._id,
        uname: user.uname,
        displayName: user.displayName || user.uname,
        remark: typeof member.studentNote === 'string' ? member.studentNote.trim() : '',
        role: user.hasPerm(PERM.PERM_EDIT_DOMAIN) ? 'ADMIN' : (user.hasPerm(PERM.PERM_EDIT_PROBLEM) ? 'TEACHER' : 'USER'),
    };
    if (!includeGroups) return base;
    return { ...base, domainId, groups: groups || [] };
}

class JoycodeAuthorizeHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        noStore(this);
        const settings = readConfig();
        if (!settings) {
            reply(this, 503, { ok: false, message: 'Joycode 单点登录尚未配置' });
            return;
        }
        const { state, code_challenge: challenge } = this.request.query;
        if (!validNonce(state) || !validNonce(challenge)) {
            reply(this, 400, { ok: false });
            return;
        }
        if (!this.user.hasPriv(PRIV.PRIV_USER_PROFILE) || !await identity(domainId, this.user._id)) {
            reply(this, 401, { ok: false, message: '请先登录 Hydro 后从导航重新进入乐叮岛' });
            return;
        }
        const collection = db.collection('dtoj_joycode_grant');
        grantIndex ||= collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch((error) => {
            grantIndex = undefined;
            throw error;
        });
        await grantIndex;
        const code = randomBytes(32).toString('base64url');
        await collection.insertOne({
            _id: sha256(code), domainId, uid: this.user._id, challenge,
            expiresAt: new Date(Date.now() + 60_000),
        });
        const callback = new URL(settings.callback);
        callback.searchParams.set('code', code);
        callback.searchParams.set('state', state);
        this.response.redirect = callback.toString();
    }
}

class JoycodeTokenHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async post({ domainId }: { domainId: string }) {
        noStore(this);
        const settings = readConfig();
        if (!settings) {
            reply(this, 503, { ok: false });
            return;
        }
        if (!verifySecret(this, settings.secret)) {
            reply(this, 401, { ok: false });
            return;
        }
        const { code, code_verifier: verifier } = this.request.body || {};
        if (!validNonce(code) || !validNonce(verifier)) {
            reply(this, 400, { ok: false });
            return;
        }
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        const grant = await db.collection('dtoj_joycode_grant').findOneAndDelete({
            _id: sha256(code), domainId, challenge, expiresAt: { $gt: new Date() },
        });
        if (!grant) {
            reply(this, 401, { ok: false });
            return;
        }
        const user = await identity(domainId, grant.uid, true);
        if (!user) {
            reply(this, 401, { ok: false });
            return;
        }
        reply(this, 200, { ok: true, ...user });
    }
}

class JoycodeGroupsHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        noStore(this);
        const settings = readConfig();
        if (!settings) {
            reply(this, 503, { ok: false });
            return;
        }
        if (!verifySecret(this, settings.secret)) {
            reply(this, 401, { ok: false });
            return;
        }
        const rawOwner = this.request.query?.ownerUid;
        let ownerUid: number | null = null;
        if (rawOwner !== undefined && rawOwner !== '') {
            const text = String(rawOwner).trim();
            if (!/^[1-9]\d{0,10}$/.test(text)) {
                reply(this, 400, { ok: false });
                return;
            }
            ownerUid = Number(text);
        }
        const filter: Record<string, any> = ownerUid
            ? { domainId, $or: [{ owner: ownerUid }, { maintainers: ownerUid }] }
            : { domainId };
        const docs = await db.collection('user.group').find(filter).toArray();
        const ownerIds = [...new Set(
            docs.map((gdoc) => positiveInt(gdoc.owner)).filter((uid): uid is number => uid !== null),
        )];
        const udict = ownerIds.length ? await UserModel.getList(domainId, ownerIds) : {};
        const groups = [];
        for (const gdoc of docs) {
            const summary = formatGroup(gdoc);
            if (!summary) continue;
            const ownerDoc = summary.ownerUid ? udict[summary.ownerUid] : null;
            groups.push({
                ...summary,
                ownerName: ownerDoc ? (ownerDoc.displayName || ownerDoc.uname || '') : '',
                memberCount: Array.isArray(gdoc.uids) ? gdoc.uids.length : 0,
            });
        }
        groups.sort((a, b) => (b.createdAtMs - a.createdAtMs) || a.displayName.localeCompare(b.displayName, 'zh-Hans-CN'));
        reply(this, 200, { ok: true, domainId, groups });
    }
}

class JoycodeHelpNotifyHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async post({ domainId }: { domainId: string }) {
        noStore(this);
        const settings = readConfig();
        if (!settings) {
            reply(this, 503, { ok: false });
            return;
        }
        if (!verifySecret(this, settings.secret)) {
            reply(this, 401, { ok: false });
            return;
        }
        const input = normalizeHelpNotifyInput(this.request.body, domainId);
        if (!input) {
            reply(this, 400, { ok: false, message: '无效的求助通知参数' });
            return;
        }

        const groupConditions: Record<string, any>[] = [];
        if (input.ojGroupName) {
            groupConditions.push({ name: input.ojGroupName });
        }
        if (!input.teacherOjUids.length && input.studentOjUid) {
            groupConditions.push({ uids: input.studentOjUid });
        }
        let groups: HelpGroupLike[] = [];
        if (groupConditions.length) {
            const filter = groupConditions.length === 1
                ? { domainId: input.domainId, ...groupConditions[0] }
                : { domainId: input.domainId, $or: groupConditions };
            groups = await db.collection('user.group')
                .find(filter)
                .project<HelpGroupLike>({
                    name: 1, displayName: 1, owner: 1, maintainers: 1, uids: 1,
                })
                .toArray();
        }

        const targets = resolveHelpTargetTeachers(input, groups);
        const teacherNames: Record<number, string> = {};
        if (targets.length) {
            try {
                const udict = await UserModel.getListForRender(
                    input.domainId,
                    targets.map((t) => t.teacherUid),
                    ['displayName'],
                );
                for (const t of targets) {
                    const u = udict[t.teacherUid];
                    if (u) teacherNames[t.teacherUid] = String(u.displayName || u.uname || '').trim();
                }
            } catch {
                // fallback to class name when user render lookup fails
            }
        }
        const payloads = buildJoycodeHelpWechatPayloads(input, targets, new Date(), teacherNames);
        let notifiedCount = 0;
        const teacherUids: number[] = [];
        for (const payload of payloads) {
            try {
                // eslint-disable-next-line no-await-in-loop
                await this.ctx.parallel('wechat/homework-reviewed', payload);
                notifiedCount += 1;
                teacherUids.push(payload.uid);
            } catch (err) {
                logger.warn(
                    'joycode help wechat notify failed (uid=%d): %s',
                    payload.uid,
                    err instanceof Error ? err.message : String(err),
                );
            }
        }
        reply(this, 200, { ok: true, notifiedCount, teacherUids });
    }
}

class JoycodeHelpJumpHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get() {
        noStore(this);
        const settings = readConfig();
        if (!settings) {
            const fallbackOrigin = process.env.JOYCODE_PUBLIC_URL || 'https://joycode.anosm.com';
            let safeOrigin = 'https://joycode.anosm.com';
            try {
                const parsed = new URL(fallbackOrigin);
                if (parsed.protocol === 'https:' && parsed.origin === fallbackOrigin) {
                    safeOrigin = fallbackOrigin;
                }
            } catch {
                // use default origin
            }
            this.response.redirect = `${safeOrigin}/dashboard.html`;
            return;
        }
        const query = (this.request && this.request.query) || {};
        this.response.redirect = buildJoycodeDashboardSsoUrl(settings.origin, {
            helpUser: query.helpUser,
            helpLevel: query.helpLevel,
        });
    }
}

export function applyJoycodeSso(ctx: Context) {
    ctx.Route('dtoj_joycode_authorize', '/joycode-sso/authorize', JoycodeAuthorizeHandler);
    ctx.Route('dtoj_joycode_token', '/joycode-sso/token', JoycodeTokenHandler);
    ctx.Route('dtoj_joycode_groups', '/joycode-sso/groups', JoycodeGroupsHandler);
    ctx.Route('dtoj_joycode_help_notify', '/joycode-sso/help-notify', JoycodeHelpNotifyHandler);
    ctx.Route('dtoj_joycode_help_jump', '/joycode-sso/help-jump', JoycodeHelpJumpHandler);
    // 未配置单点登录时仍显示乐叮岛入口，但只打开公开首页，不触发不可用的 SSO 流程。
    const enabled = !!readConfig();
    const origin = process.env.JOYCODE_PUBLIC_URL || 'https://joycode.anosm.com';
    global.Hydro.ui.inject('Nav', 'dtoj_joycode', {
        href: enabled ? `${origin}/api/auth/oj/start` : 'https://joycode.anosm.com/',
        displayName: '乐叮岛', before: 'home_messages',
    }, (handler: Handler) => handler.user.hasPriv(PRIV.PRIV_USER_PROFILE));
}
