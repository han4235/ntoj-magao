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

const IMAGE_ASPECT_RATIOS = new Set(['16:9', '4:3', '1:1', '3:4']);

interface ScratchAiImageSettings {
    imageCount: number;
    imageMode: 'illustration' | 'steps_grid' | 'blocks';
    aspectRatio: string;
    imageStyle: string;
}

export type ScratchAiAssetType = 'backdrop' | 'character' | 'prop';

export interface ScratchAiAssetItem {
    name: string;
    type: ScratchAiAssetType;
    costume?: string;
}

interface ScratchAiAssetSettings {
    promptMode: 'context' | 'custom';
    prompt: string;
    spriteStyle: string;
    items: ScratchAiAssetItem[];
}

interface ScratchAiAssetTask {
    settings: ScratchAiAssetSettings;
    taskItems: ScratchAiAssetItem[];
    completedCount: number;
    ownerField?: string;
}

function normalizeAssetItems(items: unknown[]): ScratchAiAssetItem[] {
    return items.map((item) => {
        if (typeof item === 'string') return { name: item, type: 'character' as const };
        if (item && typeof item === 'object' && 'name' in item) {
            const value = item as { name?: unknown, type?: unknown };
            const costume = String((value as { costume?: unknown }).costume || '').trim().slice(0, 20);
            return {
                name: String(value.name || ''),
                type: value.type === 'backdrop' ? 'backdrop' as const : value.type === 'prop' ? 'prop' as const : 'character' as const,
                ...(costume ? { costume } : {}),
            };
        }
        return { name: '', type: 'character' as const };
    });
}

function imageSettingsFromTask(taskText: string): ScratchAiImageSettings {
    const countMatch = taskText.match(/^生成数量：(\d+) 张/m);
    const count = Number(countMatch?.[1]);
    const ratioMatch = taskText.match(/^画幅比例：([^\s。]+)(?:。)?$/m);
    const styleMatch = taskText.match(/^配图风格：([^\n]+)$/m);
    const styleName = styleMatch?.[1].replace(/。$/, '').trim();
    const imageStyle = Object.entries(IMAGE_STYLE_NAMES).find(([, name]) => name === styleName)?.[0];
    const mode = taskText.match(/^配图类型：([^\n]+)$/m)?.[1].replace(/。$/, '').trim();

    return {
        imageCount: Number.isInteger(count) && count >= 1 && count <= 3 ? count : 1,
        imageMode: mode === '步骤方格图' ? 'steps_grid' : mode === '积木图' ? 'blocks' : 'illustration',
        aspectRatio: ratioMatch && IMAGE_ASPECT_RATIOS.has(ratioMatch[1]) ? ratioMatch[1] : '16:9',
        imageStyle: imageStyle || 'storybook_watercolor',
    };
}

function assetTaskFromValue(value: any): ScratchAiAssetTask | null {
    const parsed = value?.settings || value;
    if (
        (parsed?.promptMode !== 'context' && parsed?.promptMode !== 'custom')
        || typeof parsed.prompt !== 'string'
        || !Array.isArray(parsed.items)
        || !parsed.items.every((item: unknown) => typeof item === 'string' || (item && typeof item === 'object' && 'name' in item))
    ) return null;
    const settings: ScratchAiAssetSettings = {
        promptMode: parsed.promptMode,
        prompt: parsed.prompt,
        spriteStyle: IMAGE_STYLE_NAMES[parsed.spriteStyle] ? parsed.spriteStyle : 'storybook_watercolor',
        items: normalizeAssetItems(parsed.items),
    };
    const taskItems = Array.isArray(value.taskItems)
        ? normalizeAssetItems(value.taskItems)
        : settings.items;
    const completedCount = Number.isInteger(value.completedCount)
        ? Math.max(0, Math.min(settings.items.length, value.completedCount))
        : 0;
    return {
        settings,
        taskItems,
        completedCount,
        ownerField: typeof value.ownerField === 'string' ? value.ownerField : undefined,
    };
}

function assetTaskFromText(taskText: string): ScratchAiAssetTask {
    const encoded = taskText.match(/^<!-- scratch-ai-asset-settings:(.+) -->$/m)?.[1];
    if (encoded) {
        try {
            const parsed = assetTaskFromValue(JSON.parse(encoded));
            if (parsed) return parsed;
        } catch {
            // Fall back to the readable task sections for older or edited task files.
        }
    }
    const promptSection = taskText.match(/^## 素材提示词\n([\s\S]*?)(?=\n## 生成什么素材)/m)?.[1] || '';
    const itemsSection = taskText.match(/^## 生成什么素材\n([\s\S]*?)(?=\n## 课时内容)/m)?.[1] || '';
    const promptMode = /^提示词方式：自己填写提示词$/m.test(promptSection) || /^提示词方式：自己填写$/m.test(promptSection) ? 'custom' : 'context';
    const prompt = promptSection.match(/^自填提示词：\n```text\n([\s\S]*?)\n```/m)?.[1]?.trim() || '';
    const spriteStyleName = taskText.match(/^角色\/道具风格：([^\n]+)$/m)?.[1]?.trim();
    const spriteStyle = Object.entries(IMAGE_STYLE_NAMES).find(([, name]) => name === spriteStyleName)?.[0] || 'storybook_watercolor';
    const items = Array.from(itemsSection.matchAll(/^\d+\.\s+(.+)$/gm), (match) => {
        const item = match[1].trim();
        const type = item.match(/类型：(舞台背景|角色|道具|角色\/道具)/)?.[1];
        const costume = item.match(/造型：([^，）)]+)/)?.[1]?.trim().slice(0, 20) || '';
        return {
            name: item.replace(/\s*[（(]类型：[\s\S]*$/, '').trim(),
            type: type === '舞台背景' ? 'backdrop' as const : type === '道具' ? 'prop' as const : 'character' as const,
            ...(costume ? { costume } : {}),
        };
    }).filter((item) => item.name);
    const settings = { promptMode, prompt, spriteStyle, items };
    return { settings, taskItems: items, completedCount: 0 };
}

// 配图、素材和分步任务放在数据盘。本机 ./data/file 与线上 /opt/oj/file 都挂到 /data/file，重建容器不会丢掉。
const SCRATCH_AI_STORE = '/data/file/hydro/scratch-ai-inbox';
const SCRATCH_AI_HOST_STORE = '/Users/hanshilin/Desktop/hanshilin/magao/NOI/Hydro-magao/install/docker/data/file/hydro/scratch-ai-inbox';

export function scratchAiInboxRoot() {
    return process.env.SCRATCH_AI_INBOX || SCRATCH_AI_STORE;
}

export function scratchAiInbox(lessonId: string) {
    return path.join(scratchAiInboxRoot(), lessonId);
}

export async function removeScratchAiInboxes(lessonIds: string[]) {
    const root = path.resolve(scratchAiInboxRoot());
    if (root === path.parse(root).root) return;
    await Promise.all(Array.from(new Set(lessonIds)).map((lessonId) => {
        if (!/^[a-f\d]{24}$/i.test(lessonId)) return Promise.resolve();
        const dir = path.resolve(root, lessonId);
        if (path.dirname(dir) !== root) return Promise.resolve();
        return fs.rm(dir, { recursive: true, force: true });
    }));
}

function scratchAiKindInbox(lessonId: string, kind: 'image' | 'asset') {
    return path.join(scratchAiInbox(lessonId), kind === 'image' ? 'images' : 'assets');
}

function scratchStepInbox(lessonId: string) {
    return path.join(scratchAiInbox(lessonId), 'steps');
}

export function scratchStepTaskPaths(lessonId: string, blockId: string, index: number) {
    if ((!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(blockId) && !/^block[a-f0-9]{12}$/i.test(blockId))
        || !Number.isInteger(index) || index < 1 || index > MAX_SCRATCH_AI_IMAGE_INDEX) return null;
    const dir = scratchStepInbox(lessonId);
    const base = `${blockId}.step-${index}`;
    return { dir, task: path.join(dir, `${base}.md`), result: path.join(dir, `${base}.sb3`) };
}

export async function writeScratchStepTask(input: {
    lessonId: string, blockId: string, index: number, course: string, lesson: string, title: string, lines: string[],
    sprites?: string[], backdrops?: string[],
}) {
    const paths = scratchStepTaskPaths(input.lessonId, input.blockId, input.index);
    if (!paths) throw new Error('这一步不能生成。');
    await fs.mkdir(paths.dir, { recursive: true });
    const steps = input.lines.map((line, index) => `${index + 1}. ${line}${index + 1 === input.index ? '（本步要生成）' : ''}`).join('\n');
    const resultName = `${input.blockId}.step-${input.index}.sb3`;
    const hostRoot = process.env.SCRATCH_AI_HOST_INBOX || SCRATCH_AI_HOST_STORE;
    const resultPath = path.join(hostRoot, input.lessonId, 'steps', resultName);
    const task = [
        `# ${input.title} · 第 ${input.index} 步`,
        '',
        `课程：${input.course}`,
        `课时：${input.lesson}`,
        `结果文件名：${resultName}`,
        `结果路径：${resultPath}`,
        '',
        '请用 Codex 阅读本任务，按本课实际步骤生成一个 Scratch 3 的 .sb3，不要套用固定课例。',
        '只做到标了「本步要生成」的这一步，包含前面各步已经完成的效果，不要提前做后面的步骤。',
        '把分步当作有意义的学习增量：本步代码应实现本步明确写出的新动作、交互或可验证成果。若本步只有概念说明、复习或提示，没有独立实验成果，不要伪造新代码；在任务记录中指出它应并入哪一个相邻步骤。',
        '本步新增的积木必须与本步文字和积木图一致。先解释本步要学的新积木，再把它接入当前作品；连续构成同一事件或完整脚本的积木一起搭好。保留前序效果，只新增本步内容，不提前实现后续效果。',
        '若本步涉及多个角色或道具，按本步交互逻辑一并搭建相关脚本，不按角色或道具拆分代码阶段。',
        '舞台、角色和积木都要能在 Scratch 里打开并运行。角色、道具、背景使用下面列出的已有素材名称；没有列出的就按课文新建。',
        '完成后把 .sb3 写到「结果路径」，文件名必须与「结果文件名」一致。不要只写说明。',
        '',
        '## 已有角色',
        (input.sprites && input.sprites.length ? input.sprites.map((name) => `- ${name}`).join('\n') : '- 无'),
        '',
        '## 已有背景',
        (input.backdrops && input.backdrops.length ? input.backdrops.map((name) => `- ${name}`).join('\n') : '- 无'),
        '',
        '## 分步做',
        steps,
        '',
    ].join('\n');
    await fs.writeFile(paths.task, task, 'utf8');
    return { file: `${input.blockId}.step-${input.index}.md`, resultFile: resultName };
}

export async function scratchStepTaskPending(lessonId: string, blockId: string, index: number) {
    const paths = scratchStepTaskPaths(lessonId, blockId, index);
    if (!paths) return false;
    try {
        await fs.access(paths.task);
        return true;
    } catch (error: any) {
        if (error?.code === 'ENOENT') return false;
        throw error;
    }
}

export async function readScratchStepResult(lessonId: string, blockId: string, index: number) {
    const paths = scratchStepTaskPaths(lessonId, blockId, index);
    if (!paths) return null;
    try {
        return await fs.readFile(paths.result);
    } catch (error: any) {
        if (error?.code === 'ENOENT') return null;
        throw error;
    }
}

export async function removeScratchStepTask(lessonId: string, blockId: string, index: number) {
    const paths = scratchStepTaskPaths(lessonId, blockId, index);
    if (!paths) return;
    await fs.rm(paths.task, { force: true });
    await fs.rm(paths.result, { force: true });
}

export function scratchAiHostHint(lessonId: string, kind?: 'image' | 'asset') {
    const host = process.env.SCRATCH_AI_HOST_INBOX || SCRATCH_AI_HOST_STORE;
    const lessonInbox = path.join(host, lessonId);
    return kind ? path.join(lessonInbox, kind === 'image' ? 'images' : 'assets') : lessonInbox;
}

function scratchAiLegacyResultPath(lessonId: string, field: string, kind: 'image' | 'asset') {
    return path.join(scratchAiInbox(lessonId), `${field}.${kind}.png`);
}

export function scratchAiAssetResultPath(lessonId: string, field: string, index: number, legacy = false) {
    if (!FIELDS.test(field) || !Number.isInteger(index) || index < 1 || index > MAX_SCRATCH_AI_IMAGE_INDEX) return '';
    const dir = legacy ? scratchAiInbox(lessonId) : scratchAiKindInbox(lessonId, 'asset');
    return path.join(dir, `${field}.asset-${index}.png`);
}

function scratchAiAssetStatePath(lessonId: string, field: string) {
    return path.join(scratchAiKindInbox(lessonId, 'asset'), `.${field}.asset-state.json`);
}

async function readScratchAiAssetState(lessonId: string, field: string) {
    try {
        return assetTaskFromValue(JSON.parse(await fs.readFile(scratchAiAssetStatePath(lessonId, field), 'utf8')));
    } catch (error: any) {
        if (error?.code === 'ENOENT') return null;
        throw error;
    }
}

async function writeScratchAiAssetState(lessonId: string, field: string, state: ScratchAiAssetTask) {
    const file = scratchAiAssetStatePath(lessonId, field);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(state), 'utf8');
}

async function scratchAiAssetResultCount(lessonId: string, field: string) {
    const dirs = [scratchAiKindInbox(lessonId, 'asset'), scratchAiInbox(lessonId)];
    const namesByDir = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    }));
    const indexes = new Set<number>();
    for (const names of namesByDir) {
        for (const name of names) {
            const match = name.match(new RegExp(`^${field}\\.asset-(\\d+)\\.png$`));
            if (match) indexes.add(Number(match[1]));
            else if (name === `${field}.asset.png`) indexes.add(1);
        }
    }
    return indexes.size;
}

async function removeScratchAiAssetFiles(lessonId: string, field: string) {
    const dirs = [scratchAiKindInbox(lessonId, 'asset'), scratchAiInbox(lessonId)];
    const namesByDir = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    }));
    const removals = namesByDir.flatMap((names, index) => names
        .filter((name) => new RegExp(`^${field}\\.asset(?:-\\d+)?\\.png$`).test(name))
        .map((name) => fs.rm(path.join(dirs[index], name), { force: true })));
    await Promise.all(removals);
}

async function removeScratchAiAssetTaskFiles(lessonId: string, field: string) {
    const dirs = [scratchAiKindInbox(lessonId, 'asset'), scratchAiInbox(lessonId)];
    const namesByDir = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    }));
    const removals = namesByDir.flatMap((names, index) => names
        .filter((name) => new RegExp(`^${field}\\.asset(?:-\\d+)?\\.(?:png|md)$`).test(name)
            || name === `.${field}.asset-state.json`
            || name === `.${field}.asset.cancelled`)
        .map((name) => fs.rm(path.join(dirs[index], name), { force: true })));
    const referencesDir = path.join(scratchAiKindInbox(lessonId, 'asset'), 'references');
    try {
        const references = await fs.readdir(referencesDir);
        for (const reference of references.filter((name) => name === field || name.startsWith(`${field}-`))) {
            removals.push(fs.rm(path.join(referencesDir, reference), { recursive: true, force: true }));
        }
    } catch (error: any) {
        if (error?.code !== 'ENOENT') throw error;
    }
    await Promise.all(removals);
}

export async function removeScratchAiAssetOutput(lessonId: string, field: string, index: number) {
    if (!FIELDS.test(field) || !Number.isInteger(index) || index < 1 || index > MAX_SCRATCH_AI_IMAGE_INDEX) return;
    const state = await readScratchAiAssetState(lessonId, field);
    if (state?.ownerField) {
        await removeScratchAiAssetTaskFiles(lessonId, field);
        return;
    }

    const dirs = [scratchAiKindInbox(lessonId, 'asset'), scratchAiInbox(lessonId)];
    const filenames = [`${field}.asset-${index}.png`, ...(index === 1 ? [`${field}.asset.png`] : [])];
    await Promise.all(dirs.flatMap((dir) => filenames.map((name) => fs.rm(path.join(dir, name), { force: true }))));

    const referencesDir = path.join(scratchAiKindInbox(lessonId, 'asset'), 'references');
    try {
        const references = await fs.readdir(referencesDir);
        await Promise.all(references.filter((name) => name === field || name.startsWith(`${field}-`)).flatMap((reference) => (
            ['assets', 'legacy'].flatMap((source) => filenames.map((filename) => fs.rm(
                path.join(referencesDir, reference, source, filename), { force: true },
            )))
        )));
    } catch (error: any) {
        if (error?.code !== 'ENOENT') throw error;
    }

    if (state) {
        const taskItemIndex = index - 1;
        const settingsIndex = state.completedCount + taskItemIndex;
        state.taskItems = state.taskItems.filter((_, itemIndex) => itemIndex !== taskItemIndex);
        state.settings.items = state.settings.items.filter((_, itemIndex) => itemIndex !== settingsIndex);
        if (!state.taskItems.length && !state.completedCount) {
            await removeScratchAiAssetTaskFiles(lessonId, field);
        } else {
            await writeScratchAiAssetState(lessonId, field, state);
        }
    }
}

async function archiveScratchAiAssetFiles(lessonId: string, field: string) {
    const dirs = [scratchAiKindInbox(lessonId, 'asset'), scratchAiInbox(lessonId)];
    const namesByDir = await Promise.all(dirs.map(async (dir) => {
        try {
            return await fs.readdir(dir);
        } catch (error: any) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
    }));
    const files = namesByDir.flatMap((names, index) => names
        .filter((name) => new RegExp(`^${field}\\.asset(?:-\\d+)?\\.png$`).test(name))
        .map((name) => ({ dir: dirs[index], source: index === 0 ? 'assets' : 'legacy', name })));
    if (!files.length) return;

    const referencesDir = path.join(scratchAiKindInbox(lessonId, 'asset'), 'references');
    await fs.mkdir(referencesDir, { recursive: true });
    const archiveDir = await fs.mkdtemp(path.join(referencesDir, `${field}-`));
    await Promise.all(files.map(async ({ dir, source, name }) => {
        const targetDir = path.join(archiveDir, source);
        await fs.mkdir(targetDir, { recursive: true });
        await fs.rename(path.join(dir, name), path.join(targetDir, name));
    }));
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
    imageSize: string,
    assetSettings: ScratchAiAssetSettings,
    assetTaskItems: ScratchAiAssetItem[],
    assetCompletedCount: number,
    assetOwnerField: string,
) {
    const title = kind === 'asset' ? '生成素材' : '配图';
    const imageField = assetOwnerField || field;
    const imageFiles = Array.from({ length: imageCount }, (_, index) => `${field}.image-${imageStartIndex + index}.png`);
    const assetFiles = assetTaskItems.map((_, index) => `${field}.asset-${index + 1}.png`);
    const files = kind === 'image' ? imageFiles : assetFiles;
    const blocksImage = kind === 'image' && imageMode === 'blocks';
    const ask = kind === 'asset'
        ? '请按每项素材的类型要求，为 Scratch 项目生成清晰易辨认的舞台背景、角色或道具素材。'
        : blocksImage
            ? '请只画 Scratch 积木，也就是这段课堂任务的代码。白底，积木按 Scratch 常见配色：运动蓝色、外观紫色、声音粉色、事件黄色、控制橙色。积木上下咬合。若正文有“积木图：”一行，只画这一行列出的积木，白框里的数字和文字与这一行一致。没有这一行时，白框与课时正文里的 1. 2. 3. 一致。不要多画正文没有的积木。不要画角色、舞台、故事场景，也不要画成水彩或卡通插画。'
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
        ...(kind === 'asset' ? [`<!-- scratch-ai-asset-settings:${JSON.stringify({
            ...assetSettings, taskItems: assetTaskItems, completedCount: assetCompletedCount,
            ownerField: assetOwnerField || undefined,
        })} -->`] : []),
        '',
        ask,
        ...(kind === 'image' ? [
            `生成数量：${imageCount} 张。每张单独生成一个 JPEG，不要透明背景，不要把多张合并成拼图。`,
            `配图类型：${blocksImage ? '积木图' : imageMode === 'steps_grid' ? '步骤方格图' : '普通配图'}。`,
            `画幅比例：${aspectRatio}。`,
            ...(imageSize ? [`输出尺寸：${imageSize} 像素。按这个像素大小出 JPEG，不要另改分辨率。`] : []),
            ...(blocksImage
                ? ['配图风格：Scratch 积木。只画积木代码，不要套用水彩、卡通或故事画风。']
                : [
                    `配图风格：${IMAGE_STYLE_NAMES[imageStyle] || IMAGE_STYLE_NAMES.storybook_watercolor}。`,
                    '按结果文件名的序号分别保存图片；多张图的角色造型和整体风格保持一致。构图要适合课时页面展示，主要人物和关键物体不要贴近边缘。',
                ]),
        ] : []),
        ...(kind === 'asset' ? [
            '',
            '## 素材提示词',
            `提示词方式：${assetSettings.promptMode === 'custom' ? '自己填写提示词' : 'AI文本润色（结合配图和配文）'}`,
            ...(assetSettings.promptMode === 'custom'
                ? ['自填提示词：', '```text', assetSettings.prompt, '```']
                : [
                    `结合“课时内容”和所属内容块的配图生成，配图目录为 ../images/，文件名为 ${imageField}.image-*.png。`,
                    '生成前先观察配图并结合课时配文，逐项润色、补全素材描述；若没有匹配配图，以配文为准。',
                    '保留课时设定、角色身份和动作，不添加与内容无关的细节。',
                ]),
            `角色/道具风格：${IMAGE_STYLE_NAMES[assetSettings.spriteStyle] || IMAGE_STYLE_NAMES.storybook_watercolor}`,
            '若本目录 references/ 下有历史素材 PNG，可参考其角色造型、配色和画风；历史文件只作参考，不要覆盖或删除。',
            '',
            '## 生成什么素材',
            ...assetTaskItems.map((item, index) => {
                const size = item.type === 'backdrop'
                    ? '输出尺寸 480×360 像素，不透明，按 4:3 画满，保存为 256 色 PNG'
                    : item.type === 'prop'
                        ? '输出尺寸最长边 97 像素，透明背景，保存为带透明的 256 色 PNG'
                        : '输出尺寸最长边 220 像素，透明背景，保存为带透明的 256 色 PNG';
                const typeName = item.type === 'backdrop' ? '舞台背景' : item.type === 'prop' ? '道具' : '角色';
                const costume = item.costume ? `造型：${item.costume}，` : '';
                return `${index + 1}. ${item.name}（类型：${typeName}，${costume}${size}。按这个像素大小出图，不要另改分辨率。）`;
            }),
            ...(assetTaskItems.length > 1 && assetTaskItems.every((item) => item.type === 'character' && item.costume && item.name === assetTaskItems[0].name)
                ? [`以上 ${assetTaskItems.length} 张图是同一个角色「${assetTaskItems[0].name}」的不同造型。每张只画括号里的那一套造型，脸、体型和画风保持同一个人。按结果文件名分别保存，不要画成两个角色，也不要合成一张图。`]
                : []),
            '',
            assetOwnerField
                ? '当前独立任务卡只生成这一项，单独保存为一张 256 色 PNG，不要把多个素材合并。角色和道具保留透明背景；舞台背景不使用透明背景，按 480×360 完整绘制。'
                : '清单中的每一项单独生成一张 256 色 PNG，不要把多个素材合并到一张图。角色和道具保留透明背景；舞台背景不使用透明背景，按 480×360 完整绘制。按“结果文件名”中的顺序保存全部 PNG。',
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
    imageSize?: string;
    assetPromptMode?: string;
    assetPrompt?: string;
    assetSpriteStyle?: string;
    assetItems?: ScratchAiAssetItem[];
    assetOwnerField?: string;
}

export async function writeScratchAiTask(input: ScratchAiTaskInput) {
    if (!FIELDS.test(input.field)) throw new Error('这个栏位不能导出。');
    const imageCount = input.kind === 'image' ? Number(input.imageCount || 1) : 1;
    if (!Number.isInteger(imageCount) || imageCount < 1 || imageCount > 3) throw new Error('配图数量请选择 1 到 3 张。');
    const imageMode = input.imageMode === 'steps_grid' ? 'steps_grid' : input.imageMode === 'blocks' ? 'blocks' : 'illustration';
    const assetSettings: ScratchAiAssetSettings = {
        promptMode: input.assetPromptMode === 'custom' ? 'custom' : 'context',
        prompt: String(input.assetPrompt || '').trim(),
        spriteStyle: IMAGE_STYLE_NAMES[input.assetSpriteStyle || ''] ? input.assetSpriteStyle! : 'storybook_watercolor',
        items: normalizeAssetItems(input.assetItems || [])
            .map((item) => ({ ...item, name: item.name.trim().replace(/\s+/g, ' ') }))
            .filter((item) => item.name),
    };
    let assetTaskItems = assetSettings.items;
    let assetCompletedCount = 0;
    if (input.kind === 'asset' && !assetSettings.items.length) throw new Error('请填写要生成的素材。');
    const sameCharacter = assetSettings.items.length > 1
        && assetSettings.items.length <= 6
        && assetSettings.items.every((item) => item.type === 'character' && item.costume && item.name === assetSettings.items[0].name);
    if (input.kind === 'asset' && input.assetOwnerField && assetSettings.items.length !== 1 && !sameCharacter) {
        throw new Error('每个新素材任务只能生成一项素材。角色可以在同一张卡里填写多套造型。');
    }
    if (input.kind === 'asset' && assetSettings.items.some((item) => item.name.length > 200)) throw new Error('素材描述不能超过 200 个字符。');
    if (assetSettings.promptMode === 'custom' && !assetSettings.prompt) throw new Error('请填写自定义素材提示词。');
    if (assetSettings.prompt.length > 4000) throw new Error('自定义素材提示词不能超过 4000 个字符。');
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
    if (input.kind === 'asset') {
        const previous = await readScratchAiAssetState(input.lessonId, input.field);
        const previousCount = previous?.completedCount ?? await scratchAiAssetResultCount(input.lessonId, input.field);
        if (input.assetOwnerField && (
            previous
            || previousCount > 0
            || await fileExists(path.join(dir, name))
        )) throw new Error('这个独立素材任务编号已经使用过，请新建一张任务卡。');
        const prefixMatches = !previous || assetSettings.items.slice(0, previousCount).every((item, index) => {
            const completedItem = previous.settings.items[index];
            return completedItem && item.name === completedItem.name && item.type === completedItem.type;
        });
        if (previousCount > 0 && assetSettings.items.length > previousCount && prefixMatches) {
            assetTaskItems = assetSettings.items.slice(previousCount);
            assetCompletedCount = previousCount;
        }
        await writeScratchAiAssetState(input.lessonId, input.field, {
            settings: assetSettings,
            taskItems: assetTaskItems,
            completedCount: assetCompletedCount,
            ownerField: input.assetOwnerField || undefined,
        });
        if (!input.assetOwnerField) await archiveScratchAiAssetFiles(input.lessonId, input.field);
    } else if (wasCancelled) await fs.rm(resultPath, { force: true });
    await fs.rm(cancelledPath, { force: true });
    if (input.kind === 'asset') await fs.rm(path.join(scratchAiInbox(input.lessonId), `.${input.field}.asset.cancelled`), { force: true });
    const task = taskText(
        input.field, input.kind, input.label, input.course, input.lesson, input.source,
        input.aspectRatio || '16:9', input.imageStyle || 'storybook_watercolor', imageCount, imageMode, imageStartIndex,
        input.imageSize || '',
        assetSettings, assetTaskItems, assetCompletedCount, input.assetOwnerField || '',
    );
    await fs.writeFile(path.join(dir, name), task, 'utf8');
    scratchAiMarkCache.delete(input.lessonId);
    const resultFiles = input.kind === 'image'
        ? Array.from({ length: imageCount }, (_, index) => `${input.field}.image-${imageStartIndex + index}.png`)
        : assetTaskItems.map((_, index) => `${input.field}.asset-${index + 1}.png`);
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
    imageSettings?: ScratchAiImageSettings;
    assetIndexes?: number[];
    assetSettings?: ScratchAiAssetSettings;
    assetTaskItems?: ScratchAiAssetItem[];
    assetOwnerField?: string;
}

const scratchAiMarkCache = new Map<string, { at: number, marks: Record<string, ScratchAiMark> }>();

export async function scratchAiMarks(lessonId: string): Promise<Record<string, ScratchAiMark>> {
    const cached = scratchAiMarkCache.get(lessonId);
    if (cached && Date.now() - cached.at < 15_000) return cached.marks;
    interface KindState {
        pending: boolean;
        ready: boolean;
        cancelled: boolean;
        readyIndexes: number[];
        imageSettings?: ScratchAiImageSettings;
        assetSettings?: ScratchAiAssetSettings;
        assetTaskItems?: ScratchAiAssetItem[];
        assetOwnerField?: string;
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
            const assetStateFile = name.match(/^\.([A-Za-z][A-Za-z0-9]{0,40})\.asset-state\.json$/);
            if (assetStateFile) {
                const field = assetStateFile[1];
                const fieldSources = sources[field] ||= { modern: emptyState(), legacy: emptyState() };
                const state = fieldSources[source].asset;
                try {
                    const manifest = assetTaskFromValue(JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')));
                    if (manifest) {
                        state.assetSettings = manifest.settings;
                        state.assetTaskItems = manifest.taskItems;
                        state.assetOwnerField = manifest.ownerField;
                    }
                } catch (error: any) {
                    if (error?.code !== 'ENOENT') throw error;
                }
                continue;
            }
            const cancelled = name.match(/^\.([A-Za-z][A-Za-z0-9]{0,40})\.(image|asset)\.cancelled$/);
            const matched = name.match(/^([A-Za-z][A-Za-z0-9]{0,40})\.(image|asset)(?:-(\d+))?\.(md|png|jpe?g)$/);
            if (!matched && !cancelled) continue;
            const field = (matched || cancelled)![1];
            const kind = (matched || cancelled)![2] as 'image' | 'asset';
            const fieldSources = sources[field] ||= { modern: emptyState(), legacy: emptyState() };
            const state = fieldSources[source][kind];
            if (cancelled) state.cancelled = true;
            else if (matched![4] === 'md') {
                state.pending = true;
                if (kind === 'image') {
                    try {
                        state.imageSettings = imageSettingsFromTask(await fs.readFile(path.join(dir, name), 'utf8'));
                    } catch (error: any) {
                        if (error?.code !== 'ENOENT') throw error;
                    }
                } else {
                    try {
                        const task = assetTaskFromText(await fs.readFile(path.join(dir, name), 'utf8'));
                        state.assetSettings = task.settings;
                        state.assetTaskItems = task.taskItems;
                        state.assetOwnerField = task.ownerField;
                    } catch (error: any) {
                        if (error?.code !== 'ENOENT') throw error;
                    }
                }
            } else {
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
                const pendingImageState = modern.pending ? modern : legacy;
                if (pendingImageState.imageSettings) mark.imageSettings = pendingImageState.imageSettings;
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
                const assetState = modern.pending ? modern : legacy.pending ? legacy : modern.assetSettings ? modern : legacy;
                if (assetState.assetSettings) mark.assetSettings = assetState.assetSettings;
                if (assetState.assetTaskItems) mark.assetTaskItems = assetState.assetTaskItems;
                if (assetState.assetOwnerField) mark.assetOwnerField = assetState.assetOwnerField;
                if (ready) mark.assetReady = true;
                const readyIndexes = [
                    ...(modern.ready && !modern.cancelled ? modern.readyIndexes : []),
                    ...(legacy.ready && !legacy.cancelled ? legacy.readyIndexes : []),
                ];
                if (readyIndexes.length) mark.assetIndexes = Array.from(new Set(readyIndexes)).sort((a, b) => a - b);
                if (modern.cancelled || legacy.cancelled) mark.assetCancelled = true;
                if (preferLegacy) mark.assetLegacy = true;
            }
        }
    }
    scratchAiMarkCache.set(lessonId, { at: Date.now(), marks });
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
    scratchAiMarkCache.delete(lessonId);
    return target;
}

export async function completeScratchAiTask(lessonId: string, field: string, kind: 'image' | 'asset') {
    const result = scratchAiResultPath(lessonId, field, kind);
    if (!result) throw new Error('这个栏位不能上传。');
    const legacyDir = scratchAiInbox(lessonId);
    if (kind === 'asset') {
        const taskFiles = [path.join(path.dirname(result), `${field}.asset.md`), path.join(legacyDir, `${field}.asset.md`)];
        for (const file of taskFiles) {
            try {
                const task = assetTaskFromText(await fs.readFile(file, 'utf8'));
                await writeScratchAiAssetState(lessonId, field, {
                    ...task,
                    completedCount: task.settings.items.length,
                });
                break;
            } catch (error: any) {
                if (error?.code !== 'ENOENT') throw error;
            }
        }
    }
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
    } else {
        await removeScratchAiAssetFiles(lessonId, field);
    }
    if (kind === 'asset' || !taskResultReady) {
        await fs.rm(resultInTaskDir, { force: true });
        await fs.writeFile(path.join(dir, `.${field}.${kind}.cancelled`), 'cancelled', 'utf8');
    }
    scratchAiMarkCache.delete(lessonId);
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
    } else {
        await removeScratchAiAssetFiles(lessonId, field);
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

    const removedNames = new Set([`${field}.image-${index}.png`, ...(index === 1 ? [`${field}.image.png`] : [])]);
    const dirs = [scratchAiKindInbox(lessonId, 'image'), scratchAiInbox(lessonId)];
    for (const dir of dirs) {
        const taskPath = path.join(dir, `${field}.image.md`);
        try {
            const task = await fs.readFile(taskPath, 'utf8');
            const resultLine = task.match(/^结果文件名：(.+)$/m);
            if (resultLine) {
                const remaining = resultLine[1].split('、').map((name) => name.trim()).filter((name) => name && !removedNames.has(name));
                if (remaining.length) {
                    const updated = task
                        .replace(/^结果文件名：.+$/m, `结果文件名：${remaining.join('、')}`)
                        .replace(/^生成数量：\d+ 张。/m, `生成数量：${remaining.length} 张。`);
                    await fs.writeFile(taskPath, updated, 'utf8');
                } else {
                    await fs.rm(taskPath, { force: true });
                    await fs.rm(path.join(dir, `.${field}.image.cancelled`), { force: true });
                }
            }
        } catch (error: any) {
            if (error?.code !== 'ENOENT') throw error;
        }
    }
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
        removeScratchAiAssetFiles(lessonId, field),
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
