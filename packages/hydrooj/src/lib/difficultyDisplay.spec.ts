import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    isScratchProblem,
    LUOGU_DIFFICULTY_LABELS,
    resolveProblemDifficulty,
    SCRATCH_DIFFICULTY_LABELS,
} from './difficultyDisplay';

describe('problem difficulty display helpers', () => {
    it('detects Scratch problems by tag, pid prefix, or exclusive scratch langs', () => {
        assert.equal(isScratchProblem({ pid: 'SCPROG3a178a173fa61', tag: ['编程题'] }), true);
        assert.equal(isScratchProblem({ pid: 'SCWORK1001', tag: [] }), true);
        assert.equal(isScratchProblem({ pid: 'P1001', tag: ['Scratch', '官方真题'] }), true);
        assert.equal(isScratchProblem({ pid: 'P1002', tag: ['Scratch作品题'] }), true);
        assert.equal(isScratchProblem({ pid: 'P1003', tag: ['图形化'] }), true);
        assert.equal(isScratchProblem({ pid: 'P1004', config: { langs: ['scratch'] } }), true);
        assert.equal(isScratchProblem({ pid: 'P1005', tag: ['C++', '入门'], config: { langs: ['cc.cc17o2'] } }), false);
        assert.equal(isScratchProblem({ pid: 'P1006', config: { langs: ['scratch', 'py.py3'] } }), false);
        assert.equal(isScratchProblem(null), false);
    });

    it('maps Scratch difficulty 1..5 to 启蒙..挑战 and non-Scratch 1..7 to Luogu levels', () => {
        for (let i = 1; i <= 5; i++) {
            assert.deepEqual(
                resolveProblemDifficulty({ pid: 'SCPROG3a178a173fa61', tag: ['Scratch'], difficulty: i }),
                { value: i, label: SCRATCH_DIFFICULTY_LABELS[i - 1], scale: 'scratch' },
            );
        }
        assert.deepEqual(
            resolveProblemDifficulty({ pid: 'SCPROG3a178a173fa61', difficulty: 2 }),
            { value: 2, label: '入门', scale: 'scratch' },
        );
        // Out-of-range legacy difficulty on Scratch falls back to Luogu instead of hiding
        assert.deepEqual(
            resolveProblemDifficulty({ pid: 'SCPROG3a178a173fa61', difficulty: 6 }),
            { value: 6, label: '省选/NOI−', scale: 'luogu' },
        );
        for (let i = 1; i <= 7; i++) {
            assert.deepEqual(
                resolveProblemDifficulty({ pid: 'P1001', tag: ['C++'], difficulty: i }),
                { value: i, label: LUOGU_DIFFICULTY_LABELS[i - 1], scale: 'luogu' },
            );
        }
        assert.equal(resolveProblemDifficulty({ pid: 'P1001', difficulty: 0 }), null);
        assert.equal(resolveProblemDifficulty({ pid: 'P1001', difficulty: '' }), null);
    });
});
