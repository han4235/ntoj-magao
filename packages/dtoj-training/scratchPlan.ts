import crypto from 'node:crypto';
import fs from 'node:fs';
import { DtojDataHandler } from 'dtoj-ui';
import {
    Context, db, ObjectId, param, PERM, TrainingModel, Types, ValidationError,
} from 'hydrooj';

const LESSON_COLL = 'dtoj_scratch_lesson';
const COURSE_COLL = 'dtoj_scratch_course';
const SKILL = 'scratch_course_script';
const MODELS = ['deepseek-flash', 'deepseek-v4-pro', 'gemini-flash', 'gpt-6-luna', 'chatgpt-plan'];

function lines(text: string) {
    return String(text || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function many(value: string | string[] | undefined) {
    if (Array.isArray(value)) return value.map((item) => String(item ?? ''));
    if (value == null || value === '') return [];
    return [String(value)];
}

function aiConfig() {
    let file: { url?: string, secret?: string } = {};
    try {
        file = JSON.parse(fs.readFileSync('/root/.hydro/ai-server.json', 'utf8'));
    } catch { /* 没有本地配置时用环境变量 */ }
    return {
        url: (process.env.AI_SERVER_URL || file.url || 'http://host.docker.internal:8090').replace(/\/$/, ''),
        secret: process.env.AI_SERVER_HMAC_SECRET || file.secret || 'dev-ai-secret',
    };
}

function sign(skill: string, digest: string, kind = '', model = '') {
    const ts = String(Math.floor(Date.now() / 1000));
    const payload = [ts, skill, digest, ...(kind ? [kind] : []), ...(model ? [model] : [])].join('\n');
    const signature = crypto.createHmac('sha256', aiConfig().secret).update(payload).digest('hex');
    return { ts, signature };
}

async function aiFetch(path: string, skill: string, digest: string, init: RequestInit = {}, kind = '', model = '') {
    const { ts, signature } = sign(skill, digest, kind, model);
    const res = await fetch(`${aiConfig().url}${path}`, {
        ...init,
        headers: {
            ...(init.headers || {}),
            'x-ai-timestamp': ts,
            'x-ai-signature': signature,
        },
    });
    const text = await res.text();
    let body: any = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (!res.ok) throw new ValidationError('ai', null, body.detail || text || `AI 服务返回 ${res.status}`);
    return body;
}

function briefOf(body: Record<string, string>, chapterCount: number) {
    return {
        title: body.title.trim(),
        audience: body.audience.trim(),
        duration: body.duration.trim(),
        summary: body.summary.trim(),
        story: body.story.trim(),
        chapterCount,
        model: body.model.trim(),
        objectives: {
            knowledge: lines(body.knowledge),
            methods: lines(body.methods),
            values: lines(body.values),
        },
        keyPoints: lines(body.keyPoints),
        difficulties: lines(body.difficulties),
    };
}

function briefError(brief: ReturnType<typeof briefOf>) {
    if (!brief.title) return '先写课程标题。';
    if (!brief.audience) return '先写最佳人群。';
    if (!brief.duration) return '先写课程时长。';
    if (brief.chapterCount < 1 || brief.chapterCount > 12) return '章节数要在 1 到 12 之间。';
    if (!MODELS.includes(brief.model)) return '请选择一个 AI 模型。';
    return '';
}

function emptyForm() {
    return {
        title: '', audience: '', duration: '', summary: '', story: '',
        knowledge: '', methods: '', values: '', keyPoints: '', difficulties: '',
        chapterCount: '', model: MODELS[0], scriptModel: MODELS[0],
    };
}

function renderPlan(handler: DtojDataHandler, form: Record<string, unknown>, error = '') {
    handler.view('dtoj_scratch_plan', {
        pageName: 'dtoj_scratch_plan',
        models: MODELS,
        plan: form,
        error,
    });
}

function join(items: string[] | undefined) {
    return (items || []).join('\n');
}

const chapterMarks = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

function storyChapterCount(story: string) {
    let count = 0;
    chapterMarks.forEach((mark, index) => {
        if (story.includes(`第${mark}章`) || story.includes(`第${index + 1}章`)) count = index + 1;
    });
    return count;
}

export class ScratchPlanHandler extends DtojDataHandler {
    async get() {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        renderPlan(this, emptyForm());
    }

    @param('title', Types.String, true)
    @param('audience', Types.String, true)
    @param('duration', Types.String, true)
    @param('summary', Types.String, true)
    @param('story', Types.String, true)
    @param('knowledge', Types.String, true)
    @param('methods', Types.String, true)
    @param('values', Types.String, true)
    @param('keyPoints', Types.String, true)
    @param('difficulties', Types.String, true)
    @param('chapterCount', Types.String, true)
    @param('model', Types.String, true)
    async postOutline(
        domainId: string, title = '', audience = '', duration = '', summary = '', story = '',
        knowledge = '', methods = '', values = '', keyPoints = '', difficulties = '', chapterCount = '', model = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const form = {
            ...emptyForm(),
            title: title.trim(), audience: audience.trim(), duration: duration.trim(),
            summary, story, knowledge, methods, values, keyPoints, difficulties,
            chapterCount: String(chapterCount || '').trim(), model: model.trim(), scriptModel: model.trim(),
        };
        if (!form.title || !form.audience || !form.duration) {
            renderPlan(this, form, '补充前先写课程标题、最佳人群和课程时长。');
            return;
        }
        if (!MODELS.includes(form.model)) {
            renderPlan(this, form, '请选择一个 AI 模型。');
            return;
        }
        const text = JSON.stringify({
            mode: 'outline', title: form.title, audience: form.audience, duration: form.duration, model: form.model,
            chapterCount: form.chapterCount, summary, story, knowledge, methods, values, keyPoints, difficulties,
        });
        const digest = crypto.createHash('sha256').update(text).digest('hex');
        const body = new FormData();
        body.append('skill', SKILL);
        body.append('kind', 'scratch_script');
        body.append('model', form.model);
        body.append('text', text);
        body.append('domain_id', domainId);
        const created = await aiFetch('/internal/jobs', SKILL, digest, { method: 'POST', body }, 'scratch_script', form.model);
        this.response.redirect = this.url('dtoj_scratch_plan_job', { jobId: created.id });
    }

    @param('title', Types.String, true)
    @param('audience', Types.String, true)
    @param('duration', Types.String, true)
    @param('summary', Types.String, true)
    @param('story', Types.String, true)
    @param('knowledge', Types.String, true)
    @param('methods', Types.String, true)
    @param('values', Types.String, true)
    @param('keyPoints', Types.String, true)
    @param('difficulties', Types.String, true)
    @param('chapterCount', Types.String, true)
    @param('model', Types.String, true)
    @param('scriptModel', Types.String, true)
    async postGenerate(
        domainId: string, title = '', audience = '', duration = '', summary = '', story = '',
        knowledge = '', methods = '', values = '', keyPoints = '', difficulties = '', chapterCount = 4, model = '', scriptModel = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const chosen = (scriptModel || model).trim();
        const brief = briefOf({
            title, audience, duration, summary, story, knowledge, methods, values, keyPoints, difficulties, model: chosen,
        }, Number(chapterCount) || 4);
        const error = briefError(brief);
        if (error) {
            renderPlan(this, {
                ...brief, knowledge, methods, values, keyPoints, difficulties,
                chapterCount: brief.chapterCount, model, scriptModel: chosen,
            }, error);
            return;
        }
        const text = JSON.stringify(brief);
        const digest = crypto.createHash('sha256').update(text).digest('hex');
        const form = new FormData();
        form.append('skill', SKILL);
        form.append('kind', 'scratch_script');
        form.append('model', brief.model);
        form.append('text', text);
        form.append('domain_id', domainId);
        const created = await aiFetch('/internal/jobs', SKILL, digest, { method: 'POST', body: form }, 'scratch_script', brief.model);
        this.response.redirect = this.url('dtoj_scratch_plan_job', { jobId: created.id });
    }
}

export class ScratchPlanJobHandler extends DtojDataHandler {
    @param('jobId', Types.String)
    async get(domainId: string, jobId: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        let job: any = null;
        let error = '';
        try {
            job = await aiFetch(`/internal/jobs/${jobId}`, 'get', jobId);
        } catch (err: any) {
            error = err.message || '没有找到这次生成。';
        }
        const brief = job?.text ? JSON.parse(job.text) : null;
        if (brief?.mode === 'outline' && job?.status === 'done' && job.payload?.outline) {
            const outline = job.payload.outline;
            renderPlan(this, {
                title: brief.title, audience: brief.audience, duration: brief.duration || '',
                summary: brief.summary || outline.summary,
                knowledge: brief.knowledge || join(outline.knowledge),
                methods: brief.methods || join(outline.methods),
                values: brief.values || join(outline.values),
                keyPoints: brief.keyPoints || join(outline.keyPoints),
                difficulties: brief.difficulties || join(outline.difficulties),
                story: storyChapterCount(String(brief.story || '')) === Number(brief.chapterCount)
                    ? brief.story
                    : outline.story,
                chapterCount: brief.chapterCount || '', model: brief.model, scriptModel: brief.model,
            });
            return;
        }
        if (brief?.mode === 'outline' && job?.status === 'failed') {
            renderPlan(this, {
                ...emptyForm(), title: brief.title || '', audience: brief.audience || '',
                duration: brief.duration || '90min', model: brief.model || MODELS[0], scriptModel: brief.model || MODELS[0],
            }, (job.errors || []).join(' ') || '课程说明没有生成出来。');
            return;
        }
        const chapters = job?.status === 'done' ? (job.payload?.chapters || []) : [];
        this.view('dtoj_scratch_plan', {
            pageName: 'dtoj_scratch_plan',
            models: MODELS,
            job: job ? { id: jobId, status: job.status, errors: job.errors || [], createdAt: job.createdAt || 0 } : null,
            now: Math.floor(Date.now() / 1000),
            brief,
            chapters,
            error,
            saveUrl: this.url('dtoj_scratch_plan_job', { jobId }),
        });
    }

    @param('jobId', Types.String)
    @param('chapterTitle', Types.ArrayOf(Types.String), true)
    @param('lessonTitle', Types.ArrayOf(Types.String), true)
    @param('story', Types.ArrayOf(Types.String), true)
    @param('task', Types.ArrayOf(Types.String), true)
    @param('knowledge', Types.ArrayOf(Types.String), true)
    @param('steps', Types.ArrayOf(Types.String), true)
    @param('tweak', Types.ArrayOf(Types.String), true)
    async postSave(
        domainId: string, jobId: string, chapterTitle: string[] = [], lessonTitle: string[] = [],
        story: string[] = [], task: string[] = [], knowledge: string[] = [], steps: string[] = [], tweak: string[] = [],
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const job = await aiFetch(`/internal/jobs/${jobId}`, 'get', jobId);
        if (job.status !== 'done' || !job.text) throw new ValidationError('job', null, '剧本还没生成完。');
        const brief = JSON.parse(job.text);
        const invalid = briefError(brief);
        if (invalid) throw new ValidationError('brief', null, invalid);
        const titles = many(chapterTitle);
        const lessons = many(lessonTitle);
        const stories = many(story);
        const tasks = many(task);
        const knowledges = many(knowledge);
        const stepTexts = many(steps);
        const tweaks = many(tweak);
        if (!titles.length || titles.length !== brief.chapterCount) throw new ValidationError('chapters', null, '章节数量和生成时不一致。');
        const chapters = titles.map((title, index) => ({
            title: String(title || '').trim(),
            lessonTitle: String(lessons[index] || title || '').trim(),
            story: String(stories[index] || '').trim(),
            task: String(tasks[index] || '').trim(),
            knowledge: lines(knowledges[index] || ''),
            steps: lines(stepTexts[index] || ''),
            tweak: String(tweaks[index] || '').trim(),
        }));
        if (chapters.some((chapter) => !chapter.title || !chapter.lessonTitle || !chapter.story || !chapter.task || chapter.steps.length < 3 || !chapter.knowledge.length || !chapter.tweak)) {
            throw new ValidationError('chapters', null, '每一章都要有标题、故事、任务、至少三条步骤、积木和改一改。');
        }
        const courseKey = `ai-${new ObjectId().toHexString()}`;
        const outline = job.payload?.outline || {};
        const summary = brief.summary || outline.summary || '';
        const objectives = {
            knowledge: brief.objectives.knowledge.length ? brief.objectives.knowledge : (outline.knowledge || []),
            methods: brief.objectives.methods.length ? brief.objectives.methods : (outline.methods || []),
            values: brief.objectives.values.length ? brief.objectives.values : (outline.values || []),
        };
        const keyPoints = brief.keyPoints.length ? brief.keyPoints : (outline.keyPoints || []);
        const difficulties = brief.difficulties.length ? brief.difficulties : (outline.difficulties || []);
        if (!summary || !objectives.knowledge.length || !objectives.methods.length || !objectives.values.length || !keyPoints.length || !difficulties.length) {
            throw new ValidationError('outline', null, '概要或教学目标没有生成出来，请重新生成。');
        }
        const durationText = /^\d+$/.test(String(brief.duration)) ? `${brief.duration}分钟` : brief.duration;
        const overview = [`最佳人群：${brief.audience}`, `课程时长：${durationText}`, summary].join('\n');
        const dag = chapters.map((chapter, index) => ({
            _id: index + 1, title: chapter.title, requireNids: [], pids: [],
        }));
        const tid = await TrainingModel.add(domainId, brief.title, summary, this.user._id, dag as any, summary, 0);
        await TrainingModel.edit(domainId, tid, {
            dtoj: {
                language: 'scratch',
                scratch: {
                    courseKey,
                    grade: brief.audience,
                    sourceNote: '',
                    stageCount: chapters.length,
                    lessonCount: chapters.length,
                },
            },
        } as any);
        await db.collection(COURSE_COLL).insertOne({
            _id: new ObjectId(), domainId, courseKey, tid,
        });
        const now = new Date();
        await db.collection(LESSON_COLL).insertMany(chapters.map((chapter, index) => ({
            _id: new ObjectId(),
            domainId,
            tid,
            courseKey,
            stageIndex: index + 1,
            lessonIndex: 1,
            sourceLessonId: index + 1,
            title: chapter.lessonTitle,
            sourceUrl: '',
            sourceStatus: 'verified' as const,
            pendingSections: [],
            sourceSummary: overview,
            task: chapter.task,
            knowledge: chapter.knowledge,
            outcomes: [chapter.task],
            steps: chapter.steps,
            tweak: chapter.tweak,
            drills: [],
            extend: chapter.story,
            objectives: objectives.knowledge,
            methods: objectives.methods,
            values: objectives.values,
            keyPoints,
            difficulties,
            materials: [],
            contentReady: true,
            requiresReview: true,
            updatedAt: now,
        })));
        this.response.redirect = this.url('dtoj_scratch_course', { tid });
    }
}

export class ScratchPlanPollHandler extends DtojDataHandler {
    @param('jobId', Types.String)
    async get(domainId: string, jobId: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.type = 'application/json';
        try {
            const job = await aiFetch(`/internal/jobs/${jobId}`, 'get', jobId);
            this.response.body = {
                status: job.status,
                errors: job.errors || [],
                logs: job.logs || [],
                createdAt: job.createdAt || 0,
            };
        } catch (err: any) {
            this.response.body = { error: err.message || '没有找到这次生成。' };
        }
    }
}

export function registerScratchPlan(ctx: Context) {
    ctx.Route('dtoj_scratch_plan', '/training/scratch/plan', ScratchPlanHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_poll', '/training/scratch/plan/:jobId/poll', ScratchPlanPollHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_job', '/training/scratch/plan/:jobId', ScratchPlanJobHandler, PERM.PERM_EDIT_TRAINING);
}
