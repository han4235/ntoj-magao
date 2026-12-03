import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildChapterPresetsMap,
    buildSyllabusSpec,
    computeDaysRemaining,
    computeDifficultyLadder,
    computeGrowthTrend8Weeks,
    computeSyllabusMatrix,
    computeTrainingDirections,
    computeWeeklyQuotaProgress,
    defaultFocusChapterSuggestions,
    formatDateInput,
    formatExamLevelLabel,
    formatPlanBadge,
    sanitizePlanInput,
} from './syllabus';
import { DIFFICULTY_LABELS } from './types';
import type { StudyMistakeDoc } from './types';

function makeMistake(overrides: Partial<StudyMistakeDoc> = {}): StudyMistakeDoc {
    const now = new Date('2026-12-02T04:00:00Z');
    return {
        _id: '000000000000000000000001' as any,
        domainId: 'system',
        uid: 1001,
        mistakeKey: 'p:101',
        kind: 'code',
        pid: 101,
        source: 'auto_fail',
        status: 'unmastered',
        wrongCount: 1,
        errorReasons: [],
        folders: [],
        studentNote: '',
        teacherNotes: [],
        consolidation: {
            pids: [],
            assignedBy: 'auto',
            passedPids: [],
            passedRids: [],
            retryCount: 0,
        },
        tagFamilies: [],
        gespLevels: [],
        difficulty: 2,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
}

function makeProblem(docId: number, overrides: Record<string, any> = {}) {
    return {
        docId,
        pid: `P${docId}`,
        title: `题目 ${docId}`,
        tag: [],
        difficulty: 2,
        nAccept: 50,
        ...overrides,
    };
}

describe('plan formatting & date utilities', () => {
    it('formats exam level labels and plan badges accurately', () => {
        assert.equal(formatExamLevelLabel('GESP', '4'), '四级');
        assert.equal(formatExamLevelLabel('CSP-J', 'second'), '复赛（上机编程）');
        assert.equal(formatExamLevelLabel('CIE', '3'), '三级');

        assert.equal(
            formatPlanBadge({ language: 'cpp', examTrack: 'GESP', examLevel: '4', examScope: 'both' }),
            'C++ · GESP四级 · 编程+理论',
        );
        assert.equal(
            formatPlanBadge({ language: 'cpp', examTrack: 'CSP-J', examLevel: 'second', examScope: 'code' }),
            'C++ · CSP-J 复赛 · 仅编程',
        );
        assert.equal(
            formatPlanBadge({ language: 'python', examTrack: 'CIE', examLevel: '3', examScope: 'both' }),
            'Python · CIE三级 · 编程+理论',
        );
        assert.equal(
            formatPlanBadge({ language: 'cpp', examTrack: 'NOIP', examLevel: 'standard', examScope: 'code' }),
            'C++ · NOIP 联赛 · 仅编程',
        );
        assert.equal(
            formatPlanBadge({ language: 'scratch', examTrack: 'CUSTOM', examLevel: 'custom', examScope: 'code' }),
            'Scratch · 自定义目标 · 仅编程',
        );
    });

    it('computes UTC+8 calendar days remaining and formats date inputs cleanly', () => {
        const sanitized = sanitizePlanInput({ examDate: '2026-12-20' });
        assert.ok(sanitized.examDate instanceof Date);
        assert.equal(formatDateInput(sanitized.examDate), '2026-12-20');

        // 2026-12-20 23:50:00+08:00 == 2026-12-20T15:50:00Z -> 考试当天为 0
        const examDayLateMs = Date.parse('2026-12-20T15:50:00Z');
        assert.equal(computeDaysRemaining(sanitized.examDate, examDayLateMs), 0);

        // 2026-12-19 23:50:00+08:00 == 2026-12-19T15:50:00Z -> 还剩 1 天
        const dayBeforeLateMs = Date.parse('2026-12-19T15:50:00Z');
        assert.equal(computeDaysRemaining(sanitized.examDate, dayBeforeLateMs), 1);

        // 2026-12-22 00:10:00+08:00 == 2026-12-21T16:10:00Z -> 已过 2 天
        const twoDaysPastMs = Date.parse('2026-12-21T16:10:00Z');
        assert.equal(computeDaysRemaining(sanitized.examDate, twoDaysPastMs), -2);

        assert.equal(computeDaysRemaining(null, examDayLateMs), null);
        assert.equal(formatDateInput(null), '');
    });
});

describe('sanitizePlanInput', () => {
    it('clamps invalid values, validates dates/ObjectIds, and dedupes focus chapters', () => {
        const validId1 = '65f0a1b2c3d4e5f60718293a';
        const validId2 = '65F0A1B2C3D4E5F60718293B';
        const longChapter = '超长章节标题'.repeat(10); // > 30 chars
        const chapters = Array.from({ length: 15 }, (_, i) => `章节${i + 1}`);
        chapters.splice(1, 0, '章节1', longChapter);

        const clean = sanitizePlanInput({
            language: 'rust',
            examTrack: 'INVALID_TRACK',
            examLevel: '99',
            examScope: 'invalid',
            examDate: '2026-02-30', // 不存在的日期 -> null
            weeklyQuota: { code: 99, theory: -5, review: 0 },
            linkedTrainingIds: `${validId1}, not-an-id, ${validId1.toUpperCase()}, ${validId2}`,
            linkedRoadmapChapters: `${validId1}:7, bad:1, ${validId1.toUpperCase()}:7, ${validId2}:10`,
            focusChapters: `${chapters.slice(0, 6).join('，')}\n${chapters.slice(6).join(',')}`,
            notes: `  ${'备考冲刺'.repeat(200)}  `,
        });

        assert.equal(clean.language, 'cpp');
        assert.equal(clean.examTrack, 'GESP');
        assert.equal(clean.examLevel, '1');
        assert.equal(clean.examScope, 'both');
        assert.equal(clean.examDate, null);
        assert.deepEqual(clean.weeklyQuota, { code: 50, theory: 0, review: 0 });
        assert.deepEqual(clean.linkedTrainingIds, [validId1, validId2]);
        assert.deepEqual(clean.linkedRoadmapChapters, [`${validId1.toLowerCase()}:7`, `${validId2.toLowerCase()}:10`]);
        assert.equal(clean.focusChapters.length, 12);
        assert.equal(clean.focusChapters[0], '章节1');
        assert.equal(clean.focusChapters[1].length, 30);
        assert.equal(clean.notes.length, 500);
    });

    it('falls back to default weekly quotas and valid track defaults', () => {
        const clean = sanitizePlanInput({
            language: 'python',
            examTrack: 'CSP-J',
            examLevel: 'bogus',
            examScope: 'code',
            examDate: '2026-10-24',
        });

        assert.equal(clean.language, 'python');
        assert.equal(clean.examTrack, 'CSP-J');
        assert.equal(clean.examLevel, 'first');
        assert.equal(clean.examScope, 'code');
        assert.equal(formatDateInput(clean.examDate), '2026-10-24');
        assert.deepEqual(clean.weeklyQuota, { code: 5, theory: 10, review: 5 });
    });
});

describe('buildSyllabusSpec & presets', () => {
    it('builds exact GESP roadmap chapter specs without mixing other levels from the same course', () => {
        const syntaxId = '65a1b2c3d4e5f60718293a4b';
        const theoryId = '65a1b2c3d4e5f60718293a4c';
        const specs = buildSyllabusSpec(
            {
                language: 'cpp',
                examTrack: 'GESP',
                examLevel: '2',
                examScope: 'both',
                linkedTrainingIds: [theoryId],
                linkedRoadmapChapters: [`${syntaxId}:2`, `${syntaxId}:3`],
            },
            [
                {
                    docId: syntaxId,
                    title: '语法入门',
                    dag: [
                        { title: '1. 顺序结构', pids: [101, 102, 103] }, // GESP 1 级，不应混入
                        { title: '7. 嵌套循环', pids: [201, 202] },
                        { title: '8. 图形输出', pids: [203, 204, 205] },
                    ],
                },
                {
                    docId: theoryId,
                    title: 'GESP二级理论专项训练',
                    dag: [
                        { title: '专题1', pids: [901, 902] },
                    ],
                },
            ],
        );

        assert.equal(specs.length, 3);
        assert.equal(specs[0].name, '7. 嵌套循环');
        assert.equal(specs[0].courseTitle, '语法入门');
        assert.deepEqual(specs[0].trainingPids, [201, 202]);
        assert.equal(specs[0].targetCount, 2);
        assert.ok(specs[0].roadmapUrl?.includes(`/training/${syntaxId}`) && specs[0].roadmapUrl?.includes('#chapter-2'));
        assert.equal(specs[1].name, '8. 图形输出');
        assert.deepEqual(specs[1].trainingPids, [203, 204, 205]);
        assert.equal(specs[2].name, 'GESP二级理论专项训练');
        assert.equal(specs[2].kind, 'theory');
        assert.deepEqual(specs[2].trainingPids, [901, 902]);
    });

    it('builds GESP:4 syllabus without legacy duplicates and merges linked trainings', () => {
        const specs = buildSyllabusSpec(
            { language: 'cpp', examTrack: 'GESP', examLevel: '4', examScope: 'both' },
            [
                {
                    title: 'GESP四级冲刺班',
                    dag: [
                        { title: '第1章 基础排序', pids: [401, 402, 403, 404, 405, 406] },
                        { title: '第2章 真题压轴综合', pids: [490, 491] },
                    ],
                },
            ],
        );

        const codeSpecs = specs.filter((s) => s.kind === 'code');
        const theorySpecs = specs.filter((s) => s.kind === 'theory');
        const names = codeSpecs.map((s) => s.name);

        // GESP 四级官方 12 章 + 1 额外关联训练章节
        assert.equal(codeSpecs.length, 13);
        assert.equal(theorySpecs.length, 4);
        assert.ok(names.includes('二维数组'));
        assert.ok(names.includes('结构体排序'));
        assert.ok(names.includes('真题压轴综合'));
        // 不包含历史迁移别名
        assert.ok(!names.includes('一维数组'));
        assert.ok(!names.includes('线性DP'));

        const basicSort = codeSpecs.find((s) => s.name === '基础排序');
        assert.ok(basicSort);
        assert.equal(basicSort!.isHotspot, true);
        assert.deepEqual(basicSort!.trainingPids, [401, 402, 403, 404, 405, 406]);
        assert.equal(basicSort!.targetCount, 6);

        const extra = codeSpecs.find((s) => s.name === '真题压轴综合');
        assert.ok(extra);
        assert.deepEqual(extra!.trainingPids, [490, 491]);
        assert.equal(extra!.targetCount, 3); // 下限 3
    });

    it('builds GESP:1 theory-only syllabus from gesp1TheoryTopics', () => {
        const specs = buildSyllabusSpec({
            language: 'cpp',
            examTrack: 'GESP',
            examLevel: '1',
            examScope: 'theory',
        });

        assert.equal(specs.length, 8);
        assert.ok(specs.every((s) => s.kind === 'theory'));
        assert.ok(specs.some((s) => s.name === '循环结构与程序跟踪' && s.keywords.includes('loops')));
        assert.ok(specs.some((s) => s.name === '计算机基础与开发环境' && s.keywords.includes('computer')));
    });

    it('caps GESP:5 both-scope syllabus at 24 chapters while preserving hotspots, focus and theory', () => {
        const specs = buildSyllabusSpec({
            language: 'cpp',
            examTrack: 'GESP',
            examLevel: '5',
            examScope: 'both',
            focusChapters: ['高精度运算'],
        });

        assert.ok(specs.length <= 24);
        assert.equal(specs.filter((s) => s.kind === 'theory').length, 4);
        const names = new Set(specs.map((s) => s.name));
        assert.ok(names.has('排序贪心'));
        assert.ok(names.has('质数与素数筛'));
        assert.ok(names.has('唯一分解与约数'));
        assert.ok(names.has('高精度运算'));
    });

    it('builds CSP-J, CSP-S, NOIP, CIE and CUSTOM + linkedTrainings specs cleanly', () => {
        const cspJ = buildSyllabusSpec({ language: 'cpp', examTrack: 'CSP-J', examLevel: 'all', examScope: 'both' });
        assert.ok(cspJ.some((s) => s.kind === 'code' && s.name.includes('二分')));
        assert.ok(cspJ.some((s) => s.kind === 'theory' && s.name.includes('初赛')));

        const cspS = buildSyllabusSpec({ language: 'cpp', examTrack: 'CSP-S', examLevel: 'second', examScope: 'code' });
        assert.ok(cspS.every((s) => s.kind === 'code'));
        assert.ok(cspS.some((s) => s.name.includes('线段树')));
        assert.ok(cspS.some((s) => s.name.includes('LCA')));

        const cie3Py = buildSyllabusSpec({ language: 'python', examTrack: 'CIE', examLevel: '3', examScope: 'both' });
        assert.equal(cie3Py.filter((s) => s.kind === 'code').length, 6);
        assert.equal(cie3Py.filter((s) => s.kind === 'theory').length, 2);

        const customLinked = buildSyllabusSpec(
            { language: 'cpp', examTrack: 'CUSTOM', examLevel: 'custom', examScope: 'code' },
            [
                {
                    title: '校内提高集训',
                    dag: [
                        { title: '第一章 并查集与最小生成树', pids: [801, 802, 803, 804] },
                        { title: '第二章 树形DP入门', pids: [810, 811] },
                    ],
                },
            ],
        );
        assert.equal(customLinked.length, 2);
        assert.equal(customLinked[0].name, '并查集与最小生成树');
        assert.deepEqual(customLinked[0].trainingPids, [801, 802, 803, 804]);
        assert.equal(customLinked[0].targetCount, 4);
        assert.equal(customLinked[1].name, '树形DP入门');

        const scratchCustomStage1 = buildSyllabusSpec({
            language: 'scratch',
            examTrack: 'CUSTOM',
            examLevel: 'custom',
            examScope: 'code',
        });
        assert.equal(scratchCustomStage1.length, 4);
        assert.deepEqual(
            scratchCustomStage1.map((s) => s.name),
            ['界面造型与背景', '运动坐标与方向', '事件触发与顺序', '声音与外观特效'],
        );

        const presets = buildChapterPresetsMap();
        assert.ok(Array.isArray(presets['GESP:4']) && presets['GESP:4'].length >= 12);
        assert.ok(Array.isArray(presets['CSP-J:all']) && presets['CSP-J:all'].length > 0);
        assert.ok(Array.isArray(presets['CSP-S:all']) && presets['CSP-S:all'].length > 0);
        assert.ok(Array.isArray(presets['NOIP:standard']) && presets['NOIP:standard'].length > 0);
        assert.ok(Array.isArray(presets['CIE:3']) && presets['CIE:3'].length >= 6);

        const suggestions = defaultFocusChapterSuggestions('cpp', 'GESP', '4', 'code');
        assert.equal(suggestions.length, 6);
        assert.ok(suggestions.slice(0, 3).includes('基础排序'));
    });

    it('builds exact Python GESP roadmap chapter specs with adapted Python chapter names and theory course', () => {
        const pyCourseId = '65b1b2c3d4e5f60718293a4b';
        const pyTheoryId = '65b1b2c3d4e5f60718293a4c';
        const specs = buildSyllabusSpec(
            {
                language: 'python',
                examTrack: 'GESP',
                examLevel: '4',
                examScope: 'both',
                linkedTrainingIds: [pyTheoryId],
                linkedRoadmapChapters: [`${pyCourseId}:2`, `${pyCourseId}:3`],
            },
            [
                {
                    docId: pyCourseId,
                    title: 'Python 排序与数据结构',
                    dag: [
                        { title: '1. 列表遍历与统计', pids: [301, 302] }, // GESP 3 级，不应混入
                        { title: '2. 二维列表与矩阵', pids: [401, 402, 403] },
                        { title: '3. 自定义排序与key函数', pids: [404, 405] },
                    ],
                },
                {
                    docId: pyTheoryId,
                    title: 'GESP Python 4级理论专项',
                    dag: [
                        { title: '四级理论真题', pids: [941, 942, 943] },
                    ],
                },
            ],
        );

        assert.equal(specs.length, 3);
        assert.equal(specs[0].name, '2. 二维列表与矩阵');
        assert.equal(specs[0].courseTitle, 'Python 排序与数据结构');
        assert.deepEqual(specs[0].trainingPids, [401, 402, 403]);
        assert.ok(specs[0].roadmapUrl?.includes(`/training/${pyCourseId}`) && specs[0].roadmapUrl?.includes('gesp=4#chapter-2'));
        assert.equal(specs[1].name, '3. 自定义排序与key函数');
        assert.equal(specs[1].isHotspot, true);
        assert.deepEqual(specs[1].trainingPids, [404, 405]);
        assert.equal(specs[2].name, 'GESP Python 4级理论专项');
        assert.equal(specs[2].kind, 'theory');
        assert.deepEqual(specs[2].trainingPids, [941, 942, 943]);
    });

    it('builds Scratch 4-stage ladder roadmap specs and defaults to scratchStageSpecs when unchecked', () => {
        const scCourseId = '65c1b2c3d4e5f60718293a4b';
        const scTheoryId = '65c1b2c3d4e5f60718293a4c';
        const checkedSpecs = buildSyllabusSpec(
            {
                language: 'scratch',
                examTrack: 'GESP',
                examLevel: '2',
                examScope: 'both',
                linkedTrainingIds: [scTheoryId],
                linkedRoadmapChapters: [`${scCourseId}:1`, `${scCourseId}:2`],
            },
            [
                {
                    docId: scCourseId,
                    title: '循环、分支与侦测',
                    dag: [
                        { title: '1. 基础循环与嵌套', pids: [501, 502] },
                        { title: '2. 条件分支与布尔逻辑', pids: [503, 504, 505] },
                        { title: '3. 碰撞侦测与交互', pids: [506] }, // 未勾选不应混入
                    ],
                },
                {
                    docId: scTheoryId,
                    title: 'GESP Scratch 二级理论专项',
                    dag: [
                        { title: '二级理论', pids: [951, 952] },
                    ],
                },
            ],
        );

        assert.equal(checkedSpecs.length, 3);
        assert.equal(checkedSpecs[0].name, '1. 基础循环与嵌套');
        assert.equal(checkedSpecs[0].kind, 'code');
        assert.deepEqual(checkedSpecs[0].trainingPids, [501, 502]);
        assert.ok(checkedSpecs[0].roadmapUrl?.includes(`/training/${scCourseId}`) && checkedSpecs[0].roadmapUrl?.includes('#chapter-1'));
        assert.equal(checkedSpecs[1].name, '2. 条件分支与布尔逻辑');
        assert.deepEqual(checkedSpecs[1].trainingPids, [503, 504, 505]);
        assert.equal(checkedSpecs[2].name, 'GESP Scratch 二级理论专项');
        assert.equal(checkedSpecs[2].kind, 'theory');
        assert.deepEqual(checkedSpecs[2].trainingPids, [951, 952]);

        // 未勾选路线图章节时，按对应阶段 scratchStageSpecs 默认模块构建（不再退回 6 行硬编码兜底）
        const stage3Specs = buildSyllabusSpec({
            language: 'scratch',
            examTrack: 'CIE',
            examLevel: '3',
            examScope: 'both',
        });
        const stage3Code = stage3Specs.filter((s) => s.kind === 'code');
        const stage3Theory = stage3Specs.filter((s) => s.kind === 'theory');
        assert.deepEqual(
            stage3Code.map((s) => s.name),
            ['变量计分与状态', '数学与随机运算', '克隆机制与分身', '字符串拼接与处理', '列表存储与遍历'],
        );
        assert.equal(stage3Theory.length, 1);
        assert.ok(stage3Theory[0].name.includes('三级理论'));
    });

    it('appends 5 Python GESP 1 Turtle chapters without polluting C++ GESP 1 or Scratch', () => {
        const expectedTurtleChapters = [
            '认识小海龟：前进与转向',
            '抬笔落笔与坐标定位',
            '画笔颜色、粗细与填色',
            '圆形、弧线与简单组合画',
            '循环画正多边形与五角星',
        ];

        const pyGesp1Code = buildSyllabusSpec({
            language: 'python',
            examTrack: 'GESP',
            examLevel: '1',
            examScope: 'code',
        });
        assert.equal(pyGesp1Code.length, 11);
        assert.deepEqual(
            pyGesp1Code.map((s) => s.name),
            [
                '变量与算术运算',
                '输入输出与格式化',
                '基础条件判断',
                '多分支与复合条件',
                '循环累加与最值',
                '循环控制与规律',
                ...expectedTurtleChapters,
            ],
        );
        for (const spec of pyGesp1Code.slice(6)) {
            assert.equal(spec.kind, 'code');
            assert.equal(spec.isHotspot, false);
            assert.ok(spec.keywords.includes('Turtle指令与图形绘制'));
        }

        // C++ GESP 1 级严格保持原 6 个 code 章节（不受海龟章节污染）
        const cppGesp1Code = buildSyllabusSpec({
            language: 'cpp',
            examTrack: 'GESP',
            examLevel: '1',
            examScope: 'code',
        });
        assert.equal(cppGesp1Code.length, 6);
        assert.deepEqual(
            cppGesp1Code.map((s) => s.name),
            [
                '变量与算术运算',
                '格式化输入输出',
                '基础条件判断',
                '多分支与复合条件',
                '循环累加与最值',
                '循环控制与规律',
            ],
        );

        // Scratch GESP 1 级保持原有 4 章不变
        const scratchGesp1Code = buildSyllabusSpec({
            language: 'scratch',
            examTrack: 'GESP',
            examLevel: '1',
            examScope: 'code',
        });
        assert.equal(scratchGesp1Code.length, 4);
        assert.ok(scratchGesp1Code.every((s) => !expectedTurtleChapters.includes(s.name)));

        // 路线图精确勾选模式可正确解析海龟课程章节的直达 URL 与题量
        const turtleCourseId = '65d1b2c3d4e5f60718293a4b';
        const roadmapSpecs = buildSyllabusSpec(
            {
                language: 'python',
                examTrack: 'GESP',
                examLevel: '1',
                examScope: 'code',
                linkedRoadmapChapters: [`${turtleCourseId}:1`, `${turtleCourseId}:4`],
            },
            [
                {
                    docId: turtleCourseId,
                    title: 'Python 海龟绘图 GESP 1级精讲',
                    dag: [
                        { title: '1. 认识小海龟：前进与转向', pids: [7101, 7102] },
                        { title: '2. 抬笔落笔与坐标定位', pids: [7103] },
                        { title: '3. 画笔颜色、粗细与填色', pids: [7104] },
                        { title: '4. 圆形、弧线与简单组合画', pids: [7105, 7106, 7107] },
                    ],
                },
            ],
        );
        assert.equal(roadmapSpecs.length, 2);
        assert.equal(roadmapSpecs[0].name, '1. 认识小海龟：前进与转向');
        assert.equal(roadmapSpecs[0].isHotspot, false);
        assert.deepEqual(roadmapSpecs[0].trainingPids, [7101, 7102]);
        assert.ok(roadmapSpecs[0].roadmapUrl?.includes(`/training/${turtleCourseId}`) && roadmapSpecs[0].roadmapUrl?.includes('gesp=1#chapter-1'));
        assert.equal(roadmapSpecs[1].name, '4. 圆形、弧线与简单组合画');
        assert.deepEqual(roadmapSpecs[1].trainingPids, [7105, 7106, 7107]);
        assert.ok(roadmapSpecs[1].roadmapUrl?.includes('gesp=1#chapter-4'));
    });
});

describe('computeWeeklyQuotaProgress', () => {
    it('computes per-dimension clamped percentages and excludes zero-target dimensions', () => {
        const progress = computeWeeklyQuotaProgress(
            { code: 5, theory: 10, review: 0 },
            { weekCodeSolved: 8, weekTheorySolved: 5, weekMistakesReviewed: 0 },
        );
        assert.equal(progress.codePct, 100);
        assert.equal(progress.theoryPct, 50);
        assert.equal(progress.reviewPct, 0);
        assert.equal(progress.overallPct, 75);

        const allZeroWithWork = computeWeeklyQuotaProgress(
            { code: 0, theory: 0, review: 0 },
            { weekCodeSolved: 1, weekTheorySolved: 0, weekMistakesReviewed: 0 },
        );
        assert.equal(allZeroWithWork.overallPct, 100);

        const allZeroNoWork = computeWeeklyQuotaProgress(
            { code: 0, theory: 0, review: 0 },
            { weekCodeSolved: 0, weekTheorySolved: 0, weekMistakesReviewed: 0 },
        );
        assert.equal(allZeroNoWork.overallPct, 0);
    });
});

describe('computeSyllabusMatrix', () => {
    it('classifies unstarted, weak, progressing and solid chapters with accurate summary stats', () => {
        const specs = [
            {
                key: 'ch:solid',
                name: '基础排序',
                kind: 'code' as const,
                isHotspot: true,
                tagFamilies: ['sort'],
                keywords: ['基础排序', '冒泡排序'],
                trainingPids: [1, 2, 3, 4],
                targetCount: 3,
            },
            {
                key: 'ch:progressing',
                name: '一维前缀和',
                kind: 'code' as const,
                isHotspot: false,
                tagFamilies: ['prefix'],
                keywords: ['一维前缀和', '前缀和'],
                trainingPids: [10, 11, 12],
                targetCount: 4,
            },
            {
                key: 'ch:weak',
                name: '二维矩阵模拟',
                kind: 'code' as const,
                isHotspot: true,
                tagFamilies: ['array', 'enumerate'],
                keywords: ['二维矩阵模拟', '矩阵模拟'],
                trainingPids: [20, 21, 22],
                targetCount: 5,
            },
            {
                key: 'ch:unstarted',
                name: '循环结构与程序跟踪',
                kind: 'theory' as const,
                isHotspot: true,
                tagFamilies: ['basic'],
                keywords: ['loops', '循环结构与程序跟踪'],
                trainingPids: [],
                targetCount: 3,
            },
        ];

        const pdictByDocId: Record<number, any> = {
            1: makeProblem(1, { title: '冒泡排序', tag: ['基础排序'] }),
            2: makeProblem(2, { title: '选择排序', tag: ['基础排序'] }),
            3: makeProblem(3, { title: '插入排序', tag: ['基础排序'] }),
            4: makeProblem(4, { title: '排序巩固', tag: ['基础排序'] }),
            10: makeProblem(10, { title: '区间求和', tag: ['前缀和'] }),
            11: makeProblem(11, { title: '前缀和练习', tag: ['前缀和'] }),
            12: makeProblem(12, { title: '前缀和进阶', tag: ['前缀和'] }),
            20: makeProblem(20, { title: '蛇形矩阵', tag: ['二维矩阵模拟'] }),
            21: makeProblem(21, { title: '矩阵旋转', tag: ['二维矩阵模拟'] }),
            22: makeProblem(22, { title: '扫雷地图', tag: ['二维矩阵模拟'] }),
        };

        const solvedPdocs = [pdictByDocId[1], pdictByDocId[2], pdictByDocId[3], pdictByDocId[10], pdictByDocId[11], pdictByDocId[20]];
        const activeMistakes: StudyMistakeDoc[] = [
            makeMistake({ _id: 'm1' as any, pid: 21, status: 'unmastered', tagFamilies: ['array'] }),
            makeMistake({ _id: 'm2' as any, pid: 22, status: 'unmastered', tagFamilies: ['enumerate'] }),
        ];

        const { summary, chapters } = computeSyllabusMatrix({
            specs,
            solvedPdocs,
            activeMistakes,
            focusChapters: ['二维矩阵模拟'],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '?uid=42',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId,
        });

        const byKey = Object.fromEntries(chapters.map((c) => [c.key, c]));
        assert.equal(byKey['ch:solid'].status, 'solid');
        assert.equal(byKey['ch:solid'].masteryPct, 100);
        assert.equal(byKey['ch:solid'].practiceUrl, '/p/P4'); // 第一个未做训练题
        assert.equal(byKey['ch:solid'].mistakeFilterUrl, '/study/mistakes?family=sort&uid=42');

        assert.equal(byKey['ch:progressing'].status, 'progressing');
        assert.equal(byKey['ch:progressing'].masteryPct, 50);

        assert.equal(byKey['ch:weak'].status, 'weak');
        assert.equal(byKey['ch:weak'].isFocused, true);
        assert.equal(byKey['ch:weak'].unmasteredCount, 2);
        assert.equal(
            byKey['ch:weak'].mistakeFilterUrl,
            `/study/mistakes?pids=21%2C22&chapter=${encodeURIComponent('二维矩阵模拟')}&uid=42`,
        );

        assert.equal(byKey['ch:unstarted'].status, 'unstarted');
        assert.equal(byKey['ch:unstarted'].masteryPct, 0);
        assert.equal(byKey['ch:unstarted'].mistakeFilterUrl, '/study/mistakes?kind=objective&uid=42');
        assert.ok(byKey['ch:unstarted'].practiceUrl.startsWith('/dtoj/p?q='));

        assert.equal(summary.totalChapters, 4);
        assert.equal(summary.solidCount, 1);
        assert.equal(summary.progressingCount, 1);
        assert.equal(summary.weakCount, 1);
        assert.equal(summary.unstartedCount, 1);
        assert.equal(summary.coveragePct, Math.round((1 + 0.5) / 4 * 100)); // 38
        assert.equal(summary.hotspotGapCount, 2); // ch:weak + ch:unstarted
    });

    it('matches objective theory problems by theoryTopic and avoids sibling keyword bleed', () => {
        const gesp1Specs = buildSyllabusSpec({ language: 'cpp', examTrack: 'GESP', examLevel: '1', examScope: 'theory' });
        const gesp4Specs = buildSyllabusSpec({ language: 'cpp', examTrack: 'GESP', examLevel: '4', examScope: 'code' });

        const objProblem = makeProblem(1001, {
            title: 'GESP1 理论真题',
            tag: ['循环结构与程序跟踪', 'GESP一级'],
            config: "type: objective\nanswers:\n  '1': ['A', 2]",
        });
        const objMistake = makeMistake({
            _id: 'obj1' as any,
            kind: 'objective',
            pid: 1001,
            subKey: '1',
            questionNumber: 1,
            status: 'unmastered',
            theoryTopic: 'loops',
            tagFamilies: ['basic'],
        });

        const theoryRes = computeSyllabusMatrix({
            specs: gesp1Specs,
            solvedPdocs: [objProblem],
            activeMistakes: [objMistake],
            focusChapters: [],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId: { 1001: objProblem },
        });
        const loopsRow = theoryRes.chapters.find((c) => c.name === '循环结构与程序跟踪');
        const computerRow = theoryRes.chapters.find((c) => c.name === '计算机基础与开发环境');
        assert.ok(loopsRow);
        assert.ok(computerRow);
        assert.equal(loopsRow!.solvedCount, 1);
        assert.equal(loopsRow!.unmasteredCount, 1);
        assert.equal(computerRow!.solvedCount, 0);
        assert.equal(computerRow!.unmasteredCount, 0);

        // GESP4 明确标注「结构体排序」的题不应误计入同族兄弟章节「桶排与计数排序」
        const structSortProb = makeProblem(2001, { title: '成绩排名', tag: ['结构体排序', 'GESP四级'] });
        const codeRes = computeSyllabusMatrix({
            specs: gesp4Specs,
            solvedPdocs: [structSortProb],
            activeMistakes: [],
            focusChapters: [],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId: { 2001: structSortProb },
        });
        const structRow = codeRes.chapters.find((c) => c.name === '结构体排序');
        const bucketRow = codeRes.chapters.find((c) => c.name === '桶排与计数排序');
        assert.ok(structRow);
        assert.ok(bucketRow);
        assert.equal(structRow!.solvedCount, 1);
        assert.equal(bucketRow!.solvedCount, 0);
    });

    it('maps GESP Python 1 Turtle theory mistakes to Turtle chapters without bleeding into non-Turtle theory', () => {
        const pyGesp1Specs = buildSyllabusSpec({
            language: 'python',
            examTrack: 'GESP',
            examLevel: '1',
            examScope: 'both',
        });

        const turtleGenericProb = makeProblem(3001, {
            title: 'GESP Python 1级海龟绘图理论真题',
            tag: ['GESP', 'GESP Python 1级', '理论专项', 'Turtle指令与图形绘制'],
            config: "type: objective\nanswers:\n  '1': ['A', 2]",
        });
        const turtleCircleProb = makeProblem(3002, {
            title: 'turtle.circle 绘制圆形与弧线',
            tag: ['GESP', 'GESP Python 1级', '理论专项', 'Turtle指令与图形绘制'],
            config: "type: objective\nanswers:\n  '1': ['B', 2]",
        });
        const nonTurtleLoopProb = makeProblem(3003, {
            title: 'GESP Python 1级循环结构真题',
            tag: ['GESP', 'GESP Python 1级', '理论专项', '循环结构与程序跟踪'],
            config: "type: objective\nanswers:\n  '1': ['C', 2]",
        });

        const genericMistake = makeMistake({
            _id: 'tm1' as any,
            kind: 'objective',
            pid: 3001,
            subKey: '1',
            questionNumber: 1,
            status: 'unmastered',
            tagFamilies: ['basic'],
        });
        const circleMistake = makeMistake({
            _id: 'tm2' as any,
            kind: 'objective',
            pid: 3002,
            subKey: '1',
            questionNumber: 1,
            status: 'unmastered',
            tagFamilies: ['basic'],
        });
        const loopMistake = makeMistake({
            _id: 'tm3' as any,
            kind: 'objective',
            pid: 3003,
            subKey: '1',
            questionNumber: 1,
            status: 'unmastered',
            theoryTopic: 'loops',
            tagFamilies: ['basic'],
        });

        // 泛化 Turtle 标签理论错题应命中海龟章节，不误入循环理论专题
        const genericMatrix = computeSyllabusMatrix({
            specs: pyGesp1Specs,
            solvedPdocs: [],
            activeMistakes: [genericMistake],
            focusChapters: [],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId: { 3001: turtleGenericProb },
        });
        const turtleChapterNames = [
            '认识小海龟：前进与转向',
            '抬笔落笔与坐标定位',
            '画笔颜色、粗细与填色',
            '圆形、弧线与简单组合画',
            '循环画正多边形与五角星',
        ];
        const hitTurtleRows = genericMatrix.chapters.filter((c) => turtleChapterNames.includes(c.name) && c.mistakeCount > 0);
        assert.ok(hitTurtleRows.length > 0, 'Turtle theory mistake should hit at least one Turtle chapter');
        const loopsTheoryInGeneric = genericMatrix.chapters.find((c) => c.name === '循环结构与程序跟踪');
        assert.equal(loopsTheoryInGeneric?.mistakeCount, 0);

        // 带细分考点（circle/圆形/弧线）的 Turtle 理论错题应精准命中「圆形、弧线与简单组合画」
        const specificMatrix = computeSyllabusMatrix({
            specs: pyGesp1Specs,
            solvedPdocs: [],
            activeMistakes: [circleMistake, loopMistake],
            focusChapters: [],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId: { 3002: turtleCircleProb, 3003: nonTurtleLoopProb },
        });
        const circleRow = specificMatrix.chapters.find((c) => c.name === '圆形、弧线与简单组合画');
        const penupRow = specificMatrix.chapters.find((c) => c.name === '抬笔落笔与坐标定位');
        const polygonRow = specificMatrix.chapters.find((c) => c.name === '循环画正多边形与五角星');
        const loopsTheoryRow = specificMatrix.chapters.find((c) => c.name === '循环结构与程序跟踪');
        assert.equal(circleRow?.mistakeCount, 1);
        assert.equal(penupRow?.mistakeCount, 0);
        assert.equal(polygonRow?.mistakeCount, 0);
        assert.equal(loopsTheoryRow?.mistakeCount, 1);
    });
});

describe('computeDifficultyLadder & computeGrowthTrend8Weeks', () => {
    it('aggregates 7 difficulty tiers while deduplicating solved problems', () => {
        const ladder = computeDifficultyLadder(
            [
                makeProblem(1, { difficulty: 1 }),
                makeProblem(1, { difficulty: 1 }), // 重复 docId 去重
                makeProblem(2, { difficulty: 3 }),
                makeProblem(3, { difficulty: 99 }), // 越界忽略
            ],
            [
                makeMistake({ pid: 10, difficulty: 3, status: 'unmastered' }),
                makeMistake({ pid: 11, difficulty: 3, status: 'mastered' }),
                makeMistake({ pid: 12, difficulty: 3, status: 'unmastered', archived: true }),
            ],
        );

        assert.equal(ladder.length, 7);
        assert.equal(ladder[0].label, DIFFICULTY_LABELS[0]);
        assert.equal(ladder[0].solvedCount, 1);
        assert.equal(ladder[2].solvedCount, 1);
        assert.equal(ladder[2].mistakeCount, 2);
        assert.equal(ladder[2].unmasteredCount, 1);
    });

    it('aggregates 5 graphic difficulty tiers for Scratch (启蒙/入门/基础/进阶/挑战)', () => {
        const ladder = computeDifficultyLadder(
            [
                makeProblem(1, { difficulty: 1 }),
                makeProblem(1, { difficulty: 1 }), // 去重
                makeProblem(2, { difficulty: 4 }),
                makeProblem(3, { difficulty: 5 }),
                makeProblem(4, { difficulty: 6 }), // 超出 Scratch 1~5 忽略
            ],
            [
                makeMistake({ pid: 10, difficulty: 2, status: 'unmastered' }),
                makeMistake({ pid: 11, difficulty: 2, status: 'mastered' }),
                makeMistake({ pid: 12, difficulty: 5, status: 'unmastered' }),
                makeMistake({ pid: 13, difficulty: 6, status: 'unmastered' }), // 越界忽略
            ],
            'scratch',
        );

        assert.equal(ladder.length, 5);
        assert.deepEqual(
            ladder.map((r) => r.label),
            ['启蒙', '入门', '基础', '进阶', '挑战'],
        );
        assert.equal(ladder[0].solvedCount, 1);
        assert.equal(ladder[1].mistakeCount, 2);
        assert.equal(ladder[1].unmasteredCount, 1);
        assert.equal(ladder[3].solvedCount, 1);
        assert.equal(ladder[4].solvedCount, 1);
        assert.equal(ladder[4].mistakeCount, 1);
        assert.equal(ladder[4].unmasteredCount, 1);
    });

    it('buckets 8 weeks of unique solved events and mistake additions/masteries in UTC+8', () => {
        // 2026-12-02 (周三) 12:00+08:00 == 2026-12-02T04:00:00Z，本周周一为 2026-11-30 00:00+08:00
        const nowMs = Date.parse('2026-12-02T04:00:00Z');
        const thisWeekMonMs = Date.parse('2026-11-29T16:00:00Z'); // 2026-11-30 00:00+08:00
        const lastWeekWedMs = Date.parse('2026-11-25T04:00:00Z');
        const oldMs = Date.parse('2026-08-01T00:00:00Z');

        const trend = computeGrowthTrend8Weeks(
            [
                { atMs: thisWeekMonMs + 1000, pid: 100 },
                { atMs: thisWeekMonMs + 2000, pid: 100 }, // 同周同题去重
                { atMs: thisWeekMonMs + 3000, pid: 101 },
                { atMs: lastWeekWedMs, pid: 100 },
                { atMs: oldMs, pid: 999 }, // 超出 8 周窗口忽略
            ],
            [
                makeMistake({
                    _id: 'm1' as any,
                    status: 'mastered',
                    createdAt: new Date(lastWeekWedMs),
                    verifiedAt: new Date(thisWeekMonMs + 5000),
                }),
                makeMistake({
                    _id: 'm2' as any,
                    status: 'unmastered',
                    createdAt: new Date(thisWeekMonMs + 10_000),
                }),
                makeMistake({
                    _id: 'm3' as any,
                    status: 'unmastered',
                    archived: true,
                    createdAt: new Date(thisWeekMonMs + 10_000),
                }),
            ],
            nowMs,
        );

        assert.equal(trend.length, 8);
        assert.equal(trend[7].label, '本周');
        assert.equal(trend[6].label, '上周');
        assert.equal(trend[7].solvedCount, 2);
        assert.equal(trend[7].mistakeAdded, 1);
        assert.equal(trend[7].mistakeMastered, 1);
        assert.equal(trend[6].solvedCount, 1);
        assert.equal(trend[6].mistakeAdded, 1);
        assert.equal(trend[6].mistakeMastered, 0);
    });
});

describe('computeTrainingDirections', () => {
    it('ranks top chapters by urgency/weakness and selects 3-tier actionable problems in order', () => {
        const specs = [
            {
                key: 'ch:dp',
                name: '一维线性DP',
                kind: 'code' as const,
                isHotspot: true,
                tagFamilies: ['dp'],
                keywords: ['一维线性DP', '线性dp', '动态规划'],
                trainingPids: [501, 502, 503],
                targetCount: 5,
            },
            {
                key: 'ch:sort',
                name: '基础排序',
                kind: 'code' as const,
                isHotspot: false,
                tagFamilies: ['sort'],
                keywords: ['基础排序', '排序'],
                trainingPids: [601, 602, 603],
                targetCount: 3,
            },
            {
                key: 'ch:tree',
                name: '树的存储与遍历',
                kind: 'code' as const,
                isHotspot: true,
                tagFamilies: ['tree'],
                keywords: ['树的存储与遍历', '树'],
                trainingPids: [701],
                targetCount: 5,
            },
        ];

        const pdictByDocId: Record<number, any> = {
            501: makeProblem(501, { title: '爬楼梯', tag: ['一维线性DP'], difficulty: 2 }),
            502: makeProblem(502, { title: '打家劫舍', tag: ['一维线性DP'], difficulty: 3 }),
            503: makeProblem(503, { title: '最大子段和', tag: ['一维线性DP'], difficulty: 2 }),
            504: makeProblem(504, { title: 'DP迁移巩固题', tag: ['动态规划'], difficulty: 3 }),
            505: makeProblem(505, { title: 'DP额外强化题', tag: ['动态规划'], difficulty: 3 }),
            506: makeProblem(506, { title: 'DP未做题B', tag: ['一维线性DP'], difficulty: 2 }),
            601: makeProblem(601, { title: '冒泡排序', tag: ['基础排序'], difficulty: 1 }),
            602: makeProblem(602, { title: '插入排序', tag: ['基础排序'], difficulty: 1 }),
            603: makeProblem(603, { title: '选择排序', tag: ['基础排序'], difficulty: 1 }),
            701: makeProblem(701, { title: '树的遍历', tag: ['树的存储与遍历'], difficulty: 3 }),
        };

        const activeMistakes: StudyMistakeDoc[] = [
            makeMistake({
                _id: 'm_cons' as any,
                pid: 501,
                status: 'consolidating',
                tagFamilies: ['dp'],
                errorReasons: ['edge_overflow'],
                consolidation: {
                    pids: [504],
                    assignedBy: 'auto',
                    passedPids: [],
                    passedRids: [],
                    retryCount: 0,
                },
            }),
            makeMistake({
                _id: 'm_unm' as any,
                pid: 502,
                status: 'unmastered',
                wrongCount: 3,
                tagFamilies: ['dp'],
                errorReasons: ['edge_overflow', 'algorithm'],
            }),
        ];

        const solvedPdocs = [pdictByDocId[501], pdictByDocId[601], pdictByDocId[602], pdictByDocId[603]];
        const { chapters } = computeSyllabusMatrix({
            specs,
            solvedPdocs,
            activeMistakes,
            focusChapters: ['一维线性DP'],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId,
        });

        const nowMs = Date.parse('2026-12-02T04:00:00Z');
        const directions = computeTrainingDirections({
            plan: { examDate: new Date('2026-12-20T04:00:00Z'), focusChapters: ['一维线性DP'] },
            chapters,
            specs,
            activeMistakes,
            solvedPidSet: new Set([501, 601, 602, 603]),
            candidatePool: [pdictByDocId[505], pdictByDocId[506]],
            pdictByDocId,
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            mistakeDetailUrlOf: (id) => `/study/mistakes/${id}`,
            nowMs,
        });

        assert.equal(directions.length, 2); // ch:sort 已经 solid，跳过只展示非 solid 的 2 个方向
        assert.equal(directions[0].rank, 1);
        assert.equal(directions[0].focusChapter, '一维线性DP');
        assert.equal(directions[0].priorityTone, 'high');
        assert.ok(directions[0].reasonSummary.includes('距考试仅剩 18 天'));
        assert.ok(directions[0].errorPitfallHint.includes('边界特判 / 数据溢出'));

        // 验证三级梯度顺序：迁移巩固(504) -> 待订正错题(502) -> 考纲强化(503, 506/505)
        const dpProblems = directions[0].problems;
        assert.equal(dpProblems.length, 5);
        assert.equal(dpProblems[0].docId, 504);
        assert.equal(dpProblems[0].badgeTone, 'consolidating');
        assert.equal(dpProblems[0].badgeLabel, '迁移巩固');
        assert.equal(dpProblems[0].mistakeDetailUrl, '/study/mistakes/m_cons');

        assert.equal(dpProblems[1].docId, 502);
        assert.equal(dpProblems[1].badgeTone, 'unmastered');
        assert.equal(dpProblems[1].badgeLabel, '待订正错题');
        assert.equal(dpProblems[1].mistakeDetailUrl, '/study/mistakes/m_unm');

        assert.equal(dpProblems[2].docId, 503);
        assert.equal(dpProblems[2].badgeTone, 'fresh');
        assert.equal(dpProblems[2].badgeLabel, '考纲强化');
        assert.ok(!dpProblems.some((p) => p.docId === 501)); // 已 AC 原题不重复推荐为考纲强化
    });

    it('falls back to weak tagFamilies when no plan/chapters exist', () => {
        const pdictByDocId: Record<number, any> = {
            901: makeProblem(901, { title: '最短路模板', tag: ['最短路'], difficulty: 4 }),
            902: makeProblem(902, { title: '最小生成树', tag: ['最小生成树'], difficulty: 4 }),
            903: makeProblem(903, { title: '图论强化题', tag: ['图论'], difficulty: 4 }),
        };
        const mistakes = [
            makeMistake({ _id: 'g1' as any, pid: 901, status: 'unmastered', tagFamilies: ['graph'], errorReasons: ['complexity'] }),
            makeMistake({ _id: 'g2' as any, pid: 902, status: 'unmastered', tagFamilies: ['graph'], errorReasons: ['complexity'] }),
        ];

        const directions = computeTrainingDirections({
            plan: null,
            chapters: [],
            specs: [],
            activeMistakes: mistakes,
            solvedPidSet: new Set(),
            candidatePool: [pdictByDocId[903]],
            pdictByDocId,
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '?uid=7',
            problemUrlOf: (p) => `/p/${p.pid}`,
            mistakeDetailUrlOf: (id) => `/study/mistakes/${id}`,
        });

        assert.equal(directions.length, 1);
        assert.equal(directions[0].focusChapter, '图论');
        assert.equal(directions[0].mistakeFilterUrl, '/study/mistakes?family=graph&uid=7');
        assert.equal(directions[0].problems.length, 3);
        assert.equal(directions[0].problems[0].badgeTone, 'unmastered');
        assert.equal(directions[0].problems[2].badgeTone, 'fresh');
        assert.ok(directions[0].errorPitfallHint.includes('复杂度超限'));

        // 无规划且无错题时返回空数组
        const empty = computeTrainingDirections({
            plan: null,
            chapters: [],
            specs: [],
            activeMistakes: [],
            solvedPidSet: new Set(),
            candidatePool: [],
            pdictByDocId: {},
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            mistakeDetailUrlOf: (id) => `/study/mistakes/${id}`,
        });
        assert.deepEqual(empty, []);
    });

    it('strictly aligns chapter mistakes and recommendations by chapter keywords and GESP difficulty band', () => {
        const specs: SyllabusChapterSpec[] = [
            {
                key: 'code:图形输出',
                name: '图形输出',
                kind: 'code',
                isHotspot: true,
                tagFamilies: ['basic', 'enumerate'],
                keywords: ['图形输出', '打印图形', '图案', '字符画'],
                trainingPids: [801, 802],
                targetCount: 2,
            },
        ];

        const pdictByDocId: Record<number, any> = {
            801: makeProblem(801, { title: '打印正方形图案', tag: ['图形输出', 'GESP二级'], difficulty: 1 }),
            802: makeProblem(802, { title: '字符画菱形', tag: ['图形输出', 'GESP二级'], difficulty: 1 }),
            803: makeProblem(803, { title: '图形输出巩固题', tag: ['图形输出', 'GESP二级'], difficulty: 1 }),
            804: makeProblem(804, { title: 'abc485c 不同的邻居', tag: ['模拟', '枚举'], difficulty: 2 }),
            805: makeProblem(805, { title: '数组调整', tag: ['基础语法', '数组'], difficulty: 1 }),
            806: makeProblem(806, { title: 'ISBN号码', tag: ['模拟', '字符串'], difficulty: 2 }),
            807: makeProblem(807, { title: '高难图形输出构造', tag: ['图形输出'], difficulty: 4 }),
        };

        const activeMistakes: StudyMistakeDoc[] = [
            // 属于图形输出的待巩固错题：旧 consolidation.pids 混入了无关题 804 (abc485c) 和高难题 807
            makeMistake({
                _id: 'm801',
                pid: 801,
                status: 'consolidating',
                difficulty: 1,
                tagFamilies: ['basic', 'enumerate'],
                consolidation: { pids: [804, 807, 803], assignedBy: 'auto', passedPids: [], passedRids: [], retryCount: 0 },
            }),
            // 无关错题（带 basic/enumerate，不应污染「图形输出」章节）
            makeMistake({ _id: 'm805', pid: 805, status: 'unmastered', difficulty: 1, tagFamilies: ['basic'] }),
            makeMistake({ _id: 'm806', pid: 806, status: 'unmastered', difficulty: 2, tagFamilies: ['enumerate'] }),
        ];

        const { chapters } = computeSyllabusMatrix({
            specs,
            solvedPdocs: [],
            activeMistakes,
            focusChapters: ['图形输出'],
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            pdictByDocId,
        });

        // 805/806 不得被宽泛大类 basic/enumerate 归进「图形输出」
        assert.equal(chapters[0].mistakeCount, 1);
        assert.equal(chapters[0].consolidatingCount, 1);
        assert.equal(chapters[0].unmasteredCount, 0);

        const directions = computeTrainingDirections({
            plan: { examTrack: 'GESP', examLevel: '2', examDate: null, focusChapters: ['图形输出'] },
            chapters,
            specs,
            activeMistakes,
            solvedPidSet: new Set(),
            candidatePool: Object.values(pdictByDocId),
            pdictByDocId,
            mistakesBaseUrl: '/study/mistakes',
            uidQuery: '',
            problemUrlOf: (p) => `/p/${p.pid}`,
            mistakeDetailUrlOf: (id) => `/study/mistakes/${id}`,
        });

        assert.equal(directions.length, 1);
        const recPids = directions[0].problems.map((p) => p.docId);
        // 804 (abc485c)、805 (数组调整)、806 (ISBN号码)、807 (超GESP二级难度) 均不得出现
        assert.ok(recPids.includes(803), 'valid chapter consolidation 803 should be kept');
        assert.equal(recPids.includes(804), false);
        assert.equal(recPids.includes(805), false);
        assert.equal(recPids.includes(806), false);
        assert.equal(recPids.includes(807), false);
        // 宁缺毋滥：只推严格对齐且难度合适的题（803, 801, 802）
        assert.deepEqual(recPids, [803, 801, 802]);
    });
});
