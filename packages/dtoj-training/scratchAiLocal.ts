import fs from 'node:fs/promises';
import path from 'node:path';

const FIELDS = /^[A-Za-z][A-Za-z0-9]{0,40}$/;

export function scratchAiInbox(lessonId: string) {
    const root = process.env.SCRATCH_AI_INBOX
        || path.join(process.cwd(), 'packages/dtoj-training/scratch-ai-inbox');
    return path.join(root, lessonId);
}

export function scratchAiHostHint(lessonId: string) {
    const host = process.env.SCRATCH_AI_HOST_INBOX
        || '/Users/hanshilin/.codex/worktrees/message-screenshot-attachments/Hydro-magao/packages/dtoj-training/scratch-ai-inbox';
    return path.join(host, lessonId);
}

function taskText(kind: 'image' | 'asset', label: string, course: string, lesson: string, source: string) {
    const title = kind === 'asset' ? '生成素材' : '配图';
    const ask = kind === 'asset'
        ? '请生成一张透明背景的 PNG，作为儿童 Scratch 的角色或道具。只有一个主体，造型简单，不要文字，不要边框，不要白底。'
        : '请生成一张适合儿童 Scratch 课堂的 PNG 插图。画面清楚，不要大段文字。';
    const file = kind === 'asset' ? 'asset.png' : 'image.png';
    return [
        `# ${title}`,
        '',
        `课程：${course}`,
        `课时：${lesson}`,
        `栏位：${label}`,
        `结果文件名：${file}`,
        '',
        ask,
        '把图片保存在本文件同一目录，文件名用上面的结果文件名。不要改课时正文。',
        '',
        '## 课时内容',
        '',
        source,
        '',
    ].join('\n');
}

export async function writeScratchAiTask(input: {
    lessonId: string,
    field: string,
    kind: 'image' | 'asset',
    label: string,
    course: string,
    lesson: string,
    source: string,
}) {
    if (!FIELDS.test(input.field)) throw new Error('这个栏位不能导出。');
    const dir = scratchAiInbox(input.lessonId);
    await fs.mkdir(dir, { recursive: true });
    const name = `${input.field}.${input.kind}.md`;
    await fs.writeFile(path.join(dir, name), taskText(input.kind, input.label, input.course, input.lesson, input.source), 'utf8');
    return { file: name, folder: scratchAiHostHint(input.lessonId) };
}

export async function scratchAiMarks(lessonId: string) {
    const dir = scratchAiInbox(lessonId);
    const marks: Record<string, { image?: boolean, asset?: boolean, imageReady?: boolean, assetReady?: boolean }> = {};
    let names: string[] = [];
    try {
        names = await fs.readdir(dir);
    } catch {
        return marks;
    }
    for (const name of names) {
        const matched = name.match(/^([A-Za-z][A-Za-z0-9]{0,40})\.(image|asset)\.(md|png)$/);
        if (!matched) continue;
        const mark = marks[matched[1]] || (marks[matched[1]] = {});
        if (matched[2] === 'image') {
            if (matched[3] === 'md') mark.image = true;
            else mark.imageReady = true;
        } else if (matched[3] === 'md') mark.asset = true;
        else mark.assetReady = true;
    }
    return marks;
}

export function scratchAiResultPath(lessonId: string, field: string, kind: 'image' | 'asset') {
    if (!FIELDS.test(field)) return '';
    return path.join(scratchAiInbox(lessonId), `${field}.${kind}.png`);
}

export async function saveScratchAiPng(lessonId: string, field: string, kind: 'image' | 'asset', png: Buffer) {
    const target = scratchAiResultPath(lessonId, field, kind);
    if (!target) throw new Error('这个栏位不能上传。');
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, png);
    return target;
}
