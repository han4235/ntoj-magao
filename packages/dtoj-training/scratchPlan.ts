import crypto from 'node:crypto';
import fs from 'node:fs';
import { DtojDataHandler } from 'dtoj-ui';
import {
    Context, db, DomainModel, ObjectId, param, PERM, ProblemModel, StorageModel, TrainingModel, Types, ValidationError,
} from 'hydrooj';
import { removeScratchAiInboxes, removeScratchStepTask, writeScratchStepTask } from './scratchAiLocal';

const LESSON_COLL = 'dtoj_scratch_lesson';
const COURSE_COLL = 'dtoj_scratch_course';
const SKILL = 'scratch_course_script';
const SCRATCH_WORK_SKILL = 'scratch_work_import';
const scratchStages = ['小学1年级', '1年级及以上', '3年级及以上', '进阶学年'];
const scratchTopics = ['启蒙', '入门', '基础', '进阶'];

function cleanName(raw: string) {
    return String(raw || '').trim().replace(/\s+/g, ' ');
}

function listedTags(saved: unknown, base: string[]) {
    const extra = Array.isArray(saved) ? saved.map((item) => cleanName(String(item || ''))).filter(Boolean) : [];
    const names = base.slice();
    for (const name of extra) if (!names.includes(name)) names.push(name);
    return names;
}

export async function scratchVocab(domainId: string) {
    const saved = ((await DomainModel.get(domainId)) as any)?.dtojTraining || {};
    return {
        directions: listedTags(saved.scratchDirections, scratchStages),
        kinds: listedTags(saved.scratchKinds, scratchTopics),
    };
}

export async function saveScratchVocab(domainId: string, directions: string[], kinds: string[]) {
    const saved = ((await DomainModel.get(domainId)) as any)?.dtojTraining || {};
    await DomainModel.edit(domainId, { dtojTraining: { ...saved, scratchDirections: directions, scratchKinds: kinds } } as any);
}

function scratchTaskOf(course: any) {
    return normalizeScratchTask(course?.dtoj?.scratchTask || '');
}

function normalizeScratchTask(value: string) {
    if (value === 'program' || value === 'work' || value === 'comprehensive') return value;
    return 'teach';
}

export async function scratchLessonIdsForCourse(domainId: string, tid: ObjectId) {
    const lessons = await db.collection(LESSON_COLL).find({ domainId, tid }).project({ _id: 1 }).toArray();
    return lessons.map((lesson: any) => String(lesson._id));
}

const MODELS = ['deepseek-flash', 'deepseek-v4-pro', 'gemini-flash', 'gpt-6-luna', 'chatgpt-plan'];

function lines(text: string) {
    return String(text || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function many(value: string | string[] | Record<string, string> | undefined) {
    if (Array.isArray(value)) return value.map((item) => String(item ?? ''));
    if (value && typeof value === 'object') {
        return Object.keys(value).sort((a, b) => Number(a) - Number(b)).map((key) => String(value[key] ?? ''));
    }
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

function lessonRows(body: Record<string, any>) {
    const titles = many(body.lessonTopic);
    const skills = many(body.lessonSkill);
    const facts = many(body.lessonFact);
    const skillCounts = many(body.lessonSkillCount);
    const factChars = many(body.lessonFactChars);
    const count = Math.max(titles.length, skills.length, facts.length, skillCounts.length, factChars.length);
    return Array.from({ length: count }, (_, index) => ({
        title: String(titles[index] || '').trim(),
        skill: String(skills[index] || '').trim(),
        knowledge: String(facts[index] || '').trim(),
        skillCount: Math.min(12, Math.max(1, Number(skillCounts[index]) || 3)),
        factChars: Math.min(120, Math.max(8, Number(factChars[index]) || 40)),
    })).filter((row) => row.title || row.skill || row.knowledge || skillCounts.length || factChars.length);
}

function packedLessons(raw: string) {
    if (!raw.trim()) return null;
    try {
        const rows = JSON.parse(raw);
        if (!Array.isArray(rows)) return null;
        return rows.map((row) => ({
            title: String(row?.title || '').trim(),
            skill: String(row?.skill || '').trim(),
            knowledge: String(row?.knowledge || '').trim(),
            skillCount: Math.min(12, Math.max(1, Number(row?.skillCount) || 3)),
            factChars: Math.min(120, Math.max(8, Number(row?.factChars) || 40)),
        })).filter((row) => row.title || row.skill || row.knowledge);
    } catch {
        return null;
    }
}

function briefOf(body: Record<string, any>, chapterCount: number) {
    return {
        scratchTask: normalizeScratchTask(body.scratchTask || ''),
        title: body.title.trim(),
        audience: body.audience.trim(),
        duration: body.duration.trim(),
        summary: body.summary.trim(),
        story: body.story.trim(),
        chapterCount,
        model: body.model.trim(),
        lessons: lessonRows(body),
        objectives: {
            knowledge: lines(body.knowledge),
            methods: lines(body.methods),
            values: lines(body.values),
        },
        keyPoints: lines(body.keyPoints),
        difficulties: lines(body.difficulties),
    };
}

function charLimit(raw: string, fallback: number, max = 800) {
    const value = Number(String(raw || '').trim());
    if (!Number.isInteger(value)) return fallback;
    return Math.min(max, Math.max(20, value));
}

function charLimits(input: Record<string, string>) {
    return {
        summary: charLimit(input.summaryChars, 200),
        knowledge: charLimit(input.knowledgeChars, 80, 400),
        methods: charLimit(input.methodsChars, 80, 400),
        values: charLimit(input.valuesChars, 80, 400),
        keyPoints: charLimit(input.keyPointsChars, 60, 400),
        difficulties: charLimit(input.difficultiesChars, 60, 400),
        story: charLimit(input.storyChars, 200),
    };
}

function briefError(brief: ReturnType<typeof briefOf>) {
    if (!brief.title) return '先写课程标题。';
    if (!brief.audience) return '先写最佳人群。';
    if (!brief.duration) return '先写课程时长。';
    if (brief.chapterCount < 1 || brief.chapterCount > 32) return '章节数要在 1 到 32 之间。';
    if (!MODELS.includes(brief.model)) return '请选择一个 AI 模型。';
    return '';
}

function emptyForm() {
    return {
        scratchTask: 'teach', title: '', audience: '', duration: '', summary: '', story: '',
        knowledge: '', methods: '', values: '', keyPoints: '', difficulties: '',
        chapterCount: '', model: 'gemini-flash', scriptModel: 'gemini-flash',
    };
}

function renderPlan(handler: DtojDataHandler, form: Record<string, unknown>, error = '') {
    handler.view('dtoj_scratch_plan', {
        pageName: 'dtoj_scratch_plan',
        models: MODELS,
        plan: form,
        error,
        polishUrl: handler.url('dtoj_scratch_plan_polish'),
        lessonSaveUrl: form.lessonSaveUrl || '',
    });
}

function join(items: string[] | undefined) {
    return (items || []).join('\n');
}

function paragraphs(items: string[]) {
    return items.map((item) => item.trim()).filter(Boolean).join('\n\n');
}

function xml(text: string) {
    return text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char] || char));
}

function renderFlow(flow: any) {
    const nodes = Array.isArray(flow?.nodes) ? flow.nodes : [];
    const edges = Array.isArray(flow?.edges) ? flow.edges : [];
    if (nodes.length < 2) return '';
    const width = 168;
    const placed: Array<{ id: string, shape: string, text: string, x: number, y: number, w: number, h: number, cx: number, cy: number }> = [];
    let y = 16;
    nodes.forEach((node) => {
        const shape = node.shape === 'diamond' || node.shape === 'oval' ? node.shape : 'rect';
        const h = shape === 'diamond' ? 78 : 46;
        const x = 36;
        placed.push({
            id: String(node.id || ''), shape, text: String(node.text || '').slice(0, 24),
            x, y, w: width, h, cx: x + width / 2, cy: y + h / 2,
        });
        y += h + 34;
    });
    const byId = new Map(placed.map((node) => [node.id, node]));
    const parts: string[] = [];
    let lane = 0;
    edges.forEach((edge) => {
        const from = byId.get(String(edge.from || ''));
        const to = byId.get(String(edge.to || ''));
        if (!from || !to) return;
        const label = xml(String(edge.label || ''));
        if (to.y >= from.y) {
            parts.push(`<line x1="${from.cx}" y1="${from.y + from.h}" x2="${to.cx}" y2="${to.y}" fill="none" stroke="#24527f" stroke-width="1.6" marker-end="url(#flow-arrow)"/>`);
            if (label) parts.push(`<text fill="#24527f" font-size="13" x="${from.cx + 8}" y="${(from.y + from.h + to.y) / 2}">${label}</text>`);
            return;
        }
        const side = 250 + lane * 18;
        lane += 1;
        parts.push(`<polyline points="${from.cx + from.w / 2},${from.cy} ${side},${from.cy} ${side},${to.cy} ${to.cx + to.w / 2},${to.cy}" fill="none" stroke="#24527f" stroke-width="1.6" marker-end="url(#flow-arrow)"/>`);
        if (label) parts.push(`<text fill="#24527f" font-size="13" x="${side - 16}" y="${(from.cy + to.cy) / 2}">${label}</text>`);
    });
    const shapes = placed.map((node) => {
        const text = xml(node.text);
        const label = `<text fill="#fff" font-size="15" text-anchor="middle" x="${node.cx}" y="${node.cy + 5}">${text}</text>`;
        if (node.shape === 'oval') return `<ellipse cx="${node.cx}" cy="${node.cy}" rx="${node.w / 2}" ry="${node.h / 2}" fill="#3b82c4"/>${label}`;
        if (node.shape === 'diamond') {
            const points = `${node.cx},${node.y} ${node.x + node.w},${node.cy} ${node.cx},${node.y + node.h} ${node.x},${node.cy}`;
            return `<polygon points="${points}" fill="#3b82c4"/>${label}`;
        }
        return `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="8" fill="#3b82c4"/>${label}`;
    });
    const canvasWidth = 250 + Math.max(0, lane - 1) * 18 + 24;
    return `<svg class="sl-flow" viewBox="0 0 ${canvasWidth} ${y + 8}" role="img" aria-label="流程图"><defs><marker id="flow-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#24527f"/></marker></defs>${parts.join('')}${shapes.join('')}</svg>`;
}

function lessonBlocks(chapter: {
    lessonTitle: string, story: string, task: string, explanation?: string, knowledge: string[], materials: string[], steps: string[], practice: string,
    plan?: string, upgrade?: string, broaden?: string, wonder?: string, checks?: string,
    goalContent?: string, goalMinutes?: string, goals?: string[], goalHard?: string, goalGear?: string, analysis?: string, flow?: any,
}, teacher: { pending: string[], objectives: string[], methods: string[], values: string[], keyPoints: string[], difficulties: string[] }) {
    const steps = chapter.steps.map((item) => item.trim().replace(/^第\s*\d+\s*步\s*[：:、.]?\s*/, '').trim()).filter(Boolean);
    const rows: Array<[string, string, string, 'student' | 'teacher', string]> = [
        ['lessonTitle', chapter.lessonTitle, '', 'student', 'cover'],
        ['goal', '课程目标', [
            chapter.goalContent ? `课程内容：${chapter.goalContent}` : '',
            chapter.goalMinutes ? `课程时间：${chapter.goalMinutes}` : '',
            chapter.goals?.length ? `教学目标：\n${chapter.goals.map((item, index) => `${index + 1}. ${item}`).join('\n')}` : '',
            chapter.goalHard ? `教学难点：${chapter.goalHard}` : '',
            chapter.goalGear ? `设备要求：${chapter.goalGear}` : '',
        ].filter(Boolean).join('\n\n'), 'student', 'markdown'],
        ['sourceSummary', '我们今天的故事', chapter.story, 'student', 'markdown'],
        ['outcomes', '我们最终的效果', chapter.task, 'student', 'markdown'],
        ['knowledge', '程序解析', `${chapter.analysis || chapter.knowledge.join('\n\n')}${renderFlow(chapter.flow) ? `\n\n<!--flow-->\n${renderFlow(chapter.flow)}` : ''}`, 'student', 'markdown'],
        ['materials', '这一课的素材', (chapter.materials || []).join('\n\n<!--item-->\n\n'), 'student', 'list'],
        ['plan', '先想清楚', chapter.plan || '', 'student', 'markdown'],
        ['steps', '课堂任务', steps.join('\n\n<!--step-->\n\n'), 'student', 'steps'],
        ['extend', '学以致用', chapter.practice, 'student', 'markdown'],
        ['upgrade', '再改一改', chapter.upgrade || '', 'student', 'markdown'],
        ['broaden', '生活里的这件事', chapter.broaden || '', 'student', 'markdown'],
        ['wonder', '想一想', chapter.wonder || '', 'student', 'markdown'],
        ['pendingSections', '待补充', paragraphs(teacher.pending), 'teacher', 'markdown'],
        ['objectives', '知识与技能', paragraphs(teacher.objectives), 'teacher', 'markdown'],
        ['methods', '怎么教', paragraphs(teacher.methods), 'teacher', 'markdown'],
        ['values', '情感', paragraphs(teacher.values), 'teacher', 'markdown'],
        ['keyPoints', '重点', paragraphs(teacher.keyPoints), 'teacher', 'markdown'],
        ['difficulties', '难点', paragraphs(teacher.difficulties), 'teacher', 'markdown'],
        ['checks', '做到哪一步算过关', chapter.checks || '', 'teacher', 'markdown'],
    ];
    if (chapter.explanation) rows.splice(3, 0, ['aiSupplement', 'AI 教学补充', chapter.explanation, 'student', 'markdown']);
    return rows.map(([id, title, text, audience, format]) => ({
        id, title, text, audience, format: format as 'markdown' | 'list' | 'steps' | 'cover', assetTasks: [],
    }));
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
        this.response.redirect = this.url('dtoj_scratch_course_create');
    }

    @param('scratchTask', Types.String, true)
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
    @param('tid', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('content', Types.String, true)
    @param('summaryChars', Types.String, true)
    @param('knowledgeChars', Types.String, true)
    @param('methodsChars', Types.String, true)
    @param('valuesChars', Types.String, true)
    @param('keyPointsChars', Types.String, true)
    @param('difficultiesChars', Types.String, true)
    @param('storyChars', Types.String, true)
    @param('skillCount', Types.String, true)
    @param('factChars', Types.String, true)
    @param('topicNote', Types.String, true)
    @param('lessonTopic', Types.ArrayOf(Types.String), true)
    @param('lessonSkill', Types.ArrayOf(Types.String), true)
    @param('lessonFact', Types.ArrayOf(Types.String), true)
    @param('lessonSkillCount', Types.ArrayOf(Types.String), true)
    @param('lessonFactChars', Types.ArrayOf(Types.String), true)
    @param('lessonsJson', Types.String, true)
    async postOutline(
        domainId: string, scratchTask = '', title = '', audience = '', duration = '', summary = '', story = '',
        knowledge = '', methods = '', values = '', keyPoints = '', difficulties = '', chapterCount = '', model = '', tid = '',
        direction = '', kind = '', pin = '', content = '',
        summaryChars = '', knowledgeChars = '', methodsChars = '', valuesChars = '', keyPointsChars = '', difficultiesChars = '', storyChars = '',
        skillCount = '', factChars = '', topicNote = '',
        lessonTopic: string[] = [], lessonSkill: string[] = [], lessonFact: string[] = [],
        lessonSkillCount: string[] = [], lessonFactChars: string[] = [], lessonsJson = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        if (tid) throw new ValidationError('tid', null, '请从课程计划选择要修改的课时。');
        const task = normalizeScratchTask(scratchTask);
        if (task === 'program') {
            renderPlan(this, { ...emptyForm(), scratchTask: task, title: title.trim(), audience: audience.trim(), duration: duration.trim(), chapterCount: String(chapterCount || '').trim() }, '编程题不用补充剧本，直接创建课程后去编辑页填题号。');
            return;
        }
        const form = {
            ...emptyForm(),
            scratchTask: task,
            title: title.trim(), audience: audience.trim(), duration: duration.trim(),
            summary, story, knowledge, methods, values, keyPoints, difficulties,
            chapterCount: String(chapterCount || '').trim(), model: model.trim(), scriptModel: model.trim(), tid: tid.trim(),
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
            mode: 'outline', scratchTask: form.scratchTask, title: form.title, audience: form.audience, duration: form.duration, model: form.model,
            chapterCount: form.chapterCount, summary, story, knowledge, methods, values, keyPoints, difficulties, tid: form.tid,
            skillCount: String(skillCount || '3'), factChars: String(factChars || '40'),
            topicNote: String(topicNote || '').trim().slice(0, 500),
            lessons: packedLessons(lessonsJson) || lessonRows({ lessonTopic, lessonSkill, lessonFact, lessonSkillCount, lessonFactChars }),
            direction: direction.trim(), kind: kind.trim(), pin: pin.trim(), content: content.trim().slice(0, 500),
            charLimits: charLimits({ summaryChars, knowledgeChars, methodsChars, valuesChars, keyPointsChars, difficultiesChars, storyChars }),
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

    @param('scratchTask', Types.String, true)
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
    @param('tid', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('content', Types.String, true)
    @param('summaryChars', Types.String, true)
    @param('knowledgeChars', Types.String, true)
    @param('methodsChars', Types.String, true)
    @param('valuesChars', Types.String, true)
    @param('keyPointsChars', Types.String, true)
    @param('difficultiesChars', Types.String, true)
    @param('storyChars', Types.String, true)
    @param('lessonTopic', Types.ArrayOf(Types.String), true)
    @param('lessonSkill', Types.ArrayOf(Types.String), true)
    @param('lessonFact', Types.ArrayOf(Types.String), true)
    @param('lessonSkillCount', Types.ArrayOf(Types.String), true)
    @param('lessonFactChars', Types.ArrayOf(Types.String), true)
    @param('lessonsJson', Types.String, true)
    async postGenerate(
        domainId: string, scratchTask = '', title = '', audience = '', duration = '', summary = '', story = '',
        knowledge = '', methods = '', values = '', keyPoints = '', difficulties = '', chapterCount = 4, model = '', scriptModel = '', tid = '',
        direction = '', kind = '', pin = '', content = '',
        summaryChars = '', knowledgeChars = '', methodsChars = '', valuesChars = '', keyPointsChars = '', difficultiesChars = '', storyChars = '',
        lessonTopic: string[] = [], lessonSkill: string[] = [], lessonFact: string[] = [],
        lessonSkillCount: string[] = [], lessonFactChars: string[] = [], lessonsJson = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        if (tid) throw new ValidationError('tid', null, '请从课程计划选择要修改的课时。');
        if (normalizeScratchTask(scratchTask) === 'program') {
            await this.postCreateProgram(domainId, title, audience, duration, String(chapterCount));
            return;
        }
        const chosen = (scriptModel || model).trim();
        const brief = briefOf({
            scratchTask, title, audience, duration, summary, story, knowledge, methods, values, keyPoints, difficulties, model: chosen,
            lessonTopic, lessonSkill, lessonFact, lessonSkillCount, lessonFactChars,
        }, Number(chapterCount) || 4);
        const packed = packedLessons(lessonsJson);
        if (packed) brief.lessons = packed;
        const error = briefError(brief);
        if (error) {
            renderPlan(this, {
                ...brief, knowledge, methods, values, keyPoints, difficulties,
                chapterCount: brief.chapterCount, model, scriptModel: chosen, scratchTask: brief.scratchTask,
            }, error);
            return;
        }
        const text = JSON.stringify({
            ...brief, tid: String(tid || '').trim(),
            direction: direction.trim(), kind: kind.trim(), pin: pin.trim(), content: content.trim().slice(0, 500),
            charLimits: charLimits({ summaryChars, knowledgeChars, methodsChars, valuesChars, keyPointsChars, difficultiesChars, storyChars }),
        });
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

    @param('title', Types.String, true)
    @param('audience', Types.String, true)
    @param('duration', Types.String, true)
    @param('chapterCount', Types.String, true)
    async postCreateProgram(domainId: string, title = '', audience = '', duration = '', chapterCount = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const count = Number(chapterCount);
        const form = {
            ...emptyForm(), scratchTask: 'program', title: title.trim(), audience: audience.trim(),
            duration: duration.trim(), chapterCount: String(chapterCount || '').trim(),
        };
        if (!form.title || !form.audience || !form.duration || count < 1 || count > 32) {
            renderPlan(this, form, '编程题先写课程标题、最佳人群、课程时长和章节数。');
            return;
        }
        const dag = Array.from({ length: count }, (_, index) => ({
            _id: index + 1, title: `第${index + 1}章`, requireNids: [], pids: [],
        }));
        const summary = `${form.audience}，${form.duration} 分钟。各章题目到课程编辑页填写。`;
        const courseKey = `ai-${new ObjectId().toHexString()}`;
        const tid = await TrainingModel.add(domainId, form.title, summary, this.user._id, dag as any, summary, 0);
        await TrainingModel.edit(domainId, tid, {
            dtoj: {
                language: 'scratch',
                scratchTask: 'program',
                direction: '小学1年级',
                kind: '入门',
                scratch: { courseKey, grade: form.audience, sourceNote: '', stageCount: count, lessonCount: 0 },
            },
        } as any);
        await db.collection(COURSE_COLL).insertOne({
            _id: new ObjectId(), domainId, courseKey, tid,
        });
        this.response.redirect = this.url('dtoj_scratch_course_edit', { tid });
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
        const brief = job?.skill === SCRATCH_WORK_SKILL
            ? job.payload?.brief || null
            : job?.text ? JSON.parse(job.text) : null;
        if (brief?.mode === 'outline' && job?.status === 'done' && job.payload?.outline) {
            const outline = job.payload.outline;
            renderPlan(this, {
                scratchTask: normalizeScratchTask(brief.scratchTask || ''),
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
                direction: brief.direction || '', kind: brief.kind || '', pin: brief.pin || '0', content: brief.content || '',
                minChars: brief.minChars || '200',
                summaryChars: brief.charLimits?.summary || 200,
                knowledgeChars: brief.charLimits?.knowledge || 80,
                methodsChars: brief.charLimits?.methods || 80,
                valuesChars: brief.charLimits?.values || 80,
                keyPointsChars: brief.charLimits?.keyPoints || 60,
                difficultiesChars: brief.charLimits?.difficulties || 60,
                storyChars: brief.charLimits?.story || 200,
                chapterCount: brief.chapterCount || '', model: brief.model, scriptModel: brief.model,
                tid: brief.tid || '',
                lessons: Array.isArray(outline.lessons) ? outline.lessons : [],
                lessonSaveUrl: this.url('dtoj_scratch_plan_lesson', { jobId }),
            });
            return;
        }
        const chapters = job?.status === 'done' ? (job.payload?.chapters || []) : [];
        if (job?.status === 'done' && job.skill === SCRATCH_WORK_SKILL && chapters.length) {
            const names = Array.from(new Set(chapters.flatMap((chapter: any) => chapter.attachmentNames || [])))
                .filter((name: unknown) => typeof name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(name));
            if (names.length) {
                try {
                    const data = await aiFetch(
                        `/internal/jobs/${jobId}/attachments?names=${encodeURIComponent(names.join(','))}`,
                        'get', jobId,
                    );
                    const mimeTypes: Record<string, string> = {
                        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
                    };
                    const files = new Map<string, { name: string, data: string }>(
                        (data.files || []).map((file: any) => [String(file.name), file] as [string, { name: string, data: string }]),
                    );
                    for (const chapter of chapters) {
                        chapter.sourceImages = (chapter.attachmentNames || []).map((name: string) => {
                            const file = files.get(name);
                            const extension = String(name).split('.').pop()?.toLowerCase() || '';
                            if (!file || !mimeTypes[extension]) return null;
                            return { name, src: `data:${mimeTypes[extension]};base64,${file.data}` };
                        }).filter(Boolean);
                    }
                } catch (err: any) {
                    error = `原题图片预览加载失败：${err.message || String(err)}`;
                }
            }
        }
        this.view('dtoj_scratch_plan', {
            pageName: 'dtoj_scratch_plan',
            models: MODELS,
            job: job ? {
                id: jobId, status: job.status, errors: job.errors || [], createdAt: job.createdAt || 0,
                kept: Array.isArray(job.payload?.chapters) ? job.payload.chapters.length : 0,
                canContinue: job.skill === SKILL && job.status === 'failed',
            } : null,
            now: Math.floor(Date.now() / 1000),
            brief,
            chapters: chapters.map((chapter) => ({ ...chapter, flowSvg: renderFlow(chapter.flow) })),
            error,
            saveUrl: this.url('dtoj_scratch_plan_job', { jobId }),
            continueUrl: this.url('dtoj_scratch_plan_continue', { jobId }),
            cancelUrl: this.url('dtoj_scratch_plan_cancel', { jobId }),
        });
    }

    @param('jobId', Types.String)
    @param('chapterTitle', Types.ArrayOf(Types.String), true)
    @param('lessonTitle', Types.ArrayOf(Types.String), true)
    @param('story', Types.ArrayOf(Types.String), true)
    @param('task', Types.ArrayOf(Types.String), true)
    @param('knowledge', Types.ArrayOf(Types.String), true)
    @param('materials', Types.ArrayOf(Types.String), true)
    @param('steps', Types.ArrayOf(Types.String), true)
    @param('tweak', Types.ArrayOf(Types.String), true)
    @param('plan', Types.ArrayOf(Types.String), true)
    @param('upgrade', Types.ArrayOf(Types.String), true)
    @param('broaden', Types.ArrayOf(Types.String), true)
    @param('wonder', Types.ArrayOf(Types.String), true)
    @param('checks', Types.ArrayOf(Types.String), true)
    @param('goalContent', Types.ArrayOf(Types.String), true)
    @param('goalMinutes', Types.ArrayOf(Types.String), true)
    @param('goals', Types.ArrayOf(Types.String), true)
    @param('goalHard', Types.ArrayOf(Types.String), true)
    @param('goalGear', Types.ArrayOf(Types.String), true)
    @param('analysis', Types.ArrayOf(Types.String), true)
    @param('supplement', Types.ArrayOf(Types.String), true)
    @param('chaptersJson', Types.String, true)
    async postSave(
        domainId: string, jobId: string, chapterTitle: string[] = [], lessonTitle: string[] = [],
        story: string[] = [], task: string[] = [], knowledge: string[] = [], materials: string[] = [], steps: string[] = [], tweak: string[] = [],
        plan: string[] = [], upgrade: string[] = [], broaden: string[] = [], wonder: string[] = [], checks: string[] = [],
        goalContent: string[] = [], goalMinutes: string[] = [], goals: string[] = [], goalHard: string[] = [], goalGear: string[] = [], analysis: string[] = [],
        supplement: string[] = [],
        chaptersJson = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const job = await aiFetch(`/internal/jobs/${jobId}`, 'get', jobId);
        const isScratchWorkImport = job.skill === SCRATCH_WORK_SKILL;
        if (job.status !== 'done' || (!job.text && !isScratchWorkImport)) throw new ValidationError('job', null, '剧本还没生成完。');
        const brief = isScratchWorkImport ? job.payload?.brief : JSON.parse(job.text);
        if (!brief) throw new ValidationError('job', null, '没有找到 Scratch 作品课草稿。');
        if (brief.tid) throw new ValidationError('tid', null, '请从课程计划选择要修改的课时。');
        const invalid = briefError(brief);
        if (invalid) throw new ValidationError('brief', null, invalid);
        let packed: any[] | null = null;
        if (chaptersJson.trim()) {
            try {
                const parsed = JSON.parse(chaptersJson);
                if (!Array.isArray(parsed)) throw new Error('不是数组');
                packed = parsed;
            } catch {
                throw new ValidationError('chapters', null, '章节数据没有提交完整，请再点一次确认。');
            }
        }
        const cell = (rows: any[] | null, key: string, fallback: string | string[] | Record<string, string> | undefined) => (
            rows ? rows.map((row) => String(row?.[key] ?? '')) : many(fallback)
        );
        const titles = cell(packed, 'title', chapterTitle);
        const lessons = cell(packed, 'lessonTitle', lessonTitle);
        const stories = cell(packed, 'story', story);
        const tasks = cell(packed, 'task', task);
        const knowledges = cell(packed, 'knowledge', knowledge);
        const materialTexts = cell(packed, 'materials', materials);
        const stepTexts = cell(packed, 'steps', steps);
        const tweaks = cell(packed, 'tweak', tweak);
        const plans = cell(packed, 'plan', plan);
        const upgrades = cell(packed, 'upgrade', upgrade);
        const broadens = cell(packed, 'broaden', broaden);
        const wonders = cell(packed, 'wonder', wonder);
        const checkTexts = cell(packed, 'checks', checks);
        const goalContents = cell(packed, 'goalContent', goalContent);
        const minuteTexts = cell(packed, 'goalMinutes', goalMinutes);
        const goalLists = cell(packed, 'goals', goals);
        const goalHards = cell(packed, 'goalHard', goalHard);
        const goalGears = cell(packed, 'goalGear', goalGear);
        const analyses = cell(packed, 'analysis', analysis);
        const supplements = cell(packed, 'supplement', supplement);
        if (!titles.length || titles.length !== Number(brief.chapterCount)) throw new ValidationError('chapters', null, '章节数量和生成时不一致。');
        const chapters = titles.map((title, index) => ({
            title: String(title || '').trim(),
            lessonTitle: String(lessons[index] || title || '').trim(),
            story: String(stories[index] || '').trim(),
            task: String(tasks[index] || '').trim(),
            explanation: isScratchWorkImport ? String(supplements[index] || '').trim() : '',
            knowledge: lines(knowledges[index] || ''),
            materials: lines(materialTexts[index] || ''),
            steps: lines(stepTexts[index] || ''),
            practice: String(tweaks[index] || '').trim(),
            plan: String(plans[index] || '').trim(),
            upgrade: String(upgrades[index] || '').trim(),
            broaden: String(broadens[index] || '').trim(),
            wonder: String(wonders[index] || '').trim(),
            checks: String(checkTexts[index] || '').trim(),
            goalContent: String(goalContents[index] || '').trim(),
            goalMinutes: String(minuteTexts[index] || '').trim(),
            goals: lines(goalLists[index] || ''),
            goalHard: String(goalHards[index] || '').trim(),
            goalGear: String(goalGears[index] || '').trim(),
            analysis: String(analyses[index] || '').trim(),
            flow: job.payload?.chapters?.[index]?.flow,
        }));
        if (chapters.some((chapter) => !chapter.title || !chapter.lessonTitle || !chapter.story || !chapter.task || (isScratchWorkImport && !chapter.explanation) || !chapter.knowledge.length || !chapter.materials.length || !chapter.practice || (!isScratchWorkImport && !chapter.upgrade))) {
            throw new ValidationError('chapters', null, '每一章都要有标题、故事、效果、积木、素材、学以致用和再改一改。课堂任务可以先留着，确认时再改。');
        }
        const imageRefs = chapters.map((chapter, index) => {
            const refs = isScratchWorkImport
                ? Array.from(chapter.task.matchAll(/!\[[^\]]*\]\(file:\/\/([A-Za-z0-9_.-]+)\)/g), (match) => match[1])
                : [];
            const draftNames = new Set((job.payload?.chapters?.[index]?.attachmentNames || [])
                .filter((name: unknown) => typeof name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(name)));
            if (refs.some((name) => !draftNames.has(name))) throw new ValidationError('task', null, '题面引用了不属于本题草稿的图片附件，请重新生成。');
            return [...new Set(refs)];
        });
        const requestedImageNames = [...new Set(imageRefs.flat())];
        const imageFiles = requestedImageNames.length
            ? (await aiFetch(
                `/internal/jobs/${jobId}/attachments?names=${encodeURIComponent(requestedImageNames.join(','))}`,
                'get', jobId,
            )).files || []
            : [];
        if (imageFiles.length !== requestedImageNames.length) throw new ValidationError('task', null, '原题图片附件不完整，请重新生成草稿。');
        const imageFileMap = new Map(imageFiles.map((file: any) => [file.name, file]));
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
        const teacher = {
            pending: [] as string[],
            objectives: objectives.knowledge,
            methods: objectives.methods,
            values: objectives.values,
            keyPoints,
            difficulties,
        };
        const lessonFields = (chapter: typeof chapters[number], index: number) => {
            const steps = chapter.steps.map((item) => item.trim().replace(/^第\s*\d+\s*步\s*[：:、.]?\s*/, '').trim()).filter(Boolean);
            return {
                title: chapter.lessonTitle,
                sourceSummary: chapter.story,
                task: chapter.task,
                knowledge: chapter.knowledge,
                outcomes: [chapter.task],
                steps,
                tweak: '',
                drills: [],
                extend: chapter.practice,
                objectives: teacher.objectives,
                methods: teacher.methods,
                values: teacher.values,
                keyPoints,
                difficulties,
                contentBlocks: lessonBlocks(chapter, teacher),
                contentReady: true,
                requiresReview: true,
                pendingSections: [],
                updatedAt: new Date(),
            };
        };
        const dag = chapters.map((chapter, index) => ({
            _id: index + 1, title: chapter.title, requireNids: [], pids: [],
        }));
        const courseTask = normalizeScratchTask(brief.scratchTask || '');
        const intro = String(brief.content || '').trim() || summary;
        const nextPin = /^\d+$/.test(String(brief.pin || '0')) ? Number(brief.pin || 0) : 0;
        const tid = await TrainingModel.add(domainId, brief.title, intro, this.user._id, dag as any, intro, nextPin);
        await TrainingModel.edit(domainId, tid, {
            dtoj: {
                language: 'scratch',
                scratchTask: courseTask,
                direction: String(brief.direction || '').trim() || '小学1年级',
                kind: String(brief.kind || '').trim() || '入门',
                scratch: {
                    courseKey,
                    grade: brief.audience,
                    sourceNote: '',
                    sourceTag: ['CIE', 'GESP'].includes(brief.sourceTag) ? brief.sourceTag : '',
                    examPeriodTag: /^20\d{2}年(?:0[1-9]|1[0-2])月$/.test(brief.examPeriodTag || '') ? brief.examPeriodTag : '',
                    stageCount: chapters.length,
                    lessonCount: chapters.length,
                },
            },
        } as any);
        await db.collection(COURSE_COLL).insertOne({
            _id: new ObjectId(), domainId, courseKey, tid,
        });
        const now = new Date();
        const storedPaths: string[] = [];
        const queuedStepDemos: { lessonId: string, blockId: string, index: number }[] = [];
        try {
            const lessonDocs = await Promise.all(chapters.map(async (chapter, index) => {
                const lessonId = new ObjectId();
                const sourceImages = await Promise.all(imageRefs[index].map(async (name) => {
                    const file = imageFileMap.get(name) as { data?: string } | undefined;
                    if (!file?.data) throw new ValidationError('task', null, '原题图片附件数据不完整，请重新生成草稿。');
                    const extension = /\.(png|jpe?g|webp)$/i.exec(name)?.[0].toLowerCase() || '.png';
                    const imageId = new ObjectId();
                    const storagePath = `scratch-original/${domainId}/${tid.toHexString()}/${lessonId.toHexString()}/${imageId.toHexString()}${extension}`;
                    await StorageModel.put(storagePath, Buffer.from(file.data, 'base64'), this.user._id);
                    storedPaths.push(storagePath);
                    return { id: imageId, label: name, storagePath };
                }));
                const imageUrls = new Map(sourceImages.map((image) => [
                    image.label,
                    this.url('dtoj_scratch_source_image', { tid, lessonId, imageId: image.id }),
                ]));
                const contentChapter = {
                    ...chapter,
                    task: chapter.task.replace(/!\[([^\]]*)\]\(file:\/\/([A-Za-z0-9_.-]+)\)/g, (match, alt, name) => {
                        const url = imageUrls.get(name);
                        return url ? `![${alt}](${url})` : match;
                    }),
                };
                return {
                    _id: lessonId,
                    domainId,
                    tid,
                    courseKey,
                    stageIndex: index + 1,
                    lessonIndex: 1,
                    sourceLessonId: index + 1,
                    sourceUrl: '',
                    sourceStatus: 'verified' as const,
                    materials: [],
                    sourceImages,
                    ...lessonFields(contentChapter, index),
                    updatedAt: now,
                };
            }));
            for (const lesson of lessonDocs) {
                for (const blockId of ['extend', 'upgrade']) {
                    const block = lesson.contentBlocks.find((item) => item.id === blockId);
                    if (!block?.text.trim()) continue;
                    const lessonId = lesson._id.toHexString();
                    await writeScratchStepTask({
                        lessonId, blockId, index: 1,
                        course: String(brief.title), lesson: lesson.title, title: block.title,
                        lines: [block.text.trim()],
                    });
                    queuedStepDemos.push({ lessonId, blockId, index: 1 });
                }
            }
            await db.collection(LESSON_COLL).insertMany(lessonDocs);
        } catch (error) {
            await Promise.all(queuedStepDemos.map((demo) => removeScratchStepTask(demo.lessonId, demo.blockId, demo.index).catch(() => {})));
            if (storedPaths.length) await StorageModel.del(storedPaths, this.user._id).catch(() => {});
            throw error;
        }
        this.response.redirect = this.url('dtoj_scratch_course', { tid });
    }
}

export class ScratchPlanEditHandler extends DtojDataHandler {
    async show(domainId: string, tid: ObjectId, error = '', draft: Record<string, any> = {}) {
        const tdoc = await TrainingModel.get(domainId, tid);
        if (!tdoc || tdoc.dtoj?.language !== 'scratch') throw new ValidationError('tid', null, '没有找到这门 Scratch 课程。');
        const vocab = draft.vocab || await scratchVocab(domainId);
        const task = draft.scratchTask || scratchTaskOf(tdoc);
        const savedDirection = String(tdoc.dtoj?.direction || '');
        const savedKind = String(tdoc.dtoj?.kind || '');
        this.view('dtoj_scratch_course_edit', {
            pageName: 'dtoj_scratch_course_edit',
            course: { ...tdoc, title: draft.title ?? tdoc.title, content: draft.content ?? tdoc.content },
            error,
            scratchTask: task,
            direction: draft.direction ?? (savedDirection || (task === 'teach' ? '小学1年级' : '')),
            kind: draft.kind ?? (savedKind || (task === 'teach' ? '入门' : '')),
            pin: draft.pin ?? tdoc.pin ?? 0,
            directions: vocab.directions,
            kinds: vocab.kinds,
            chapters: (tdoc.dag || []).map((node) => ({
                id: node._id,
                title: node.title,
                pids: (node.pids || []).join(','),
            })),
            backUrl: this.url('dtoj_scratch_course', { tid }),
        });
    }

    @param('tid', Types.ObjectId)
    async get(domainId: string, tid: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.show(domainId, tid);
    }

    @param('tid', Types.ObjectId)
    async postDelete(domainId: string, tid: ObjectId) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const course = await TrainingModel.get(domainId, tid);
        if (!course || course.dtoj?.language !== 'scratch') throw new ValidationError('tid', null, '没有找到这门 Scratch 课程。');
        const lessonIds = await scratchLessonIdsForCourse(domainId, tid);
        await TrainingModel.del(domainId, tid);
        await removeScratchAiInboxes(lessonIds);
        this.response.redirect = this.url('dtoj_scratch_training');
    }

    draftOf(title: string, content: string, scratchTask: string, direction: string, kind: string, pin: string) {
        return {
            title, content, direction, kind, pin,
            scratchTask: normalizeScratchTask(scratchTask),
        };
    }

    async changeTag(
        domainId: string, tid: ObjectId, draft: ReturnType<ScratchPlanEditHandler['draftOf']>,
        which: 'direction' | 'kind', mode: 'add' | 'drop' | 'rename', raw: string, nextRaw = '',
    ) {
        const vocab = await scratchVocab(domainId);
        const key = which === 'direction' ? 'directions' : 'kinds';
        const label = which === 'direction' ? '年级' : '层次';
        const name = cleanName(raw);
        if (mode === 'add') {
            if (!name || name.length > 16) {
                await this.show(domainId, tid, name ? '标签不能超过 16 个字。' : `先写${label}。`, { ...draft, vocab });
                return;
            }
            if (!vocab[key].includes(name)) {
                vocab[key].push(name);
                await saveScratchVocab(domainId, vocab.directions, vocab.kinds);
            }
            draft[which] = name;
        } else if (mode === 'drop' && name && vocab[key].includes(name)) {
            vocab[key] = vocab[key].filter((item) => item !== name);
            await saveScratchVocab(domainId, vocab.directions, vocab.kinds);
            if (draft[which] === name) draft[which] = '';
        } else if (mode === 'rename' && name && vocab[key].includes(name)) {
            const next = cleanName(nextRaw);
            if (!next || next.length > 16) {
                await this.show(domainId, tid, next ? '标签不能超过 16 个字。' : `先写新的${label}。`, { ...draft, vocab });
                return;
            }
            if (next !== name) {
                const at = vocab[key].indexOf(name);
                if (vocab[key].includes(next)) vocab[key].splice(at, 1);
                else vocab[key][at] = next;
                await saveScratchVocab(domainId, vocab.directions, vocab.kinds);
                const docs = await TrainingModel.getMulti(domainId, { 'dtoj.language': 'scratch' }).toArray();
                for (const doc of docs) {
                    if (doc.dtoj?.[which] !== name) continue;
                    await TrainingModel.edit(domainId, doc.docId, { dtoj: { ...doc.dtoj, [which]: next } } as any);
                }
                if (draft[which] === name) draft[which] = next;
            }
        }
        await this.show(domainId, tid, '', { ...draft, vocab });
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('newDirection', Types.String, true)
    async postAddDirection(domainId: string, tid: ObjectId, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', newDirection = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.changeTag(domainId, tid, this.draftOf(title, content, scratchTask, direction, kind, pin), 'direction', 'add', newDirection);
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('tagName', Types.String, true)
    async postDropDirection(domainId: string, tid: ObjectId, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', tagName = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.changeTag(domainId, tid, this.draftOf(title, content, scratchTask, direction, kind, pin), 'direction', 'drop', tagName);
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('tagName', Types.String, true)
    @param('tagNext', Types.String, true)
    async postRenameDirection(domainId: string, tid: ObjectId, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', tagName = '', tagNext = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.changeTag(domainId, tid, this.draftOf(title, content, scratchTask, direction, kind, pin), 'direction', 'rename', tagName, tagNext);
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('newKind', Types.String, true)
    async postAddKind(domainId: string, tid: ObjectId, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', newKind = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.changeTag(domainId, tid, this.draftOf(title, content, scratchTask, direction, kind, pin), 'kind', 'add', newKind);
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('tagName', Types.String, true)
    async postDropKind(domainId: string, tid: ObjectId, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', tagName = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.changeTag(domainId, tid, this.draftOf(title, content, scratchTask, direction, kind, pin), 'kind', 'drop', tagName);
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('tagName', Types.String, true)
    @param('tagNext', Types.String, true)
    async postRenameKind(domainId: string, tid: ObjectId, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', tagName = '', tagNext = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await this.changeTag(domainId, tid, this.draftOf(title, content, scratchTask, direction, kind, pin), 'kind', 'rename', tagName, tagNext);
    }

    @param('tid', Types.ObjectId)
    @param('title', Types.String)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String)
    async postSave(
        domainId: string, tid: ObjectId, title: string, content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const course = await TrainingModel.get(domainId, tid);
        if (!course || course.dtoj?.language !== 'scratch') throw new ValidationError('tid');
        let rows: { id: number | null; title: string; pids?: string }[];
        try { rows = JSON.parse(chaptersJson); } catch { rows = []; }
        const bad = !title.trim() || title.length > 128 || content.length > 500
            || !Array.isArray(rows) || !rows.length || rows.length > 100
            || rows.some((row) => !row || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 128);
        if (bad) {
            await this.show(domainId, tid, '请填写课程和章节标题，简介最多 500 字。');
            return;
        }
        const existing = course.dag || [];
        const ids = rows.filter((row) => row.id !== null).map((row) => Number(row.id));
        if (new Set(ids).size !== ids.length || ids.some((id) => !existing.some((node) => Number(node._id) === id))) {
            await this.show(domainId, tid, '章节已发生变化，请刷新后再保存。');
            return;
        }
        const lessons = await db.collection(LESSON_COLL).find({ domainId, tid }).toArray();
        const removed = existing.filter((node) => !ids.includes(Number(node._id)));
        if (removed.some((node) => lessons.some((lesson) => lesson.stageIndex === Number(node._id)))) {
            await this.show(domainId, tid, '还有课时的章节不能删除。');
            return;
        }
        const nextTask = normalizeScratchTask(scratchTask);
        const missing = [];
        const resolved = [];
        for (const row of rows) {
            const tokens = String(row.pids || '').split(/[\s,，]+/).filter(Boolean);
            if (nextTask === 'program' && !tokens.length) {
                await this.show(domainId, tid, '编程题的每一章都要填题号。', { title, content, scratchTask: nextTask, direction, kind, pin });
                return;
            }
            const pids = [];
            for (const token of tokens) {
                const pdoc = await ProblemModel.get(domainId, token);
                if (!pdoc) missing.push(token);
                else if (nextTask === 'work' && !pdoc.tag?.includes('Scratch作品题')) {
                    const error = `题号 ${token} 不是 Scratch 作品题。`;
                    await this.show(domainId, tid, error, { title, content, scratchTask: nextTask, direction, kind, pin });
                    return;
                }
                else if (!pids.includes(pdoc.docId)) pids.push(pdoc.docId);
            }
            resolved.push(pids);
        }
        if (missing.length) {
            await this.show(domainId, tid, `题库里没有这些题号：${Array.from(new Set(missing)).join('、')}`, { title, content, scratchTask: nextTask, direction, kind, pin });
            return;
        }
        let nextId = Math.max(0, ...existing.map((node) => Number(node._id))) + 1;
        const dag = rows.map((row, index) => ({
            ...(existing.find((node) => Number(node._id) === Number(row.id)) || { _id: nextId++, requireNids: [], pids: [] }),
            title: row.title.trim(),
            pids: resolved[index],
        }));
        const vocab = await scratchVocab(domainId);
        const nextDirection = vocab.directions.includes(direction) ? direction : (nextTask === 'teach' ? '小学1年级' : '');
        const nextKind = vocab.kinds.includes(kind) ? kind : (nextTask === 'teach' ? '入门' : '');
        const nextPin = /^\d+$/.test(String(pin).trim()) ? Number(pin) : null;
        if (nextPin == null) {
            await this.show(domainId, tid, '置顶要写非负整数。', { title, content, scratchTask: nextTask, direction, kind, pin });
            return;
        }
        if ((!!course.pin) !== (!!nextPin)) this.checkPerm(PERM.PERM_PIN_TRAINING);
        await TrainingModel.edit(domainId, tid, {
            title: title.trim(), content: content.trim(), description: content.trim(), dag, pin: nextPin,
            dtoj: {
                ...course.dtoj,
                scratchTask: nextTask,
                direction: nextDirection,
                kind: nextKind,
                scratch: { ...course.dtoj.scratch, stageCount: dag.length },
            },
        } as any);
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
                kept: Array.isArray(job.payload?.chapters) ? job.payload.chapters.length : 0,
                canContinue: job.skill === SKILL && job.status === 'failed',
            };
        } catch (err: any) {
            this.response.body = { error: err.message || '没有找到这次生成。' };
        }
    }
}

export class ScratchPlanCancelHandler extends DtojDataHandler {
    @param('jobId', Types.String)
    async post(domainId: string, jobId: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await aiFetch(`/internal/jobs/${jobId}/cancel`, 'cancel', jobId, { method: 'POST' });
        this.response.redirect = this.url('dtoj_scratch_plan_job', { jobId });
    }
}

export class ScratchPlanContinueHandler extends DtojDataHandler {
    @param('jobId', Types.String)
    async post(domainId: string, jobId: string) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const job = await aiFetch(`/internal/jobs/${jobId}`, 'get', jobId);
        if (job.skill !== SKILL || job.status !== 'failed') {
            throw new ValidationError('job', null, '这个任务不能继续。');
        }
        await aiFetch(`/internal/jobs/${jobId}/resume?model=__keep__`, 'resume', jobId, { method: 'POST' }, '', '__keep__');
        this.response.redirect = this.url('dtoj_scratch_plan_job', { jobId });
    }
}

export class ScratchPlanPolishHandler extends DtojDataHandler {
    @param('title', Types.String, true)
    @param('audience', Types.String, true)
    @param('topicNote', Types.String, true)
    @param('knowledge', Types.String, true)
    @param('model', Types.String, true)
    @param('lessonTitle', Types.String, true)
    @param('skill', Types.String, true)
    @param('fact', Types.String, true)
    @param('skillCount', Types.String, true)
    @param('factChars', Types.String, true)
    @param('around', Types.String, true)
    async post(
        domainId: string, title = '', audience = '', topicNote = '', knowledge = '', model = '',
        lessonTitle = '', skill = '', fact = '', skillCount = '', factChars = '', around = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.type = 'application/json';
        const count = Math.min(12, Math.max(1, Number(skillCount) || 3));
        const chars = Math.min(120, Math.max(8, Number(factChars) || 40));
        const chosen = MODELS.includes(model) ? model : 'gemini-flash';
        const currentParts = skill.split(/[；;]/).map((item) => item.trim()).filter(Boolean);
        const prompt = [
            '请润色这一课的课题、技能和知识，只返回一个 JSON：{"title":"课题","skill":"技能","knowledge":"知识"}。',
            '技能用中文分号连成一件作品里的交互：后一件接着前一件，发生在不同角色之间，或角色和克隆体之间。',
            '多个角色或道具共同完成同一目标时，默认把相关操作按逻辑合成一至两条技能；不要按角色或道具数量分条。多出来的条数应对应独立的逻辑阶段或可观察成果。',
            `老师把技能条数设成了 ${count}。原文现在是 ${currentParts.length} 条。`,
            currentParts.length > count
                ? `请合并相邻的交互，最后正好留下 ${count} 条，不能多也不能少。`
                : currentParts.length < count
                    ? `请按独立的逻辑阶段或可观察成果拆分，不能按角色或道具拆分，最后正好写成 ${count} 条，不能多也不能少。`
                    : `条数已经是 ${count}，保持 ${count} 条，只把每条写清楚。`,
            `skill 字符串里用中文分号隔开，分号数量必须是 ${count - 1}。`,
            `知识写到大约 ${chars} 个字，可以略多，不要明显少。这是要达到的字数，不是上限。`,
            '保留老师已经写明的角色、积木和情节，不要改成另一件事。',
            '',
            `课程：${title}`,
            `上课的孩子：${audience}`,
            `课题要求：${topicNote || '做成能玩的小作品'}`,
            `课程里的知识与技能：${knowledge}`,
            `相邻课：${around || '无'}`,
            `这一课原课题：${lessonTitle}`,
            `这一课原技能：${skill}`,
            `这一课原知识：${fact}`,
        ].join('\n');
        const ask = async (text: string) => {
            const digest = crypto.createHash('sha256').update(text).digest('hex');
            const body = new URLSearchParams();
            body.set('prompt', text);
            body.set('model', chosen);
            const data = await aiFetch('/internal/polish', 'polish', digest, { method: 'POST', body }, '', chosen);
            const raw = String(data.text || '').trim();
            const start = raw.indexOf('{');
            const end = raw.lastIndexOf('}');
            const parsed = start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) : {};
            const parts = String(parsed.skill || '').split(/[；;]/).map((item) => item.trim()).filter(Boolean);
            return {
                title: String(parsed.title || lessonTitle).trim(),
                parts,
                knowledge: String(parsed.knowledge || fact).trim(),
            };
        };
        try {
            let result = await ask(prompt);
            if (result.parts.length !== count) {
                result = await ask(`${prompt}\n\n上次 skill 有 ${result.parts.length} 条，不符合。请重写 JSON，skill 必须正好 ${count} 条。`);
            }
            if (result.parts.length !== count) {
                this.response.status = 400;
                this.response.body = { error: `润色后的技能是 ${result.parts.length} 条，这一课要 ${count} 条。请再点一次。` };
                return;
            }
            this.response.body = {
                title: result.title,
                skill: result.parts.join('；'),
                knowledge: result.knowledge,
            };
        } catch (err: any) {
            const detail = Array.isArray(err?.params) ? err.params[2] : '';
            this.response.status = 400;
            this.response.body = { error: String(detail || '润色没有完成') };
        }
    }
}

export class ScratchPlanLessonHandler extends DtojDataHandler {
    @param('jobId', Types.String)
    @param('row', Types.String)
    async post(domainId: string, jobId: string, row = '') {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        this.response.type = 'application/json';
        const body = new URLSearchParams();
        body.set('row', row);
        try {
            await aiFetch(`/internal/jobs/${jobId}/lesson`, 'outline-lesson', jobId, { method: 'POST', body });
            this.response.body = { ok: true };
        } catch (err: any) {
            const detail = Array.isArray(err?.params) ? err.params[2] : '';
            this.response.status = 400;
            this.response.body = { error: String(detail || '这一课没有保存') };
        }
    }
}

export class ScratchCourseCreateHandler extends DtojDataHandler {
    allow() {
        if (!this.user.hasPerm(PERM.PERM_CREATE_TRAINING) && !this.user.hasPerm(PERM.PERM_EDIT_TRAINING)) {
            this.checkPerm(PERM.PERM_CREATE_TRAINING);
        }
    }

    chaptersOf(raw: string) {
        let rows: { title?: string, pids?: string }[] = [];
        try { rows = JSON.parse(raw || '[]'); } catch { rows = []; }
        if (!Array.isArray(rows) || !rows.length) return [{ id: null, title: '', pids: '', lessons: [] }];
        return rows.map((row) => ({
            id: null,
            title: String(row?.title || ''),
            pids: String(row?.pids || ''),
            lessons: [],
        }));
    }

    async show(domainId: string, error = '', draft: Record<string, any> = {}) {
        const vocab = draft.vocab || await scratchVocab(domainId);
        const task = normalizeScratchTask(draft.scratchTask || 'teach');
        this.view('dtoj_scratch_course_edit', {
            pageName: 'dtoj_scratch_course_create',
            creating: true,
            course: { title: draft.title || '', content: draft.content || '' },
            error,
            scratchTask: task,
            direction: draft.direction ?? (task === 'teach' ? '小学1年级' : ''),
            kind: draft.kind ?? (task === 'teach' ? '入门' : ''),
            pin: draft.pin ?? 0,
            directions: vocab.directions,
            kinds: vocab.kinds,
            chapters: draft.chapters || [{ id: null, title: '', pids: '', lessons: [] }],
            models: ['deepseek-flash', 'deepseek-v4-pro', 'gemini-flash', 'gpt-6-luna', 'chatgpt-plan'],
            backUrl: this.url('dtoj_scratch_training'),
            plan: {
                audience: draft.audience || '',
                duration: draft.duration || '',
                summary: draft.summary || '',
                knowledge: draft.knowledge || '',
                methods: draft.methods || '',
                values: draft.values || '',
                keyPoints: draft.keyPoints || '',
                difficulties: draft.difficulties || '',
                story: draft.story || '',
                chapterCount: draft.chapterCount || '',
                topicNote: draft.topicNote || '',
                skillCount: draft.skillCount || 3,
                factChars: draft.factChars || 40,
                model: draft.model || 'gemini-flash',
                summaryChars: draft.summaryChars || 200,
                knowledgeChars: draft.knowledgeChars || 80,
                methodsChars: draft.methodsChars || 80,
                valuesChars: draft.valuesChars || 80,
                keyPointsChars: draft.keyPointsChars || 60,
                difficultiesChars: draft.difficultiesChars || 60,
                storyChars: draft.storyChars || 200,
            },
        });
    }

    @param('from', Types.String, true)
    async get(_domainId: string, from = '') {
        this.allow();
        if (!/^[0-9a-f]{12}$/.test(from)) {
            await this.show(this.args.domainId);
            return;
        }
        try {
            const job = await aiFetch(`/internal/jobs/${from}`, 'get', from);
            const brief = JSON.parse(String(job.text || '{}'));
            const limits = brief.charLimits || {};
            await this.show(this.args.domainId, '', {
                scratchTask: brief.scratchTask || 'teach',
                title: brief.title || '',
                content: brief.content || '',
                audience: brief.audience || '',
                duration: brief.duration || '',
                summary: brief.summary || '',
                knowledge: brief.knowledge || '',
                methods: brief.methods || '',
                values: brief.values || '',
                keyPoints: brief.keyPoints || '',
                difficulties: brief.difficulties || '',
                story: brief.story || '',
                chapterCount: brief.chapterCount || '',
                topicNote: brief.topicNote || '',
                skillCount: brief.skillCount || 3,
                factChars: brief.factChars || 40,
                model: brief.model || 'gemini-flash',
                direction: brief.direction || '',
                kind: brief.kind || '',
                pin: brief.pin || 0,
                summaryChars: limits.summary || 200,
                knowledgeChars: limits.knowledge || 80,
                methodsChars: limits.methods || 80,
                valuesChars: limits.values || 80,
                keyPointsChars: limits.keyPoints || 60,
                difficultiesChars: limits.difficulties || 60,
                storyChars: limits.story || 200,
            });
        } catch {
            await this.show(this.args.domainId);
        }
    }

    async retag(domainId: string, draft: Record<string, any>, which: 'direction' | 'kind', mode: 'add' | 'drop' | 'rename', raw: string, nextRaw = '') {
        const vocab = await scratchVocab(domainId);
        const key = which === 'direction' ? 'directions' : 'kinds';
        const label = which === 'direction' ? '年级' : '层次';
        const name = cleanName(raw);
        if (mode === 'add') {
            if (!name || name.length > 16) {
                await this.show(domainId, name ? '标签不能超过 16 个字。' : `先写${label}。`, { ...draft, vocab, chapters: this.chaptersOf(draft.chaptersJson) });
                return;
            }
            if (!vocab[key].includes(name)) {
                vocab[key].push(name);
                await saveScratchVocab(domainId, vocab.directions, vocab.kinds);
            }
            draft[which] = name;
        } else if (mode === 'drop' && name) {
            vocab[key] = vocab[key].filter((item) => item !== name);
            await saveScratchVocab(domainId, vocab.directions, vocab.kinds);
            if (draft[which] === name) draft[which] = '';
        } else if (mode === 'rename' && name) {
            const next = cleanName(nextRaw);
            if (!next || next.length > 16) {
                await this.show(domainId, next ? '标签不能超过 16 个字。' : `先写新的${label}。`, { ...draft, vocab, chapters: this.chaptersOf(draft.chaptersJson) });
                return;
            }
            if (next !== name && vocab[key].includes(name)) {
                const at = vocab[key].indexOf(name);
                if (vocab[key].includes(next)) vocab[key].splice(at, 1);
                else vocab[key][at] = next;
                await saveScratchVocab(domainId, vocab.directions, vocab.kinds);
                if (draft[which] === name) draft[which] = next;
            }
        }
        await this.show(domainId, '', { ...draft, vocab, chapters: this.chaptersOf(draft.chaptersJson) });
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    @param('newDirection', Types.String, true)
    async postAddDirection(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '', newDirection = '') {
        this.allow();
        await this.retag(domainId, { title, content, scratchTask, direction, kind, pin, chaptersJson }, 'direction', 'add', newDirection);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    @param('tagName', Types.String, true)
    async postDropDirection(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '', tagName = '') {
        this.allow();
        await this.retag(domainId, { title, content, scratchTask, direction, kind, pin, chaptersJson }, 'direction', 'drop', tagName);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    @param('tagName', Types.String, true)
    @param('tagNext', Types.String, true)
    async postRenameDirection(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '', tagName = '', tagNext = '') {
        this.allow();
        await this.retag(domainId, { title, content, scratchTask, direction, kind, pin, chaptersJson }, 'direction', 'rename', tagName, tagNext);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    @param('newKind', Types.String, true)
    async postAddKind(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '', newKind = '') {
        this.allow();
        await this.retag(domainId, { title, content, scratchTask, direction, kind, pin, chaptersJson }, 'kind', 'add', newKind);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    @param('tagName', Types.String, true)
    async postDropKind(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '', tagName = '') {
        this.allow();
        await this.retag(domainId, { title, content, scratchTask, direction, kind, pin, chaptersJson }, 'kind', 'drop', tagName);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    @param('tagName', Types.String, true)
    @param('tagNext', Types.String, true)
    async postRenameKind(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '', tagName = '', tagNext = '') {
        this.allow();
        await this.retag(domainId, { title, content, scratchTask, direction, kind, pin, chaptersJson }, 'kind', 'rename', tagName, tagNext);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('scratchTask', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('chaptersJson', Types.String, true)
    async postSave(domainId: string, title = '', content = '', scratchTask = '', direction = '', kind = '', pin = '', chaptersJson = '') {
        this.allow();
        const draft = { title, content, scratchTask, direction, kind, pin, chapters: this.chaptersOf(chaptersJson) };
        let rows: { title?: string, pids?: string }[] = [];
        try { rows = JSON.parse(chaptersJson || '[]'); } catch { rows = []; }
        const bad = !title.trim() || title.length > 128 || content.length > 500
            || !Array.isArray(rows) || !rows.length || rows.length > 100
            || rows.some((row) => !row || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 128);
        if (bad) {
            await this.show(domainId, '请填写课程和章节标题，简介最多 500 字。', draft);
            return;
        }
        const nextTask = normalizeScratchTask(scratchTask);
        const resolved = [];
        const missing = [];
        for (const row of rows) {
            const tokens = String(row.pids || '').split(/[\s,，]+/).filter(Boolean);
            if (nextTask === 'program' && !tokens.length) {
                await this.show(domainId, '编程题的每一章都要填题号。', draft);
                return;
            }
            const pids = [];
            for (const token of tokens) {
                const pdoc = await ProblemModel.get(domainId, token);
                if (!pdoc) missing.push(token);
                else if (nextTask === 'work' && !pdoc.tag?.includes('Scratch作品题')) {
                    const error = `题号 ${token} 不是 Scratch 作品题。`;
                    await this.show(domainId, error, draft);
                    return;
                }
                else if (!pids.includes(pdoc.docId)) pids.push(pdoc.docId);
            }
            resolved.push(pids);
        }
        if (missing.length) {
            await this.show(domainId, `题库里没有这些题号：${Array.from(new Set(missing)).join('、')}`, draft);
            return;
        }
        const nextPin = /^\d+$/.test(String(pin).trim()) ? Number(pin) : null;
        if (nextPin == null) {
            await this.show(domainId, '置顶要写非负整数。', draft);
            return;
        }
        if (nextPin) this.checkPerm(PERM.PERM_PIN_TRAINING);
        const vocab = await scratchVocab(domainId);
        const nextDirection = vocab.directions.includes(direction) ? direction : (nextTask === 'teach' ? '小学1年级' : '');
        const nextKind = vocab.kinds.includes(kind) ? kind : (nextTask === 'teach' ? '入门' : '');
        const dag = rows.map((row, index) => ({
            _id: index + 1, title: String(row.title).trim(), requireNids: [], pids: resolved[index],
        }));
        const courseKey = `scratch-${new ObjectId().toHexString()}`;
        const tid = await TrainingModel.add(domainId, title.trim(), content.trim(), this.user._id, dag as any, content.trim(), nextPin);
        await TrainingModel.edit(domainId, tid, {
            dtoj: {
                language: 'scratch',
                scratchTask: nextTask,
                direction: nextDirection,
                kind: nextKind,
                scratch: { courseKey, grade: nextDirection, sourceNote: '', stageCount: dag.length, lessonCount: 0 },
            },
        } as any);
        await db.collection(COURSE_COLL).insertOne({ _id: new ObjectId(), domainId, courseKey, tid });
        this.response.redirect = this.url(nextTask === 'teach' ? 'dtoj_scratch_course' : 'dtoj_training_detail', { tid });
    }
}

export function registerScratchPlan(ctx: Context) {
    ctx.Route('dtoj_scratch_course_create', '/training/scratch/create', ScratchCourseCreateHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_scratch_plan_polish', '/training/scratch/plan/polish', ScratchPlanPolishHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan', '/training/scratch/plan', ScratchPlanHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_course_edit', '/training/scratch/:tid/edit', ScratchPlanEditHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_edit', '/training/scratch/:tid/plan', ScratchPlanEditHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_poll', '/training/scratch/plan/:jobId/poll', ScratchPlanPollHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_lesson', '/training/scratch/plan/:jobId/lesson', ScratchPlanLessonHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_continue', '/training/scratch/plan/:jobId/continue', ScratchPlanContinueHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_cancel', '/training/scratch/plan/:jobId/cancel', ScratchPlanCancelHandler, PERM.PERM_EDIT_TRAINING);
    ctx.Route('dtoj_scratch_plan_job', '/training/scratch/plan/:jobId', ScratchPlanJobHandler, PERM.PERM_EDIT_TRAINING);
}
