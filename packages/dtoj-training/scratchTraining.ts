import { spawn } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DtojDataHandler, DtojPageHandler, loadTrainingHomework, queryString, suggestArtworkReview } from 'dtoj-ui';
import {
    AccessDeniedError, Context, db, DomainModel, NotFoundError, ObjectId, param, query,
    PERM, PRIV, ProblemModel, SettingModel, StorageModel,
    TrainingModel, Types, UserModel, ValidationError } from 'hydrooj';
import {
    canOpenScratchLesson, canReadScratchSubmission, canReviewScratchSubmission, scratchLessonCompletionState,
} from './scratchAccess';
import {
    cancelScratchAiTask, completeScratchAiTask, nextScratchAiImageIndex, promoteLegacyScratchAiResult,
    removeScratchAiAssetOutput, removeScratchAiImage, removeScratchAiImageResult, saveScratchAiPng, scratchAiHostHint,
    readScratchStepResult, removeScratchStepTask, scratchAiAssetResultPath, scratchAiImageResultPath, scratchAiImageTaskIndexes, scratchAiMarks, scratchAiResultPath, scratchStepTaskPending, writeScratchAiTask, writeScratchStepTask,
    type ScratchAiAssetItem,
} from './scratchAiLocal';
import { scratchCourses, type ScratchCourseSeed } from './scratchCatalog';
import { registerScratchPlan, saveScratchVocab, scratchVocab } from './scratchPlan';
import {
    SCRATCH_PROJECT_MAX_BYTES, scratchArtworkBlocks, ScratchProjectValidationError, validateScratchProject, validateScratchProjectBuffer,
} from './scratchProject';
import {
    addBackdropProject, addSpriteCostume, addSpriteProject, normalizeScratchProject,
    cleanUnreferencedScratchProjectFiles, removeScratchProjectBackdrop, removeScratchProjectSprite,
    scratchProjectBackdropImages, scratchProjectSpriteImages,
} from './scratchSb3';

const DISPLAY_WIDTHS = new Set([480, 680, 960, 1200]);
const SCRATCH_CODE_DEMO_BLOCKS = new Set(['extend', 'upgrade']);

function scratchCodeDemoBlock(block: Pick<ScratchContentBlock, 'id' | 'format'>) {
    return block.format === 'markdown' && SCRATCH_CODE_DEMO_BLOCKS.has(block.id);
}

function scratchImagePixels(width: number, aspectRatio: string) {
    if (!DISPLAY_WIDTHS.has(width)) return '';
    const [wide, high] = aspectRatio.split(':').map(Number);
    if (!wide || !high) return '';
    return `${width}×${Math.round(width * high / wide)}`;
}

function scratchDisplayJpeg(source: Buffer, width: number): Promise<Buffer | null> {
    const key = createHash('sha1').update(source).update(String(width)).digest('hex');
    const file = path.join(os.tmpdir(), 'scratch-display', `${key}.jpg`);
    return fs.readFile(file).catch(async () => {
        const jpeg = await new Promise<Buffer | null>((resolve) => {
            const input = source.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpeg:-' : 'png:-';
            const child = spawn('convert', [input, '-thumbnail', `${width}x>`, '-quality', '80', '-strip', 'jpg:-']);
            const chunks: Buffer[] = [];
            child.stdout.on('data', (chunk) => chunks.push(chunk));
            child.on('error', () => resolve(null));
            child.on('close', (code) => resolve(code === 0 && chunks.length ? Buffer.concat(chunks) : null));
            child.stdin.end(source);
        });
        if (!jpeg) return null;
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, jpeg).catch(() => undefined);
        return jpeg;
    });
}

const LESSON_COLL = 'dtoj_scratch_lesson';
const COURSE_COLL = 'dtoj_scratch_course';
const SUBMISSION_COLL = 'dtoj_scratch_submission';
const PROBLEM_SUBMISSION_COLL = 'dtoj_scratch_problem_submission';
const PROGRESS_COLL = 'dtoj_scratch_progress';
const MAX_FEEDBACK_LENGTH = 12000;
const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;
const MAX_AI_PNG_BYTES = 8 * 1024 * 1024;
const AI_TEXT_MODELS = [
    { id: 'gemini-flash-lite', name: '去AI味（默认）' },
    { id: 'deepseek-flash', name: 'DeepSeek Flash' },
    { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
    { id: 'chatgpt-plan', name: 'ChatGPT' },
];
const AI_POLISH_TONES: Record<string, string> = {
    teacher: '亲切耐心，使用适合小学低年级学生的短句；像老师在旁边一步步讲解。',
    peer: '像活泼的小伙伴分享，轻松自然、有趣但不过度卖萌。',
    story: '像儿童故事旁白，语言有画面感、节奏自然，适合朗读。',
    instruction: '简洁、直接、清楚，突出可以照着做的动作。',
    teacher_prep: '面向教师备课，表达准确、专业、便于课堂执行，不直接对学生说话。',
};
const AI_IMAGE_STYLES: Record<string, string> = {
    storybook_watercolor: '儿童绘本水彩',
    flat_vector: '扁平卡通矢量',
    crayon: '蜡笔彩铅',
    comic: '漫画分镜',
    '3d_cartoon': '明亮 3D 卡通',
};
const AI_IMAGE_ASPECT_RATIOS = new Set(['16:9', '4:3', '1:1', '3:4']);
const AI_FIELDS = new Set([
    'sourceSummary', 'outcomes', 'knowledge', 'steps', 'tweak', 'drills', 'extend',
    'plan', 'upgrade', 'broaden', 'wonder', 'checks',
    'pendingSections', 'objectives', 'methods', 'values', 'keyPoints', 'difficulties',
]);

type ScratchContentAudience = 'student' | 'teacher';
type ScratchContentFormat = 'markdown' | 'list' | 'steps' | 'cover';

interface ScratchAssetTaskConfig {
    id: string;
    promptMode: 'context' | 'custom';
    prompt: string;
    spriteStyle: string;
    name: string;
    type: 'backdrop' | 'character' | 'prop';
    costumes?: string;
    status: 'draft' | 'pending';
    stepIndex?: number;
}

interface ScratchContentBlock {
    id: string;
    title: string;
    text: string;
    audience: ScratchContentAudience;
    format: ScratchContentFormat;
    assetTasks: ScratchAssetTaskConfig[];
}

// 以「爬雪山过草地」编辑页的内容框作为 Scratch 教学课默认模板。
const LEGACY_CONTENT_BLOCKS: Omit<ScratchContentBlock, 'text' | 'assetTasks'>[] = [
    { id: 'lessonTitle', title: '', audience: 'student', format: 'cover' },
    { id: 'sourceSummary', title: '我们今天的故事', audience: 'student', format: 'markdown' },
    { id: 'outcomes', title: '我们最终的效果', audience: 'student', format: 'markdown' },
    { id: 'knowledge', title: '今天新用的积木', audience: 'student', format: 'list' },
    { id: 'materials', title: '这一课的素材', audience: 'student', format: 'list' },
    { id: 'steps', title: '分步做', audience: 'student', format: 'steps' },
    { id: 'extend', title: '学以致用', audience: 'student', format: 'markdown' },
    { id: 'pendingSections', title: '待补充', audience: 'teacher', format: 'markdown' },
    { id: 'objectives', title: '知识与技能', audience: 'teacher', format: 'markdown' },
    { id: 'methods', title: '怎么教', audience: 'teacher', format: 'markdown' },
    { id: 'values', title: '情感', audience: 'teacher', format: 'markdown' },
    { id: 'keyPoints', title: '重点', audience: 'teacher', format: 'markdown' },
    { id: 'difficulties', title: '难点', audience: 'teacher', format: 'markdown' },
];

function scratchStepLines(text: string) {
    const parts = text.includes('<!--step-->') ? text.split('<!--step-->') : text.split(/\r?\n/);
    return parts.map((item) => item.trim().replace(/^第\s*\d+\s*步\s*[：:、.]?\s*/, '').replace(/^\d+\s*[.、]\s*/, '').trim()).filter(Boolean);
}

function scratchListItems(text: string) {
    const parts = text.includes('<!--item-->') ? text.split('<!--item-->') : text.split(/\r?\n/);
    return parts.map((item) => item.trim()).filter(Boolean);
}

function aiBlockId(value: string) {
    return /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(value);
}

function scratchStepAiBlock<T extends { id: string, format: string, text?: string }>(blocks: T[], field: string): T | null {
    for (const block of blocks) {
        const marker = block.format === 'steps' ? 's' : block.format === 'list' ? 'l' : '';
        if (!marker || !field.startsWith(`${block.id}${marker}`)) continue;
        const indexText = field.slice(block.id.length + 1);
        const index = Number(indexText);
        const maxIndex = typeof block.text === 'string'
            ? (block.format === 'list' ? scratchListItems(block.text).length : scratchStepLines(block.text).length)
            : 9999;
        if (String(index) === indexText && index >= 1 && index <= maxIndex) return block;
    }
    return null;
}

function newAiBlockId(value: string) {
    return /^block[a-f0-9]{12}$/i.test(value);
}

function newAiAssetTaskId(value: string) {
    return /^asset[a-f0-9]{12}$/i.test(value);
}

function aiServer() {
    let file: { url?: string, secret?: string } = {};
    try {
        file = JSON.parse(readFileSync('/root/.hydro/ai-server.json', 'utf8'));
    } catch { /* 没有本地配置时用环境变量 */ }
    return {
        url: (process.env.AI_SERVER_URL || file.url || 'http://host.docker.internal:8090').replace(/\/$/, ''),
        secret: process.env.AI_SERVER_HMAC_SECRET || file.secret || 'dev-ai-secret',
    };
}

async function aiPost(pathName: string, skill: string, model: string, fields: Record<string, string>) {
    const prompt = Buffer.from(fields.prompt || '');
    const digest = createHash('sha256').update(prompt).digest('hex');
    const ts = String(Math.floor(Date.now() / 1000));
    const payload = [ts, skill, digest, model].join('\n');
    const signature = createHmac('sha256', aiServer().secret).update(payload).digest('hex');
    const body = new URLSearchParams(fields);
    const res = await fetch(`${aiServer().url}${pathName}`, {
        method: 'POST',
        headers: {
            'x-ai-timestamp': ts,
            'x-ai-signature': signature,
        },
        body,
    });
    const text = await res.text();
    let data: any = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
    if (!res.ok) throw new Error(data.detail || text || `AI 服务返回 ${res.status}`);
    return data;
}

interface ScratchLessonDoc {
    _id: ObjectId;
    domainId: string;
    tid: ObjectId;
    courseKey: string;
    stageIndex: number;
    lessonIndex: number;
    sourceLessonId: number;
    title: string;
    sourceUrl: string;
    sourceStatus: 'verified' | 'partial' | 'pending';
    pendingSections: string[];
    sourceSummary: string;
    contentBlocks?: ScratchContentBlock[];
    task: string;
    knowledge: string[];
    outcomes?: string[];
    steps?: string[];
    tweak?: string;
    drills?: string[];
    extend?: string;
    objectives: string[];
    methods: string[];
    values: string[];
    keyPoints: string[];
    difficulties: string[];
    materials: { id?: ObjectId, label: string, url: string, storagePath?: string }[];
    sourceImages?: { id: ObjectId, label: string, storagePath: string }[];
    startingProjectPath?: string;
    startingProjectUpdatedAt?: Date;
    startingProjectAssetSources?: ScratchStartAiAssetSource[];
    stepDemos?: { blockId: string, index: number, path: string }[];
    contentReady: boolean;
    requiresReview: boolean;
    updatedAt: Date;
}

interface ScratchStartAiAssetSource {
    kind: 'sprite' | 'backdrop';
    id: string;
    taskId: string;
    resultIndex: number;
}

type ScratchSubmissionStatus = 'draft' | 'submitted' | 'approved' | 'revise' | 'superseded';

interface ScratchSubmissionDoc {
    _id: ObjectId;
    domainId: string;
    tid: ObjectId;
    lessonId: ObjectId;
    uid: number;
    version: number;
    requestId: string;
    startingProjectVersion?: number;
    projectPath: string;
    previewPath?: string;
    projectSize: number;
    status: ScratchSubmissionStatus;
    feedback: string;
    reviewer?: number;
    reviewedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

interface ScratchProblemSubmissionDoc {
    _id: ObjectId;
    domainId: string;
    pid: number;
    uid: number;
    version: number;
    requestId: string;
    projectPath: string;
    previewPath?: string;
    projectSize: number;
    status: 'draft' | 'submitted';
    feedback?: string;
    reviewer?: number;
    reviewedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}

interface ScratchProgressDoc {
    _id: ObjectId;
    domainId: string;
    tid: ObjectId;
    lessonId: ObjectId;
    uid: number;
    done: boolean;
    completedAt?: Date;
    updatedAt: Date;
}

interface ScratchCourseRegistryDoc {
    _id: ObjectId;
    domainId: string;
    courseKey: string;
    tid: ObjectId;
}

declare module 'hydrooj' {
    interface Collections {
        dtoj_scratch_course: ScratchCourseRegistryDoc;
        dtoj_scratch_lesson: ScratchLessonDoc;
        dtoj_scratch_submission: ScratchSubmissionDoc;
        dtoj_scratch_problem_submission: ScratchProblemSubmissionDoc;
        dtoj_scratch_progress: ScratchProgressDoc;
    }
}

let indexPromise: Promise<void> | undefined;
let problemSubmissionIndexPromise: Promise<void> | undefined;
const seedByDomain = new Map<string, Promise<void>>();

async function ensureProblemSubmissionIndexes() {
    problemSubmissionIndexPromise ||= Promise.all([
        db.collection(PROBLEM_SUBMISSION_COLL).createIndex(
            { domainId: 1, pid: 1, uid: 1, version: 1 }, { unique: true },
        ),
        db.collection(PROBLEM_SUBMISSION_COLL).createIndex(
            { domainId: 1, pid: 1, uid: 1, requestId: 1 }, { unique: true },
        ),
    ]).then(() => undefined);
    return problemSubmissionIndexPromise;
}

async function getScratchProblem(domainId: string, pid: string | number, user: any) {
    const pdoc = await ProblemModel.get(domainId, pid, [...ProblemModel.PROJECTION_PUBLIC, 'scratchReferencePath']);
    const tags = pdoc?.tag || [];
    if (!pdoc || !tags.includes('Scratch')
        || (pdoc.hidden && !user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN))
        || !ProblemModel.canViewBy(pdoc, user)) {
        throw new AccessDeniedError();
    }
    return pdoc;
}

async function ensureIndexes() {
    indexPromise ||= Promise.all([
        db.collection(COURSE_COLL).createIndex({ domainId: 1, courseKey: 1 }, { unique: true }),
        db.collection(COURSE_COLL).createIndex({ domainId: 1, tid: 1 }, { unique: true }),
        db.collection(LESSON_COLL).createIndex(
            { domainId: 1, courseKey: 1, sourceLessonId: 1 }, { unique: true },
        ),
        db.collection(LESSON_COLL).createIndex({ domainId: 1, tid: 1, stageIndex: 1, lessonIndex: 1 }),
        db.collection(SUBMISSION_COLL).createIndex(
            { domainId: 1, tid: 1, lessonId: 1, uid: 1, version: 1 }, { unique: true },
        ),
        db.collection(SUBMISSION_COLL).createIndex(
            { domainId: 1, tid: 1, lessonId: 1, uid: 1, requestId: 1 }, { unique: true },
        ),
        db.collection(SUBMISSION_COLL).createIndex({ domainId: 1, tid: 1, status: 1, createdAt: 1 }),
        db.collection(PROGRESS_COLL).createIndex(
            { domainId: 1, tid: 1, lessonId: 1, uid: 1 }, { unique: true },
        ),
        db.collection(PROGRESS_COLL).createIndex({ domainId: 1, tid: 1, uid: 1, done: 1 }),
    ]).then(() => undefined);
    await indexPromise;
}

function sourceMaterials(lesson: any) {
    const labels: Record<string, string> = {
        demo: '作品演示', sourceProject: '源项目', create: '在线创作入口', slides: '课件', handout: '学生讲义',
    };
    return Object.entries(lesson.materials || {})
        .filter(([, url]) => typeof url === 'string' && url)
        .map(([key, url]) => ({ label: labels[key] || key, url: String(url) }));
}

function lessonDocument(
    domainId: string, tid: ObjectId, course: ScratchCourseSeed,
    stageIndex: number, lessonIndex: number, lesson: any,
): Omit<ScratchLessonDoc, '_id'> {
    return {
        domainId,
        tid,
        courseKey: course.key,
        stageIndex,
        lessonIndex,
        sourceLessonId: lesson.sourceLessonId,
        title: lesson.title,
        sourceUrl: lesson.sourceUrl || `https://s.5aqima.com/teach/course?id=${lesson.sourceLessonId}&pid=${course.packageId}`,
        sourceStatus: lesson.steps?.length ? 'verified' : (lesson.objectives?.length ? 'partial' : 'pending'),
        pendingSections: lesson.steps?.length ? [] : (lesson.pendingSections || (lesson.objectives?.length
            ? ['逐步课堂活动流程', '课堂练习原文', '教案原件', '教学演示视频', '本地化课件副本']
            : ['课程设计', '教学目标', '知识点', '重点与难点', '活动步骤', '练习', '可用教案与课件'])),
        sourceSummary: lesson.sourceSummary || '',
        task: lesson.task || '',
        knowledge: lesson.knowledge || [],
        outcomes: lesson.outcomes || [],
        steps: lesson.steps || [],
        tweak: lesson.tweak || '',
        drills: lesson.drills || [],
        extend: lesson.extend || '',
        objectives: lesson.objectives || [],
        methods: lesson.methods || [],
        values: lesson.values || [],
        keyPoints: lesson.keyPoints || [],
        difficulties: lesson.difficulties || [],
        materials: sourceMaterials(lesson),
        contentReady: !!(lesson.steps && lesson.steps.length >= 3 && lesson.outcomes?.length && lesson.knowledge?.length && lesson.tweak),
        requiresReview: !!(lesson.outcomes?.length || lesson.task),
        updatedAt: new Date(),
    };
}

// 只保证索引。目录里的四门内置课不再自动创建，删掉后不会补回来。
async function seedScratchCoursesInternal(_domainId: string) {
    await ensureIndexes();
}


export async function ensureScratchCourses(domainId: string) {
    const pending = seedByDomain.get(domainId);
    if (pending) return await pending;
    const next = seedScratchCoursesInternal(domainId).catch((error) => {
        seedByDomain.delete(domainId);
        throw error;
    });
    seedByDomain.set(domainId, next);
    return await next;
}

function scriptedCourse(tdoc: any, courseKey: string) {
    return {
        key: courseKey,
        title: String(tdoc.title || ''),
        packageId: 0,
        grade: String(tdoc.dtoj?.scratch?.grade || ''),
        description: String(tdoc.content || tdoc.description || ''),
        sourceUrl: '',
        sourceNote: String(tdoc.dtoj?.scratch?.sourceNote || ''),
        stages: (tdoc.dag || []).map((node) => ({ title: String(node.title || '章节'), lessons: [] })),
    };
}

function seededCourse(tdoc: any, seed: ScratchCourseSeed): ScratchCourseSeed {
    const seededStages = new Map(seed.stages.map((stage, index) => [index + 1, stage]));
    return {
        ...seed,
        title: String(tdoc.title || seed.title),
        grade: String(tdoc.dtoj?.scratch?.grade || seed.grade),
        description: String(tdoc.content || tdoc.description || seed.description),
        sourceNote: String(tdoc.dtoj?.scratch?.sourceNote || seed.sourceNote || ''),
        stages: (tdoc.dag || []).map((node, index) => {
            const original = seededStages.get(Number(node._id ?? index + 1));
            return {
                ...original,
                title: String(node.title || original?.title || `章节 ${index + 1}`),
                lessons: original?.lessons || [],
            };
        }),
    };
}

async function getScratchTraining(domainId: string, tid: ObjectId) {
    await ensureScratchCourses(domainId);
    const tdoc = await TrainingModel.get(domainId, tid) as any;
    const courseKey = String(tdoc?.dtoj?.scratch?.courseKey || '');
    const seeded = scratchCourses.find((item) => item.key === courseKey);
    if (seeded) return { tdoc, course: seededCourse(tdoc, seeded), courseKey };
    if (tdoc?.dtoj?.language === 'scratch' && courseKey.startsWith('ai-')) {
        return { tdoc, course: scriptedCourse(tdoc, courseKey), courseKey };
    }
    throw new AccessDeniedError();
}

const storageCache = new Map<string, { at: number, data: Buffer }>();

async function readStorage(storagePath: string) {
    const hit = storageCache.get(storagePath);
    if (hit && Date.now() - hit.at < 60_000) return hit.data;
    const data = await StorageModel.get(storagePath);
    const buf = Buffer.isBuffer(data) ? data : await (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of data as AsyncIterable<Buffer | Uint8Array>) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
    })();
    storageCache.set(storagePath, { at: Date.now(), data: buf });
    if (storageCache.size > 8) {
        let oldest = '';
        let oldestAt = Infinity;
        for (const [key, value] of storageCache) {
            if (value.at < oldestAt) {
                oldest = key;
                oldestAt = value.at;
            }
        }
        if (oldest) storageCache.delete(oldest);
    }
    return buf;
}

const scratchAiQueues = new Map<string, Promise<void>>();

async function withScratchAiQueue<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = scratchAiQueues.get(key) || Promise.resolve();
    let release = () => {};
    const current = new Promise<void>((resolve) => { release = resolve; });
    scratchAiQueues.set(key, current);
    await previous;
    try {
        return await operation();
    } finally {
        release();
        if (scratchAiQueues.get(key) === current) scratchAiQueues.delete(key);
    }
}

function legacyContentBlocks(lesson: any): ScratchContentBlock[] {
    return LEGACY_CONTENT_BLOCKS.map((block) => {
        const value = block.id === 'lessonTitle'
            ? ''
            : block.id === 'outcomes' && !lesson.outcomes?.length ? lesson.task : lesson[block.id];
        return {
            ...block,
            title: block.id === 'lessonTitle' ? String(lesson.title || '') : block.title,
            text: Array.isArray(value) ? value.join('\n') : String(value || ''),
            assetTasks: [],
        };
    });
}

function lessonContentBlocks(lesson: any): ScratchContentBlock[] {
    if (!Array.isArray(lesson.contentBlocks)) return legacyContentBlocks(lesson);
    return lesson.contentBlocks
        .filter((block: any) => block && aiBlockId(String(block.id || '')))
        .map((block: any) => ({
            id: String(block.id),
            title: String(block.title || ''),
            text: String(block.text || ''),
            audience: block.audience === 'teacher' ? 'teacher' : 'student',
            format: block.format === 'list' || block.format === 'steps' || block.format === 'cover' ? block.format : 'markdown',
            assetTasks: Array.isArray(block.assetTasks) ? block.assetTasks : [],
        }));
}

function scratchSpriteAssetType(lesson: any, name: string, tagged?: string): 'character' | 'prop' {
    if (tagged === 'prop' || tagged === 'character') return tagged;
    const tasks = lessonContentBlocks(lesson).flatMap((block) => block.assetTasks || []);
    const matched = tasks.find((task) => {
        const taskName = String(task?.name || '').trim();
        return taskName && (name === taskName || name.startsWith(`${taskName}-`));
    });
    return matched?.type === 'prop' ? 'prop' : 'character';
}

function mergeScratchStartAiAssetSources(
    existing: ScratchStartAiAssetSource[] = [],
    additions: ScratchStartAiAssetSource[] = [],
) {
    const sources = new Map(existing.map((source) => [`${source.kind}:${source.id}`, source]));
    for (const source of additions) sources.set(`${source.kind}:${source.id}`, source);
    return Array.from(sources.values());
}

async function completeScratchAsset(
    domainId: string,
    tid: ObjectId,
    lessonId: ObjectId,
    field: string,
    label: string,
    uid: number,
    uploaded?: Buffer,
) {
    const lessonKey = `${domainId}:${tid.toHexString()}:${lessonId.toHexString()}`;
    return withScratchAiQueue(lessonKey, async () => {
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new Error('课时不存在。');
        const lessonHex = lessonId.toHexString();
        const marks = await scratchAiMarks(lessonHex);
        const mark = marks[field] || {};
        const ownerField = mark.assetOwnerField || field;
        const blocks = lessonContentBlocks(lesson);
        const knownBlock = blocks.some((block) => block.id === ownerField) || !!scratchStepAiBlock(blocks, ownerField);
        if (!knownBlock && !newAiBlockId(ownerField)) {
            throw new Error('这个素材任务对应的内容块已不存在。');
        }
        const legacy = !!mark.assetLegacy;
        const items = mark.assetTaskItems?.length
            ? mark.assetTaskItems
            : mark.assetSettings?.items?.length ? mark.assetSettings.items : [{ name: label, type: 'character' as const }];
        const outputIndexes = mark.asset
            ? Array.from({ length: Math.max(1, items.length) }, (_, index) => index + 1)
            : (mark.assetIndexes?.length ? mark.assetIndexes : [1]);
        const readResults = async (indexes: number[]) => {
            const results: Buffer[] = [];
            for (const index of indexes) {
                const indexedPath = scratchAiAssetResultPath(lessonHex, field, index, legacy);
                const candidates = [indexedPath, ...(index === 1 ? [scratchAiResultPath(lessonHex, field, 'asset', legacy)] : [])].filter(Boolean);
                let raw: Buffer | null = null;
                for (const file of candidates) {
                    try {
                        raw = await fs.readFile(file);
                        break;
                    } catch (error: any) {
                        if (error?.code !== 'ENOENT') throw error;
                    }
                }
                if (!raw || raw.length < 24) return null;
                if (raw.length > MAX_AI_PNG_BYTES) throw new Error('生成的素材不能超过 8MB。');
                if (!raw.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
                    throw new Error('生成结果不是 PNG，请检查任务目录中的文件。');
                }
                results.push(raw);
            }
            return results;
        };
        if (!mark.asset && mark.assetReady) {
            const existingAssets = await readResults(outputIndexes);
            const project = lesson.startingProjectPath ? await readStorage(lesson.startingProjectPath) : null;
            const availableSprites = project ? scratchProjectSpriteImages(project) : [];
            const availableBackdrops = project ? scratchProjectBackdropImages(project) : [];
            const sprites: { spriteIndex?: number; spriteId?: string; spriteName: string; spriteType: 'character' | 'prop' }[] = [];
            const backdrops: { backdropIndex?: number; backdropId?: string; backdropName: string }[] = [];
            const assetSources: ScratchStartAiAssetSource[] = [];
            (existingAssets || []).forEach((raw, index) => {
                const item = items[index] || { name: label, type: 'character' as const };
                if (item.type === 'backdrop') {
                    const embeddedPng = Buffer.from(`data:image/png;base64,${raw.toString('base64')}`);
                    const backdropIndex = availableBackdrops.findIndex((backdrop) => (
                        backdrop.data.equals(raw) || (backdrop.format === 'svg' && backdrop.data.includes(embeddedPng))
                    ));
                    const backdrop = backdropIndex >= 0 ? availableBackdrops.splice(backdropIndex, 1)[0] : undefined;
                    backdrops.push({
                        backdropIndex: backdrop?.index, backdropId: backdrop?.backdropId,
                        backdropName: backdrop?.name || item.name || label,
                    });
                    if (backdrop?.backdropId) assetSources.push({
                        kind: 'backdrop', id: backdrop.backdropId, taskId: field,
                        resultIndex: outputIndexes[index] || index + 1,
                    });
                } else {
                    const spriteIndex = availableSprites.findIndex((sprite) => sprite.data.equals(raw));
                    const sprite = spriteIndex >= 0 ? availableSprites.splice(spriteIndex, 1)[0] : undefined;
                    sprites.push({
                        spriteIndex: sprite?.index, spriteId: sprite?.targetId, spriteName: sprite?.name || item.name || label,
                        spriteType: item.type === 'prop' ? 'prop' as const : 'character' as const,
                    });
                    if (sprite?.targetId) assetSources.push({
                        kind: 'sprite', id: sprite.targetId, taskId: field,
                        resultIndex: outputIndexes[index] || index + 1,
                    });
                }
            });
            if (assetSources.length && lesson.startingProjectPath) {
                await db.collection(LESSON_COLL).updateOne({
                    domainId, tid, _id: lessonId, startingProjectPath: lesson.startingProjectPath,
                }, {
                    $set: {
                        startingProjectAssetSources: mergeScratchStartAiAssetSources(
                            lesson.startingProjectAssetSources, assetSources,
                        ),
                    },
                });
            }
            return {
                saved: true,
                alreadyCompleted: true,
                sprites,
                backdrops,
            };
        }
        let assets: Buffer[] | null;
        if (uploaded) {
            if (uploaded.length <= 0 || uploaded.length > MAX_AI_PNG_BYTES) throw new Error('请上传 8MB 以内的 PNG。');
            if (!uploaded.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('请上传 PNG。');
            await saveScratchAiPng(lessonHex, field, 'asset', uploaded);
            assets = [uploaded];
        } else if (!mark.asset) return { pending: true as const };
        else assets = await readResults(outputIndexes);
        if (!assets) return { pending: true as const };

        const existing = lesson.startingProjectPath ? await readStorage(lesson.startingProjectPath) : null;
        let sb3 = existing;
        const costumeSprites = new Map<string, string>();
        const addedSprites: { spriteIndex?: number; spriteId?: string; spriteName: string; spriteType: 'character' | 'prop' }[] = [];
        const addedBackdrops: { backdropIndex?: number; backdropId?: string; backdropName: string }[] = [];
        const assetSources: ScratchStartAiAssetSource[] = [];
        for (let index = 0; index < assets.length; index += 1) {
            const item = items[index] || { name: label, type: 'character' as const };
            const itemName = item.name.trim().slice(0, 80) || label;
            if (item.type === 'backdrop') {
                sb3 = addBackdropProject(sb3, assets[index], itemName);
                const projectBackdrops = scratchProjectBackdropImages(sb3);
                const backdrop = projectBackdrops[projectBackdrops.length - 1];
                addedBackdrops.push({
                    backdropIndex: backdrop?.index, backdropId: backdrop?.backdropId,
                    backdropName: backdrop?.name || itemName,
                });
                if (backdrop?.backdropId) assetSources.push({
                    kind: 'backdrop', id: backdrop.backdropId, taskId: field,
                    resultIndex: outputIndexes[index] || index + 1,
                });
            } else if (item.costume && costumeSprites.get(itemName)) {
                sb3 = addSpriteCostume(sb3, assets[index], costumeSprites.get(itemName) || itemName, item.costume);
            } else {
                sb3 = addSpriteProject(sb3, assets[index], itemName, item.type === 'prop' ? 'prop' : 'character', item.costume || '造型1');
                const projectSprites = scratchProjectSpriteImages(sb3);
                const sprite = projectSprites[projectSprites.length - 1];
                if (item.costume && sprite?.name) costumeSprites.set(itemName, sprite.name);
                addedSprites.push({
                    spriteIndex: sprite?.index, spriteId: sprite?.targetId, spriteName: sprite?.name || itemName,
                    spriteType: item.type === 'prop' ? 'prop' as const : 'character' as const,
                });
                if (sprite?.targetId) assetSources.push({
                    kind: 'sprite', id: sprite.targetId, taskId: field,
                    resultIndex: outputIndexes[index] || index + 1,
                });
            }
        }
        if (!sb3) throw new Error('无法创建 Scratch 起始项目。');
        validateScratchProjectBuffer(sb3);
        const storagePath = `scratch-start/${domainId}/${tid.toHexString()}/${lessonHex}/${randomUUID()}.sb3`;
        const now = new Date();
        await StorageModel.put(storagePath, sb3, uid);
        try {
            await db.collection(LESSON_COLL).updateOne({ domainId, tid, _id: lessonId }, {
                $set: {
                    startingProjectPath: storagePath,
                    startingProjectUpdatedAt: now,
                    startingProjectAssetSources: mergeScratchStartAiAssetSources(
                        lesson.startingProjectAssetSources, assetSources,
                    ),
                    updatedAt: now,
                },
            });
        } catch (error) {
            await StorageModel.del([storagePath], uid).catch(() => {});
            throw error;
        }
        if (lesson.startingProjectPath) await StorageModel.del([lesson.startingProjectPath], uid).catch(() => {});
        if (!uploaded && mark.assetLegacy) await promoteLegacyScratchAiResult(lessonHex, field, 'asset');
        await completeScratchAiTask(lessonHex, field, 'asset');
        return {
            saved: true,
            alreadyCompleted: false,
            sprites: addedSprites,
            backdrops: addedBackdrops,
        };
    });
}

async function completeScratchImage(lessonId: ObjectId, field: string) {
    const lessonHex = lessonId.toHexString();
    const marks = await scratchAiMarks(lessonHex);
    const mark = marks[field] || {};
    if (mark.imageCancelled && !mark.image) return { cancelled: true as const };
    const pending = !!mark.image;
    if (!pending && !mark.imageReady) return { notStarted: true as const };
    const indexes = pending
        ? await scratchAiImageTaskIndexes(lessonHex, field)
        : (mark.imageIndexes || []);
    if (!indexes.length) {
        if (pending) throw new Error('配图任务文件中没有结果文件名，请检查任务文件后重试。');
        return { notStarted: true as const };
    }

    const images: { imageIndex: number; raw: Buffer }[] = [];
    for (const imageIndex of indexes) {
        const preferLegacy = !!mark.imageLegacy;
        const candidates = [
            scratchAiImageResultPath(lessonHex, field, imageIndex, preferLegacy),
            scratchAiImageResultPath(lessonHex, field, imageIndex, !preferLegacy),
            ...(imageIndex === 1 ? [
                scratchAiResultPath(lessonHex, field, 'image', preferLegacy),
                scratchAiResultPath(lessonHex, field, 'image', !preferLegacy),
            ] : []),
        ].filter(Boolean);
        let raw: Buffer | null = null;
        for (const file of candidates) {
            try {
                raw = await fs.readFile(file);
                break;
            } catch (error: any) {
                if (error?.code !== 'ENOENT') throw error;
            }
        }
        if (!raw) {
            if (pending) return { pending: true as const };
            continue;
        }
        if (raw.length > MAX_AI_PNG_BYTES) throw new Error('每张配图需在 8MB 以内。');
        if (raw.length < 24 || !raw.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
            if (pending) return { pending: true as const };
            throw new Error('配图结果不是完整 PNG，请检查任务目录中的文件。');
        }
        images.push({ imageIndex, raw });
    }
    if (pending && images.length !== indexes.length) return { pending: true as const };
    if (!images.length) return { notStarted: true as const };

    if (pending) await completeScratchAiTask(lessonHex, field, 'image');
    const completedMark = (await scratchAiMarks(lessonHex))[field] || {};
    return {
        uploaded: true as const,
        images,
        totalCount: (completedMark.imageIndexes || []).length,
        alreadyCompleted: !pending,
    };
}

async function deleteScratchStartSprite(domainId: string, tid: ObjectId, lessonId: ObjectId, spriteId: string, uid: number) {
    const lessonKey = `${domainId}:${tid.toHexString()}:${lessonId.toHexString()}`;
    return withScratchAiQueue(lessonKey, async () => {
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson?.startingProjectPath) throw new ValidationError('spriteId', null, '起始项目中没有这个角色素材。');
        const source = lesson.startingProjectAssetSources?.find((item) => item.kind === 'sprite' && item.id === spriteId);
        const remainingSources = (lesson.startingProjectAssetSources || [])
            .filter((item) => item.kind !== 'sprite' || item.id !== spriteId);
        const existing = await readStorage(lesson.startingProjectPath);
        const updated = removeScratchProjectSprite(existing, spriteId);
        validateScratchProjectBuffer(updated);
        const storagePath = `scratch-start/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${randomUUID()}.sb3`;
        const now = new Date();
        await StorageModel.put(storagePath, updated, uid);
        try {
            const result = await db.collection(LESSON_COLL).updateOne({
                domainId, tid, _id: lessonId, startingProjectPath: lesson.startingProjectPath,
            }, {
                $set: {
                    startingProjectPath: storagePath,
                    startingProjectUpdatedAt: now,
                    startingProjectAssetSources: remainingSources,
                    updatedAt: now,
                },
            });
            if (!result.matchedCount) throw new Error('起始项目已更新，请刷新页面后重试。');
        } catch (error) {
            await StorageModel.del([storagePath], uid).catch(() => {});
            throw error;
        }
        await StorageModel.del([lesson.startingProjectPath], uid).catch(() => {});
        if (source) await removeScratchAiAssetOutput(lessonId.toHexString(), source.taskId, source.resultIndex);
        return scratchProjectSpriteImages(updated).map((sprite) => ({
            ...sprite,
            assetType: scratchSpriteAssetType(lesson, sprite.name, sprite.assetType),
        }));
    });
}

async function deleteScratchStartBackdrop(domainId: string, tid: ObjectId, lessonId: ObjectId, backdropId: string, uid: number) {
    const lessonKey = `${domainId}:${tid.toHexString()}:${lessonId.toHexString()}`;
    return withScratchAiQueue(lessonKey, async () => {
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson?.startingProjectPath) throw new ValidationError('backdropId', null, '起始项目中没有这个舞台背景。');
        const source = lesson.startingProjectAssetSources?.find((item) => item.kind === 'backdrop' && item.id === backdropId);
        const remainingSources = (lesson.startingProjectAssetSources || [])
            .filter((item) => item.kind !== 'backdrop' || item.id !== backdropId);
        const existing = await readStorage(lesson.startingProjectPath);
        const updated = removeScratchProjectBackdrop(existing, backdropId);
        validateScratchProjectBuffer(updated);
        const storagePath = `scratch-start/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${randomUUID()}.sb3`;
        const now = new Date();
        await StorageModel.put(storagePath, updated, uid);
        try {
            const result = await db.collection(LESSON_COLL).updateOne({
                domainId, tid, _id: lessonId, startingProjectPath: lesson.startingProjectPath,
            }, {
                $set: {
                    startingProjectPath: storagePath,
                    startingProjectUpdatedAt: now,
                    startingProjectAssetSources: remainingSources,
                    updatedAt: now,
                },
            });
            if (!result.matchedCount) throw new Error('起始项目已更新，请刷新页面后重试。');
        } catch (error) {
            await StorageModel.del([storagePath], uid).catch(() => {});
            throw error;
        }
        await StorageModel.del([lesson.startingProjectPath], uid).catch(() => {});
        if (source) await removeScratchAiAssetOutput(lessonId.toHexString(), source.taskId, source.resultIndex);
        return scratchProjectBackdropImages(updated);
    });
}

async function cleanScratchStartingProject(domainId: string, tid: ObjectId, lessonId: ObjectId, uid: number) {
    const lessonKey = `${domainId}:${tid.toHexString()}:${lessonId.toHexString()}`;
    return withScratchAiQueue(lessonKey, async () => {
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson?.startingProjectPath) throw new ValidationError('startingProjectPath', null, '请先配置 Scratch 起始项目。');
        const existing = await readStorage(lesson.startingProjectPath);
        const cleaned = cleanUnreferencedScratchProjectFiles(existing);
        if (!cleaned.removedFiles.length) {
            return {
                cleaned: false,
                removedCount: 0,
                projectSizeBytes: existing.length,
                reclaimedBytes: 0,
            };
        }
        validateScratchProjectBuffer(cleaned.data);
        const storagePath = `scratch-start/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${randomUUID()}.sb3`;
        const now = new Date();
        await StorageModel.put(storagePath, cleaned.data, uid);
        try {
            const result = await db.collection(LESSON_COLL).updateOne({
                domainId, tid, _id: lessonId, startingProjectPath: lesson.startingProjectPath,
            }, {
                $set: {
                    startingProjectPath: storagePath,
                    startingProjectUpdatedAt: now,
                    updatedAt: now,
                },
            });
            if (!result.matchedCount) throw new Error('起始项目已更新，请刷新页面后重试。');
        } catch (error) {
            await StorageModel.del([storagePath], uid).catch(() => {});
            throw error;
        }
        await StorageModel.del([lesson.startingProjectPath], uid).catch(() => {});
        return {
            cleaned: true,
            removedCount: cleaned.removedFiles.length,
            projectSizeBytes: cleaned.cleanedBytes,
            reclaimedBytes: cleaned.reclaimedBytes,
        };
    });
}

async function scratchStartingProjectUsage(domainId: string, tid: ObjectId, lessonId: ObjectId) {
    const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
    if (!lesson?.startingProjectPath) return { projectSizeBytes: 0, reclaimableBytes: 0 };
    const project = await readStorage(lesson.startingProjectPath);
    const cleanupPreview = cleanUnreferencedScratchProjectFiles(project);
    return {
        projectSizeBytes: project.length,
        reclaimableBytes: cleanupPreview.reclaimedBytes,
    };
}

async function validateUploadedProject(filepath: string, size: number) {
    try {
        return await validateScratchProject(filepath, size);
    } catch (error) {
        if (error instanceof ScratchProjectValidationError) {
            throw new ValidationError('file', null, error.message);
        }
        throw error;
    }
}

async function getLessons(domainId: string, tid: ObjectId) {
    await ensureIndexes();
    return await db.collection(LESSON_COLL).find({ domainId, tid })
        .sort({ stageIndex: 1, lessonIndex: 1 }).toArray() as ScratchLessonDoc[];
}

async function enrolled(domainId: string, tid: ObjectId, uid: number) {
    return !!(await TrainingModel.getStatus(domainId, tid, uid))?.enroll;
}

function parseScratchContentBlocks(raw: string): ScratchContentBlock[] {
    let parsed: any;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new ValidationError('contentBlocksJson', null, '内容块数据无效，请刷新页面后重试。');
    }
    if (!Array.isArray(parsed) || parsed.length > 80) {
        throw new ValidationError('contentBlocksJson', null, '内容块数量无效。');
    }
    const seen = new Set<string>();
    const seenAssetTaskIds = new Set<string>();
    return parsed.map((block: any) => {
        const id = String(block?.id || '');
        const title = String(block?.title || '').trim();
        const text = String(block?.text || '');
        const audience = block?.audience;
        const format = block?.format;
        const assetTasks = Array.isArray(block?.assetTasks) ? block.assetTasks : [];
        if (!aiBlockId(id) || seen.has(id) || !title || title.length > 120 || text.length > 20000
            || (audience !== 'student' && audience !== 'teacher')
            || !['markdown', 'list', 'steps', 'cover'].includes(format)
            || assetTasks.length > 30) {
            throw new ValidationError('contentBlocksJson', null, '请检查每个内容块的标题、正文、可见范围和素材任务。');
        }
        seen.add(id);
        const normalizedAssetTasks = assetTasks.map((task: any) => {
            const taskId = String(task?.id || '');
            const promptMode = task?.promptMode;
            const prompt = String(task?.prompt || '');
            const spriteStyle = String(task?.spriteStyle || '');
            const name = String(task?.name || '').trim();
            const costumes = String(task?.costumes || '').trim();
            const type = task?.type;
            const status = task?.status;
            if (!newAiAssetTaskId(taskId) || seenAssetTaskIds.has(taskId)
                || (promptMode !== 'context' && promptMode !== 'custom')
                || prompt.length > 4000
                || !Object.prototype.hasOwnProperty.call(AI_IMAGE_STYLES, spriteStyle)
                || !['backdrop', 'character', 'prop'].includes(type)
                || !['draft', 'pending'].includes(status)
                || name.length > 200
                || costumes.length > 200
                || (status === 'pending' && !name)
                || (promptMode === 'custom' && !prompt)) {
                throw new ValidationError('contentBlocksJson', null, '请检查每张素材任务的提示词、类型和状态。');
            }
            const stepIndex = Number(task?.stepIndex);
            if (task?.stepIndex != null && task?.stepIndex !== '' && (!Number.isInteger(stepIndex) || stepIndex < 1 || stepIndex > 30)) {
                throw new ValidationError('contentBlocksJson', null, '请检查每张素材任务的提示词、类型和状态。');
            }
            seenAssetTaskIds.add(taskId);
            return {
                id: taskId, promptMode, prompt, spriteStyle, name, type, status,
                ...(costumes ? { costumes } : {}),
                ...(Number.isInteger(stepIndex) && stepIndex >= 1 && stepIndex <= 30 ? { stepIndex } : {}),
            };
        });
        return { id, title, text, audience, format, assetTasks: normalizedAssetTasks };
    });
}

function scratchContentValues(blocks: ScratchContentBlock[]) {
    const byId = new Map(blocks.map((block) => [block.id, block.text]));
    const text = (id: string) => byId.get(id) || '';
    const list = (value: string) => value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 80);
    return {
        sourceSummary: text('sourceSummary'),
        outcomes: list(text('outcomes')),
        knowledge: list(text('knowledge')),
        steps: list(text('steps')),
        tweak: text('tweak'),
        drills: list(text('drills')),
        extend: text('extend'),
        pendingSections: list(text('pendingSections')),
        objectives: list(text('objectives')),
        methods: list(text('methods')),
        values: list(text('values')),
        keyPoints: list(text('keyPoints')),
        difficulties: list(text('difficulties')),
    };
}

function parseDeletedScratchBlocks(raw: string) {
    if (!raw.trim()) return [];
    let parsed: any;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new ValidationError('deletedBlockIdsJson', null, '已删除内容块数据无效，请刷新页面后重试。');
    }
    if (!Array.isArray(parsed) || parsed.length > 80
        || parsed.some((id) => typeof id !== 'string' || !aiBlockId(id))) {
        throw new ValidationError('deletedBlockIdsJson', null, '已删除内容块数据无效。');
    }
    return [...new Set(parsed as string[])];
}

function presentLesson(lesson: ScratchLessonDoc) {
    const outcomes = lesson.outcomes?.length
        ? lesson.outcomes
        : (lesson.task || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
    return {
        ...lesson,
        contentBlocks: lessonContentBlocks(lesson),
        outcomes,
        steps: lesson.steps || [],
        drills: lesson.drills || [],
        tweak: lesson.tweak || '',
        extend: lesson.extend || '',
        knowledge: lesson.knowledge || [],
    };
}

function requireStudentOrTeacher(handler: DtojPageHandler, isEnrolled: boolean) {
    if (!canOpenScratchLesson(isEnrolled, handler.user.hasPerm(PERM.PERM_EDIT_TRAINING))) throw new AccessDeniedError();
}

async function latestSubmission(domainId: string, tid: ObjectId, lessonId: ObjectId, uid: number) {
    await ensureIndexes();
    return await db.collection(SUBMISSION_COLL).findOne(
        { domainId, tid, lessonId, uid }, { sort: { version: -1 } },
    ) as ScratchSubmissionDoc | null;
}

async function supersedeOlderSubmissions(
    domainId: string, tid: ObjectId, lessonId: ObjectId, uid: number, version: number,
) {
    await db.collection(SUBMISSION_COLL).updateMany({
        domainId,
        tid,
        lessonId,
        uid,
        version: { $lt: version },
        status: { $in: ['submitted', 'approved', 'revise'] },
    }, {
        $set: { status: 'superseded', updatedAt: new Date() },
    });
}

async function progressMap(domainId: string, tid: ObjectId, uid: number) {
    await ensureIndexes();
    const rows = await db.collection(PROGRESS_COLL).find({ domainId, tid, uid }).toArray() as ScratchProgressDoc[];
    return new Map<string, ScratchProgressDoc>(rows.map((row): [string, ScratchProgressDoc] => [
        row.lessonId.toHexString(), row,
    ]));
}

async function refreshTrainingProgress(domainId: string, tid: ObjectId, uid: number) {
    const lessons = await getLessons(domainId, tid);
    const doneRows = await db.collection(PROGRESS_COLL).find({ domainId, tid, uid, done: true }).toArray() as ScratchProgressDoc[];
    const doneIds = new Set(doneRows.map((row) => row.lessonId.toHexString()));
    const doneNids: number[] = [];
    const stages = new Map<number, ScratchLessonDoc[]>();
    for (const lesson of lessons) stages.set(lesson.stageIndex, [...(stages.get(lesson.stageIndex) || []), lesson]);
    for (const [stageIndex, stageLessons] of stages) {
        if (stageLessons.length && stageLessons.every((lesson) => doneIds.has(lesson._id.toHexString()))) doneNids.push(stageIndex);
    }
    await TrainingModel.setStatus(domainId, tid, uid, {
        doneNids,
        donePids: [],
        done: lessons.length > 0 && doneIds.size >= lessons.length,
    });
}

async function saveProgress(domainId: string, tid: ObjectId, lessonId: ObjectId, uid: number, done: boolean) {
    await ensureIndexes();
    const now = new Date();
    await db.collection(PROGRESS_COLL).updateOne(
        { domainId, tid, lessonId, uid },
        {
            $set: { done, updatedAt: now, ...(done ? { completedAt: now } : { completedAt: null }) },
            $setOnInsert: { _id: new ObjectId() },
        },
        { upsert: true },
    );
    await refreshTrainingProgress(domainId, tid, uid);
}

function lessonHref(handler: DtojPageHandler, tid: ObjectId, lessonId: ObjectId) {
    return handler.url('dtoj_scratch_lesson', { tid, lessonId });
}

const scratchLevels: Record<string, string> = {
    'blue-planet-2': '启蒙',
    'blue-planet': '入门',
    'colorful-world-2': '基础',
    'creative-park': '进阶',
};

export function scratchCourseClassification(tdoc: any) {
    const key = String(tdoc.dtoj?.scratch?.courseKey || '');
    const seed = scratchCourses.find((course) => course.key === key);
    return {
        direction: String(tdoc.dtoj?.direction || seed?.grade || tdoc.dtoj?.scratch?.grade || '剧本课'),
        kind: String(tdoc.dtoj?.kind || (seed ? scratchLevels[key] || '图形化' : '剧本课')),
    };
}

class ScratchTrainingHandler extends DtojDataHandler {
    private async courseCards(domainId: string) {
        await ensureScratchCourses(domainId);
        const tdocs = await TrainingModel.getMulti(domainId, { 'dtoj.language': 'scratch' }).toArray() as any[];
        const trainingByKey = new Map<string, any>(tdocs.map((tdoc): [string, any] => [
            String(tdoc.dtoj?.scratch?.courseKey || ''), tdoc,
        ]));
        const customCards = await Promise.all(tdocs.filter((tdoc) => /^(?:ai|scratch)-/.test(
            String(tdoc.dtoj?.scratch?.courseKey || ''),
        )).map(async (tdoc) => {
            const status = await TrainingModel.getStatus(domainId, tdoc.docId, this.user._id);
            const usesProblems = ['program', 'work', 'comprehensive'].includes(tdoc.dtoj?.scratchTask || '');
            const rows = usesProblems ? [] : await getLessons(domainId, tdoc.docId);
            const prog = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
                ? await progressMap(domainId, tdoc.docId, this.user._id) : new Map();
            const completed = rows.filter((lesson) => prog.get(lesson._id.toHexString())?.done).length;
            const enrolled = !!status?.enroll;
            return {
                id: tdoc.docId.toHexString(),
                href: usesProblems
                    ? this.url('dtoj_training_detail', { tid: tdoc.docId })
                    : this.url('dtoj_scratch_course', { tid: tdoc.docId }),
                title: tdoc.title,
                language: 'scratch',
                ...scratchCourseClassification(tdoc),
                brief: String(tdoc.content || ''),
                chapters: (tdoc.dag || []).length,
                lessons: rows.length,
                problems: usesProblems ? TrainingModel.getPids(tdoc.dag || []).length : 0,
                learning: enrolled,
                progress: rows.length ? Math.round(100 * completed / rows.length) : 0,
                preview: (tdoc.dag || []).slice(0, 2).map((node, index) => ({
                    n: String(index + 1).padStart(2, '0'),
                    title: node.title,
                    label: node.title,
                })),
            };
        }));
        const cards = (await Promise.all(scratchCourses.map(async (seed) => {
            const tdoc = trainingByKey.get(seed.key);
            if (!tdoc) return null;
            const status = await TrainingModel.getStatus(domainId, tdoc.docId, this.user._id);
            const usesProblems = ['program', 'work', 'comprehensive'].includes(tdoc.dtoj?.scratchTask || '');
            const rows = usesProblems ? [] : await getLessons(domainId, tdoc.docId);
            const prog = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
                ? await progressMap(domainId, tdoc.docId, this.user._id) : new Map();
            const completed = rows.filter((lesson) => prog.get(lesson._id.toHexString())?.done).length;
            const enrolled = !!status?.enroll;
            return {
                id: tdoc.docId.toHexString(),
                href: usesProblems
                    ? this.url('dtoj_training_detail', { tid: tdoc.docId })
                    : this.url('dtoj_scratch_course', { tid: tdoc.docId }),
                title: seed.title,
                language: 'scratch',
                ...scratchCourseClassification(tdoc),
                brief: seed.description,
                chapters: seed.stages.length,
                lessons: rows.length,
                problems: usesProblems ? TrainingModel.getPids(tdoc.dag || []).length : 0,
                learning: enrolled,
                progress: rows.length ? Math.round(100 * completed / rows.length) : 0,
                preview: seed.stages.slice(0, 2).map((stage, index) => ({
                    n: String(index + 1).padStart(2, '0'),
                    title: stage.title,
                    label: stage.title,
                })),
            };
        }))).filter((card) => card).concat(customCards);
        const saved = ((await DomainModel.get(domainId)) as any)?.dtojTraining;
        const order: string[] = Array.isArray(saved?.scratchOrder) ? saved.scratchOrder : [];
        const rank = new Map(order.map((id, index) => [id, index]));
        return cards.sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
    }

    private matchesCourse(card: { title: string, brief: string, direction: string, kind: string },
        q: string, direction: string, kind: string) {
        const needle = q.trim().toLowerCase();
        return (!direction || card.direction === direction)
            && (!kind || card.kind === kind)
            && (!needle || `${card.title} ${card.brief || ''}`.toLowerCase().includes(needle));
    }

    @param('q', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('curriculum', Types.String, true)
    async get(domainId: string, q = '', direction = '', kind = '', curriculum = '') {
        const cards = await this.courseCards(domainId);
        const vocab = await scratchVocab(domainId);
        const directions = vocab.directions.slice();
        const kinds = vocab.kinds.slice();
        let vocabDirty = false;
        for (const card of cards) {
            if (card.direction && !directions.includes(card.direction)) {
                directions.push(card.direction);
                vocabDirty = true;
            }
            if (card.kind && !kinds.includes(card.kind)) {
                kinds.push(card.kind);
                vocabDirty = true;
            }
        }
        if (vocabDirty) await saveScratchVocab(domainId, directions, kinds);
        const shown = cards.filter((card) => this.matchesCourse(card, q, direction, kind));
        const countOf = (list: string[], name: string) => list.filter((item) => item === name).length;
        this.view('dtoj_training', {
            pageName: 'dtoj_training_scratch',
            trainingHomework: await loadTrainingHomework(this, domainId, 'scratch'),
            language: 'scratch',
            trainingTitle: 'Scratch训练',
            trainingDescription: '从角色、事件和运动积木开始，一课做一个小作品。',
            boardDescription: '按学习阶段和课程主题筛选图形化课程。',
            directionLabel: '学习阶段',
            kindLabel: '课程主题',
            directionAllLabel: '全部阶段',
            kindAllLabel: '全部主题',
            unclassifiedLabel: '',
            trainingRoute: 'dtoj_scratch_training',
            cppTrainingUrl: this.url('training_main'),
            pythonTrainingUrl: this.url('dtoj_training_python'),
            scratchTrainingUrl: this.url('dtoj_scratch_training'),
            newTrainingUrl: this.url('dtoj_training_create', { query: { language: 'scratch' } }),
            directions,
            kinds,
            direction: directions.includes(direction) ? direction : '',
            kind: kinds.includes(kind) ? kind : '',
            q,
            hot: [],
            learning: cards.filter((card) => card.learning),
            lastProblem: null,
            courses: shown,
            page: shown.length ? 1 : 0,
            pages: shown.length ? 1 : 0,
            qs: queryString({ q, direction, kind }),
            counts: {
                total: cards.length,
                direction: Object.fromEntries(directions.map((name) => [name, countOf(cards.map((card) => card.direction), name)])),
                kind: Object.fromEntries(kinds.map((name) => [name, countOf(cards.map((card) => card.kind), name)])),
            },
            shown: shown.length,
            canCreate: this.user.hasPerm(PERM.PERM_CREATE_TRAINING),
            canSort: this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            canSeedCurriculum: this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            pythonCurriculumUrl: this.url('dtoj_training_python'),
            curriculumNotice: curriculum === 'created'
                ? 'Scratch 课程计划已补齐。'
                : (curriculum === 'exists' ? 'Scratch 课程计划已存在，没有重复创建。' : ''),
        });
    }

    @param('ids', Types.ArrayOf(Types.String))
    @param('q', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    async postReorder(domainId: string, ids: string[], q = '', direction = '', kind = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const cards = await this.courseCards(domainId);
        const visible = new Set(cards.filter((card) => this.matchesCourse(card, q, direction, kind)).map((card) => card.id));
        if (visible.size !== ids.length || new Set(ids).size !== ids.length || ids.some((id) => !visible.has(id))) {
            throw new ValidationError('ids');
        }
        let index = 0;
        const scratchOrder = cards.map((card) => (visible.has(card.id) ? ids[index++] : card.id));
        const saved = ((await DomainModel.get(domainId)) as any)?.dtojTraining || {};
        await DomainModel.edit(domainId, { dtojTraining: { ...saved, scratchOrder } } as any);
        this.response.body = { ok: true };
    }

    @param('names', Types.ArrayOf(Types.String))
    @param('field', Types.String)
    async postReorderTags(domainId: string, names: string[], field: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        if (field !== 'direction' && field !== 'kind') throw new ValidationError('field');
        const { directions, kinds } = await scratchVocab(domainId);
        const current = field === 'direction' ? directions : kinds;
        if (names.length !== current.length || new Set(names).size !== names.length
            || names.some((name) => !current.includes(name))) throw new ValidationError('names');
        await saveScratchVocab(domainId, field === 'direction' ? names : directions, field === 'kind' ? names : kinds);
        this.response.body = { ok: true };
    }

    async postCreateCurriculum() {
        const domainId = this.domain._id;
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const before = (await TrainingModel.getMulti(domainId, { 'dtoj.language': 'scratch' }).project({ _id: 1 }).toArray()).length;
        await ensureScratchCourses(domainId);
        const after = (await TrainingModel.getMulti(domainId, { 'dtoj.language': 'scratch' }).project({ _id: 1 }).toArray()).length;
        this.response.redirect = this.url('dtoj_scratch_training', {
            query: { curriculum: after > before ? 'created' : 'exists' },
        });
    }
}

class ScratchCourseHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    async get(domainId: string, tid: ObjectId) {
        const opened = await TrainingModel.get(domainId, tid);
        if (opened?.dtoj?.language === 'scratch' && ['program', 'work', 'comprehensive'].includes(opened.dtoj?.scratchTask || '')) {
            this.response.redirect = this.url('dtoj_training_detail', { tid });
            return;
        }
        const { tdoc, course, courseKey } = await getScratchTraining(domainId, tid);
        const lessons = await getLessons(domainId, tid);
        const status = await TrainingModel.getStatus(domainId, tid, this.user._id);
        const prog = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            ? await progressMap(domainId, tid, this.user._id) : new Map();
        const latest = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            ? await db.collection(SUBMISSION_COLL)
                .find({ domainId, tid, uid: this.user._id })
                .sort({ version: -1 }).toArray() as ScratchSubmissionDoc[]
            : [];
        const latestByLesson = new Map<string, ScratchSubmissionDoc>();
        for (const row of latest) if (!latestByLesson.has(row.lessonId.toHexString())) latestByLesson.set(row.lessonId.toHexString(), row);
        const coverMarks = await Promise.all(lessons.map(async (lesson) => {
            const block = (lesson.contentBlocks || []).find((item) => item.format === 'cover' && item.audience === 'student');
            if (!block) return '';
            const mark = (await scratchAiMarks(lesson._id.toHexString()))[block.id];
            const imageIndex = mark?.imageIndexes?.[0] || (mark?.imageReady ? 1 : 0);
            if (!imageIndex) return '';
            return `${this.url('dtoj_scratch_lesson_ai_file', { tid, lessonId: lesson._id, field: block.id, kind: 'image' })}?imageIndex=${imageIndex}&w=480`;
        }));
        const coverUrl = new Map(lessons.map((lesson, index) => [lesson._id.toHexString(), coverMarks[index]]));
        const stages = course.stages.map((stage, stageIndex) => ({
            title: stage.title,
            number: stageIndex + 1,
            done: lessons.filter((lesson) => lesson.stageIndex === Number(tdoc.dag?.[stageIndex]?._id ?? stageIndex + 1) && prog.get(lesson._id.toHexString())?.done).length,
            lessons: lessons.filter((lesson) => lesson.stageIndex === Number(tdoc.dag?.[stageIndex]?._id ?? stageIndex + 1)).map((lesson) => {
                const submission = latestByLesson.get(lesson._id.toHexString());
                return {
                    ...lesson,
                    id: lesson._id.toHexString(),
                    number: String(lesson.lessonIndex).padStart(2, '0'),
                    done: !!prog.get(lesson._id.toHexString())?.done,
                    submissionStatus: submission?.status || '',
                    href: lessonHref(this, tid, lesson._id),
                    coverUrl: coverUrl.get(lesson._id.toHexString()) || '',
                };
            }),
        }));
        const count = lessons.length;
        const completed = lessons.filter((lesson) => prog.get(lesson._id.toHexString())?.done).length;
        const loggedIn = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        this.view('dtoj_scratch_course', {
            pageName: 'dtoj_training_scratch',
            course: {
                id: tdoc.docId.toHexString(),
                key: courseKey,
                title: course.title,
                description: course.description,
                grade: course.grade,
                kind: scratchLevels[courseKey] || '图形化',
                sourceTag: tdoc.dtoj?.scratch?.sourceTag || '',
                examPeriodTag: tdoc.dtoj?.scratch?.examPeriodTag || '',
                sourceUrl: course.sourceUrl,
                sourceNote: course.sourceNote || '',
                stages: course.stages.length,
                lessons: count,
            },
            stages,
            loggedIn,
            enrolled: !!status?.enroll,
            progress: count ? Math.round(100 * completed / count) : 0,
            completed,
            canEdit: this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            canReview: this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            reviewUrl: this.url('dtoj_scratch_review'),
            planUrl: this.url('dtoj_scratch_course_edit', { tid }),
            filesUrl: this.url('training_files', { tid }),
            trainingUrl: this.url('dtoj_scratch_training'),
        });
    }

    @param('tid', Types.ObjectId)
    async postEnroll(domainId: string, tid: ObjectId) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        await getScratchTraining(domainId, tid);
        if (!(await enrolled(domainId, tid, this.user._id))) {
            await TrainingModel.enroll(domainId, tid, this.user._id).catch((error: any) => {
                const name = String(error?.name || error?.constructor?.name || '');
                if (!name.includes('TrainingAlreadyEnroll')) throw error;
            });
        }
        this.response.redirect = this.url('dtoj_scratch_course', { tid });
    }
}

class ScratchLessonHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        const { tdoc, course } = await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const stageIndex = (tdoc.dag || []).findIndex((node, index) => Number(node._id ?? index + 1) === lesson.stageIndex);
        const stage = course.stages[stageIndex];
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const completed = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            ? (await progressMap(domainId, tid, this.user._id)).get(lessonId.toHexString())?.done : false;
        const submission = this.user.hasPriv(PRIV.PRIV_USER_PROFILE)
            ? await latestSubmission(domainId, tid, lessonId, this.user._id) : null;
        const canEdit = this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
        const lessonView = presentLesson(lesson);
        const aiMarks = await scratchAiMarks(lessonId.toHexString());
        const imageCacheVersion = String(lesson.updatedAt ? new Date(lesson.updatedAt).getTime() : 0);
        const materialBlock = lessonView.contentBlocks.find((block) => (
            block.audience === 'student' && block.format === 'list'
            && (block.id === 'materials' || block.title.trim() === '这一课的素材')
        ));
        const materialLines = materialBlock ? scratchListItems(materialBlock.text) : [];
        const materialAssetUrls: string[][] = materialLines.map(() => []);
        if (materialBlock && lesson.startingProjectPath && lesson.startingProjectAssetSources?.length) {
            try {
                const project = await readStorage(lesson.startingProjectPath);
                const sprites = scratchProjectSpriteImages(project);
                const backdrops = scratchProjectBackdropImages(project);
                for (const source of lesson.startingProjectAssetSources) {
                    const mark = aiMarks[source.taskId] || {};
                    const ownerField = mark.assetOwnerField || source.taskId;
                    const ownerLine = scratchStepAiBlock([materialBlock], ownerField);
                    if (ownerField !== materialBlock.id && !ownerLine) continue;
                    const items = mark.assetSettings?.items || mark.assetTaskItems || [];
                    const assetName = String(items[source.resultIndex - 1]?.name || '').trim();
                    const asset = source.kind === 'sprite'
                        ? sprites.find((sprite) => sprite.targetId === source.id)
                            || sprites.find((sprite) => assetName && (sprite.name === assetName || sprite.name.startsWith(`${assetName}-`)))
                        : backdrops.find((backdrop) => backdrop.backdropId === source.id)
                            || backdrops.find((backdrop) => assetName && backdrop.name === assetName);
                    if (!asset) continue;
                    const shownName = assetName || asset.name;
                    const lineIndex = ownerLine
                        ? Number(ownerField.slice(materialBlock.id.length + 1)) - 1
                        : materialLines.findIndex((line) => line.includes(shownName));
                    if (lineIndex < 0 || lineIndex >= materialLines.length || !materialLines[lineIndex].includes(shownName)) continue;
                    materialAssetUrls[lineIndex].push(source.kind === 'sprite' && 'targetId' in asset
                        ? `${this.url('dtoj_scratch_start_sprite', { tid, lessonId, spriteId: asset.targetId })}?w=480`
                        : `${this.url('dtoj_scratch_start_backdrop', { tid, lessonId, backdropIndex: String(asset.index) })}?w=680`);
                }
            } catch {
                // Keep the lesson readable if an older starting project has unreadable assets.
            }
        }
        const contentBlocks = lessonView.contentBlocks
            .filter((block) => block.audience === 'student' || canEdit)
            .map((block) => {
                const lines = block.format === 'list' ? scratchListItems(block.text) : scratchStepLines(block.text);
                return {
                    ...block,
                    lines,
                    lineAssetUrls: block.id === materialBlock?.id ? materialAssetUrls : [],
                    lineImageUrls: (block.format === 'list' || block.format === 'steps' ? lines : []).map((_, index) => {
                        const field = `${block.id}${block.format === 'steps' ? 's' : 'l'}${index + 1}`;
                        const mark = aiMarks[field];
                        const displayWidth = block.format === 'steps' || block.format === 'list' ? 680 : 1200;
                        return (mark?.imageIndexes || (mark?.imageReady ? [1] : [])).map((imageIndex) => {
                            const imageUrl = this.url('dtoj_scratch_lesson_ai_file', {
                                tid, lessonId, field, kind: 'image',
                            });
                            return `${imageUrl}?imageIndex=${imageIndex}&v=${imageCacheVersion}&w=${displayWidth}`;
                        });
                    }),
                    stepProjects: (lesson.stepDemos || []).filter((demo) => demo.blockId === block.id).map((demo) => demo.index),
                    codeDemoReady: scratchCodeDemoBlock(block)
                        && (lesson.stepDemos || []).some((demo) => demo.blockId === block.id && demo.index === 1),
                    imageUrls: (aiMarks[block.id]?.imageIndexes || (aiMarks[block.id]?.imageReady ? [1] : []))
                        .map((imageIndex) => {
                            const imageUrl = this.url('dtoj_scratch_lesson_ai_file', {
                                tid, lessonId, field: block.id, kind: 'image',
                            });
                            const displayWidth = block.format === 'cover' ? 960 : 1200;
                            return `${imageUrl}?imageIndex=${imageIndex}&v=${imageCacheVersion}&w=${displayWidth}`;
                        }),
                };
            })
            .filter((block) => block.text.trim() || block.imageUrls.length);
        const studentContentBlocks = contentBlocks.filter((block) => block.audience === 'student');
        const teacherContentBlocks = contentBlocks.filter((block) => block.audience === 'teacher');
        this.view('dtoj_scratch_lesson', {
            pageName: 'dtoj_training_scratch',
            course: { id: tid.toHexString(), title: course.title, sourceUrl: course.sourceUrl },
            lesson: {
                ...lessonView,
                contentBlocks,
                id: lessonId.toHexString(),
                stageTitle: stage?.title || '',
                stageNumber: lesson.stageIndex,
                lessonNumber: lesson.lessonIndex,
                studentContentBlocks,
                teacherContentBlocks,
                materials: lesson.materials.map((item) => item.storagePath && item.id
                    ? { ...item, url: this.url('dtoj_scratch_material_file', { tid, lessonId, materialId: item.id }) }
                    : item),
            },
            completed: !!completed,
            submission: submission ? {
                id: submission._id.toHexString(), version: submission.version,
                status: submission.status, feedback: submission.feedback,
                previewUrl: submission.previewPath ? this.url('dtoj_scratch_file', {
                    tid, lessonId, sid: submission._id, kind: 'preview',
                }) : '',
                updatedAt: submission.updatedAt,
            } : null,
            loggedIn: this.user.hasPriv(PRIV.PRIV_USER_PROFILE),
            enrolled: isEnrolled,
            canEdit,
            editorUrl: this.url('dtoj_scratch_editor', { tid, lessonId }),
            editUrl: this.url('dtoj_scratch_lesson_edit', { tid, lessonId }),
            courseUrl: this.url('dtoj_scratch_course', { tid }),
        });
    }

    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async postComplete(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        await getScratchTraining(domainId, tid);
        if (!(await enrolled(domainId, tid, this.user._id))) throw new AccessDeniedError();
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const completionState = scratchLessonCompletionState(lesson.requiresReview, lesson.contentReady);
        if (completionState === 'review-required') {
            throw new ValidationError('lesson', null, '这节课需要提交作品，并通过教师审核后才能完成。');
        }
        if (completionState === 'content-pending') {
            throw new ValidationError('lesson', null, '教师尚未确认这节课的内容可以完成。');
        }
        await saveProgress(domainId, tid, lessonId, this.user._id, true);
        this.response.redirect = this.url('dtoj_scratch_lesson', { tid, lessonId });
    }
}

class ScratchLessonEditHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const { course } = await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const lessonView = presentLesson(lesson);
        const lessonHex = lessonId.toHexString();
        let startingProjectSprites: { index: number, targetId: string, name: string, url: string, assetType: 'character' | 'prop' }[] = [];
        let startingProjectBackdrops: { index: number, backdropId: string, name: string, url: string, onlyOne: boolean }[] = [];
        let startingProjectSizeBytes = 0;
        let startingProjectReclaimableBytes = 0;
        if (lesson.startingProjectPath) {
            try {
                const project = await readStorage(lesson.startingProjectPath);
                startingProjectSizeBytes = project.length;
                const cleanupPreview = cleanUnreferencedScratchProjectFiles(project);
                startingProjectReclaimableBytes = cleanupPreview.reclaimedBytes;
                startingProjectSprites = scratchProjectSpriteImages(project).map((sprite) => ({
                    index: sprite.index,
                    targetId: sprite.targetId,
                    name: sprite.name,
                    assetType: scratchSpriteAssetType(lesson, sprite.name, sprite.assetType),
                    url: `${this.url('dtoj_scratch_start_sprite', {
                        tid, lessonId, spriteId: sprite.targetId,
                    })}?w=480`,
                }));
                const backdrops = scratchProjectBackdropImages(project);
                startingProjectBackdrops = backdrops.map((backdrop) => ({
                    index: backdrop.index,
                    backdropId: backdrop.backdropId,
                    name: backdrop.name,
                    url: `${this.url('dtoj_scratch_start_backdrop', {
                        tid, lessonId, backdropIndex: String(backdrop.index),
                    })}?w=680`,
                    onlyOne: backdrops.length <= 1,
                }));
            } catch {
                // Keep the lesson editor usable if an older uploaded project has unreadable thumbnails.
                startingProjectSprites = [];
                startingProjectBackdrops = [];
            }
        }
        const aiMarks = await scratchAiMarks(lessonHex);
        const recordedAssetTasks = new Set((lesson.startingProjectAssetSources || []).map((source) => source.taskId));
        for (const [taskId, mark] of Object.entries(aiMarks)) {
            if (!mark.assetReady || mark.asset || recordedAssetTasks.has(taskId)) continue;
            try {
                await completeScratchAsset(
                    domainId, tid, lessonId, taskId,
                    mark.assetTaskItems?.[0]?.name || mark.assetSettings?.items?.[0]?.name || '课时素材',
                    this.user._id,
                );
            } catch {
                // Keep editing usable when an older task no longer maps to a valid block or project asset.
            }
        }
        const contentBlocks = await Promise.all(lessonView.contentBlocks.map(async (block) => {
            const assetTasks = block.assetTasks.filter((task) => task.status === 'draft' || !!aiMarks[task.id]?.asset);
            const taskIds = new Set(assetTasks.map((task) => task.id));
            for (const [taskId, mark] of Object.entries(aiMarks)) {
                const owner = mark.assetOwnerField || '';
                const stepOwner = scratchStepAiBlock([block], owner);
                if (!mark.asset || taskIds.has(taskId) || (owner !== block.id && !stepOwner)) continue;
                const taskItems = mark.assetTaskItems?.length ? mark.assetTaskItems : mark.assetSettings?.items || [];
                const item = taskItems[0];
                if (!item) continue;
                const costumes = taskItems.map((entry) => entry.costume).filter(Boolean).join('、');
                const ownerIndex = Number(owner.slice(block.id.length + 1));
                assetTasks.push({
                    id: taskId,
                    promptMode: mark.assetSettings?.promptMode || 'context',
                    prompt: mark.assetSettings?.prompt || '',
                    spriteStyle: mark.assetSettings?.spriteStyle || 'storybook_watercolor',
                    name: item.name,
                    type: item.type,
                    ...(costumes ? { costumes } : {}),
                    status: 'pending',
                    ...(stepOwner && ownerIndex >= 1 ? { stepIndex: ownerIndex } : {}),
                });
            }
            const stepLines = block.format === 'steps' ? scratchStepLines(block.text) : [];
            const listLines = block.format === 'list' ? scratchListItems(block.text) : [];
            const stepAssetTasks = stepLines.map((_, index) => assetTasks.filter((task) => (task.stepIndex || 1) === index + 1));
            const listAssetTasks = listLines.map((_, index) => assetTasks.filter((task) => (task.stepIndex || 1) === index + 1));
            const readySteps = new Set((lesson.stepDemos || []).filter((demo) => demo.blockId === block.id).map((demo) => demo.index));
            const codeDemoEnabled = scratchCodeDemoBlock(block);
            const stepPending = block.format === 'steps'
                ? await Promise.all(stepLines.map((_, index) => scratchStepTaskPending(lessonId.toHexString(), block.id, index + 1)))
                : [];
            const codeDemoPending = codeDemoEnabled
                ? await scratchStepTaskPending(lessonId.toHexString(), block.id, 1)
                : false;
            return {
                ...block,
                assetTasks,
                stepAssetTasks,
                listAssetTasks,
                stepLines,
                listLines,
                stepReady: stepLines.map((_, index) => readySteps.has(index + 1)),
                stepPending,
                codeDemoEnabled,
                codeDemoReady: codeDemoEnabled && readySteps.has(1),
                codeDemoPending,
            };
        }));
        if (!contentBlocks.some((block) => block.id === 'lessonTitle')) {
            contentBlocks.unshift({
                id: 'lessonTitle',
                title: lesson.title,
                text: '',
                audience: 'student',
                format: 'cover',
                assetTasks: [],
                stepAssetTasks: [],
                listAssetTasks: [],
                stepLines: [],
                listLines: [],
                stepReady: [],
                stepPending: [],
            });
        }
        this.view('dtoj_scratch_lesson_edit', {
            pageName: 'dtoj_training_scratch',
            course: { id: tid.toHexString(), title: course.title },
            lesson: { ...lessonView, contentBlocks, id: lessonId.toHexString() },
            backUrl: this.url('dtoj_scratch_lesson', { tid, lessonId }),
            materialUploadUrl: this.url('dtoj_scratch_material_upload', { tid, lessonId }),
            startingProjectUploadUrl: this.url('dtoj_scratch_start_project', { tid, lessonId }),
            startingProjectCleanUrl: this.url('dtoj_scratch_start_project_clean', { tid, lessonId }),
            startingProjectSpriteDeleteUrl: this.url('dtoj_scratch_start_sprite_delete', { tid, lessonId }),
            startingProjectBackdropDeleteUrl: this.url('dtoj_scratch_start_backdrop_delete', { tid, lessonId }),
            aiUrl: this.url('dtoj_scratch_lesson_ai', { tid, lessonId }),
            stepDemoUploadUrl: this.url('dtoj_scratch_step_demo', { tid, lessonId }),
            aiImageVersion: Date.now().toString(36),
            aiTextModels: AI_TEXT_MODELS,
            aiInboxPath: scratchAiHostHint(lessonHex),
            aiImageInboxPath: scratchAiHostHint(lessonHex, 'image'),
            aiAssetInboxPath: scratchAiHostHint(lessonHex, 'asset'),
            aiMarks,
            startingProjectCharacters: startingProjectSprites.filter((sprite) => sprite.assetType !== 'prop'),
            startingProjectProps: startingProjectSprites.filter((sprite) => sprite.assetType === 'prop'),
            startingProjectBackdrops,
            startingProjectSizeBytes,
            startingProjectReclaimableBytes,
            startingProjectMaxBytes: SCRATCH_PROJECT_MAX_BYTES,
            studentContentBlocks: contentBlocks.filter((block) => block.audience === 'student'),
            teacherContentBlocks: contentBlocks.filter((block) => block.audience === 'teacher'),
        });
    }

    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('title', Types.Title)
    @param('sourceSummary', Types.Content, true)
    @param('outcomes', Types.Content, true)
    @param('knowledge', Types.Content, true)
    @param('steps', Types.Content, true)
    @param('tweak', Types.Content, true)
    @param('drills', Types.Content, true)
    @param('extend', Types.Content, true)
    @param('objectives', Types.Content, true)
    @param('methods', Types.Content, true)
    @param('values', Types.Content, true)
    @param('keyPoints', Types.Content, true)
    @param('difficulties', Types.Content, true)
    @param('pendingSections', Types.Content, true)
    @param('contentReady', Types.String, true)
    @param('contentBlocksJson', Types.Content, true)
    @param('deletedBlockIdsJson', Types.Content, true)
    async post(
        domainId: string, tid: ObjectId, lessonId: ObjectId, title: string, sourceSummary = '',
        outcomes = '', knowledge = '', steps = '', tweak = '', drills = '', extend = '',
        objectives = '', methods = '', values = '', keyPoints = '', difficulties = '',
        pendingSections = '', contentReady = '', contentBlocksJson = '', deletedBlockIdsJson = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await getScratchTraining(domainId, tid);
        const existing = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!existing) throw new AccessDeniedError();
        const list = (value: string) => value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 80);
        const legacyInput = {
            ...existing,
            sourceSummary,
            outcomes: list(outcomes),
            knowledge: list(knowledge),
            steps: list(steps),
            tweak,
            drills: list(drills),
            extend,
            pendingSections: list(pendingSections),
            objectives: list(objectives),
            methods: list(methods),
            values: list(values),
            keyPoints: list(keyPoints),
            difficulties: list(difficulties),
        };
        const contentBlocks = contentBlocksJson ? parseScratchContentBlocks(contentBlocksJson) : legacyContentBlocks(legacyInput);
        const deletedBlockIds = parseDeletedScratchBlocks(deletedBlockIdsJson);
        const fields = scratchContentValues(contentBlocks);
        const studentFields = new Set(contentBlocks.filter((block) => block.audience === 'student').map((block) => block.id));
        const visibleText = (id: string) => studentFields.has(id)
            ? contentBlocks.find((block) => block.id === id)?.text || ''
            : '';
        const outcomeList = list(visibleText('outcomes'));
        const pending = fields.pendingSections;
        const hasVerifiedContent = contentBlocks.some((block) => block.text.trim());
        const outstanding = pending.length ? pending : hasVerifiedContent ? [] : ['课程内容待补充核验'];
        const savedBlocks = contentBlocks.map((block) => block.id === 'pendingSections'
            ? { ...block, text: outstanding.join('\n') }
            : block);
        const lessonTitle = savedBlocks.find((block) => block.id === 'lessonTitle')?.title.trim() || title.trim();
        if (!lessonTitle) throw new ValidationError('title', null, '请填写课时标题。');
        await db.collection(LESSON_COLL).updateOne({ domainId, tid, _id: lessonId }, {
            $set: {
                title: lessonTitle,
                contentBlocks: savedBlocks,
                sourceSummary: fields.sourceSummary,
                task: fields.outcomes.join('\n'),
                knowledge: fields.knowledge,
                outcomes: fields.outcomes,
                steps: fields.steps,
                tweak: fields.tweak,
                drills: fields.drills,
                extend: fields.extend,
                objectives: fields.objectives,
                methods: fields.methods,
                values: fields.values,
                keyPoints: fields.keyPoints,
                difficulties: fields.difficulties,
                updatedAt: new Date(),
                pendingSections: outstanding,
                sourceStatus: hasVerifiedContent
                    ? (outstanding.length ? 'partial' : 'verified')
                    : 'pending',
                contentReady: contentReady === '1',
                requiresReview: outcomeList.length > 0,
            },
        });
        const retained = new Set(savedBlocks.map((block) => block.id));
        const removed = new Set([
            ...lessonContentBlocks(existing).filter((block) => !retained.has(block.id)).map((block) => block.id),
            ...deletedBlockIds.filter((id) => !retained.has(id)),
        ]);
        const lessonHex = lessonId.toHexString();
        const removedFields = Array.from(removed);
        const marks = await scratchAiMarks(lessonHex);
        await Promise.all(Object.entries(marks)
            .filter(([, mark]) => {
                const owner = mark.assetOwnerField || '';
                return mark.asset && !!owner && (removed.has(owner) || removedFields.some((id) => scratchStepAiBlock([{ id, format: 'steps' }, { id, format: 'list' }], owner)?.id === id));
            })
            .map(([taskId]) => cancelScratchAiTask(lessonHex, taskId, 'asset')));
        const removedStepFields = removedFields.flatMap((id) => Array.from({ length: 30 }, (_, index) => [`${id}s${index + 1}`, `${id}l${index + 1}`]).flat());
        await Promise.all([...removedFields, ...removedStepFields].map((field) => removeScratchAiImage(lessonHex, field)));
        this.response.redirect = this.url('dtoj_scratch_lesson', { tid, lessonId });
    }
}

class ScratchStepDemoHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('blockId', Types.String)
    @param('stepIndex', Types.UnsignedInt)
    @param('action', Types.String, true)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId, blockId: string, stepIndex: number, action = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.template = null;
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        if (!aiBlockId(blockId) && !newAiBlockId(blockId)) throw new ValidationError('blockId');
        const block = lessonContentBlocks(lesson).find((item) => item.id === blockId && item.format === 'steps');
        const contentBlock = lessonContentBlocks(lesson).find((item) => item.id === blockId);
        const codeDemo = !!contentBlock && scratchCodeDemoBlock(contentBlock);
        const targetBlock = block || (codeDemo ? contentBlock : null);
        const lines = block ? scratchStepLines(block.text) : (codeDemo && contentBlock?.text.trim() ? [contentBlock.text.trim()] : []);
        if (!targetBlock || stepIndex < 1 || stepIndex > lines.length) throw new ValidationError('stepIndex', null, '这一步不存在，请先保存课时文字。');
        const lessonHex = lessonId.toHexString();
        if (action === 'ai') {
            const { course } = await getScratchTraining(domainId, tid);
            const project = lesson.startingProjectPath ? await readStorage(lesson.startingProjectPath) : null;
            await writeScratchStepTask({
                lessonId: lessonHex, blockId, index: stepIndex,
                course: course.title, lesson: lesson.title, title: targetBlock.title, lines,
                sprites: project ? scratchProjectSpriteImages(project).map((sprite) => sprite.name) : [],
                backdrops: project ? scratchProjectBackdropImages(project).map((backdrop) => backdrop.name) : [],
            });
            this.response.body = { queued: true };
            return;
        }
        if (action === 'cancel') {
            await removeScratchStepTask(lessonHex, blockId, stepIndex);
            this.response.body = { cancelled: true };
            return;
        }
        let raw: Buffer | null = null;
        if (action === 'complete') {
            raw = await readScratchStepResult(lessonHex, blockId, stepIndex);
            if (!raw) {
                this.response.body = { pending: true };
                return;
            }
            try {
                validateScratchProjectBuffer(raw);
            } catch (error) {
                if (error instanceof ScratchProjectValidationError) throw new ValidationError('file', null, error.message);
                throw error;
            }
        } else {
            const file = this.request.files?.file;
            if (!file || !/\.sb3$/i.test(String(file.originalFilename || ''))) {
                throw new ValidationError('file', null, '请选择这一步的 .sb3 项目。');
            }
            await validateUploadedProject(file.filepath, file.size);
            raw = await fs.readFile(file.filepath);
        }
        const storagePath = `scratch-step/${domainId}/${tid.toHexString()}/${lessonHex}/${blockId}/${stepIndex}/${randomUUID()}.sb3`;
        await StorageModel.put(storagePath, raw, this.user._id);
        const previous = (lesson.stepDemos || []).find((demo) => demo.blockId === blockId && demo.index === stepIndex);
        const stepDemos = (lesson.stepDemos || []).filter((demo) => demo.blockId !== blockId || demo.index !== stepIndex);
        stepDemos.push({ blockId, index: stepIndex, path: storagePath });
        await db.collection(LESSON_COLL).updateOne({ domainId, tid, _id: lessonId }, {
            $set: { stepDemos, updatedAt: new Date() },
        });
        if (previous?.path) await StorageModel.del([previous.path], this.user._id).catch(() => {});
        if (action === 'complete') await removeScratchStepTask(lessonHex, blockId, stepIndex);
        this.response.body = { ok: true };
    }
}

class ScratchStepDemoFileHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('blockId', Types.String)
    @param('stepIndex', Types.UnsignedInt)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, blockId: string, stepIndex: number) {
        this.response.template = null;
        await getScratchTraining(domainId, tid);
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        const demo = lesson?.stepDemos?.find((item) => item.blockId === blockId && item.index === stepIndex);
        if (!demo?.path) {
            this.response.status = 404;
            return;
        }
        this.response.body = await readStorage(demo.path);
        this.response.type = 'application/octet-stream';
    }
}

class ScratchStepRunHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('blockId', Types.String)
    @param('stepIndex', Types.UnsignedInt)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, blockId: string, stepIndex: number) {
        const { course } = await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const block = lessonContentBlocks(lesson).find((item) => item.id === blockId);
        const codeDemo = !!block && scratchCodeDemoBlock(block);
        const lines = block?.format === 'steps'
            ? scratchStepLines(block.text)
            : (codeDemo && block?.text.trim() ? [block.text.trim()] : []);
        const demo = lesson.stepDemos?.find((item) => item.blockId === blockId && item.index === stepIndex);
        if (!block || stepIndex < 1 || stepIndex > lines.length || (codeDemo && !demo)) throw new AccessDeniedError();
        const canSaveStart = !codeDemo && this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
        if (canSaveStart && !lesson.startingProjectPath && !demo) throw new AccessDeniedError();
        this.view('dtoj_scratch_editor', {
            pageName: 'dtoj_training_scratch',
            course: { id: tid.toHexString(), title: course.title },
            lesson: { id: lessonId.toHexString(), title: `${lesson.title} · 第 ${stepIndex} 步` },
            goal: lines[stepIndex - 1],
            saveUrl: canSaveStart
                ? this.url('dtoj_scratch_step_start_save', { tid, lessonId, blockId, stepIndex })
                : this.url('dtoj_scratch_save', { tid, lessonId }),
            loadUrl: codeDemo || canSaveStart
                ? this.url('dtoj_scratch_step_file', { tid, lessonId, blockId, stepIndex })
                : this.url('dtoj_scratch_project', { tid, lessonId }),
            assetBaseUrl: this.url('dtoj_scratch_asset', { tid, lessonId, assetId: 'ASSET_ID', format: 'FORMAT' }),
            backUrl: this.url('dtoj_scratch_lesson', { tid, lessonId }),
            startingProjectVersion: canSaveStart ? lesson.startingProjectUpdatedAt?.getTime() || 0 : 0,
            demo: codeDemo || canSaveStart,
            canSaveStart,
        });
    }
}

class ScratchStepStartSaveHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('blockId', Types.String)
    @param('stepIndex', Types.UnsignedInt)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId, blockId: string, stepIndex: number) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.template = null;
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const file = this.request.files?.file;
        if (!file || !/\.sb3$/i.test(String(file.originalFilename || ''))) {
            throw new ValidationError('file', null, '请选择有效的 .sb3 Scratch 起始项目。');
        }
        await validateUploadedProject(file.filepath, file.size);
        const storagePath = `scratch-start/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${randomUUID()}.sb3`;
        const now = new Date();
        await StorageModel.put(storagePath, file.filepath, this.user._id);
        const previous = (lesson.stepDemos || []).find((demo) => demo.blockId === blockId && demo.index === stepIndex);
        const stepDemos = (lesson.stepDemos || []).filter((demo) => demo.blockId !== blockId || demo.index !== stepIndex);
        stepDemos.push({ blockId, index: stepIndex, path: storagePath });
        await db.collection(LESSON_COLL).updateOne({ domainId, tid, _id: lessonId }, {
            $set: {
                startingProjectPath: storagePath,
                startingProjectUpdatedAt: now,
                stepDemos,
                updatedAt: now,
            },
        });
        const stale = [lesson.startingProjectPath, previous?.path].filter((item) => item && item !== storagePath);
        if (stale.length) await StorageModel.del(stale, this.user._id).catch(() => {});
        this.response.body = { ok: true, version: now.getTime() };
    }
}

function scratchProblemReferencePath(domainId: string, docId: number) {
    return `scratch-problem-reference/${domainId}/${docId}.sb3`;
}

class ScratchProblemEditorHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @query('personal', Types.Boolean, true)
    async get(domainId: string, pid: string | number, personal = false) {
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        this.checkPerm(PERM.PERM_SUBMIT_PROBLEM);
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const isWork = (pdoc.tag || []).includes('Scratch作品题');
        const hasReference = isWork && this.user.hasPerm(PERM.PERM_EDIT_TRAINING)
            && await StorageModel.exists(pdoc.scratchReferencePath || scratchProblemReferencePath(domainId, pdoc.docId));
        const viewReference = hasReference && !personal;
        const editorPid = pdoc.pid || pdoc.docId;
        if (hasReference) this.response.addHeader('Cache-Control', 'private, no-store');
        this.view(isWork ? 'dtoj_scratch_problem_work' : 'dtoj_scratch_problem_program', {
            pageName: 'dtoj_training_scratch',
            lesson: { title: pdoc.title },
            editorType: 'problem',
            judgeSubmitUrl: isWork ? '' : this.url('problem_submit', { pid: pdoc.docId }),
            recordListUrl: this.url('record_main', { query: { pid: pdoc.docId, uidOrName: this.user._id } }),
            saveUrl: this.url(viewReference ? 'dtoj_scratch_problem_reference' : 'dtoj_scratch_problem_save', { pid: pdoc.docId }),
            loadUrl: this.url(viewReference ? 'dtoj_scratch_problem_reference' : 'dtoj_scratch_problem_project', { pid: pdoc.docId }),
            referenceToggleUrl: hasReference
                ? this.url('dtoj_scratch_problem_editor', { pid: editorPid, ...(viewReference ? { query: { personal: true } } : {}) })
                : '',
            referenceToggleLabel: viewReference ? '我的作品' : '老师参考项目',
            viewReference,
            assetBaseUrl: this.url('dtoj_scratch_problem_asset', {
                pid: pdoc.docId, assetId: 'ASSET_ID', format: 'FORMAT',
            }),
            backUrl: this.url('problem_detail', { pid: pdoc.pid || pdoc.docId }),
            startingProjectVersion: 0,
            demo: false,
            canSaveStart: false,
        });
    }
}

class ScratchProblemReferenceHandler extends DtojPageHandler {
    @param('pid', Types.ProblemId)
    async get(domainId: string, pid: string | number) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        const storagePath = pdoc.scratchReferencePath || scratchProblemReferencePath(domainId, pdoc.docId);
        this.response.template = null;
        this.response.addHeader('Cache-Control', 'private, no-store');
        if (!pdoc.tag?.includes('Scratch作品题') || !await StorageModel.exists(storagePath)) {
            this.response.status = 404;
            return;
        }
        this.response.type = 'application/octet-stream';
        this.response.body = normalizeScratchProject(await readStorage(storagePath));
    }

    @param('pid', Types.ProblemId)
    async post(domainId: string, pid: string | number) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        const storagePath = pdoc.scratchReferencePath || scratchProblemReferencePath(domainId, pdoc.docId);
        if (!pdoc.tag?.includes('Scratch作品题') || !await StorageModel.exists(storagePath)) throw new AccessDeniedError();
        const file = this.request.files?.file;
        if (!file || !/\.sb3$/i.test(String(file.originalFilename || ''))) {
            throw new ValidationError('file', null, '请选择有效的 .sb3 Scratch 参考项目。');
        }
        await validateUploadedProject(file.filepath, file.size);
        const nextPath = `problem/${domainId}/${pdoc.docId}/scratch-reference/${randomUUID()}.sb3`;
        await StorageModel.put(nextPath, file.filepath, this.user._id);
        await ProblemModel.edit(domainId, pdoc.docId, { scratchReferencePath: nextPath });
        if (pdoc.scratchReferencePath) await StorageModel.del([storagePath], this.user._id).catch(() => {});
        this.response.template = null;
        this.response.body = { ok: true };
    }
}

class ScratchProblemProjectHandler extends DtojPageHandler {
    @param('pid', Types.ProblemId)
    async get(domainId: string, pid: string | number) {
        this.response.template = null;
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        this.checkPerm(PERM.PERM_SUBMIT_PROBLEM);
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const submission = await db.collection(PROBLEM_SUBMISSION_COLL).findOne(
            { domainId, pid: pdoc.docId, uid: this.user._id }, { sort: { version: -1 } },
        ) as ScratchProblemSubmissionDoc | null;
        if (!submission?.projectPath) {
            this.response.status = 204;
            return;
        }
        this.response.type = 'application/octet-stream';
        this.response.body = normalizeScratchProject(await readStorage(submission.projectPath));
    }
}

async function suggestScratchArtwork(handler: DtojPageHandler, title: string, requirements: string, projectPath: string) {
    await handler.limitRate('suggest_artwork_review', 60, 8, '{{user}}');
    handler.response.type = 'application/json';
    try {
        const material = scratchArtworkBlocks(await readStorage(projectPath));
        handler.response.body = { feedback: await suggestArtworkReview({
            title, requirements, language: 'Scratch 积木结构', material,
        }) };
    } catch (error) {
        handler.response.status = error instanceof ScratchProjectValidationError ? 400 : 502;
        handler.response.body = { error: error instanceof ScratchProjectValidationError
            ? error.message : '暂时无法生成作品批注，请稍后重试。' };
    }
}

class ScratchProblemSubmissionHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('sid', Types.ObjectId)
    @query('project', Types.Boolean, true)
    async get(domainId: string, pid: string | number, sid: ObjectId, project = false) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        const submission = await db.collection(PROBLEM_SUBMISSION_COLL).findOne({
            domainId, pid: pdoc.docId, _id: sid, status: 'submitted',
        });
        if (!pdoc.tag.includes('Scratch作品题') || !submission?.projectPath
            || !canReadScratchSubmission(this.user._id, submission.uid, this.user.hasPerm(PERM.PERM_EDIT_TRAINING))) {
            throw new AccessDeniedError();
        }
        this.response.addHeader('Cache-Control', 'private, no-store');
        if (project) {
            this.response.template = null;
            this.response.type = 'application/octet-stream';
            this.response.body = normalizeScratchProject(await readStorage(submission.projectPath));
            return;
        }
        this.view('dtoj_scratch_editor', {
            artworkFeedback: submission.feedback || '',
            artworkReviewUrl: this.user.hasPerm(PERM.PERM_EDIT_TRAINING)
                ? this.url('dtoj_scratch_problem_submission', { pid: pdoc.docId, sid }) : '',
            pageName: 'dtoj_training_scratch',
            lesson: { title: `${pdoc.title} · 第 ${submission.version} 版` },
            loadUrl: this.url('dtoj_scratch_problem_submission', { pid: pdoc.docId, sid, query: { project: true } }),
            backUrl: this.url('record_main', { query: { pid: pdoc.docId, uidOrName: submission.uid } }),
            backLabel: '返回评测记录',
            saveUrl: '', assetBaseUrl: '', startingProjectVersion: 0,
            demo: false, canSaveStart: false, previewOnly: true,
        });
    }
    private async reviewableWork(domainId: string, pid: string | number, sid: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        const submission = await db.collection(PROBLEM_SUBMISSION_COLL).findOne({
            domainId, pid: pdoc.docId, _id: sid, status: 'submitted',
        });
        if (!pdoc.tag.includes('Scratch作品题') || !submission?.projectPath) throw new AccessDeniedError();
        return { pdoc, submission };
    }

    @param('pid', Types.ProblemId)
    @param('sid', Types.ObjectId)
    async postSuggest(domainId: string, pid: string | number, sid: ObjectId) {
        const { pdoc, submission } = await this.reviewableWork(domainId, pid, sid);
        await suggestScratchArtwork(this, pdoc.title, typeof pdoc.content === 'string' ? pdoc.content : JSON.stringify(pdoc.content), submission.projectPath);
    }

    @param('pid', Types.ProblemId)
    @param('sid', Types.ObjectId)
    @param('feedback', Types.Content)
    async postReview(domainId: string, pid: string | number, sid: ObjectId, feedback: string) {
        const { pdoc } = await this.reviewableWork(domainId, pid, sid);
        const text = feedback.trim();
        if (!text || text.length > MAX_FEEDBACK_LENGTH) throw new ValidationError('feedback');
        await db.collection(PROBLEM_SUBMISSION_COLL).updateOne({ domainId, _id: sid, status: 'submitted' }, {
            $set: { feedback: text, reviewer: this.user._id, reviewedAt: new Date() },
        });
        this.response.redirect = this.url('dtoj_scratch_problem_submission', { pid: pdoc.docId, sid });
    }
}

class ScratchProblemSaveHandler extends DtojPageHandler {
    @param('pid', Types.ProblemId)
    @param('action', Types.Name)
    @param('requestId', Types.String)
    async post(domainId: string, pid: string | number, action: string, requestId: string) {
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        this.checkPerm(PERM.PERM_SUBMIT_PROBLEM);
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        if (action !== 'draft' && action !== 'submit') throw new ValidationError('action');
        if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw new ValidationError('requestId');
        await ensureProblemSubmissionIndexes();
        const query = { domainId, pid: pdoc.docId, uid: this.user._id };
        const prior = await db.collection(PROBLEM_SUBMISSION_COLL).findOne({ ...query, requestId }) as ScratchProblemSubmissionDoc | null;
        if (prior) {
            this.response.body = { ok: true, id: prior._id.toHexString(), version: prior.version, duplicate: true };
            return;
        }
        const project = this.request.files?.file;
        if (!project || !/\.sb3$/i.test(String(project.originalFilename || ''))) {
            throw new ValidationError('file', null, '请选择有效的 .sb3 Scratch 项目。');
        }
        if (project.size > SCRATCH_PROJECT_MAX_BYTES) throw new ValidationError('file', null, 'Scratch 项目不能超过 20 MB。');
        await validateUploadedProject(project.filepath, project.size);
        const rawPreview = this.request.files?.preview;
        const preview = Array.isArray(rawPreview) ? rawPreview[0] : rawPreview;
        if (action === 'submit' && !preview) throw new ValidationError('preview', null, '提交作品时请同时上传舞台预览图。');
        if (preview && (preview.size > MAX_PREVIEW_BYTES || preview.size <= 0)) {
            throw new ValidationError('preview', null, '预览图不能超过 5 MB。');
        }
        if (preview) {
            const header = Buffer.alloc(8);
            const fd = await fs.open(preview.filepath, 'r');
            try {
                await fd.read(header, 0, header.length, 0);
            } finally {
                await fd.close();
            }
            if (!header.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
                throw new ValidationError('preview', null, '预览图必须是 PNG 文件。');
            }
        }
        let submission: ScratchProblemSubmissionDoc | undefined;
        /* eslint-disable no-await-in-loop */
        for (let attempt = 0; attempt < 5; attempt++) {
            const last = await db.collection(PROBLEM_SUBMISSION_COLL).findOne(query, { sort: { version: -1 } }) as ScratchProblemSubmissionDoc | null;
            const version = (last?.version || 0) + 1;
            const root = `scratch-problem/${domainId}/${pdoc.docId}/${this.user._id}/${randomUUID()}`;
            const projectPath = `${root}/project.sb3`;
            const previewPath = preview ? `${root}/preview.png` : undefined;
            const now = new Date();
            const candidate: ScratchProblemSubmissionDoc = {
                _id: new ObjectId(), domainId, pid: pdoc.docId, uid: this.user._id,
                version, requestId, projectPath, ...(previewPath ? { previewPath } : {}),
                projectSize: project.size, status: action === 'submit' ? 'submitted' : 'draft',
                createdAt: now, updatedAt: now,
            };
            try {
                await StorageModel.put(projectPath, project.filepath, this.user._id);
                if (preview && previewPath) await StorageModel.put(previewPath, preview.filepath, this.user._id);
                await db.collection(PROBLEM_SUBMISSION_COLL).insertOne(candidate);
                submission = candidate;
                break;
            } catch (error: any) {
                await StorageModel.del([projectPath, ...(previewPath ? [previewPath] : [])], this.user._id).catch(() => {});
                if (error?.code !== 11000) throw error;
                const duplicate = await db.collection(PROBLEM_SUBMISSION_COLL).findOne({ ...query, requestId }) as ScratchProblemSubmissionDoc | null;
                if (duplicate) {
                    this.response.body = { ok: true, id: duplicate._id.toHexString(), version: duplicate.version, duplicate: true };
                    return;
                }
            }
        }
        /* eslint-enable no-await-in-loop */
        if (!submission) throw new ValidationError('file', null, '作品保存冲突过多，请重新保存。');
        this.response.body = { ok: true, id: submission._id.toHexString(), version: submission.version, status: submission.status };
    }
}

class ScratchProblemAssetHandler extends DtojPageHandler {
    @param('pid', Types.ProblemId)
    @param('assetId', Types.String)
    @param('format', Types.Name)
    async prepare(domainId: string, pid: string | number, assetId: string, format: string) {
        const pdoc = await getScratchProblem(domainId, pid, this.user);
        this.checkPerm(PERM.PERM_SUBMIT_PROBLEM);
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(assetId) || !/^(?:json|svg|png|wav|sb3)$/.test(format)) {
            throw new ValidationError('assetId');
        }
        this.args.scratchProblemAssetPath = [
            'scratch-problem', domainId, String(pdoc.docId), String(this.user._id),
            'assets', `${assetId}.${format}`,
        ].join('/');
        this.args.scratchProblemAssetFormat = format;
    }

    async get() {
        const pathValue = this.args.scratchProblemAssetPath;
        if (!await StorageModel.getMeta(pathValue)) {
            this.response.status = 404;
            return;
        }
        this.response.body = await StorageModel.get(pathValue);
        const typeByFormat: Record<string, string> = {
            json: 'application/json', svg: 'image/svg+xml', png: 'image/png', wav: 'audio/wav', sb3: 'application/octet-stream',
        };
        this.response.type = typeByFormat[this.args.scratchProblemAssetFormat] || 'application/octet-stream';
        this.response.addHeader('Cache-Control', 'private, max-age=3600');
    }

    async post() {
        const file = this.request.files?.file;
        if (!file || file.size > 10 * 1024 * 1024 || file.size <= 0) throw new ValidationError('file');
        await StorageModel.put(this.args.scratchProblemAssetPath, file.filepath, this.user._id);
        this.response.body = { status: 'ok' };
    }
}

class ScratchEditorHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        const { course } = await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        if (!this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) throw new AccessDeniedError();
        this.view('dtoj_scratch_editor', {
            pageName: 'dtoj_training_scratch',
            course: { id: tid.toHexString(), title: course.title },
            lesson: { id: lessonId.toHexString(), title: lesson.title },
            goal: presentLesson(lesson).outcomes.join('；'),
            saveUrl: this.url('dtoj_scratch_save', { tid, lessonId }),
            loadUrl: this.url('dtoj_scratch_project', { tid, lessonId }),
            assetBaseUrl: this.url('dtoj_scratch_asset', { tid, lessonId, assetId: 'ASSET_ID', format: 'FORMAT' }),
            backUrl: this.url('dtoj_scratch_lesson', { tid, lessonId }),
            startingProjectVersion: 0,
            demo: false,
        });
    }
}

class ScratchProjectHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        await getScratchTraining(domainId, tid);
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const submission = await latestSubmission(domainId, tid, lessonId, this.user._id);
        if (!submission?.projectPath) {
            this.response.status = 204;
            return;
        }
        this.response.type = 'application/octet-stream';
        this.response.body = normalizeScratchProject(await readStorage(submission.projectPath));
    }
}

class ScratchSaveHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('action', Types.Name)
    @param('requestId', Types.String)
    @param('startingProjectVersion', Types.String, true)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId, action: string, requestId: string, startingProjectVersion = '0') {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        if (action !== 'draft' && action !== 'submit') throw new ValidationError('action');
        if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw new ValidationError('requestId');
        await getScratchTraining(domainId, tid);
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        if (action === 'submit' && !lesson.requiresReview) throw new ValidationError('action', null, '这节课没有需要审核的作品任务。');
        const submittedVersion = Number(startingProjectVersion);
        const currentStartingProjectVersion = lesson.startingProjectUpdatedAt?.getTime() || 0;
        const seenStartingProjectVersion = Number.isSafeInteger(submittedVersion) && submittedVersion >= 0
            ? Math.min(submittedVersion, currentStartingProjectVersion) : 0;
        await ensureIndexes();
        const priorRequest = await db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, uid: this.user._id, requestId });
        if (priorRequest) {
            if (priorRequest.status === 'submitted') {
                await supersedeOlderSubmissions(domainId, tid, lessonId, this.user._id, priorRequest.version);
                await saveProgress(domainId, tid, lessonId, this.user._id, false);
            }
            this.response.body = { ok: true, id: priorRequest._id.toHexString(), version: priorRequest.version, duplicate: true };
            return;
        }
        const project = this.request.files?.file;
        if (!project || !/\.sb3$/i.test(String(project.originalFilename || ''))) throw new ValidationError('file', null, '请选择有效的 .sb3 Scratch 项目。');
        if (project.size > SCRATCH_PROJECT_MAX_BYTES) throw new ValidationError('file', null, 'Scratch 项目不能超过 20 MB。');
        const info = await validateUploadedProject(project.filepath, project.size);
        const preview = this.request.files?.preview;
        if (action === 'submit' && !preview) throw new ValidationError('preview', null, '提交作品时请同时上传舞台预览图。');
        if (preview && (preview.size > MAX_PREVIEW_BYTES || preview.size <= 0)) throw new ValidationError('preview', null, '预览图不能超过 5 MB。');
        if (preview) {
            const png = await fs.readFile(preview.filepath);
            if (png.length < 8 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
                throw new ValidationError('preview', null, '预览图必须是 PNG 文件。');
            }
        }
        let submission: ScratchSubmissionDoc | undefined;
        // Version numbers depend on each failed unique-index insert and must be retried sequentially.
        /* eslint-disable no-await-in-loop */
        for (let attempt = 0; attempt < 5; attempt++) {
            const last = await latestSubmission(domainId, tid, lessonId, this.user._id);
            const version = (last?.version || 0) + 1;
            // A request-specific storage path keeps concurrent version retries from overwriting each other.
            const root = `scratch/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${this.user._id}/${randomUUID()}`;
            const projectPath = `${root}/project.sb3`;
            const previewPath = preview ? `${root}/preview.png` : undefined;
            const now = new Date();
            const candidate: ScratchSubmissionDoc = {
                _id: new ObjectId(), domainId, tid, lessonId, uid: this.user._id,
                version, requestId, startingProjectVersion: seenStartingProjectVersion,
                projectPath, ...(previewPath ? { previewPath } : {}),
                projectSize: project.size, status: action === 'submit' ? 'submitted' : 'draft',
                feedback: '', createdAt: now, updatedAt: now,
            };
            try {
                await StorageModel.put(projectPath, project.filepath, this.user._id);
                if (preview && previewPath) await StorageModel.put(previewPath, preview.filepath, this.user._id);
                await db.collection(SUBMISSION_COLL).insertOne(candidate);
                submission = candidate;
                break;
            } catch (error: any) {
                await StorageModel.del([projectPath, ...(previewPath ? [previewPath] : [])], this.user._id).catch(() => {});
                if (error?.code === 11000) {
                    const duplicate = await db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, uid: this.user._id, requestId });
                    if (duplicate) {
                        if (duplicate.status === 'submitted') {
                            await supersedeOlderSubmissions(domainId, tid, lessonId, this.user._id, duplicate.version);
                            await saveProgress(domainId, tid, lessonId, this.user._id, false);
                        }
                        this.response.body = { ok: true, id: duplicate._id.toHexString(), version: duplicate.version, duplicate: true };
                        return;
                    }
                    continue;
                }
                throw error;
            }
        }
        /* eslint-enable no-await-in-loop */
        if (!submission) throw new ValidationError('file', null, '作品保存冲突过多，请重新提交。');
        if (action === 'submit') {
            await supersedeOlderSubmissions(domainId, tid, lessonId, this.user._id, submission.version);
            await saveProgress(domainId, tid, lessonId, this.user._id, false);
        }
        this.response.body = {
            ok: true, id: submission._id.toHexString(), version: submission.version,
            status: submission.status, targets: info.targets,
        };
    }
}

class ScratchLessonAiHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('action', Types.Name)
    @param('field', Types.Name)
    @param('label', Types.String, true)
    @param('model', Types.String, true)
    @param('text', Types.String, true)
    @param('kind', Types.Name, true)
    @param('polishTone', Types.String, true)
    @param('lengthMode', Types.String, true)
    @param('maxChars', Types.String, true)
    @param('aspectRatio', Types.String, true)
    @param('imageStyle', Types.String, true)
    @param('imageCount', Types.String, true)
    @param('imageMode', Types.String, true)
    @param('imageWidth', Types.UnsignedInt, true)
    @param('imageIndex', Types.String, true)
    @param('assetPromptMode', Types.String, true)
    @param('assetPrompt', Types.String, true)
    @param('assetSpriteStyle', Types.String, true)
    @param('assetItems', Types.String, true)
    @param('assetOwnerField', Types.String, true)
    @param('polishHint', Types.String, true)
    async post(
        domainId: string,
        tid: ObjectId,
        lessonId: ObjectId,
        action: string,
        field: string,
        label = '',
        model = '',
        text = '',
        kind = '',
        polishTone = 'teacher',
        lengthMode = 'keep',
        maxChars = '100',
        aspectRatio = '16:9',
        imageStyle = 'storybook_watercolor',
        imageCount = '1',
        imageMode = 'illustration',
        imageWidth = 0,
        requestedImageIndex = '',
        assetPromptMode = 'context',
        assetPrompt = '',
        assetSpriteStyle = 'storybook_watercolor',
        assetItemsJson = '[]',
        assetOwnerField = '',
        polishHint = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.template = null;
        const fail = (message: string) => {
            this.response.status = 400;
            this.response.body = { error: message };
        };
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) return fail('课时不存在。');
        const blocks = lessonContentBlocks(lesson);
        const knownBlock = blocks.some((block) => block.id === field);
        const stepField = scratchStepAiBlock(blocks, field);
        const assetTaskId = newAiAssetTaskId(field) && (
            action === 'asset' || action === 'completeAsset' || (action === 'cancelTask' && kind === 'asset')
        );
        if (!AI_FIELDS.has(field) && !knownBlock && !newAiBlockId(field) && !assetTaskId && !stepField) return fail('这个栏位不能调用 AI。');
        if (assetTaskId && action !== 'cancelTask' && !assetOwnerField) return fail('新素材任务必须绑定所属内容块。');
        if (assetOwnerField) {
            const knownOwner = blocks.some((block) => block.id === assetOwnerField) || !!scratchStepAiBlock(blocks, assetOwnerField);
            if (!assetTaskId || (!knownOwner && !newAiBlockId(assetOwnerField))) return fail('素材任务对应的内容块无效。');
            const existingTaskOwner = blocks.find((block) => block.assetTasks.some((task) => task.id === field));
            const existingTask = existingTaskOwner?.assetTasks.find((task) => task.id === field);
            const ownerMatches = !!existingTaskOwner && (
                existingTaskOwner.id === assetOwnerField || scratchStepAiBlock([existingTaskOwner], assetOwnerField)?.id === existingTaskOwner.id
            );
            if (action === 'asset' && existingTask && (existingTask.status !== 'draft' || !ownerMatches)) {
                return fail('这个素材任务编号已存在，请重新创建任务卡。');
            }
        }
        const name = label.trim().slice(0, 40) || '课时内容';
        try {
            if (action === 'polish') {
                const source = text.trim();
                if (!source) return fail('先写一点内容。');
                if (!AI_TEXT_MODELS.some((item) => item.id === model)) return fail('请选择文字模型。');
                const tone = AI_POLISH_TONES[polishTone];
                if (!tone) return fail('请选择润色口吻。');
                if (!['keep', 'concise', 'custom'].includes(lengthMode)) return fail('请选择字数设置。');
                let lengthInstruction = '长度大致保持原样，不要为了变长而补充内容。';
                if (lengthMode === 'concise') lengthInstruction = '在完整保留信息的前提下，比原文更简洁。';
                if (lengthMode === 'custom') {
                    if (!/^\d+$/.test(maxChars) || Number(maxChars) < 1 || Number(maxChars) > 1000) return fail('字数上限请填写 1 到 1000 之间的整数。');
                    lengthInstruction = `把正文写到接近 ${Number(maxChars)} 个汉字和标点，不得超过。原文明显更短时，按口吻把同一件事讲完整，不要只改几个字。`;
                }
                const hint = polishHint.trim().slice(0, 500);
                const prompt = [
                    `请润色课时栏「${name}」的原文。`,
                    `说话口吻：${tone}`,
                    `篇幅要求：${lengthInstruction}`,
                    '保留原文里的人物、地点、事件、知识点、Scratch 积木名称、数字和操作顺序，这些词必须出现在正文里，不能删掉或换成更空的说法。',
                    '可以按口吻把同一件事写得更有画面，不要另编原文和补充提示词里没有的情节、角色或操作。',
                    ...(hint ? [`老师补充的要求（必须写进正文，用来展开，不是可有可无的备注）：${hint}`] : []),
                    '润色后的正文直接输出，不要添加说明、标题或引号。',
                    '',
                    source,
                ].join('\n');
                const data = await aiPost('/internal/polish', 'polish', model, { prompt, model });
                this.response.body = { text: String(data.text || '') };
                return;
            }
            if (action === 'image' || action === 'asset') {
                const source = text.trim();
                if (!source) return fail('先写一点内容。');
                if (action === 'image' && !AI_IMAGE_ASPECT_RATIOS.has(aspectRatio)) return fail('请选择配图比例。');
                if (action === 'image' && !AI_IMAGE_STYLES[imageStyle]) return fail('请选择配图风格。');
                if (action === 'asset' && !AI_IMAGE_STYLES[assetSpriteStyle]) return fail('请选择角色/道具风格。');
                const requestedImageCount = Number(imageCount);
                if (action === 'image' && (!Number.isInteger(requestedImageCount) || requestedImageCount < 1 || requestedImageCount > 3)) {
                    return fail('请选择 1 到 3 张配图。');
                }
                if (action === 'image' && imageMode !== 'illustration' && imageMode !== 'steps_grid' && imageMode !== 'blocks') return fail('请选择配图类型。');
                let requestedAssetItems: ScratchAiAssetItem[] = [];
                const customAssetPrompt = assetPrompt.trim();
                if (action === 'asset') {
                    if (assetPromptMode !== 'context' && assetPromptMode !== 'custom') return fail('请选择素材提示词方式。');
                    if (customAssetPrompt.length > 4000) return fail('自定义素材提示词不能超过 4000 个字符。');
                    if (assetPromptMode === 'custom' && !customAssetPrompt) return fail('请填写自定义素材提示词。');
                    let parsedAssetItems: unknown;
                    try {
                        parsedAssetItems = JSON.parse(assetItemsJson);
                    } catch {
                        return fail('素材清单格式有误，请重新填写。');
                    }
                    if (!Array.isArray(parsedAssetItems) || parsedAssetItems.some((item) => (
                        typeof item === 'string'
                        ? item.length > 200
                        : !item || typeof item !== 'object'
                            || typeof (item as any).name !== 'string'
                            || !['sprite', 'character', 'prop', 'backdrop'].includes((item as any).type)
                    ))) {
                        return fail('素材清单格式有误，请重新填写。');
                    }
                    requestedAssetItems = parsedAssetItems.map((item: any) => typeof item === 'string'
                        ? { name: item.trim().replace(/\s+/g, ' '), type: 'character' as const }
                        : {
                            name: item.name.trim().replace(/\s+/g, ' '),
                            type: item.type === 'backdrop' ? 'backdrop' as const : item.type === 'prop' ? 'prop' as const : 'character' as const,
                            ...(typeof item.costume === 'string' && item.costume.trim() ? { costume: item.costume.trim().slice(0, 20) } : {}),
                        }).filter((item) => item.name);
                    if (!requestedAssetItems.length) return fail('请填写要生成的素材。');
                    const sameCharacter = requestedAssetItems.length > 1
                        && requestedAssetItems.length <= 6
                        && requestedAssetItems.every((item) => item.type === 'character' && item.costume && item.name === requestedAssetItems[0].name);
                    if (assetOwnerField && requestedAssetItems.length !== 1 && !sameCharacter) return fail('每个新素材任务只能生成一项素材。角色可以在同一张卡里填写多套造型。');
                    if (requestedAssetItems.some((item) => item.name.length > 200)) return fail('素材描述不能超过 200 个字符。');
                }
                const { course } = await getScratchTraining(domainId, tid);
                const taskInput = {
                    lessonId: lessonId.toHexString(),
                    field,
                    kind: action,
                    label: name,
                    course: course.title,
                    lesson: lesson.title,
                    source,
                    ...(action === 'image' ? {
                        aspectRatio, imageStyle, imageCount: requestedImageCount, imageMode,
                        imageSize: scratchImagePixels(imageWidth, aspectRatio),
                    } : {}),
                    ...(action === 'asset' ? {
                        assetPromptMode, assetPrompt: customAssetPrompt, assetSpriteStyle,
                        assetItems: requestedAssetItems, assetOwnerField,
                    } : {}),
                } as const;
                const queueKey = `${domainId}:${tid.toHexString()}:${lessonId.toHexString()}`;
                const task = await withScratchAiQueue(queueKey, () => writeScratchAiTask(taskInput));
                this.response.body = {
                    queued: true,
                    kind: action,
                    folder: task.folder,
                    file: task.file,
                    resultFile: task.resultFile,
                    resultFiles: task.resultFiles,
                };
                return;
            }
            if (action === 'deleteImage') {
                const index = Number(requestedImageIndex);
                const imagePath = scratchAiImageResultPath(lessonId.toHexString(), field, index);
                if (!imagePath) return fail('请选择要删除的配图。');
                const lessonHex = lessonId.toHexString();
                const after = await withScratchAiQueue(`${domainId}:${tid.toHexString()}:${lessonHex}`, async () => {
                    await removeScratchAiImageResult(lessonHex, field, index);
                    return (await scratchAiMarks(lessonHex))[field] || {};
                });
                this.response.body = {
                    deleted: true,
                    remaining: after.imageIndexes || [],
                    pending: !!after.image,
                };
                return;
            }
            if (action === 'cancelTask') {
                if (kind !== 'image' && kind !== 'asset') return fail('请选择配图或素材任务。');
                const cancel = () => cancelScratchAiTask(lessonId.toHexString(), field, kind as 'image' | 'asset');
                const result = await withScratchAiQueue(`${domainId}:${tid.toHexString()}:${lessonId.toHexString()}`, cancel);
                this.response.body = { ...result, kind };
                return;
            }
            if (action === 'completeAsset') {
                const result = await completeScratchAsset(domainId, tid, lessonId, field, name, this.user._id);
                if ('pending' in result && result.pending) {
                    this.response.body = { pending: true };
                    return;
                }
                const sprites = result.sprites.map((sprite) => ({
                    ...sprite,
                    spriteUrl: sprite.spriteId ? `${this.url('dtoj_scratch_start_sprite', {
                        tid, lessonId, spriteId: sprite.spriteId,
                    })}?w=480` : '',
                }));
                const backdrops = result.backdrops.map((backdrop) => ({
                    ...backdrop,
                    backdropUrl: Number.isInteger(backdrop.backdropIndex) ? `${this.url('dtoj_scratch_start_backdrop', {
                        tid, lessonId, backdropIndex: String(backdrop.backdropIndex),
                    })}?w=680` : '',
                }));
                const projectUsage = await scratchStartingProjectUsage(domainId, tid, lessonId);
                this.response.body = {
                    uploaded: true,
                    kind: 'asset',
                    saved: result.saved,
                    alreadyCompleted: !!result.alreadyCompleted,
                    sprites,
                    backdrops,
                    spriteName: sprites[0]?.spriteName || '',
                    spriteUrl: sprites[0]?.spriteUrl || '',
                    backdropName: backdrops[0]?.backdropName || '',
                    backdropUrl: backdrops[0]?.backdropUrl || '',
                    ...projectUsage,
                };
                return;
            }
            if (action === 'completeImage') {
                const lessonHex = lessonId.toHexString();
                const result = await withScratchAiQueue(`${domainId}:${tid.toHexString()}:${lessonHex}`, () => completeScratchImage(lessonId, field));
                if ('pending' in result && result.pending) {
                    this.response.body = { pending: true };
                    return;
                }
                if ('cancelled' in result && result.cancelled) {
                    this.response.body = { cancelled: true };
                    return;
                }
                if ('notStarted' in result && result.notStarted) {
                    this.response.body = { notStarted: true };
                    return;
                }
                this.response.body = {
                    uploaded: true,
                    kind: 'image',
                    images: result.images.map(({ imageIndex, raw }) => ({
                        imageIndex,
                        src: `data:image/png;base64,${raw.toString('base64')}`,
                    })),
                    totalCount: result.totalCount,
                    alreadyCompleted: result.alreadyCompleted,
                };
                return;
            }
            if (action !== 'upload') return fail('不支持的操作。');
            if (kind !== 'image' && kind !== 'asset') return fail('请选择配图或素材。');
            const upload = this.request.files?.file;
            const files = Array.isArray(upload) ? upload : upload ? [upload] : [];
            if (!files.length || files.length > 3) return fail('请一次选择 1 到 3 张 PNG。');
            if (kind === 'asset' && files.length !== 1) return fail('Scratch 素材一次只能上传一张 PNG。');
            const images = await Promise.all(files.map(async (file) => {
                if (file.size <= 0 || file.size > MAX_AI_PNG_BYTES) throw new Error('每张 PNG 需在 8MB 以内。');
                const raw = await fs.readFile(file.filepath);
                if (!raw.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('请上传 PNG。');
                return raw;
            }));
            if (kind === 'asset') {
                const raw = images[0];
                const result = await completeScratchAsset(domainId, tid, lessonId, field, name, this.user._id, raw);
                if ('pending' in result && result.pending) return fail('没有读到上传的素材，请重试。');
                const sprites = result.sprites.map((sprite) => ({
                    ...sprite,
                    spriteUrl: sprite.spriteId ? `${this.url('dtoj_scratch_start_sprite', {
                        tid, lessonId, spriteId: sprite.spriteId,
                    })}?w=480` : '',
                }));
                const backdrops = result.backdrops.map((backdrop) => ({
                    ...backdrop,
                    backdropUrl: Number.isInteger(backdrop.backdropIndex) ? `${this.url('dtoj_scratch_start_backdrop', {
                        tid, lessonId, backdropIndex: String(backdrop.backdropIndex),
                    })}?w=680` : '',
                }));
                const projectUsage = await scratchStartingProjectUsage(domainId, tid, lessonId);
                this.response.body = {
                    uploaded: true,
                    kind,
                    saved: result.saved,
                    alreadyCompleted: !!result.alreadyCompleted,
                    sprites,
                    backdrops,
                    spriteName: sprites[0]?.spriteName || '',
                    spriteUrl: sprites[0]?.spriteUrl || '',
                    backdropName: backdrops[0]?.backdropName || '',
                    backdropUrl: backdrops[0]?.backdropUrl || '',
                    ...projectUsage,
                };
                return;
            }
            const lessonHex = lessonId.toHexString();
            const imageUpload = await withScratchAiQueue(`${domainId}:${tid.toHexString()}:${lessonHex}`, async () => {
                const imageMark = (await scratchAiMarks(lessonHex))[field] || {};
                const taskIndexes = imageMark.image ? await scratchAiImageTaskIndexes(lessonHex, field) : [];
                const usedIndexes = new Set<number>();
                let nextIndex = await nextScratchAiImageIndex(lessonHex, field);
                const imageIndexes: number[] = [];
                for (let itemIndex = 0; itemIndex < images.length; itemIndex += 1) {
                    const filename = path.basename(String(files[itemIndex].originalFilename || ''));
                    const match = filename.match(new RegExp(`^${field}\\.image-(\\d+)\\.png$`, 'i'));
                    const namedIndex = Number(match?.[1]);
                    const matchingTaskIndex = taskIndexes.includes(namedIndex) && !usedIndexes.has(namedIndex)
                        ? namedIndex
                        : undefined;
                    const assignedIndex = matchingTaskIndex
                        ?? taskIndexes.find((candidate) => !usedIndexes.has(candidate))
                        ?? nextIndex++;
                    if (assignedIndex > 9999) throw new Error('这个内容块的配图数量已达到上限。');
                    usedIndexes.add(assignedIndex);
                    imageIndexes.push(assignedIndex);
                }
                await Promise.all(images.map((raw, index) => saveScratchAiPng(lessonHex, field, 'image', raw, imageIndexes[index])));
                await completeScratchAiTask(lessonHex, field, 'image');
                const completedMark = (await scratchAiMarks(lessonHex))[field] || {};
                return { imageIndexes, totalCount: (completedMark.imageIndexes || []).length };
            });
            this.response.body = {
                uploaded: true,
                kind,
                images: images.map((raw, index) => ({
                    imageIndex: imageUpload.imageIndexes[index],
                    src: `data:image/png;base64,${raw.toString('base64')}`,
                })),
                totalCount: imageUpload.totalCount,
                saved: false,
            };
        } catch (error: any) {
            fail(error?.message || 'AI 请求失败。');
        }
    }
}

class ScratchLessonAiFileHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('field', Types.Name)
    @param('kind', Types.Name)
    @param('imageIndex', Types.String, true)
    @param('w', Types.UnsignedInt, true)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, field: string, kind: string, imageIndex = '1', w = 0) {
        this.response.template = null;
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        const blocks = lesson ? lessonContentBlocks(lesson) : [];
        const block = blocks.find((item) => item.id === field);
        const stepBlock = scratchStepAiBlock(blocks, field);
        const stepIndex = stepBlock ? Number(field.slice(stepBlock.id.length + 1)) : 0;
        const stepItemCount = stepBlock
            ? (stepBlock.format === 'list' ? scratchListItems(stepBlock.text) : scratchStepLines(stepBlock.text)).length
            : 0;
        const stepFieldBlock = stepBlock && stepIndex <= stepItemCount ? stepBlock : null;
        if (!lesson || (!AI_FIELDS.has(field) && !block && !stepFieldBlock)) {
            this.response.status = 404;
            return;
        }
        if (kind === 'image' && (block?.audience === 'student' || stepFieldBlock?.audience === 'student')) {
            await getScratchTraining(domainId, tid);
            if (block?.format !== 'cover') {
                const isEnrolled = await enrolled(domainId, tid, this.user._id);
                requireStudentOrTeacher(this, isEnrolled);
            }
        } else this.checkPerm(PERM.PERM_EDIT_TRAINING);
        if (kind !== 'image' && kind !== 'asset') {
            this.response.status = 404;
            return;
        }
        const marks = await scratchAiMarks(lessonId.toHexString());
        const mark = marks[field];
        const ready = kind === 'image' ? mark?.imageReady : mark?.assetReady;
        if (!ready) {
            this.response.status = 404;
            return;
        }
        const legacy = kind === 'image' ? !!mark?.imageLegacy : !!mark?.assetLegacy;
        const index = kind === 'image' ? Number(imageIndex || 1) : 1;
        if (kind === 'image' && (!Number.isInteger(index) || index < 1 || index > 9999)) {
            this.response.status = 404;
            return;
        }
        const primary = kind === 'image'
            ? scratchAiImageResultPath(lessonId.toHexString(), field, index, legacy)
            : scratchAiResultPath(lessonId.toHexString(), field, kind, legacy);
        const alternate = kind === 'image'
            ? scratchAiImageResultPath(lessonId.toHexString(), field, index, !legacy)
            : scratchAiResultPath(lessonId.toHexString(), field, kind, !legacy);
        const files = [primary, alternate].flatMap((file) => (file ? [file, file.replace(/\.png$/, '.jpg')] : []));
        if (kind === 'image' && index === 1) {
            files.push(scratchAiResultPath(lessonId.toHexString(), field, 'image', legacy));
            files.push(scratchAiResultPath(lessonId.toHexString(), field, 'image', !legacy));
            files.push(...files.filter((file) => file.endsWith('.png')).map((file) => file.replace(/\.png$/, '.jpg')));
        }
        try {
            const images = await Promise.all(files.filter(Boolean).map(async (file) => {
                try {
                    return await fs.readFile(file);
                } catch (error: any) {
                    if (error?.code !== 'ENOENT') throw error;
                    return null;
                }
            }));
            const image = images.find((value) => value !== null);
            if (!image) throw new Error('图片不存在。');
            const jpeg = image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
            const display = DISPLAY_WIDTHS.has(w) ? await scratchDisplayJpeg(image, w) : null;
            this.response.body = display || image;
            this.response.type = display || jpeg ? 'image/jpeg' : 'image/png';
            this.response.addHeader('Cache-Control', 'private, max-age=3600');
        } catch {
            this.response.status = 404;
        }
    }
}

class ScratchAssetHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('assetId', Types.String)
    @param('format', Types.Name)
    async prepare(domainId: string, tid: ObjectId, lessonId: ObjectId, assetId: string, format: string) {
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(assetId) || !/^(?:json|svg|png|wav|sb3)$/.test(format)) {
            throw new ValidationError('assetId');
        }
        this.args.scratchAssetPath = [
            'scratch', domainId, tid.toHexString(), lessonId.toHexString(),
            String(this.user._id), 'assets', `${assetId}.${format}`,
        ].join('/');
        this.args.scratchAssetFormat = format;
    }

    async get() {
        const pathValue = this.args.scratchAssetPath;
        if (!await StorageModel.getMeta(pathValue)) {
            this.response.status = 404;
            return;
        }
        this.response.body = await StorageModel.get(pathValue);
        const typeByFormat: Record<string, string> = {
            json: 'application/json', svg: 'image/svg+xml', png: 'image/png', wav: 'audio/wav', sb3: 'application/octet-stream',
        };
        this.response.type = typeByFormat[this.args.scratchAssetFormat] || 'application/octet-stream';
        this.response.addHeader('Cache-Control', 'private, max-age=3600');
    }

    async post() {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const file = this.request.files?.file;
        if (!file || file.size > 10 * 1024 * 1024 || file.size <= 0) throw new ValidationError('file');
        const pathValue = this.args.scratchAssetPath;
        await StorageModel.put(pathValue, file.filepath, this.user._id);
        this.response.body = { status: 'ok' };
    }
}

class ScratchMaterialUploadHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('label', Types.String, true)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId, label = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const file = this.request.files?.file;
        const filename = path.basename(String(file?.originalFilename || ''));
        const extension = path.extname(filename).toLowerCase();
        const allowed = new Set(['.pdf', '.ppt', '.pptx', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.gif', '.mp4']);
        if (!file || !allowed.has(extension) || file.size <= 0 || file.size > 50 * 1024 * 1024) {
            throw new ValidationError('file', null, '请上传 PDF、Office 文档、图片或 MP4，且文件不超过 50 MB。');
        }
        const cleanLabel = label.trim().slice(0, 80) || filename;
        const materialId = new ObjectId();
        const storagePath = `scratch-materials/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${randomUUID()}${extension}`;
        await StorageModel.put(storagePath, file.filepath, this.user._id);
        await db.collection(LESSON_COLL).updateOne({ domainId, tid, _id: lessonId }, {
            $push: { materials: { id: materialId, label: cleanLabel, url: '', storagePath } },
            $set: { updatedAt: new Date() },
        });
        this.response.redirect = this.url('dtoj_scratch_lesson_edit', { tid, lessonId });
    }
}

class ScratchStartProjectHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson) throw new AccessDeniedError();
        const file = this.request.files?.file;
        if (!file || !/\.sb3$/i.test(String(file.originalFilename || ''))) {
            throw new ValidationError('file', null, '请选择有效的 .sb3 Scratch 起始项目。');
        }
        await validateUploadedProject(file.filepath, file.size);
        const storagePath = `scratch-start/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${randomUUID()}.sb3`;
        const now = new Date();
        await StorageModel.put(storagePath, file.filepath, this.user._id);
        await db.collection(LESSON_COLL).updateOne({ domainId, tid, _id: lessonId }, {
            $set: {
                startingProjectPath: storagePath,
                startingProjectUpdatedAt: now,
                startingProjectAssetSources: [],
                updatedAt: now,
            },
        });
        if (lesson.startingProjectPath) await StorageModel.del([lesson.startingProjectPath], this.user._id);
        this.response.redirect = this.url('dtoj_scratch_lesson_edit', { tid, lessonId });
    }
}

class ScratchStartProjectCleanHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.template = null;
        await getScratchTraining(domainId, tid);
        const result = await cleanScratchStartingProject(domainId, tid, lessonId, this.user._id);
        this.response.body = { ...result, maxBytes: SCRATCH_PROJECT_MAX_BYTES };
    }
}

class ScratchStartSpriteHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('spriteId', Types.String)
    @param('w', Types.UnsignedInt, true)
    @param('download', Types.String, true)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, spriteId: string, w = 0, download = '') {
        this.response.template = null;
        await getScratchTraining(domainId, tid);
        requireStudentOrTeacher(this, await enrolled(domainId, tid, this.user._id));
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson?.startingProjectPath || typeof spriteId !== 'string' || !spriteId || spriteId.length > 200) {
            this.response.status = 404;
            return;
        }
        let sprite: ReturnType<typeof scratchProjectSpriteImages>[number] | undefined;
        try {
            const project = await readStorage(lesson.startingProjectPath);
            sprite = scratchProjectSpriteImages(project).find((item) => item.targetId === spriteId);
        } catch {
            this.response.status = 404;
            return;
        }
        if (!sprite) {
            this.response.status = 404;
            return;
        }
        const types: Record<string, string> = { png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
        const display = download !== '1' && sprite.format.toLowerCase() === 'png' && DISPLAY_WIDTHS.has(w)
            ? await scratchDisplayJpeg(sprite.data, w) : null;
        this.response.body = display || sprite.data;
        this.response.type = display ? 'image/jpeg' : (types[sprite.format.toLowerCase()] || 'application/octet-stream');
        if (download === '1') this.response.disposition = `attachment; filename="${encodeURIComponent(`${sprite.name || '素材'}.${sprite.format}`)}"`;
        this.response.addHeader('Cache-Control', 'private, max-age=3600');
    }
}

class ScratchStartSpriteDeleteHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('spriteId', Types.String)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId, spriteId: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.template = null;
        if (typeof spriteId !== 'string' || !spriteId || spriteId.length > 200) throw new ValidationError('spriteId');
        await getScratchTraining(domainId, tid);
        const sprites = await deleteScratchStartSprite(domainId, tid, lessonId, spriteId, this.user._id);
        this.response.body = {
            deleted: true,
            deletedSpriteId: spriteId,
            sprites: sprites.map((sprite) => ({
                spriteIndex: sprite.index,
                spriteId: sprite.targetId,
                spriteName: sprite.name,
                spriteType: sprite.assetType,
                spriteUrl: `${this.url('dtoj_scratch_start_sprite', {
                    tid, lessonId, spriteId: sprite.targetId,
                })}?w=480`,
            })),
        };
    }
}

class ScratchStartBackdropHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('backdropIndex', Types.String)
    @param('w', Types.UnsignedInt, true)
    @param('download', Types.String, true)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, backdropIndex: string, w = 0, download = '') {
        this.response.template = null;
        await getScratchTraining(domainId, tid);
        requireStudentOrTeacher(this, await enrolled(domainId, tid, this.user._id));
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!lesson?.startingProjectPath || !/^(?:0|[1-9]\d*)$/.test(backdropIndex)) {
            this.response.status = 404;
            return;
        }
        let backdrop: ReturnType<typeof scratchProjectBackdropImages>[number] | undefined;
        try {
            const project = await readStorage(lesson.startingProjectPath);
            backdrop = scratchProjectBackdropImages(project).find((item) => item.index === Number(backdropIndex));
        } catch {
            this.response.status = 404;
            return;
        }
        if (!backdrop) {
            this.response.status = 404;
            return;
        }
        const types: Record<string, string> = { png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
        const display = download !== '1' && backdrop.format.toLowerCase() === 'png' && DISPLAY_WIDTHS.has(w)
            ? await scratchDisplayJpeg(backdrop.data, w) : null;
        this.response.body = display || backdrop.data;
        this.response.type = display ? 'image/jpeg' : (types[backdrop.format.toLowerCase()] || 'application/octet-stream');
        if (download === '1') this.response.disposition = `attachment; filename="${encodeURIComponent(`${backdrop.name || '素材'}.${backdrop.format}`)}"`;
        this.response.addHeader('Cache-Control', 'private, max-age=3600');
    }
}

class ScratchStartBackdropDeleteHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('backdropId', Types.String)
    async post(domainId: string, tid: ObjectId, lessonId: ObjectId, backdropId: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.template = null;
        if (!/^[a-f0-9]{64}$/.test(backdropId)) throw new ValidationError('backdropId');
        await getScratchTraining(domainId, tid);
        const allBackdrops = await deleteScratchStartBackdrop(domainId, tid, lessonId, backdropId, this.user._id);
        this.response.body = {
            deleted: true,
            backdrops: allBackdrops.map((backdrop) => ({
                backdropIndex: backdrop.index,
                backdropId: backdrop.backdropId,
                backdropName: backdrop.name,
                backdropUrl: `${this.url('dtoj_scratch_start_backdrop', {
                    tid, lessonId, backdropIndex: String(backdrop.index),
                })}?w=680`,
                onlyOne: allBackdrops.length <= 1,
            })),
        };
    }
}

class ScratchMaterialFileHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('materialId', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, materialId: ObjectId) {
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        const material = lesson?.materials.find((item) => item.id?.equals(materialId) && item.storagePath);
        if (!material?.storagePath) throw new AccessDeniedError();
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const extension = path.extname(material.storagePath).toLowerCase();
        const types: Record<string, string> = {
            '.pdf': 'application/pdf', '.ppt': 'application/vnd.ms-powerpoint',
            '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.mp4': 'video/mp4',
        };
        this.response.type = types[extension] || 'application/octet-stream';
        this.response.disposition = `attachment; filename="${encodeURIComponent(material.label)}"`;
        this.response.body = await StorageModel.get(material.storagePath);
    }
}

class ScratchSourceImageHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('imageId', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, imageId: ObjectId) {
        await getScratchTraining(domainId, tid);
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        const image = lesson?.sourceImages?.find((item) => item.id.equals(imageId));
        if (!image?.storagePath) throw new AccessDeniedError();
        const isEnrolled = await enrolled(domainId, tid, this.user._id);
        requireStudentOrTeacher(this, isEnrolled);
        const extension = path.extname(image.storagePath).toLowerCase();
        const types: Record<string, string> = {
            '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
        };
        this.response.type = types[extension] || 'application/octet-stream';
        this.response.body = await StorageModel.get(image.storagePath);
    }
}

class ScratchFileHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('sid', Types.ObjectId)
    @param('kind', Types.Name)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, sid: ObjectId, kind: string) {
        const { course } = await getScratchTraining(domainId, tid);
        const submission = await db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, _id: sid }) as ScratchSubmissionDoc | null;
        if (!submission) throw new AccessDeniedError();
        if (!canReadScratchSubmission(
            this.user._id, submission.uid, this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
        )) this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const filePath = kind === 'preview' ? submission.previewPath
            : kind === 'project' || kind === 'project-preview' ? submission.projectPath : '';
        if (!filePath) throw new AccessDeniedError();
        this.response.type = kind === 'preview' ? 'image/png' : 'application/octet-stream';
        const filename = encodeURIComponent(`${course.title}-${submission.version}.sb3`);
        this.response.disposition = kind === 'project' ? `attachment; filename="${filename}"` : 'inline';
        this.response.body = await StorageModel.get(filePath);
    }
}

class ScratchSubmissionPreviewHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('sid', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, sid: ObjectId) {
        const { course } = await getScratchTraining(domainId, tid);
        const submission = await db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, _id: sid }) as ScratchSubmissionDoc | null;
        const lesson = await db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as ScratchLessonDoc | null;
        if (!submission?.projectPath || !lesson) throw new AccessDeniedError();
        if (!canReadScratchSubmission(
            this.user._id, submission.uid, this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
        )) this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.view('dtoj_scratch_editor', {
            pageName: 'dtoj_training_scratch',
            course: { id: tid.toHexString(), title: course.title },
            lesson: { id: lessonId.toHexString(), title: lesson.title },
            goal: '',
            saveUrl: '',
            loadUrl: this.url('dtoj_scratch_file', { tid, lessonId, sid, kind: 'project-preview' }),
            assetBaseUrl: this.url('dtoj_scratch_asset', { tid, lessonId, assetId: 'ASSET_ID', format: 'FORMAT' }),
            backUrl: '/record',
            startingProjectVersion: 0,
            demo: false,
            canSaveStart: false,
            previewOnly: true,
        });
    }
}

class ScratchReviewHandler extends DtojDataHandler {
    @param('q', Types.String, true)
    async get(domainId: string, _q = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await ensureScratchCourses(domainId);
        const rows = await db.collection(SUBMISSION_COLL).find({ domainId, status: 'submitted' })
            .sort({ createdAt: 1 }).limit(200).toArray() as ScratchSubmissionDoc[];
        const tids = Array.from(new Map(rows.map((row) => [row.tid.toHexString(), row.tid])).values());
        const lessonsIds = rows.map((row) => row.lessonId);
        const uids = Array.from(new Set(rows.map((row) => row.uid)));
        const [tdocs, lessons, users] = await Promise.all([
            tids.length ? TrainingModel.getMulti(domainId, { docId: { $in: tids } }).toArray() as any : [],
            lessonsIds.length ? db.collection(LESSON_COLL).find({ domainId, _id: { $in: lessonsIds } }).toArray() as any : [],
            uids.length ? UserModel.getListForRender(domainId, uids, this.user.hasPerm(PERM.PERM_VIEW_USER_PRIVATE_INFO)) : {},
        ]);
        const titles = new Map<string, string>(tdocs.map((tdoc: any): [string, string] => [tdoc.docId.toHexString(), tdoc.title]));
        const lessonTitles = new Map<string, string>(lessons.map((lesson: any): [string, string] => [lesson._id.toHexString(), lesson.title]));
        this.view('dtoj_scratch_review', {
            pageName: 'dtoj_training_scratch',
            rows: rows.map((row) => ({
                id: row._id.toHexString(),
                tid: row.tid.toHexString(),
                lessonId: row.lessonId.toHexString(),
                courseTitle: titles.get(row.tid.toHexString()) || 'Scratch课程',
                lessonTitle: lessonTitles.get(row.lessonId.toHexString()) || '课时',
                student: (users as any)[row.uid]?.uname || `学生 ${row.uid}`,
                uid: row.uid,
                version: row.version,
                createdAt: row.createdAt,
                previewUrl: row.projectPath
                    ? this.url('dtoj_scratch_submission_preview', { tid: row.tid, lessonId: row.lessonId, sid: row._id }) : '',
                projectUrl: this.url('dtoj_scratch_file', {
                    tid: row.tid, lessonId: row.lessonId, sid: row._id, kind: 'project',
                }),
                reviewUrl: this.url('dtoj_scratch_review_item', { tid: row.tid, lessonId: row.lessonId, sid: row._id }),
            })),
            trainingUrl: this.url('dtoj_scratch_training'),
        });
    }
}

class ScratchReviewItemHandler extends DtojPageHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('sid', Types.ObjectId)
    async get(domainId: string, tid: ObjectId, lessonId: ObjectId, sid: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const { course } = await getScratchTraining(domainId, tid);
        const [lesson, submission] = await Promise.all([
            db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }) as any,
            db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, _id: sid }) as any,
        ]);
        if (!lesson || !submission) throw new AccessDeniedError();
        const student = await UserModel.getListForRender(domainId, [submission.uid], this.user.hasPerm(PERM.PERM_VIEW_USER_PRIVATE_INFO)) as any;
        this.view('dtoj_scratch_review_item', {
            pageName: 'dtoj_training_scratch',
            course: { id: tid.toHexString(), title: course.title },
            lesson: { id: lessonId.toHexString(), title: lesson.title },
            submission: {
                id: sid.toHexString(), uid: submission.uid, version: submission.version,
                status: submission.status, feedback: submission.feedback,
                reviewable: submission.status === 'submitted',
                previewUrl: submission.projectPath ? this.url('dtoj_scratch_submission_preview', { tid, lessonId, sid }) : '',
                projectUrl: this.url('dtoj_scratch_file', { tid, lessonId, sid, kind: 'project' }),
                updatedAt: submission.updatedAt,
            },
            studentName: student[submission.uid]?.uname || `学生 ${submission.uid}`,
            reviewUrl: this.url('dtoj_scratch_review_item', { tid, lessonId, sid }),
            queueUrl: this.url('dtoj_scratch_review'),
        });
    }

    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('sid', Types.ObjectId)
    async postSuggest(domainId: string, tid: ObjectId, lessonId: ObjectId, sid: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await getScratchTraining(domainId, tid);
        const [lesson, submission] = await Promise.all([
            db.collection(LESSON_COLL).findOne({ domainId, tid, _id: lessonId }),
            db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, _id: sid, status: 'submitted' }),
        ]);
        if (!lesson || !submission?.projectPath) throw new AccessDeniedError();
        await suggestScratchArtwork(this, lesson.title, [lesson.task, ...lessonContentBlocks(lesson)
            .filter((block) => block.audience === 'student')
            .map((block) => block.text)].filter(Boolean).join('\n'), submission.projectPath);
    }

    @param('tid', Types.ObjectId)
    @param('lessonId', Types.ObjectId)
    @param('sid', Types.ObjectId)
    @param('outcome', Types.Name)
    @param('feedback', Types.Content, true)
    async postReview(domainId: string, tid: ObjectId, lessonId: ObjectId, sid: ObjectId, outcome: string, feedback = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        if (outcome !== 'approved' && outcome !== 'revise') throw new ValidationError('outcome');
        if (feedback.length > MAX_FEEDBACK_LENGTH) throw new ValidationError('feedback');
        await getScratchTraining(domainId, tid);
        const submission = await db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, _id: sid }) as ScratchSubmissionDoc | null;
        if (!submission) throw new AccessDeniedError();
        if (!canReviewScratchSubmission(submission.status)) {
            if (submission.status === 'approved' || submission.status === 'revise') {
                await saveProgress(domainId, tid, lessonId, submission.uid, submission.status === 'approved');
                this.response.redirect = this.url('dtoj_scratch_course', { tid });
                return;
            }
            throw new AccessDeniedError();
        }
        const result = await db.collection(SUBMISSION_COLL).updateOne({
            domainId, tid, lessonId, _id: sid, status: 'submitted',
        }, {
            $set: {
                status: outcome,
                feedback: feedback.trim(),
                reviewer: this.user._id,
                reviewedAt: new Date(),
                updatedAt: new Date(),
            },
        });
        if (result.modifiedCount) {
            await saveProgress(domainId, tid, lessonId, submission.uid, outcome === 'approved');
        } else {
            const reviewed = await db.collection(SUBMISSION_COLL).findOne({ domainId, tid, lessonId, _id: sid }) as ScratchSubmissionDoc | null;
            if (!reviewed || (reviewed.status !== 'approved' && reviewed.status !== 'revise')) throw new AccessDeniedError();
            await saveProgress(domainId, tid, lessonId, reviewed.uid, reviewed.status === 'approved');
        }
        this.response.redirect = this.url('dtoj_scratch_course', { tid });
    }
}

const SCRATCH_LIBRARY_ASSETS_DIR = '/data/file/hydro/scratch-assets';
const SCRATCH_LIBRARY_MIME: Record<string, string> = {
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
};

class ScratchLibraryAssetHandler extends DtojPageHandler {
    notUsage = true;

    @param('filename', Types.Filename)
    async get({ }, filename: string) {
        const match = /^([0-9a-f]{32})\.(svg|png|jpg|jpeg|wav|mp3)$/i.exec(filename);
        if (!match) throw new NotFoundError(filename);
        const safeName = `${match[1].toLowerCase()}.${match[2].toLowerCase()}`;
        const filePath = path.join(SCRATCH_LIBRARY_ASSETS_DIR, safeName);
        try {
            this.response.body = await fs.readFile(filePath);
        } catch {
            throw new NotFoundError(filename);
        }
        this.response.type = SCRATCH_LIBRARY_MIME[match[2].toLowerCase()] || 'application/octet-stream';
        this.response.addHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
}

export async function applyScratch(ctx: Context) {
    SettingModel.langs.scratch ||= {
        key: 'scratch', display: 'Scratch 3', code_file: 'project.sb3',
        execute: '/usr/bin/node /usr/local/lib/hydro-scratch/judge.cjs project.sb3',
        isBinary: true, highlight: 'plaintext', monaco: 'plaintext',
        time_limit_rate: 3, memory_limit_rate: 2, process_limit: 64,
        address_space_limit: false, hidden: false, remote: false,
    };
    registerScratchPlan(ctx);
    ctx.Route('dtoj_scratch_library_asset', '/static/scratch-assets/:filename', ScratchLibraryAssetHandler);
    ctx.Route('dtoj_scratch_training', '/training/scratch', ScratchTrainingHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_scratch_review', '/training/scratch/review', ScratchReviewHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_course', '/training/scratch/:tid', ScratchCourseHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route(
        'dtoj_scratch_lesson_edit', '/training/scratch/:tid/lesson/:lessonId/edit',
        ScratchLessonEditHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_lesson_ai', '/training/scratch/:tid/lesson/:lessonId/ai',
        ScratchLessonAiHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_lesson_ai_file', '/training/scratch/:tid/lesson/:lessonId/ai-file/:field/:kind',
        ScratchLessonAiFileHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_lesson', '/training/scratch/:tid/lesson/:lessonId',
        ScratchLessonHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_step_demo', '/training/scratch/:tid/lesson/:lessonId/step-demo',
        ScratchStepDemoHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_step_file', '/training/scratch/:tid/lesson/:lessonId/step-file/:blockId/:stepIndex',
        ScratchStepDemoFileHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_step_run', '/training/scratch/:tid/lesson/:lessonId/step/:blockId/:stepIndex',
        ScratchStepRunHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_step_start_save', '/training/scratch/:tid/lesson/:lessonId/step-start/:blockId/:stepIndex',
        ScratchStepStartSaveHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_problem_editor', '/p/:pid/scratch-editor',
        ScratchProblemEditorHandler, PERM.PERM_VIEW_PROBLEM,
    );
    ctx.Route(
        'dtoj_scratch_problem_project', '/p/:pid/scratch-project',
        ScratchProblemProjectHandler, PERM.PERM_VIEW_PROBLEM,
    );
    ctx.Route(
        'dtoj_scratch_problem_reference', '/p/:pid/scratch-reference',
        ScratchProblemReferenceHandler, PERM.PERM_EDIT_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_problem_save', '/p/:pid/scratch-save',
        ScratchProblemSaveHandler, PERM.PERM_VIEW_PROBLEM,
    );
    ctx.Route(
        'dtoj_scratch_problem_submission', '/p/:pid/scratch-submission/:sid',
        ScratchProblemSubmissionHandler, PERM.PERM_VIEW_PROBLEM,
    );
    ctx.Route(
        'dtoj_scratch_problem_asset', '/p/:pid/scratch-asset/:assetId/:format',
        ScratchProblemAssetHandler, PERM.PERM_VIEW_PROBLEM,
    );
    ctx.Route(
        'dtoj_scratch_editor', '/training/scratch/:tid/lesson/:lessonId/editor',
        ScratchEditorHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_project', '/training/scratch/:tid/lesson/:lessonId/project',
        ScratchProjectHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_save', '/training/scratch/:tid/lesson/:lessonId/save',
        ScratchSaveHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_material_upload', '/training/scratch/:tid/lesson/:lessonId/material',
        ScratchMaterialUploadHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_start_project', '/training/scratch/:tid/lesson/:lessonId/start-project',
        ScratchStartProjectHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_start_project_clean', '/training/scratch/:tid/lesson/:lessonId/start-project-clean',
        ScratchStartProjectCleanHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_start_sprite', '/training/scratch/:tid/lesson/:lessonId/start-sprite/:spriteId',
        ScratchStartSpriteHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_start_sprite_delete', '/training/scratch/:tid/lesson/:lessonId/start-sprite-delete',
        ScratchStartSpriteDeleteHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_start_backdrop', '/training/scratch/:tid/lesson/:lessonId/start-backdrop/:backdropIndex',
        ScratchStartBackdropHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_start_backdrop_delete', '/training/scratch/:tid/lesson/:lessonId/start-backdrop-delete',
        ScratchStartBackdropDeleteHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_asset', '/training/scratch/:tid/lesson/:lessonId/asset/:assetId/:format',
        ScratchAssetHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_material_file', '/training/scratch/:tid/lesson/:lessonId/material/:materialId',
        ScratchMaterialFileHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_source_image', '/training/scratch/:tid/lesson/:lessonId/source-image/:imageId',
        ScratchSourceImageHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_submission_preview', '/training/scratch/:tid/lesson/:lessonId/submission/:sid/view',
        ScratchSubmissionPreviewHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_file', '/training/scratch/:tid/lesson/:lessonId/submission/:sid/:kind',
        ScratchFileHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_review_item', '/training/scratch/review/:tid/:lessonId/:sid',
        ScratchReviewItemHandler, PERM.PERM_VIEW_TRAINING,
    );
    ctx.Route(
        'dtoj_scratch_complete', '/training/scratch/:tid/lesson/:lessonId/complete',
        ScratchLessonHandler, PERM.PERM_VIEW_TRAINING,
    );
}
