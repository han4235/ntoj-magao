import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    applyQuietHoursBeijing,
    buildPracticeDigestWechatPayload,
    computePracticeDigestSendAfter,
    mergePracticeDigestEntry,
    resolvePracticeDigestTeachers,
    type PracticeDigestEntry,
} from './practiceWechatDigestRules';

describe('practiceWechatDigestRules: timing and quiet hours (Beijing UTC+8)', () => {
    it('adds 15m quiet debounce and caps at 60m max wait during daytime', () => {
        const first = new Date('2026-12-06T11:00:00Z'); // 19:00 Beijing
        const send1 = computePracticeDigestSendAfter(first, first);
        assert.equal(send1.toISOString(), '2026-12-06T11:15:00.000Z'); // 19:15 Beijing

        const last = new Date('2026-12-06T11:50:00Z'); // 19:50 Beijing
        const sendCapped = computePracticeDigestSendAfter(first, last);
        assert.equal(sendCapped.toISOString(), '2026-12-06T12:00:00.000Z'); // capped at 20:00 Beijing
    });

    it('defers 22:30-08:00 Beijing times to the next 08:00 Beijing morning', () => {
        // 22:14 Beijing + 15m = 22:29 Beijing -> allowed immediately
        const beforeDnd = computePracticeDigestSendAfter(
            new Date('2026-12-06T14:14:00Z'),
            new Date('2026-12-06T14:14:00Z'),
        );
        assert.equal(beforeDnd.toISOString(), '2026-12-06T14:29:00.000Z');

        // 22:20 Beijing + 15m = 22:35 Beijing -> deferred to next day 08:00 Beijing (00:00Z)
        const eveningDnd = computePracticeDigestSendAfter(
            new Date('2026-12-06T14:20:00Z'),
            new Date('2026-12-06T14:20:00Z'),
        );
        assert.equal(eveningDnd.toISOString(), '2026-12-07T00:00:00.000Z');

        // 01:10 Beijing -> deferred to same day 08:00 Beijing (00:00Z)
        const midnightDnd = applyQuietHoursBeijing(new Date('2026-12-06T17:10:00Z'));
        assert.equal(midnightDnd.toISOString(), '2026-12-07T00:00:00.000Z');

        // 07:55 Beijing + 15m = 08:10 Beijing -> NOT deferred
        const earlyMorning = computePracticeDigestSendAfter(
            new Date('2026-12-06T23:55:00Z'),
            new Date('2026-12-06T23:55:00Z'),
        );
        assert.equal(earlyMorning.toISOString(), '2026-12-07T00:10:00.000Z');
    });
});

describe('practiceWechatDigestRules: teacher resolution and entry merge', () => {
    it('resolves owner + maintainers, deduplicates, and excludes student self and ungrouped', () => {
        const targets = resolvePracticeDigestTeachers([
            { name: 'GESP四级', owner: 3, maintainers: [4, 16], uids: [16, 17] },
            { name: '冲刺班', owner: 4, maintainers: [5], uids: [16] },
            { name: '别班', owner: 9, maintainers: [10], uids: [99] },
        ], 16);
        assert.deepEqual(targets, [
            { teacherUid: 3, className: 'GESP四级' },
            { teacherUid: 4, className: 'GESP四级' },
            { teacherUid: 5, className: '冲刺班' },
        ]);
        assert.deepEqual(resolvePracticeDigestTeachers([], 16), []);
    });

    it('merges repeated attempts on the same (uid, pid) preserving AC and latest rid', () => {
        const t1 = new Date('2026-12-06T11:00:00Z');
        const t2 = new Date('2026-12-06T11:03:00Z');
        const t3 = new Date('2026-12-06T11:05:00Z');
        let list: PracticeDigestEntry[] = [];
        list = mergePracticeDigestEntry(list, {
            uid: 16, pid: 1001, lastRid: 'r1', problemTitle: '凯撒密码',
            origin: 'problem', className: 'GESP四级', lastStatus: 'WA', accepted: false, lastAt: t1,
        });
        list = mergePracticeDigestEntry(list, {
            uid: 16, pid: 1001, lastRid: 'r2', problemTitle: '凯撒密码',
            origin: 'problem', className: 'GESP四级', lastStatus: 'AC', accepted: true, lastAt: t2,
        });
        list = mergePracticeDigestEntry(list, {
            uid: 16, pid: 1002, lastRid: 'r3', problemTitle: '不同的邻居',
            origin: 'problem', className: 'GESP四级', lastStatus: 'WA', accepted: false, lastAt: t3,
        });
        assert.equal(list.length, 2);
        assert.equal(list[0].attempts, 2);
        assert.equal(list[0].accepted, true);
        assert.equal(list[0].lastRid, 'r2');
        assert.equal(list[1].attempts, 1);
    });
});

describe('practiceWechatDigestRules: adaptive WeChat submit payload', () => {
    it('formats 1-student 1-problem notice linking directly to /record/:rid', () => {
        const payload = buildPracticeDigestWechatPayload({
            domainId: 'system',
            teacherUid: 3,
            studentNames: { 16: '赵奕玮' },
            entries: [{
                uid: 16, pid: 1001, lastRid: '69a000000000000000000001',
                problemTitle: '凯撒密码', origin: 'problem', className: 'GESP四级',
                lastStatus: 'AC', accepted: true, attempts: 2,
                lastAt: new Date('2026-12-06T11:10:00Z'),
            }],
        });
        assert.ok(payload);
        assert.equal(payload.kind, 'submit');
        assert.equal(payload.thing1, '题库自主练习');
        assert.equal(payload.thing5, '赵奕玮');
        assert.equal(payload.thing2, '凯撒密码（AC）');
        assert.equal(payload.thing9, 'GESP四级');
        assert.equal(
            payload.url,
            'https://mahao.anosm.com/wechat/enter?next=%2Frecord%2F69a000000000000000000001',
        );
    });

    it('formats 1-student multi-problem notice linking to /record?uidOrName=uid', () => {
        const payload = buildPracticeDigestWechatPayload({
            domainId: 'system',
            teacherUid: 3,
            studentNames: { 16: '高绎辰' },
            entries: [
                {
                    uid: 16, pid: 1001, lastRid: 'r1', problemTitle: '凯撒密码',
                    origin: 'problem', className: 'GESP四级', lastStatus: 'AC', accepted: true, attempts: 1,
                    lastAt: new Date('2026-12-06T11:05:00Z'),
                },
                {
                    uid: 16, pid: 1002, lastRid: 'r2', problemTitle: '不同的邻居',
                    origin: 'problem', className: 'GESP四级', lastStatus: 'WA', accepted: false, attempts: 3,
                    lastAt: new Date('2026-12-06T11:12:00Z'),
                },
            ],
        });
        assert.ok(payload);
        assert.equal(payload.thing5, '高绎辰');
        assert.ok(Array.from(payload.thing2).length <= 20);
        assert.match(payload.thing2, /1过1未过/);
        assert.equal(
            payload.url,
            'https://mahao.anosm.com/wechat/enter?next=%2Frecord%3FuidOrName%3D16',
        );
    });

    it('merges multi-student activity into 1 summary notice linking to /record', () => {
        const payload = buildPracticeDigestWechatPayload({
            domainId: 'classA',
            teacherUid: 3,
            studentNames: { 16: '赵奕玮', 17: '高绎辰', 18: '李明' },
            entries: [
                {
                    uid: 16, pid: 1001, lastRid: 'r1', problemTitle: '凯撒密码',
                    origin: 'problem', className: 'GESP四级', lastStatus: 'AC', accepted: true, attempts: 1,
                    lastAt: new Date('2026-12-06T11:05:00Z'),
                },
                {
                    uid: 17, pid: 1002, lastRid: 'r2', problemTitle: '不同的邻居',
                    origin: 'training', className: 'GESP三级', lastStatus: 'WA', accepted: false, attempts: 2,
                    lastAt: new Date('2026-12-06T11:08:00Z'),
                },
                {
                    uid: 18, pid: 1003, lastRid: 'r3', problemTitle: '数楼梯',
                    origin: 'problem', className: 'GESP四级', lastStatus: 'AC', accepted: true, attempts: 1,
                    lastAt: new Date('2026-12-06T11:12:00Z'),
                },
            ],
        });
        assert.ok(payload);
        assert.equal(payload.thing1, '独立练习汇总');
        assert.equal(payload.thing5, '李明、高绎辰等3人');
        assert.equal(payload.thing2, '共练3题(2过1未过)');
        assert.equal(payload.thing9, 'GESP四级等2组');
        assert.equal(
            payload.url,
            'https://mahao.anosm.com/wechat/enter?next=%2Fd%2FclassA%2Frecord',
        );
    });
});
