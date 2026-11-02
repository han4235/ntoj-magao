import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    canOpenScratchLesson, canReadScratchSubmission, canReviewScratchSubmission, scratchLessonCompletionState,
} from './scratchAccess';

test('lesson access requires enrollment unless the viewer can edit training', () => {
    assert.equal(canOpenScratchLesson(false, false), false);
    assert.equal(canOpenScratchLesson(true, false), true);
    assert.equal(canOpenScratchLesson(false, true), true);
});

test('students can read only their own submission while training editors can review any student', () => {
    assert.equal(canReadScratchSubmission(10, 10, false), true);
    assert.equal(canReadScratchSubmission(11, 10, false), false);
    assert.equal(canReadScratchSubmission(11, 10, true), true);
});

test('lesson completion follows the review and content readiness rules', () => {
    assert.equal(scratchLessonCompletionState(true, true), 'review-required');
    assert.equal(scratchLessonCompletionState(false, false), 'content-pending');
    assert.equal(scratchLessonCompletionState(false, true), 'ready');
});

test('only a new submitted version can be reviewed', () => {
    assert.equal(canReviewScratchSubmission('submitted'), true);
    assert.equal(canReviewScratchSubmission('approved'), false);
    assert.equal(canReviewScratchSubmission('superseded'), false);
    assert.equal(canReviewScratchSubmission('draft'), false);
});
