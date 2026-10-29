export interface HomeworkReviewAttachment {
    id: string;
    path: string;
    filename: string;
    size: number;
}

export const HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT = 5;
export const HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
export const HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;

export function homeworkReviewAttachmentLimitError(
    retained: readonly { size: number }[], uploads: readonly { size: number }[],
) {
    if (retained.length + uploads.length > HOMEWORK_REVIEW_ATTACHMENT_MAX_COUNT) return 'count';
    if (uploads.some((file) => file.size > HOMEWORK_REVIEW_ATTACHMENT_MAX_BYTES)) return 'file-size';
    const total = [...retained, ...uploads].reduce((sum, file) => sum + file.size, 0);
    if (total > HOMEWORK_REVIEW_ATTACHMENT_MAX_TOTAL_BYTES) return 'total-size';
    return null;
}

export function sanitizeHomeworkAttachmentFilename(value: string | null | undefined) {
    return (value || '附件')
        .replace(/[\\/]/g, '_')
        .replace(/[\u0000-\u001f\u007f"<>]/g, '_')
        .trim()
        .slice(0, 180) || '附件';
}
