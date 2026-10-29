import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { homeworkReviewNeedsNotification, homeworkReviewNoticeKey } from './homeworkReviewChanged';
import {
    homeworkReviewAttachmentLimitError, HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES,
    HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT, HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES,
    sanitizeHomeworkAttachmentFilename,
} from './homeworkReviewAttachment';

test('new homework reviews notify the student', () => {
    const review = { outcome: 'revise', source: 'manual', feedback: '请补充说明。' } as const;
    assert.equal(homeworkReviewNeedsNotification(null, review), true);
});

test('unchanged homework reviews do not send duplicate notifications', () => {
    const review = { outcome: 'revise', source: 'ai', feedback: '请补充说明。' } as const;
    assert.equal(homeworkReviewNeedsNotification({ ...review, notifiedKey: homeworkReviewNoticeKey(review) }, review), false);
});

test('changes to feedback, conclusion, model source, or attachments trigger notifications', () => {
    const previous = { outcome: 'revise', source: 'ai', feedback: '请补充说明。', attachments: [{ id: 'file-a' }] } as const;
    const saved = { ...previous, notifiedKey: homeworkReviewNoticeKey(previous) };
    assert.equal(homeworkReviewNeedsNotification(saved, { ...previous, outcome: 'accepted' }), true);
    assert.equal(homeworkReviewNeedsNotification(saved, { ...previous, source: 'manual' }), true);
    assert.equal(homeworkReviewNeedsNotification(saved, { ...previous, feedback: '很好。' }), true);
    assert.equal(homeworkReviewNeedsNotification(saved, { ...previous, attachments: [{ id: 'file-b' }] }), true);
});

test('existing reviews without a notice key get one on the next save', () => {
    const review = { outcome: 'revise', source: 'manual', feedback: '请补充说明。' } as const;
    assert.equal(homeworkReviewNeedsNotification(review, review), true);
});

test('attachment filenames cannot escape their storage path or inject controls', () => {
    const filename = sanitizeHomeworkAttachmentFilename('../题目\n".zip');
    assert.equal(filename.includes('/'), false);
    assert.equal(filename.includes('\\'), false);
    assert.equal(filename.includes('\n'), false);
    assert.equal(filename.length <= 180, true);
});

test('homework review attachments enforce count and size limits at the boundaries', () => {
    assert.equal(homeworkReviewAttachmentLimitError([], Array.from(
        { length: HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT }, () => ({
            size: HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES / HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT,
        })),
    ), null);
    assert.equal(homeworkReviewAttachmentLimitError([], [{ size: HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES }]), null);
    assert.equal(homeworkReviewAttachmentLimitError([], Array.from(
        { length: HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT + 1 }, () => ({ size: 1 })),
    ), 'count');
    assert.equal(homeworkReviewAttachmentLimitError([], [{ size: HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES + 1 }]), 'file-size');
    assert.equal(homeworkReviewAttachmentLimitError([{ size: HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES }], [{ size: 1 }]), 'total-size');
});
