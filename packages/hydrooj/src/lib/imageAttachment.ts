import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { ValidationError } from '../error';
import type { ImageAttachment } from '../interface';
import StorageModel from '../model/storage';

export const IMAGE_ATTACHMENT_MAX_COUNT = 5;
export const IMAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_ATTACHMENT_MAX_TOTAL_BYTES = 20 * 1024 * 1024;

interface UploadedImageFile {
    filepath: string;
    originalFilename?: string | null;
    size: number;
}

export function getImageUploadFiles(rawFiles: UploadedImageFile | UploadedImageFile[] | undefined): UploadedImageFile[] {
    if (!rawFiles) return [];
    return (Array.isArray(rawFiles) ? rawFiles : [rawFiles])
        .filter((file) => !!file?.originalFilename);
}

async function detectImageExtension(filepath: string): Promise<string | null> {
    const file = await open(filepath, 'r');
    try {
        const header = Buffer.alloc(12);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        if (bytesRead >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
        if (bytesRead >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'jpg';
        if (bytesRead >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP') return 'webp';
        return null;
    } finally {
        await file.close();
    }
}

/** Store only real PNG/JPEG/WebP images; the browser-supplied MIME type is not trusted. */
export async function storeImageAttachments(
    rawFiles: UploadedImageFile | UploadedImageFile[] | undefined,
    owner: number,
    pathPrefix: string,
): Promise<ImageAttachment[]> {
    const files = getImageUploadFiles(rawFiles);
    if (files.length > IMAGE_ATTACHMENT_MAX_COUNT) {
        throw new ValidationError('attachments', null, '最多上传 ' + IMAGE_ATTACHMENT_MAX_COUNT + ' 张截图。');
    }
    if (files.some((file) => file.size <= 0 || file.size > IMAGE_ATTACHMENT_MAX_BYTES)) {
        throw new ValidationError('attachments', null, '单张截图不能超过 ' + IMAGE_ATTACHMENT_MAX_BYTES / 1024 / 1024 + ' MB。');
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > IMAGE_ATTACHMENT_MAX_TOTAL_BYTES) {
        throw new ValidationError('attachments', null, '截图总大小不能超过 ' + IMAGE_ATTACHMENT_MAX_TOTAL_BYTES / 1024 / 1024 + ' MB。');
    }
    if (!/^[a-zA-Z0-9/_-]+$/.test(pathPrefix) || pathPrefix.includes('..')) {
        throw new ValidationError('attachments');
    }

    const attachments: ImageAttachment[] = [];
    const storedPaths: string[] = [];
    try {
        for (const [index, file] of files.entries()) {
            const extension = await detectImageExtension(file.filepath);
            if (!extension) throw new ValidationError('attachments', null, '只支持 PNG、JPG 或 WebP 图片。');
            const id = randomUUID();
            const path = pathPrefix + '/' + id + '.' + extension;
            const filename = '截图' + (index + 1) + '.' + extension;
            await StorageModel.put(path, file.filepath, owner);
            storedPaths.push(path);
            if (!await StorageModel.getMeta(path)) throw new ValidationError('attachments', null, '截图保存失败，请重试。');
            attachments.push({ id, path, filename, size: file.size });
        }
        return attachments;
    } catch (error) {
        if (storedPaths.length) await StorageModel.del(storedPaths, owner).catch(() => undefined);
        throw error;
    }
}

export async function deleteImageAttachments(attachments: ImageAttachment[], operator: number) {
    const paths = Array.from(new Set((attachments || []).map((item) => item.path).filter(Boolean)));
    if (paths.length) await StorageModel.del(paths, operator);
}
