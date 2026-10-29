import { createHash } from 'node:crypto';

export interface HomeworkReviewContent {
    outcome: 'accepted' | 'revise';
    source: 'manual' | 'ai';
    feedback: string;
    attachments?: readonly { id: string }[];
}

export interface HomeworkReviewNoticeState extends HomeworkReviewContent {
    notifiedKey?: string;
}

export function homeworkReviewNoticeKey(review: HomeworkReviewContent) {
    return createHash('sha256').update(JSON.stringify({
        outcome: review.outcome,
        source: review.source,
        feedback: review.feedback,
        attachments: (review.attachments || []).map((attachment) => attachment.id),
    })).digest('hex');
}

/** Historical reviews or reviews changed since the last notice should notify the student. */
export function homeworkReviewNeedsNotification(
    previous: HomeworkReviewNoticeState | null | undefined,
    next: HomeworkReviewContent,
) {
    return previous?.notifiedKey !== homeworkReviewNoticeKey(next);
}
