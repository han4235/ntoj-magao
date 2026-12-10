import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DIAMOND_TITLES, getTitleById } from '../dtoj-diamond/catalog';
import {
    buildChapterClaimKey,
    buildFullClearClaimKey,
    classifyChapterTier,
    evaluateSyllabusRewards,
    resolveFullClearTitleId,
    resolveSyllabusRewardBand,
} from './syllabusRewards';

// 1. 4-band level multiplier mapping
{
    assert.deepEqual(
        resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '1' }).chapterAmounts,
        { normal: 20, focus: 30, large: 40 },
    );
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '2' }).fullClearAmount, 60);
    assert.equal(resolveSyllabusRewardBand({ language: 'scratch', examTrack: 'GESP', examLevel: '4' }).multiplier, 1.0);
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'CUSTOM', examLevel: 'custom' }).multiplier, 1.0);
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'CIE', examLevel: '2' }).multiplier, 1.0);

    const b2 = resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '3' });
    assert.equal(b2.multiplier, 1.25);
    assert.deepEqual(b2.chapterAmounts, { normal: 25, focus: 35, large: 50 });
    assert.equal(b2.fullClearAmount, 80);
    assert.equal(resolveSyllabusRewardBand({ language: 'python', examTrack: 'CIE', examLevel: '4' }).multiplier, 1.25);

    const b3 = resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '5' });
    assert.equal(b3.multiplier, 1.5);
    assert.deepEqual(b3.chapterAmounts, { normal: 30, focus: 45, large: 60 });
    assert.equal(b3.fullClearAmount, 100);
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'CSP-J', examLevel: 'second' }).multiplier, 1.5);
    assert.equal(resolveSyllabusRewardBand({ language: 'python', examTrack: 'CIE', examLevel: '6' }).multiplier, 1.5);

    const b4 = resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '8' });
    assert.equal(b4.multiplier, 2.0);
    assert.deepEqual(b4.chapterAmounts, { normal: 40, focus: 60, large: 80 });
    assert.equal(b4.fullClearAmount, 150);
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'CSP-S', examLevel: 'all' }).multiplier, 2.0);
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'NOIP', examLevel: 'standard' }).multiplier, 2.0);
}

// 2. Single chapter 3-tier classification boundaries
{
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 20, isHotspot: false, isFocused: false }), 'large');
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 23, isHotspot: true, isFocused: true }), 'large');
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 19, isHotspot: true, isFocused: false }), 'focus');
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 19, isHotspot: false, isFocused: true }), 'focus');
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 19, isHotspot: false, isFocused: false }), 'normal');

    assert.equal(classifyChapterTier({ kind: 'theory', targetCount: 12, isHotspot: false, isFocused: false }), 'large');
    assert.equal(classifyChapterTier({ kind: 'theory', targetCount: 11, isHotspot: true, isFocused: false }), 'focus');
    assert.equal(classifyChapterTier({ kind: 'theory', targetCount: 9, isHotspot: false, isFocused: false }), 'normal');
}

// 3. Evaluate syllabus rewards for GESP 2 example (partial + full clear + idempotency)
{
    const plan = { language: 'cpp' as const, examTrack: 'GESP' as const, examLevel: '2', badgeText: 'C++ · GESP 二级' };
    const chapters = [
        { key: 'ch1', name: '嵌套循环', kind: 'code' as const, targetCount: 11, isHotspot: true, isFocused: true, status: 'solid' as const },
        { key: 'ch2', name: '图形输出', kind: 'code' as const, targetCount: 23, isHotspot: true, isFocused: true, status: 'solid' as const },
        { key: 'ch3', name: '数学库函数', kind: 'code' as const, targetCount: 15, isHotspot: false, isFocused: false, status: 'progressing' as const },
        { key: 'ch4', name: '二级理论训练', kind: 'theory' as const, targetCount: 12, isHotspot: true, isFocused: false, status: 'weak' as const },
    ];

    const res = evaluateSyllabusRewards({
        plan,
        chapters,
        claimedKeys: [buildChapterClaimKey('ch1')],
        claimUrl: '/study/analytics/syllabus/claim',
    });

    assert.equal(res.bandId, 'tier1');
    assert.equal(res.totalChapters, 4);
    assert.equal(res.solidCount, 2);
    assert.equal(res.byChapterKey.ch1.tier, 'focus');
    assert.equal(res.byChapterKey.ch1.amount, 30);
    assert.equal(res.byChapterKey.ch1.claimed, true);
    assert.equal(res.byChapterKey.ch1.claimable, false);

    assert.equal(res.byChapterKey.ch2.tier, 'large');
    assert.equal(res.byChapterKey.ch2.amount, 40);
    assert.equal(res.byChapterKey.ch2.eligible, true);
    assert.equal(res.byChapterKey.ch2.claimable, true);

    assert.equal(res.byChapterKey.ch3.tier, 'normal');
    assert.equal(res.byChapterKey.ch3.amount, 20);
    assert.equal(res.byChapterKey.ch3.eligible, false);

    assert.equal(res.byChapterKey.ch4.tier, 'large');
    assert.equal(res.byChapterKey.ch4.amount, 40);

    assert.equal(res.earnedDiamonds, 30);
    assert.equal(res.claimableDiamonds, 40);
    assert.equal(res.totalPossibleDiamonds, 30 + 40 + 20 + 40 + 60);
    assert.equal(res.fullClear.eligible, false);
    assert.equal(res.fullClear.claimable, false);
    assert.equal(res.fullClear.titleId, 'title_syllabus_gesp2');
    assert.equal(res.fullClear.titleName, 'GESP 二级满星');

    // All cleared
    const allSolid = chapters.map((c) => ({ ...c, status: 'solid' as const }));
    const resAll = evaluateSyllabusRewards({
        plan,
        chapters: allSolid,
        claimedKeys: [buildChapterClaimKey('ch1'), buildChapterClaimKey('ch2'), buildFullClearClaimKey(plan)],
    });
    assert.equal(resAll.fullClear.eligible, true);
    assert.equal(resAll.fullClear.claimed, true);
    assert.equal(resAll.fullClear.claimable, false);
    assert.equal(resAll.earnedDiamonds, 30 + 40 + 60);
    assert.equal(resAll.claimableDiamonds, 20 + 40);
}

// 4. Empty chapters should never unlock full clear
{
    const res = evaluateSyllabusRewards({
        plan: { language: 'cpp', examTrack: 'NOIP', examLevel: 'standard' },
        chapters: [],
        claimedKeys: [],
    });
    assert.equal(res.fullClear.eligible, false);
    assert.equal(res.fullClear.claimable, false);
    assert.equal(res.totalPossibleDiamonds, 0);
}

// 5. Exclusive titles exist in DIAMOND_TITLES and games.ts excludes exclusive titles from gacha
{
    const plansToCheck = [
        { examTrack: 'GESP', examLevel: '1' },
        { examTrack: 'GESP', examLevel: '2' },
        { examTrack: 'GESP', examLevel: '3' },
        { examTrack: 'GESP', examLevel: '4' },
        { examTrack: 'GESP', examLevel: '5' },
        { examTrack: 'GESP', examLevel: '6' },
        { examTrack: 'GESP', examLevel: '7' },
        { examTrack: 'GESP', examLevel: '8' },
        { examTrack: 'CSP-J', examLevel: 'second' },
        { examTrack: 'CSP-S', examLevel: 'all' },
        { examTrack: 'NOIP', examLevel: 'standard' },
        { examTrack: 'CIE', examLevel: '3' },
        { examTrack: 'CUSTOM', examLevel: 'custom' },
    ];
    for (const p of plansToCheck) {
        const id = resolveFullClearTitleId(p);
        const item = getTitleById(id);
        assert.ok(item, `Missing exclusive title in catalog: ${id}`);
        assert.equal(item.exclusive, true, `Title ${id} must be marked exclusive: true`);
    }
    const exclusiveCount = DIAMOND_TITLES.filter((t) => t.exclusive).length;
    assert.ok(exclusiveCount >= 13, `Expected >=13 exclusive titles, got ${exclusiveCount}`);

    const gamesSrc = fs.readFileSync(path.resolve(__dirname, '../dtoj-diamond/games.ts'), 'utf8');
    assert.match(gamesSrc, /isGachaPoolItem/, 'games.ts must filter exclusive titles out of gacha pool');
    assert.match(gamesSrc, /it\.kind === 'title' && it\.exclusive/, 'games.ts must exclude exclusive titles');
}

console.log('syllabusRewards.spec.ts: all assertions passed!');
