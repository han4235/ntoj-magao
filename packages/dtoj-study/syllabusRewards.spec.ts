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

test('考纲真题难度达标池过滤：剔除超纲拔高题出分母、高频封顶 12 题、上限难度≥3且含官方真题≥2', async () => {
    const { computeSyllabusMatrix, resolveExamDifficultyBand } = await import('./syllabus');
    const band = resolveExamDifficultyBand('GESP', '6');
    assert.ok(band);
    assert.equal(band.max, 4);
    assert.equal(band.preferred, 3);

    // 模拟 GESP 六级「一维线性DP」42 题：10 道普及-(d2) + 20 道黄题(d3) + 7 道绿题(d4，含 2 道官方真题) + 3 道蓝题(d5) + 2 道黑题(d7)
    const trainingPids: number[] = [];
    const pdict: Record<number, any> = {};
    for (let i = 1; i <= 42; i += 1) {
        const pid = 1000 + i;
        trainingPids.push(pid);
        const diff = i <= 10 ? 2 : (i <= 30 ? 3 : (i <= 37 ? 4 : (i <= 40 ? 5 : 7)));
        pdict[pid] = {
            docId: pid,
            pid: `P${pid}`,
            title: `DP_${i}`,
            difficulty: diff,
            tag: (i === 31 || i === 32) ? ['动态规划', '官方真题', 'GESP六级'] : ['动态规划'],
        };
    }

    const spec = {
        key: 'dp_linear',
        name: '一维线性DP',
        kind: 'code' as const,
        isHotspot: true,
        tagFamilies: ['dp'],
        keywords: ['一维线性DP'],
        trainingPids,
        targetCount: 42,
    };

    // 场景 A：只做了 10 道普及-(d2) + 2 道黄题(d3) = 12 题，未达本级上限难度绿题(d4) -> 卡在 84% progressing！
    const resEasyOnly = computeSyllabusMatrix({
        specs: [spec],
        solvedPdocs: [...trainingPids.slice(0, 10), trainingPids[10], trainingPids[11]].map((pid) => pdict[pid]),
        activeMistakes: [],
        focusChapters: [],
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        pdictByDocId: pdict,
        difficultyBand: band,
    });
    const chA = resEasyOnly.chapters[0];
    assert.equal(chA.targetCount, 12);
    assert.equal(chA.poolCount, 42);
    assert.equal(chA.stretchCount, 5);
    assert.equal(chA.coreDifficultyLabel, '普及+/提高');
    assert.equal(chA.coreTargetCount, 3);
    assert.equal(chA.coreSolvedCount, 0);
    assert.equal(chA.coreDeficit, 3);
    assert.equal(chA.officialCoreTargetCount, 2);
    assert.equal(chA.officialCoreSolvedCount, 0);
    assert.equal(chA.officialCoreDeficit, 2);
    assert.equal(chA.masteryPct, 84);
    assert.equal(chA.status, 'progressing');

    // 场景 B：做了 8 道普及-(d2) + 2 道绿题(d4)官方真题 + 1 道超纲蓝题(d5) = 11 题（含 3 道 >= d4 且含 2 道官方真题）-> 顺利通关！
    const solvedMixed = [
        ...trainingPids.slice(0, 8),
        trainingPids[30], // d4 官方真题
        trainingPids[31], // d4 官方真题
        trainingPids[38], // d5 蓝题（1:1 折抵且计入核心！）
    ].map((pid) => pdict[pid]);
    const resMixed = computeSyllabusMatrix({
        specs: [spec],
        solvedPdocs: solvedMixed,
        activeMistakes: [],
        focusChapters: [],
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        pdictByDocId: pdict,
        difficultyBand: band,
    });
    const chB = resMixed.chapters[0];
    assert.equal(chB.coreSolvedCount, 3);
    assert.equal(chB.coreDeficit, 0);
    assert.equal(chB.officialCoreSolvedCount, 2);
    assert.equal(chB.officialCoreDeficit, 0);
    assert.equal(chB.status, 'solid');
    assert.ok(chB.masteryPct >= 85);
});

test('GESP 二级「数位拆解」防刷入门题通关：16 入门 + 2 普通普及− + 0 普及−官方真题卡在 84%', async () => {
    const { computeSyllabusMatrix, resolveExamDifficultyBand } = await import('./syllabus');
    const band = resolveExamDifficultyBand('GESP', '2');
    assert.ok(band);
    assert.equal(band.max, 2);

    const trainingPids: number[] = [];
    const pdict: Record<number, any> = {};
    // 20 道入门题（前 5 道为入门官方真题）
    for (let i = 1; i <= 20; i += 1) {
        const pid = 2000 + i;
        trainingPids.push(pid);
        pdict[pid] = {
            docId: pid,
            pid: `P${pid}`,
            title: `入门_${i}`,
            difficulty: 1,
            tag: i <= 5 ? ['数位拆解', '官方真题', 'GESP二级'] : ['数位拆解'],
        };
    }
    // 3 道普及−官方真题（P4008 自幂数判断、P4011 幸运数、P4016 数字黑洞）
    for (const pid of [4008, 4011, 4016]) {
        trainingPids.push(pid);
        pdict[pid] = {
            docId: pid,
            pid: `P${pid}`,
            title: `官方真题_${pid}`,
            difficulty: 2,
            tag: ['数位拆解', '官方真题', 'GESP二级'],
        };
    }
    // 5 道普通普及−练习题（P1094、P1095 等）
    for (let i = 1; i <= 5; i += 1) {
        const pid = 1093 + i;
        trainingPids.push(pid);
        pdict[pid] = {
            docId: pid,
            pid: `P${pid}`,
            title: `普通普及减_${i}`,
            difficulty: 2,
            tag: ['数位拆解'],
        };
    }

    const spec = {
        key: 'gesp2_digits',
        name: '数位拆解',
        kind: 'code' as const,
        isHotspot: true,
        tagFamilies: ['math'],
        keywords: ['数位拆解'],
        trainingPids,
        targetCount: 28,
    };

    // 学生做了 16 道入门题（含 5 道入门真题）+ 2 道普通普及−题（P1094/P1095），未做普及−官方真题
    const solvedBefore = [
        ...trainingPids.slice(0, 16),
        1094,
        1095,
    ].map((pid) => pdict[pid]);
    const resBefore = computeSyllabusMatrix({
        specs: [spec],
        solvedPdocs: solvedBefore,
        activeMistakes: [],
        focusChapters: ['数位拆解'],
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        pdictByDocId: pdict,
        difficultyBand: band,
    });
    const chBefore = resBefore.chapters[0];
    assert.equal(chBefore.solvedCount, 18);
    assert.equal(chBefore.targetCount, 12);
    assert.equal(chBefore.coreDifficultyLabel, '普及−');
    assert.equal(chBefore.coreTargetCount, 3);
    assert.equal(chBefore.coreSolvedCount, 2);
    assert.equal(chBefore.coreDeficit, 1);
    assert.equal(chBefore.officialCoreTargetCount, 2);
    assert.equal(chBefore.officialCoreSolvedCount, 0);
    assert.equal(chBefore.officialCoreDeficit, 2);
    assert.equal(chBefore.masteryPct, 84);
    assert.equal(chBefore.status, 'progressing');

    // 补做 2 道普及−官方真题（P4008、P4016）后立即通关
    const resAfter = computeSyllabusMatrix({
        specs: [spec],
        solvedPdocs: [...solvedBefore, pdict[4008], pdict[4016]],
        activeMistakes: [],
        focusChapters: ['数位拆解'],
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        pdictByDocId: pdict,
        difficultyBand: band,
    });
    const chAfter = resAfter.chapters[0];
    assert.equal(chAfter.coreSolvedCount, 4);
    assert.equal(chAfter.coreDeficit, 0);
    assert.equal(chAfter.officialCoreSolvedCount, 2);
    assert.equal(chAfter.officialCoreDeficit, 0);
    assert.equal(chAfter.status, 'solid');
    assert.equal(chAfter.masteryPct, 100);
});

test('已绑定明确题单的章节严禁通过 dp 等宽泛大类标签把章外题一题多算', async () => {
    const { computeSyllabusMatrix, resolveExamDifficultyBand } = await import('./syllabus');
    const band = resolveExamDifficultyBand('GESP', '6');
    const pdict: Record<number, any> = {
        4083: { docId: 4083, pid: 'P4083', title: '小杨和整数拆分', difficulty: 3, tag: ['动态规划', '官方真题'] },
        4131: { docId: 4131, pid: 'P4131', title: '学习小组', difficulty: 3, tag: ['动态规划', '官方真题'] },
        9001: { docId: 9001, pid: 'P9001', title: '站外DP题1', difficulty: 3, tag: ['动态规划'] },
        9002: { docId: 9002, pid: 'P9002', title: '站外DP题2', difficulty: 3, tag: ['动态规划'] },
        9003: { docId: 9003, pid: 'P9003', title: '站外DP题3', difficulty: 3, tag: ['动态规划'] },
    };
    const specs = [
        {
            key: 'dp_complete_pack',
            name: '完全背包',
            kind: 'code' as const,
            isHotspot: false,
            tagFamilies: ['dp'],
            keywords: ['完全背包'],
            trainingPids: [4083, 4131],
            targetCount: 2,
        },
    ];
    const res = computeSyllabusMatrix({
        specs,
        solvedPdocs: [pdict[4083], pdict[9001], pdict[9002], pdict[9003]],
        activeMistakes: [],
        focusChapters: [],
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        pdictByDocId: pdict,
        difficultyBand: band,
    });
    assert.equal(res.chapters[0].solvedCount, 1);
});

test('今天最该先练三槽位配比：#1 错题清零 + #2 破84%真题攻坚（对齐官方真题）+ #3 理论防偏科', async () => {
    const { computeSyllabusMatrix, computeTrainingDirections, resolveExamDifficultyBand } = await import('./syllabus');
    const band = resolveExamDifficultyBand('GESP', '2');
    assert.ok(band);

    const pdict: Record<number, any> = {
        // ch_mistake: 图形输出（有 1 道未掌握错题 3001）
        3001: { docId: 3001, pid: 'P3001', title: 'X字矩阵', difficulty: 1, tag: ['图形输出'] },
        3002: { docId: 3002, pid: 'P3002', title: '菱形输出', difficulty: 1, tag: ['图形输出'] },
        // ch_digits: 数位拆解（已过 10 入门 + 2 普通普及−，卡在 84%，差普及−官方真题 P4008、P4016）
        4008: { docId: 4008, pid: 'P4008', title: '自幂数判断', difficulty: 2, tag: ['数位拆解', '官方真题', 'GESP二级'] },
        4016: { docId: 4016, pid: 'P4016', title: '数字黑洞', difficulty: 2, tag: ['数位拆解', '官方真题', 'GESP二级'] },
        1089: { docId: 1089, pid: 'P1089', title: '数字反转', difficulty: 1, tag: ['数位拆解'] },
        // ch_loop: 嵌套循环（编程高频未开始）
        5001: { docId: 5001, pid: 'P5001', title: '乘法表', difficulty: 1, tag: ['嵌套循环'] },
        // ch_theory: 理论训练（客观题未开始）
        6001: { docId: 6001, pid: 'T6001', title: 'GESP二级理论卷1', difficulty: 1, config: { type: 'objective' }, tag: ['理论'] },
    };
    const digitSolvedIds: number[] = [];
    for (let i = 1; i <= 10; i += 1) {
        const pid = 2100 + i;
        digitSolvedIds.push(pid);
        pdict[pid] = { docId: pid, pid: `P${pid}`, title: `数位入门_${i}`, difficulty: 1, tag: ['数位拆解'] };
    }
    for (const pid of [1094, 1095]) {
        digitSolvedIds.push(pid);
        pdict[pid] = { docId: pid, pid: `P${pid}`, title: `普通普及减_${pid}`, difficulty: 2, tag: ['数位拆解'] };
    }

    const specs = [
        {
            key: 'ch_mistake',
            name: '图形输出',
            kind: 'code' as const,
            isHotspot: true,
            tagFamilies: ['basic'],
            keywords: ['图形输出'],
            trainingPids: [3001, 3002],
            targetCount: 2,
        },
        {
            key: 'ch_digits',
            name: '数位拆解',
            kind: 'code' as const,
            isHotspot: true,
            tagFamilies: ['math'],
            keywords: ['数位拆解'],
            trainingPids: [...digitSolvedIds, 1089, 4008, 4016],
            targetCount: 15,
        },
        {
            key: 'ch_loop',
            name: '嵌套循环',
            kind: 'code' as const,
            isHotspot: true,
            tagFamilies: ['basic'],
            keywords: ['嵌套循环'],
            trainingPids: [5001],
            targetCount: 1,
        },
        {
            key: 'ch_theory',
            name: 'GESP二级理论训练',
            kind: 'theory' as const,
            isHotspot: true,
            tagFamilies: ['basic'],
            keywords: ['理论'],
            trainingPids: [6001],
            targetCount: 1,
        },
    ];

    const activeMistakes: any[] = [
        {
            _id: 'm_3001',
            pid: 3001,
            kind: 'code',
            status: 'unmastered',
            wrongCount: 2,
            archived: false,
            tagFamilies: ['basic'],
            errorReasons: [],
            updatedAt: new Date(),
        },
    ];

    const solvedPdocs = digitSolvedIds.map((id) => pdict[id]);
    const { chapters } = computeSyllabusMatrix({
        specs,
        solvedPdocs,
        activeMistakes,
        focusChapters: ['图形输出', '数位拆解'],
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        pdictByDocId: pdict,
        difficultyBand: band,
    });

    const directions = computeTrainingDirections({
        plan: { examTrack: 'GESP', examLevel: '2', examScope: 'both', examDate: null, focusChapters: ['图形输出', '数位拆解'] },
        chapters,
        specs,
        activeMistakes,
        solvedPidSet: new Set(digitSolvedIds),
        candidatePool: [],
        pdictByDocId: pdict,
        mistakesBaseUrl: '/study/mistakes',
        uidQuery: '',
        problemUrlOf: (d) => `/p/${d.docId}`,
        mistakeDetailUrlOf: (id) => `/study/mistakes/${id}`,
    });

    assert.equal(directions.length, 3);
    // #1 错题清零位
    assert.equal(directions[0].slotRole, 'finish');
    assert.equal(directions[0].chapterKey, 'ch_mistake');
    assert.equal(directions[0].problems[0].docId, 3001);
    // #2 真题攻坚位（破 84% 卡关，必须推普及−官方真题 P4008，而不是入门题 P1089！）
    assert.equal(directions[1].slotRole, 'exam');
    assert.equal(directions[1].chapterKey, 'ch_digits');
    assert.equal(directions[1].problems[0].docId, 4008);
    assert.equal(directions[1].problems[0].badgeLabel, '官方真题');
    assert.match(directions[1].goalTag || '', /普及−.*真题通关/);
    // #3 理论防偏科位（前两槽全是编程，自动留给未通关的理论专题）
    assert.equal(directions[2].slotRole, 'balance');
    assert.equal(directions[2].chapterKey, 'ch_theory');
    assert.equal(directions[2].problems[0].docId, 6001);
});
