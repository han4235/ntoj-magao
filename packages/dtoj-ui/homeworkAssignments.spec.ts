import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { homeworkRequiredPids, mergedProblemAssignees } from './homeworkAssignments';

describe('homework problem assignees', () => {
    const tdoc = {
        pids: [101, 102, 103],
        problemAssignees: { 102: [7, 9] },
    };

    it('requires every group member by default and only selected members for overridden problems', () => {
        assert.deepEqual(homeworkRequiredPids(tdoc, 7), [101, 102, 103]);
        assert.deepEqual(homeworkRequiredPids(tdoc, 8), [101, 103]);
    });

    it('treats missing or empty overrides as the legacy whole-group rule', () => {
        assert.deepEqual(homeworkRequiredPids({ pids: [101, 102] }, 8), [101, 102]);
        assert.deepEqual(homeworkRequiredPids({ pids: [101], problemAssignees: { 101: [] } }, 8), [101]);
    });

    it('preserves unique assignments and unions explicit assignees when merging duplicate problems', () => {
        assert.deepEqual(mergedProblemAssignees([
            { pids: [101, 102], problemAssignees: { 101: [7], 102: [8] } },
            { pids: [101, 103], problemAssignees: { 101: [9], 103: [10] } },
        ]), { 101: [7, 9], 102: [8], 103: [10] });
    });

    it('restores the whole-group rule if any merged copy has no override', () => {
        assert.deepEqual(mergedProblemAssignees([
            { pids: [101], problemAssignees: { 101: [7] } },
            { pids: [101] },
        ]), {});
    });
});
