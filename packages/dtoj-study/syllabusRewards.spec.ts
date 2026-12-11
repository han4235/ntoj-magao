import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DIAMOND_TITLES, getTitleById } from '../dtoj-diamond/catalog';
import {
    buildChapterClaimKey,
    buildFullClearClaimKey,
    classifyChapterTier,
    evaluateSyllabusRewards,
    resolveFullClearTitleId,
    resolveSyllabusRewardBand,
    splitChapterStageAmounts,
    splitMilestoneAmounts,
    SYLLABUS_REWARD_BANDS,
} from './syllabusRewards';

test('4 档考纲难度倍率映射与严格同额拆段校验', () => {
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '2' }).id, 'tier1');
    assert.equal(resolveSyllabusRewardBand({ language: 'scratch', examTrack: 'GESP', examLevel: '4' }).id, 'tier1');
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '4' }).id, 'tier2');
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '6' }).id, 'tier3');
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'CSP-J', examLevel: 'j' }).id, 'tier3');
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'GESP', examLevel: '8' }).id, 'tier4');
    assert.equal(resolveSyllabusRewardBand({ language: 'cpp', examTrack: 'NOIP', examLevel: 'noip' }).id, 'tier4');

    // 验证所有档位的单章 3 段切分和严格等于原单章额度，且尾款最大
    for (const band of Object.values(SYLLABUS_REWARD_BANDS)) {
        for (const amt of Object.values(band.chapterAmounts)) {
            const [s1, s2, s3] = splitChapterStageAmounts(amt);
            assert.equal(s1 + s2 + s3, amt, `chapter split sum mismatch for ${amt}`);
            assert.ok(s1 <= s2 && s2 <= s3, `stage amounts should be monotonic for ${amt}`);
        }
        const [m1, m2, m3] = splitMilestoneAmounts(band.fullClearAmount);
        assert.equal(m1 + m2 + m3, band.fullClearAmount, `milestone split sum mismatch for ${band.fullClearAmount}`);
        assert.ok(m1 <= m2 && m2 <= m3, `milestone amounts should be monotonic for ${band.fullClearAmount}`);
    }
});

test('单章 3 档分类边界（大章优先于重点章，重点章优先于常规章）', () => {
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 20, isHotspot: false, isFocused: false }), 'large');
    assert.equal(classifyChapterTier({ kind: 'theory', targetCount: 12, isHotspot: true, isFocused: true }), 'large');
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 19, isHotspot: true, isFocused: false }), 'focus');
    assert.equal(classifyChapterTier({ kind: 'code', targetCount: 19, isHotspot: false, isFocused: false }), 'normal');
});

test('单章分段领奖：大章绝对题数保底防加题倒退 + 错题未清仅解前两段不解尾款', () => {
    const view = evaluateSyllabusRewards({
        plan: { language: 'cpp', examTrack: 'GESP', examLevel: '6' },
        chapters: [
            // 42 题大章，已做 7 题 -> s1 保底 8 题，还差 1 题领 +15
            { key: 'dp_linear', name: '一维线性DP', kind: 'code', targetCount: 42, solvedCount: 7, isHotspot: true, isFocused: false, status: 'weak' },
            // 22 题大章，已做 7 题 -> s1 = min(ceil(22*0.3)=7, 8) = 7 -> 可领起步 +15
            { key: 'dp_01', name: '01背包', kind: 'code', targetCount: 22, solvedCount: 7, isHotspot: true, isFocused: false, status: 'weak' },
            // 9 题常规章，已做 7 题但仍有未清错题(weak) -> s1(3)/s2(6) 可领(+5+10=15)，但尾款 s3(+15) 锁住！
            { key: 'dp_full', name: '完全背包', kind: 'code', targetCount: 9, solvedCount: 7, isHotspot: false, isFocused: false, status: 'weak' },
            // 7 题常规章，已通关 -> s1+s2+s3 共 +30 全部可领
            { key: 'greedy_pq', name: '优先队列贪心', kind: 'code', targetCount: 7, solvedCount: 8, isHotspot: false, isFocused: false, status: 'solid' },
        ],
        claimedKeys: [],
    });

    // 1. 一维线性 DP（42题大章，保底 8 题解 s1）
    const dpLinear = view.byChapterKey.dp_linear;
    assert.equal(dpLinear.amount, 60);
    assert.equal(dpLinear.stages[0].targetNeed, 8);
    assert.equal(dpLinear.stages[1].targetNeed, 16);
    assert.equal(dpLinear.claimable, false);
    assert.equal(dpLinear.nextHint, '再过 1 题领 +15');

    // 2. 01 背包（22题大章，7题已解 s1）
    const dp01 = view.byChapterKey.dp_01;
    assert.equal(dp01.claimable, true);
    assert.equal(dp01.claimableAmount, 15);
    assert.equal(dp01.claimableLabel, '起步');

    // 3. 完全背包（已做 7/9 但 status=weak，前两段可领 15，尾款 15 必须通关清错题）
    const dpFull = view.byChapterKey.dp_full;
    assert.equal(dpFull.amount, 30);
    assert.equal(dpFull.claimableAmount, 15);
    assert.equal(dpFull.stages[0].claimable, true);
    assert.equal(dpFull.stages[1].claimable, true);
    assert.equal(dpFull.stages[2].claimable, false);
    assert.equal(dpFull.nextHint, '通关领 +15');

    // 4. 优先队列贪心（已通关，三段共 30 可一键全领）
    const greedy = view.byChapterKey.greedy_pq;
    assert.equal(greedy.claimableAmount, 30);
    assert.equal(greedy.claimableLabel, '通关全领');
});

test('顶部 3 档里程碑（30% / 60% / 80% 毕业解锁限定称号）与老数据兼容防重', () => {
    const chapters = Array.from({ length: 19 }, (_, i) => ({
        key: `ch_${i + 1}`,
        name: `章节${i + 1}`,
        kind: 'code' as const,
        targetCount: 10,
        solvedCount: i < 16 ? 10 : 0,
        isHotspot: false,
        isFocused: false,
        status: (i < 16 ? 'solid' : 'unstarted') as 'solid' | 'unstarted',
    }));

    const view = evaluateSyllabusRewards({
        plan: { language: 'cpp', examTrack: 'GESP', examLevel: '6' },
        chapters,
        claimedKeys: [
            buildChapterClaimKey('ch_1', 's3'), // 老版全额已领 Key
            buildFullClearClaimKey({ language: 'cpp', examTrack: 'GESP', examLevel: '6' }, 'm1'),
        ],
    });

    // 19 章的 3 档阈值：ceil(19*0.3)=6, ceil(19*0.6)=12, ceil(19*0.8)=16
    assert.equal(view.milestones.length, 3);
    assert.equal(view.milestones[0].targetChapters, 6);
    assert.equal(view.milestones[0].claimed, true);
    assert.equal(view.milestones[1].targetChapters, 12);
    assert.equal(view.milestones[1].claimable, true);
    assert.equal(view.milestones[1].amount, 35);
    assert.equal(view.milestones[2].targetChapters, 16);
    assert.equal(view.milestones[2].claimable, true);
    assert.equal(view.milestones[2].amount, 40);
    assert.equal(view.milestones[2].grantsTitle, true);
    assert.equal(view.fullClear.claimable, true);
    assert.equal(view.fullClear.titleName, 'GESP 六级破壁者');

    // 老版 ch:ch_1 已领时，ch_1 的 3 段自动全为已领，不重复发钻
    assert.equal(view.byChapterKey.ch_1.claimed, true);
    assert.equal(view.byChapterKey.ch_1.claimedStageCount, 3);
    assert.equal(view.byChapterKey.ch_1.claimableAmount, 0);
    assert.equal(view.byChapterKey.ch_1.earnedAmount, 30);
});

test('所有限定称号均存在于 catalog 且标记 exclusive=true，且盲盒奖池已过滤', () => {
    const tracks = [
        { examTrack: 'GESP', examLevel: '1' },
        { examTrack: 'GESP', examLevel: '2' },
        { examTrack: 'GESP', examLevel: '6' },
        { examTrack: 'GESP', examLevel: '8' },
        { examTrack: 'CSP-J', examLevel: 'j' },
        { examTrack: 'CSP-S', examLevel: 's' },
        { examTrack: 'NOIP', examLevel: 'noip' },
        { examTrack: 'CIE', examLevel: '3' },
        { examTrack: 'CUSTOM', examLevel: 'custom' },
    ];
    for (const t of tracks) {
        const id = resolveFullClearTitleId(t);
        const item = getTitleById(id);
        assert.ok(item, `Missing title ${id}`);
        assert.equal(item.exclusive, true);
    }
    const exclusiveCount = DIAMOND_TITLES.filter((t) => t.exclusive).length;
    assert.ok(exclusiveCount >= 13);

    const gamesSrc = fs.readFileSync(path.join(__dirname, '../dtoj-diamond/games.ts'), 'utf8');
    assert.match(gamesSrc, /it\.kind === 'title' && it\.exclusive/);
});
