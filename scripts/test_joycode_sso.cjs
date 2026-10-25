// node scripts/test_joycode_sso.cjs （需要项目 devDependency typescript）
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// 导入真实插件模块，只替换 Hydro 与 Mongo 的宿主接口；不连接线上服务。
function loadPlugin() {
    const docs = new Map();
    const routes = new Map();
    const navigation = [];
    let member = true;
    let authenticated = true;
    let studentNote = '';
    const user = {
        _id: 101, uname: 'hydro-student', displayName: 'Hydro 同学',
        hasPriv: () => authenticated, hasPerm: () => false,
    };
    const collection = {
        createIndex: async () => 'expiresAt_1',
        insertOne: async (doc) => docs.set(doc._id, doc),
        findOneAndDelete: async (query) => {
            const doc = docs.get(query._id);
            if (!doc || doc.domainId !== query.domainId || doc.challenge !== query.challenge || doc.expiresAt <= query.expiresAt.$gt) return null;
            docs.delete(query._id);
            return doc;
        },
    };
    class Handler {}
    const hydro = {
        Handler, db: { collection: () => collection },
        DomainModel: { getMultiUserInDomain: () => ({ limit: () => ({ hasNext: async () => member, next: async () => member ? { uid: 101, studentNote } : null }) }) },
        UserModel: { getById: async () => user },
        PERM: { PERM_EDIT_DOMAIN: 1, PERM_EDIT_PROBLEM: 2 }, PRIV: { PRIV_USER_PROFILE: 1 },
    };
    const input = fs.readFileSync(path.join(__dirname, '../packages/dtoj-ui/joycodeSso.ts'), 'utf8');
    const compiled = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
    assert.equal(compiled.diagnostics.length, 0);
    const module = { exports: {} };
    vm.runInNewContext(compiled.outputText, {
        module, exports: module.exports,
        require: (name) => name === 'hydrooj' ? hydro : require(name),
        process, Buffer, URL, Date,
        global: { Hydro: { ui: { inject: (...args) => navigation.push(args) } } },
    });
    module.exports.applyJoycodeSso({ Route: (name, url, handler) => routes.set(url, handler) });
    async function call(url, method, { query = {}, body = {}, headers = {}, domainId = 'system' } = {}) {
        const instance = new (routes.get(url))();
        instance.user = user;
        instance.request = { query, body, headers };
        instance.response = { status: 200, headers: {}, addHeader(key, value) { this.headers[key] = value; } };
        await instance[method]({ domainId });
        return instance.response;
    }
    return { call, docs, navigation, setStudentNote: (value) => { studentNote = value; }, setMember: (value) => { member = value; }, setAuthenticated: (value) => { authenticated = value; } };
}

async function main() {
    process.env.JOYCODE_SSO_SECRET = 'test-secret-'.repeat(4);
    process.env.JOYCODE_PUBLIC_URL = 'https://joycode.anosm.com';
    const plugin = loadPlugin();
    assert.equal(plugin.navigation[0][2].href, 'https://joycode.anosm.com/api/auth/oj/start');
    const state = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const query = { state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), redirect_uri: 'https://evil.example/' };
    const headers = { 'x-joycode-sso-secret': process.env.JOYCODE_SSO_SECRET };
    const authorize = () => plugin.call('/joycode-sso/authorize', 'get', { query });
    const token = (code, extra = {}) => plugin.call('/joycode-sso/token', 'post', { body: { code, code_verifier: verifier }, headers, ...extra });
    plugin.setStudentNote('原备注');
    const first = await authorize();
    const callback = new URL(first.redirect);
    assert.equal(callback.origin, 'https://joycode.anosm.com');
    assert.equal(callback.pathname, '/api/auth/oj/callback');
    assert.equal(callback.searchParams.get('state'), state);
    assert.equal(first.headers['Cache-Control'], 'no-store');
    const code = callback.searchParams.get('code');
    assert.equal((await token(code, { headers: {} })).status, 401);
    assert.equal((await token(code, { body: { code, code_verifier: state } })).status, 401);
    assert.equal((await token(code, { domainId: 'other-domain' })).status, 401);
    plugin.setStudentNote('  六年级小林  ');
    const success = await token(code);
    assert.equal(success.status, 200);
    assert.equal(success.body.uid, 101);
    assert.equal(success.body.role, 'USER');
    assert.equal(success.body.remark, '六年级小林');
    assert.deepEqual([...callback.searchParams.keys()].sort(), ['code', 'state']);
    plugin.setStudentNote('');
    const noNoteCode = new URL((await authorize()).redirect).searchParams.get('code');
    assert.equal((await token(noNoteCode)).body.remark, '');
    assert.equal((await token(code)).status, 401);
    const secondCode = new URL((await authorize()).redirect).searchParams.get('code');
    for (const doc of plugin.docs.values()) doc.expiresAt = new Date(0);
    assert.equal((await token(secondCode)).status, 401);
    const thirdCode = new URL((await authorize()).redirect).searchParams.get('code');
    plugin.setMember(false);
    assert.equal((await token(thirdCode)).status, 401);
    assert.equal((await authorize()).status, 401);
    plugin.setMember(true);
    plugin.setAuthenticated(false);
    assert.equal((await authorize()).status, 401);
    plugin.setAuthenticated(true);
    assert.equal((await plugin.call('/joycode-sso/authorize', 'get', { query: { ...query, state: 'invalid' } })).status, 400);
    delete process.env.JOYCODE_SSO_SECRET;
    const fallback = loadPlugin();
    assert.equal(fallback.navigation.length, 1);
    assert.equal(fallback.navigation[0][2].href, 'https://joycode.anosm.com/');
    assert.equal((await authorize()).status, 503);
    console.log('Hydro SSO checks passed');
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { loadPlugin };
