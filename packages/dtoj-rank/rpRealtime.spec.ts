import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    calcCombinedProblemRaw,
    calcProblemRpFromRaw,
    formatRpChange,
    getProblemWeight,
    ProblemRpEntry,
    resolveJoycodeBaseline,
    roundRpChange,
    sumRpInfo,
} from 'hydrooj/src/lib/rpMath';

describe('realtime RP helpers', () => {
    it('computes problem RP weight and log-capped score consistently', () => {
        assert.equal(getProblemWeight({ difficulty: 5, nSubmit: 100, nAccept: 50 }), 0.05);
        assert.equal(calcProblemRpFromRaw(0), 0);
        assert.equal(calcProblemRpFromRaw(-10), 0);
        assert.equal(calcProblemRpFromRaw(2), 2);
        assert.equal(calcProblemRpFromRaw(100), 100);
        const raw = 300;
        const expected = Math.log(raw) / Math.log(1.03);
        assert.ok(Math.abs(calcProblemRpFromRaw(raw) - expected) < 1e-12);
    });

    it('sums rpInfo parts safely and clamps below zero', () => {
        assert.equal(sumRpInfo({ problem: 58.7, joycode: 1.3, contest: 0 }), 60);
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
            [101, { docId: 101, owner: 1, difficulty: 1, nAccept: 0, hidden: false }], // Scratch 启蒙 (+1)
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
        // 101(+1) + 102(+4) + 104(+3) + 106(+5) = 13
        assert.equal(raw, 13);
    });
});
