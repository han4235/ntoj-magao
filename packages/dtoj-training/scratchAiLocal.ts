import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const FIELDS = /^[A-Za-z][A-Za-z0-9]{0,40}$/;
const MAX_SCRATCH_AI_IMAGE_INDEX = 9999;
const IMAGE_STYLE_NAMES: Record<string, string> = {
    storybook_watercolor: '儿童绘本水彩',
    flat_vector: '扁平卡通矢量',
    crayon: '蜡笔彩铅',
    comic: '漫画分镜',
    '3d_cartoon': '明亮 3D 卡通',
};

export function scratchAiInbox(lessonId: string) {
    const root = process.env.SCRATCH_AI_INBOX
        || path.join(process.cwd(), 'packages/dtoj-training/scratch-ai-inbox');
    return path.join(root, lessonId);
}

function scratchAiKindInbox(lessonId: string, kind: 'image' | 'asset') {
    return path.join(scratchAiInbox(lessonId), kind === 'image' ? 'images' : 'assets');
}

export function scratchAiHostHint(lessonId: string, kind?: 'image' | 'asset') {
    const host = process.env.SCRATCH_AI_HOST_INBOX
        || '/Users/hanshilin/.codex/worktrees/message-screenshot-attachments/Hydro-magao/packages/dtoj-training/scratch-ai-inbox';
    const lessonInbox = path.join(host, lessonId);
    return kind ? path.join(lessonInbox, kind === 'image' ? 'images' : 'assets') : lessonInbox;
}

function scratchAiLegacyResultPath(lessonId: string, field: string, kind: 'image' | 'asset') {
    return path.join(scratchAiInbox(lessonId), `${field}.${kind}.png`);
}

async function fileExists(file: string) {
    try {
        await fs.access(file);
        return true;
    } catch (error: any) {
        if (error?.code === 'ENOENT') return false;
        throw error;
    }
}

function taskText(
    field: string,
    kind: 'image' | 'asset',
    label: string,
    course: string,
    lesson: string,
    source: string,
    aspectRatio: string,
    imageStyle: string,
    imageCount: number,
    imageMode: string,
    imageStartIndex: number,
) {
    const title = kind === 'asset' ? '生成素材' : '配图';
    const imageFiles = Array.from({ length: imageCount }, (_, index) => `${field}.image-${imageStartIndex + index}.png`);
    const files = kind === 'image' ? imageFiles : [`${field}.${kind}.png`];
    const ask = kind === 'asset'
        ? '请生成一张透明背景的 PNG，作为儿童 Scratch 的角色或道具。只有一个主体，造型简单，不要文字，不要边框，不要白底。'
        : imageMode === 'steps_grid'
            ? '请把课时步骤设计成一张清晰的步骤方格图：用连续、易读的格子表现操作顺序，格内按从左到右、从上到下排列并标注阿拉伯数字；角色和画面风格保持一致。严格根据原文，不增加或遗漏步骤。可用简短中文说明辅助理解，确保文字准确清楚。'
            : '请生成适合儿童 Scratch 课堂的配图，画面清楚，突出课时中的关键人物、场景和动作，不要大段文字。';
    return [
        `# ${title}`,
        '',
        `课程：${course}`,
        `课时：${lesson}`,
        `栏位：${label}`,
        `结果文件名：${files.join('、')}`,
        '',
        ask,
        ...(kind === 'image' ? [
            `生成数量：${imageCount} 张。每张单独生成一个 PNG，不要把多张合并成拼图。`,
            `配图类型：${imageMode === 'steps_grid' ? '步骤方格图' : '普通配图'}。`,
            `画幅比例：${aspectRatio}。`,
            `配图风格：${IMAGE_STYLE_NAMES[imageStyle] || IMAGE_STYLE_NAMES.storybook_watercolor}。`,
            '按结果文件名的序号分别保存图片；多张图的角色造型和整体风格保持一致。构图要适合课时页面展示，主要人物和关键物体不要贴近边缘。',
        ] : []),
        '把图片保存在本文件同一目录，文件名用上面的结果文件名。不要改课时正文。',
        '',
        '## 课时内容',
        '',
        source,
        '',
    ].join('\n');
}

export async function nextScratchAiImageIndex(lessonId: string, field: string) {
    if (!FIELDS.test(field)) throw new Error('这个栏位不能上传。');
    const dirs = [scratchAiKindInbox(lessonId, 'image'), scratchAiInbox(lessonId)];
    const namesByDir = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    }));
    let maxIndex = 0;
    for (const names of namesByDir) {
        for (const name of names) {
            const indexed = name.match(new RegExp(`^${field}\\.image-(\\d+)\\.png$`));
            if (indexed) maxIndex = Math.max(maxIndex, Number(indexed[1]));
            else if (name === `${field}.image.png`) maxIndex = Math.max(maxIndex, 1);
        }
    }
    return maxIndex + 1;
}

export async function scratchAiImageTaskIndexes(lessonId: string, field: string) {
    if (!FIELDS.test(field)) return [];
    const dirs = [scratchAiKindInbox(lessonId, 'image'), scratchAiInbox(lessonId)];
    const taskTexts = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readFile(path.join(dir, `${field}.image.md`), 'utf8');
        } catch (error: any) {
            if (error?.code === 'ENOENT') return null;
            throw error;
        }
    }));
    const task = taskTexts.find((value): value is string => value !== null);
    if (!task) return [];
    const indexes: number[] = [];
    const matcher = new RegExp(`${field}\\.image-(\\d+)\\.png`, 'g');
    while (true) {
        const matched = matcher.exec(task);
        if (!matched) break;
        const index = Number(matched[1]);
        if (Number.isInteger(index) && index >= 1 && index <= MAX_SCRATCH_AI_IMAGE_INDEX) indexes.push(index);
    }
    return Array.from(new Set(indexes));
}

interface ScratchAiTaskInput {
    lessonId: string;
    field: string;
    kind: 'image' | 'asset';
    label: string;
    course: string;
    lesson: string;
    source: string;
    aspectRatio?: string;
    imageStyle?: string;
    imageCount?: number;
    imageMode?: string;
}

export async function writeScratchAiTask(input: ScratchAiTaskInput) {
    if (!FIELDS.test(input.field)) throw new Error('这个栏位不能导出。');
    const imageCount = input.kind === 'image' ? Number(input.imageCount || 1) : 1;
    if (!Number.isInteger(imageCount) || imageCount < 1 || imageCount > 3) throw new Error('配图数量请选择 1 到 3 张。');
    const imageMode = input.imageMode === 'steps_grid' ? 'steps_grid' : 'illustration';
    const dir = scratchAiKindInbox(input.lessonId, input.kind);
    await fs.mkdir(dir, { recursive: true });
    const imageStartIndex = input.kind === 'image' ? await nextScratchAiImageIndex(input.lessonId, input.field) : 1;
    if (input.kind === 'image' && imageStartIndex + imageCount - 1 > MAX_SCRATCH_AI_IMAGE_INDEX) {
        throw new Error('这个内容块的配图数量已达到上限。');
    }
    const name = `${input.field}.${input.kind}.md`;
    const resultPath = path.join(dir, `${input.field}.${input.kind}.png`);
    const cancelledPath = path.join(dir, `.${input.field}.${input.kind}.cancelled`);
    let wasCancelled = false;
    try {
        await fs.access(cancelledPath);
        wasCancelled = true;
    } catch (error: any) {
        if (error?.code !== 'ENOENT') throw error;
    }
    if (input.kind === 'asset' || wasCancelled) await fs.rm(resultPath, { force: true });
    await fs.rm(cancelledPath, { force: true });
    const task = taskText(
        input.field, input.kind, input.label, input.course, input.lesson, input.source,
        input.aspectRatio || '16:9', input.imageStyle || 'storybook_watercolor', imageCount, imageMode, imageStartIndex,
    );
    await fs.writeFile(path.join(dir, name), task, 'utf8');
    const resultFiles = input.kind === 'image'
        ? Array.from({ length: imageCount }, (_, index) => `${input.field}.image-${imageStartIndex + index}.png`)
        : [`${input.field}.${input.kind}.png`];
    return {
        file: name,
        resultFile: resultFiles[0],
        resultFiles,
        folder: scratchAiHostHint(input.lessonId, input.kind),
    };
}

export interface ScratchAiMark {
    image?: boolean;
    asset?: boolean;
    imageReady?: boolean;
    assetReady?: boolean;
    imageCancelled?: boolean;
    assetCancelled?: boolean;
    imageLegacy?: boolean;
    assetLegacy?: boolean;
    imageIndexes?: number[];
}

export async function scratchAiMarks(lessonId: string): Promise<Record<string, ScratchAiMark>> {
    interface KindState {
        pending: boolean;
        ready: boolean;
        cancelled: boolean;
        readyIndexes: number[];
    }
    interface SourceState {
        image: KindState;
        asset: KindState;
    }
    const emptyState = (): SourceState => ({
        image: { pending: false, ready: false, cancelled: false, readyIndexes: [] },
        asset: { pending: false, ready: false, cancelled: false, readyIndexes: [] },
    });
    const sources: Record<string, { modern: SourceState, legacy: SourceState }> = {};
    const readSource = async (dir: string, source: 'modern' | 'legacy') => {
        let names: string[] = [];
        try {
            names = await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return;
            throw error;
        }
        for (const name of names) {
            const cancelled = name.match(/^\.([A-Za-z][A-Za-z0-9]{0,40})\.(image|asset)\.cancelled$/);
            const matched = name.match(/^([A-Za-z][A-Za-z0-9]{0,40})\.(image|asset)(?:-(\d+))?\.(md|png)$/);
            if (!matched && !cancelled) continue;
            const field = (matched || cancelled)![1];
            const kind = (matched || cancelled)![2] as 'image' | 'asset';
            const fieldSources = sources[field] ||= { modern: emptyState(), legacy: emptyState() };
            const state = fieldSources[source][kind];
            if (cancelled) state.cancelled = true;
            else if (matched![4] === 'md') state.pending = true;
            else {
                state.ready = true;
                state.readyIndexes.push(Number(matched![3] || 1));
            }
        }
    };
    await Promise.all([
        readSource(scratchAiKindInbox(lessonId, 'image'), 'modern'),
        readSource(scratchAiKindInbox(lessonId, 'asset'), 'modern'),
        readSource(scratchAiInbox(lessonId), 'legacy'),
    ]);
    const marks: Record<string, ScratchAiMark> = {};
    for (const [field, fieldSources] of Object.entries(sources)) {
        const mark = marks[field] ||= {};
        for (const kind of ['image', 'asset'] as const) {
            const modern = fieldSources.modern[kind];
            const legacy = fieldSources.legacy[kind];
            const pending = modern.pending || legacy.pending;
            const ready = (modern.ready && !modern.cancelled) || (legacy.ready && !legacy.cancelled);
            const preferLegacy = legacy.pending
                ? !modern.pending
                : modern.pending ? false : legacy.ready && !modern.ready;
            if (kind === 'image') {
                if (pending) mark.image = true;
                if (ready) mark.imageReady = true;
                const readyIndexes = [
                    ...(modern.ready && !modern.cancelled ? modern.readyIndexes : []),
                    ...(legacy.ready && !legacy.cancelled ? legacy.readyIndexes : []),
                ];
                if (readyIndexes.length) mark.imageIndexes = Array.from(new Set(readyIndexes)).sort((a, b) => a - b);
                if (modern.cancelled || legacy.cancelled) mark.imageCancelled = true;
                if (preferLegacy) mark.imageLegacy = true;
            } else {
                if (pending) mark.asset = true;
                if (ready) mark.assetReady = true;
                if (modern.cancelled || legacy.cancelled) mark.assetCancelled = true;
                if (preferLegacy) mark.assetLegacy = true;
            }
        }
    }
    return marks;
}

export function scratchAiResultPath(lessonId: string, field: string, kind: 'image' | 'asset', legacy = false) {
    if (!FIELDS.test(field)) return '';
    const dir = legacy ? scratchAiInbox(lessonId) : scratchAiKindInbox(lessonId, kind);
    return path.join(dir, `${field}.${kind}.png`);
}

export function scratchAiImageResultPath(lessonId: string, field: string, index: number, legacy = false) {
    if (!FIELDS.test(field) || !Number.isInteger(index) || index < 1 || index > MAX_SCRATCH_AI_IMAGE_INDEX) return '';
    const dir = legacy ? scratchAiInbox(lessonId) : scratchAiKindInbox(lessonId, 'image');
    return path.join(dir, `${field}.image-${index}.png`);
}

export async function saveScratchAiPng(lessonId: string, field: string, kind: 'image' | 'asset', png: Buffer, imageIndex?: number) {
    const target = kind === 'image' && imageIndex
        ? scratchAiImageResultPath(lessonId, field, imageIndex)
        : scratchAiResultPath(lessonId, field, kind);
    if (!target) throw new Error('这个栏位不能上传。');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, png);
    return target;
}

export async function completeScratchAiTask(lessonId: string, field: string, kind: 'image' | 'asset') {
    const result = scratchAiResultPath(lessonId, field, kind);
    if (!result) throw new Error('这个栏位不能上传。');
    const legacyDir = scratchAiInbox(lessonId);
    await Promise.all([
        fs.rm(path.join(path.dirname(result), `${field}.${kind}.md`), { force: true }),
        fs.rm(path.join(path.dirname(result), `.${field}.${kind}.cancelled`), { force: true }),
        fs.rm(path.join(legacyDir, `${field}.${kind}.md`), { force: true }),
        fs.rm(path.join(legacyDir, `.${field}.${kind}.cancelled`), { force: true }),
    ]);
}

export async function cancelScratchAiTask(lessonId: string, field: string, kind: 'image' | 'asset') {
    const result = scratchAiResultPath(lessonId, field, kind);
    if (!result) throw new Error('这个栏位不能取消。');
    const marks = await scratchAiMarks(lessonId);
    const mark = marks[field] || {};
    const pending = kind === 'image' ? mark.image : mark.asset;
    const ready = kind === 'image' ? mark.imageReady : mark.assetReady;
    if (!pending) return { cancelled: false, ready: !!ready };

    const modernDir = path.dirname(result);
    const legacyDir = scratchAiInbox(lessonId);
    const modernTask = path.join(modernDir, `${field}.${kind}.md`);
    const legacyTask = path.join(legacyDir, `${field}.${kind}.md`);
    const dir = await fileExists(modernTask) ? modernDir : await fileExists(legacyTask) ? legacyDir : modernDir;
    const resultInTaskDir = path.join(dir, `${field}.${kind}.png`);
    await fs.rm(path.join(dir, `${field}.${kind}.md`), { force: true });
    let taskResultReady = await fileExists(resultInTaskDir);
    if (kind === 'image') {
        try {
            const names = await fs.readdir(dir);
            taskResultReady ||= names.some((name) => name.startsWith(`${field}.image-`) && name.endsWith('.png'));
        } catch (error: any) {
            if (error?.code !== 'ENOENT') throw error;
        }
    }
    if (kind === 'asset' || !taskResultReady) {
        await fs.rm(resultInTaskDir, { force: true });
        await fs.writeFile(path.join(dir, `.${field}.${kind}.cancelled`), 'cancelled', 'utf8');
    }
    const after = (await scratchAiMarks(lessonId))[field] || {};
    return { cancelled: true, ready: kind === 'image' ? !!after.imageReady : !!after.assetReady };
}

export async function removeScratchAiResult(lessonId: string, field: string, kind: 'image' | 'asset') {
    if (!FIELDS.test(field)) return;
    const dirs = [scratchAiKindInbox(lessonId, kind), scratchAiInbox(lessonId)];
    const removals: Promise<unknown>[] = [
        fs.rm(scratchAiResultPath(lessonId, field, kind), { force: true }),
        fs.rm(scratchAiLegacyResultPath(lessonId, field, kind), { force: true }),
    ];
    if (kind === 'image') {
        const namesByDir = await Promise.all(dirs.map(async (dir) => {
            try {
                return await fs.readdir(dir);
            } catch (error: any) {
                if (error?.code === 'ENOENT') return [];
                throw error;
            }
        }));
        for (let dirIndex = 0; dirIndex < dirs.length; dirIndex += 1) {
            for (const name of namesByDir[dirIndex]) {
                if (new RegExp(`^${field}\\.image-\\d+\\.png$`).test(name)) removals.push(fs.rm(path.join(dirs[dirIndex], name), { force: true }));
            }
        }
    }
    await Promise.all(removals);
}

export async function promoteLegacyScratchAiResult(lessonId: string, field: string, kind: 'image' | 'asset') {
    if (!FIELDS.test(field)) return;
    const legacy = scratchAiLegacyResultPath(lessonId, field, kind);
    const modern = scratchAiResultPath(lessonId, field, kind);
    await fs.mkdir(path.dirname(modern), { recursive: true });
    try {
        await fs.copyFile(legacy, modern, fsConstants.COPYFILE_EXCL);
        await fs.rm(legacy, { force: true });
    } catch (error: any) {
        if (error?.code !== 'ENOENT' && error?.code !== 'EEXIST') throw error;
    }
}

export async function removeScratchAiImageResult(lessonId: string, field: string, index: number) {
    if (!FIELDS.test(field) || !Number.isInteger(index) || index < 1 || index > MAX_SCRATCH_AI_IMAGE_INDEX) return;
    const paths = [
        scratchAiImageResultPath(lessonId, field, index),
        scratchAiImageResultPath(lessonId, field, index, true),
    ];
    if (index === 1) {
        paths.push(
            scratchAiResultPath(lessonId, field, 'image'),
            scratchAiResultPath(lessonId, field, 'image', true),
        );
    }
    await Promise.all(Array.from(new Set(paths.filter(Boolean))).map((file) => fs.rm(file, { force: true })));
}

export async function removeScratchAiImage(lessonId: string, field: string) {
    if (!FIELDS.test(field)) return;
    const legacyDir = scratchAiInbox(lessonId);
    const imageDir = scratchAiKindInbox(lessonId, 'image');
    const assetDir = scratchAiKindInbox(lessonId, 'asset');
    const indexedRemovals: Promise<unknown>[] = [];
    const dirs = [imageDir, legacyDir];
    const namesByDir = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    }));
    for (let dirIndex = 0; dirIndex < dirs.length; dirIndex += 1) {
        for (const name of namesByDir[dirIndex]) {
            if (new RegExp(`^${field}\\.image-\\d+\\.png$`).test(name)) indexedRemovals.push(fs.rm(path.join(dirs[dirIndex], name), { force: true }));
        }
    }
    await Promise.all([
        ...indexedRemovals,
        fs.rm(path.join(imageDir, `${field}.image.png`), { force: true }),
        fs.rm(path.join(imageDir, `${field}.image.md`), { force: true }),
        fs.rm(path.join(imageDir, `.${field}.image.cancelled`), { force: true }),
        fs.rm(path.join(assetDir, `${field}.asset.png`), { force: true }),
        fs.rm(path.join(assetDir, `${field}.asset.md`), { force: true }),
        fs.rm(path.join(assetDir, `.${field}.asset.cancelled`), { force: true }),
        fs.rm(path.join(legacyDir, `${field}.image.png`), { force: true }),
        fs.rm(path.join(legacyDir, `${field}.image.md`), { force: true }),
        fs.rm(path.join(legacyDir, `.${field}.image.cancelled`), { force: true }),
        fs.rm(path.join(legacyDir, `${field}.asset.png`), { force: true }),
        fs.rm(path.join(legacyDir, `${field}.asset.md`), { force: true }),
        fs.rm(path.join(legacyDir, `.${field}.asset.cancelled`), { force: true }),
    ]);
}
