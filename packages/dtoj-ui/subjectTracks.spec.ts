import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    appendSubjectTracks,
    applyBatchTracksWithinScope,
    canAccessSubjectTrack,
    firstAllowedSubjectTrack,
    inferTrackFromGroupName,
    inferTrackFromRecordLang,
    mergeTracksWithinScope,
    normalizeSubjectTrack,
    normalizeSubjectTracks,
    resolveAllowedTracks,
    SUBJECT_TRACKS,
    subjectTrackTrainingRoute,
} from './subjectTrackRules';

describe('subjectTrackRules: normalization & access', () => {
    it('normalizes single track and canonicalizes multi-track order', () => {
        assert.equal(normalizeSubjectTrack('C++'), 'cpp');
        assert.equal(normalizeSubjectTrack('cpp'), 'cpp');
        assert.equal(normalizeSubjectTrack('PY'), 'python');
        assert.equal(normalizeSubjectTrack('Scratch'), 'scratch');
        assert.equal(normalizeSubjectTrack('java'), undefined);

        assert.deepEqual(
            normalizeSubjectTracks(['scratch', 'cpp', 'scratch', 'unknown', 'python']),
            ['cpp', 'python', 'scratch'],
        );
        assert.deepEqual(normalizeSubjectTracks('python, cpp'), ['cpp', 'python']);
        assert.deepEqual(normalizeSubjectTracks(undefined), []);
    });

    it('resolves strict allowlist for non-admins and all tracks for admins', () => {
        assert.deepEqual(resolveAllowedTracks(true, []), [...SUBJECT_TRACKS]);
        assert.deepEqual(resolveAllowedTracks(false, undefined), []);
        assert.deepEqual(resolveAllowedTracks(false, ['python']), ['python']);
        assert.equal(canAccessSubjectTrack(['python'], 'python'), true);
        assert.equal(canAccessSubjectTrack(['python'], 'cpp'), false);
        assert.equal(firstAllowedSubjectTrack(['scratch', 'python']), 'python');
        assert.equal(firstAllowedSubjectTrack([]), undefined);
        assert.equal(subjectTrackTrainingRoute('cpp'), 'training_main');
        assert.equal(subjectTrackTrainingRoute('python'), 'dtoj_training_python');
        assert.equal(subjectTrackTrainingRoute('scratch'), 'dtoj_scratch_training');
    });
});

describe('subjectTrackRules: scoped teacher editing & batch operations', () => {
    it('preserves out-of-scope tracks when a single-subject teacher edits a student', () => {
        // Student has C++ & Python; a Python-only teacher removes Python -> C++ must remain intact!
        assert.deepEqual(
            mergeTracksWithinScope(['cpp', 'python'], [], ['python'], false),
            ['cpp'],
        );
        // Python-only teacher tries to grant C++ & Scratch -> ignored, only Python applies
        assert.deepEqual(
            mergeTracksWithinScope(['scratch'], ['cpp', 'python', 'scratch'], ['python'], false),
            ['python', 'scratch'],
        );
        // Admin can replace freely
        assert.deepEqual(
            mergeTracksWithinScope(['cpp', 'python'], ['scratch'], [], true),
            ['scratch'],
        );
    });

    it('handles batch replace, add, and remove within teacher scope', () => {
        assert.deepEqual(
            applyBatchTracksWithinScope(['cpp'], ['python', 'scratch'], 'add', ['python'], false),
            ['cpp', 'python'],
        );
        assert.deepEqual(
            applyBatchTracksWithinScope(['cpp', 'python'], ['cpp', 'python'], 'remove', ['python'], false),
            ['cpp'],
        );
        assert.deepEqual(
            applyBatchTracksWithinScope(['cpp', 'python'], ['scratch'], 'replace', ['scratch'], false),
            ['cpp', 'python', 'scratch'],
        );
        assert.deepEqual(
            appendSubjectTracks(['cpp'], ['python', 'cpp']),
            ['cpp', 'python'],
        );
    });
});

describe('subjectTrackRules: migration inference helpers', () => {
    it('infers subject track from group name and submission language', () => {
        assert.equal(inferTrackFromGroupName('周六 Python 入门班'), 'python');
        assert.equal(inferTrackFromGroupName('图形化 Scratch 启蒙班'), 'scratch');
        assert.equal(inferTrackFromGroupName('CSP-J 冲刺班'), 'cpp');
        assert.equal(inferTrackFromGroupName('常规测试班'), undefined);

        assert.equal(inferTrackFromRecordLang('cc.cc17o2'), 'cpp');
        assert.equal(inferTrackFromRecordLang('py.py3'), 'python');
        assert.equal(inferTrackFromRecordLang('scratch'), 'scratch');
        assert.equal(inferTrackFromRecordLang('text'), undefined);
    });
});
