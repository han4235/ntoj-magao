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
    const groups = [];
    const routes = new Map();
    const navigation = [];
    let member = true;
    let authenticated = true;
    let studentNote = '';
    const user = {
        _id: 101, uname: 'hydro-student', displayName: 'Hydro 同学',
        hasPriv: () => authenticated, hasPerm: () => false,
    };
    const teachers = {
        201: { _id: 201, uname: 'li_teacher', displayName: '李老师' },
        202: { _id: 202, uname: 'wang_teacher', displayName: '' },
    };
    const grantCollection = {
        createIndex: async () => 'expiresAt_1',
        insertOne: async (doc) => docs.set(doc._id, doc),
        findOneAndDelete: async (query) => {
            const doc = docs.get(query._id);
            if (!doc || doc.domainId !== query.domainId || doc.challenge !== query.challenge || doc.expiresAt <= query.expiresAt.$gt) return null;
            docs.delete(query._id);
            return doc;
        },
    };
    const groupCollection = {
        find(query) {
            const matches = groups.filter((gdoc) => {
                if (query.domainId && gdoc.domainId !== query.domainId) return false;
                if (typeof query.uids === 'number' && !(Array.isArray(gdoc.uids) && gdoc.uids.includes(query.uids))) return false;
                if (Array.isArray(query.$or)) {
                    const hit = query.$or.some((sub) => (
                        (sub.owner !== undefined && gdoc.owner === sub.owner)
                        || (sub.maintainers !== undefined && Array.isArray(gdoc.maintainers) && gdoc.maintainers.includes(sub.maintainers))
                    ));
                    if (!hit) return false;
                }
                return true;
            });
            return { toArray: async () => matches };
        },
    };
    class Handler {}
    const hydro = {
        Handler,
        db: {
            collection: (name) => (name === 'user.group' ? groupCollection : grantCollection),
        },
        DomainModel: { getMultiUserInDomain: () => ({ limit: () => ({ hasNext: async () => member, next: async () => member ? { uid: 101, studentNote } : null }) }) },
        UserModel: {
            getById: async () => user,
            getList: async (_domainId, uids) => Object.fromEntries(uids.map((id) => [id, teachers[id]]).filter(([, u]) => Boolean(u))),
        },
        PERM: { PERM_EDIT_DOMAIN: 1, PERM_EDIT_PROBLEM: 2 }, PRIV: { PRIV_USER_PROFILE: 1 },
    };
    const input = fs.readFileSync(path.join(__dirname, '../packages/dtoj-ui/joycodeSso.ts'), 'utf8');
    const compiled = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
    assert.equal(compiled.diagnostics.length, 0);
    const module = { exports: {} };
    vm.runInNewContext(compiled.outputText, {
        module, exports: module.exports,
        require: (name) => name === 'hydrooj' ? hydro : require(name),
        process, Buffer, URL, Date, Set, Array, Number, String, Object,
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
    return { call, docs, groups, navigation, setStudentNote: (value) => { studentNote = value; }, setMember: (value) => { member = value; }, setAuthenticated: (value) => { authenticated = value; } };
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
    plugin.groups.push(
        { _id: { getTimestamp: () => new Date('2026-09-01T00:00:00Z') }, domainId: 'system', name: 'fall-li-sat', displayName: '秋季李老师周六13:15~15:15', owner: 201, maintainers: [202, 202], uids: [101, 102] },
        { _id: { getTimestamp: () => new Date('2026-10-01T00:00:00Z') }, domainId: 'system', name: 'camp-nov', uids: [101] },
        { _id: { getTimestamp: () => new Date('2026-11-01T00:00:00Z') }, domainId: 'system', name: 'other-class', displayName: '其他班', owner: 202, uids: [103] },
        { _id: { getTimestamp: () => new Date('2026-11-02T00:00:00Z') }, domainId: 'other-domain', name: 'foreign', owner: 201, uids: [101] },
    );
    plugin.setStudentNote('  六年级小林  ');
    const success = await token(code);
    assert.equal(success.status, 200);
    assert.equal(success.body.uid, 101);
    assert.equal(success.body.role, 'USER');
    assert.equal(success.body.remark, '六年级小林');
    assert.equal(success.body.domainId, 'system');
    assert.deepEqual(JSON.parse(JSON.stringify(success.body.groups)), [
        {
            name: 'camp-nov',
            displayName: 'camp-nov',
            ownerUid: null,
            maintainerUids: [],
            createdAtMs: Date.parse('2026-10-01T00:00:00Z'),
        },
        {
            name: 'fall-li-sat',
            displayName: '秋季李老师周六13:15~15:15',
            ownerUid: 201,
            maintainerUids: [202],
            createdAtMs: Date.parse('2026-09-01T00:00:00Z'),
        },
    ]);
    assert.deepEqual([...callback.searchParams.keys()].sort(), ['code', 'state']);

    // /joycode-sso/groups endpoint checks
    assert.equal((await plugin.call('/joycode-sso/groups', 'get', { headers: {} })).status, 401);
    assert.equal((await plugin.call('/joycode-sso/groups', 'get', { headers, query: { ownerUid: 'abc' } })).status, 400);
    const allGroupsRes = await plugin.call('/joycode-sso/groups', 'get', { headers });
    assert.equal(allGroupsRes.status, 200);
    assert.equal(allGroupsRes.headers['Cache-Control'], 'no-store');
    assert.equal(allGroupsRes.body.domainId, 'system');
    assert.deepEqual(JSON.parse(JSON.stringify(allGroupsRes.body.groups.map((g) => [g.name, g.ownerName, g.memberCount]))), [
        ['other-class', 'wang_teacher', 1],
        ['camp-nov', '', 1],
        ['fall-li-sat', '李老师', 2],
    ]);
    const teacherGroupsRes = await plugin.call('/joycode-sso/groups', 'get', { headers, query: { ownerUid: '202' } });
    assert.equal(teacherGroupsRes.status, 200);
    assert.deepEqual(JSON.parse(JSON.stringify(teacherGroupsRes.body.groups.map((g) => g.name))), ['other-class', 'fall-li-sat']);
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
    assert.equal((await plugin.call('/joycode-sso/groups', 'get', { headers })).status, 503);
    console.log('Hydro SSO checks passed');

    await runCourseTests();
    console.log('Hydro Joycode course checks passed');

    await runRpTests();
    console.log('Hydro Joycode RP checks passed');
}

function matchMongoExpr(doc, query) {
    for (const [key, cond] of Object.entries(query || {})) {
        if (key === '$or') {
            if (!Array.isArray(cond) || !cond.some((sub) => matchMongoExpr(doc, sub))) return false;
            continue;
        }
        if (key === 'joycodeLevels.0') {
            const exists = Array.isArray(doc.joycodeLevels) && doc.joycodeLevels.length > 0;
            if (cond?.$exists !== exists) return false;
            continue;
        }
        const val = doc[key];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
            if ('$lte' in cond && !(val instanceof Date && val.getTime() <= cond.$lte.getTime())) return false;
            if ('$in' in cond) {
                const ok = Array.isArray(val) ? val.some((v) => cond.$in.includes(v)) : cond.$in.includes(val);
                if (!ok) return false;
            }
            if ('$exists' in cond && (val !== undefined) !== cond.$exists) return false;
            if ('$size' in cond && (!Array.isArray(val) || val.length !== cond.$size)) return false;
        } else if (val !== cond) {
            return false;
        }
    }
    return true;
}

function loadCoursePlugin() {
    const lessons = [];
    const contests = [];
    let groupsByUid = { 101: ['ClassA', '101'] };
    let canManage = false;
    let hasHwPerm = false;
    let fetchCalls = [];
    let fetchCatalogPayload = {
        ok: true,
        data: {
            chapters: [{
                chapterId: 'ch1',
                title: '第一章',
                order: 1,
                sections: [{
                    sectionId: 'sec1',
                    title: '第一节',
                    order: 1,
                    levels: [{ levelId: 'ch1_l1', title: '第一关', order: 1, languages: ['python'], minStarsToPass: 2 }],
                }],
            }],
        },
    };
    let fetchProgressPayload = {
        ok: true,
        data: {
            thresholds: { ch1_l1: 2 },
            students: {
                101: {
                    linked: true,
                    nickname: '小林',
                    levels: {
                        ch1_l1: {
                            bestStars: 2,
                            passed: true,
                            attempts: 1,
                            lastPlayedAt: '2026-11-22T02:00:00Z',
                            byLang: { python: { bestStars: 2, passed: true, attempts: 1 } },
                        },
                    },
                },
            },
        },
    };

    class Handler {}
    class PermissionError extends Error {
        constructor(perm) { super(`PermissionError:${perm}`); this.perm = perm; }
    }
    const hydro = {
        Handler,
        PermissionError,
        PERM: { PERM_CREATE_HOMEWORK: 16, PERM_EDIT_HOMEWORK: 32 },
        db: {
            collection(name) {
                if (name !== 'dtoj_lesson_prep') throw new Error(`Unexpected collection: ${name}`);
                return {
                    find(query) {
                        const filtered = lessons.filter((doc) => matchMongoExpr(doc, query));
                        return {
                            project: () => ({ toArray: async () => filtered }),
                            toArray: async () => filtered,
                        };
                    },
                };
            },
        },
        ContestModel: {
            getMulti(domainId, query) {
                const filtered = contests.filter((doc) => doc.domainId === domainId && matchMongoExpr(doc, query));
                return { toArray: async () => filtered };
            },
        },
    };
    const loggerStub = { Logger: class { info() {} warn() {} error() {} } };
    const scopeStub = { myHomeworkGroups: async (_domainId, uid) => groupsByUid[uid] || [String(uid)] };
    const groupsStub = { canManageGroups: () => canManage };

    const compile = (file) => {
        const src = fs.readFileSync(path.join(__dirname, '../packages/dtoj-ui', file), 'utf8');
        const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
        assert.equal(out.diagnostics.length, 0);
        return out.outputText;
    };

    const pureMod = { exports: {} };
    vm.runInNewContext(compile('joycodeCoursePure.ts'), {
        module: pureMod, exports: pureMod.exports, require, process, URLSearchParams, URL, Date, Map, Set, Array, Number, String, Object,
    });

    const courseMod = { exports: {} };
    vm.runInNewContext(compile('joycodeCourse.ts'), {
        module: courseMod,
        exports: courseMod.exports,
        require: (name) => {
            if (name === 'hydrooj') return hydro;
            if (name === 'hydrooj/src/logger') return loggerStub;
            if (name === './homeworkScope') return scopeStub;
            if (name === './userGroups') return groupsStub;
            if (name === './joycodeCoursePure') return pureMod.exports;
            return require(name);
        },
        fetch: async (url, init = {}) => {
            fetchCalls.push({ url, init });
            const payload = String(url).endsWith('/api/oj/progress') ? fetchProgressPayload : fetchCatalogPayload;
            return { ok: true, status: 200, json: async () => payload };
        },
        process, Buffer, URL, URLSearchParams, Date, Map, Set, Array, Number, String, Object,
        AbortSignal: globalThis.AbortSignal,
        setTimeout, clearTimeout,
    });

    async function runHandler(HandlerCls, method, { query = {}, headers = {}, domainId = 'system' } = {}) {
        const inst = new HandlerCls();
        inst.user = { _id: 201, hasPerm: () => hasHwPerm };
        inst.request = { query, headers, body: {} };
        inst.response = { status: 200, headers: {}, addHeader(k, v) { this.headers[k] = v; } };
        await inst[method]({ domainId });
        return inst.response;
    }

    return {
        course: courseMod.exports,
        lessons,
        contests,
        fetchCalls,
        setCanManage: (v) => { canManage = v; },
        setHasHwPerm: (v) => { hasHwPerm = v; },
        runUnlocks: (opts) => runHandler(courseMod.exports.DtojJoycodeUnlocksHandler, 'get', opts),
        runCatalog: (opts) => runHandler(courseMod.exports.DtojJoycodeCatalogHandler, 'get', opts),
    };
}

async function runCourseTests() {
    delete process.env.JOYCODE_SSO_SECRET;
    process.env.JOYCODE_PUBLIC_URL = 'https://joycode.anosm.com';
    const harness = loadCoursePlugin();

    // Unlocks: 503 when secret missing
    assert.equal((await harness.runUnlocks({ query: { ojUid: '101' } })).status, 503);

    process.env.JOYCODE_SSO_SECRET = 'course-secret-'.repeat(3);
    // Unlocks: 401 when header missing or wrong
    assert.equal((await harness.runUnlocks({ query: { ojUid: '101' }, headers: {} })).status, 401);
    assert.equal((await harness.runUnlocks({ query: { ojUid: '101' }, headers: { 'x-joycode-sso-secret': 'wrong' } })).status, 401);

    const headers = { 'x-joycode-sso-secret': process.env.JOYCODE_SSO_SECRET };
    // Unlocks: 400 on invalid ojUid
    for (const bad of ['', 'abc', '0', '-5']) {
        assert.equal((await harness.runUnlocks({ query: { ojUid: bad }, headers })).status, 400);
    }

    const now = Date.now();
    const past = new Date(now - 3600_000);
    const olderPast = new Date(now - 7200_000);
    const future = new Date(now + 3600_000);

    harness.lessons.push(
        // Active class lesson prep (even ended -> persists)
        { domainId: 'system', group: 'ClassA', startAt: olderPast, endAt: past, joycodeLevels: ['ch1_l1', 'ch1_l2'] },
        // Future lesson prep -> excluded
        { domainId: 'system', group: 'ClassA', startAt: future, endAt: new Date(now + 7200_000), joycodeLevels: ['ch1_l3'] },
        // Other class -> excluded
        { domainId: 'system', group: 'ClassB', startAt: olderPast, endAt: past, joycodeLevels: ['ch2_l1'] },
    );
    harness.contests.push(
        // Ended homework assigned to ClassA -> persists
        { domainId: 'system', rule: 'homework', beginAt: olderPast, endAt: past, assign: ['ClassA'], joycodeLevels: ['ch3_l1'] },
        // Individual uid assignment ('101') -> included
        { domainId: 'system', rule: 'homework', beginAt: past, endAt: future, assign: ['101'], joycodeLevels: ['ch3_l2'] },
        // Public assignment (empty assign) -> included
        { domainId: 'system', rule: 'homework', beginAt: past, endAt: future, assign: [], joycodeLevels: ['ch3_l3'] },
        // Future homework -> excluded
        { domainId: 'system', rule: 'homework', beginAt: future, endAt: new Date(now + 7200_000), assign: ['ClassA'], joycodeLevels: ['ch4_l1'] },
        // Other group -> excluded
        { domainId: 'system', rule: 'homework', beginAt: past, endAt: future, assign: ['ClassB'], joycodeLevels: ['ch5_l1'] },
    );

    const res = await harness.runUnlocks({ query: { ojUid: '101' }, headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
    assert.deepEqual(JSON.parse(JSON.stringify(res.body)), {
        ok: true,
        ojUid: 101,
        levelIds: ['ch1_l1', 'ch1_l2', 'ch3_l1', 'ch3_l2', 'ch3_l3'],
    });

    // Revocation when teacher removes a level from lesson prep
    harness.lessons[0].joycodeLevels = ['ch1_l1'];
    const afterRevoke = await harness.runUnlocks({ query: { ojUid: '101' }, headers });
    assert.deepEqual(JSON.parse(JSON.stringify(afterRevoke.body.levelIds)), ['ch1_l1', 'ch3_l1', 'ch3_l2', 'ch3_l3']);

    // Catalog handler: denies student, allows homework teacher and fetches catalog without real network
    await assert.rejects(() => harness.runCatalog(), /PermissionError/);
    harness.setHasHwPerm(true);
    const catRes = await harness.runCatalog({ query: { refresh: '1' } });
    assert.equal(catRes.status, 200);
    assert.equal(catRes.body.ok, true);
    assert.equal(catRes.body.configured, true);
    assert.equal(catRes.body.catalog.chapters[0].chapterId, 'ch1');
    assert.equal(catRes.body.catalog.chapters[0].sections[0].levels[0].levelId, 'ch1_l1');
    assert.equal(harness.fetchCalls.length, 1);
    assert.equal(harness.fetchCalls[0].url, 'https://joycode.anosm.com/api/oj/catalog');
    assert.equal(harness.fetchCalls[0].init.headers['X-Joycode-SSO-Secret'], process.env.JOYCODE_SSO_SECRET);

    // Batch progress fetcher: parses /api/oj/progress envelope and thresholds cleanly
    const prog = await harness.course.fetchJoycodeProgress([101], ['ch1_l1']);
    assert.deepEqual(JSON.parse(JSON.stringify(prog)), {
        thresholds: { ch1_l1: 2 },
        students: {
            101: {
                linked: true,
                nickname: '小林',
                levels: {
                    ch1_l1: {
                        bestStars: 2,
                        passed: true,
                        attempts: 1,
                        lastPlayedAt: '2026-11-22T02:00:00Z',
                        byLang: { python: { bestStars: 2, passed: true, attempts: 1 } },
                    },
                },
            },
        },
    });
    assert.equal(harness.fetchCalls.length, 2);
    assert.equal(harness.fetchCalls[1].url, 'https://joycode.anosm.com/api/oj/progress');
}

function loadRpPlugin() {
    const domainUsers = [];
    const cacheDocs = new Map();
    const fetchCalls = [];
    const i18nLoads = [];
    const readyHandlers = [];
    const reports = [];
    let fetchHandler = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, data: { schemaVersion: 1, tierPoints: {}, students: {} } }),
    });

    const fakeGlobal = { Hydro: { model: { rp: {} } } };
    class Handler {}
    const hydro = {
        Handler,
        db: {
            collection(name) {
                if (name === 'domain.user') {
                    return {
                        find(query) {
                            const filtered = domainUsers.filter((doc) => matchMongoExpr(doc, query));
                            return {
                                project: () => ({ toArray: async () => filtered }),
                                toArray: async () => filtered,
                            };
                        },
                    };
                }
                if (name === 'dtoj_joycode_rp_cache') {
                    return {
                        async bulkWrite(ops) {
                            for (const op of ops) {
                                const id = op.updateOne.filter._id;
                                const setFields = op.updateOne.update.$set;
                                cacheDocs.set(id, { _id: id, ...setFields });
                            }
                            return { ok: 1 };
                        },
                        find(query) {
                            const filtered = [...cacheDocs.values()].filter((doc) => matchMongoExpr(doc, query));
                            return { toArray: async () => filtered };
                        },
                    };
                }
                throw new Error(`Unexpected collection: ${name}`);
            },
        },
    };
    const loggerStub = { Logger: class { info() {} warn() {} error() {} } };
    const compile = (file) => {
        const src = fs.readFileSync(path.join(__dirname, '../packages/dtoj-ui', file), 'utf8');
        const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
        assert.equal(out.diagnostics.length, 0);
        return out.outputText;
    };

    const pureMod = { exports: {} };
    vm.runInNewContext(compile('joycodeCoursePure.ts'), {
        module: pureMod, exports: pureMod.exports, require, process, URLSearchParams, URL, Date, Map, Set, Array, Number, String, Object,
    });

    const courseMod = { exports: {} };
    vm.runInNewContext(compile('joycodeCourse.ts'), {
        module: courseMod,
        exports: courseMod.exports,
        require: (name) => {
            if (name === 'hydrooj') return hydro;
            if (name === 'hydrooj/src/logger') return loggerStub;
            if (name === './homeworkScope') return {};
            if (name === './userGroups') return {};
            if (name === './joycodeCoursePure') return pureMod.exports;
            return require(name);
        },
        process, Buffer, URL, URLSearchParams, Date, Map, Set, Array, Number, String, Object,
    });

    const rpMod = { exports: {} };
    vm.runInNewContext(compile('joycodeRp.ts'), {
        module: rpMod,
        exports: rpMod.exports,
        global: fakeGlobal,
        require: (name) => {
            if (name === 'hydrooj') return hydro;
            if (name === 'hydrooj/src/logger') return loggerStub;
            if (name === 'hydrooj/src/script/rating') return { RpTypes: fakeGlobal.Hydro.model.rp };
            if (name === './joycodeCourse') return courseMod.exports;
            return require(name);
        },
        fetch: async (url, init = {}) => {
            fetchCalls.push({ url, init });
            return fetchHandler(url, init);
        },
        process, Buffer, URL, Date, Map, Set, Array, Number, String, Object, Math,
        AbortSignal: globalThis.AbortSignal,
        setTimeout, clearTimeout,
    });

    const ctx = {
        on(ev, fn) { if (ev === 'app/started') readyHandlers.push(fn); },
        i18n: { load(lang, dict) { i18nLoads.push({ lang, dict }); } },
    };
    rpMod.exports.applyJoycodeRp(ctx);

    return {
        rpMod: rpMod.exports,
        fakeGlobal,
        domainUsers,
        cacheDocs,
        fetchCalls,
        i18nLoads,
        reports,
        triggerReady: () => readyHandlers.forEach((fn) => fn()),
        setFetchHandler: (fn) => { fetchHandler = fn; },
        report: async (data) => { reports.push(data); },
    };
}

async function runRpTests() {
    process.env.JOYCODE_PUBLIC_URL = 'https://joycode.anosm.com';
    delete process.env.JOYCODE_SSO_SECRET;

    const h = loadRpPlugin();
    const def = h.fakeGlobal.Hydro.model.rp.joycode;
    assert.ok(def && typeof def.run === 'function');
    assert.equal(def.hidden, false);
    assert.equal(def.base, 0);
    assert.ok(h.i18nLoads.some((item) => item.lang === 'zh' && item.dict.rpDetailText_joycode === '闯关'));

    // Re-registering on ready preserves registration
    delete h.fakeGlobal.Hydro.model.rp.joycode;
    h.triggerReady();
    assert.ok(h.fakeGlobal.Hydro.model.rp.joycode);

    h.domainUsers.push(
        { domainId: 'system', uid: 1, join: true },
        { domainId: 'system', uid: 101, join: true },
        { domainId: 'system', uid: 102, join: true },
        { domainId: 'system', uid: 103, join: false },
        { domainId: 'other', uid: 104, join: true },
    );

    // Unconfigured secret: safely no-ops without fetching
    const udictUnconf = {};
    await def.run(['system'], udictUnconf, h.report);
    assert.deepEqual(udictUnconf, {});
    assert.equal(h.fetchCalls.length, 0);

    // Configured normal sync: only fetches domain members (101, 102), writes cache & udict
    process.env.JOYCODE_SSO_SECRET = 'rp-secret-'.repeat(4);
    h.setFetchHandler(async (url, init) => {
        const body = JSON.parse(init.body);
        assert.deepEqual(body.ojUids, [101, 102]);
        assert.equal(init.headers['X-Joycode-SSO-Secret'], process.env.JOYCODE_SSO_SECRET);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                data: {
                    schemaVersion: 1,
                    students: {
                        101: { totalThreeStars: 12, tiers: { 1: 10, 2: 2 }, rp: 1.3 },
                        102: { totalThreeStars: 0, tiers: {}, rp: 0 },
                    },
                },
            }),
        };
    });

    const udict1 = {};
    await def.run(['system'], udict1, h.report);
    assert.deepEqual(udict1, { 101: 1.3 });
    assert.equal(h.cacheDocs.get(101).rp, 1.3);
    assert.equal(h.cacheDocs.get(102).rp, 0);
    assert.equal(h.cacheDocs.has(103), false);
    assert.equal(h.cacheDocs.has(104), false);

    // Network/HTTP failure falls back to cache without zeroing existing RP
    h.setFetchHandler(async () => ({ ok: false, status: 502, json: async () => ({}) }));
    const udictFallback = {};
    await def.run(['system'], udictFallback, h.report);
    assert.deepEqual(udictFallback, { 101: 1.3 });

    h.setFetchHandler(async () => { throw new Error('ECONNRESET'); });
    const udictThrow = {};
    await def.run(['system'], udictThrow, h.report);
    assert.deepEqual(udictThrow, { 101: 1.3 });

    // Recovery with RP reduced to 0 updates cache and clears udict
    h.setFetchHandler(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            ok: true,
            data: { schemaVersion: 1, students: { 101: { totalThreeStars: 0, tiers: {}, rp: 0 } } },
        }),
    }));
    const udictRevoked = {};
    await def.run(['system'], udictRevoked, h.report);
    assert.deepEqual(udictRevoked, {});
    assert.equal(h.cacheDocs.get(101).rp, 0);
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { loadPlugin, loadCoursePlugin, loadRpPlugin };
