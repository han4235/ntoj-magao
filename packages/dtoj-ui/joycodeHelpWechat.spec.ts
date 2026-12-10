import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
    buildJoycodeDashboardSsoUrl,
    buildJoycodeHelpJumpPath,
    buildJoycodeHelpWechatPayloads,
    fitThingWithSuffix,
    formatHelpTeacherField,
    MAX_HELP_TEACHERS,
    normalizeHelpNotifyInput,
    resolveHelpTargetTeachers,
} from './joycodeHelpWechat';

test('normalizeHelpNotifyInput validates required ids and sanitizes optional fields', () => {
    assert.equal(normalizeHelpNotifyInput(null), null);
    assert.equal(normalizeHelpNotifyInput({ studentUserId: '../bad', levelId: 'c1_01' }), null);
    assert.equal(normalizeHelpNotifyInput({ studentUserId: 'u_1', levelId: 'bad level' }), null);

    const parsed = normalizeHelpNotifyInput({
        domainId: 'invalid domain!',
        studentUserId: 'u_stu_1',
        studentName: '  张小明  ',
        studentOjUid: 105,
        teacherOjUids: [12, 12, -1, 0, 'abc', 18],
        fallbackTeacherOjUids: [99],
        ojGroupName: 'py_class_a',
        className: '周六Python一班',
        levelId: 'level_pool11_1001',
        levelTitle: '冰原迷宫',
        language: 'Python',
        reasonLabel: '路线与障碍',
    }, 'system');

    assert.ok(parsed);
    assert.equal(parsed.domainId, 'system');
    assert.equal(parsed.studentName, '张小明');
    assert.equal(parsed.studentOjUid, 105);
    assert.deepEqual(parsed.teacherOjUids, [12, 18]);
    assert.deepEqual(parsed.fallbackTeacherOjUids, [99]);
    assert.equal(parsed.language, 'python');
});

test('resolveHelpTargetTeachers merges Joycode class owner and linked Hydro group maintainers', () => {
    const input = normalizeHelpNotifyInput({
        studentUserId: 'u_1',
        studentName: '小红',
        studentOjUid: 201,
        teacherOjUids: [10],
        ojGroupName: 'sat_py',
        className: '周六Python班',
        levelId: 'c1_03',
        levelTitle: '收集宝石',
        language: 'python',
    })!;

    const targets = resolveHelpTargetTeachers(input, [
        {
            name: 'sat_py',
            displayName: '周六Python班（OJ）',
            owner: 10,
            maintainers: [11, 201, 12],
            uids: [201, 202],
        },
        {
            name: 'other_group',
            owner: 99,
            uids: [201],
        },
    ]);

    assert.deepEqual(targets, [
        { teacherUid: 10, className: '周六Python班' },
        { teacherUid: 11, className: '周六Python班' },
        { teacherUid: 12, className: '周六Python班' },
    ]);
});

test('resolveHelpTargetTeachers falls back to Hydro student groups when Joycode has no class', () => {
    const input = normalizeHelpNotifyInput({
        studentUserId: 'u_2',
        studentName: '小刚',
        studentOjUid: 301,
        teacherOjUids: [],
        fallbackTeacherOjUids: [999],
        levelId: 'c2_01',
        levelTitle: '循环起步',
        language: 'cpp',
    })!;

    const targets = resolveHelpTargetTeachers(input, [
        { name: 'g1', displayName: 'C++启蒙班', owner: 20, maintainers: [21, 301], uids: [301] },
        { name: 'g2', displayName: '无关班', owner: 30, uids: [999] },
    ]);

    assert.deepEqual(targets, [
        { teacherUid: 20, className: 'C++启蒙班' },
        { teacherUid: 21, className: 'C++启蒙班' },
    ]);
});

test('resolveHelpTargetTeachers falls back to configured fallback teachers and enforces max limit', () => {
    const input = normalizeHelpNotifyInput({
        studentUserId: 'u_3',
        studentName: '小李',
        studentOjUid: 401,
        fallbackTeacherOjUids: [401, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
        levelId: 'c1_01',
        levelTitle: '第一关',
    })!;

    const targets = resolveHelpTargetTeachers(input, []);
    assert.equal(targets.length, MAX_HELP_TEACHERS - 1); // 401 excluded from top 10 parsed fallback list
    assert.equal(targets.some((t) => t.teacherUid === 401), false);
});

test('buildJoycodeHelpWechatPayloads builds valid qa template payload with scratch label, Beijing time and jump url', () => {
    const input = normalizeHelpNotifyInput({
        domainId: 'system',
        studentUserId: 'user_abc-1',
        studentName: '盛琦竞',
        studentOjUid: 500,
        teacherOjUids: [8],
        className: '秋季班李老师周六13点',
        levelId: 'level_pool11_1833',
        levelTitle: '极地列车与冰面渡河终极挑战关卡',
        language: 'scratch',
        reasonLabel: '遗漏采集',
    })!;

    const fixedNow = new Date('2026-12-10T06:05:00.000Z'); // Beijing 14:05
    const payloads = buildJoycodeHelpWechatPayloads(
        input,
        [{ teacherUid: 8, className: '秋季班李老师周六13点' }],
        fixedNow,
        { 8: '李老师' },
    );

    assert.equal(payloads.length, 1);
    const p = payloads[0];
    assert.equal(p.domainId, 'system');
    assert.equal(p.uid, 8);
    assert.equal(p.kind, 'qa');
    assert.equal(p.thing1, '盛琦竞（乐叮岛·积木）');
    assert.equal(Array.from(p.thing5 || '').length <= 20, true);
    assert.equal((p.thing5 || '').startsWith('求助·'), true);
    assert.equal((p.thing5 || '').endsWith('（遗漏采集）'), true);
    assert.equal(p.thing6, '盛琦竞');
    assert.equal(p.thing12, '秋季班李老师周六13点');
    assert.equal(p.time2, '2026年12月10日 14:05');
    assert.equal(
        p.url,
        'https://mahao.anosm.com/wechat/enter?next=%2Fjoycode-sso%2Fhelp-jump%3FhelpUser%3Duser_abc-1%26helpLevel%3Dlevel_pool11_1833',
    );

    assert.equal(formatHelpTeacherField('韩老师', '周六Python一班'), '韩老师·周六Python一班');
    assert.equal(formatHelpTeacherField('李老师', '秋季班李老师周六13点'), '秋季班李老师周六13点');
    assert.equal(formatHelpTeacherField('', ''), '乐叮岛老师');
});

test('fitThingWithSuffix and jump URL builders sanitize invalid inputs', () => {
    assert.equal(fitThingWithSuffix('第一关', '（代码语法）', 20), '第一关（代码语法）');
    assert.equal(buildJoycodeHelpJumpPath('bad/user', 'c1_01'), '/joycode-sso/help-jump?helpLevel=c1_01');
    assert.equal(
        buildJoycodeDashboardSsoUrl('https://joycode.anosm.com/', { helpUser: 'u_1', helpLevel: 'c1_02' }),
        'https://joycode.anosm.com/api/auth/oj/start?target=dashboard&helpUser=u_1&helpLevel=c1_02',
    );
    assert.equal(
        buildJoycodeDashboardSsoUrl('https://joycode.anosm.com', { helpUser: 'javascript:alert(1)', helpLevel: 'c1_02' }),
        'https://joycode.anosm.com/api/auth/oj/start?target=dashboard',
    );
});
