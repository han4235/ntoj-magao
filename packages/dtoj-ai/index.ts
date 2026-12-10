import crypto from 'crypto';
import fs from 'fs-extra';
import {
    Context, ObjectId, PERM, PRIV, ProblemModel, SolutionModel, StorageModel, TrainingModel, Types, param, query,
} from 'hydrooj';
import { DtojPageHandler } from 'dtoj-ui';

const SKILL = 'pdf_to_problem_packs';
const TEACHING_SKILLS = {
    python_work: 'python_work_import',
    python_turtle: 'python_turtle_import',
    scratch_work: 'scratch_work_import',
    scratch_program: 'scratch_program_import',
};
const SAMPLE_SKILL = 'problem_sample_regen';
const SCRATCH_SAMPLE_SKILL = 'scratch_sample_regen';
const SOLUTION_SKILL = 'problem_solution';
const MODELS = [
    'deepseek-flash',
    'deepseek-v4-pro',
    'gemini-flash',
    'gpt-6-luna',
    'chatgpt-plan',
];

function checkedModel(model = '') {
    const value = model.trim();
    if (value && !MODELS.includes(value)) throw new Error('不支持的 AI 模型');
    return value;
}

function checkedJobActionModel(model = '__keep__') {
    const value = model.trim();
    if (value === '__keep__' || !value || MODELS.includes(value)) return value;
    throw new Error('不支持的 AI 模型');
}

function pythonExamCourseMatches(course: any, draft: any) {
    const sourceTag = ['CIE', 'GESP'].includes(draft?.sourceTag) ? draft.sourceTag : '';
    const levelTag = String(draft?.pythonLevelTag || '');
    const levelMatch = /^Python([一二三四五六七八])级$/.exec(levelTag);
    if (!sourceTag || !levelMatch || course?.dtoj?.language !== 'python'
        || course?.dtoj?.pythonTask !== 'comprehensive') return false;
    if (sourceTag === 'CIE') return course.title === `CIE Python ${levelMatch[1]}级考试训练`;
    const dtoj = course.dtoj || {};
    const labels = [course.title, dtoj.direction, dtoj.topic, dtoj.sourceTag, dtoj.pythonLevelTag, dtoj.level]
        .filter((value) => typeof value === 'string').join(' ');
    return labels.includes('GESP') && (labels.includes(levelTag) || labels.includes(`${levelMatch[1]}级`));
}

function inferPythonLevelTag(draft: any, materialName: string) {
    if (/^Python[一二三四五六七八]级$/.test(draft?.pythonLevelTag || '')) return draft.pythonLevelTag;
    const match = /python\s*([一二三四五六七八1-8])\s*级/i.exec(materialName);
    if (!match) return '';
    const numeral = /^[1-8]$/.test(match[1])
        ? '一二三四五六七八'[Number(match[1]) - 1]
        : match[1];
    return `Python${numeral}级`;
}

function sameExamPeriod(title: string, period: string) {
    const normalize = (value: string) => {
        const match = /^(20\d{2})年(0?[1-9]|1[0-2])月$/.exec(value || '');
        return match ? `${match[1]}年${Number(match[2])}月` : '';
    };
    return !!normalize(period) && normalize(title) === normalize(period);
}

const KINDS = [
    ['single', '编程题'],
    ['theory', '理论试卷'],
    ['python_exam', 'Python 试卷自动分类'],
    ['python_work', 'Python 作品题'],
    ['python_turtle', 'Python 海龟题'],
    ['scratch_work', 'Scratch 作品题'],
    ['scratch_program', 'Scratch 编程题'],
];

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp'];
const FILE_EXT = ['.pdf', '.doc', '.docx', '.txt', '.md', '.markdown'];

function aiConfig() {
    let file: { url?: string, secret?: string } = {};
    try {
        file = JSON.parse(fs.readFileSync('/root/.hydro/ai-server.json', 'utf8'));
    } catch (e) { /* 本地没有这份配置时走环境变量 */ }
    return {
        url: (process.env.AI_SERVER_URL || file.url || 'http://host.docker.internal:8090').replace(/\/$/, ''),
        secret: process.env.AI_SERVER_HMAC_SECRET || file.secret || 'dev-ai-secret',
    };
}

function sign(skill: string, digest: string, kind = '', model = '', language = '') {
    const ts = String(Math.floor(Date.now() / 1000));
    const { secret } = aiConfig();
    const payload = [
        ts, skill, digest, ...(kind ? [kind] : []), ...(model ? [model] : []), ...(language ? [language] : []),
    ].join('\n');
    const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    return { ts, signature };
}

async function aiFetch(path: string, skill: string, digest: string, init: RequestInit = {}, kind = '', model = '', language = '') {
    const { ts, signature } = sign(skill, digest, kind, model, language);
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
    try {
        body = text ? JSON.parse(text) : {};
    } catch {
        body = { raw: text };
    }
    if (!res.ok) {
        const detail = body.detail || text || String(res.status);
        throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
    }
    return body;
}

function digestOf(buf: Buffer) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function canRestartJob(job: Record<string, unknown>) {
    const pids = job.pids as unknown[] | undefined;
    return job.status === 'failed' && (!pids || !pids.length) && !job.restartJobId && !job.restartRequested;
}

function canResumeJob(job: Record<string, unknown>) {
    return job.status === 'failed' && job.resumable === true;
}

/** 避免与 Hydro response.status 混淆，详情页轮询用 phase */
function jobForClient(raw: Record<string, unknown> | null) {
    if (!raw) return null;
    const status = raw.status;
    return {
        ...raw,
        phase: status,
        status,
        restartable: canRestartJob(raw),
        resumable: canResumeJob(raw),
    };
}

/** 「材料」该显示什么：链接来源要给能点的原链接，文件来源要给上传时的文件名。
 *  job.filename 对链接任务只是落盘的占位名 source.url，照搬出来等于没说。 */
const MATERIAL_MAX = 72;

function jobMaterial(job: Record<string, unknown>) {
    const source = String(job.source || 'file');
    const url = String(job.url || '').trim();
    if (source === 'url' && url) {
        const text = url.length > MATERIAL_MAX ? `${url.slice(0, MATERIAL_MAX - 1)}…` : url;
        return { text, url, title: url };
    }
    if ([SAMPLE_SKILL, SCRATCH_SAMPLE_SKILL, SOLUTION_SKILL].includes(String(job.skill))) {
        const docId = (job.meta as { docId?: number } | undefined)?.docId;
        if (job.skill === SOLUTION_SKILL) return { text: docId ? `题目 P${docId} 题解` : '题目题解', url: '', title: '' };
        return { text: docId ? `题目 P${docId}` : '题目样例再生', url: '', title: '' };
    }
    if (source === 'text') return { text: '粘贴的文本', url: '', title: '' };
    return { text: String(job.filename || ''), url: '', title: '' };
}

class DtojAiJobsHandler extends DtojPageHandler {
    async get() {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        let jobs = [];
        let error = '';
        try {
            const data = await aiFetch('/internal/jobs', 'list', 'list', { signal: AbortSignal.timeout(8000) });
            jobs = (data.jobs || []).map((job) => ({
                ...job,
                restartable: canRestartJob(job),
                resumable: canResumeJob(job),
                material: jobMaterial(job),
                createdAtText: job.createdAt
                    ? new Date(job.createdAt * 1000).toLocaleString('zh-CN', { hour12: false })
                    : '',
                sourceLabel: [SAMPLE_SKILL, SCRATCH_SAMPLE_SKILL, SOLUTION_SKILL].includes(String(job.skill))
                    ? '题面'
                    : job.source === 'url' ? '链接' : job.source === 'text' ? '文本' : job.source === 'screenshot' ? '截图' : '文件',
            }));
        } catch (e) {
            error = e.message || String(e);
        }
        this.view('dtoj_ai_jobs', { jobs, kinds: KINDS, error });
    }

    @param('kind', Types.String)
    @param('source', Types.String, true)
    @param('url', Types.String, true)
    @param('text', Types.String, true)
    @param('fetchCookie', Types.String, true)
    @param('model', Types.String, true)
    @param('language', Types.Range(['python']), true)
    async post(
        domainId: string,
        kind: string,
        source = 'file',
        url = '',
        text = '',
        fetchCookie = '',
        model = '',
        language = '',
    ) {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        model = checkedModel(model);
        kind = (kind || '').trim();
        if (!KINDS.some(([id]) => id === kind)) throw new Error('请求不合理：请选择有效的导入类型');
        language = (language || '').trim().toLowerCase();
        if (language && (language !== 'python' || !['single', 'python_exam'].includes(kind))) {
            throw new Error('Python 规范只适用于编程题或 Python 试卷分类');
        }
        source = (source || 'file').trim();
        const form = new FormData();
        const importSkill = TEACHING_SKILLS[kind] || SKILL;
        form.append('skill', importSkill);
        form.append('kind', kind);
        if (this.user?._id > 0) form.append('owner_uid', String(this.user._id));
        if (language) form.append('language', language);
        if (model) form.append('model', model);
        let digest = '';
        if (source === 'url') {
            url = (url || '').trim();
            if (!url) throw new Error('请填写网页链接');
            if (!/^https?:\/\//i.test(url)) throw new Error('链接须以 http:// 或 https:// 开头');
            digest = digestOf(Buffer.from(url, 'utf8'));
            form.append('url', url);
            fetchCookie = (fetchCookie || '').trim();
            if (fetchCookie.length > 8192) throw new Error('Cookie 过长');
            if (fetchCookie) form.append('fetch_cookie', fetchCookie);
        } else if (source === 'text') {
            text = (text || '').trim();
            if (!text) throw new Error('请填写或粘贴文本');
            digest = digestOf(Buffer.from(text, 'utf8'));
            form.append('text', text);
        } else {
            const file = source === 'screenshot'
                ? this.request.files?.screenshot || this.request.files?.file
                : this.request.files?.file;
            if (!file?.filepath) throw new Error('请上传文件');
            const filename = file.originalFilename || '';
            const lower = filename.toLowerCase();
            if (source === 'screenshot' && !IMAGE_EXT.some((ext) => lower.endsWith(ext))) {
                throw new Error('截图支持 PNG、JPG、WebP 图片');
            }
            const pythonSource = (kind === 'python_work' || kind === 'python_turtle') && lower.endsWith('.py');
            if (source !== 'screenshot' && !FILE_EXT.some((ext) => lower.endsWith(ext)) && !pythonSource) {
                throw new Error('支持 PDF、Word、文本；Python 作品题和海龟题还支持 .py 文件');
            }
            const data = await fs.readFile(file.filepath);
            if (source === 'screenshot' && data.length > 10 * 1024 * 1024) throw new Error('截图不能超过10MB');
            digest = digestOf(data);
            form.append('file', new Blob([data]), filename || 'upload.bin');
        }
        const created = await aiFetch('/internal/jobs', importSkill, digest, { method: 'POST', body: form }, kind, model, language);
        this.response.redirect = this.url('dtoj_ai_job', { id: created.id });
    }
}

class DtojAiJobHandler extends DtojPageHandler {
    @param('id', Types.String)
    async get(domainId: string, id: string) {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        let job = null;
        let error = '';
        let trainingCourses: any[] = [];
        let scratchImages: Record<string, string> = {};
        try {
            const raw = await aiFetch(`/internal/jobs/${id}`, 'get', id);
            if (raw?.skill === TEACHING_SKILLS.scratch_work && raw.payload?.brief && raw.payload?.chapters) {
                this.response.redirect = this.url('dtoj_scratch_plan_job', { jobId: id });
                return;
            }
            job = jobForClient(raw);
            if (job) job.material = jobMaterial(raw);
            if ([TEACHING_SKILLS.scratch_work, TEACHING_SKILLS.scratch_program].includes(raw?.skill) && raw.status === 'done') {
                const names = [...new Set<string>(raw.payload?.problems?.flatMap((draft) => draft.attachmentNames || []) || [])];
                if (names.length) {
                    const { files } = await aiFetch(
                        `/internal/jobs/${id}/attachments?names=${encodeURIComponent(names.join(','))}`, 'get', id,
                    );
                    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
                    scratchImages = Object.fromEntries(files.flatMap(({ name, data }) => {
                        const type = mime[name.split('.').pop()?.toLowerCase()];
                        return type ? [[name, `data:${type};base64,${data}`]] : [];
                    }));
                }
            }
        } catch (e) {
            error = e.message || String(e);
        }
        if (this.user.hasPerm(PERM.PERM_EDIT_TRAINING)) {
            try {
                const courses = await TrainingModel.getMulti(domainId, { 'dtoj.language': 'python' } as any).toArray();
                trainingCourses = courses.map((tdoc: any) => ({
                    id: tdoc.docId.toHexString(),
                    title: tdoc.title,
                    task: tdoc.dtoj?.pythonTask || (tdoc.dtoj?.kind === '海龟绘图' ? 'turtle' : ''),
                    direction: tdoc.dtoj?.direction || '',
                    chapters: (tdoc.dag || []).map((node: any) => ({ id: Number(node._id), title: node.title })),
                })).filter((course: any) => ['program', 'teach', 'turtle', 'comprehensive'].includes(course.task)
                    && course.chapters.length);
            } catch (e) {
                // 课程列表只是可选的归课入口，不阻止题目预览。
            }
        }
        this.view('dtoj_ai_job', { job, error, trainingCourses, scratchImages });
    }
}

class DtojAiJobRestartHandler extends DtojPageHandler {
    @param('id', Types.String)
    @param('model', Types.String, true)
    async post(domainId: string, id: string, model = '__keep__') {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        model = checkedJobActionModel(model);
        const created = await aiFetch(
            `/internal/jobs/${id}/restart?model=${encodeURIComponent(model)}`,
            'restart', id, { method: 'POST' }, '', model,
        );
        this.response.redirect = this.url('dtoj_ai_job', { id: created.id });
    }
}

class DtojAiJobResumeHandler extends DtojPageHandler {
    @param('id', Types.String)
    @param('model', Types.String, true)
    async post(domainId: string, id: string, model = '__keep__') {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        model = checkedJobActionModel(model);
        const resumed = await aiFetch(
            `/internal/jobs/${id}/resume?model=${encodeURIComponent(model)}`,
            'resume', id, { method: 'POST' }, '', model,
        );
        this.response.redirect = this.url('dtoj_ai_job', { id: resumed.id });
    }
}

class DtojAiJobCancelHandler extends DtojPageHandler {
    @param('id', Types.String)
    async post(domainId: string, id: string) {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        const cancelled = await aiFetch(`/internal/jobs/${id}/cancel`, 'cancel', id, { method: 'POST' });
        if (this.request.accepts('json') === 'json') {
            this.response.body = { ok: true, job: jobForClient(cancelled) };
            return;
        }
        this.response.redirect = this.url('dtoj_ai_job', { id });
    }
}

class DtojAiTeachingApplyHandler extends DtojPageHandler {
    @param('id', Types.String)
    @param('index', Types.UnsignedInt)
    @param('title', Types.String)
    @param('content', Types.Content)
    @param('trainingId', Types.ObjectId, true)
    @param('nodeId', Types.PositiveInt, true)
    async post(
        domainId: string, id: string, index: number, title: string, content: string, trainingId?: ObjectId, nodeId?: number,
    ) {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        const job = await aiFetch(`/internal/jobs/${id}`, 'get', id);
        const draft = job.payload?.problems?.[index];
        const importKind = draft?.importKind || job.skill;
        const scratchProgram = importKind === 'scratch_program';
        const scratch = importKind === 'scratch_work' || scratchProgram;
        const turtle = importKind === 'python_turtle' || importKind === TEACHING_SKILLS.python_turtle;
        const teachingSkill = scratch ? TEACHING_SKILLS[importKind]
            : turtle ? TEACHING_SKILLS.python_turtle : TEACHING_SKILLS.python_work;
        const isMixedDraft = job.skill === SKILL && job.payload?.kind === 'mixed_exam'
            && ['python_turtle', 'python_work', 'scratch_work', 'scratch_program'].includes(importKind);
        if ((!isMixedDraft && job.skill !== teachingSkill) || job.status !== 'done' || !draft) {
            throw new Error('题目草稿不存在或尚未生成完成');
        }
        if (scratch && (trainingId || nodeId)) throw new Error('Scratch 题目请直接导入题库');
        if (!scratch) {
            draft.pythonLevelTag = inferPythonLevelTag(
                draft, `${job.filename || ''} ${job.material?.title || ''}`,
            ) || draft.pythonLevelTag;
        }
        const isPythonExamDraft = !scratch && ['CIE', 'GESP'].includes(draft.sourceTag)
            && /^Python[一二三四五六七八]级$/.test(draft.pythonLevelTag || '')
            && /^20\d{2}年(?:0[1-9]|1[0-2])月$/.test(draft.examPeriodTag || '');
        if (!title.trim() || !content.trim()) throw new Error('标题与题面不能为空');
        const knownAttachments = new Set((draft.attachmentNames || [])
            .filter((name: unknown) => typeof name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(name)));
        const attachmentNames = [...new Set(Array.from(
            content.matchAll(/file:\/\/([A-Za-z0-9_.-]+)/g), (match) => match[1],
        ).filter((name) => knownAttachments.has(name)))];
        const attachmentFiles = attachmentNames.length
            ? (await aiFetch(
                `/internal/jobs/${id}/attachments?names=${encodeURIComponent(attachmentNames.join(','))}`,
                'get', id,
            )).files || []
            : [];
        if (attachmentFiles.length !== attachmentNames.length) throw new Error('题面引用的原卷图片附件不完整，请重新生成草稿');
        let course: any = null;
        let courseDag: any[] = [];
        let courseDagPrepared = false;
        let autoCourseWarning = '';
        const courseWasRequested = !!trainingId || !!nodeId;
        if ((turtle || isPythonExamDraft) && !courseWasRequested) {
            const period = String(draft.examPeriodTag || '');
            if (!['CIE', 'GESP'].includes(draft.sourceTag)
                || !/^Python[一二三四五六七八]级$/.test(draft.pythonLevelTag || '')
                || !/^20\d{2}年(?:0[1-9]|1[0-2])月$/.test(period)) {
                autoCourseWarning = '原卷来源、Python 级别或考试年月信息不完整，题目已先导入题库，未能自动归课。';
            } else if (!this.user.hasPerm(PERM.PERM_EDIT_TRAINING)) {
                autoCourseWarning = '题目已先导入题库；当前账号没有训练课程编辑权限，未能自动归课。';
            } else {
                try {
                    const courses = await TrainingModel.getMulti(domainId, { 'dtoj.language': 'python' } as any).toArray();
                    const matches = courses.filter((item: any) => pythonExamCourseMatches(item, draft));
                    if (matches.length !== 1) {
                        autoCourseWarning = matches.length
                            ? '题目已先导入题库；匹配到多个同级考试课程，未自动归类以免放错课程。'
                            : '题目已先导入题库；没有找到对应的 Python 考级综合课程，未能自动归课。';
                    } else {
                        course = matches[0];
                        courseDag = (course.dag || []).map((node: any) => ({ ...node, pids: [...(node.pids || [])] }));
                        courseDagPrepared = true;
                        let targetNode = courseDag.find((item: any) => sameExamPeriod(item.title, period));
                        if (!targetNode) {
                            const nextId = courseDag.reduce((max: number, node: any) => Math.max(max, +node._id || 0), 0) + 1;
                            targetNode = { _id: nextId, title: period, requireNids: [], pids: [] };
                            courseDag.push(targetNode);
                        }
                        trainingId = course.docId;
                        nodeId = Number(targetNode._id);
                    }
                } catch (error) {
                    course = null;
                    courseDag = [];
                    courseDagPrepared = false;
                    autoCourseWarning = `题目已先导入题库；自动匹配训练课程时出错：${error.message || String(error)}`;
                }
            }
        }
        if (trainingId || nodeId) {
            if (!trainingId || !nodeId) throw new Error('请选择训练课程和章节');
            this.checkPerm(PERM.PERM_EDIT_TRAINING);
            if (!course) course = await TrainingModel.get(domainId, trainingId);
            const task = course?.dtoj?.pythonTask || (course?.dtoj?.kind === '海龟绘图' ? 'turtle' : '');
            const expectedTask = turtle ? 'turtle' : 'teach';
            const comprehensiveCourse = task === 'comprehensive' && pythonExamCourseMatches(course, draft);
            if (course?.dtoj?.language !== 'python' || (task !== expectedTask && !comprehensiveCourse)) {
                throw new Error('所选课程与 Python 题型不匹配');
            }
            if (!courseDagPrepared) courseDag = (course.dag || []).map((node: any) => ({ ...node, pids: [...(node.pids || [])] }));
            const targetNode = courseDag.find((item: any) => +item._id === nodeId);
            if (!targetNode) {
                throw new Error('所选训练章节不存在，请刷新页面重试');
            }
            if (comprehensiveCourse && draft.examPeriodTag && !sameExamPeriod(targetNode.title, draft.examPeriodTag)) {
                throw new Error('考级综合课程章节应与原卷考试年月一致');
            }
        }
        const prefix = scratchProgram ? 'SCPROG' : scratch ? 'SCWORK' : turtle ? 'PYTURTLE' : 'PYWORK';
        const pid = `${prefix}${id}${index + 1}`;
        const existing = await ProblemModel.getMulti(domainId, { pid }).toArray();
        let docId = existing[0]?.docId;
        if (!docId) {
            const knowledge = (draft.knowledge || []).filter((item) => typeof item === 'string'
                && !['Python', 'C++', 'Scratch', 'Turtle', '海龟绘图', 'Turtle作品', 'Python作品题', '教学题', '编程题'].includes(item));
            const tags = scratch ? ['Scratch', scratchProgram ? '编程题' : 'Scratch作品题']
                : turtle ? ['Python', 'Turtle', '海龟绘图', 'Turtle作品'] : ['Python', 'Python作品题'];
            const sourceTag = ['CIE', 'GESP'].includes(draft.sourceTag) ? draft.sourceTag : '';
            const examPeriodTag = /^20\d{2}年(?:0[1-9]|1[0-2])月$/.test(draft.examPeriodTag || '') ? draft.examPeriodTag : '';
            const pythonLevelTag = /^Python[一二三四五六七八]级$/.test(draft.pythonLevelTag || '') ? draft.pythonLevelTag : '';
            docId = await ProblemModel.add(
                domainId, pid, title.trim(), JSON.stringify({ zh: content }), this.user._id,
                [...new Set([...tags, sourceTag, examPeriodTag, pythonLevelTag, ...knowledge].filter(Boolean))],
            );
        }
        if (!scratch && !existing[0]?.config) {
            const config = 'type: default\ntime: 1s\nmemory: 256m\n';
            await ProblemModel.addTestdata(domainId, docId, 'config.yaml', Buffer.from(config), this.user._id);
            await ProblemModel.edit(domainId, docId, { config });
        }
        const existingFiles = new Set((existing[0]?.additional_file || []).map((file: any) => file.name));
        for (const file of attachmentFiles) {
            if (!existingFiles.has(file.name)) {
                await ProblemModel.addAdditionalFile(domainId, docId, file.name, Buffer.from(file.data, 'base64'), this.user._id);
            }
        }
        let courseUrl = '';
        if (course && trainingId) {
            try {
                // Refresh immediately before editing so consecutive auto-imports don't overwrite one another's pids.
                course = await TrainingModel.get(domainId, trainingId) || course;
                courseDag = (course.dag || []).map((item: any) => ({ ...item, pids: [...(item.pids || [])] }));
                const comprehensiveCourse = pythonExamCourseMatches(course, draft);
                let node = comprehensiveCourse
                    ? courseDag.find((item: any) => sameExamPeriod(item.title, String(draft.examPeriodTag || '')))
                    : courseDag.find((item: any) => +item._id === nodeId);
                if (!node && comprehensiveCourse && !courseWasRequested) {
                    const nextId = courseDag.reduce((max: number, item: any) => Math.max(max, +item._id || 0), 0) + 1;
                    node = { _id: nextId, title: draft.examPeriodTag, requireNids: [], pids: [] };
                    courseDag.push(node);
                }
                if (!node) throw new Error('训练课程章节已变化，请刷新任务页重试');
                if (!node.pids.some((item: any) => +item === +docId)) {
                    await insertPidsByDifficulty(domainId, node.pids, [docId]);
                }
                const changes: any = { dag: courseDag };
                if (!turtle && !comprehensiveCourse) {
                    const lessons = [...(course.dtoj?.lessons || [])];
                    if (!lessons.some((lesson: any) => +lesson.problemDocId === +docId)) {
                        const problem = draft;
                        const goal = String(problem.goal || '').trim();
                        const steps = Array.isArray(problem.steps) ? problem.steps : [];
                        lessons.push({
                            id: `ai_${id}_${index + 1}`,
                            nodeId: Number(node._id),
                            title: title.trim(),
                            periods: 2,
                            summary: goal.slice(0, 2000),
                            objectives: goal ? [goal.slice(0, 500)] : [],
                            concepts: (problem.knowledge || []).slice(0, 12).map((item: any) => String(item).slice(0, 500)),
                            activity: String(problem.explanation || '').slice(0, 10000),
                            workedExample: steps.map((step: any) => [step.title, step.explanation, step.code].filter(Boolean).join('\n')).join('\n\n').slice(0, 5000),
                            exercise: String(problem.practice || '').slice(0, 5000),
                            sampleCode: String(problem.referenceCode || '').slice(0, 10000),
                            resources: [],
                            problemDocId: docId,
                        });
                    }
                    changes.dtoj = { ...course.dtoj, lessons };
                }
                await TrainingModel.edit(domainId, trainingId, changes);
                courseUrl = this.url('dtoj_training_detail', { tid: trainingId });
            } catch (error) {
                if (!courseWasRequested && (turtle || isPythonExamDraft)) {
                    autoCourseWarning = `题目已导入题库；自动加入课程失败：${error.message || String(error)}`;
                } else throw error;
            }
        }
        this.response.type = 'application/json';
        this.response.body = {
            ok: true, docId, alreadyExisted: !!existing[0], url: this.url('problem_detail', { pid: docId }),
            courseUrl, courseWarning: autoCourseWarning,
            ...(scratchProgram ? { filesUrl: this.url('problem_files', { pid: docId }) } : {}),
        };
    }
}

async function insertPidsByDifficulty(domainId: string, pids: any[], additions: number[]) {
    if (!additions.length) return;
    const diffKey = (d: any) => (typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : 9999);
    const allIds = [...new Set([...pids.map((id) => +id), ...additions.map((id) => +id)])];
    const docs = allIds.length
        ? await ProblemModel.getMulti(domainId, { docId: { $in: allIds } }).project({ docId: 1, difficulty: 1 }).toArray()
        : [];
    const diffByPid = new Map<number, number>();
    for (const doc of docs) diffByPid.set(+doc.docId, diffKey((doc as any).difficulty));
    for (const docId of additions) {
        if (pids.some((item) => +item === +docId)) continue;
        const newDiff = diffByPid.get(+docId) ?? 9999;
        const pos = pids.findIndex((item) => (diffByPid.get(+item) ?? 9999) > newDiff);
        if (pos < 0) pids.push(docId);
        else pids.splice(pos, 0, docId);
    }
}

class DtojAiJobTrainingApplyHandler extends DtojPageHandler {
    @param('id', Types.String)
    @param('trainingId', Types.ObjectId)
    @param('nodeId', Types.PositiveInt)
    async post(domainId: string, id: string, trainingId: ObjectId, nodeId: number) {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const job = await aiFetch(`/internal/jobs/${id}`, 'get', id);
        if (job.skill !== SKILL || job.status !== 'done' || job.payload?.kind !== 'mixed_exam') {
            throw new Error('混合试卷任务尚未完成');
        }
        const pids = job.payload.pidsByType?.python_programming;
        if (!Array.isArray(pids) || !pids.length) throw new Error('没有可加入课程的 Python 编程题');
        const tdoc = await TrainingModel.get(domainId, trainingId);
        const task = tdoc?.dtoj?.pythonTask || '';
        const comprehensive = task === 'comprehensive';
        if (tdoc?.dtoj?.language !== 'python' || (!comprehensive && task !== 'program')) {
            throw new Error('请选择 Python 编程训练课程');
        }
        const dag = (tdoc.dag || []).map((node: any) => ({ ...node, pids: [...(node.pids || [])] }));
        const node = dag.find((item: any) => +item._id === nodeId);
        if (!node) throw new Error('所选训练章节不存在，请刷新页面重试');
        const problems = await ProblemModel.getMulti(domainId, { pid: { $in: pids } }).toArray();
        if (problems.length !== pids.length || problems.some((pdoc: any) => !(pdoc.tag || []).includes('Python'))) {
            throw new Error('Python 编程题入库记录不完整，暂不能加入课程');
        }
        if (comprehensive) {
            const sourceTags = problems.map((pdoc: any) => (pdoc.tag || []).find((tag: string) => ['CIE', 'GESP'].includes(tag)));
            const levelTag = problems.map((pdoc: any) => (pdoc.tag || []).find((tag: string) => /^Python[一二三四五六七八]级$/.test(tag)));
            const periodTags = problems.map((pdoc: any) => (pdoc.tag || []).find((tag: string) => /^20\d{2}年(?:0[1-9]|1[0-2])月$/.test(tag)));
            const uniqueSource = new Set(sourceTags).size === 1 ? sourceTags[0] : '';
            const uniqueLevel = new Set(levelTag).size === 1 ? levelTag[0] : '';
            const uniquePeriod = new Set(periodTags).size === 1 ? periodTags[0] : '';
            const levelMatch = /^Python([一二三四五六七八])级$/.exec(uniqueLevel || '');
            if (!uniqueSource || !levelMatch || !uniquePeriod
                || tdoc.title !== `${uniqueSource} Python ${levelMatch[1]}级考试训练`
                || node.title !== uniquePeriod) {
                throw new Error('CIE/GESP Python 题目应加入相同来源、级别和考试年月的综合课程章节');
            }
        }
        const toAdd = problems
            .map((pdoc: any) => pdoc.docId)
            .filter((docId: number) => !node.pids.some((item: any) => +item === +docId));
        const added = toAdd.length;
        if (added) {
            await insertPidsByDifficulty(domainId, node.pids, toAdd);
            await TrainingModel.edit(domainId, trainingId, { dag } as any);
        }
        this.response.type = 'application/json';
        this.response.body = {
            ok: true,
            count: problems.length,
            added,
            courseUrl: this.url('dtoj_training_detail', { tid: trainingId }),
        };
    }
}

class DtojAiProblemSampleHandler extends DtojPageHandler {
    @param('pid', Types.PositiveInt)
    @param('model', Types.String, true)
    async post(domainId: string, pid: number, model = '') {
        model = checkedModel(model);
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) throw new Error('题目不存在');
        if (!this.user.hasPerm(PERM.PERM_EDIT_PROBLEM) && !this.user.own(pdoc, PERM.PERM_EDIT_PROBLEM_SELF)) {
            this.checkPerm(PERM.PERM_EDIT_PROBLEM);
        }
        if (pdoc.tag?.includes('Scratch作品题')) throw new Error('Scratch 作品题不支持样例再生');
        const scratch = pdoc.tag?.includes('Scratch');
        if (scratch && pdoc.reference) throw new Error('请在原题上生成 Scratch 样例');
        if (scratch) this.checkPerm(PERM.PERM_EDIT_PROBLEM);
        const skill = scratch ? SCRATCH_SAMPLE_SKILL : SAMPLE_SKILL;
        // 签名覆盖实际发送的题目标识或附件包。
        const text = `regen:${domainId}:${pid}`;
        const images = scratch ? [] : await readStatementImages(domainId, pid, pdoc);
        const material = Buffer.from(images.length ? JSON.stringify(images) : text, 'utf8');
        const digest = digestOf(material);
        const form = new FormData();
        form.append('skill', skill);
        form.append('kind', 'sample_regen');
        if (model) form.append('model', model);
        form.append('domain_id', domainId);
        form.append('doc_id', String(pid));
        if (images.length) form.append('file', new Blob([material]), 'sample-images.json');
        else form.append('text', text);
        const created = await aiFetch('/internal/jobs', skill, digest, { method: 'POST', body: form }, 'sample_regen', model);
        this.response.redirect = this.url('dtoj_ai_job', { id: created.id });
    }
}

class DtojAiJobApplyHandler extends DtojPageHandler {
    @param('id', Types.String)
    async post(domainId: string, id: string) {
        this.checkPerm(PERM.PERM_EDIT_PROBLEM);
        const job = await aiFetch(`/internal/jobs/${id}`, 'get', id);
        const scratch = job.skill === SCRATCH_SAMPLE_SKILL;
        if (!job.payload || (scratch ? job.status !== 'importing' : job.skill !== SAMPLE_SKILL || job.status !== 'done')) {
            throw new Error('该任务不支持写入题库');
        }
        const docId = Number(job.payload.docId || job.meta?.docId);
        if (!docId) throw new Error('任务缺少题号');
        const pdoc = await ProblemModel.get(domainId, docId, ProblemModel.PROJECTION_PUBLIC, scratch);
        if (!pdoc) throw new Error('题目不存在');
        const scratchProgram = pdoc.tag?.includes('Scratch') && !pdoc.tag.includes('Scratch作品题');
        if (scratch ? !scratchProgram || pdoc.reference || job.payload.domainId !== domainId
            : pdoc.tag?.some((tag) => ['Scratch', 'Scratch作品题'].includes(tag))) {
            throw new Error('样例任务与当前题目不匹配');
        }
        const samples: { input: string; output: string }[] = job.payload.samples || [];
        if (scratch) {
            if (!Array.isArray(samples) || !samples.length) throw new Error('样例不完整');
            if (samples.some((sample) => typeof sample?.input !== 'string' || typeof sample?.output !== 'string')) {
                throw new Error('样例文件格式错误');
            }
            let translations: Record<string, string> = {};
            try {
                const parsed = JSON.parse(pdoc.content);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) translations = parsed;
            } catch {
                // 旧题可能使用纯 Markdown。
            }
            const current = translations.zh || translations.en || pdoc.content;
            if (current !== job.payload.sourceZh) {
                throw new Error('题面已修改，请根据最新题面重新生成样例');
            }
            const prefix = `scratch-sample-${digestOf(Buffer.from(id)).slice(0, 16)}`;
            const cases = samples.map((_, index) => ({
                input: `${prefix}-${index + 1}.in`, output: `${prefix}-${index + 1}.out`,
            }));
            const config = [
                'type: default', 'time: 1s', 'memory: 256m', 'langs: [scratch]', 'cases:',
                ...cases.flatMap(({ input, output }) => [`  - input: ${input}`, `    output: ${output}`]), '',
            ].join('\n');
            const sampleNames = new Set(cases.flatMap(({ input, output }) => [input, output]));
            const files = pdoc.data || [];
            const existingNames = new Set(files.map((file) => file.name));
            const alreadyUploaded = pdoc.config === config && existingNames.has('config.yaml')
                && [...sampleNames].every((name) => existingNames.has(name));
            if (!alreadyUploaded) {
                // Upload the new set before pointing the judge config at it.
                for (const [index, { input, output }] of cases.entries()) {
                    await ProblemModel.addTestdata(domainId, docId, input, Buffer.from(samples[index].input), this.user._id);
                    await ProblemModel.addTestdata(domainId, docId, output, Buffer.from(samples[index].output), this.user._id);
                }
                await ProblemModel.addTestdata(domainId, docId, 'config.yaml', Buffer.from(config), this.user._id);
            }
            const obsoleteFiles = [...existingNames].filter((name) => name !== 'config.yaml' && !sampleNames.has(name));
            if (obsoleteFiles.length) await ProblemModel.delTestdata(domainId, docId, obsoleteFiles, this.user._id);
            this.response.type = 'application/json';
            this.response.body = { ok: true, docId, url: this.url('problem_detail', { pid: docId }) };
            return;
        }
        const contentZh = String(job.payload.contentZh || '');
        const files = job.payload.testdataFiles as Record<string, string> | undefined;
        const hasFiles = files && typeof files === 'object' && Object.keys(files).length > 0;
        if (!contentZh || (!hasFiles && (!Array.isArray(samples) || !samples.length))) {
            throw new Error('样例或测试数据不完整');
        }
        await ProblemModel.edit(domainId, docId, {
            content: JSON.stringify({ zh: contentZh }),
        });
        if (hasFiles) {
            for (const [name, body] of Object.entries(files!)) {
                if (!name || body == null) continue;
                await ProblemModel.addTestdata(
                    domainId,
                    docId,
                    name,
                    Buffer.from(String(body), 'utf8'),
                    this.user._id,
                );
            }
        } else {
            for (let i = 0; i < samples.length; i++) {
                const inp = String(samples[i].input ?? '');
                const out = String(samples[i].output ?? '');
                const n = i + 1;
                await ProblemModel.addTestdata(domainId, docId, `${n}.in`, Buffer.from(inp, 'utf8'), this.user._id);
                await ProblemModel.addTestdata(domainId, docId, `${n}.out`, Buffer.from(out, 'utf8'), this.user._id);
            }
        }
        this.response.type = 'application/json';
        this.response.body = { ok: true, docId, url: this.url('problem_detail', { pid: docId }) };
    }
}

async function readStatementImages(domainId: string, pid: number, pdoc: NonNullable<Awaited<ReturnType<typeof ProblemModel.get>>>) {
    let statement = pdoc.content;
    try {
        const translations = JSON.parse(statement);
        statement = translations?.zh || translations?.en || statement;
    } catch { /* Plain Markdown. */ }
    const names = [...new Set(Array.from(statement.matchAll(/!\[[^\]\n]*\]\(file:\/\/([^\s)]+)/g),
        (match) => decodeURIComponent(match[1].split('?')[0])))];
    const images: { name: string, data: string }[] = [];
    let total = 0;
    for (const name of names) {
        const file = pdoc.additional_file?.find((item) => item.name === name);
        if (!file || /[\\/]/.test(name)) throw new Error(`找不到题面图片附件：${name}`);
        const stream = await StorageModel.get(`problem/${domainId}/${pid}/additional_file/${name}`);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
            const bytes = Buffer.from(chunk);
            total += bytes.length;
            if (total > 20 * 1024 * 1024) throw new Error('题面图片合计超过 20MB，请压缩后重试');
            chunks.push(bytes);
        }
        images.push({ name, data: Buffer.concat(chunks).toString('base64') });
    }
    return images;
}

class DtojAiSolutionHandler extends DtojPageHandler {
    @param('pid', Types.PositiveInt)
    @param('language', Types.Range(['cpp', 'python', 'scratch']))
    @param('model', Types.String, true)
    @query('trid', Types.ObjectId, true)
    async post(domainId: string, pid: number, language: string, model = '', trid?: ObjectId) {
        model = checkedModel(model);
        language = (language || '').trim().toLowerCase();
        this.checkPerm(PERM.PERM_EDIT_PROBLEM_SOLUTION);
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) throw new Error('题目不存在');
        const isScratchProblem = (pdoc.tag || []).some((tag) => ['Scratch', 'Scratch作品题'].includes(tag));
        if (language === 'scratch' && !isScratchProblem) throw new Error('Scratch 积木题解仅支持 Scratch 题目');
        if (trid) {
            const tdoc = await TrainingModel.get(domainId, trid);
            if (!tdoc || !TrainingModel.getPids(tdoc.dag).includes(pid)) throw new Error('训练课程与题目不匹配');
        }
        // 与侧栏入口同一条件：已经有置顶题解就不再生成，避免多份都挂着置顶
        const topCnt = await SolutionModel.count(domainId, { parentId: pid, top: true });
        if (topCnt) throw new Error('本题已有置顶题解，先取消置顶再生成');
        // 签名覆盖实际发送的题目标识或附件包。
        const text = `solution:${domainId}:${pid}`;
        const images = language === 'scratch' ? await readStatementImages(domainId, pid, pdoc) : [];
        const material = Buffer.from(images.length ? JSON.stringify(images) : text, 'utf8');
        const digest = digestOf(material);
        const form = new FormData();
        form.append('skill', SOLUTION_SKILL);
        form.append('kind', 'solution');
        if (model) form.append('model', model);
        if (language) form.append('language', language);
        form.append('domain_id', domainId);
        form.append('doc_id', String(pid));
        if (images.length) form.append('file', new Blob([material]), 'solution-images.json');
        else form.append('text', text);
        const created = await aiFetch('/internal/jobs', SOLUTION_SKILL, digest, { method: 'POST', body: form }, 'solution', model, language);
        this.response.redirect = this.url('dtoj_ai_job', { id: created.id });
    }
}

class DtojAiSolutionApplyHandler extends DtojPageHandler {
    @param('id', Types.String)
    async post(domainId: string, id: string) {
        this.checkPerm(PERM.PERM_EDIT_PROBLEM_SOLUTION);
        // 这个接口只给任务页的 fetch 用，出错也回 JSON，前端才能把原因显示出来
        try {
            const job = await aiFetch(`/internal/jobs/${id}`, 'get', id);
            if (job.skill !== SOLUTION_SKILL || !job.payload) throw new Error('该任务不是 AI 题解');
            const docId = Number(job.payload.docId || job.meta?.docId);
            if (!docId) throw new Error('任务缺少题号');
            const pdoc = await ProblemModel.get(domainId, docId);
            if (!pdoc) throw new Error('题目不存在');
            const content = String(job.payload.content || '').trim();
            if (!content) throw new Error('题解内容为空');
            const topCnt = await SolutionModel.count(domainId, { parentId: docId, top: true });
            if (topCnt) throw new Error('本题已有置顶题解，先取消置顶再写入');
            // add 返回的是新题解的 _id（不是文档），置顶要用它
            const psid = await SolutionModel.add(domainId, docId, this.user._id, content);
            await SolutionModel.setTop(domainId, psid as any, true);
            this.response.type = 'application/json';
            this.response.body = {
                ok: true,
                docId,
                psid: String(psid),
                url: this.url('problem_solution', { pid: docId }),
            };
        } catch (e) {
            this.response.status = 400;
            this.response.type = 'application/json';
            this.response.body = { error: e.message || String(e) };
        }
    }
}

class DtojAiJobPollHandler extends DtojPageHandler {
    @param('id', Types.String)
    async get(domainId: string, id: string) {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        try {
            const job = await aiFetch(`/internal/jobs/${id}`, 'get', id);
            this.response.type = 'application/json';
            this.response.body = jobForClient(job);
        } catch (e) {
            this.response.type = 'application/json';
            this.response.body = { error: e.message || String(e) };
        }
    }
}

/** 列表页轮询用：只回 id 与状态。整份 job 里有 logs、errors、payload，
 *  payload 甚至装着整份测试数据，列表页每几秒拉一次不合适。
 *  路径特意取 /ai-jobs-status 而不是 /ai/jobs/status —— /ai/jobs/:id 会先把它吃掉。 */
class DtojAiJobsPollHandler extends DtojPageHandler {
    async get() {
        this.checkPerm(PERM.PERM_CREATE_PROBLEM);
        this.response.type = 'application/json';
        try {
            const data = await aiFetch('/internal/jobs', 'list', 'list');
            this.response.body = {
                jobs: (data.jobs || []).map((job: any) => ({
                    id: job.id,
                    status: job.status,
                    restartable: canRestartJob(job),
                    resumable: canResumeJob(job),
                })),
            };
        } catch (e) {
            this.response.body = { error: e.message || String(e) };
        }
    }
}

class DtojAiModelDefaultHandler extends DtojPageHandler {
    async get() {
        try {
            const health = await aiFetch('/health', 'health', 'health', { signal: AbortSignal.timeout(4000) });
            const model = health.llm?.primaryModel ?? health.llm?.model;
            this.response.body = {
                model: typeof model === 'string' ? model : '',
                homeworkModel: typeof health.homeworkPrimaryModel === 'string' ? health.homeworkPrimaryModel : model,
            };
        } catch {
            this.response.body = { model: '' };
        }
    }
}

export async function apply(ctx: Context) {
    ctx.Route('dtoj_ai_model_default', '/ai-model-default', DtojAiModelDefaultHandler, PRIV.PRIV_USER_PROFILE);
    ctx.Route('dtoj_ai_jobs', '/ai/jobs', DtojAiJobsHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job', '/ai/jobs/:id', DtojAiJobHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_restart', '/ai/jobs/:id/restart', DtojAiJobRestartHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_resume', '/ai/jobs/:id/resume', DtojAiJobResumeHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_cancel', '/ai/jobs/:id/cancel', DtojAiJobCancelHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_poll', '/ai/jobs/:id/poll', DtojAiJobPollHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_jobs_poll', '/ai-jobs-status', DtojAiJobsPollHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_apply_teaching', '/ai/jobs/:id/apply-teaching', DtojAiTeachingApplyHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_apply_training', '/ai/jobs/:id/apply-training', DtojAiJobTrainingApplyHandler, PERM.PERM_CREATE_PROBLEM);
    ctx.Route('dtoj_ai_job_apply', '/ai/jobs/:id/apply-samples', DtojAiJobApplyHandler, PERM.PERM_EDIT_PROBLEM);
    ctx.Route('dtoj_ai_job_apply_solution', '/ai/jobs/:id/apply-solution', DtojAiSolutionApplyHandler, PERM.PERM_EDIT_PROBLEM_SOLUTION);
    ctx.Route('dtoj_ai_problem_sample', '/ai/problem/:pid/sample-regen', DtojAiProblemSampleHandler, PERM.PERM_EDIT_PROBLEM);
    ctx.Route('dtoj_ai_problem_solution', '/ai/problem/:pid/solution', DtojAiSolutionHandler, PERM.PERM_EDIT_PROBLEM_SOLUTION);
    ctx.injectUI('ProblemAdd', 'dtoj_ai_jobs', { icon: 'copy', text: 'Import From AI' });
    ctx.i18n.load('zh', {
        dtoj_ai_jobs: 'AI 导题',
        dtoj_ai_job: 'AI 任务',
        dtoj_ai_problem_sample: 'AI 样例再生',
        dtoj_ai_problem_solution: 'AI 生成题解',
        'Import From AI': '从 AI 导入',
    });
}
