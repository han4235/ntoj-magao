import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STATUS } from '@hydrooj/common';
import {
    buildBatchVerifyNotifications,
    buildCustomConsolidationNotifications,
    buildPendingReviewNotifications,
    buildStudyDomainPath,
    buildTeacherNoteNotifications,
    buildVerifyResultNotifications,
    buildWechatStudyEnterUrl,
    formatStudyProblemLabel,
    resolveStudentGroupTeachers,
} from './notifyRules';
import {
    buildConsolidationRefreshExcludes,
    collapseObjectivePapers,
    collapseTeacherPendingByPaper,
    computeOverviewStats,
    computeStatusAfterConsolidationAttempt,
    computeStatusAfterOwnAttempt,
    extractObjectiveCorrectSubKeys,
    extractObjectiveMistakes,
    extractProblemMeta,
    extractSpecificTopicTags,
    filterMistakesForPlan,
    findLaterFixAcRecord,
    formatCleanProblemTitle,
    formatCleanQuestionPreview,
    formatObjectiveAnswer,
    formatObjectiveStemMarkdown,
    resolveObjectiveAnswerComparison,
    groupMistakes,
    inferLanguageTrackFromRecordLang,
    inferProblemLanguageTrack,
    inferTheoryTopicHintsFromQuestion,
    isArtworkOrTeachingProblem,
    isCandidateLevelAllowed,
    isCleanTheorySingleProblem,
    isLanguageCompatibleCandidate,
    isNoiseFreeProgrammingFailure,
    isNoiseKnowledgeTag,
    isObjectiveProblem,
    isSameObjectiveQuestionText,
    isStrictExamSource,
    isVirtualContestId,
    languageTrackLabel,
    matchesPlanMistakeScope,
    mergeConsolidationSeenPids,
    parseBackfillDateRange,
    parseObjectiveConfig,
    pickHigherPriorityMistakeSource,
    resolveMistakeLanguageTrack,
    resolveObjectiveSubMistakeStates,
    resolveRecordMistakeSource,
    resolveTeacherGroupScope,
    sanitizeErrorReasons,
    sanitizeFolders,
    selectBatchFromQualityPool,
    shouldAutoCaptureProgramming,
    shouldBackfillCodeMistake,
    shouldCaptureObjectiveWrongItem,
    shouldCleanupSingleFailOnAc,
    summarizeFailedCases,
    TEACHER_ALL_GROUPS_VALUE,
} from './rules';
import { ERROR_REASON_MAP, MISTAKE_SOURCE_LABELS } from './types';
import type { MistakeCardView, MistakeStatus, StudyMistakeDoc, TeacherPendingItem } from './types';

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

function makeCard(overrides: Partial<MistakeCardView> = {}): MistakeCardView {
    return {
        id: '1',
        mistakeKey: 'p:101',
        kind: 'code',
        kindLabel: '编程题',
        pid: 101,
        problemSlug: 'P101',
        problemTitle: '测试题',
        problemUrl: '/p/P101',
        detailUrl: '/study/mistakes/1',
        subKey: '',
        questionNumber: 0,
        questionPreview: '',
        source: 'auto_fail',
        sourceLabel: '日常刷题',
        status: 'unmastered',
        statusLabel: '未掌握',
        statusTone: 'unmastered',
        statusStep: 1,
        wrongCount: 1,
        relapseCount: 0,
        lastVerdictLabel: 'WA',
        lastVerdictTone: 'fail',
        difficulty: 2,
        difficultyText: '普及−',
        tagFamilies: [],
        gespLevels: [],
        errorReasons: [],
        folders: [],
        studentNoteExcerpt: '',
        hasStudentNote: false,
        teacherNoteCount: 0,
        consolidationTotal: 0,
        consolidationPassed: 0,
        primaryConsolidationUrl: '',
        primaryConsolidationTitle: '',
        updatedAtText: '刚刚',
        createdAtText: '刚刚',
        archived: false,
        ...overrides,
    };
}

describe('programming capture rules', () => {
    it('identifies only noise-free programming failure statuses', () => {
        const expectedTrue = [
            STATUS.STATUS_WRONG_ANSWER,
            STATUS.STATUS_TIME_LIMIT_EXCEEDED,
            STATUS.STATUS_MEMORY_LIMIT_EXCEEDED,
            STATUS.STATUS_OUTPUT_LIMIT_EXCEEDED,
            STATUS.STATUS_RUNTIME_ERROR,
            STATUS.STATUS_COMPILE_ERROR,
        ];
        const expectedFalse = [
            STATUS.STATUS_ACCEPTED,
            STATUS.STATUS_WAITING,
            STATUS.STATUS_FETCHED,
            STATUS.STATUS_COMPILING,
            STATUS.STATUS_JUDGING,
            STATUS.STATUS_SYSTEM_ERROR,
            STATUS.STATUS_CANCELED,
            STATUS.STATUS_IGNORED,
            STATUS.STATUS_ETC,
            STATUS.STATUS_FORMAT_ERROR,
            STATUS.STATUS_HACKED,
            STATUS.STATUS_HACK_SUCCESSFUL,
            STATUS.STATUS_HACK_UNSUCCESSFUL,
        ];

        for (const s of expectedTrue) assert.equal(isNoiseFreeProgrammingFailure(s), true, `status ${s}`);
        for (const s of expectedFalse) assert.equal(isNoiseFreeProgrammingFailure(s), false, `status ${s}`);
    });

    it('captures meaningful failures including CE while skipping AC, pending and system statuses', () => {
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_WRONG_ANSWER, score: 0 }, false), true);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_TIME_LIMIT_EXCEEDED, score: 60 }, false), true);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_RUNTIME_ERROR, score: 20 }, true), true);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_COMPILE_ERROR, score: 0 }, false), true);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_COMPILE_ERROR, score: 0 }, true), true);

        // AC / pending / system 均不收录
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_ACCEPTED, score: 100 }, true), false);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_SYSTEM_ERROR, score: 0 }, true), false);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_JUDGING, score: 0 }, true), false);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_IGNORED, score: 0 }, true), false);

        // 比赛/作业中其他非系统未满分状态（如 HACKED）也会收录，日常刷题则不收
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_HACKED, score: 40 }, false), false);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_HACKED, score: 40 }, true), true);
        assert.equal(shouldAutoCaptureProgramming({ status: STATUS.STATUS_HACKED, score: 100 }, true), false);
        assert.equal(shouldAutoCaptureProgramming(null, true), false);
    });

    it('counts CE toward noise-free failures for backfill (4x CE/WA + AC persists; 1~3x + AC cleans up)', () => {
        const countNoiseFree = (statuses: number[]) => statuses.filter((s) => isNoiseFreeProgrammingFailure(s)).length;

        // 4 次 CE/WA 后 AC -> 有效失败 4 次，应收录
        const fourFailsThenAc = [
            STATUS.STATUS_COMPILE_ERROR,
            STATUS.STATUS_COMPILE_ERROR,
            STATUS.STATUS_WRONG_ANSWER,
            STATUS.STATUS_WRONG_ANSWER,
            STATUS.STATUS_ACCEPTED,
        ];
        assert.equal(countNoiseFree(fourFailsThenAc), 4);
        assert.equal(
            shouldBackfillCodeMistake({
                hasAc: true,
                noiseFreeFailCount: countNoiseFree(fourFailsThenAc),
                strictExamFailCount: 0,
            }),
            true,
        );

        // 3 次以内 CE/WA 后立刻 AC（非比赛）-> 视为正常调试，不收录
        const threeFailsThenAc = [
            STATUS.STATUS_COMPILE_ERROR,
            STATUS.STATUS_WRONG_ANSWER,
            STATUS.STATUS_WRONG_ANSWER,
            STATUS.STATUS_ACCEPTED,
        ];
        assert.equal(countNoiseFree(threeFailsThenAc), 3);
        assert.equal(
            shouldBackfillCodeMistake({
                hasAc: true,
                noiseFreeFailCount: countNoiseFree(threeFailsThenAc),
                strictExamFailCount: 0,
            }),
            false,
        );

        // 仅 1 次 CE 后立刻 AC（非比赛）-> 不收录
        const singleCeThenAc = [STATUS.STATUS_COMPILE_ERROR, STATUS.STATUS_ACCEPTED];
        assert.equal(countNoiseFree(singleCeThenAc), 1);
        assert.equal(
            shouldBackfillCodeMistake({
                hasAc: true,
                noiseFreeFailCount: countNoiseFree(singleCeThenAc),
                strictExamFailCount: 0,
            }),
            false,
        );
    });
});

describe('objective config parsing, answer formatting, and subquestion extraction', () => {
    it('parses both YAML string and parsed object objective configs safely', () => {
        const yamlCfg = [
            'type: objective',
            'answers:',
            "  '1': [A, 2]",
            "  '2': [[B, C], 4]",
        ].join('\n');

        const parsedYaml = parseObjectiveConfig(yamlCfg);
        assert.equal(parsedYaml.isObjective, true);
        assert.deepEqual(parsedYaml.answers, { 1: ['A', 2], 2: [['B', 'C'], 4] });
        assert.equal(isObjectiveProblem({ config: yamlCfg }), true);

        const objCfg = { type: 'objective', answers: { 1: { A: 2, B: 0 } } };
        assert.equal(parseObjectiveConfig(objCfg).isObjective, true);
        assert.equal(isObjectiveProblem({ config: objCfg }), true);

        assert.equal(parseObjectiveConfig('type: default\ntime: 1000ms').isObjective, false);
        assert.equal(parseObjectiveConfig(':::invalid:yaml:::[').isObjective, false);
        assert.equal(isObjectiveProblem(null), false);
    });

    it('formats Hydro standard answers and student answers cleanly', () => {
        assert.equal(formatObjectiveAnswer(['A', 2]), 'A');
        assert.equal(formatObjectiveAnswer([['A', 'B'], 4]), 'A, B');
        assert.equal(formatObjectiveAnswer({ A: 2, B: 0 }), 'A');
        assert.equal(formatObjectiveAnswer({ A: 0, B: 2, C: 2 }), 'B, C');
        assert.equal(formatObjectiveAnswer('T'), 'T');
        assert.equal(formatObjectiveAnswer(['A', 'C']), 'A, C');
        assert.equal(formatObjectiveAnswer([42, 2]), '42');
        assert.equal(formatObjectiveAnswer(null), '');
        assert.equal(formatObjectiveAnswer(undefined), '');
    });

    it('splits multi-question objective paper mistakes using testCases and compound keys', () => {
        const config = [
            'type: objective',
            'answers:',
            "  '1': [A, 2]",
            "  '2': [[A, C], 4]",
            "  '3-1': [T, 2]",
        ].join('\n');
        const content = JSON.stringify({
            zh: [
                '### 第1题',
                '以下哪个设备属于输入设备？',
                '{{ select(1) }}',
                '',
                '### 第2题',
                '下面哪些是合法变量名？',
                '{{ multiselect(2) }}',
                '',
                '### 第3题',
                '表达式 5 % 2 的结果是 1。',
                '{{ select(3-1) }}',
            ].join('\n'),
        });
        const rdoc = {
            lang: '_',
            status: STATUS.STATUS_WRONG_ANSWER,
            code: ["'1': A", "'2':", '  - A', '  - B', "'3-1': F"].join('\n'),
            testCases: [
                { subtaskId: 1, status: STATUS.STATUS_ACCEPTED, message: 'Correct' },
                { subtaskId: 2, status: STATUS.STATUS_WRONG_ANSWER, message: 'Incorrect' },
                { subtaskId: 3, id: 1, status: STATUS.STATUS_WRONG_ANSWER, message: 'Incorrect' },
            ],
        };

        const res = extractObjectiveMistakes({ title: 'GESP 一级真题卷', config, content }, rdoc);
        assert.equal(res.isObjective, true);
        assert.deepEqual(res.correctKeys, ['1']);
        assert.equal(res.wrongItems.length, 2);

        assert.equal(res.wrongItems[0].answerKey, '2');
        assert.equal(res.wrongItems[0].questionNumber, 2);
        assert.match(res.wrongItems[0].preview, /合法变量名/);
        assert.equal(res.wrongItems[0].studentAnswer, 'A, B');
        assert.equal(res.wrongItems[0].correctAnswer, 'A, C');
        assert.match(res.wrongItems[0].markdown, /第2题/);

        assert.equal(res.wrongItems[1].answerKey, '3-1');
        assert.equal(res.wrongItems[1].questionNumber, 3);
        assert.equal(res.wrongItems[1].studentAnswer, 'F');
        assert.equal(res.wrongItems[1].correctAnswer, 'T');
    });

    it('falls back gracefully when markdown is non-standard or testCases are missing', () => {
        const config = {
            type: 'objective',
            answers: {
                1: ['B', 2],
                2: [['A', 'C'], 4],
                3: { T: 2, F: 0 },
            },
        };
        const pdoc = {
            title: '非标准理论试卷',
            config,
            content: '没有规范题号和 marker 的题面文本',
        };
        const rdoc = {
            lang: '_',
            status: STATUS.STATUS_WRONG_ANSWER,
            code: ["'1': B", "'2': [C, A]", "'3': F"].join('\n'),
            // testCases 缺失，走答案直接比对兜底
        };

        const res = extractObjectiveMistakes(pdoc, rdoc);
        assert.equal(res.isObjective, true);
        assert.deepEqual(res.correctKeys, ['1', '2']);
        assert.equal(res.wrongItems.length, 1);
        assert.deepEqual(res.wrongItems[0], {
            answerKey: '3',
            questionNumber: 3,
            preview: '非标准理论试卷',
            studentAnswer: 'F',
            correctAnswer: 'T',
            markdown: '',
        });

        const nonObj = extractObjectiveMistakes({ config: 'type: default' }, rdoc);
        assert.deepEqual(nonObj, { isObjective: false, wrongItems: [], correctKeys: [] });
    });

    it('extracts correct objective sub-question keys for weekly quota (AC paper, partial WA, YAML fallback, dedup)', () => {
        const paperPdoc = {
            config: {
                type: 'objective',
                answers: {
                    1: ['A', 2],
                    2: ['B', 2],
                    '3-1': ['T', 2],
                    '3-2': ['F', 2],
                },
            },
        };
        // 整卷 AC 直接返回全部小题键
        assert.deepEqual(
            extractObjectiveCorrectSubKeys(paperPdoc, { status: STATUS.STATUS_ACCEPTED }),
            ['1', '2', '3-1', '3-2'],
        );
        // 非 AC 试卷按 testCases 计入答对的小题（含复合键）
        assert.deepEqual(
            extractObjectiveCorrectSubKeys(paperPdoc, {
                status: STATUS.STATUS_WRONG_ANSWER,
                testCases: [
                    { subtaskId: 1, status: STATUS.STATUS_ACCEPTED },
                    { subtaskId: 2, status: STATUS.STATUS_WRONG_ANSWER },
                    { subtaskId: 3, id: 1, status: STATUS.STATUS_ACCEPTED },
                    { subtaskId: 3, id: 2, status: STATUS.STATUS_WRONG_ANSWER },
                ],
            }),
            ['1', '3-1'],
        );
        // 缺失 testCases 时回退比对 YAML code
        assert.deepEqual(
            extractObjectiveCorrectSubKeys(paperPdoc, {
                status: STATUS.STATUS_WRONG_ANSWER,
                code: "'1': A\n'2': C\n'3-1': T\n'3-2': F\n",
            }),
            ['1', '3-1', '3-2'],
        );
        // 多次提交同一试卷按 pid:subKey 去重
        const dedup = new Set<string>();
        for (const k of extractObjectiveCorrectSubKeys(paperPdoc, {
            status: STATUS.STATUS_WRONG_ANSWER,
            testCases: [
                { subtaskId: 1, status: STATUS.STATUS_ACCEPTED },
                { subtaskId: 2, status: STATUS.STATUS_WRONG_ANSWER },
            ],
        })) dedup.add(`222:${k}`);
        for (const k of extractObjectiveCorrectSubKeys(paperPdoc, { status: STATUS.STATUS_ACCEPTED })) {
            dedup.add(`222:${k}`);
        }
        assert.equal(dedup.size, 4);
        // 单题客观题、空答案表 AC 兜底、评测中状态与非客观题
        assert.deepEqual(
            extractObjectiveCorrectSubKeys({ config: { type: 'objective', answers: {} } }, { status: STATUS.STATUS_ACCEPTED }),
            ['1'],
        );
        assert.deepEqual(
            extractObjectiveCorrectSubKeys(paperPdoc, { status: STATUS.STATUS_JUDGING }),
            [],
        );
        assert.deepEqual(
            extractObjectiveCorrectSubKeys({ config: 'type: default' }, { status: STATUS.STATUS_ACCEPTED }),
            [],
        );
    });
});

describe('problem metadata and sanitization helpers', () => {
    it('extracts deduplicated tag families (built-in first, capped at 4), GESP levels, theoryTopic and difficulty', () => {
        const meta = extractProblemMeta({
            difficulty: 4,
            tag: [
                '自定义标签A',
                'GESP三级',
                'GESP 5级',
                '动态规划',
                '01背包',
                'Dijkstra最短路',
                '贪心',
                '模拟',
                '字符串',
                '计算机基础与开发环境',
            ],
        });

        assert.deepEqual(meta.tagFamilies, ['dp', 'greedy', 'enumerate', 'string']);
        assert.deepEqual(meta.gespLevels, ['3', '5', '6', '8']);
        assert.equal(meta.theoryTopic, 'computer');
        assert.equal(meta.difficulty, 4);

        const metaRaw = extractProblemMeta({
            difficulty: 1,
            tag: ['自定义考点', 'DP', '线段树基础', 'loops'],
        });
        assert.equal(metaRaw.tagFamilies[0], 'dp');
        assert.ok(metaRaw.tagFamilies.includes('raw:自定义考点'));
        assert.deepEqual(metaRaw.gespLevels, ['adv']);
        assert.equal(metaRaw.theoryTopic, 'loops');
    });

    it('sanitizes error reasons and folders safely', () => {
        assert.deepEqual(
            sanitizeErrorReasons('misread, edge_overflow, invalid, toString, misread, algorithm, careless'),
            ['misread', 'edge_overflow', 'algorithm'],
        );
        assert.deepEqual(
            sanitizeErrorReasons(['concept', 'careless']),
            ['concept', 'careless'],
        );
        assert.deepEqual(sanitizeErrorReasons(null), []);

        assert.deepEqual(
            sanitizeFolders('期中冲刺，高频错题\n期中冲刺,  DP专题 , 1234567890123456789012345, 图论, 数学, 多余项'),
            ['期中冲刺', '高频错题', 'DP专题', '12345678901234567890', '图论'],
        );
        assert.deepEqual(sanitizeFolders(['  A  ', '', 'B']), ['A', 'B']);
    });
});

describe('4-state mistake lifecycle transitions', () => {
    it('computes status transitions on original problem attempt including contest/homework relapse', () => {
        assert.deepEqual(computeStatusAfterOwnAttempt('unmastered', true, false), {
            nextStatus: 'consolidating',
            relapsed: false,
        });
        for (const s of ['consolidating', 'pending_review', 'mastered'] as MistakeStatus[]) {
            assert.deepEqual(computeStatusAfterOwnAttempt(s, true, false), {
                nextStatus: s,
                relapsed: false,
            });
        }

        // 已掌握后在比赛/作业中再次出错触发复发，日常刷题不复发
        assert.deepEqual(computeStatusAfterOwnAttempt('mastered', false, true), {
            nextStatus: 'unmastered',
            relapsed: true,
        });
        assert.deepEqual(computeStatusAfterOwnAttempt('mastered', false, false), {
            nextStatus: 'mastered',
            relapsed: false,
        });

        for (const s of ['unmastered', 'consolidating', 'pending_review'] as MistakeStatus[]) {
            assert.deepEqual(computeStatusAfterOwnAttempt(s, false, true), {
                nextStatus: s,
                relapsed: false,
            });
        }
    });

    it('promotes consolidating mistake to pending_review only when consolidation attempt is AC', () => {
        assert.deepEqual(computeStatusAfterConsolidationAttempt('consolidating', true), {
            nextStatus: 'pending_review',
            passed: true,
        });
        assert.deepEqual(computeStatusAfterConsolidationAttempt('consolidating', false), {
            nextStatus: 'consolidating',
            passed: false,
        });
        for (const s of ['unmastered', 'pending_review', 'mastered'] as MistakeStatus[]) {
            assert.deepEqual(computeStatusAfterConsolidationAttempt(s, true), {
                nextStatus: s,
                passed: false,
            });
        }
    });
});

describe('overview stats, grouping, and failed case summary', () => {
    it('computes KPIs, deltas, distributions, UTC+8 weeklyTrend, and weakTopics accurately', () => {
        // 基准时间：2026-12-02 12:00:00 UTC+8 (周三，本周一 UTC+8 为 2026-11-30 00:00:00+08:00)
        const nowMs = Date.parse('2026-12-02T04:00:00Z');
        const mistakes: StudyMistakeDoc[] = [
            // 本周新增，未掌握
            makeMistake({
                pid: 1,
                kind: 'code',
                status: 'unmastered',
                tagFamilies: ['dp', 'greedy'],
                gespLevels: ['6'],
                errorReasons: ['algorithm', 'edge_overflow'],
                createdAt: new Date('2026-12-01T10:00:00Z'),
            }),
            // 本周新增（UTC+8 周一凌晨 00:30，对应 UTC 周日 16:30，应归入本周），未掌握
            makeMistake({
                pid: 2,
                kind: 'code',
                status: 'unmastered',
                tagFamilies: ['dp'],
                gespLevels: ['6'],
                errorReasons: ['algorithm'],
                createdAt: new Date('2026-11-29T16:30:00Z'),
            }),
            // 上周新增（UTC+8 周日 23:30，对应 UTC 周日 15:30，应归入上周），待巩固
            makeMistake({
                pid: 3,
                kind: 'objective',
                status: 'consolidating',
                tagFamilies: ['basic'],
                gespLevels: ['1'],
                errorReasons: ['concept'],
                createdAt: new Date('2026-11-29T15:30:00Z'),
            }),
            // 2周前新增，待验收
            makeMistake({
                pid: 4,
                kind: 'code',
                status: 'pending_review',
                tagFamilies: ['graph'],
                gespLevels: ['adv'],
                errorReasons: ['complexity'],
                createdAt: new Date('2026-11-18T08:00:00Z'),
            }),
            // 3周前新增，本周已掌握（verifiedAt 在近 7 天内）
            makeMistake({
                pid: 5,
                kind: 'artwork',
                status: 'mastered',
                tagFamilies: ['basic'],
                gespLevels: [],
                errorReasons: ['careless'],
                createdAt: new Date('2026-11-10T08:00:00Z'),
                verifiedAt: new Date('2026-12-01T08:00:00Z'),
                updatedAt: new Date('2026-12-01T08:00:00Z'),
            }),
            // 上周前新增并上周已掌握
            makeMistake({
                pid: 6,
                kind: 'code',
                status: 'mastered',
                tagFamilies: ['math'],
                gespLevels: ['5'],
                errorReasons: ['misread'],
                createdAt: new Date('2026-11-20T08:00:00Z'),
                verifiedAt: new Date('2026-11-23T08:00:00Z'),
                updatedAt: new Date('2026-11-23T08:00:00Z'),
            }),
            // 已归档，不计入活跃统计
            makeMistake({
                pid: 99,
                archived: true,
                status: 'unmastered',
                tagFamilies: ['dp'],
                createdAt: new Date('2026-12-01T08:00:00Z'),
            }),
        ];

        const stats = computeOverviewStats(mistakes, nowMs);
        assert.equal(stats.totalActive, 6);
        assert.equal(stats.unmasteredCount, 2);
        assert.equal(stats.consolidatingCount, 1);
        assert.equal(stats.pendingReviewCount, 1);
        assert.equal(stats.masteredCount, 2);
        assert.equal(stats.masteryRate, 33); // 2/6
        assert.equal(stats.reviewProgressRate, 67); // 4/6

        // 近 7 天：2026-11-25 12:00+08 ~ 2026-12-02 12:00+08 -> pid 1, 2, 3 共 3 条新增；前 7 天 -> pid 4, 6 共 2 条新增
        assert.equal(stats.weekNewCount, 3);
        assert.equal(stats.weekNewDelta, 1);
        // 近 7 天掌握：pid 5 (1 条)；前 7 天掌握：pid 6 (1 条)
        assert.equal(stats.weekMasteredCount, 1);
        assert.equal(stats.weekMasteredDelta, 0);

        // 分布维度校验
        assert.equal(stats.byFamily[0].key, 'dp');
        assert.equal(stats.byFamily[0].count, 2);
        assert.equal(stats.byFamily[0].filterParam, 'family');
        assert.equal(stats.byReason[0].key, 'algorithm');
        assert.equal(stats.byReason[0].filterParam, 'reason');
        assert.deepEqual(stats.byKind.map((k) => [k.key, k.count]), [
            ['code', 4],
            ['objective', 1],
            ['artwork', 1],
        ]);
        assert.deepEqual(stats.byGespLevel.map((g) => g.key), ['1', '5', '6', 'adv', 'none']);

        // UTC+8 近 4 周趋势校验
        assert.deepEqual(stats.weeklyTrend.map((w) => [w.label, w.startIso, w.added, w.mastered]), [
            ['3周前', '2026-11-09', 1, 0],
            ['2周前', '2026-11-16', 2, 0],
            ['上周', '2026-11-23', 1, 1],
            ['本周', '2026-11-30', 2, 1],
        ]);

        // 薄弱专题：dp (unmastered=2, score=4) > greedy (unmastered=1, score=2) > basic (consolidating=1, score=1)
        assert.deepEqual(stats.weakTopics.map((t) => [t.family, t.weakRate]), [
            ['dp', 100],
            ['greedy', 100],
            ['basic', 50],
        ]);
    });

    it('handles empty mistake list safely in computeOverviewStats', () => {
        const stats = computeOverviewStats([], Date.parse('2026-12-02T04:00:00Z'));
        assert.equal(stats.totalActive, 0);
        assert.equal(stats.masteryRate, 0);
        assert.equal(stats.reviewProgressRate, 0);
        assert.equal(stats.weeklyTrend.length, 4);
        assert.deepEqual(stats.byFamily, []);
        assert.deepEqual(stats.weakTopics, []);
    });

    it('groups mistake cards cleanly by topic, reason, and gesp level', () => {
        const cards: MistakeCardView[] = [
            makeCard({
                id: '1',
                status: 'unmastered',
                tagFamilies: [{ id: 'dp', label: '动态规划' }],
                errorReasons: [ERROR_REASON_MAP.algorithm],
                gespLevels: ['6'],
            }),
            makeCard({
                id: '2',
                status: 'mastered',
                tagFamilies: [{ id: 'dp', label: '动态规划' }],
                errorReasons: [ERROR_REASON_MAP.misread],
                gespLevels: ['1'],
            }),
            makeCard({
                id: '3',
                status: 'unmastered',
                tagFamilies: [],
                errorReasons: [],
                gespLevels: [],
            }),
        ];

        const byTopic = groupMistakes(cards, 'topic');
        assert.deepEqual(byTopic.map((g) => [g.key, g.count, g.unmastered]), [
            ['dp', 2, 1],
            ['unclassified', 1, 1],
        ]);

        const byReason = groupMistakes(cards, 'reason');
        assert.deepEqual(byReason.map((g) => [g.key, g.count, g.unmastered]), [
            ['algorithm', 1, 1],
            ['misread', 1, 0],
            ['unclassified', 1, 1],
        ]);

        const byGesp = groupMistakes(cards, 'gesp');
        assert.deepEqual(byGesp.map((g) => [g.key, g.label, g.count]), [
            ['1', 'GESP一级', 1],
            ['6', 'GESP六级', 1],
            ['unclassified', '未分级', 1],
        ]);
    });

    it('summarizes failed test cases for both programming and objective records', () => {
        const progRecord = {
            lang: 'cc.cc17o2',
            status: STATUS.STATUS_WRONG_ANSWER,
            testCases: [
                { id: 1, status: STATUS.STATUS_ACCEPTED },
                { id: 2, status: STATUS.STATUS_ACCEPTED },
                { id: 3, status: STATUS.STATUS_WRONG_ANSWER },
                { id: 4, status: STATUS.STATUS_ACCEPTED },
                { id: 5, status: STATUS.STATUS_ACCEPTED },
                { id: 6, status: STATUS.STATUS_ACCEPTED },
                { id: 7, status: STATUS.STATUS_TIME_LIMIT_EXCEEDED },
                { id: 8, status: STATUS.STATUS_ACCEPTED },
                { id: 9, status: STATUS.STATUS_ACCEPTED },
                { id: 10, status: STATUS.STATUS_WRONG_ANSWER },
            ],
        };
        assert.equal(summarizeFailedCases(progRecord), '通过 7/10 个测试点，首个出错：#3 WA');

        const objRecord = {
            lang: '_',
            status: STATUS.STATUS_WRONG_ANSWER,
            testCases: Array.from({ length: 25 }, (_, i) => ({
                subtaskId: i + 1,
                status: i < 21 ? STATUS.STATUS_ACCEPTED : STATUS.STATUS_WRONG_ANSWER,
                message: i < 21 ? 'Correct' : 'Incorrect',
            })),
        };
        assert.equal(summarizeFailedCases(objRecord), '答对 21/25 题');

        assert.equal(
            summarizeFailedCases({ status: STATUS.STATUS_TIME_LIMIT_EXCEEDED, score: 40, testCases: [] }),
            '得分 40（TLE）',
        );
    });

    it('isolates language tracks so C++ consolidation never recommends Python or Scratch problems', () => {
        const pyIntro = { docId: 1000, pid: 'P1000', tag: ['顺序与输入输出', '基础语法', 'Python语言入门'] };
        const cppGesp = { docId: 4041, pid: 'P4041', tag: ['顺序与输入输出', '基础语法', 'GESP'] };
        const scratchWork = { docId: 9001, pid: 'SCWORK1', tag: ['Scratch作品题'] };
        const turtleWork = { docId: 9002, pid: 'P9002', tag: ['海龟绘图', '教学题'] };

        assert.equal(inferProblemLanguageTrack(pyIntro), 'python');
        assert.equal(inferProblemLanguageTrack(cppGesp), 'neutral');
        assert.equal(inferProblemLanguageTrack(scratchWork), 'scratch');

        assert.equal(isLanguageCompatibleCandidate('cpp', pyIntro), false);
        assert.equal(isLanguageCompatibleCandidate('cpp', scratchWork), false);
        assert.equal(isLanguageCompatibleCandidate('cpp', turtleWork), false);
        assert.equal(isLanguageCompatibleCandidate('cpp', cppGesp), true);
        assert.equal(isLanguageCompatibleCandidate('python', pyIntro), true);
        assert.equal(isLanguageCompatibleCandidate('python', turtleWork), false);
        assert.equal(isLanguageCompatibleCandidate('python', scratchWork), false);
    });

    it('cleans auto-generated hwpaper slugs and duplicated question number prefixes', () => {
        assert.equal(
            formatCleanProblemTitle('hwpaper6af5ccf8d5fb0e3c9ea4643017e2073905', '韩老师 · 数制表示与计算机编码（理论试卷）'),
            '韩老师 · 数制表示与计算机编码（理论试卷）',
        );
        assert.equal(
            formatCleanProblemTitle('hwq991q17', 'GESP一级模拟卷'),
            'GESP一级模拟卷',
        );
        assert.equal(
            formatCleanProblemTitle('ait7a1fd2', 'C++ 一级 2026 年 06 月'),
            'C++ 一级 2026 年 06 月',
        );
        assert.equal(
            formatCleanProblemTitle('P1014', '与圆相关的计算'),
            'P1014 · 与圆相关的计算',
        );
        assert.equal(
            formatCleanProblemTitle('3941', '渡荆门送别'),
            '3941 · 渡荆门送别',
        );
        assert.equal(
            formatCleanQuestionPreview('第6题 在一个特定的计算机系统中，假如 unsigned int', 6),
            '在一个特定的计算机系统中，假如 unsigned int',
        );
        assert.equal(
            formatCleanQuestionPreview('第 11 小题：计算机中的 2 KB 等于多少 bit', 11),
            '计算机中的 2 KB 等于多少 bit',
        );
        assert.equal(
            formatCleanQuestionPreview('Question 3. Which expression is true?', 3),
            'Which expression is true?',
        );
        assert.equal(
            formatCleanQuestionPreview('第1题 在 C++ 中，变量名可以数字开头', 16),
            '在 C++ 中，变量名可以数字开头',
        );
    });

    it('collapses >=2 same-paper objective mistakes into one paper card while preserving single items and order', () => {
        const cards: MistakeCardView[] = [
            makeCard({
                id: 'obj-11',
                detailUrl: '/study/mistakes/obj-11',
                kind: 'objective',
                pid: 500,
                problemSlug: 'hwpaper6af5ccf8d5fb0e3c9ea4643017e2073905',
                problemTitle: '数制表示与计算机编码（理论试卷）',
                subKey: '11',
                questionNumber: 11,
                status: 'mastered',
                wrongCount: 1,
                updatedAtText: '2026-11-20 20:35',
            }),
            makeCard({
                id: 'code-1',
                kind: 'code',
                pid: 3941,
                problemSlug: '3941',
                problemTitle: '渡荆门送别',
                status: 'consolidating',
                updatedAtText: '2026-11-20 20:33',
            }),
            makeCard({
                id: 'obj-6',
                detailUrl: '/study/mistakes/obj-6',
                kind: 'objective',
                pid: 500,
                problemSlug: 'hwpaper6af5ccf8d5fb0e3c9ea4643017e2073905',
                problemTitle: '数制表示与计算机编码（理论试卷）',
                subKey: '6',
                questionNumber: 6,
                status: 'unmastered',
                wrongCount: 2,
                updatedAtText: '2026-11-20 20:32',
            }),
            makeCard({
                id: 'obj-single',
                kind: 'objective',
                pid: 501,
                problemSlug: 'hwq991q17',
                problemTitle: '单题理论测试',
                subKey: '1',
                questionNumber: 1,
                status: 'unmastered',
            }),
        ];

        const entries = collapseObjectivePapers(cards);
        assert.equal(entries.length, 3);
        assert.equal(entries[0].entryType, 'paper');
        assert.equal(entries[0].paper?.pid, 500);
        assert.equal(entries[0].paper?.problemDisplayTitle, '数制表示与计算机编码（理论试卷）');
        assert.equal(entries[0].paper?.totalCount, 2);
        assert.equal(entries[0].paper?.unmasteredCount, 1);
        assert.equal(entries[0].paper?.masteredCount, 1);
        assert.equal(entries[0].paper?.status, 'unmastered');
        assert.equal(entries[0].paper?.totalWrongCount, 3);
        assert.deepEqual(entries[0].paper?.subItems.map((s) => s.questionNumber), [6, 11]);
        assert.equal(entries[0].paper?.primaryDetailUrl, '/study/mistakes/obj-6');
        assert.equal(entries[0].paper?.activeCount, 2);
        assert.equal(entries[0].paper?.activeIdsCsv, 'obj-6,obj-11');
        assert.equal(entries[0].paper?.archivedCount, 0);
        assert.equal(entries[0].paper?.archivedIdsCsv, '');

        const archivedEntries = collapseObjectivePapers([
            makeCard({ id: 'a1', kind: 'objective', pid: 502, subKey: '1', questionNumber: 1, archived: true }),
            makeCard({ id: 'a2', kind: 'objective', pid: 502, subKey: '2', questionNumber: 2, archived: true }),
        ]);
        assert.equal(archivedEntries[0].paper?.activeCount, 0);
        assert.equal(archivedEntries[0].paper?.activeIdsCsv, '');
        assert.equal(archivedEntries[0].paper?.archivedCount, 2);
        assert.equal(archivedEntries[0].paper?.archivedIdsCsv, 'a1,a2');

        assert.equal(entries[1].entryType, 'single');
        assert.equal(entries[1].single?.id, 'code-1');

        assert.equal(entries[2].entryType, 'single');
        assert.equal(entries[2].single?.id, 'obj-single');
    });

    it('collapses teacher pending objective items per (studentUid, pid) for batch verification', () => {
        const basePending = (overrides: Partial<TeacherPendingItem>): TeacherPendingItem => ({
            id: 'p1',
            detailUrl: '/study/mistakes/p1?uid=16',
            studentUid: 16,
            studentName: '韩家成',
            studentUname: 'hjc',
            studentStudyUrl: '/study?uid=16',
            groupNames: ['GESP三级班'],
            kind: 'objective',
            kindLabel: '理论题',
            pid: 500,
            problemSlug: 'hwpaper6af5ccf8d5fb0e3c9ea4643017e2073905',
            problemTitle: '数制表示（理论试卷）',
            problemUrl: '/p/hwpaper6af5ccf8d5fb0e3c9ea4643017e2073905',
            subKey: '1',
            questionNumber: 1,
            questionPreview: '题干',
            wrongCount: 1,
            errorReasons: [],
            studentNote: '',
            passedConsolidations: [],
            updatedAtText: '2026-11-20 20:32',
            ...overrides,
        });

        const entries = collapseTeacherPendingByPaper([
            basePending({ id: 'm11', subKey: '11', questionNumber: 11 }),
            basePending({ id: 'm6', subKey: '6', questionNumber: 6 }),
            basePending({ id: 'other-stu', studentUid: 17, studentName: '王同学', subKey: '6', questionNumber: 6 }),
        ]);

        assert.equal(entries.length, 2);
        assert.equal(entries[0].entryType, 'paper');
        assert.equal(entries[0].paper?.studentUid, 16);
        assert.deepEqual(entries[0].paper?.itemIds, ['m6', 'm11']);
        assert.equal(entries[0].paper?.itemIdsCsv, 'm6,m11');
        assert.equal(entries[1].entryType, 'single');
        assert.equal(entries[1].single?.id, 'other-stu');
    });

    it('filters non-knowledge noise tags from overview distribution and scopes mistakes by active plan', () => {
        assert.equal(isNoiseKnowledgeTag('raw:专项试卷'), true);
        assert.equal(isNoiseKnowledgeTag('raw:单选题'), true);
        assert.equal(isNoiseKnowledgeTag('raw:gesp一级理论'), true);
        assert.equal(isNoiseKnowledgeTag('dp'), false);
        assert.equal(isNoiseKnowledgeTag('raw:数制表示与计算机编码'), false);

        const g1Theory = makeMistake({
            pid: 101,
            kind: 'objective',
            gespLevels: ['1'],
            tagFamilies: ['raw:gesp一级理论', 'raw:专项试卷', 'raw:单选题', 'raw:计算机基础与开机'],
        });
        const g2Code = makeMistake({
            pid: 202,
            kind: 'code',
            gespLevels: ['2'],
            tagFamilies: ['basic', 'enumerate'],
        });
        const g2PoolHit = makeMistake({
            pid: 205,
            kind: 'code',
            gespLevels: [],
            tagFamilies: [],
        });

        // 噪音标签不进入知识点族分布
        const allStats = computeOverviewStats([g1Theory, g2Code]);
        const famKeys = allStats.byFamily.map((b) => b.key);
        assert.equal(famKeys.includes('raw:专项试卷'), false);
        assert.equal(famKeys.includes('raw:单选题'), false);
        assert.equal(famKeys.includes('raw:gesp一级理论'), false);
        assert.equal(famKeys.includes('raw:计算机基础与开机'), true);

        // GESP 二级规划过滤：排除 GESP 一级理论错题，保留二级错题与路线图题池命中项
        const scoped = filterMistakesForPlan([g1Theory, g2Code, g2PoolHit], {
            language: 'cpp',
            examTrack: 'GESP',
            examLevel: '2',
            examScope: 'both',
            trainingPidSet: new Set([205]),
            syllabusFamilies: new Set(['basic']),
        });
        assert.deepEqual(scoped.map((m) => m.pid), [202, 205]);

        // 仅编程实操范围：即使题池包含理论题也排除 objective
        const codeOnly = filterMistakesForPlan([g1Theory, g2Code], {
            language: 'cpp',
            examTrack: 'GESP',
            examLevel: '1',
            examScope: 'code',
            trainingPidSet: new Set([101, 202]),
            syllabusFamilies: new Set(['basic']),
        });
        assert.deepEqual(codeOnly.map((m) => m.pid), [202]);
    });

    it('counts managed students strictly from teacher owned groups by default and deduplicates members', () => {
        const groups = [
            { name: '韩老师一班', owner: 3, uids: [10, 11, 12, 1] },
            { name: '韩老师二班', owner: 9, maintainers: [3], uids: [12, 13] },
            { name: '王老师班', owner: 8, uids: [20, 21, 22] },
            { name: '老组无owner', uids: [30, 31] },
        ];

        // 管理员（韩老师 uid=3）默认只统计自己所属小组（owner 或 maintainers），自动去重并排除系统隐藏账号 uid=1
        const adminDefault = resolveTeacherGroupScope(groups, 3, true, '');
        assert.equal(adminDefault.effectiveScope, 'mine');
        assert.deepEqual(adminDefault.ownedGroups.map((g) => g.name).sort(), ['韩老师一班', '韩老师二班'].sort());
        assert.deepEqual(adminDefault.otherGroups.map((g) => g.name).sort(), ['老组无owner', '王老师班'].sort());
        assert.deepEqual(adminDefault.studentUids.sort((a, b) => a - b), [10, 11, 12, 13]);
        assert.deepEqual((adminDefault.groupNamesByUid.get(12) || []).slice().sort(), ['韩老师一班', '韩老师二班'].sort());

        // 管理员主动切到全部小组时，统计所有真实小组成员去重并集（不含未分组散客）
        const adminAll = resolveTeacherGroupScope(groups, 3, true, TEACHER_ALL_GROUPS_VALUE);
        assert.equal(adminAll.effectiveScope, 'all');
        assert.deepEqual(adminAll.studentUids.sort((a, b) => a - b), [10, 11, 12, 13, 20, 21, 22, 30, 31]);

        // 管理员可单独切看其他老师的小组
        const adminOther = resolveTeacherGroupScope(groups, 3, true, '王老师班');
        assert.equal(adminOther.effectiveScope, 'group');
        assert.deepEqual(adminOther.studentUids.sort((a, b) => a - b), [20, 21, 22]);

        // 普通老师传 __all__ 或其他老师小组名时，仍严格限制在自己所属小组内
        const teacherTryAll = resolveTeacherGroupScope(groups, 8, false, TEACHER_ALL_GROUPS_VALUE);
        assert.equal(teacherTryAll.effectiveScope, 'mine');
        assert.deepEqual(teacherTryAll.studentUids.sort((a, b) => a - b), [20, 21, 22]);
        const teacherTryOther = resolveTeacherGroupScope(groups, 8, false, '韩老师一班');
        assert.equal(teacherTryOther.effectiveScope, 'mine');
        assert.deepEqual(teacherTryOther.studentUids.sort((a, b) => a - b), [20, 21, 22]);
    });

    it('groups by GESP level cleanly even with display labels and aligns topic groups to roadmap/theory topics', () => {
        assert.equal(
            formatCleanProblemTitle('clpaper6b004a26861bf7b752fb2bd5', 'GESP二级理论专项训练嵌套循环与图形输出(部分)'),
            'GESP二级理论专项训练嵌套循环与图形输出(部分)',
        );

        const cards: MistakeCardView[] = [
            makeCard({
                id: 'c1',
                kind: 'code',
                status: 'consolidating',
                problemTitle: '串哈希',
                tagFamilies: [
                    { id: 'string', label: '字符串' },
                    { id: 'raw:字符串处理与模拟', label: '字符串处理与模拟' },
                ],
                gespLevels: ['GESP三级'],
                roadmapChapter: '字符串处理与模拟',
                roadmapGespLevel: '3',
            }),
            makeCard({
                id: 't1',
                kind: 'objective',
                status: 'unmastered',
                problemTitle: 'GESP三级理论专项卷 - C++基础语法与数据类型',
                tagFamilies: [
                    { id: 'raw:gesp', label: 'gesp' },
                    { id: 'raw:c++基础语法与数据类型', label: 'c++基础语法与数据类型' },
                ],
                gespLevels: [],
            }),
            makeCard({
                id: 't2',
                kind: 'objective',
                status: 'unmastered',
                problemTitle: '韩老师 · GESP202609三级客观题 · 秋季班',
                tagFamilies: [{ id: 'raw:gesp', label: 'gesp' }],
                gespLevels: [],
            }),
        ];

        // 按考级归拢：中文展示标签 'GESP三级' 与标题中的 GESP三级 均能正确归入 GESP三级，不再落入「未分级」
        const byGesp = groupMistakes(cards, 'gesp');
        assert.deepEqual(byGesp.map((g) => [g.key, g.label, g.count]), [
            ['3', 'GESP三级', 3],
        ]);

        // 按考点归拢：编程题归路线图章节、理论专项归理论专项考点、综合卷归综合理论真题，彻底去除 gesp 噪音组
        const byTopic = groupMistakes(cards, 'topic');
        assert.equal(byTopic.some((g) => g.label.toLowerCase() === 'gesp'), false);
        const topicMap = new Map(byTopic.map((g) => [g.label, g]));
        assert.equal(topicMap.get('字符串处理与模拟')?.badge, '编程 · GESP三级');
        assert.equal(topicMap.get('c++基础语法与数据类型')?.badge, '理论专项 · GESP三级');
        assert.equal(topicMap.get('GESP三级综合理论真题')?.badge, '理论真题');
    });

    it('rotates consolidation refresh across full candidate pool via seenPids before cycling back', () => {
        const pool = [101, 102, 103, 104, 105, 106];
        const pickTop2 = (excludes: number[]) => pool.filter((pid) => !excludes.includes(pid)).slice(0, 2);

        // 初始批：[101, 102]
        let cur = [101, 102];
        let seen: number[] = [];

        // 第 1 次换一批 -> [103, 104]
        let excludes = buildConsolidationRefreshExcludes(99, cur, seen);
        let next = pickTop2(excludes);
        assert.deepEqual(next, [103, 104]);
        seen = mergeConsolidationSeenPids(cur, seen, next, false);
        cur = next;

        // 第 2 次换一批 -> [105, 106]（不再退回 [101, 102] 乒乓循环）
        excludes = buildConsolidationRefreshExcludes(99, cur, seen);
        next = pickTop2(excludes);
        assert.deepEqual(next, [105, 106]);
        seen = mergeConsolidationSeenPids(cur, seen, next, false);
        cur = next;

        // 第 3 次换一批 -> 满圈耗尽，重置一轮且排除当前 [105, 106] -> 回到 [101, 102]
        excludes = buildConsolidationRefreshExcludes(99, cur, seen);
        next = pickTop2(excludes);
        assert.deepEqual(next, []);
        next = pickTop2([99, ...cur]);
        assert.deepEqual(next, [101, 102]);
        seen = mergeConsolidationSeenPids(cur, seen, next, true);
        assert.deepEqual(seen, [105, 106, 101, 102]);
    });

    it('detects later fix AC records after WA submission while preserving revise on AC submission until newer AC', () => {
        const makeRid = (hex: string, ts: number) => ({
            toHexString: () => hex,
            getTimestamp: () => new Date(ts),
        });
        const waRidHex = '6b02c1a8ec4e2968a0cf07d7';
        const acRec = { _id: makeRid('6b02c47eec4e2968a0cf086d', Date.parse('2026-11-22T10:31:26Z')), status: STATUS.STATUS_ACCEPTED };
        const earlierAc = { _id: makeRid('6b02c000ec4e2968a0cf0001', Date.parse('2026-11-22T10:10:00Z')), status: STATUS.STATUS_ACCEPTED };

        // 作业退回的是 WA 记录，12 分钟后学生已 AC -> 识别出订正 AC
        const found = findLaterFixAcRecord(waRidHex, STATUS.STATUS_WRONG_ANSWER, [earlierAc, acRec]);
        assert.equal(found?._id.toHexString(), '6b02c47eec4e2968a0cf086d');

        // 仅在 WA 之前有过 AC、之后没有新 AC -> 仍保持未掌握
        assert.equal(findLaterFixAcRecord(waRidHex, STATUS.STATUS_WRONG_ANSWER, [earlierAc]), null);

        // 若老师退回的是 AC 记录本身（同 rid），没有更新的 AC 时不自动推进
        assert.equal(
            findLaterFixAcRecord('6b02c47eec4e2968a0cf086d', STATUS.STATUS_ACCEPTED, [acRec]),
            null,
        );
    });

    it('locks consolidation matching to fine-grained topic tags without downgrading GESP level and loops inside quality pool', () => {
        // P4062 寻找倍数：必须剔除「基础语法」「C++」「GESP三级」，严格锁定「数组遍历与统计」
        const p4062 = { tag: ['数组遍历与统计', '基础语法', 'GESP三级', 'C++', 'GESP'] };
        const extracted = extractSpecificTopicTags(p4062);
        assert.equal(extracted.isStrict, true);
        assert.deepEqual(extracted.primaryTags, ['数组遍历与统计']);

        // 三级错题严禁降级退化到二级（如数位拆解）或一级，允许同三级及无级别通用同考点题，拒绝六级过跨级
        assert.deepEqual(isCandidateLevelAllowed(['3'], ['2']), { allowed: false, exact: false });
        assert.deepEqual(isCandidateLevelAllowed(['3'], ['1']), { allowed: false, exact: false });
        assert.deepEqual(isCandidateLevelAllowed(['3'], ['3']), { allowed: true, exact: true });
        assert.deepEqual(isCandidateLevelAllowed(['3'], []), { allowed: true, exact: false });
        assert.deepEqual(isCandidateLevelAllowed(['3'], ['6']), { allowed: false, exact: false });

        // 高质量池仅 2 道未 AC 题时，换一批坚守这 2 道不退化并标记 exhausted=true
        const smallPoolRes = selectBatchFromQualityPool([301, 302], [301, 302], [301, 302], 2);
        assert.deepEqual(smallPoolRes.pids, [301, 302]);
        assert.equal(smallPoolRes.exhausted, true);

        // 高质量池有 5 道未 AC 题时，在池内顺位循环 [1,2] -> [3,4] -> [5,1] -> [2,3]，永不滑落池外
        const pool = [301, 302, 303, 304, 305];
        const b1 = selectBatchFromQualityPool(pool, [301, 302], [301, 302], 2);
        assert.deepEqual(b1.pids, [303, 304]);
        assert.equal(b1.exhausted, false);

        const b2 = selectBatchFromQualityPool(pool, b1.pids, b1.nextSeenPids, 2);
        assert.deepEqual(b2.pids, [305, 301]);
        assert.equal(b2.exhausted, false);

        const b3 = selectBatchFromQualityPool(pool, b2.pids, b2.nextSeenPids, 2);
        assert.deepEqual(b3.pids, [302, 303]);
        assert.equal(b3.exhausted, false);
    });

    it('extracts objective sub-mistakes from wrong record and advances fixed items to consolidating', () => {
        const makeRid = (hex: string, ts: number) => ({
            toHexString: () => hex,
            getTimestamp: () => new Date(ts),
        });
        const pdoc = {
            title: '韩老师 · 数制表示与计算机编码（理论试卷）',
            content: '1. 题目一\n\n2. 题目二\n\n3. 题目三\n',
            config: "type: objective\nanswers:\n  '1': ['A', 2]\n  '2': ['B', 2]\n  '3': ['C', 2]\n",
        };
        const wrongRec = {
            _id: makeRid('6afeeedf1cd3d9a8753fc9e3', Date.parse('2026-11-19T12:43:11Z')),
            status: STATUS.STATUS_WRONG_ANSWER,
            code: "'1': A\n'2': D\n'3': A\n",
        };
        const partialFixRec = {
            _id: makeRid('6aff00001cd3d9a8753fc9e4', Date.parse('2026-11-19T13:00:00Z')),
            status: STATUS.STATUS_WRONG_ANSWER,
            code: "'1': A\n'2': B\n'3': A\n",
        };
        const fullAcRec = {
            _id: makeRid('6b001aecfbf36b00518078e5', Date.parse('2026-11-20T10:03:24Z')),
            status: STATUS.STATUS_ACCEPTED,
            code: "'1': A\n'2': B\n'3': C\n",
        };

        // 仅部分改对：第 2 题进入待巩固，第 3 题仍为未掌握
        const partialRes = resolveObjectiveSubMistakeStates(pdoc, wrongRec, [partialFixRec]);
        assert.deepEqual(
            partialRes.items.map((i) => [i.sub.answerKey, i.status, i.fixAcRec?._id.toHexString() || null]),
            [
                ['2', 'consolidating', '6aff00001cd3d9a8753fc9e4'],
                ['3', 'unmastered', null],
            ],
        );

        // 后续整卷满分 AC：当时错的第 2、3 题均拆出且自动进入待巩固
        const fullRes = resolveObjectiveSubMistakeStates(pdoc, wrongRec, [partialFixRec, fullAcRec]);
        assert.deepEqual(
            fullRes.items.map((i) => [i.sub.answerKey, i.status, i.fixAcRec?._id.toHexString() || null]),
            [
                ['2', 'consolidating', '6b001aecfbf36b00518078e5'],
                ['3', 'consolidating', '6b001aecfbf36b00518078e5'],
            ],
        );
    });

    it('recognizes theory specialization single problems, infers topics from question preview, and avoids duplicate original question', () => {
        // 识别 G3T / GPY2T 题号前缀的 GESP 级别与语言轨道
        const cppSpecSingle = {
            pid: 'G3T02-Q005',
            title: '补码表示范围（2025年6月认证·第6题）',
            tag: ['数制表示与计算机编码'],
            config: "type: objective\nanswers:\n  '1': ['B', 2]\n",
            content: '在一个特定的计算机系统中，假如 unsigned int 类型需要占用 2 个字节的存储空间，则最大值为？',
        };
        const pySpecSingle = {
            pid: 'GPY2T01-Q001',
            title: '流程图基本符号',
            tag: ['计算机基础与流程图'],
            config: "type: objective\nanswers:\n  '1': ['A', 2]\n",
        };
        const bigPaper = {
            pid: 'G3T02-PAPER',
            config: "type: objective\nanswers:\n  '1': ['A', 2]\n  '2': ['B', 2]\n",
        };
        const tempHwq = {
            pid: 'hwq1402q2',
            config: "type: objective\nanswers:\n  '1': ['A', 2]\n",
        };

        assert.deepEqual(extractProblemMeta(cppSpecSingle).gespLevels, ['3']);
        assert.equal(inferProblemLanguageTrack(cppSpecSingle), 'cpp');
        assert.deepEqual(extractProblemMeta(pySpecSingle).gespLevels, ['2']);
        assert.equal(inferProblemLanguageTrack(pySpecSingle), 'python');

        assert.deepEqual(isCleanTheorySingleProblem(cppSpecSingle), { ok: true, isStandardSpec: true, answerCount: 1 });
        assert.equal(isCleanTheorySingleProblem(bigPaper).ok, false);
        assert.equal(isCleanTheorySingleProblem(tempHwq).ok, false);

        // 综合真题卷小题题干反推理论专项考点
        assert.ok(inferTheoryTopicHintsFromQuestion('计算机中的 2 KB 等于多少 bit（）').includes('数制表示与计算机编码'));
        assert.ok(inferTheoryTopicHintsFromQuestion('下面关于按位异或运算符 ^ 的说法正确的是').includes('位运算与位掩码'));
        assert.ok(inferTheoryTopicHintsFromQuestion('下列哪种排序算法是稳定的？').includes('排序算法与稳定性'));

        // 原题题干防重：避免把同一道真题单题推回给原题本身
        assert.equal(
            isSameObjectiveQuestionText('第6题 在一个特定的计算机系统中，假如 unsigned int 类型需要占用 2 个字节的存储空间', cppSpecSingle),
            true,
        );
        assert.equal(
            isSameObjectiveQuestionText('计算机中的 2 KB 等于多少 bit（）', cppSpecSingle),
            false,
        );
    });

    it('parses Scratch JSON-string objective config and extracts sub-question mistakes accurately (regression #229)', () => {
        const compactJsonCfg = '{"type":"objective","answers":{"1":["A",2],"2":["B",2]}}';
        const spacedJsonCfg = '{"type": "objective", "answers": {"1": ["C", 2]}}';

        const parsedCompact = parseObjectiveConfig(compactJsonCfg);
        assert.equal(parsedCompact.isObjective, true);
        assert.deepEqual(Object.keys(parsedCompact.answers), ['1', '2']);

        const parsedSpaced = parseObjectiveConfig(spacedJsonCfg);
        assert.equal(parsedSpaced.isObjective, true);
        assert.deepEqual(parsedSpaced.answers['1'], ['C', 2]);

        const scratchObjProblem = {
            pid: 'GSC1T01-Q001',
            title: '2025年3月 GESP Scratch 一级理论真题',
            tag: ['Scratch', 'GESP一级', '单选题'],
            config: compactJsonCfg,
            content: [
                '1. 在 Scratch 中，点击绿旗积木属于哪一类积木？（ ）',
                '{{ select(1) }}',
                '- 事件',
                '- 运动',
                '',
                '2. 下列哪个积木可以让角色向右旋转？（ ）',
                '{{ select(2) }}',
                '- 左转15度',
                '- 右转15度',
            ].join('\n'),
        };
        assert.equal(isObjectiveProblem(scratchObjProblem), true);

        const rdoc = {
            status: STATUS.STATUS_WRONG_ANSWER,
            lang: '_',
            code: "'1': A\n'2': A\n",
            testCases: [
                { id: 1, status: STATUS.STATUS_ACCEPTED, message: 'Correct' },
                { id: 2, status: STATUS.STATUS_WRONG_ANSWER, message: 'Wrong Answer' },
            ],
        };
        const extracted = extractObjectiveMistakes(scratchObjProblem, rdoc);
        assert.equal(extracted.isObjective, true);
        assert.deepEqual(extracted.correctKeys, ['1']);
        assert.equal(extracted.wrongItems.length, 1);
        assert.equal(extracted.wrongItems[0].answerKey, '2');
        assert.equal(extracted.wrongItems[0].studentAnswer, 'A');
        assert.equal(extracted.wrongItems[0].correctAnswer, 'B');
    });

    it('infers C++/Python/Scratch language tracks and matches artwork consolidation candidates without misfiltering', () => {
        const cppAlgo = { pid: 'P1001', tag: ['C++', '循环累加与最值'], difficulty: 1 };
        const pyAlgo = { pid: 'P2001', tag: ['Python', '基础循环与嵌套'], difficulty: 2 };
        const pyTurtle1 = { pid: 'PYT01', tag: ['Python', '海龟绘图', '海龟作品', '画笔与图形绘制'], difficulty: 2 };
        const pyTurtle2 = { pid: 'PYT02', tag: ['Python', '海龟绘图', '画笔与图形绘制'], difficulty: 2 };
        const scWork1 = { pid: 'SCWORK101', tag: ['Scratch', 'Scratch作品题', '画笔与图形绘制'], difficulty: 3 };
        const scWork2 = { pid: 'SCWORK102', tag: ['Scratch', 'Scratch作品题', '画笔与图形绘制'], difficulty: 3 };
        const scModuleOnly = { pid: 'P9001', tag: ['克隆机制与分身'], difficulty: 3 };
        const neutralAlgo = { pid: 'P3001', tag: ['动态规划'], difficulty: 4 };

        assert.equal(inferProblemLanguageTrack(cppAlgo), 'cpp');
        assert.equal(languageTrackLabel(inferProblemLanguageTrack(cppAlgo)), 'C++');
        assert.equal(inferProblemLanguageTrack(pyTurtle1), 'python');
        assert.equal(languageTrackLabel(inferProblemLanguageTrack(pyTurtle1)), 'Python');
        assert.equal(inferProblemLanguageTrack(scWork1), 'scratch');
        assert.equal(languageTrackLabel(inferProblemLanguageTrack(scWork1)), 'Scratch');
        assert.equal(inferProblemLanguageTrack(scModuleOnly), 'scratch');
        assert.equal(inferProblemLanguageTrack(neutralAlgo), 'neutral');
        assert.equal(languageTrackLabel('neutral'), '');

        // 作品题细粒度模块标签应优先于「Scratch作品题」「海龟绘图」等泛化标签
        assert.deepEqual(extractSpecificTopicTags(scWork1).primaryTags, ['画笔与图形绘制']);
        assert.deepEqual(extractSpecificTopicTags(pyTurtle1).primaryTags, ['画笔与图形绘制']);
        assert.equal(isArtworkOrTeachingProblem(scWork1), true);
        assert.equal(isArtworkOrTeachingProblem(pyTurtle1), true);
        assert.equal(isArtworkOrTeachingProblem(cppAlgo), false);

        // Scratch 作品巩固匹配：允许同语言 Scratch 题，拒绝 Python/C++
        assert.equal(isLanguageCompatibleCandidate('scratch', scWork2, { allowArtwork: true }), true);
        assert.equal(isLanguageCompatibleCandidate('scratch', pyTurtle2, { allowArtwork: true }), false);
        assert.equal(isLanguageCompatibleCandidate('scratch', cppAlgo, { allowArtwork: true }), false);

        // Python 海龟/教学作品巩固匹配：允许同语言 Python 海龟/作品题，不被 isArtworkOrTeachingProblem 误杀，且不混入 Scratch 或纯算法题
        assert.equal(isLanguageCompatibleCandidate('python', pyTurtle2, { allowArtwork: true }), true);
        assert.equal(isLanguageCompatibleCandidate('python', scWork2, { allowArtwork: true }), false);
        assert.equal(isLanguageCompatibleCandidate('python', pyAlgo, { allowArtwork: true }), false);
        assert.equal(isLanguageCompatibleCandidate('python', cppAlgo, { allowArtwork: true }), false);

        // 普通编程题模式保持隔离：依然排除海龟/作品教学题
        assert.equal(isLanguageCompatibleCandidate('python', pyTurtle2), false);
        assert.equal(isLanguageCompatibleCandidate('python', pyAlgo), true);
        assert.equal(isLanguageCompatibleCandidate('cpp', scWork2), false);
        assert.equal(isLanguageCompatibleCandidate('cpp', pyTurtle2), false);
        // 通用/双挂共享算法题（neutral）在 Python 与 C++ 非作品题巩固推荐中均可合法命中
        assert.equal(isLanguageCompatibleCandidate('python', neutralAlgo), true);
        assert.equal(isLanguageCompatibleCandidate('cpp', neutralAlgo), true);
    });

    it('resolves dual-mounted shared problem language track by recordLang and isolates plan scopes', () => {
        // 1. inferLanguageTrackFromRecordLang 前缀识别
        assert.equal(inferLanguageTrackFromRecordLang('py.py3'), 'python');
        assert.equal(inferLanguageTrackFromRecordLang('python'), 'python');
        assert.equal(inferLanguageTrackFromRecordLang('python3'), 'python');
        assert.equal(inferLanguageTrackFromRecordLang('cc.cc14o2'), 'cpp');
        assert.equal(inferLanguageTrackFromRecordLang('cpp'), 'cpp');
        assert.equal(inferLanguageTrackFromRecordLang('c++'), 'cpp');
        assert.equal(inferLanguageTrackFromRecordLang('c'), 'cpp');
        assert.equal(inferLanguageTrackFromRecordLang('c.c11'), 'cpp');
        assert.equal(inferLanguageTrackFromRecordLang('scratch'), 'scratch');
        assert.equal(inferLanguageTrackFromRecordLang('scratch.sb3'), 'scratch');
        assert.equal(inferLanguageTrackFromRecordLang('java'), '');
        assert.equal(inferLanguageTrackFromRecordLang(''), '');
        assert.equal(inferLanguageTrackFromRecordLang(undefined), '');

        // 2. 同一共享题（neutral 以及带 C++ 标签的双挂题）按实际提交语言精准归轨
        const neutralShared = { pid: 'P5001', tag: ['循环累加', 'GESP一级'], difficulty: 1 };
        const dualTaggedCpp = { pid: 'P5002', tag: ['C++', '数组', 'GESP三级'], difficulty: 3 };
        assert.equal(resolveMistakeLanguageTrack(neutralShared, 'code', 'py.py3'), 'python');
        assert.equal(resolveMistakeLanguageTrack(neutralShared, 'code', 'cc.cc14o2'), 'cpp');
        assert.equal(resolveMistakeLanguageTrack(neutralShared, 'code', ''), 'neutral');
        assert.equal(resolveMistakeLanguageTrack(dualTaggedCpp, 'code', 'py.py3'), 'python');
        assert.equal(resolveMistakeLanguageTrack(dualTaggedCpp, 'code', 'cc.cc14o2'), 'cpp');
        assert.equal(resolveMistakeLanguageTrack(dualTaggedCpp, 'code', undefined), 'cpp');

        // 3. 客观题与作品题不受 recordLang 干扰
        const cppObjective = { pid: 'G1T01', tag: ['GESP一级', '客观题'], config: { type: 'objective' } };
        const scArtwork = { pid: 'SCWORK201', tag: ['Scratch', 'Scratch作品题'] };
        assert.equal(resolveMistakeLanguageTrack(cppObjective, 'objective', 'py.py3'), 'cpp');
        assert.equal(resolveMistakeLanguageTrack(scArtwork, 'artwork', 'cc.cc14o2'), 'scratch');

        // 4. matchesPlanMistakeScope / filterMistakesForPlan 按 lastWrongLang 隔离双挂共享题
        const sharedPid = 5002;
        const pyMistake = makeMistake({
            _id: '000000000000000000000091' as any,
            pid: sharedPid,
            kind: 'code',
            lastWrongLang: 'py.py3',
            gespLevels: ['3'],
            tagFamilies: ['array'],
        });
        const cppMistake = makeMistake({
            _id: '000000000000000000000092' as any,
            pid: sharedPid,
            kind: 'code',
            lastWrongLang: 'cc.cc14o2',
            gespLevels: ['3'],
            tagFamilies: ['array'],
        });
        const legacyNoLangMistake = makeMistake({
            _id: '000000000000000000000093' as any,
            pid: sharedPid,
            kind: 'code',
            gespLevels: ['3'],
            tagFamilies: ['array'],
        });

        const pyPlanScope = {
            language: 'python' as const,
            examTrack: 'GESP' as const,
            examLevel: '3',
            examScope: 'both' as const,
            trainingPidSet: new Set([sharedPid]),
            syllabusFamilies: new Set(['array']),
        };
        const cppPlanScope = {
            language: 'cpp' as const,
            examTrack: 'GESP' as const,
            examLevel: '3',
            examScope: 'both' as const,
            trainingPidSet: new Set([sharedPid]),
            syllabusFamilies: new Set(['array']),
        };

        assert.equal(matchesPlanMistakeScope(pyMistake, pyPlanScope), true);
        assert.equal(matchesPlanMistakeScope(pyMistake, cppPlanScope), false);
        assert.equal(matchesPlanMistakeScope(cppMistake, cppPlanScope), true);
        assert.equal(matchesPlanMistakeScope(cppMistake, pyPlanScope), false);
        assert.equal(matchesPlanMistakeScope(legacyNoLangMistake, pyPlanScope), true);
        assert.equal(matchesPlanMistakeScope(legacyNoLangMistake, cppPlanScope), true);

        const pyFiltered = filterMistakesForPlan([pyMistake, cppMistake], pyPlanScope);
        const cppFiltered = filterMistakesForPlan([pyMistake, cppMistake], cppPlanScope);
        assert.deepEqual(pyFiltered.map((d) => d.lastWrongLang), ['py.py3']);
        assert.deepEqual(cppFiltered.map((d) => d.lastWrongLang), ['cc.cc14o2']);
    });
});

describe('study mistake notifications (site + wechat)', () => {
    it('resolves deduplicated group owners/maintainers and skips ungrouped students or self', () => {
        const groups = [
            { name: '秋季班 · 韩老师', uids: [48, 49], owner: 3, maintainers: [5, 48] },
            { name: '冲刺提高班', uids: [48, 50], owner: 5, maintainers: [8] },
            { name: '其他班级', uids: [99], owner: 12, maintainers: [13] },
        ];
        const hit = resolveStudentGroupTeachers(groups, 48);
        assert.deepEqual(hit.teacherUids, [3, 5, 8]);
        assert.equal(hit.className, '秋季班 · 韩老师');

        const ungrouped = resolveStudentGroupTeachers(groups, 777);
        assert.deepEqual(ungrouped.teacherUids, []);
        assert.equal(ungrouped.className, '错题巩固');
    });

    it('builds domain-aware site URLs, wechat enter URLs, and clean problem labels', () => {
        assert.equal(buildStudyDomainPath('system', '/study/mistakes/abc?uid=48'), '/study/mistakes/abc?uid=48');
        assert.equal(buildStudyDomainPath('haohao', '/study/mistakes/abc'), '/d/haohao/study/mistakes/abc');
        assert.equal(
            buildWechatStudyEnterUrl('system', '/study/mistakes/abc?uid=48'),
            'https://mahao.anosm.com/wechat/enter?next=%2Fstudy%2Fmistakes%2Fabc%3Fuid%3D48',
        );
        assert.equal(
            formatStudyProblemLabel({
                pid: 4062,
                problemSlug: 'P4062',
                problemTitle: '寻找倍数',
            }),
            'P4062 · 寻找倍数',
        );
        assert.equal(
            formatStudyProblemLabel({
                pid: 4450,
                problemSlug: 'hwpaper1234567890abcdef',
                problemTitle: 'GESP三级理论专项卷',
                questionNumber: 3,
                subKey: '3',
            }),
            'GESP三级理论专项卷（第 3 题）',
        );
    });

    it('builds all 5 closed-loop site + wechat payloads with self-skip and batch merging', () => {
        const now = new Date('2026-12-03T10:30:00Z');

        const pending = buildPendingReviewNotifications({
            domainId: 'system',
            studentUid: 48,
            studentName: '丁立睿',
            teacherUids: [3, 5, 48, 3],
            className: '秋季班',
            mistakeId: 'm1',
            problemLabel: 'P4062 · 寻找倍数',
            consolidationLabel: 'P1104 · 计算书费',
            now,
        });
        assert.equal(pending.site?.from, 48);
        assert.deepEqual(pending.site?.to, [3, 5]);
        assert.equal(pending.site?.body.url, '/study/mistakes/m1?uid=48');
        assert.equal(pending.wechat.length, 2);
        assert.equal(pending.wechat[0].kind, 'submit');
        assert.equal(pending.wechat[0].uid, 3);
        assert.equal(pending.wechat[0].thing5, '丁立睿');
        assert.equal(pending.wechat[0].thing1, '错题巩固待验收');

        const confirmed = buildVerifyResultNotifications({
            domainId: 'system',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 48,
            studentName: '丁立睿',
            className: '秋季班',
            mistakeId: 'm1',
            problemLabel: 'P4062 · 寻找倍数',
            decision: 'confirm',
            note: '思路清晰',
        });
        assert.equal(confirmed.site?.from, 3);
        assert.deepEqual(confirmed.site?.to, [48]);
        assert.ok(confirmed.site?.body.message.includes('已掌握'));
        assert.equal(confirmed.wechat[0].kind, 'review');
        assert.ok(confirmed.wechat[0].thing7?.startsWith('【通过】'));

        const rejected = buildVerifyResultNotifications({
            domainId: 'system',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 48,
            studentName: '丁立睿',
            className: '秋季班',
            mistakeId: 'm1',
            problemLabel: 'P4062 · 寻找倍数',
            decision: 'reject',
        });
        assert.ok(rejected.site?.body.message.includes('打回至「待巩固」'));
        assert.ok(rejected.wechat[0].thing7?.startsWith('【需订正】'));

        const selfAction = buildVerifyResultNotifications({
            domainId: 'system',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 3,
            studentName: '韩老师',
            className: '秋季班',
            mistakeId: 'm1',
            problemLabel: 'P4062 · 寻找倍数',
            decision: 'confirm',
        });
        assert.equal(selfAction.site, null);
        assert.equal(selfAction.wechat.length, 0);

        const batch = buildBatchVerifyNotifications({
            domainId: 'system',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 48,
            studentName: '丁立睿',
            className: '秋季班',
            count: 5,
            firstMistakeId: 'm1',
            sampleProblemLabel: 'GESP三级理论专项卷',
            decision: 'confirm',
        });
        assert.equal(batch.site?.body.url, '/study/mistakes');
        assert.equal(batch.site?.body.params[1], '5');
        assert.equal(batch.wechat.length, 1);
        assert.equal(batch.wechat[0].kind, 'review');

        const assigned = buildCustomConsolidationNotifications({
            domainId: 'system',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 48,
            studentName: '丁立睿',
            className: '秋季班',
            mistakeId: 'm1',
            problemLabel: 'P4062 · 寻找倍数',
            assignedLabels: ['P1001', 'P1002'],
            now,
        });
        assert.equal(assigned.site?.body.params[2], 'P1001、P1002');
        assert.equal(assigned.wechat[0].kind, 'assigned');
        assert.equal(assigned.wechat[0].thing2, '韩老师');

        const noted = buildTeacherNoteNotifications({
            domainId: 'system',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 48,
            studentName: '丁立睿',
            mistakeId: 'm1',
            problemLabel: 'P4062 · 寻找倍数',
            noteContent: '注意循环边界 i <= n 不要写成 i < n',
            now,
        });
        assert.equal(noted.wechat[0].kind, 'qa');
        assert.equal(noted.wechat[0].thing6, '丁立睿');
        assert.ok(noted.site?.body.params[2].includes('循环边界'));
    });
});

describe('mistake source resolution & unified capture rules', () => {
    const fakeObjId = (hex: string) => ({ toHexString: () => hex, toString: () => hex });

    it('exposes classroom label in MISTAKE_SOURCE_LABELS', () => {
        assert.equal(MISTAKE_SOURCE_LABELS.classroom, '课堂练习');
    });

    it('resolves classroom, homework, contest, and auto_fail accurately', () => {
        assert.equal(
            resolveRecordMistakeSource({ submissionOrigin: 'classroom' }),
            'classroom',
        );
        assert.equal(
            resolveRecordMistakeSource({
                submissionClassroomId: fakeObjId('675000000000000000000001'),
                contest: fakeObjId('675000000000000000000002'),
            }),
            'classroom',
        );
        // 作业记录携带 contest ObjectId 时必须归为 homework 而非 contest
        assert.equal(
            resolveRecordMistakeSource({
                submissionOrigin: 'homework',
                contest: fakeObjId('675000000000000000000003'),
            }),
            'homework',
        );
        assert.equal(
            resolveRecordMistakeSource({
                contest: fakeObjId('675000000000000000000004'),
            }),
            'contest',
        );
        // 虚拟比赛 ID（0000...）归为 auto_fail
        assert.equal(isVirtualContestId(fakeObjId('000000000000000000000000')), true);
        assert.equal(
            resolveRecordMistakeSource({
                contest: fakeObjId('000000000000000000000000'),
            }),
            'auto_fail',
        );
        assert.equal(resolveRecordMistakeSource({}), 'auto_fail');
    });

    it('classifies strict exam sources and preserves source priority', () => {
        assert.equal(isStrictExamSource('homework'), true);
        assert.equal(isStrictExamSource('contest'), true);
        assert.equal(isStrictExamSource('classroom'), false);
        assert.equal(isStrictExamSource('auto_fail'), false);
        assert.equal(isStrictExamSource('manual'), false);

        assert.equal(pickHigherPriorityMistakeSource('auto_fail', 'classroom'), 'classroom');
        assert.equal(pickHigherPriorityMistakeSource('classroom', 'contest'), 'contest');
        assert.equal(pickHigherPriorityMistakeSource('contest', 'homework'), 'homework');
        // homework 不可被 contest / classroom / auto_fail 降级覆盖
        assert.equal(pickHigherPriorityMistakeSource('homework', 'contest'), 'homework');
        assert.equal(pickHigherPriorityMistakeSource('homework', 'classroom'), 'homework');
        assert.equal(pickHigherPriorityMistakeSource('homework', 'auto_fail'), 'homework');
        assert.equal(pickHigherPriorityMistakeSource('manual', 'auto_fail'), 'manual');
    });

    it('matches backfill code capture policy with real-time rules', () => {
        // 已 AC 且失败 1~3 次（日常/课堂/作业）→ 不收录
        assert.equal(
            shouldBackfillCodeMistake({ hasAc: true, noiseFreeFailCount: 1, strictExamFailCount: 0 }),
            false,
        );
        assert.equal(
            shouldBackfillCodeMistake({ hasAc: true, noiseFreeFailCount: 3, strictExamFailCount: 0 }),
            false,
        );
        // 已 AC 但失败 ≥ 4 次 → 收录
        assert.equal(
            shouldBackfillCodeMistake({ hasAc: true, noiseFreeFailCount: 4, strictExamFailCount: 0 }),
            true,
        );
        // 未 AC 且失败 1 次 → 收录
        assert.equal(
            shouldBackfillCodeMistake({ hasAc: false, noiseFreeFailCount: 1, strictExamFailCount: 0 }),
            true,
        );
        // 比赛失败 1 次（即使后续已 AC）→ 收录
        assert.equal(
            shouldBackfillCodeMistake({ hasAc: true, noiseFreeFailCount: 1, strictExamFailCount: 1 }),
            true,
        );
        // 无任何有效失败 → 不收录
        assert.equal(
            shouldBackfillCodeMistake({ hasAc: false, noiseFreeFailCount: 0, strictExamFailCount: 0 }),
            false,
        );
    });

    it('cleans up unannotated auto_fail/classroom/homework mistakes with <4 failures on AC', () => {
        const base = makeMistake({ source: 'auto_fail', wrongCount: 1, relapseCount: 0 });
        assert.equal(shouldCleanupSingleFailOnAc(base), true);
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'classroom', wrongCount: 2, relapseCount: 0 })), true);
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'homework', wrongCount: 3, relapseCount: 0 })), true);

        // 失败 ≥ 4 次不清理
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'auto_fail', wrongCount: 4 })), false);
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'homework', wrongCount: 4 })), false);
        // 复发过不清理
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'classroom', wrongCount: 1, relapseCount: 1 })), false);
        // 有学生批注或老师批注不清理
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'auto_fail', wrongCount: 1, studentNote: '边界写错了' })), false);
        assert.equal(
            shouldCleanupSingleFailOnAc(
                makeMistake({
                    source: 'classroom',
                    wrongCount: 1,
                    teacherNotes: [{ uid: 3, content: '注意特判', createdAt: new Date() }],
                }),
            ),
            false,
        );
        // 教师手动指定巩固题不清理
        assert.equal(
            shouldCleanupSingleFailOnAc(
                makeMistake({
                    source: 'auto_fail',
                    wrongCount: 1,
                    consolidation: {
                        pids: [201],
                        assignedBy: 'teacher',
                        passedPids: [],
                        passedRids: [],
                        retryCount: 0,
                    },
                }),
            ),
            false,
        );
        // 比赛、手动收录不清理
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'contest', wrongCount: 1 })), false);
        assert.equal(shouldCleanupSingleFailOnAc(makeMistake({ source: 'manual', wrongCount: 1 })), false);
    });

    it('skips blank objective answers in daily/classroom practice while keeping them in homework/contest', () => {
        // 实际选错的答案在所有场景下均错 1 次即收录
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: 'B' }, 'auto_fail'), true);
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: 'B' }, 'classroom'), true);
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: 'B' }, 'homework'), true);
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: 'B' }, 'contest'), true);

        // 空白未答：日常/课堂不收录，作业/比赛照常收录
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: '' }, 'auto_fail'), false);
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: '   ' }, 'classroom'), false);
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: '' }, 'homework'), true);
        assert.equal(shouldCaptureObjectiveWrongItem({ studentAnswer: '' }, 'contest'), true);
    });

    it('does not falsely match C++/Dev-C++/g++ as increment operator in inferTheoryTopicHintsFromQuestion', () => {
        assert.deepEqual(
            inferTheoryTopicHintsFromQuestion('第 14 题 以下 C++ 代码中存在几处错误（ ）。 代码片段'),
            [],
        );
        assert.deepEqual(
            inferTheoryTopicHintsFromQuestion('关于 g++ 编译器说法正确的是'),
            ['计算机基础与流程图', '计算机基础与开发环境'],
        );
        // 真正的自增运算符（如 i++ 或 ++i）仍正常命中
        assert.ok(
            inferTheoryTopicHintsFromQuestion('执行 i++ 后变量的值为').includes('运算符与表达式'),
        );
        // 兼容无连字符的 G3T01Q001 与带连字符的 G3T01-Q001
        assert.equal(
            isCleanTheorySingleProblem({
                pid: 'G3T01Q001',
                config: "type: objective\nanswers:\n  '1': ['D', 2]\n",
            }).isStandardSpec,
            true,
        );
        assert.equal(
            isCleanTheorySingleProblem({
                pid: 'G3T01-Q001',
                config: "type: objective\nanswers:\n  '1': ['D', 2]\n",
            }).isStandardSpec,
            true,
        );
    });
});

describe('parseBackfillDateRange', () => {
    it('parses explicit YYYY-MM-DD range using UTC+8 natural day boundaries', () => {
        const res = parseBackfillDateRange({
            fromDate: '2026-11-01',
            toDate: '2026-11-30',
            nowMs: Date.parse('2026-12-04T09:00:00Z'),
        });
        assert.deepEqual(res, {
            startMs: Date.parse('2026-10-31T16:00:00.000Z'),
            endMs: Date.parse('2026-11-30T15:59:59.999Z'),
            fromLabel: '2026-11-01',
            toLabel: '2026-11-30',
        });

        // 单日区间与闰年 2 月 29 日均应合法
        const leapDay = parseBackfillDateRange({
            fromDate: '2024-02-29',
            toDate: '2024-02-29',
        });
        assert.deepEqual(leapDay, {
            startMs: Date.parse('2024-02-28T16:00:00.000Z'),
            endMs: Date.parse('2024-02-29T15:59:59.999Z'),
            fromLabel: '2024-02-29',
            toLabel: '2024-02-29',
        });
    });

    it('defaults missing end date to today (UTC+8) and missing start date to toDate - 30 days', () => {
        // UTC 2026-12-03T16:30:00Z 对应北京时间 2026-12-04 00:30:00（跨日边界）
        const nowMs = Date.parse('2026-12-03T16:30:00.000Z');
        const onlyFrom = parseBackfillDateRange({
            fromDate: '2026-12-01',
            nowMs,
        });
        assert.deepEqual(onlyFrom, {
            startMs: Date.parse('2026-11-30T16:00:00.000Z'),
            endMs: Date.parse('2026-12-04T15:59:59.999Z'),
            fromLabel: '2026-12-01',
            toLabel: '2026-12-04',
        });

        const onlyTo = parseBackfillDateRange({
            toDate: '2026-12-04',
            nowMs,
        });
        assert.deepEqual(onlyTo, {
            startMs: Date.parse('2026-11-03T16:00:00.000Z'),
            endMs: Date.parse('2026-12-04T15:59:59.999Z'),
            fromLabel: '2026-11-04',
            toLabel: '2026-12-04',
        });
    });

    it('supports positive integer days shortcut (1~3650) with UTC+8 midnight startMs and nowMs endMs', () => {
        const nowMs = Date.parse('2026-12-04T09:05:00.000Z'); // 2026-12-04 17:05:00+08:00
        assert.deepEqual(parseBackfillDateRange({ days: 7, nowMs }), {
            startMs: Date.parse('2026-11-26T16:00:00.000Z'),
            endMs: nowMs,
            fromLabel: '2026-11-27',
            toLabel: '2026-12-04',
        });
        assert.deepEqual(parseBackfillDateRange({ days: '30', nowMs }), {
            startMs: Date.parse('2026-11-03T16:00:00.000Z'),
            endMs: nowMs,
            fromLabel: '2026-11-04',
            toLabel: '2026-12-04',
        });
        assert.ok(parseBackfillDateRange({ days: 1, nowMs }));
        assert.ok(parseBackfillDateRange({ days: 3650, nowMs }));
    });

    it('returns null on invalid calendar dates, inverted range, invalid days, or empty input', () => {
        const nowMs = Date.parse('2026-12-04T09:00:00.000Z');
        // 非法日历日
        assert.equal(parseBackfillDateRange({ fromDate: '2026-02-30', toDate: '2026-03-01', nowMs }), null);
        assert.equal(parseBackfillDateRange({ fromDate: '2026-02-29', toDate: '2026-03-01', nowMs }), null);
        assert.equal(parseBackfillDateRange({ fromDate: '2026-13-01', toDate: '2026-12-01', nowMs }), null);
        assert.equal(parseBackfillDateRange({ fromDate: '2026/11/01', toDate: '2026-11-30', nowMs }), null);
        // 起止倒挂
        assert.equal(parseBackfillDateRange({ fromDate: '2026-12-05', toDate: '2026-12-01', nowMs }), null);
        // 仅传未来起始日（大于今天）导致 startMs > endMs
        assert.equal(parseBackfillDateRange({ fromDate: '2026-12-10', nowMs }), null);
        // 非法 days
        assert.equal(parseBackfillDateRange({ days: 0, nowMs }), null);
        assert.equal(parseBackfillDateRange({ days: -7, nowMs }), null);
        assert.equal(parseBackfillDateRange({ days: 3651, nowMs }), null);
        assert.equal(parseBackfillDateRange({ days: '30.5', nowMs }), null);
        assert.equal(parseBackfillDateRange({ days: 'abc', nowMs }), null);
        // 均未传
        assert.equal(parseBackfillDateRange({ nowMs }), null);
    });
});

describe('formatObjectiveStemMarkdown & mistake detail markdown rendering', () => {
    it('strips interactive objective markers, resolves file:// attachments, and preserves fenced code blocks', () => {
        const raw = [
            '### 第 1 题',
            '',
            '观察下图并填空：值为 {{ input(1-1) }}。',
            '![示意图](file://fig%201.png?v=2) ![未知图](file://missing.png)',
            '',
            '```cpp',
            '// {{ select(1) }} and file://fig%201.png should stay untouched',
            'int x = 1;',
            '```',
            '',
            '{{ select(1) }}',
            '- A. 1',
            '- B. 2',
            '{{ multiselect(2-1)[A,B] }}',
        ].join('\n');

        const cleaned = formatObjectiveStemMarkdown(raw, {
            fileBaseUrl: '/d/test/p/P1001/file/',
            additionalFileNames: ['fig 1.png'],
        });

        assert.ok(cleaned.includes('值为 ______。'));
        assert.ok(cleaned.includes('![示意图](/d/test/p/P1001/file/fig%201.png?v=2)'));
        assert.ok(cleaned.includes('![未知图](file://missing.png)'));
        assert.ok(cleaned.includes('// {{ select(1) }} and file://fig%201.png should stay untouched'));
        assert.ok(!cleaned.includes('\n{{ select(1) }}'));
        assert.ok(!cleaned.includes('{{ multiselect(2-1)[A,B] }}'));
        assert.ok(cleaned.includes('- A. 1\n- B. 2'));
    });

    it('renders homework reviews, teacher notes, and objective stems as richmedia Markdown in mistake detail template', () => {
        const tpl = fs.readFileSync(
            path.join(__dirname, 'templates/dtoj_study_mistake_detail.html'),
            'utf8',
        );
        assert.match(tpl, /\/static\/scratchblocks\/solution\.js/);
        assert.match(
            tpl,
            /class="study-md richmedia study-note-item__md" data-scratch-feedback>\{\{\s*\(rev\.feedback or ''\)\s*\|\s*markdown\s*\|\s*safe\s*\}\}/,
        );
        assert.match(
            tpl,
            /class="study-md richmedia study-note-item__md" data-scratch-feedback>\{\{\s*\(note\.content or ''\)\s*\|\s*markdown\s*\|\s*safe\s*\}\}/,
        );
        assert.match(
            tpl,
            /class="study-objective-stem study-md richmedia" data-scratch-feedback>\{\{[\s\S]*detail\.objectiveDetail\.markdown[\s\S]*\|\s*markdown\s*\|\s*safe\s*\}\}/,
        );
    });

    it('marks manual-collected AC objective answers as neutral instead of wrong', () => {
        assert.deepEqual(
            resolveObjectiveAnswerComparison({
                studentAnswer: 'A',
                correctAnswer: 'A',
                source: 'manual',
                wrongRecordStatus: STATUS.STATUS_ACCEPTED,
                hasRecordedWrongAnswer: false,
            }),
            { studentAnswer: 'A', correctAnswer: 'A', hasWrongAnswer: false },
        );
        assert.deepEqual(
            resolveObjectiveAnswerComparison({
                studentAnswer: 'B',
                correctAnswer: 'A',
                source: 'auto_fail',
                wrongRecordStatus: STATUS.STATUS_WRONG_ANSWER,
                hasRecordedWrongAnswer: true,
            }),
            { studentAnswer: 'B', correctAnswer: 'A', hasWrongAnswer: true },
        );
        assert.deepEqual(
            resolveObjectiveAnswerComparison({
                studentAnswer: '',
                correctAnswer: 'A',
                source: 'auto_fail',
                wrongRecordStatus: STATUS.STATUS_WRONG_ANSWER,
                hasRecordedWrongAnswer: false,
            }),
            { studentAnswer: '', correctAnswer: 'A', hasWrongAnswer: true },
        );
        assert.deepEqual(
            resolveObjectiveAnswerComparison({
                studentAnswer: '',
                correctAnswer: 'A',
                source: 'manual',
                wrongRecordStatus: undefined,
                hasRecordedWrongAnswer: false,
            }),
            { studentAnswer: '', correctAnswer: 'A', hasWrongAnswer: false },
        );
    });

    it('persists teacher workbench return filters in localStorage for cross-tab navigation', () => {
        const shellTpl = fs.readFileSync(
            path.join(__dirname, 'templates/partials/study_shell.html'),
            'utf8',
        );
        assert.match(shellTpl, /localStorage\.setItem\(storageKey,\s*serialized\)/);
        assert.match(shellTpl, /sessionStorage\.getItem\(storageKey\)\s*\|\|\s*localStorage\.getItem\(storageKey\)/);
    });

    it('preserves group/tab/search filters on teacher workbench verify and reject forms', () => {
        const teacherTpl = fs.readFileSync(
            path.join(__dirname, 'templates/dtoj_study_teacher.html'),
            'utf8',
        );
        const matches = teacherTpl.match(/<input type="hidden" name="redirect" value="\{\{ teacherUrl \}\}\?tab=\{\{ curTab \}\}\{\{ filterParams \}\}">/g) || [];
        assert.equal(matches.length, 4);
    });
});
