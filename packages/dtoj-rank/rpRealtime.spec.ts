import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    applyLogSoftTail,
    buildIneligibleProblemRpPrediction,
    buildRecordRpBadge,
    calcArtworkEntryRaw,
    calcCombinedProblemRaw,
    calcCombinedProblemRp,
    calcCombinedProblemStrengthRp,
    calcEffectiveRawFromBuckets,
    calcJoycodeStrengthRp,
    calcProblemEntryRaw,
    calcProblemRpFromBuckets,
    calcProblemRpFromRaw,
    calcProblemStrengthRpFromEntries,
    calcProblemStrengthRpFromScores,
    canStandardProblemScoreRp,
    checkProblemRpIneligibleReason,
    createUserProblemRpPredictor,
    formatRpChange,
    getObjectiveMaxRaw,
    getProblemWeight,
    isChallengePartialEligibleProblem,
    isLowTierStrengthProblem,
    parseObjectiveQuestionCount,
    predictProblemPassRp,
    ProblemRpEntry,
    resolveJoycodeBaseline,
    resolveProblemRpBucket,
    resolveProblemRpLane,
    roundRpChange,
    sumRpInfo,
} from 'hydrooj/src/lib/rpMath';
import { parseConfig } from 'hydrooj/src/lib/testdataConfig';
import { buildRankHallOfFame, normalizeLangGroup } from './hallOfFame';

describe('realtime RP helpers', () => {
    it('preserves the real paper maximum in the public configuration summary', async () => {
        const config = await parseConfig([
            'type: objective',
            'answers:',
            ...Array.from({ length: 25 }, (_, i) => `  '${i + 1}': ['A', 2]`),
        ].join('\n'), []);
        assert.equal(config.count, 25);
        assert.equal(config.objectiveTotalScore, 50);
        assert.equal('answers' in config, false);
        assert.equal(calcProblemEntryRaw({ docId: 252, config }, 50), 1.5);
        assert.equal(calcProblemEntryRaw({ docId: 252, config }, 28), 0);
    });

    it('computes problem RP weight and log-capped score consistently', () => {
        assert.equal(getProblemWeight({ difficulty: 5, nSubmit: 100, nAccept: 50 }), 0.05);
        assert.equal(calcProblemRpFromRaw(0), 0);
        assert.equal(calcProblemRpFromRaw(-10), 0);
        assert.equal(calcProblemRpFromRaw(0.5), 0.5);
        assert.equal(calcProblemRpFromRaw(1), 1);
        assert.equal(calcProblemRpFromRaw(1.03), 1.03);
        assert.equal(calcProblemRpFromRaw(1.5), 1.5);
        assert.equal(calcProblemRpFromRaw(2), 2);
        assert.equal(calcProblemRpFromRaw(100), 100);
        assert.equal(calcProblemRpFromRaw(174), 174);
        const raw = 300;
        const expected = Math.log(raw) / Math.log(1.03);
        assert.ok(Math.abs(calcProblemRpFromRaw(raw) - expected) < 1e-12);
    });

    it('sums rpInfo parts safely, applies Joycode soft cap, and clamps below zero', () => {
        // joycode <= 4 时 1:1 计入
        assert.equal(sumRpInfo({ problem: 58.7, joycode: 1.3, contest: 0 }), 60);
        assert.equal(calcJoycodeStrengthRp(0), 0);
        assert.equal(calcJoycodeStrengthRp(4), 4);
        // joycode > 4 时柔和折算且严格封顶 12
        const jc22 = calcJoycodeStrengthRp(22.2);
        assert.ok(jc22 > 11 && jc22 < 11.4);
        assert.ok(calcJoycodeStrengthRp(199.5) < 12 && calcJoycodeStrengthRp(199.5) > 11.99);
        assert.ok(Math.abs(sumRpInfo({ problem: 14.3, joycode: 22.2, contest: 0 }) - (14.3 + jc22)) < 1e-12);
        assert.equal(sumRpInfo({ problem: 5, delta: -10 }), 0);
        assert.equal(sumRpInfo(null), 0);
    });

    it('resolves Joycode historical baseline across empty, transition, and mature histories', () => {
        const t0 = Date.UTC(2026, 10, 20, 0, 0, 0);
        const t1 = Date.UTC(2026, 10, 25, 0, 0, 0);
        const t2 = Date.UTC(2026, 10, 28, 0, 0, 0);
        const history = [
            { recordedAt: new Date(t1), rp: 3.4 },
            { recordedAt: new Date(t2), rp: 5.2 },
        ];
        assert.equal(resolveJoycodeBaseline([], t0, 3.4), 3.4);
        assert.equal(resolveJoycodeBaseline(history, t0, 5.2), 3.4);
        assert.equal(resolveJoycodeBaseline(history, t1 + 3600_000, 5.2), 3.4);
        assert.equal(resolveJoycodeBaseline(history, t2, 5.2), 5.2);
    });

    it('rounds and formats RP changes to 1 decimal place without -0', () => {
        assert.equal(roundRpChange(1.44), 1.4);
        assert.equal(roundRpChange(-0.04), 0);
        assert.equal(Object.is(roundRpChange(-0.04), -0), false);
        assert.equal(formatRpChange(1.44), '+1.4');
        assert.equal(formatRpChange(5.0), '+5');
        assert.equal(formatRpChange(-0.84), '-0.8');
        assert.equal(formatRpChange(0), '0');
    });

    it('merges approved Scratch artworks with standard problem scores without double counting', () => {
        const pmap = new Map<number, ProblemRpEntry>([
            [101, { docId: 101, owner: 1, difficulty: 1, nAccept: 0, hidden: false }], // Scratch 启蒙 (+0.6)
            [102, { docId: 102, owner: 1, difficulty: 4, nAccept: 0, hidden: false }], // Scratch 进阶 (+4)
            [103, { docId: 103, owner: 2, difficulty: 5, nAccept: 0, hidden: false }], // 自出题，不计分
            [104, { docId: 104, owner: 1, difficulty: 3, nAccept: 10, hidden: false }], // 标准题 60 分 + Scratch 通过 -> 取 100 (+3)
            [105, { docId: 105, owner: 1, difficulty: 2, nAccept: 0, hidden: true }], // 隐藏题，不计分
            [106, { docId: 106, owner: 1, difficulty: 5, nAccept: 5, hidden: false }], // 普通标准题 100 分 (+5)
        ]);
        const standardScores = new Map<number, number>([
            [104, 60],
            [106, 100],
        ]);
        const approvedScratch = new Set<number>([101, 102, 103, 104, 105]);
        const raw = calcCombinedProblemRaw(2, standardScores, approvedScratch, pmap);
        // 101(+0.6) + 102(+4) + 104(+3) + 106(+5) = 12.6
        assert.ok(Math.abs(raw - 12.6) < 1e-12);
    });

    it('parses objective question count from object, JSON string, and YAML string', () => {
        const makeJsonConfig = (n: number) => JSON.stringify({
            type: 'objective',
            answers: Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), ['A', 2]])),
        });
        const makeYamlConfig = (n: number, quote: '' | "'" | '"' = "'") => [
            'type: objective',
            'answers:',
            ...Array.from({ length: n }, (_, i) => `  ${quote}${i + 1}${quote}:\n    - A\n    - 2`),
            'subtasks:',
            '  - score: 100',
        ].join('\n');

        for (const count of [1, 5, 15, 25, 35]) {
            assert.equal(parseObjectiveQuestionCount(makeJsonConfig(count)), count);
            assert.equal(parseObjectiveQuestionCount(makeYamlConfig(count, "'")), count);
            assert.equal(parseObjectiveQuestionCount(makeYamlConfig(count, '"')), count);
            assert.equal(parseObjectiveQuestionCount(makeYamlConfig(count, '')), count);
            assert.equal(parseObjectiveQuestionCount(JSON.parse(makeJsonConfig(count))), count);
        }

        assert.equal(parseObjectiveQuestionCount('type: objective\nanswers: {}\n'), 0);
        assert.equal(parseObjectiveQuestionCount({ type: 'objective' }), 0);
        assert.equal(parseObjectiveQuestionCount(null), null);
        assert.equal(parseObjectiveQuestionCount(undefined), null);
        assert.equal(parseObjectiveQuestionCount(''), null);
        assert.equal(parseObjectiveQuestionCount('type: default\ntime: 1000ms\n'), null);
        assert.equal(parseObjectiveQuestionCount('{"type":"default","time":"1000ms"}'), null);
        assert.equal(parseObjectiveQuestionCount({ type: 'default' }), null);
    });

    it('maps objective question count to 5-tier max raw caps', () => {
        assert.equal(getObjectiveMaxRaw(0), 0);
        assert.equal(getObjectiveMaxRaw(-3), 0);
        assert.equal(getObjectiveMaxRaw(1), 0);
        assert.equal(getObjectiveMaxRaw(2), 0.5);
        assert.equal(getObjectiveMaxRaw(10), 0.5);
        assert.equal(getObjectiveMaxRaw(11), 1.0);
        assert.equal(getObjectiveMaxRaw(20), 1.0);
        assert.equal(getObjectiveMaxRaw(21), 1.5);
        assert.equal(getObjectiveMaxRaw(30), 1.5);
        assert.equal(getObjectiveMaxRaw(31), 2.0);
        assert.equal(getObjectiveMaxRaw(50), 2.0);
    });

    it('calculates single-entry raw for 1-question and multi-question objective problems', () => {
        const oneQuestion: ProblemRpEntry = {
            docId: 201,
            difficulty: 5,
            nAccept: 10,
            config: '{"type":"objective","answers":{"1":["A",2]}}',
        };
        assert.equal(calcProblemEntryRaw(oneQuestion, 0), 0);
        assert.equal(calcProblemEntryRaw(oneQuestion, 2), 0);
        assert.equal(calcProblemEntryRaw(oneQuestion, 100), 0);

        // 20 题试卷每题 2 分，总分 40 分（模拟真实客观卷）
        const paper20Total40: ProblemRpEntry = {
            docId: 204,
            difficulty: 3,
            nAccept: 10,
            config: JSON.stringify({
                type: 'objective',
                answers: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i + 1), ['A', 2]])),
            }),
        };
        assert.equal(calcProblemEntryRaw(paper20Total40, 22), 0); // 55% < 60%
        assert.ok(Math.abs(calcProblemEntryRaw(paper20Total40, 24) - 0.6) < 1e-12); // 60% * 1.0
        assert.ok(Math.abs(calcProblemEntryRaw(paper20Total40, 40) - 1.0) < 1e-12); // 100% * 1.0

        // 25 题 GESP 卷每题 2 分，总分 50 分
        const paper25Total50: ProblemRpEntry = {
            docId: 202,
            difficulty: 5,
            nAccept: 10,
            config: [
                'type: objective',
                'answers:',
                ...Array.from({ length: 25 }, (_, i) => `  '${i + 1}': ['A', 2]`),
            ].join('\n'),
        };
        assert.equal(calcProblemEntryRaw(paper25Total50, 28), 0); // 56% < 60%
        assert.ok(Math.abs(calcProblemEntryRaw(paper25Total50, 30) - 0.9) < 1e-12); // 60% * 1.5
        assert.ok(Math.abs(calcProblemEntryRaw(paper25Total50, 40) - 1.2) < 1e-12); // 80% * 1.5
        assert.ok(Math.abs(calcProblemEntryRaw(paper25Total50, 50) - 1.5) < 1e-12); // 100% * 1.5

        const emptyObjective: ProblemRpEntry = {
            docId: 203,
            difficulty: 5,
            nAccept: 10,
            config: 'type: objective\n',
        };
        assert.equal(calcProblemEntryRaw(emptyObjective, 100), 0);
    });

    it('combines coding, Scratch, and objective problems cleanly in calcCombinedProblemRaw', () => {
        const makeObjectiveYaml = (n: number) => [
            'type: objective',
            'answers:',
            ...Array.from({ length: n }, (_, i) => `  ${i + 1}: ['A', 2]`),
        ].join('\n');

        const pmap = new Map<number, ProblemRpEntry>([
            [301, { docId: 301, owner: 1, difficulty: 4, nAccept: 10, hidden: false }], // 编程题 100 分 (+4)
            [302, { docId: 302, owner: 1, difficulty: 2, nAccept: 0, hidden: false }], // Scratch 作品通过 (+2)
            [303, { docId: 303, owner: 1, difficulty: 5, nAccept: 20, hidden: false, config: makeObjectiveYaml(1) }], // 1 题客观小题 (+0)
            [304, { docId: 304, owner: 1, difficulty: 5, nAccept: 20, hidden: false, config: makeObjectiveYaml(1) }], // 1 题客观小题 (+0)
            [305, { docId: 305, owner: 1, difficulty: 5, nAccept: 20, hidden: false, config: makeObjectiveYaml(15) }], // 15 题总分 30，得 24 分 (80% -> +0.8)
            [306, { docId: 306, owner: 1, difficulty: 5, nAccept: 20, hidden: false, config: makeObjectiveYaml(35) }], // 35 题总分 70，得 40 分 (57.1% -> +0)
            [307, { docId: 307, owner: 1, difficulty: 5, nAccept: 20, hidden: false, config: makeObjectiveYaml(35) }], // 35 题总分 70，得 70 分 (100% -> +2.0)
        ]);
        const standardScores = new Map<number, number>([
            [301, 100],
            [303, 2],
            [304, 1],
            [305, 24],
            [306, 40],
            [307, 70],
        ]);
        const approvedScratch = new Set<number>([302]);
        const raw = calcCombinedProblemRaw(2, standardScores, approvedScratch, pmap);
        // 4 + 2 + 0 + 0 + 0.8 + 0 + 2.0 = 8.8
        assert.ok(Math.abs(raw - 8.8) < 1e-12);
    });

    it('resolves GESP tier buckets and refined difficulty=1 base weights accurately', () => {
        // 显式 GESP 标签与章节映射
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['GESP一级'] }), 1);
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['变量与算术运算'] }), 1);
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['嵌套循环'] }), 2);
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['一维数组'] }), 3);
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['二维数组'] }), 4);
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['线段树基础'] }), 4);
        // 标题与 GESP 理论卷题号
        assert.equal(resolveProblemRpBucket({ difficulty: 2, title: 'GESP202509三级客观题' }), 3);
        assert.equal(resolveProblemRpBucket({ difficulty: 1, pid: 'G2T01PAPER' }), 2);
        // 无 GESP 标签按难度兜底（Scratch d3 归 3 桶，普通编程 d3 归 4 桶）
        assert.equal(resolveProblemRpBucket({ difficulty: 1, tag: ['Python基础'] }), 1);
        assert.equal(resolveProblemRpBucket({ difficulty: 2, tag: ['模拟'] }), 2);
        assert.equal(resolveProblemRpBucket({ difficulty: 3, tag: ['贪心'] }), 4);
        assert.equal(resolveProblemRpBucket({ difficulty: 3, pid: 'SCPROG001', tag: ['Scratch'] }), 3);
        assert.equal(resolveProblemRpBucket({ difficulty: 4, pid: 'SCPROG002', tag: ['Scratch'] }), 4);

        // 入门题（difficulty=1）按 GESP 级别细化基础分
        assert.ok(Math.abs(calcProblemEntryRaw({ difficulty: 1, tag: ['GESP一级'] }, 100) - 0.6) < 1e-12);
        assert.ok(Math.abs(calcProblemEntryRaw({ difficulty: 1, tag: ['GESP二级'] }, 100) - 0.8) < 1e-12);
        assert.ok(Math.abs(calcProblemEntryRaw({ difficulty: 1, tag: ['GESP三级'] }, 100) - 1.0) < 1e-12);
        assert.ok(Math.abs(calcProblemEntryRaw({ difficulty: 1, tag: ['GESP四级'] }, 100) - 1.2) < 1e-12);
        // 普及− 及以上仍按 2~7 计分
        assert.equal(calcProblemEntryRaw({ difficulty: 2, tag: ['GESP二级'] }, 100), 2);
        assert.equal(calcProblemEntryRaw({ difficulty: 3, tag: ['GESP五级'] }, 100), 3);
    });

    it('applies 4 independent lanes (d1/d2/obj/d3p) without cross-difficulty crowding', () => {
        // 车道分类校验
        assert.equal(resolveProblemRpLane({ difficulty: 1, tag: ['GESP一级'] }), 'd1');
        assert.equal(resolveProblemRpLane({ difficulty: 2, tag: ['GESP一级'] }), 'd2');
        assert.equal(resolveProblemRpLane({ difficulty: 3, tag: ['GESP三级'] }), 'd3p');
        assert.equal(resolveProblemRpLane({ difficulty: 5, pid: 'SCPROG009', tag: ['Scratch'] }), 'd3p');
        assert.equal(
            resolveProblemRpLane({ difficulty: 1, config: "type: objective\nanswers:\n  '1': ['A', 2]\n  '2': ['B', 2]\n" }),
            'obj',
        );

        // 满额区内 1:1 计分
        assert.equal(applyLogSoftTail(18, 18, 8), 18);
        assert.equal(calcProblemRpFromBuckets({ d1: { 1: 18, 2: 0, 3: 0, 4: 0 } }), 18);

        // G1 入门狂刷 52 题（raw = 31.2）→ 约 25.8（处于 G1 15~30）
        const g1_52 = calcProblemRpFromBuckets({ d1: { 1: 52 * 0.6, 2: 0, 3: 0, 4: 0 } });
        assert.ok(g1_52 > 25 && g1_52 < 26.5);

        // G1 入门刷穿全站 269 题（raw = 161.4）→ 允许适度超分（>30），但绝不跨进 G2 下限 45
        const g1_all = calcProblemRpFromBuckets({ d1: { 1: 269 * 0.6, 2: 0, 3: 0, 4: 0 } });
        assert.ok(g1_all > 38 && g1_all < 45);

        // 关键特性：刷满 G1 入门后，再做同级普及−(+2)、高难度 d3(+3) 或 G1 理论卷(+1.5) 完全不被入门题挤占！
        const withHarderAndObj = calcProblemRpFromBuckets({
            d1: { 1: 269 * 0.6, 2: 0, 3: 0, 4: 0 },
            d2: { 1: 2, 2: 0, 3: 0, 4: 0 },
            obj: { 1: 1.5, 2: 0, 3: 0, 4: 0 },
            d3p: 3,
        });
        assert.ok(Math.abs((withHarderAndObj - g1_all) - 6.5) < 1e-12);

        // G1~2 入门 + G1~2 普及− 全部刷穿 → 绝不跨进 G3 下限 90
        const g12_all = calcProblemRpFromBuckets({
            d1: { 1: 161.4, 2: 46.4, 3: 0, 4: 0 },
            d2: { 1: 48, 2: 54, 3: 0, 4: 0 },
        });
        assert.ok(g12_all > 80 && g12_all < 90);

        // G1~3 入门 + G1~3 普及− 全部刷穿 → 绝不跨进 G4 下限 170
        const g123_all = calcProblemRpFromBuckets({
            d1: { 1: 161.4, 2: 46.4, 3: 130, 4: 0 },
            d2: { 1: 48, 2: 54, 3: 266, 4: 0 },
        });
        assert.ok(g123_all > 150 && g123_all < 170);

        // 全站所有入门题（含 G4+ 225 道入门模板题）全刷穿 → 绝不跨进 G4 下限 170
        const d1_all = calcProblemRpFromBuckets({
            d1: { 1: 161.4, 2: 46.4, 3: 130, 4: 270 },
        });
        assert.ok(d1_all > 100 && d1_all < 140);

        // 跳级学生（0 道 G1/G2，直接刷 G3 入门 40 + G3 普及− 40 + d3p 20）→ 无需回头刷低级题，100% 拿满 100
        assert.equal(
            calcProblemRpFromBuckets({
                d1: { 1: 0, 2: 0, 3: 40, 4: 0 },
                d2: { 1: 0, 2: 0, 3: 40, 4: 0 },
                d3p: 20,
            }),
            100,
        );

        // 严格单调递增：即使在超额区多刷一题也始终有正增量
        assert.ok(
            calcEffectiveRawFromBuckets({ d1: { 1: 50, 2: 0, 3: 0, 4: 0 } })
            < calcEffectiveRawFromBuckets({ d1: { 1: 50.6, 2: 0, 3: 0, 4: 0 } }),
        );

        // calcCombinedProblemRp 端到端验证：50 道 G1 入门（raw=30 → ~25.3）+ 2 道 G1 普及−（+4，完全不被挤占）
        const pmap = new Map<number, ProblemRpEntry>();
        const scores = new Map<number, number>();
        for (let i = 1; i <= 50; i++) {
            pmap.set(i, { docId: i, owner: 1, difficulty: 1, nAccept: 10, hidden: false, tag: ['GESP一级'] });
            scores.set(i, 100);
        }
        const g1OnlyRp = calcCombinedProblemRp(2, scores, new Set(), pmap);
        assert.ok(g1OnlyRp > 24 && g1OnlyRp < 26);

        pmap.set(51, { docId: 51, owner: 1, difficulty: 2, nAccept: 10, hidden: false, tag: ['GESP一级'] });
        pmap.set(52, { docId: 52, owner: 1, difficulty: 2, nAccept: 10, hidden: false, tag: ['GESP一级'] });
        scores.set(51, 100);
        scores.set(52, 100);
        const withG1D2Rp = calcCombinedProblemRp(2, scores, new Set(), pmap);
        assert.ok(Math.abs((withG1D2Rp - g1OnlyRp) - 4) < 1e-12);
    });

    it('computes Track 1 descending 0.98^i strength RP with strict scale-invariant caps', () => {
        assert.equal(calcProblemStrengthRpFromScores([]), 0);
        assert.equal(calcProblemStrengthRpFromScores([2]), 2);
        // 降序排列：无论输入顺序如何，难题永远排在最前面
        assert.ok(
            Math.abs(
                calcProblemStrengthRpFromScores([0.6, 4.0, 2.0])
                - (4.0 + 2.0 * 0.98 + 0.6 * 0.98 * 0.98),
            ) < 1e-12,
        );
        // 题库无限扩容上限证明：1000 道 G1 入门(0.6) 严格 < 30；1000 道普及−(2.0) 严格 < 100
        const g1Thousand = calcProblemStrengthRpFromScores(Array.from({ length: 1000 }, () => 0.6));
        assert.ok(g1Thousand > 29.9 && g1Thousand < 30);
        const d2Thousand = calcProblemStrengthRpFromScores(Array.from({ length: 1000 }, () => 2.0));
        assert.ok(d2Thousand > 99.9 && d2Thousand < 100);

        // 刷满 100 道 G1 入门后新做 1 道 d4(4.0)：难题直接跃居首位大幅涨分，远超再刷 1 道入门题
        const base100G1 = calcProblemStrengthRpFromScores(Array.from({ length: 100 }, () => 0.6));
        const plus1G1 = calcProblemStrengthRpFromScores(Array.from({ length: 101 }, () => 0.6));
        const plus1D4 = calcProblemStrengthRpFromScores([...Array.from({ length: 100 }, () => 0.6), 4.0]);
        assert.ok(plus1G1 > base100G1);
        assert.ok((plus1D4 - base100G1) > 3.4);
        assert.ok((plus1G1 - base100G1) < 0.1);

        // calcCombinedProblemStrengthRp 合并标准题与 Scratch 审核通过作品并排除出题人/隐藏题
        const pmap = new Map<number, ProblemRpEntry>([
            [1, { docId: 1, owner: 1, difficulty: 4, nAccept: 5, hidden: false }],
            [2, { docId: 2, owner: 1, difficulty: 2, nAccept: 0, hidden: false }],
            [3, { docId: 3, owner: 2, difficulty: 5, nAccept: 5, hidden: false }], // 自出题不计
        ]);
        const combined = calcCombinedProblemStrengthRp(2, new Map([[1, 100], [3, 100]]), new Set([2]), pmap);
        assert.ok(Math.abs(combined - (4 + 2 * 0.98)) < 1e-12);
    });

    it('tightens low-tier (d1 and G1~G2 objective) RP for high-RP students while preserving strict monotonicity', () => {
        // 判定边界：所有 d1 与 G1~G2 客观卷属于低阶；d2、d3+、G3+ 客观卷属于中高阶
        assert.equal(isLowTierStrengthProblem({ difficulty: 1, tag: ['GESP1级'] }), true);
        assert.equal(isLowTierStrengthProblem({ difficulty: 1, tag: ['GESP4级'] }), true);
        assert.equal(isLowTierStrengthProblem({ difficulty: 2, tag: ['GESP2级'] }), false);
        assert.equal(isLowTierStrengthProblem({ difficulty: 3, tag: ['GESP3级'] }), false);
        assert.equal(isLowTierStrengthProblem({
            difficulty: 1,
            tag: ['GESP2级'],
            config: { type: 'objective', answers: { 1: ['A', 50], 2: ['B', 50] } },
        }), true);
        assert.equal(isLowTierStrengthProblem({
            difficulty: 1,
            tag: ['GESP3级'],
            config: { type: 'objective', answers: { 1: ['A', 50], 2: ['B', 50] } },
        }), false);

        // 纯刷 1000 道 G1 入门(0.6) 严格 < 7.5；纯刷 1000 道 G4+ 入门(1.2) 严格 < 15
        const g1Only = calcProblemStrengthRpFromEntries(Array.from({ length: 1000 }, () => ({ score: 0.6, isLowTier: true })));
        assert.ok(g1Only > 7.4 && g1Only < 7.5);
        const g4D1Only = calcProblemStrengthRpFromEntries(Array.from({ length: 1000 }, () => ({ score: 1.2, isLowTier: true })));
        assert.ok(g4D1Only > 14.9 && g4D1Only < 15.0);

        // 前排高手（30道 d3 + 30道 d2）高阶绝对分保持 0.98^i 不掉，额外刷 50 道入门题收益 < 0.1 分
        const topHigh = [
            ...Array.from({ length: 30 }, () => ({ score: 3.0, isLowTier: false })),
            ...Array.from({ length: 30 }, () => ({ score: 2.0, isLowTier: false })),
        ];
        const topRp = calcProblemStrengthRpFromEntries(topHigh);
        const topLegacyRp = calcProblemStrengthRpFromScores(topHigh.map((e) => e.score));
        assert.ok(Math.abs(topRp - topLegacyRp) < 1e-12);
        const topPlus50D1 = calcProblemStrengthRpFromEntries([
            ...topHigh,
            ...Array.from({ length: 25 }, () => ({ score: 0.8, isLowTier: true })),
            ...Array.from({ length: 25 }, () => ({ score: 0.6, isLowTier: true })),
        ]);
        assert.ok(topPlus50D1 > topRp);
        assert.ok((topPlus50D1 - topRp) < 0.1);

        // 极限单调性检验：已有 200 道 G4+ 入门(1.2) 再做 1 道最小中高阶题(0.3)，总分仍严格递增
        const maxLow = Array.from({ length: 200 }, () => ({ score: 1.2, isLowTier: true }));
        const rpBefore = calcProblemStrengthRpFromEntries(maxLow);
        const rpAfterTinyHigh = calcProblemStrengthRpFromEntries([...maxLow, { score: 0.3, isLowTier: false }]);
        assert.ok(rpAfterTinyHigh > rpBefore);
    });

    it('builds Top-3 podium seats and flowing track masters cleanly', () => {
        assert.equal(normalizeLangGroup('C++17'), 'cpp');
        assert.equal(normalizeLangGroup('Python 3'), 'py');
        assert.equal(normalizeLangGroup('PyPy 3'), 'py');
        assert.equal(normalizeLangGroup('Scratch'), 'scratch');
        assert.equal(normalizeLangGroup('Java'), null);

        const result = buildRankHallOfFame([
            { uid: 10, rp: 180.4, problemRp: 150.2, joycodeRp: 120.5, contestRp: 20, mainLanguage: 'C++' },
            { uid: 11, rp: 160.2, problemRp: 130.0, joycodeRp: 10, contestRp: 45.6, mainLanguage: 'Python 3' },
            { uid: 12, rp: 140.8, problemRp: 120.0, joycodeRp: 80, contestRp: 0, mainLanguage: 'C++17' },
            { uid: 13, rp: 95.1, problemRp: 80.0, joycodeRp: 30, contestRp: 0, mainLanguage: 'Scratch' },
            { uid: 14, rp: 0, problemRp: 0, joycodeRp: 0, contestRp: 0, mainLanguage: 'C++' },
        ]);

        // 方案 1：仅头部前三甲
        assert.equal(result.podium.length, 3);
        assert.deepEqual(
            result.podium.map((p) => [p.uid, p.rank, p.seatTitle]),
            [
                [10, 1, '全站状元'],
                [11, 2, '全站榜眼'],
                [12, 3, '全站探花'],
            ],
        );
        assert.equal(result.honorsByUid[13]?.podiumRank, undefined);
        assert.equal(result.honorsByUid[14], undefined);

        // 方案 4：分赛道专项宗师
        const masterMap = new Map(result.masters.map((m) => [m.key, m]));
        assert.equal(masterMap.get('problem')?.uid, 10);
        assert.equal(masterMap.get('contest')?.uid, 11);
        assert.equal(masterMap.get('joycode')?.uid, 10);
        assert.equal(masterMap.get('lang_cpp')?.uid, 10);
        assert.equal(masterMap.get('lang_py')?.uid, 11);
        assert.equal(masterMap.get('lang_scratch')?.uid, 13);

        // 兼任超过 2 项时，列表行只展开前 2 枚并折叠余项
        const h10 = result.honorsByUid[10];
        assert.equal(h10.podiumRank, 1);
        assert.equal(h10.masters.length, 3);
        assert.equal(h10.visibleMasters.length, 2);
        assert.equal(h10.extraMasterCount, 1);
        assert.ok(h10.extraMasterTooltip.includes('C++ 首席'));

        // 无比赛/无 Scratch 时自动隐藏空赛道
        const sparse = buildRankHallOfFame([
            { uid: 20, rp: 50, problemRp: 50, joycodeRp: 0, contestRp: 0, mainLanguage: 'C++' },
        ]);
        assert.equal(sparse.podium.length, 1);
        assert.deepEqual(sparse.masters.map((m) => m.key), ['problem', 'lang_cpp']);
    });

    it('enforces strict AC on d1, 10+ partial 0.6x scaling on d2+, 0.5x partial artwork on d2+, and GESP cap integrity', () => {
        const d1: ProblemRpEntry = { docId: 501, owner: 1, difficulty: 1, tag: ['GESP一级'], nAccept: 10, hidden: false };
        const d2: ProblemRpEntry = { docId: 502, owner: 1, difficulty: 2, tag: ['GESP二级'], nAccept: 0, hidden: false }; // 普及- 也开放阶梯拿分与新题免锁
        const d3: ProblemRpEntry = { docId: 503, owner: 1, difficulty: 3, nAccept: 0, hidden: false };
        const d4Scratch: ProblemRpEntry = { docId: 504, owner: 1, difficulty: 4, pid: 'SCWORK01', tag: ['Scratch作品题'], nAccept: 0, hidden: false };

        assert.equal(isChallengePartialEligibleProblem(d1), false);
        assert.equal(isChallengePartialEligibleProblem(d2), true);
        assert.equal(isChallengePartialEligibleProblem(d3), true);
        assert.equal(isChallengePartialEligibleProblem(d4Scratch), true);
        assert.equal(canStandardProblemScoreRp(d2), true);
        assert.equal(canStandardProblemScoreRp(d3), true);

        // d1 仍必须 100 分 AC，未满分全部归 0
        assert.equal(calcProblemEntryRaw(d1, 90), 0);
        assert.ok(Math.abs(calcProblemEntryRaw(d1, 100) - 0.6) < 1e-12);

        // d2+ <10 归 0；10~99 按 0.6 折算；100 全额释放
        assert.equal(calcProblemEntryRaw(d2, 9), 0);
        assert.ok(Math.abs(calcProblemEntryRaw(d2, 10) - 0.12) < 1e-12);
        assert.ok(Math.abs(calcProblemEntryRaw(d2, 80) - 0.96) < 1e-12);
        assert.equal(calcProblemEntryRaw(d2, 100), 2);

        assert.equal(calcProblemEntryRaw(d3, 9), 0);
        assert.ok(Math.abs(calcProblemEntryRaw(d3, 10) - 0.18) < 1e-12);
        assert.ok(Math.abs(calcProblemEntryRaw(d3, 50) - 0.9) < 1e-12);
        assert.ok(Math.abs(calcProblemEntryRaw(d3, 90) - 1.62) < 1e-12);
        assert.equal(calcProblemEntryRaw(d3, 100), 3);

        // 作品题：d1 禁止 partial；d2+ partial 计 50%，approved 计 100%
        assert.equal(calcArtworkEntryRaw(d1, 'partial'), 0);
        assert.equal(calcArtworkEntryRaw(d2, 'partial'), 1);
        assert.equal(calcArtworkEntryRaw(d2, 'approved'), 2);
        assert.equal(calcArtworkEntryRaw(d4Scratch, 'partial'), 2);
        assert.equal(calcArtworkEntryRaw(d4Scratch, 'approved'), 4);

        // 合并计算：d2 90分(1.08) + d3 70分(1.26) + d4 Scratch partial(2.0) 均可实时入账，d1 80分仍为 0
        const pmap = new Map<number, ProblemRpEntry>([
            [501, d1],
            [502, d2],
            [503, d3],
            [504, d4Scratch],
        ]);
        const strength = calcCombinedProblemStrengthRp(
            2,
            new Map([[501, 80], [502, 90], [503, 70]]),
            new Set(),
            pmap,
            new Set([504]),
        );
        // 504 partial(2.0) + 503 partial(1.26) + 502 partial(1.08)，按降序衰减：2.0 + 1.26*0.98 + 1.08*0.98^2
        assert.ok(Math.abs(strength - (2.0 + 1.26 * 0.98 + 1.08 * 0.98 * 0.98)) < 1e-12);

        // GESP 标尺防注水校验：哪怕刷 50 道 d3 全拿 80 分（不 AC），实力 RP 严格 < 50（绝对跨不过 GESP 4 级 100 RP）
        const fiftyPartials = Array.from({ length: 50 }, () => ({ score: calcProblemEntryRaw(d3, 80), isLowTier: false }));
        const partialCapRp = calcProblemStrengthRpFromEntries(fiftyPartials);
        assert.ok(partialCapRp > 45 && partialCapRp < 47);

        // 记录页阶梯徽标校验（挑战 -> 突破 -> AC 满贯，三段增量之和严格等于 3.0）
        const b1 = buildRecordRpBadge(d3, 0, calcProblemEntryRaw(d3, 60), 'standard');
        assert.equal(b1?.tone, 'partial');
        assert.equal(b1?.text, '挑战 +1.1 · AC再 +1.9');
        const b2 = buildRecordRpBadge(d3, calcProblemEntryRaw(d3, 60), calcProblemEntryRaw(d3, 90), 'standard');
        assert.equal(b2?.tone, 'upgrade');
        assert.equal(b2?.text, '突破 +0.5 · AC再 +1.4');
        const b3 = buildRecordRpBadge(d3, calcProblemEntryRaw(d3, 90), calcProblemEntryRaw(d3, 100), 'standard');
        assert.equal(b3?.tone, 'full');
        assert.equal(b3?.text, 'AC 满贯 +1.4');

        // 作品题三档徽标校验
        const a1 = buildRecordRpBadge(d4Scratch, 0, calcArtworkEntryRaw(d4Scratch, 'partial'), 'artwork');
        assert.equal(a1?.tone, 'partial');
        assert.equal(a1?.text, '基础达标 +2 · 满贯再 +2');
        const a2 = buildRecordRpBadge(d4Scratch, calcArtworkEntryRaw(d4Scratch, 'partial'), calcArtworkEntryRaw(d4Scratch, 'approved'), 'artwork');
        assert.equal(a2?.tone, 'full');
        assert.equal(a2?.text, '满贯 +2');
    });

    it('predicts post-pass Strength RP identically to full recalculation across inserts, partial upgrades, and duplicates', () => {
        const uid = 10;
        const makeObjConfig = (count: number) => ({
            type: 'objective',
            count,
            objectiveTotalScore: count * 2,
        });
        const pmap = new Map<number, ProblemRpEntry>([
            [601, { docId: 601, owner: 1, difficulty: 1, tag: ['GESP一级'], nAccept: 10, hidden: false }], // 0.6 low
            [602, { docId: 602, owner: 1, difficulty: 1, tag: ['GESP二级'], nAccept: 10, hidden: false }], // 0.8 low
            [603, { docId: 603, owner: 1, difficulty: 2, tag: ['GESP二级'], nAccept: 10, hidden: false }], // 2.0 high (duplicate score)
            [604, { docId: 604, owner: 1, difficulty: 2, tag: ['GESP二级'], nAccept: 10, hidden: false }], // 2.0 high (partial 80 -> 0.96)
            [605, { docId: 605, owner: 1, difficulty: 3, tag: ['GESP三级'], nAccept: 0, hidden: false }], // 3.0 high (partial 60 -> 1.08)
            [606, {
                docId: 606, owner: 1, difficulty: 4, pid: 'SCWORK02', tag: ['Scratch作品题'], nAccept: 0, hidden: false,
            }], // 4.0 high (partial -> 2.0)
            [607, {
                docId: 607, owner: 1, difficulty: 3, tag: ['GESP二级'], nAccept: 5, hidden: false, config: makeObjConfig(15),
            }], // 1.0 low (24/30 -> 0.8)
            [608, {
                docId: 608, owner: 1, difficulty: 3, tag: ['GESP四级'], nAccept: 5, hidden: false, config: makeObjConfig(25),
            }], // 1.5 high (40/50 -> 1.2)
        ]);
        const standardScores = new Map<number, number>([
            [601, 100],
            [602, 100],
            [603, 100],
            [604, 80],
            [605, 60],
            [607, 24],
            [608, 40],
        ]);
        const approvedArt = new Set<number>();
        const partialArt = new Set<number>([606]);
        const rpInfo = { joycode: 10, contest: 12.5, delta: 1.5 };

        const predictor = createUserProblemRpPredictor(uid, standardScores, approvedArt, pmap, partialArt, rpInfo);
        const naiveCurrentProblemRp = calcCombinedProblemStrengthRp(uid, standardScores, approvedArt, pmap, partialArt);
        assert.ok(Math.abs(predictor.currentProblemRp - naiveCurrentProblemRp) < 1e-12);
        assert.ok(Math.abs(predictor.currentTotalRp - sumRpInfo({ ...rpInfo, problem: naiveCurrentProblemRp })) < 1e-12);

        const targets: ProblemRpEntry[] = [
            // 已有部分分升级（编程 d2 / d3 / 作品 d4 / 低阶客观卷 / 高阶客观卷）
            pmap.get(604)!,
            pmap.get(605)!,
            pmap.get(606)!,
            pmap.get(607)!,
            pmap.get(608)!,
            // 全新未做题目（含 nAccept=0 的新 d1、d2、d5 与高阶客观卷）
            { docId: 609, owner: 1, difficulty: 1, tag: ['GESP一级'], nAccept: 0, hidden: false },
            { docId: 610, owner: 1, difficulty: 1, tag: ['GESP四级'], nAccept: 3, hidden: false },
            { docId: 611, owner: 1, difficulty: 2, tag: ['GESP二级'], nAccept: 0, hidden: false },
            { docId: 612, owner: 1, difficulty: 5, tag: ['提高'], nAccept: 0, hidden: false },
            { docId: 613, owner: 1, difficulty: 3, tag: ['GESP三级'], nAccept: 0, hidden: false, config: makeObjConfig(35) },
        ];

        for (const target of targets) {
            const pred = predictProblemPassRp(predictor, uid, target);
            const nextMap = new Map(pmap);
            nextMap.set(target.docId!, { ...target, nAccept: Math.max(1, target.nAccept || 0) });
            const nextStd = new Map(standardScores);
            const nextApproved = new Set(approvedArt);
            const nextPartial = new Set(partialArt);
            if (target.docId === 606) {
                nextApproved.add(606);
                nextPartial.delete(606);
            } else {
                const fullScore = target.config && typeof target.config === 'object' && 'objectiveTotalScore' in target.config
                    ? Number((target.config as any).objectiveTotalScore)
                    : 100;
                nextStd.set(target.docId!, fullScore);
            }
            const naiveNextProblemRp = calcCombinedProblemStrengthRp(uid, nextStd, nextApproved, nextMap, nextPartial);
            const naiveNextTotalRp = sumRpInfo({ ...rpInfo, problem: naiveNextProblemRp });

            assert.ok(Math.abs(pred.predictedProblemRp - naiveNextProblemRp) < 1e-12, `problemRp mismatch for docId=${target.docId}`);
            assert.ok(Math.abs(pred.predictedTotalRp - naiveNextTotalRp) < 1e-12, `totalRp mismatch for docId=${target.docId}`);
            assert.ok(Math.abs(pred.rawGain - Math.max(0, naiveNextTotalRp - predictor.currentTotalRp)) < 1e-12);
        }

        // 部分分升级状态与徽标文案校验
        const upgradeD3 = predictProblemPassRp(predictor, uid, pmap.get(605)!);
        assert.equal(upgradeD3.status, 'partial_upgrade');
        assert.equal(upgradeD3.tone, 'upgrade');
        assert.ok(upgradeD3.badgeText.startsWith('补满 +'));

        // 已满分题目校验
        const doneD2 = predictProblemPassRp(predictor, uid, pmap.get(603)!);
        assert.equal(doneD2.status, 'completed');
        assert.equal(doneD2.tone, 'done');
        assert.equal(doneD2.gain, 0);
        assert.equal(doneD2.badgeText, '已满分');
    });

    it('differentiates beginner vs high-tier accounts and handles ineligible or negative-delta edge cases', () => {
        const uid = 22;
        const d1G1: ProblemRpEntry = { docId: 701, owner: 1, difficulty: 1, tag: ['GESP一级'], nAccept: 0, hidden: false };
        const d4: ProblemRpEntry = { docId: 702, owner: 1, difficulty: 4, tag: ['提高'], nAccept: 0, hidden: false };

        // 新手（0 题）：d1 G1 预计 +0.6，d4 预计 +4
        const beginner = createUserProblemRpPredictor(uid, new Map(), new Set(), new Map());
        const bD1 = predictProblemPassRp(beginner, uid, d1G1);
        assert.equal(bD1.status, 'available');
        assert.equal(bD1.tone, 'gain');
        assert.equal(bD1.gain, 0.6);
        assert.equal(bD1.badgeText, '+0.6');
        const bD4 = predictProblemPassRp(beginner, uid, d4);
        assert.equal(bD4.status, 'available');
        assert.equal(bD4.gain, 4);
        assert.equal(bD4.badgeText, '+4');

        // 高分段（30 道 d4 AC，H > 90）：d1 G1 受 e^(-H/18) 强折减，预计 < +0.1
        const highMap = new Map<number, ProblemRpEntry>();
        const highScores = new Map<number, number>();
        for (let i = 0; i < 30; i++) {
            const id = 800 + i;
            highMap.set(id, { docId: id, owner: 1, difficulty: 4, nAccept: 5, hidden: false });
            highScores.set(id, 100);
        }
        const advanced = createUserProblemRpPredictor(uid, highScores, new Set(), highMap);
        const advD1 = predictProblemPassRp(advanced, uid, d1G1);
        assert.equal(advD1.status, 'negligible');
        assert.equal(advD1.tone, 'low');
        assert.equal(advD1.gain, 0);
        assert.ok(advD1.rawGain > 0 && advD1.rawGain < 0.05);
        assert.equal(advD1.badgeText, '< +0.1');

        // 不计分场景（隐藏题 / 出题人自刷 / 单道客观小题）
        const hiddenProb: ProblemRpEntry = { docId: 703, owner: 1, difficulty: 3, hidden: true };
        const ownProb: ProblemRpEntry = { docId: 704, owner: uid, difficulty: 3, hidden: false };
        const oneObjProb: ProblemRpEntry = {
            docId: 705,
            owner: 1,
            difficulty: 3,
            hidden: false,
            config: { type: 'objective', count: 1, objectiveTotalScore: 2 },
        };
        assert.equal(checkProblemRpIneligibleReason(uid, hiddenProb), 'hidden');
        assert.equal(checkProblemRpIneligibleReason(uid, ownProb), 'owner');
        assert.equal(checkProblemRpIneligibleReason(uid, oneObjProb), 'single_objective');
        assert.equal(buildIneligibleProblemRpPrediction('hidden').badgeText, '不计分');
        assert.equal(predictProblemPassRp(beginner, uid, hiddenProb).reason, 'hidden');
        assert.equal(predictProblemPassRp(beginner, uid, ownProb).reason, 'owner');
        assert.equal(predictProblemPassRp(beginner, uid, oneObjProb).reason, 'single_objective');

        // 负 delta 截断为 0 时不产生虚假正增益
        const negDelta = createUserProblemRpPredictor(uid, new Map(), new Set(), new Map(), undefined, { delta: -20 });
        const negRes = predictProblemPassRp(negDelta, uid, d1G1);
        assert.equal(negRes.status, 'negligible');
        assert.equal(negRes.currentTotalRp, 0);
        assert.equal(negRes.predictedTotalRp, 0);
        assert.equal(negRes.rawGain, 0);
        assert.equal(negRes.badgeText, '+0');
    });
});
