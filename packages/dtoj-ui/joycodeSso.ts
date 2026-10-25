import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
    Context, db, DomainModel, Handler, PERM, PRIV, UserModel,
} from 'hydrooj';

interface JoycodeGrant {
    _id: string;
    uid: number;
    domainId: string;
    challenge: string;
    expiresAt: Date;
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
    return { secret, callback: `${origin}/api/auth/oj/callback` };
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

async function identity(domainId: string, uid: number) {
    const member = await DomainModel.getMultiUserInDomain(domainId, { uid, join: true }).limit(1).next();
    if (!member) return null;
    const user = await UserModel.getById(domainId, uid);
    if (!user?.hasPriv(PRIV.PRIV_USER_PROFILE)) return null;
    return {
        uid: user._id,
        uname: user.uname,
        displayName: user.displayName || user.uname,
        remark: typeof member.studentNote === 'string' ? member.studentNote.trim() : '',
        role: user.hasPerm(PERM.PERM_EDIT_DOMAIN) ? 'ADMIN' : (user.hasPerm(PERM.PERM_EDIT_PROBLEM) ? 'TEACHER' : 'USER'),
    };
}

class JoycodeAuthorizeHandler extends Handler {
    noCheckPermView = true;
    notUsage = true;

    async get({ domainId }: { domainId: string }) {
        noStore(this);
        let settings: ReturnType<typeof config>;
        try { settings = config(); } catch { settings = null; }
        if (!settings) return reply(this, 503, { ok: false, message: 'Joycode 单点登录尚未配置' });
        const { state, code_challenge: challenge } = this.request.query;
        if (!validNonce(state) || !validNonce(challenge)) return reply(this, 400, { ok: false });
        if (!this.user.hasPriv(PRIV.PRIV_USER_PROFILE) || !await identity(domainId, this.user._id)) {
            return reply(this, 401, { ok: false, message: '请先登录 Hydro 后从导航重新进入乐叮岛' });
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
        let settings: ReturnType<typeof config>;
        try { settings = config(); } catch { settings = null; }
        if (!settings) return reply(this, 503, { ok: false });
        const supplied = String(this.request.headers['x-joycode-sso-secret'] || '');
        const expected = Buffer.from(settings.secret);
        const actual = Buffer.from(supplied);
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
            return reply(this, 401, { ok: false });
        }
        const { code, code_verifier: verifier } = this.request.body || {};
        if (!validNonce(code) || !validNonce(verifier)) return reply(this, 400, { ok: false });
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        const grant = await db.collection('dtoj_joycode_grant').findOneAndDelete({
            _id: sha256(code), domainId, challenge, expiresAt: { $gt: new Date() },
        });
        if (!grant) return reply(this, 401, { ok: false });
        const user = await identity(domainId, grant.uid);
        if (!user) return reply(this, 401, { ok: false });
        reply(this, 200, { ok: true, ...user });
    }
}

export function applyJoycodeSso(ctx: Context) {
    ctx.Route('dtoj_joycode_authorize', '/joycode-sso/authorize', JoycodeAuthorizeHandler);
    ctx.Route('dtoj_joycode_token', '/joycode-sso/token', JoycodeTokenHandler);
    // 未配置单点登录时仍显示乐叮岛入口，但只打开公开首页，不触发不可用的 SSO 流程。
    let enabled = false;
    try { enabled = !!config(); } catch { /* 无效配置保持关闭 */ }
    const origin = process.env.JOYCODE_PUBLIC_URL || 'https://joycode.anosm.com';
    global.Hydro.ui.inject('Nav', 'dtoj_joycode', {
        href: enabled ? `${origin}/api/auth/oj/start` : 'https://joycode.anosm.com/',
        displayName: '乐叮岛', before: 'home_messages',
    }, (handler: Handler) => handler.user.hasPriv(PRIV.PRIV_USER_PROFILE));
}
