export type ScratchLessonCompletionState = 'review-required' | 'content-pending' | 'ready';

export function canOpenScratchLesson(isEnrolled: boolean, canEditTraining: boolean) {
    return isEnrolled || canEditTraining;
}

export function canReadScratchSubmission(viewerUid: number, ownerUid: number, canEditTraining: boolean) {
    return viewerUid === ownerUid || canEditTraining;
}

export function scratchLessonCompletionState(requiresReview: boolean, contentReady: boolean): ScratchLessonCompletionState {
    if (requiresReview) return 'review-required';
    if (!contentReady) return 'content-pending';
    return 'ready';
}

export function canReviewScratchSubmission(status: string) {
    return status === 'submitted';
}
