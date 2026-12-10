import {
    assertSubjectTrackAccess,
    canAccessSubjectTrack,
    dropEarlierRoutes,
    DtojDataHandler,
    firstAllowedSubjectTrack,
    getAllowedSubjectTracks,
    loadTrainingHomework,
    pick,
    queryOf,
    queryString,
    SUBJECT_TRACK_LABELS,
    subjectTrackTrainingRoute,
    type SubjectTrack,
} from 'dtoj-ui';
import { escapeRegExp } from 'lodash';
import {
    AccessDeniedError, Context, DomainModel, ForbiddenError, ObjectId, OplogModel, param,
    PERM, PRIV, ProblemModel, ProblemNotFoundError, STATUS, StorageModel, TrainingModel,
    Types, UserModel, ValidationError } from 'hydrooj';
import {
    buildChapterHotspots, chapterGespLevel, ChapterHotspotRow, chapterScratchStage, classifyOfficialExamKey,
    courseGespSummary, courseKinds, courseScratchSummary, difficultyDisplay, directionBucket, directions,
    ExamBadge, gespFilterKeys, gespLevelCnMap, gespLevelLabel, GespLevelKey, gespShortLabel,
    isGespHotspotChapter, listed, markOf, noteOf, officialExamBadges, pythonCourseTopics,
    pythonGesp1TurtleChapters, pythonLearningStages,
    scratchCourseTopics, scratchLearningStages, ScratchStageKey, scratchStageKeys, scratchStageSpecs, sortChapterSidebar,
} from './data';
import { buildPythonCurriculum, pythonChapterFocusFor, pythonClassroomFor, pythonLessonPresentationFor, pythonTurtleWorkshopFor } from './pythonCurriculum';
import { lastUnfinishedProblem, markProblemVisited } from './recent';
import { removeScratchAiInboxes } from './scratchAiLocal';
import { scratchLessonIdsForCourse } from './scratchPlan';
import { applyScratch, ensureScratchCourses, scratchCourseClassification } from './scratchTraining';

const blankChapter = { title: '', note: '', pids: '' };
type TrainingLanguage = 'cpp' | 'python' | 'scratch';

const pythonTasks = ['turtle', 'program', 'teach', 'comprehensive'] as const;
type PythonTask = typeof pythonTasks[number];

function normalizePythonTask(raw: unknown, tdoc?: any): PythonTask | '' {
    const value = String(raw || '').trim();
    if ((pythonTasks as readonly string[]).includes(value)) return value as PythonTask;
    if (Array.isArray(tdoc?.dtoj?.lessons) && tdoc.dtoj.lessons.length) return 'teach';
    return '';
}

function pythonTaskLabel(task: string) {
    if (task === 'turtle') return 'Python海龟画图题';
    if (task === 'program') return 'Python编程题';
    if (task === 'teach') return 'Python作品题';
    if (task === 'comprehensive') return '综合';
    return '';
}

function normalizeTrainingLanguage(raw: unknown): TrainingLanguage {
    const language = String(raw || '').trim().toLowerCase();
    if (language === 'python') return 'python';
    if (language === 'scratch') return 'scratch';
    return 'cpp';
}

function languageOf(tdoc: any): TrainingLanguage {
    return String(tdoc?.dtoj?.language || '').trim().toLowerCase() === 'scratch'
        ? 'scratch'
        : normalizeTrainingLanguage(tdoc?.dtoj?.language);
}

function many(raw: unknown) {
    const toText = (item: unknown): string => {
        if (item == null) return '';
        if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') return String(item);
        if (Array.isArray(item)) return item.map(toText).filter(Boolean).join(' ');
        if (typeof item === 'object') {
            const record = item as Record<string, unknown>;
            for (const key of ['value', 'title', 'text', 'content', 'docId', 'pid', 'id', '_id']) {
                if (record[key] != null) return toText(record[key]);
            }
        }
        return '';
    };
    if (raw == null || raw === '') return [] as string[];
    if (Array.isArray(raw)) return raw.map(toText);
    if (typeof raw === 'object') {
        const record = raw as Record<string, unknown>;
        const indexedKeys = Object.keys(record).filter((key) => /^\d+$/.test(key));
        if (indexedKeys.length) {
            return indexedKeys
                .sort((a, b) => Number(a) - Number(b))
                .map((key) => toText(record[key]));
        }
    }
    return [toText(raw)];
}

function chaptersOf(raw: any) {
    const titles = many(raw?.chapterTitle);
    const notes = many(raw?.chapterNote);
    const pids = many(raw?.chapterPids);
    const n = Math.max(titles.length, notes.length, pids.length);
    const rows = [];
    for (let i = 0; i < n; i++) {
        rows.push({
            title: titles[i] || '',
            note: notes[i] || '',
            pids: pids[i] || '',
        });
    }
    return rows.length ? rows : [{ ...blankChapter }];
}

function lessonsJsonOf(raw: unknown, fallback: any[] = []) {
    if (typeof raw === 'string' && raw.trim()) return raw;
    return JSON.stringify(fallback, null, 2);
}

function parseLessons(raw: string, dag: any[]) {
    let parsed: any;
    try {
        parsed = raw.trim() ? JSON.parse(raw) : [];
    } catch {
        return { error: '课时内容不是有效 JSON，请检查格式。' };
    }
    if (!Array.isArray(parsed) || parsed.length > 240) return { error: '课时内容必须是数组，最多 240 课时。' };
    const nodeIds = new Set(dag.map((node) => +node._id));
    const ids = new Set<string>();
    const lessons = [];
    const cleanText = (value: unknown, limit: number) => String(value || '').trim().slice(0, limit);
    for (let i = 0; i < parsed.length; i++) {
        const row = parsed[i];
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
            return { error: `第 ${i + 1} 课的内容必须是一个 JSON 对象。` };
        }
        const id = cleanText(row?.id, 80);
        const nodeId = Number(row?.nodeId);
        const title = cleanText(row?.title, 120);
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || ids.has(id)) return { error: `第 ${i + 1} 课的 ID 无效或重复。` };
        if (!nodeIds.has(nodeId)) return { error: `第 ${i + 1} 课没有对应到现有章节。` };
        if (!title) return { error: `第 ${i + 1} 课还没有标题。` };
        ids.add(id);
        const list = (value: unknown) => (Array.isArray(value) ? value : [])
            .slice(0, 12).map((item) => cleanText(item, 500)).filter(Boolean);
        const resources = (Array.isArray(row.resources) ? row.resources : []).slice(0, 10)
            .map((resource: any) => ({ label: cleanText(resource?.label, 80), href: cleanText(resource?.href, 500) }))
            .filter((resource: any) => resource.label && (/^https:\/\//i.test(resource.href) || /^\/training\//.test(resource.href)));
        lessons.push({
            id, nodeId, title,
            periods: Math.max(1, Math.min(8, Number.isInteger(+row.periods) ? +row.periods : 2)),
            summary: cleanText(row.summary, 2000),
            objectives: list(row.objectives),
            concepts: list(row.concepts),
            activity: cleanText(row.activity, 10000),
            workedExample: cleanText(row.workedExample, 5000),
            exercise: cleanText(row.exercise, 5000),
            sampleCode: cleanText(row.sampleCode, 10000),
            resources,
        });
    }
    return { lessons };
}

async function chaptersFromDoc(tdoc: any) {
    const dag = tdoc?.dag || [];
    if (!dag.length) return [{ ...blankChapter }];
    const notes = tdoc.dtoj?.notes || {};
    const rows = [];
    for (const node of dag) {
        // 题号框给的是题库选择器，取值是 docId（逗号分隔），题号原样显示在标签上
        const shown = (node.pids || []).map((pid) => String(pid));
        rows.push({
            title: node.title || '',
            note: notes[String(node._id)] || '',
            pids: shown.join(','),
        });
    }
    return rows;
}

function pinOf(raw: unknown) {
    if (raw == null || raw === '') return 0;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return null;
    return n;
}

/**
 * dag 是整份写回去的，改之前先拷一层。
 * TrainingModel.get 出来的 tdoc 可能在缓存里，直接改它的 node.pids 会改到别人手里那份。
 */
function cloneDag(dag: any[] = []) {
    return dag.map((node) => ({ ...node, pids: [...(node.pids || [])] }));
}

function shortChapterTitle(title: string) {
    const t = String(title || '').trim();
    const chapterStart = t.indexOf('第');
    const chapterEnd = chapterStart >= 0 ? t.indexOf('章', chapterStart + 1) : -1;
    if (chapterEnd >= 0) return t.slice(chapterEnd + 1).trim();
    if (t.length > 28) return `${t.slice(0, 28)}…`;
    return t;
}

function courseIntro(title: string, tdoc: any) {
    const name = String(title || '').trim();
    const desc = String(tdoc.description || '').trim();
    const content = String(tdoc.content || '').trim();
    let intro = desc || (content !== name ? content : '');
    if (!intro) return '';
    if (name && intro.startsWith(name)) intro = intro.slice(name.length).trim();
    if (intro.startsWith('·')) intro = intro.slice(1).trim();
    return intro;
}

const objectiveTheoryProblemTags = new Set(['单选题', '判断题', '客观题', '理论专项']);
const legacyScratchShellCourseKeys = new Set([
    'blue-planet-2', 'blue-planet', 'colorful-world-2', 'creative-park',
]);

function isHiddenLegacyScratchShellCourse(tdoc: any): boolean {
    const key = String(tdoc?.dtoj?.scratch?.courseKey || '').trim();
    if (!legacyScratchShellCourseKeys.has(key)) return false;
    return TrainingModel.getPids(tdoc?.dag || []).length === 0;
}

function isScratchProblemCourse(tdoc: any): boolean {
    return TrainingModel.getPids(tdoc?.dag || []).length > 0
        || ['program', 'work', 'comprehensive'].includes(tdoc?.dtoj?.scratchTask || '');
}

function isScratchRoadmapModuleCourse(tdoc: any): boolean {
    const title = String(tdoc?.title || '');
    return !/理论|初赛|复赛|考试训练/i.test(title);
}

function matchesScratchTheoryCourse(title: string, stage: ScratchStageKey, cn: string): boolean {
    if (new RegExp(`GESP\\s*(?:Scratch\\s*)?(?:${stage}|${cn})级理论`, 'i').test(title)) return true;
    if (stage === '4' && /CIE.*素养赛.*初赛/i.test(title)) return true;
    return false;
}

function scratchEffectiveMark(tdoc: any): { direction: string, kind: string } {
    const raw = markOf(tdoc);
    const title = String(tdoc?.title || '').trim();
    const summary = courseScratchSummary(tdoc);
    let direction = raw.direction;
    if (!scratchLearningStages.includes(direction)) {
        if (summary.stages.length === 1) {
            direction = scratchStageSpecs[summary.stages[0]].shortTitle;
        }
    }
    let kind = raw.kind;
    if (!scratchCourseTopics.includes(kind)) {
        if (/GESP.*理论/i.test(title)) kind = 'GESP理论专项';
        else if (/GESP/i.test(title)) kind = 'GESP等考';
        else if (/素养赛/i.test(title)) kind = 'CIE全国素养赛';
        else if (/CIE/i.test(title)) kind = 'CIE等考';
        else if (summary.stages.length > 0 || isScratchRoadmapModuleCourse(tdoc)) kind = '模块专题';
    }
    return { direction, kind };
}

function effectiveCourseDoc(tdoc: any, language: TrainingLanguage) {
    if (language !== 'scratch') return tdoc;
    const mark = scratchEffectiveMark(tdoc);
    return { ...tdoc, dtoj: { ...(tdoc.dtoj || {}), direction: mark.direction, kind: mark.kind } };
}

function supportsGespRoadmap(language: TrainingLanguage): boolean {
    return language === 'cpp' || language === 'python';
}

function isPythonNonGespCourse(tdoc: any): boolean {
    const task = normalizePythonTask(tdoc?.dtoj?.pythonTask, tdoc);
    if (task === 'teach') return true;
    if (task === 'turtle') return false;
    return /海龟|Turtle/i.test(String(tdoc?.title || ''));
}

function pythonGesp1TurtleOrder(title: string): number {
    const raw = String(title || '').trim();
    const direct = (pythonGesp1TurtleChapters as readonly string[]).indexOf(raw);
    if (direct >= 0) return direct;
    const stripped = raw
        .replace(/^第[^章]+章\s*/, '')
        .replace(/^\d+[.、\s]+/, '')
        .trim();
    return (pythonGesp1TurtleChapters as readonly string[]).indexOf(stripped);
}

function courseGespSummaryFor(tdoc: any, language: TrainingLanguage) {
    if (!supportsGespRoadmap(language)) return { levels: [] as GespLevelKey[], badge: '' };
    if (language === 'python' && isPythonNonGespCourse(tdoc)) return { levels: [] as GespLevelKey[], badge: '' };
    return courseGespSummary(tdoc);
}

function isGespRoadmapProgrammingCourse(tdoc: any, language: TrainingLanguage): boolean {
    const title = String(tdoc?.title || '');
    if (language === 'cpp') return !/理论|初赛|复赛/.test(title);
    if (language === 'python') {
        if (isPythonNonGespCourse(tdoc)) return false;
        return !/理论|初赛|复赛|考试训练/i.test(title);
    }
    return false;
}

function matchesGespTheoryCourse(title: string, language: TrainingLanguage, lv: string, cn: string): boolean {
    if (language === 'cpp') return title.includes(`GESP${cn}级理论`);
    if (language === 'python') {
        return new RegExp(`GESP\\s*(?:Python\\s*)?(?:${lv}|${cn})级理论`, 'i').test(title);
    }
    return false;
}

function courseOf(tdoc: any) {
    const dag = tdoc.dag || [];
    const lessons = tdoc.dtoj?.lessons || [];
    const language = languageOf(tdoc);
    const mark = language === 'scratch' ? scratchEffectiveMark(tdoc) : markOf(tdoc);
    const intro = courseIntro(tdoc.title, tdoc);
    const pythonTask = language === 'python' ? normalizePythonTask(tdoc?.dtoj?.pythonTask, tdoc) : '';
    const gespEnabled = supportsGespRoadmap(language) && !(language === 'python' && isPythonNonGespCourse(tdoc));
    const gespSummary = gespEnabled ? courseGespSummary(tdoc) : { levels: [] as GespLevelKey[], badge: '' };
    const scratchSummary = language === 'scratch' ? courseScratchSummary(tdoc) : { stages: [] as ScratchStageKey[], stageLabel: '', badge: '', badges: [] as string[] };
    return {
        id: tdoc.docId.toHexString(),
        title: tdoc.title,
        language,
        pythonTask,
        pythonTaskLabel: pythonTaskLabel(pythonTask),
        directionLabel: language === 'python' ? '学习阶段' : (language === 'scratch' ? '成长阶段' : '学习方向'),
        kindLabel: language === 'python' ? '课程主题' : '课程类型',
        brief: language === 'python' && lessons.length && pythonTask === 'teach'
            ? `${intro ? `${intro} ` : ''}每课按“情境故事—老师示范—可视化实验—自己挑战”来学。`
            : intro,
        chapters: dag.length,
        problems: TrainingModel.getPids(dag).length,
        lessons: lessons.length,
        direction: mark.direction,
        kind: mark.kind,
        gespBadge: gespSummary.badge,
        gespLevels: gespSummary.levels,
        scratchBadge: scratchSummary.badge,
        scratchStages: scratchSummary.stages,
        preview: dag.slice(0, 2).map((node, index) => {
            const chLevel = gespEnabled ? chapterGespLevel(node.title || '') : '';
            return {
                n: String(index + 1).padStart(2, '0'),
                title: node.title || '',
                label: shortChapterTitle(node.title || ''),
                gespLevel: chLevel,
                gespLabel: chLevel ? gespShortLabel(chLevel) : '',
            };
        }),
    };
}

function cleanName(raw: string) {
    return raw.trim().replace(/\s+/g, ' ');
}

function namesOf(raw: unknown, fallback: string[]) {
    if (!Array.isArray(raw)) return [...fallback];
    const out: string[] = [];
    for (const item of raw) {
        const name = cleanName(String(item || ''));
        if (!name || name.length > 16 || out.includes(name)) continue;
        out.push(name);
        if (out.length >= 40) break;
    }
    return out;
}

function courseId(tdoc: any) {
    return tdoc.docId.toHexString();
}

function sortCourses(docs: any[], order: string[]) {
    const rank = new Map<string, number>();
    order.forEach((id, index) => {
        if (!rank.has(id)) rank.set(id, index);
    });
    return docs.slice().sort((a, b) => {
        const ia = rank.get(courseId(a));
        const ib = rank.get(courseId(b));
        const aKnown = ia != null;
        const bKnown = ib != null;
        if (aKnown && bKnown) return ia - ib;
        if (aKnown !== bKnown) return aKnown ? -1 : 1;
        const pin = (b.pin || 0) - (a.pin || 0);
        if (pin) return pin;
        return courseId(b).localeCompare(courseId(a));
    });
}

async function loadVocab(domainId: string, language: TrainingLanguage = 'cpp') {
    const ddoc = await DomainModel.get(domainId);
    const saved = (ddoc as any)?.dtojTraining;
    const order = Array.isArray(saved?.order)
        ? saved.order.map((id: unknown) => String(id || '')).filter((id: string) => /^[a-f0-9]{24}$/.test(id))
        : [];
    if (language === 'scratch') {
        return {
            directions: namesOf(saved?.scratchStageDirections, scratchLearningStages),
            kinds: namesOf(saved?.scratchTopicKinds, scratchCourseTopics),
            order,
        };
    }
    return {
        directions: language === 'python'
            ? namesOf(saved?.pythonDirections, pythonLearningStages)
            : namesOf(saved?.directions, directions),
        kinds: language === 'python'
            ? namesOf(saved?.pythonKinds, pythonCourseTopics)
            : namesOf(saved?.kinds, courseKinds),
        order,
    };
}

async function saveVocab(
    domainId: string, nextDirections: string[], nextKinds: string[], language: TrainingLanguage = 'cpp',
) {
    const ddoc = await DomainModel.get(domainId);
    const saved = (ddoc as any)?.dtojTraining || {};
    const directionKey = language === 'python'
        ? 'pythonDirections'
        : (language === 'scratch' ? 'scratchStageDirections' : 'directions');
    const kindKey = language === 'python'
        ? 'pythonKinds'
        : (language === 'scratch' ? 'scratchTopicKinds' : 'kinds');
    await DomainModel.edit(domainId, {
        dtojTraining: { ...saved, [directionKey]: nextDirections, [kindKey]: nextKinds },
    } as any);
}

async function clearMark(domainId: string, field: 'direction' | 'kind', name: string, language: TrainingLanguage) {
    const docs = await TrainingModel.getMulti(domainId, {}).toArray();
    for (const tdoc of docs) {
        if (languageOf(tdoc) !== language) continue;
        if (markOf(tdoc)[field] !== name) continue;
        const dtoj = { ...(tdoc.dtoj || {}), [field]: '' };
        // eslint-disable-next-line no-await-in-loop
        await TrainingModel.edit(domainId, tdoc.docId, { dtoj } as any);
    }
}

async function renameMark(
    domainId: string, field: 'direction' | 'kind', from: string, to: string, language: TrainingLanguage,
) {
    const docs = await TrainingModel.getMulti(domainId, {}).toArray();
    for (const tdoc of docs) {
        if (languageOf(tdoc) !== language) continue;
        const mark = markOf(tdoc);
        if (mark[field] !== from) continue;
        const dtoj = {
            ...(tdoc.dtoj || {}),
            direction: field === 'direction' ? to : (tdoc.dtoj?.direction ?? mark.direction),
            kind: field === 'kind' ? to : (tdoc.dtoj?.kind ?? mark.kind),
        };
        // eslint-disable-next-line no-await-in-loop
        await TrainingModel.edit(domainId, tdoc.docId, { dtoj } as any);
    }
}

function tally(docs: any[], dirs: string[], kinds: string[], fallback = '其他', kindFallback = '') {
    const direction: Record<string, number> = {};
    const kind: Record<string, number> = {};
    for (const name of dirs) direction[name] = 0;
    direction[fallback] = 0;
    for (const name of kinds) kind[name] = 0;
    if (kindFallback) kind[kindFallback] = 0;
    for (const tdoc of docs) {
        const mark = markOf(tdoc);
        const dir = directionBucket(mark.direction, dirs, fallback);
        if (direction[dir] != null) direction[dir] += 1;
        const courseKind = kindFallback
            ? (kinds.includes(mark.kind) ? mark.kind : kindFallback)
            : mark.kind;
        if (courseKind && kind[courseKind] != null) kind[courseKind] += 1;
    }
    return { total: docs.length, direction, kind };
}

async function buildPlan(
    domainId: string, rows: { title: string, note: string, pids: string }[], allowEmptyPids = false,
) {
    const filled = rows.filter((row) => row.title.trim() || row.note.trim() || row.pids.trim());
    if (!filled.length) return { error: allowEmptyPids ? '至少写一章。' : '至少写一章，并填上题号。' };
    const dag = [];
    const notes: Record<string, string> = {};
    const missing = [];
    for (let i = 0; i < filled.length; i++) {
        const title = filled[i].title.trim();
        const tokens = filled[i].pids.split(/[\s,，]+/).filter(Boolean);
        if (!title) return { error: `第 ${i + 1} 章还没有标题。` };
        if (!tokens.length && !allowEmptyPids) return { error: `第 ${i + 1} 章还没有题号。` };
        const pids = [];
        for (const token of tokens) {
            // eslint-disable-next-line no-await-in-loop
            const pdoc = await ProblemModel.get(domainId, token);
            if (!pdoc) missing.push(token);
            else if (!pids.includes(pdoc.docId)) pids.push(pdoc.docId);
        }
        if (missing.length) return { error: `题库里没有这些题号：${Array.from(new Set(missing)).join('、')}` };
        const id = i + 1;
        dag.push({ _id: id, title, requireNids: [], pids });
        const note = filled[i].note.trim();
        if (note) notes[String(id)] = note;
    }
    return { dag, notes };
}

async function learningOf(domainId: string, user: any, language: TrainingLanguage) {
    if (!user.hasPriv(PRIV.PRIV_USER_PROFILE)) return [];
    const statuses = await TrainingModel.getMultiStatus(domainId, { uid: user._id, enroll: 1 }).limit(40).toArray();
    if (!statuses.length) return [];
    statuses.sort((a, b) => b._id.toString().localeCompare(a._id.toString()));
    const docs = await TrainingModel.getMulti(domainId, { docId: { $in: statuses.map((item) => item.docId) } }).toArray();
    const byId = new Map(docs.map((tdoc) => [tdoc.docId.toHexString(), tdoc]));
    const rows = [];
    for (const status of statuses) {
        const tdoc = byId.get(status.docId.toHexString());
        if (!tdoc) continue;
        if (languageOf(tdoc) !== language) continue;
        const lessons = tdoc.dtoj?.lessons || [];
        const lessonDoneSet = new Set(status.doneLessonIds || []);
        const pids = TrainingModel.getPids(tdoc.dag || []);
        const doneSet = new Set((status.donePids || []).map((pid: number) => +pid));
        const done = pids.filter((pid) => doneSet.has(+pid)).length;
        const progress = lessons.length
            ? Math.round((100 * lessons.filter((lesson: any) => lessonDoneSet.has(lesson.id)).length) / lessons.length)
            : (pids.length ? Math.round((100 * done) / pids.length) : 0);
        if (lessons.length && progress >= 100) continue;
        if (!lessons.length && pids.length && done >= pids.length) continue;
        rows.push({ ...courseOf(tdoc), learning: true, progress });
    }
    return rows;
}

class DtojTrainingHandler extends DtojDataHandler {
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('gesp', Types.String, true)
    async get(domainId: string, page = 1, q = '', gesp = '') {
        if (this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) {
            const allowedTracks = await getAllowedSubjectTracks(domainId, this.user);
            if (allowedTracks.length && !canAccessSubjectTrack(allowedTracks, 'cpp')) {
                const targetTrack = firstAllowedSubjectTrack(allowedTracks);
                if (targetTrack && targetTrack !== 'cpp') {
                    const rawView = String(this.request.query?.view || '').trim();
                    const redirectQuery = rawView ? { view: rawView } : undefined;
                    this.response.redirect = this.url(subjectTrackTrainingRoute(targetTrack), redirectQuery ? { query: redirectQuery } : undefined);
                    return;
                }
            }
        }
        await this.renderLanguage(domainId, page, q, 'cpp', '', gesp);
    }

    protected async renderLanguage(
        domainId: string, page: number, q: string, language: TrainingLanguage, curriculumNotice = '', gesp = '',
    ) {
        const loggedInUser = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        const allowedTracks: SubjectTrack[] = loggedInUser
            ? await getAllowedSubjectTracks(domainId, this.user)
            : ['cpp', 'python', 'scratch'];
        if (loggedInUser && !allowedTracks.length) {
            this.view('dtoj_training', {
                pageName: 'dtoj_training',
                noTrackAccess: true,
                allowedTracks: [],
                language,
                trainingTitle: '训练计划',
                trainingDescription: '当前账号暂未开通学科权限。',
                cppTrainingUrl: this.url('training_main'),
                pythonTrainingUrl: this.url('dtoj_training_python'),
                scratchTrainingUrl: this.url('dtoj_scratch_training'),
                courses: [],
                hot: [],
                learning: [],
                directions: [],
                kinds: [],
                gespFacets: [],
                gespRoadmap: [],
                scratchRoadmap: [],
                counts: { direction: {}, kind: {}, all: 0 },
                page: 1,
                pages: 1,
                shown: 0,
                qs: '',
            });
            return;
        }
        if (loggedInUser && !canAccessSubjectTrack(allowedTracks, language)) {
            throw new ForbiddenError(`你暂未开通「${SUBJECT_TRACK_LABELS[language]}」学科权限，请联系老师或管理员分配。`);
        }
        if (language === 'scratch') await ensureScratchCourses(domainId);
        const vocab = await loadVocab(domainId, language);
        const unclassifiedLabel = language === 'python' || language === 'scratch' ? '未分类' : '其他';
        const unclassifiedKindLabel = language === 'python' || language === 'scratch' ? '未分类' : '';
        const availableDirections = Array.from(new Set([...vocab.directions, unclassifiedLabel]));
        const availableKinds = unclassifiedKindLabel
            ? Array.from(new Set([...vocab.kinds, unclassifiedKindLabel]))
            : vocab.kinds;
        const direction = pick(queryOf(this, 'direction'), availableDirections, '');
        const kind = pick(queryOf(this, 'kind'), availableKinds, '');
        const langGespFilterKeys: GespLevelKey[] = language === 'python'
            ? ['1', '2', '3', '4']
            : gespFilterKeys;
        const activeGesp = supportsGespRoadmap(language) ? pick(gesp || queryOf(this, 'gesp'), langGespFilterKeys, '') : '';
        const query: any = {};
        if (q) query.title = { $regex: new RegExp(escapeRegExp(q), 'i') };
        await this.ctx.parallel('training/list', query, this);
        const allCourses = sortCourses(await TrainingModel.getMulti(domainId, {}).toArray(), vocab.order);
        const languageCourses = allCourses.filter((tdoc) => {
            if (languageOf(tdoc) !== language) return false;
            if (language === 'scratch' && isHiddenLegacyScratchShellCourse(tdoc)) return false;
            return true;
        });
        const searched = languageCourses.filter((tdoc) => !q || new RegExp(escapeRegExp(q), 'i').test(tdoc.title || ''));
        const hotDocs = searched.filter((tdoc) => tdoc.pin > 0);
        const loggedIn = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        const learning = await learningOf(domainId, this.user, language);
        const languageProblemIds = new Set<number>(languageCourses.flatMap((tdoc) =>
            TrainingModel.getPids(tdoc.dag || []).map((pid) => +pid)));
        const lastProblem = await lastUnfinishedProblem(
            domainId, this.user, this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id,
            languageProblemIds,
        );
        const counts = tally(
            searched.map((tdoc) => effectiveCourseDoc(tdoc, language)),
            vocab.directions,
            vocab.kinds,
            unclassifiedLabel,
            unclassifiedKindLabel,
        );
        const gespSummaryById = new Map<string, ReturnType<typeof courseGespSummary>>();
        let gespFacets: Array<{ key: GespLevelKey, label: string, shortLabel: string, count: number }> = [];
        let gespRoadmap: Array<{
            level: string,
            cn: string,
            label: string,
            chapters: Array<{
                courseId: string,
                courseTitle: string,
                chapterIndex: number,
                chapterTitle: string,
                total: number,
                done: number,
                progress: number | null,
                gespRealCount: number,
                isHotspot: boolean,
                hotspots: ChapterHotspotRow[],
                url: string,
            }>,
            theoryCourses: Array<{
                id: string,
                title: string,
                kind: string,
                problems: number,
                url: string,
            }>,
            totalProblems: number,
            doneProblems: number,
            progress: number | null,
        }> = [];
        if (supportsGespRoadmap(language)) {
            const facetCounts: Record<string, number> = {};
            for (const key of langGespFilterKeys) facetCounts[key] = 0;
            for (const tdoc of searched) {
                const summary = courseGespSummaryFor(tdoc, language);
                gespSummaryById.set(courseId(tdoc), summary);
                for (const lv of summary.levels) {
                    if (facetCounts[lv] != null) facetCounts[lv] += 1;
                }
            }
            gespFacets = langGespFilterKeys.map((key) => ({
                key,
                label: gespLevelLabel(key),
                shortLabel: gespShortLabel(key),
                count: facetCounts[key] || 0,
            }));

            const roadmapLevels = language === 'python'
                ? (['1', '2', '3', '4'] as const)
                : (['1', '2', '3', '4', '5', '6', '7', '8'] as const);
            const roadmapChaptersByLevel = new Map<string, Array<{
                courseId: string,
                courseTitle: string,
                chapterIndex: number,
                chapterTitle: string,
                pids: number[],
                url: string,
            }>>();
            const roadmapTheoryByLevel = new Map<string, Array<{
                id: string,
                title: string,
                kind: string,
                problems: number,
                url: string,
            }>>();
            for (const lv of roadmapLevels) {
                roadmapChaptersByLevel.set(lv, []);
                roadmapTheoryByLevel.set(lv, []);
            }
            const allRoadmapPids = new Set<number>();
            for (const tdoc of languageCourses) {
                const title = String(tdoc.title || '');
                const cid = courseId(tdoc);
                if (isGespRoadmapProgrammingCourse(tdoc, language)) {
                    const dag = tdoc.dag || [];
                    for (let i = 0; i < dag.length; i++) {
                        const node = dag[i];
                        const pids = (node.pids || []).map((pid: any) => +pid).filter((pid: number) => Number.isSafeInteger(pid) && pid > 0);
                        if (!pids.length) continue;
                        const lv = chapterGespLevel(node.title || '');
                        if (!lv || lv === 'adv') continue;
                        const bucket = roadmapChaptersByLevel.get(lv);
                        if (!bucket) continue;
                        for (const pid of pids) allRoadmapPids.add(pid);
                        bucket.push({
                            courseId: cid,
                            courseTitle: title,
                            chapterIndex: i + 1,
                            chapterTitle: node.title || '',
                            pids,
                            url: `${this.url('dtoj_training_detail', { tid: tdoc.docId, query: { part: '练习', gesp: lv } })}#chapter-${i + 1}`,
                        });
                    }
                }
                for (const lv of roadmapLevels) {
                    const cn = gespLevelCnMap[lv];
                    if (matchesGespTheoryCourse(title, language, lv, cn)) {
                        roadmapTheoryByLevel.get(lv)!.push({
                            id: cid,
                            title,
                            kind: markOf(tdoc).kind,
                            problems: TrainingModel.getPids(tdoc.dag || []).length,
                            url: this.url('dtoj_training_detail', { tid: tdoc.docId }),
                        });
                    }
                }
            }
            const acPidSet = new Set<number>();
            const officialExamKeyByPid = new Map<number, string>();
            if (allRoadmapPids.size) {
                const pidArray = Array.from(allRoadmapPids);
                const [statusRows, realRows] = await Promise.all([
                    loggedIn
                        ? ProblemModel.getMultiStatus(domainId, {
                            uid: this.user._id,
                            docId: { $in: pidArray },
                        }).project({ docId: 1, status: 1 }).toArray()
                        : Promise.resolve([]),
                    ProblemModel.getMulti(domainId, {
                        docId: { $in: pidArray },
                        tag: '官方真题',
                    }).project({ docId: 1, tag: 1 }).toArray(),
                ]);
                for (const row of statusRows) {
                    if (row.status === STATUS.STATUS_ACCEPTED) acPidSet.add(+row.docId);
                }
                for (const row of realRows) {
                    const tags = Array.isArray(row.tag) ? row.tag : [];
                    if (tags.some((t: string) => objectiveTheoryProblemTags.has(String(t || '').trim()))) continue;
                    const examKey = classifyOfficialExamKey(tags);
                    if (examKey) {
                        officialExamKeyByPid.set(+row.docId, examKey);
                    }
                }
            }
            gespRoadmap = roadmapLevels.map((lv) => {
                const cn = gespLevelCnMap[lv];
                const rawChapters = (roadmapChaptersByLevel.get(lv) || []).slice();
                if (language === 'python' && lv === '1') {
                    rawChapters.sort((a, b) => {
                        const oa = pythonGesp1TurtleOrder(a.chapterTitle);
                        const ob = pythonGesp1TurtleOrder(b.chapterTitle);
                        const aTurtle = oa >= 0;
                        const bTurtle = ob >= 0;
                        if (aTurtle !== bTurtle) return aTurtle ? 1 : -1;
                        if (aTurtle && bTurtle) return oa - ob;
                        return 0;
                    });
                }
                const chapters = rawChapters.map((ch) => {
                    const total = ch.pids.length;
                    const done = loggedIn ? ch.pids.filter((pid) => acPidSet.has(pid)).length : 0;
                    const progress = loggedIn && total > 0 ? Math.round((100 * done) / total) : null;
                    const counts: Record<string, number> = {};
                    for (const pid of ch.pids) {
                        const key = officialExamKeyByPid.get(pid);
                        if (key) {
                            counts[key] = (counts[key] || 0) + 1;
                        }
                    }
                    let hotspots = buildChapterHotspots(counts);
                    if (!officialExamKeyByPid.size && isGespHotspotChapter(ch.chapterTitle)) {
                        hotspots = [{
                            key: 'GESP',
                            label: 'GESP热点',
                            count: 0,
                            flames: 3,
                            tone: 'gesp',
                        }];
                    }
                    const gespRealCount = counts['GESP'] || 0;
                    const isHotspot = hotspots.length > 0;
                    return {
                        courseId: ch.courseId,
                        courseTitle: ch.courseTitle,
                        chapterIndex: ch.chapterIndex,
                        chapterTitle: ch.chapterTitle,
                        total,
                        done,
                        progress,
                        gespRealCount,
                        isHotspot,
                        hotspots,
                        url: ch.url,
                    };
                });
                const theoryCourses = (roadmapTheoryByLevel.get(lv) || []).slice().sort((a, b) => {
                    const rank = (t: string) => (t.includes('理论专项') ? 0 : (t.includes('理论训练') ? 1 : 2));
                    return rank(a.title) - rank(b.title);
                });
                const totalProblems = chapters.reduce((sum, ch) => sum + ch.total, 0);
                const doneProblems = chapters.reduce((sum, ch) => sum + ch.done, 0);
                const progress = loggedIn && totalProblems > 0 ? Math.round((100 * doneProblems) / totalProblems) : null;
                return {
                    level: lv,
                    cn,
                    label: `GESP${cn}级`,
                    chapters,
                    theoryCourses,
                    totalProblems,
                    doneProblems,
                    progress,
                };
            });
        }
        let scratchRoadmap: Array<{
            stage: ScratchStageKey,
            title: string,
            shortTitle: string,
            subtitle: string,
            badges: string[],
            chapters: Array<{
                courseId: string,
                courseTitle: string,
                chapterIndex: number,
                chapterTitle: string,
                total: number,
                done: number,
                progress: number | null,
                isHotspot: boolean,
                hotspots: ChapterHotspotRow[],
                url: string,
            }>,
            theoryCourses: Array<{
                id: string,
                title: string,
                kind: string,
                problems: number,
                url: string,
            }>,
            totalProblems: number,
            doneProblems: number,
            progress: number | null,
        }> = [];
        if (language === 'scratch') {
            const roadmapChaptersByStage = new Map<ScratchStageKey, Array<{
                courseId: string,
                courseTitle: string,
                chapterIndex: number,
                chapterTitle: string,
                pids: number[],
                url: string,
            }>>();
            const roadmapTheoryByStage = new Map<ScratchStageKey, Array<{
                id: string,
                title: string,
                kind: string,
                problems: number,
                url: string,
            }>>();
            for (const st of scratchStageKeys) {
                roadmapChaptersByStage.set(st, []);
                roadmapTheoryByStage.set(st, []);
            }
            const allScratchRoadmapPids = new Set<number>();
            for (const tdoc of languageCourses) {
                const title = String(tdoc.title || '');
                const cid = courseId(tdoc);
                if (isScratchRoadmapModuleCourse(tdoc)) {
                    const dag = tdoc.dag || [];
                    for (let i = 0; i < dag.length; i++) {
                        const node = dag[i];
                        const pids = (node.pids || []).map((pid: any) => +pid).filter((pid: number) => Number.isSafeInteger(pid) && pid > 0);
                        if (!pids.length) continue;
                        const st = chapterScratchStage(node.title || '');
                        if (!st) continue;
                        const bucket = roadmapChaptersByStage.get(st);
                        if (!bucket) continue;
                        for (const pid of pids) allScratchRoadmapPids.add(pid);
                        bucket.push({
                            courseId: cid,
                            courseTitle: title,
                            chapterIndex: i + 1,
                            chapterTitle: node.title || '',
                            pids,
                            url: `${this.url('dtoj_training_detail', { tid: tdoc.docId, query: { part: '练习' } })}#chapter-${i + 1}`,
                        });
                    }
                }
                for (const st of scratchStageKeys) {
                    const cn = gespLevelCnMap[st];
                    if (matchesScratchTheoryCourse(title, st, cn)) {
                        roadmapTheoryByStage.get(st)!.push({
                            id: cid,
                            title,
                            kind: scratchEffectiveMark(tdoc).kind,
                            problems: TrainingModel.getPids(tdoc.dag || []).length,
                            url: this.url('dtoj_training_detail', { tid: tdoc.docId }),
                        });
                    }
                }
            }
            const acPidSet = new Set<number>();
            const officialExamKeyByPid = new Map<number, string>();
            if (allScratchRoadmapPids.size) {
                const pidArray = Array.from(allScratchRoadmapPids);
                const [statusRows, realRows] = await Promise.all([
                    loggedIn
                        ? ProblemModel.getMultiStatus(domainId, {
                            uid: this.user._id,
                            docId: { $in: pidArray },
                        }).project({ docId: 1, status: 1 }).toArray()
                        : Promise.resolve([]),
                    ProblemModel.getMulti(domainId, {
                        docId: { $in: pidArray },
                        tag: '官方真题',
                    }).project({ docId: 1, tag: 1 }).toArray(),
                ]);
                for (const row of statusRows) {
                    if (row.status === STATUS.STATUS_ACCEPTED) acPidSet.add(+row.docId);
                }
                for (const row of realRows) {
                    const tags = Array.isArray(row.tag) ? row.tag : [];
                    if (tags.some((t: string) => objectiveTheoryProblemTags.has(String(t || '').trim()))) continue;
                    const examKey = classifyOfficialExamKey(tags);
                    if (examKey) {
                        officialExamKeyByPid.set(+row.docId, examKey);
                    }
                }
            }
            scratchRoadmap = scratchStageKeys.map((st) => {
                const spec = scratchStageSpecs[st];
                const rawChapters = roadmapChaptersByStage.get(st) || [];
                const chapters = rawChapters.map((ch) => {
                    const total = ch.pids.length;
                    const done = loggedIn ? ch.pids.filter((pid) => acPidSet.has(pid)).length : 0;
                    const progress = loggedIn && total > 0 ? Math.round((100 * done) / total) : null;
                    const countsByExam: Record<string, number> = {};
                    for (const pid of ch.pids) {
                        const key = officialExamKeyByPid.get(pid);
                        if (key) {
                            countsByExam[key] = (countsByExam[key] || 0) + 1;
                        }
                    }
                    const hotspots = buildChapterHotspots(countsByExam);
                    return {
                        courseId: ch.courseId,
                        courseTitle: ch.courseTitle,
                        chapterIndex: ch.chapterIndex,
                        chapterTitle: ch.chapterTitle,
                        total,
                        done,
                        progress,
                        isHotspot: hotspots.length > 0,
                        hotspots,
                        url: ch.url,
                    };
                });
                const theoryCourses = (roadmapTheoryByStage.get(st) || []).slice().sort((a, b) => {
                    const rank = (t: string) => (t.includes('理论专项') ? 0 : (t.includes('初赛') ? 1 : 2));
                    return rank(a.title) - rank(b.title);
                });
                const totalProblems = chapters.reduce((sum, ch) => sum + ch.total, 0);
                const doneProblems = chapters.reduce((sum, ch) => sum + ch.done, 0);
                const progress = loggedIn && totalProblems > 0 ? Math.round((100 * doneProblems) / totalProblems) : null;
                return {
                    stage: st,
                    title: spec.title,
                    shortTitle: spec.shortTitle,
                    subtitle: spec.subtitle,
                    badges: spec.badges,
                    chapters,
                    theoryCourses,
                    totalProblems,
                    doneProblems,
                    progress,
                };
            });
        }
        const matched = searched.filter((tdoc) => {
            if (!listed(
                effectiveCourseDoc(tdoc, language),
                direction,
                kind,
                vocab.directions,
                unclassifiedLabel,
                vocab.kinds,
                unclassifiedKindLabel,
            )) {
                return false;
            }
            if (activeGesp) {
                const summary = gespSummaryById.get(courseId(tdoc)) || courseGespSummaryFor(tdoc, language);
                return summary.levels.includes(activeGesp as GespLevelKey);
            }
            return true;
        });
        const pageSize = 12;
        const pages = matched.length ? Math.floor((matched.length + pageSize - 1) / pageSize) : 0;
        const tdocs = matched.slice((page - 1) * pageSize, page * pageSize);
        const courses = tdocs.map((tdoc) => {
            const base = courseOf(tdoc);
            if (language === 'scratch' && !isScratchProblemCourse(tdoc)) {
                return { ...base, gespFocusMode: false, href: this.url('dtoj_scratch_course', { tid: tdoc.docId }) };
            }
            if (supportsGespRoadmap(language) && activeGesp) {
                const activeChapters = (tdoc.dag || [])
                    .map((node: any, index: number) => ({ node, index }))
                    .filter(({ node }: { node: any }) => (node.pids || []).length > 0);
                const matchedChapters = activeChapters.filter(
                    ({ node }: { node: any }) => chapterGespLevel(node.title || '') === activeGesp,
                );
                if (matchedChapters.length > 0 && matchedChapters.length < activeChapters.length) {
                    const focusPids = new Set<number>();
                    for (const { node } of matchedChapters) {
                        for (const pid of node.pids || []) focusPids.add(+pid);
                    }
                    return {
                        ...base,
                        gespFocusMode: true,
                        gespFocusBadge: `含 ${gespLevelLabel(activeGesp)}`,
                        gespFocusChapters: matchedChapters.length,
                        gespFocusProblems: focusPids.size,
                        preview: matchedChapters.slice(0, 3).map(({ node, index }: { node: any, index: number }) => ({
                            n: String(index + 1).padStart(2, '0'),
                            title: node.title || '',
                            label: shortChapterTitle(node.title || ''),
                            gespLevel: activeGesp,
                            gespLabel: gespShortLabel(activeGesp),
                        })),
                        href: `${this.url('dtoj_training_detail', { tid: courseId(tdoc) })}?part=练习&gesp=${activeGesp}`,
                    };
                }
            }
            return { ...base, gespFocusMode: false };
        });
        const activeScratchStage = scratchStageKeys.find(
            (st) => scratchStageSpecs[st].shortTitle === direction,
        ) || '1';
        const rawQuery = (this.request.query || {}) as Record<string, unknown>;
        const rawView = String(rawQuery.view || '').trim().toLowerCase();
        const hasClassQuery = Boolean(
            rawQuery.classQ || rawQuery.classGroup || rawQuery.classTeacher || rawQuery.classFrom || rawQuery.classTo,
        );
        const hasHomeworkQuery = Boolean(
            rawQuery.homeworkQ || rawQuery.homeworkStatus || rawQuery.homeworkStatusSet
            || rawQuery.group || rawQuery.teacher || rawQuery.from || rawQuery.to,
        );
        const trainingView: 'roadmap' | 'courses' | 'classroom' | 'homework' = (
            rawView === 'roadmap' || rawView === 'courses' || rawView === 'classroom' || rawView === 'homework'
        )
            ? rawView
            : (hasClassQuery ? 'classroom' : (hasHomeworkQuery ? 'homework' : 'courses'));
        const needsHomeworkData = trainingView === 'classroom' || trainingView === 'homework';
        const trainingHomework = needsHomeworkData
            ? await loadTrainingHomework(this, domainId, language)
            : null;
        const appendView = (baseUrl: string) => `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}view=${trainingView}`;
        const langLabel = language === 'python' ? 'Python' : (language === 'scratch' ? 'Scratch' : 'C++');
        const viewHeadingMap = {
            roadmap: {
                title: `${langLabel} 学习路线`,
                desc: language === 'python'
                    ? '按 GESP 1~4 级考纲梳理核心编程章节与配套理论训练，点击直达对应课程章节。'
                    : (language === 'scratch'
                        ? '按 4 阶段能力成长阶梯串联图形化模块、GESP/CIE 考级与素养赛高频真题。'
                        : '按 2026 CCF GESP 1~8 级考纲串联跨课核心章节与配套理论训练，循序渐进备考。'),
            },
            courses: {
                title: `${langLabel} 学习课程`,
                desc: language === 'python'
                    ? '像上课一样边学边练：阅读讲义、操作可视化实验并完成对应挑战。'
                    : (language === 'scratch'
                        ? '按成长阶段和课程类型筛选图形化模块专题、等考与竞赛课程。'
                        : '选择一门 C++ 课程，阅读讲义并完成对应练习，按专题稳步进阶。'),
            },
            classroom: {
                title: `${langLabel} 课堂练习`,
                desc: '查看本周及历史课堂同步练习题单，紧跟老师课堂节奏当堂消化。',
            },
            homework: {
                title: `${langLabel} 课后作业`,
                desc: '集中查看待认领与进行中的课后作业，按截止时间有序完成并提交复盘。',
            },
        } as const;
        this.view('dtoj_training', {
            pageName: language === 'python'
                ? 'dtoj_training_python'
                : (language === 'scratch' ? 'dtoj_training_scratch' : 'dtoj_training'),
            language,
            trainingView,
            trainingHomework,
            loggedIn,
            trainingTitle: viewHeadingMap[trainingView].title,
            trainingDescription: viewHeadingMap[trainingView].desc,
            boardDescription: language === 'python'
                ? '按学习阶段和课程主题筛选，找到适合自己的 Python 课程。'
                : (language === 'scratch'
                    ? '按成长阶段和课程类型筛选图形化模块专题、等考与竞赛课程。'
                    : '按竞赛方向选择课程，用专题学习与阶段练习巩固。'),
            directionLabel: language === 'python' ? '学习阶段' : (language === 'scratch' ? '成长阶段' : '学习方向'),
            kindLabel: language === 'python' ? '课程主题' : '课程类型',
            directionAllLabel: language === 'python' || language === 'scratch' ? '全部阶段' : '全部课程',
            kindAllLabel: language === 'python' ? '全部主题' : '全部类型',
            unclassifiedLabel,
            trainingRoute: language === 'python'
                ? 'dtoj_training_python'
                : (language === 'scratch' ? 'dtoj_scratch_training' : 'training_main'),
            cppTrainingUrl: appendView(this.url('training_main')),
            pythonTrainingUrl: appendView(this.url('dtoj_training_python')),
            scratchTrainingUrl: appendView(this.url('dtoj_scratch_training')),
            allowedTracks,
            noTrackAccess: false,
            newTrainingUrl: this.url('dtoj_training_create', { query: { language } }),
            directions: vocab.directions,
            kinds: vocab.kinds,
            direction,
            kind,
            gesp: activeGesp,
            gespFacets,
            gespRoadmap,
            activeRoadmapLevel: (language === 'python' ? /^[1-4]$/ : /^[1-8]$/).test(activeGesp) ? activeGesp : '1',
            scratchRoadmap,
            activeScratchStage,
            canReview: language === 'scratch' && this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            reviewUrl: language === 'scratch' ? this.url('dtoj_scratch_review') : '',
            q,
            hot: hotDocs.map(courseOf),
            learning,
            lastProblem,
            courses,
            page,
            pages,
            qs: queryString({ q, direction, kind, gesp: activeGesp }),
            counts,
            shown: matched.length,
            canCreate: this.user.hasPerm(PERM.PERM_CREATE_TRAINING),
            canSort: this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            canSeedCurriculum: (language === 'python' || language === 'scratch') && this.user.hasPerm(PERM.PERM_EDIT_TRAINING),
            pythonCurriculumUrl: this.url('dtoj_training_python'),
            curriculumNotice: language === 'python'
                ? (curriculumNotice === 'created' ? 'Python 课程计划已补齐。' : (curriculumNotice === 'exists' ? '4 门课程计划已存在，没有重复创建。' : ''))
                : (language === 'scratch'
                    ? (curriculumNotice === 'created' ? 'Scratch 课程计划已补齐。' : (curriculumNotice === 'exists' ? 'Scratch 课程计划已存在，没有重复创建。' : ''))
                    : ''),
        });
    }

    @param('ids', Types.ArrayOf(Types.String))
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('gesp', Types.String, true)
    async postReorder(domainId: string, ids: string[] = [], page = 1, q = '', direction = '', kind = '', gesp = '') {
        await this.reorderLanguage(domainId, ids, page, q, direction, kind, 'cpp', gesp);
    }

    protected async reorderLanguage(
        domainId: string, ids: string[], page: number, q: string, direction: string, kind: string,
        language: TrainingLanguage, gesp = '',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await assertSubjectTrackAccess(domainId, this.user, language);
        const vocab = await loadVocab(domainId, language);
        const unclassifiedLabel = language === 'python' || language === 'scratch' ? '未分类' : '其他';
        const unclassifiedKindLabel = language === 'python' || language === 'scratch' ? '未分类' : '';
        const availableKinds = unclassifiedKindLabel
            ? Array.from(new Set([...vocab.kinds, unclassifiedKindLabel]))
            : vocab.kinds;
        direction = pick(direction, Array.from(new Set([...vocab.directions, unclassifiedLabel])), '');
        kind = pick(kind, availableKinds, '');
        const activeGesp = supportsGespRoadmap(language) ? pick(gesp, gespFilterKeys, '') : '';
        const query: any = {};
        if (q) query.title = { $regex: new RegExp(escapeRegExp(q), 'i') };
        await this.ctx.parallel('training/list', query, this);
        const allCourses = sortCourses(await TrainingModel.getMulti(domainId, query).toArray(), vocab.order);
        const titleRegex = q ? new RegExp(escapeRegExp(q), 'i') : null;
        const catalog = allCourses.filter((tdoc) => languageOf(tdoc) === language
            && !(language === 'scratch' && isHiddenLegacyScratchShellCourse(tdoc))
            && (!titleRegex || titleRegex.test(String(tdoc.title || ''))));
        const matched = catalog.filter((tdoc) => {
            if (!listed(
                effectiveCourseDoc(tdoc, language),
                direction,
                kind,
                vocab.directions,
                unclassifiedLabel,
                vocab.kinds,
                unclassifiedKindLabel,
            )) {
                return false;
            }
            if (activeGesp) return courseGespSummaryFor(tdoc, language).levels.includes(activeGesp as GespLevelKey);
            return true;
        });
        const pageSize = 12;
        const start = (page - 1) * pageSize;
        const windowIds = matched.slice(start, start + pageSize).map(courseId);
        const posted = ids.map((id) => String(id || ''));
        const same = posted.length === windowIds.length
            && new Set(posted).size === posted.length
            && posted.every((id) => windowIds.includes(id));
        if (!same) {
            this.response.status = 400;
            this.response.body = { error: '顺序不对' };
            this.response.template = '';
            return;
        }
        const visible = new Set(matched.map(courseId));
        const nextVisible = matched.map(courseId);
        posted.forEach((id, index) => { nextVisible[start + index] = id; });
        const queue = nextVisible.slice();
        const next = allCourses.map((tdoc) => (visible.has(courseId(tdoc)) ? queue.shift() : courseId(tdoc)));
        while (queue.length) next.push(queue.shift());
        const ddoc = await DomainModel.get(domainId);
        const saved = (ddoc as any)?.dtojTraining || {};
        await DomainModel.edit(domainId, { dtojTraining: { ...saved, order: next } } as any);
        this.response.body = { ok: true };
        this.response.template = '';
    }

    @param('names', Types.ArrayOf(Types.String))
    @param('field', Types.String)
    async postReorderTags(domainId: string, names: string[] = [], field = '') {
        await this.reorderTags(domainId, names, field, 'cpp');
    }

    protected async reorderTags(
        domainId: string, names: string[], field: string, language: TrainingLanguage = 'cpp',
    ) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await assertSubjectTrackAccess(domainId, this.user, language);
        const key = field === 'direction' || field === 'kind' ? field : '';
        if (!key) {
            this.response.status = 400;
            this.response.body = { error: '顺序不对' };
            this.response.template = '';
            return;
        }
        const vocab = await loadVocab(domainId, language);
        const current = key === 'kind' ? vocab.kinds : vocab.directions;
        const posted = names.map((name) => String(name || '').trim());
        const same = posted.length === current.length
            && new Set(posted).size === posted.length
            && posted.every((name) => current.includes(name));
        if (!same) {
            this.response.status = 400;
            this.response.body = { error: '顺序不对' };
            this.response.template = '';
            return;
        }
        await saveVocab(
            domainId,
            key === 'direction' ? posted : vocab.directions,
            key === 'kind' ? posted : vocab.kinds,
            language,
        );
        this.response.body = { ok: true };
        this.response.template = '';
    }
}

class DtojPythonTrainingHandler extends DtojTrainingHandler {
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('curriculum', Types.String, true)
    @param('gesp', Types.String, true)
    async get(domainId: string, page = 1, q = '', curriculum = '', gesp = '') {
        await this.renderLanguage(domainId, page, q, 'python', curriculum, gesp);
    }

    @param('ids', Types.ArrayOf(Types.String))
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('gesp', Types.String, true)
    async postReorder(domainId: string, ids: string[] = [], page = 1, q = '', direction = '', kind = '', gesp = '') {
        await this.reorderLanguage(domainId, ids, page, q, direction, kind, 'python', gesp);
    }

    @param('names', Types.ArrayOf(Types.String))
    @param('field', Types.String)
    async postReorderTags(domainId: string, names: string[] = [], field = '') {
        await this.reorderTags(domainId, names, field, 'python');
    }

    async postCreateCurriculum() {
        const domainId = this.domain._id;
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await assertSubjectTrackAccess(domainId, this.user, 'python');
        const definitions = buildPythonCurriculum();
        const existing = await TrainingModel.getMulti(domainId, {
            'dtoj.curriculumKey': { $in: definitions.map((item) => item.key) },
        } as any).toArray();
        const existingKeys = new Set(existing.map((tdoc: any) => tdoc.dtoj?.curriculumKey));
        const created: string[] = [];
        for (const definition of definitions) {
            if (existingKeys.has(definition.key)) continue;
            // 只新增缺失课程；不覆盖教师已有的课程、题目或学员进度。
            // eslint-disable-next-line no-await-in-loop
            const tid = await TrainingModel.add(
                domainId,
                definition.title,
                definition.summary,
                this.user._id,
                definition.dag,
                definition.summary,
                0,
            );
            // eslint-disable-next-line no-await-in-loop
            await TrainingModel.edit(domainId, tid, {
                dtoj: {
                    language: 'python',
                    direction: definition.direction,
                    kind: definition.kind,
                    pythonTask: definition.pythonTask || (definition.lessons.length ? 'teach' : ''),
                    curriculumKey: definition.key,
                    lessons: definition.lessons,
                    notes: definition.notes,
                },
            } as any);
            created.push(tid.toHexString());
        }
        this.response.redirect = this.url('dtoj_training_python', {
            query: { curriculum: created.length ? 'created' : 'exists' },
        });
    }
}

class DtojScratchTrainingHandler extends DtojTrainingHandler {
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('curriculum', Types.String, true)
    async get(domainId: string, page = 1, q = '', curriculum = '') {
        await this.renderLanguage(domainId, page, q, 'scratch', curriculum, '');
    }

    @param('ids', Types.ArrayOf(Types.String))
    @param('page', Types.PositiveInt, true)
    @param('q', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    async postReorder(domainId: string, ids: string[] = [], page = 1, q = '', direction = '', kind = '') {
        await this.reorderLanguage(domainId, ids, page, q, direction, kind, 'scratch', '');
    }

    @param('names', Types.ArrayOf(Types.String))
    @param('field', Types.String)
    async postReorderTags(domainId: string, names: string[] = [], field = '') {
        await this.reorderTags(domainId, names, field, 'scratch');
    }

    async postCreateCurriculum() {
        const domainId = this.domain._id;
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        await assertSubjectTrackAccess(domainId, this.user, 'scratch');
        const before = (await TrainingModel.getMulti(domainId, { 'dtoj.language': 'scratch' }).project({ _id: 1 }).toArray()).length;
        await ensureScratchCourses(domainId);
        const after = (await TrainingModel.getMulti(domainId, { 'dtoj.language': 'scratch' }).project({ _id: 1 }).toArray()).length;
        this.response.redirect = this.url('dtoj_scratch_training', {
            query: { curriculum: after > before ? 'created' : 'exists' },
        });
    }
}

const courseParts = ['讲义', '练习', '排行', '详情'];

function personName(udoc: any, uid: number) {
    const name = String(udoc?.displayName || udoc?.uname || '').trim();
    return name || `用户 ${uid}`;
}

function markOfStatus(psdoc: any) {
    if (!psdoc?.status) return { ac: false, tried: false, score: 0 };
    const ac = psdoc.status === STATUS.STATUS_ACCEPTED;
    const score = typeof psdoc.score === 'number' ? psdoc.score : (ac ? 100 : 0);
    return { ac, tried: true, score };
}

function oneDecimal(n: number) {
    if (!Number.isFinite(n)) return '0';
    const rounded = Math.round(n * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

class DtojPythonLessonHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.String)
    async get(domainId: string, tid: ObjectId, lessonId: string) {
        const tdoc = await TrainingModel.get(domainId, tid);
        if (languageOf(tdoc) !== 'python') throw new AccessDeniedError();
        if (this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) {
            await assertSubjectTrackAccess(domainId, this.user, 'python');
        }
        const lessons = Array.isArray(tdoc.dtoj?.lessons) ? tdoc.dtoj.lessons : [];
        const lesson = lessons.find((item) => item.id === lessonId);
        if (!lesson) throw new AccessDeniedError();
        const chapter = (tdoc.dag || []).find((node) => +node._id === +lesson.nodeId);
        const courseInfo = courseOf(tdoc);
        const loggedIn = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        const status = loggedIn ? await TrainingModel.getStatus(domainId, tid, this.user._id) : null;
        const index = lessons.filter((item) => +item.nodeId === +lesson.nodeId).findIndex((item) => item.id === lesson.id) + 1;
        if ((courseInfo.pythonTask === 'program' || courseInfo.pythonTask === 'teach') && lesson.problemDocId) {
            this.response.redirect = this.url('problem_detail', { pid: lesson.problemDocId, query: { trid: tid.toHexString() } });
            return;
        }
        this.view('dtoj_python_lesson', {
            pageName: 'dtoj_python_lesson',
            course: {
                id: tid.toHexString(),
                title: tdoc.title,
                direction: courseInfo.direction,
                kind: courseInfo.kind,
                pythonTask: courseInfo.pythonTask,
                pythonTaskLabel: courseInfo.pythonTaskLabel,
            },
            chapterTitle: chapter?.title || '',
            chapterIndex: chapter?._id || lesson.nodeId,
            lesson: {
                ...lesson,
                index,
                completed: new Set(status?.doneLessonIds || []).has(lesson.id),
            },
            courseUrl: this.url('dtoj_training_detail', { tid, query: { part: '讲义' } }),
            loggedIn,
            enrolled: !!status?.enroll,
        });
    }
}

class DtojTrainingDetailHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('part', Types.String, true)
    @param('q', Types.String, true)
    @param('stage', Types.String, true)
    @param('gesp', Types.String, true)
    async get(domainId: string, tid: ObjectId, part = '', q = '', stage = '', gesp = '') {
        const tdoc = await TrainingModel.get(domainId, tid);
        const courseLang = languageOf(tdoc);
        if (this.user.hasPriv(PRIV.PRIV_USER_PROFILE)) {
            await assertSubjectTrackAccess(domainId, this.user, courseLang);
        }
        if (courseLang === 'scratch' && !isScratchProblemCourse(tdoc)) {
            this.response.redirect = this.url('dtoj_scratch_course', { tid });
            return;
        }
        const activeGesp = supportsGespRoadmap(courseLang) ? pick(gesp, gespFilterKeys, '') : '';
        const dag = tdoc.dag || [];
        const pids = TrainingModel.getPids(dag);
        const lessons = Array.isArray(tdoc.dtoj?.lessons) ? tdoc.dtoj.lessons : [];
        const visibleParts = lessons.length && !pids.length
            ? courseParts.filter((name) => name !== '练习' && name !== '排行')
            : courseParts;
        const chosen = pick(part, visibleParts, lessons.length ? '讲义' : '练习');
        const lessonProblemIds = lessons.map((lesson) => +lesson.problemDocId).filter((pid) => Number.isSafeInteger(pid) && pid > 0);
        const loggedIn = this.user.hasPriv(PRIV.PRIV_USER_PROFILE);
        const canViewHidden = this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id;
        const [pdict, psdict, enrolledDocs, owner, userStatus] = await Promise.all([
            ProblemModel.getList(domainId, [...new Set([...pids, ...lessonProblemIds])], canViewHidden, false),
            loggedIn ? ProblemModel.getListStatus(domainId, this.user._id, pids) : {},
            TrainingModel.getMultiStatus(domainId, { docId: tid, uid: { $gt: 1 }, enroll: 1 }).project({ uid: 1 }).limit(500).toArray(),
            UserModel.getById(domainId, tdoc.owner),
            loggedIn ? TrainingModel.getStatus(domainId, tid, this.user._id) : null,
        ]);
        const doneLessonIds = new Set<string>(userStatus?.doneLessonIds || []);
        const lessonsByNode = new Map<number, any[]>();
        for (const lesson of lessons) {
            const nodeId = +lesson.nodeId;
            if (!lessonsByNode.has(nodeId)) lessonsByNode.set(nodeId, []);
            const classroom = languageOf(tdoc) === 'python' && normalizePythonTask(tdoc?.dtoj?.pythonTask, tdoc) === 'turtle'
                ? pythonClassroomFor(lesson.title)
                : null;
            const workshop = classroom ? pythonTurtleWorkshopFor(lesson.title, classroom.kind) : null;
            const problem = pdict[lesson.problemDocId];
            const lessonDiff = difficultyDisplay(problem?.difficulty, courseLang);
            lessonsByNode.get(nodeId).push({
                ...lesson,
                ...(classroom && workshop ? pythonLessonPresentationFor(lesson.title, classroom, workshop) : {}),
                classroom,
                workshop,
                difficulty: lessonDiff ? lessonDiff.value : null,
                level: lessonDiff ? lessonDiff.label : '',
                diffScale: lessonDiff ? lessonDiff.scale : (courseLang === 'scratch' ? 'scratch' : 'luogu'),
                completed: doneLessonIds.has(lesson.id),
            });
        }
        const donePids = new Set<number>();
        const progPids = new Set<number>();
        for (const pid of pids) {
            const mark = markOfStatus(psdict[pid]);
            if (mark.ac) donePids.add(+pid);
            else if (mark.tried) progPids.add(+pid);
        }
        const doneNids = new Set<number>();
        const now = Date.now();
        const newProblemWindowMs = 30 * 24 * 60 * 60 * 1000;
        const chapters = dag.map((node, index) => {
            const total = (node.pids || []).length;
            const nodeLessons = lessonsByNode.get(+node._id) || [];
            const nodeLessonsDone = nodeLessons.filter((lesson) => lesson.completed).length;
            const isLessonCourse = lessons.length > 0;
            const nsdoc = isLessonCourse ? {
                isDone: nodeLessons.length > 0 && nodeLessonsDone === nodeLessons.length,
                isProgress: nodeLessonsDone > 0 && nodeLessonsDone < nodeLessons.length,
                isOpen: nodeLessonsDone === 0,
            } : {
                isDone: TrainingModel.isDone(node, doneNids, donePids),
                isProgress: TrainingModel.isProgress(node, doneNids, donePids, progPids),
                isOpen: TrainingModel.isOpen(node, doneNids, donePids, progPids),
            };
            if (nsdoc.isDone) doneNids.add(node._id);
            let state = '';
            let stateKey = '';
            if (loggedIn) {
                if (nsdoc.isDone) {
                    state = '已完成';
                    stateKey = 'done';
                } else if (nsdoc.isProgress) {
                    state = '进行中';
                    stateKey = 'progress';
                } else if (nsdoc.isOpen || total) {
                    state = '未开始';
                    stateKey = 'open';
                }
            }
            const chGespLevel = supportsGespRoadmap(courseLang) && !(courseLang === 'python' && isPythonNonGespCourse(tdoc))
                ? chapterGespLevel(node.title || '')
                : '';
            const chGespLabel = chGespLevel ? gespLevelLabel(chGespLevel) : '';
            return {
                index: index + 1,
                id: node._id,
                title: node.title || '',
                gespLevel: chGespLevel,
                gespLabel: chGespLabel,
                note: courseLang === 'python'
                    ? pythonChapterFocusFor(String(tdoc.dtoj?.curriculumKey || ''), index + 1, noteOf(tdoc, node._id, index + 1))
                    : noteOf(tdoc, node._id, index + 1),
                lessons: nodeLessons,
                state,
                stateKey,
                pids: node.pids || [],
                problems: (node.pids || []).map((pid) => {
                    const pdoc = pdict[pid];
                    const missing = !pdoc?.docId;
                    const problemAgeMs = missing ? Infinity : now - pdoc._id.getTimestamp().getTime();
                    const mine = markOfStatus(psdict[pid]);
                    const tried = missing ? 0 : (pdoc.nSubmit || 0);
                    const accepted = missing ? 0 : (pdoc.nAccept || 0);
                    const tags: string[] = !missing && Array.isArray(pdoc.tag) ? pdoc.tag : [];
                    const isOfficial = tags.includes('官方真题');
                    const problemGespTag = tags.find((tag) => /^GESP[一二三四五六七八]级$/.test(tag)) || '';
                    const examBadges = isOfficial ? officialExamBadges(tags, !!problemGespTag) : [];
                    const diffInfo = !missing ? difficultyDisplay(pdoc.difficulty, courseLang) : null;
                    return {
                        pid,
                        show: missing ? String(pid) : (pdoc.pid || pid),
                        title: missing ? '' : (pdoc.title || ''),
                        hang: !missing && String(pdoc.title || '').startsWith('【'),
                        missing,
                        difficulty: diffInfo ? diffInfo.value : null,
                        level: diffInfo ? diffInfo.label : '',
                        diffScale: diffInfo ? diffInfo.scale : (courseLang === 'scratch' ? 'scratch' : 'luogu'),
                        diffTone: diffInfo ? diffInfo.tone : '',
                        isNew: problemAgeMs >= 0 && problemAgeMs <= newProblemWindowMs,
                        isOfficial,
                        problemGespTag,
                        examBadges,
                        rate: tried ? Math.round((100 * accepted) / tried) : null,
                        mine: mine.ac ? 'pass' : (mine.tried ? 'try' : ''),
                        mineScore: mine.tried && typeof psdict[pid]?.score === 'number' ? psdict[pid].score : null,
                    };
                }),
            };
        });
        const enrolledSelf = loggedIn && !!userStatus?.enroll;
        if (enrolledSelf && !lessons.length) {
            await TrainingModel.setStatus(domainId, tid, this.user._id, {
                doneNids: Array.from(doneNids),
                donePids: Array.from(donePids),
                done: doneNids.size === dag.length,
            });
        }
        const uids = enrolledDocs.map((item) => +item.uid);
        const canEdit = this.user.own(tdoc)
            ? this.user.hasPerm(PERM.PERM_EDIT_TRAINING_SELF)
            : this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
        // 练习列表里的「移除这道题」「拖动排序」只给管理员和教师。
        // 不能用上面那个 canEdit：学生自己建的课程是可编辑的（PERM_EDIT_TRAINING_SELF 在默认权限里），
        // 照它放行的话学生也会看到这两个按钮。
        const canManageProblems = this.user.hasPerm(PERM.PERM_EDIT_TRAINING);
        const stageIds = chapters.map((chapter) => String(chapter.index));
        const stagePick = pick(stage, ['', ...stageIds], '');
        const scope = stagePick ? chapters.filter((chapter) => String(chapter.index) === stagePick) : chapters;
        const scopePids = new Set<number>(scope.flatMap((chapter) => chapter.pids));
        let board: any[] = [];
        let stats = {
            people: '0', problems: String(scopePids.size), avgScore: '0', full: String(scopePids.size * 100), avgPass: '0', rate: '0', submitted: '0',
        };
        let members: any[] = [];
        if (chosen === '排行' || chosen === '详情') {
            const udict = uids.length
                ? await UserModel.getListForRender(domainId, uids, this.user.hasPerm(PERM.PERM_VIEW_USER_PRIVATE_INFO))
                : {};
            members = uids.map((uid) => {
                const udoc = (udict[uid] || {}) as { uname?: string, avatar?: string };
                return {
                    uid,
                    name: personName(udoc, uid),
                    uname: String(udoc.uname || ''),
                    avatar: udoc.avatar || '',
                    self: uid === this.user._id,
                };
            });
            if (chosen === '排行' && uids.length && pids.length) {
                const rows = await ProblemModel.getMultiStatus(domainId, { uid: { $in: uids }, docId: { $in: pids } }).toArray();
                const byUser = new Map<number, Map<number, any>>();
                for (const row of rows) {
                    if (!byUser.has(row.uid)) byUser.set(row.uid, new Map());
                    byUser.get(row.uid).set(row.docId, row);
                }
                const needle = q.trim().toLowerCase();
                board = members.filter((member) => !needle
                    || member.name.toLowerCase().includes(needle)
                    || member.uname.toLowerCase().includes(needle)
                    || String(member.uid).includes(needle)).map((member) => {
                    const mine = byUser.get(member.uid) || new Map();
                    const cells = chapters.map((chapter) => {
                        let ac = 0;
                        let score = 0;
                        for (const pid of chapter.pids) {
                            const mark = markOfStatus(mine.get(pid));
                            if (mark.ac) ac += 1;
                            score += mark.score;
                        }
                        return { ac, total: chapter.pids.length, score: Math.round(score) };
                    });
                    let totalScore = 0;
                    let ac = 0;
                    let tried = false;
                    for (const pid of scopePids) {
                        const mark = markOfStatus(mine.get(pid));
                        totalScore += mark.score;
                        if (mark.ac) ac += 1;
                        if (mark.tried) tried = true;
                    }
                    return {
                        ...member,
                        cells,
                        score: Math.round(totalScore),
                        ac,
                        total: scopePids.size,
                        tried,
                    };
                }).sort((a, b) => b.score - a.score || b.ac - a.ac || a.uid - b.uid);
                const people = board.length;
                const scoreSum = board.reduce((sum, row) => sum + row.score, 0);
                const acSum = board.reduce((sum, row) => sum + row.ac, 0);
                const full = scopePids.size * 100;
                stats = {
                    people: String(people),
                    problems: String(scopePids.size),
                    avgScore: people ? oneDecimal(scoreSum / people) : '0',
                    full: String(full),
                    avgPass: people ? oneDecimal(acSum / people) : '0',
                    rate: people && full ? oneDecimal((100 * scoreSum) / (people * full)) : '0',
                    submitted: String(board.filter((row) => row.tried).length),
                };
            }
        }
        const lessonDoneCount = lessons.filter((lesson: any) => doneLessonIds.has(lesson.id)).length;
        const lessonProgress = lessons.length ? Math.round((100 * lessonDoneCount) / lessons.length) : null;
        const progress = enrolledSelf
            ? (lessons.length ? lessonProgress : (pids.length ? Math.round((100 * donePids.size) / pids.length) : 0))
            : null;
        let joined = '未登录';
        if (loggedIn) joined = enrolledSelf
            ? (lessons.length ? (lessonDoneCount === lessons.length ? '已完成' : '进行中') : (doneNids.size === dag.length && dag.length ? '已完成' : '进行中'))
            : '未参加';
        const about = String(tdoc.description || '').trim();
        const brief = String(tdoc.content || '').trim();
        const courseInfo = courseOf(tdoc);
        const courseGespBadge = courseLang === 'cpp' ? courseGespSummary(tdoc).badge : '';
        const chapterLevelSet = new Set(chapters.map((ch) => ch.gespLevel).filter(Boolean));
        const courseGespFilters = gespFilterKeys
            .filter((key) => chapterLevelSet.has(key))
            .map((key) => ({ key, label: gespLevelLabel(key) }));
        const hasOfficialProblems = chapters.some((ch) => ch.problems.some((item) => item.isOfficial));
        this.view('dtoj_training_detail', {
            course: {
                ...courseInfo,
                files: (tdoc.files || []).map((file: any) => ({
                    name: file.name,
                    url: this.url('training_file_download', { tid, filename: file.name, noDisposition: true }),
                })),
            },
            language: courseInfo.language,
            gesp: activeGesp,
            courseGespBadge,
            courseGespFilters,
            hasOfficialProblems,
            trainingHomeUrl: this.url(courseInfo.language === 'python' ? 'dtoj_training_python' : courseInfo.language === 'scratch' ? 'dtoj_scratch_training' : 'training_main'),
            trainingHomePath: courseInfo.language === 'python' ? '/training/python/' : courseInfo.language === 'scratch' ? '/training/scratch/' : '/training/',
            canEdit,
            trainingFilesUrl: this.url('training_files', { tid }),
            canManageProblems,
            part: chosen,
            parts: visibleParts,
            loggedIn,
            enrolled: enrolledSelf,
            lessonCount: lessons.length,
            lessonDoneCount,
            lessonProgress,
            lessonProgressUrl: this.url('dtoj_training_lesson_progress', { tid }),
            chapters,
            sidebarChapters: sortChapterSidebar(chapters),
            q,
            stage: stagePick,
            board,
            stats,
            members,
            attend: uids.length,
            progress,
            joined,
            brief,
            about: about && about !== brief ? about : '',
            owner: {
                name: personName(owner, tdoc.owner),
                avatar: owner?.avatar || '',
            },
        });
    }

    @param('tid', Types.ObjectId)
    async postEnroll(domainId: string, tid: ObjectId) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const tdoc = await TrainingModel.get(domainId, tid);
        await assertSubjectTrackAccess(domainId, this.user, languageOf(tdoc));
        try {
            await TrainingModel.enroll(domainId, tid, this.user._id);
        } catch (err) {
            const name = String((err as any)?.name || (err as any)?.constructor?.name || '');
            if (!name.includes('TrainingAlreadyEnroll')) throw err;
        }
        this.back();
    }

    /**
     * 把一道题从某一章里撤掉（练习列表里那个红叉）。
     *
     * 门槛用 PERM_EDIT_TRAINING：管理员和教师有，学生没有。跟页面上那个 canEdit 不是一回事，
     * 后者对「自己建的课程」放行，而 PERM_EDIT_TRAINING_SELF 在默认权限里，学生也拿得到。
     */
    @param('tid', Types.ObjectId)
    @param('nodeId', Types.PositiveInt)
    @param('pid', Types.PositiveInt)
    async postDropProblem(domainId: string, tid: ObjectId, nodeId: number, pid: number) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const tdoc = await TrainingModel.get(domainId, tid);
        await assertSubjectTrackAccess(domainId, this.user, languageOf(tdoc));
        const dag = cloneDag(tdoc.dag || []);
        const node = dag.find((item) => +item._id === nodeId);
        const at = node ? node.pids.findIndex((item) => +item === pid) : -1;
        if (at < 0) {
            this.response.status = 404;
            this.response.body = { error: '这一章里没有这道题' };
            this.response.template = '';
            return;
        }
        node.pids.splice(at, 1);
        await TrainingModel.edit(domainId, tid, { dag } as any);
        await OplogModel.log(this, 'dtoj.training.dropProblem', {
            domainId, tid, nodeId, pid, left: node.pids.length,
        });
        this.response.body = { ok: true, left: node.pids.length };
        this.response.template = '';
    }

    /**
     * 保存某一章里题目的新顺序（拖完发过来的）。
     *
     * 传上来的 pid 名单必须和库里那一章的完全一致，只许换顺序：少一道、多一道、有重复都按 400 顶回去。
     * 页面可能是旧的（别人刚删过题），与其拿一份过期的名单覆盖，不如让前端刷新重来。
     */
    @param('tid', Types.ObjectId)
    @param('nodeId', Types.PositiveInt)
    @param('pids', Types.NumericArray)
    async postReorderProblems(domainId: string, tid: ObjectId, nodeId: number, pids: number[] = []) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        const tdoc = await TrainingModel.get(domainId, tid);
        await assertSubjectTrackAccess(domainId, this.user, languageOf(tdoc));
        const dag = cloneDag(tdoc.dag || []);
        const node = dag.find((item) => +item._id === nodeId);
        const same = !!node && pids.length === node.pids.length
            && new Set(pids).size === pids.length
            && pids.every((pid) => node.pids.includes(+pid));
        if (!same) {
            this.response.status = 400;
            this.response.body = { error: '题目对不上，刷新页面再试' };
            this.response.template = '';
            return;
        }
        node.pids = pids.map((pid) => +pid);
        await TrainingModel.edit(domainId, tid, { dag } as any);
        this.response.body = { ok: true };
        this.response.template = '';
    }
}

class DtojTrainingLessonProgressHandler extends DtojDataHandler {
    @param('tid', Types.ObjectId)
    @param('lessonId', Types.String)
    @param('done', Types.Boolean)
    async post(domainId: string, tid: ObjectId, lessonId: string, done: boolean) {
        this.checkPriv(PRIV.PRIV_USER_PROFILE);
        const tdoc = await TrainingModel.get(domainId, tid);
        await assertSubjectTrackAccess(domainId, this.user, languageOf(tdoc));
        if (!(tdoc.dtoj?.lessons || []).some((lesson: any) => lesson.id === lessonId)) {
            this.response.status = 404;
            this.response.body = { error: '找不到这节课，请刷新后重试。' };
            this.response.template = '';
            return;
        }
        const status = await TrainingModel.getStatus(domainId, tid, this.user._id);
        if (!status?.enroll) {
            this.response.status = 403;
            this.response.body = { error: '先加入课程，再记录课时进度。' };
            this.response.template = '';
            return;
        }
        const completed = new Set<string>(status.doneLessonIds || []);
        if (done) completed.add(lessonId);
        else completed.delete(lessonId);
        const doneLessonIds = Array.from(completed);
        await TrainingModel.setStatus(domainId, tid, this.user._id, { doneLessonIds });
        this.response.body = { ok: true, done, doneLessonIds };
        this.response.template = '';
    }
}

/**
 * 题目页「添加至课程」弹层要的清单：域内每门课程的每一章，外加这题在不在该章。
 *
 * 顺序跟 /training 列表一致（教师排过的在前，其余按置顶、再按 id 倒序），
 * 这样老师在哪见过的课程，在弹层里还是同一批顺序。
 * 一章都没有的课程不列 —— 放不进去，摆在那儿只会让人以为能选。
 *
 * C++ 和 Python 的方向、类型沿用各自的词表，Scratch 使用课程自身的分类。
 *
 * pids 用 + 转数字再比：TrainingModel.getMulti 拿到的 dag 里 pids 可能是字符串，
 * 只有 get() 会把它转成数字，这里走的是前者。
 */
async function courseAddOptions(domainId: string, pid: number, allowedTracks?: readonly SubjectTrack[]) {
    const [cppVocab, pythonVocab] = await Promise.all([
        loadVocab(domainId, 'cpp'), loadVocab(domainId, 'python'),
    ]);
    const docs = sortCourses(await TrainingModel.getMulti(domainId, {}).toArray(), cppVocab.order);
    const courses = [];
    let total = 0;
    for (const tdoc of docs) {
        const dag = tdoc.dag || [];
        if (!dag.length) continue;
        const language = languageOf(tdoc);
        if (allowedTracks && !canAccessSubjectTrack(allowedTracks, language)) continue;
        total += dag.length;
        const vocab = language === 'python' ? pythonVocab : cppVocab;
        const mark = markOf(tdoc);
        courses.push({
            id: courseId(tdoc),
            title: tdoc.title,
            language,
            ...(language === 'scratch' ? scratchCourseClassification(tdoc) : {
                direction: directionBucket(mark.direction, vocab.directions, language === 'python' ? '未分类' : '其他'),
                kind: vocab.kinds.includes(mark.kind) ? mark.kind : '',
            }),
            chapters: dag.map((node, index) => {
                const pids = (node.pids || []).map((item) => +item);
                return {
                    nodeId: node._id,
                    index: index + 1,
                    title: node.title || '',
                    has: pids.includes(+pid),
                };
            }),
        });
    }
    return {
        courses,
        total,
        directions: [...new Set([...cppVocab.directions, ...pythonVocab.directions, ...courses.map((course) => course.direction)])].filter(Boolean),
        kinds: [...new Set([...cppVocab.kinds, ...pythonVocab.kinds, ...courses.map((course) => course.kind)])].filter(Boolean),
    };
}

/**
 * 题目页侧栏「添加至课程」：把这一题塞进若干门课程的某一章里。
 *
 * 门槛用 PERM_EDIT_TRAINING，跟课程详情页的「移除这道题 / 拖动排序」一致：
 * 学生自己建的课程能改标题和章节标题（PERM_EDIT_TRAINING_SELF），
 * 但章节里放哪些题只对管理员和教师开放。
 *
 * targets 是「课程 id:章节 id」的列表，来自弹层里勾中的那些行。整批先校验再写：
 * 页面可能是旧的（别人刚删过那一章），与其写一半留下半截状态，不如整个退回让人刷新重来。
 */
class DtojProblemAddCourseHandler extends DtojDataHandler {
    @param('pid', Types.ProblemId)
    @param('targets', Types.CommaSeperatedArray)
    async post(domainId: string, pid: string | number, targets: string[] = []) {
        this.checkPerm(PERM.PERM_EDIT_TRAINING);
        // 校验器按逗号切但不裁空白，空值也照收，所以这里自己清一遍
        const picked = [...new Set(targets.map((item) => item.trim()).filter((item) => item))];
        if (!picked.length) throw new ValidationError('targets');
        const pdoc = await ProblemModel.get(domainId, pid);
        if (!pdoc) throw new ProblemNotFoundError(domainId, pid);
        // 看不见的隐藏题不能往课程里塞；门槛与 core 的题目页一致（doThrow 默认开启）
        await ProblemModel.getList(
            domainId, [pdoc.docId], this.user.hasPerm(PERM.PERM_VIEW_PROBLEM_HIDDEN) || this.user._id,
        );

        // 先按课程归拢：一门课只加载、只写回一次，
        // 否则同一份 dag 会被同一批里的其余目标按加载时的旧值覆盖掉。
        const byCourse = new Map<string, { tid: ObjectId, nodeIds: number[] }>();
        for (const item of picked) {
            const at = item.indexOf(':');
            const tid = at < 0 ? '' : item.slice(0, at);
            const nodeId = Number(item.slice(at + 1));
            if (!/^[a-f0-9]{24}$/.test(tid) || !Number.isSafeInteger(nodeId) || nodeId <= 0) {
                throw new ValidationError('targets');
            }
            const row = byCourse.get(tid) || { tid: new ObjectId(tid), nodeIds: [] };
            row.nodeIds.push(nodeId);
            byCourse.set(tid, row);
        }

        const allowedTracks = await getAllowedSubjectTracks(domainId, this.user);
        const plans: { tid: ObjectId, nodeIds: number[], dag: any[] }[] = [];
        for (const row of byCourse.values()) {
            // eslint-disable-next-line no-await-in-loop
            const tdoc = await TrainingModel.get(domainId, row.tid);
            if (!canAccessSubjectTrack(allowedTracks, languageOf(tdoc))) {
                throw new ForbiddenError(`你暂未开通「${SUBJECT_TRACK_LABELS[languageOf(tdoc)]}」学科权限。`);
            }
            const dag = cloneDag(tdoc.dag || []);
            for (const nodeId of row.nodeIds) {
                if (!dag.some((node) => +node._id === nodeId)) {
                    throw new ValidationError('targets', null, '课程章节对不上，刷新页面再试');
                }
            }
            plans.push({ tid: row.tid, nodeIds: row.nodeIds, dag });
        }

        const diffKey = (d: any) => (typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : 9999);
        const newDiff = diffKey((pdoc as any).difficulty);
        const existingPids = new Set<number>();
        for (const plan of plans) {
            for (const node of plan.dag) {
                if (!plan.nodeIds.includes(+node._id)) continue;
                for (const id of node.pids || []) existingPids.add(+id);
            }
        }
        const diffByPid = new Map<number, number>();
        if (existingPids.size) {
            const docs = await ProblemModel.getMulti(domainId, { docId: { $in: Array.from(existingPids) } })
                .project({ docId: 1, difficulty: 1 }).toArray();
            for (const doc of docs) diffByPid.set(+doc.docId, diffKey((doc as any).difficulty));
        }

        for (const plan of plans) {
            let added = 0;
            for (const node of plan.dag) {
                if (!plan.nodeIds.includes(+node._id)) continue;
                // 已经在这一章里的不重复加：弹层把那几行设成勾上但不给改，正常走不到这儿，
                // 留着是防两个人同时添同一题时插进两条一样的 pid。
                if (node.pids.some((item) => +item === +pdoc.docId)) continue;
                const pos = node.pids.findIndex((item) => (diffByPid.get(+item) ?? 9999) > newDiff);
                if (pos < 0) node.pids.push(pdoc.docId);
                else node.pids.splice(pos, 0, pdoc.docId);
                added += 1;
            }
            if (!added) continue;
            // eslint-disable-next-line no-await-in-loop
            await TrainingModel.edit(domainId, plan.tid, { dag: plan.dag } as any);
            // eslint-disable-next-line no-await-in-loop
            await OplogModel.log(this, 'dtoj.training.addProblem', {
                domainId, tid: plan.tid, pid: pdoc.docId, nodeIds: plan.nodeIds, added,
            });
        }
        this.back();
    }
}

class DtojTrainingEditHandler extends DtojDataHandler {
    tdoc: any;
    allowedTracks: SubjectTrack[] = [];

    @param('tid', Types.ObjectId, true)
    async prepare(domainId: string, tid?: ObjectId) {
        this.allowedTracks = await getAllowedSubjectTracks(domainId, this.user);
        if (tid) {
            this.tdoc = await TrainingModel.get(domainId, tid);
            if (!this.user.own(this.tdoc)) this.checkPerm(PERM.PERM_EDIT_TRAINING);
            else this.checkPerm(PERM.PERM_EDIT_TRAINING_SELF);
            if (!canAccessSubjectTrack(this.allowedTracks, languageOf(this.tdoc))) {
                throw new ForbiddenError(`你暂未开通「${SUBJECT_TRACK_LABELS[languageOf(this.tdoc)]}」学科权限。`);
            }
        } else {
            this.checkPerm(PERM.PERM_CREATE_TRAINING);
            if (!this.allowedTracks.length) {
                throw new ForbiddenError('你暂未开通任何学科权限，无法新建训练计划。');
            }
        }
    }

    async form(body: Record<string, any>) {
        const tdoc = this.tdoc;
        const rawLang = normalizeTrainingLanguage(body.language ?? (tdoc ? languageOf(tdoc) : 'cpp'));
        const language = canAccessSubjectTrack(this.allowedTracks, rawLang)
            ? rawLang
            : (firstAllowedSubjectTrack(this.allowedTracks) || rawLang);
        const vocab = body.vocab || await loadVocab(this.args.domainId, language);
        this.view('dtoj_training_edit', {
            pageName: tdoc ? 'dtoj_training_edit' : 'dtoj_training_create',
            language,
            allowedTracks: this.allowedTracks,
            directions: vocab.directions,
            kinds: vocab.kinds,
            title: body.title ?? tdoc?.title ?? '',
            content: body.content ?? tdoc?.content ?? '',
            direction: body.direction ?? tdoc?.dtoj?.direction ?? '',
            kind: body.kind ?? tdoc?.dtoj?.kind ?? '',
            directionLabel: language === 'python' ? '学习阶段' : '学习方向',
            kindLabel: language === 'python' ? '课程主题' : '课程类型',
            pin: body.pin ?? tdoc?.pin ?? 0,
            pythonTask: body.pythonTask ?? normalizePythonTask(tdoc?.dtoj?.pythonTask, tdoc),
            chapters: body.chapters,
            lessonJson: lessonsJsonOf(body.lessonJson, tdoc?.dtoj?.lessons || []),
            error: body.error || '',
            canDelete: !!tdoc,
            backUrl: tdoc
                ? this.url('dtoj_training_detail', { tid: tdoc.docId })
                : this.url(language === 'python' ? 'dtoj_training_python' : language === 'scratch' ? 'dtoj_scratch_training' : 'training_main'),
        });
    }

    async get() {
        await this.form({
            language: this.tdoc ? languageOf(this.tdoc) : normalizeTrainingLanguage(queryOf(this, 'language')),
            chapters: await chaptersFromDoc(this.tdoc),
        });
    }

    draft(
        domainId: string, title: string, content: string, direction: string, kind: string, pin: string, language: string,
    ) {
        const chapters = chaptersOf(this.args);
        return {
            domainId, title, content, direction, kind, pin, language: normalizeTrainingLanguage(language), chapters,
            lessonJson: lessonsJsonOf(this.args.lessonJson, this.tdoc?.dtoj?.lessons || []),
            pythonTask: normalizePythonTask(this.args.pythonTask, this.tdoc),
        };
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postAdd(domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '') {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.form({
            ...draft,
            chapters: draft.chapters.concat([{ ...blankChapter }]),
        });
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('chapterIndex', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postDropChapter(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', chapterIndex = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        const index = Number(chapterIndex);
        const chapters = Number.isInteger(index) && index >= 0
            ? draft.chapters.filter((_, i) => i !== index)
            : draft.chapters;
        await this.form({
            ...draft,
            chapters,
        });
    }

    async changeTag(
        domainId: string,
        draft: ReturnType<DtojTrainingEditHandler['draft']>,
        which: 'direction' | 'kind',
        mode: 'add' | 'drop' | 'rename',
        raw: string,
        nextRaw = '',
    ) {
        const vocab = await loadVocab(domainId, draft.language);
        if (!canAccessSubjectTrack(this.allowedTracks, draft.language)) {
            throw new ForbiddenError(`你暂未开通「${SUBJECT_TRACK_LABELS[draft.language]}」学科权限。`);
        }
        const key = which === 'direction' ? 'directions' : 'kinds';
        const name = cleanName(raw);
        const label = which === 'direction'
            ? (draft.language === 'python' ? '学习阶段' : '学习方向')
            : (draft.language === 'python' ? '课程主题' : '课程类型');
        if (mode === 'add') {
            if (!name) {
                await this.form({ ...draft, vocab, error: `先写${label}。` });
                return;
            }
            if (name.length > 16) {
                await this.form({ ...draft, vocab, error: '标签不能超过 16 个字。' });
                return;
            }
            if (!vocab[key].includes(name)) {
                if (vocab[key].length >= 40) {
                    await this.form({ ...draft, vocab, error: '标签太多了，先删掉不用的。' });
                    return;
                }
                vocab[key].push(name);
                await saveVocab(domainId, vocab.directions, vocab.kinds, draft.language);
            }
            draft[which] = name;
        } else if (mode === 'drop' && name && vocab[key].includes(name)) {
            vocab[key] = vocab[key].filter((item) => item !== name);
            await saveVocab(domainId, vocab.directions, vocab.kinds, draft.language);
            await clearMark(domainId, which, name, draft.language);
            if (draft[which] === name) draft[which] = '';
        } else if (mode === 'rename' && name && vocab[key].includes(name)) {
            const next = cleanName(nextRaw);
            if (!next) {
                await this.form({ ...draft, vocab, error: `先写新的${label}。` });
                return;
            }
            if (next.length > 16) {
                await this.form({ ...draft, vocab, error: '标签不能超过 16 个字。' });
                return;
            }
            if (next !== name) {
                const at = vocab[key].indexOf(name);
                if (vocab[key].includes(next)) vocab[key].splice(at, 1);
                else vocab[key][at] = next;
                await saveVocab(domainId, vocab.directions, vocab.kinds, draft.language);
                await renameMark(domainId, which, name, next, draft.language);
                if (draft[which] === name) draft[which] = next;
            }
        }
        await this.form({ ...draft, vocab });
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('newDirection', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postAddDirection(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', newDirection = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.changeTag(domainId, draft, 'direction', 'add', newDirection);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('tagName', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postDropDirection(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', tagName = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.changeTag(domainId, draft, 'direction', 'drop', tagName);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('newKind', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postAddKind(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', newKind = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.changeTag(domainId, draft, 'kind', 'add', newKind);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('tagName', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postDropKind(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', tagName = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.changeTag(domainId, draft, 'kind', 'drop', tagName);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('tagName', Types.String, true)
    @param('tagNext', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postRenameDirection(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', tagName = '', tagNext = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.changeTag(domainId, draft, 'direction', 'rename', tagName, tagNext);
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('tagName', Types.String, true)
    @param('tagNext', Types.String, true)
    @param('lessonJson', Types.String, true)
    async postRenameKind(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', tagName = '', tagNext = '',
    ) {
        const draft = this.draft(domainId, title, content, direction, kind, pin, language);
        await this.changeTag(domainId, draft, 'kind', 'rename', tagName, tagNext);
    }

    async postDelete() {
        const domainId = this.args.domainId;
        if (!this.tdoc) return;
        const tid = this.tdoc.docId;
        const language = languageOf(this.tdoc);
        const scratchLessonIds = language === 'scratch' ? await scratchLessonIdsForCourse(domainId, tid) : [];
        await TrainingModel.del(domainId, tid);
        if (scratchLessonIds.length) await removeScratchAiInboxes(scratchLessonIds);
        if (this.tdoc.files?.length) {
            await StorageModel.del(
                this.tdoc.files.map((file) => `training/${domainId}/${tid}/${file.name}`),
                this.user._id,
            );
        }
        this.response.redirect = this.url(language === 'python' ? 'dtoj_training_python' : language === 'scratch' ? 'dtoj_scratch_training' : 'training_main');
    }

    @param('title', Types.String, true)
    @param('content', Types.String, true)
    @param('direction', Types.String, true)
    @param('kind', Types.String, true)
    @param('pin', Types.String, true)
    @param('language', Types.String, true)
    @param('lessonJson', Types.String, true)
    @param('pythonTask', Types.String, true)
    async postSave(
        domainId: string, title = '', content = '', direction = '', kind = '', pin = '', language = '', lessonJson = '', pythonTask = '',
    ) {
        const draft = {
            ...this.draft(domainId, title, content, direction, kind, pin, language),
            chapters: chaptersOf(this.request.body),
        };
        if (!canAccessSubjectTrack(this.allowedTracks, draft.language)) {
            throw new ForbiddenError(`你暂未开通「${SUBJECT_TRACK_LABELS[draft.language]}」学科权限。`);
        }
        const nextTitle = title.trim();
        const nextContent = content.trim();
        const vocab = await loadVocab(domainId, draft.language);
        const nextDirection = pick(direction, vocab.directions, '');
        const nextKind = pick(kind, vocab.kinds, '');
        const nextPin = pinOf(pin);
        const { chapters } = draft;
        if (!nextTitle) {
            await this.form({ ...draft, vocab, error: '先写标题。' });
            return;
        }
        if (nextTitle.length > 128) {
            await this.form({ ...draft, vocab, error: '标题不能超过 128 个字。' });
            return;
        }
        if (nextContent.length > 500) {
            await this.form({ ...draft, vocab, error: '简介不能超过 500 个字。' });
            return;
        }
        if (nextPin == null) {
            await this.form({ ...draft, vocab, error: '置顶要写非负整数。' });
            return;
        }
        if ((!!this.tdoc?.pin) !== (!!nextPin)) this.checkPerm(PERM.PERM_PIN_TRAINING);
        const nextTask = normalizePythonTask(pythonTask, this.tdoc);
        if (draft.language === 'python' && !nextTask) {
            await this.form({ ...draft, vocab, pythonTask: '', error: '先选择 Python 题目类型。' });
            return;
        }
        const plan = await buildPlan(domainId, chapters, draft.language === 'python');
        if ('error' in plan && plan.error) {
            await this.form({ ...draft, vocab, error: plan.error });
            return;
        }
        const parsedLessons = parseLessons(lessonJson, plan.dag);
        if ('error' in parsedLessons && parsedLessons.error) {
            await this.form({ ...draft, vocab, error: parsedLessons.error });
            return;
        }
        if (!plan.dag.some((node) => node.pids.length) && !parsedLessons.lessons?.length) {
            await this.form({ ...draft, vocab, error: '课程至少要有一道练习题或一节讲义课时。' });
            return;
        }
        const dtoj = {
            ...(this.tdoc?.dtoj || {}), direction: nextDirection, kind: nextKind, language: draft.language,
            pythonTask: draft.language === 'python' ? nextTask : '',
            notes: plan.notes,
            lessons: draft.language === 'python' && nextTask === 'teach'
                ? (parsedLessons.lessons || [])
                : (this.tdoc?.dtoj?.lessons || []),
        };
        let tid = this.tdoc?.docId as ObjectId | undefined;
        if (!tid) {
            tid = await TrainingModel.add(domainId, nextTitle, nextContent, this.user._id, plan.dag, '', nextPin);
            await TrainingModel.edit(domainId, tid, { dtoj } as any);
        } else {
            await TrainingModel.edit(domainId, tid, {
                title: nextTitle,
                content: nextContent,
                dag: plan.dag,
                description: this.tdoc.description || '',
                pin: nextPin,
                dtoj,
            } as any);
        }
        this.response.redirect = this.url('dtoj_training_detail', { tid });
    }
}

const titles = {
    dtoj_training: '训练',
    dtoj_training_python: 'Python训练',
    dtoj_training_scratch: 'Scratch训练',
    dtoj_training_detail: '课程',
    dtoj_python_lesson: '题目详情',
    dtoj_training_create: '新建训练',
    dtoj_training_edit: '编辑训练',
};

export async function apply(ctx: Context) {
    await applyScratch(ctx);
    ctx.Route('training_main', '/training', DtojTrainingHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_training_python', '/training/python', DtojPythonTrainingHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_scratch_training', '/training/scratch', DtojScratchTrainingHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_training_create', '/training/create', DtojTrainingEditHandler);
    ctx.Route('dtoj_training_lesson_progress', '/training/:tid/lesson-progress', DtojTrainingLessonProgressHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_python_lesson', '/training/:tid/lesson/:lessonId', DtojPythonLessonHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_training_detail', '/training/:tid', DtojTrainingDetailHandler, PERM.PERM_VIEW_TRAINING);
    ctx.Route('dtoj_training_edit', '/training/:tid/edit', DtojTrainingEditHandler);
    // 题目页侧栏的「添加至课程」，见 DtojProblemAddCourseHandler
    ctx.Route('dtoj_problem_add_course', '/p/:pid/add-course', DtojProblemAddCourseHandler, PERM.PERM_EDIT_TRAINING);
    dropEarlierRoutes(ctx, ['/training', '/training/create', '/training/:tid', '/training/:tid/edit']);

    // 弹层要的课程章节清单。只给加得进去的人算，学生看题目页时这一段直接跳过。
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        if (!body?.pdoc) return;
        if (!that.user.hasPerm(PERM.PERM_EDIT_TRAINING)) return;
        const allowedTracks = await getAllowedSubjectTracks(that.args.domainId, that.user);
        if (!allowedTracks.length) return;
        body.courseAdd = await courseAddOptions(that.args.domainId, body.pdoc.docId, allowedTracks);
    });

    // 记下「这个人刚看过这道题」，训练页顶部那条「继续上次」就靠它。
    // 游客不记：写进去也永远不会有一条链接给游客看，只是白白多一次写入。
    // 写失败不能把题目页拖垮：这只是个便利入口，记不上就算了。
    ctx.on('handler/after/ProblemDetail#get', async (that) => {
        const body = that.response.body as Record<string, any> | undefined;
        const pdoc = body?.pdoc;
        if (!pdoc?.docId) return;
        if (!that.user.hasPriv(PRIV.PRIV_USER_PROFILE)) return;
        try {
            await markProblemVisited(that.args.domainId, that.user._id, pdoc.docId);
        } catch {
            // 忽略：记录失败不影响看题
        }
    });

    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
