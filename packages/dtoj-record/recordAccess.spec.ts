import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRecordListVisibilityFilter } from './recordVisibilityFilter';

const EXCLUDED = ['pretest', 'generate'];

describe('applyRecordListVisibilityFilter', () => {
    it('shows current student own practice and homework records in fullStatus drawer', () => {
        const q: Record<string, any> = { pid: 4449 };
        const src = applyRecordListVisibilityFilter({
            q,
            source: '',
            canViewAllRecords: false,
            problemRecordList: true,
            fullStatus: true,
            hasContext: false,
            hasUserProfile: true,
            viewerUid: 59,
            excludedContests: EXCLUDED,
        });
        assert.equal(src, '');
        assert.equal(q.uid, 59);
        assert.deepEqual(q.contest, { $nin: EXCLUDED });
    });

    it('lets student filter source=contest on problem record list for own homework records only', () => {
        const q: Record<string, any> = { pid: 4449 };
        const src = applyRecordListVisibilityFilter({
            q,
            source: 'contest',
            canViewAllRecords: false,
            problemRecordList: true,
            fullStatus: false,
            hasContext: false,
            hasUserProfile: true,
            viewerUid: 59,
            excludedContests: EXCLUDED,
        });
        assert.equal(src, 'contest');
        assert.equal(q.uid, 59);
        assert.deepEqual(q.contest, { $ne: null, $nin: EXCLUDED });
    });

    it('prevents student from viewing another user homework records when uid is specified', () => {
        const q: Record<string, any> = { pid: 4449, uid: 35 };
        const src = applyRecordListVisibilityFilter({
            q,
            source: 'contest',
            canViewAllRecords: false,
            problemRecordList: true,
            fullStatus: false,
            hasContext: false,
            hasUserProfile: true,
            viewerUid: 59,
            excludedContests: EXCLUDED,
        });
        assert.equal(src, 'practice');
        assert.equal(q.uid, 35);
        assert.equal(q.contest, null);
    });

    it('keeps default problem record list showing public practice plus own homework records', () => {
        const q: Record<string, any> = { pid: 4449 };
        const src = applyRecordListVisibilityFilter({
            q,
            source: '',
            canViewAllRecords: false,
            problemRecordList: true,
            fullStatus: false,
            hasContext: false,
            hasUserProfile: true,
            viewerUid: 59,
            excludedContests: EXCLUDED,
        });
        assert.equal(src, '');
        assert.equal(q.uid, undefined);
        assert.deepEqual(q.$or, [
            { contest: null },
            { uid: 59, contest: { $nin: EXCLUDED } },
        ]);
    });
});
