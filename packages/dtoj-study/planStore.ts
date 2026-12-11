import {
    db,
    ForbiddenError,
    Logger,
    NotFoundError,
    ObjectId,
    ProblemModel,
    RecordModel,
    STATUS,
    TrainingModel,
    UserModel,
    ValidationError,
    type Handler,
} from 'hydrooj';
import {
    chapterGespLevel,
    chapterScratchStage,
    courseGespSummary,
    gespLevelCnMap,
    isGespHotspotChapter,
    scratchStageKeys,
    scratchStageSpecs,
} from '../dtoj-training/data';
import { canManageGroups, manageableGroups, managesAllGroups } from '../dtoj-ui/userGroups';
import { extractObjectiveCorrectSubKeys, isLanguageCompatibleCandidate, isObjectiveProblem, type PlanMistakeScopeContext } from './rules';
import { ensureUserBackfill, formatStudyDateTime, getTeacherManagedStudents } from './store';
import {
    buildSyllabusSpec,
    computeDaysRemaining,
    computeDifficultyLadder,
    computeGrowthTrend8Weeks,
    computeSyllabusMatrix,
    resolveExamDifficultyBand,
    computeTrainingDirections,
    computeWeeklyQuotaProgress,
    formatDateInput,
    formatExamLevelLabel,
    formatPlanBadge,
    isPythonGesp1TurtleChapter,
    PYTHON_GESP1_TURTLE_CHAPTERS,
    resolveScratchStageKey,
    sanitizePlanInput,
} from './syllabus';
import {
    ERROR_REASON_MAP,
    EXAM_SCOPE_LABELS,
    EXAM_TRACK_LABELS,
    MAX_ACTIVE_PLANS,
    STUDY_LANGUAGE_LABELS,
    STUDY_MISTAKE_COLL,
    STUDY_PLAN_COLL,
    STUDY_PLAN_TEMPLATE_COLL,
    type ActivePlanOverviewSummary,
    type ErrorReasonKey,
    type ExamTrack,
    type GespRoadmapLevelBundle,
    type LinkedTrainingOption,
    type RoadmapCatalogByLanguage,
    type RoadmapChapterOption,
    type RoadmapTheoryOption,
    type StudyAnalyticsView,
    type StudyLanguage,
    type StudyMistakeDoc,
    type StudyPlanDoc,
    type StudyPlanTemplateDoc,
    type StudyPlanTemplateView,
    type StudyPlanView,
    type SyllabusChapterRow,
    type SyllabusChapterSpec,
    type WeeklyQuotaProgress,
} from './types';

declare module 'hydrooj' {
    interface Collections {
        dtoj_study_plan: StudyPlanDoc;
        dtoj_study_plan_template: StudyPlanTemplateDoc;
    }
}

const logger = new Logger('dtoj-study-plan-store');
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const TZ_OFFSET_MS = 8 * 3_600_000;
const ANALYTICS_PROBLEM_PROJECTION = [
    'docId',
    'pid',
    'title',
    'tag',
    'difficulty',
    'config',
    'nSubmit',
    'nAccept',
] as any;

type UrlBuilder = Pick<Handler, 'url'>;

interface GroupActorLike {
    _id: number;
    hasPerm(...perms: bigint[]): boolean;
}

let planIndexPromise: Promise<void> | null = null;

function planColl() {
    return db.collection(STUDY_PLAN_COLL);
}

function templateColl() {
    return db.collection(STUDY_PLAN_TEMPLATE_COLL);
}

function mistakeColl() {
    return db.collection(STUDY_MISTAKE_COLL);
}

/** 计算给定时间戳所在 UTC+8 自然周周一 00:00:00 对应的 UTC 毫秒数。 */
function startOfWeekUtc8(nowMs: number): number {
    const shifted = new Date(nowMs + TZ_OFFSET_MS);
    const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // 周一=0 .. 周日=6
    return Date.UTC(
        shifted.getUTCFullYear(),
        shifted.getUTCMonth(),
        shifted.getUTCDate() - dayOfWeek,
    ) - TZ_OFFSET_MS;
}

function toTimestampMs(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        const ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : NaN;
    }
    return NaN;
}

function userNameOf(udict: Record<number, any>, uid?: number): string {
    if (!uid) return '';
    const u = udict[uid];
    return u?.displayName || u?.uname || `#${uid}`;
}

function parseObjectIds(ids: string[]): ObjectId[] {
    const out: ObjectId[] = [];
    const seen = new Set<string>();
    for (const raw of ids || []) {
        const s = String(raw || '').trim();
        if (!ObjectId.isValid(s)) continue;
        const lower = s.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(new ObjectId(s));
    }
    return out;
}

function parseGroupNames(raw: unknown): string[] {
    if (raw === undefined || raw === null || raw === '') return [];
    const tokens = Array.isArray(raw)
        ? raw.flatMap((v) => String(v ?? '').split(/[,，\r\n]+/))
        : String(raw).split(/[,，\r\n]+/);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
        const name = token.trim().slice(0, 64);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        out.push(name);
    }
    return out;
}

function trainingIdHex(tdoc: any): string {
    const id = tdoc?.docId || tdoc?._id;
    return id instanceof ObjectId ? id.toHexString() : String(id || '');
}

function countUniqueTrainingPids(tdoc: any): number {
    const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];
    const pidSet = new Set<number>();
    for (const node of dag) {
        for (const rawPid of node?.pids || []) {
            const num = Number(rawPid);
            if (Number.isSafeInteger(num) && num > 0) pidSet.add(num);
        }
    }
    return pidSet.size;
}

function inferTrainingLanguage(tdoc: any): StudyLanguage {
    const rawLang = String(tdoc?.dtoj?.language || tdoc?.language || '').trim().toLowerCase();
    if (rawLang === 'scratch' || rawLang === 'python' || rawLang === 'cpp') return rawLang;
    const title = String(tdoc?.title || '');
    const tags = Array.isArray(tdoc?.tag) ? tdoc.tag.map((t: unknown) => String(t || '')).join(' ') : '';
    const hay = `${title} ${tags}`;
    if (/scratch/i.test(hay) || tdoc?.dtoj?.scratchTask) return 'scratch';
    if (/(?:python|海龟|turtle|cie等考)/i.test(hay)) return 'python';
    return 'cpp';
}

function inferTrainingTracks(tdoc: any, gespLevels: string[]): string[] {
    const tracks = new Set<string>();
    const title = String(tdoc?.title || '');
    const tags = Array.isArray(tdoc?.tag) ? tdoc.tag.map((t: unknown) => String(t || '')).join(' ') : '';
    const hay = `${title} ${tags}`;
    if (gespLevels.some((lv) => /^[1-8]$/.test(lv)) || /gesp/i.test(hay)) tracks.add('GESP');
    if (/csp-?j|普及/i.test(hay) || gespLevels.some((lv) => ['3', '4', '5', '6'].includes(lv))) tracks.add('CSP-J');
    if (/csp-?s|提高/i.test(hay) || gespLevels.some((lv) => ['6', '7', '8', 'adv'].includes(lv))) tracks.add('CSP-S');
    if (/noip|省选|noi/i.test(hay) || gespLevels.includes('adv') || gespLevels.includes('7') || gespLevels.includes('8')) tracks.add('NOIP');
    if (/cie/i.test(hay)) tracks.add('CIE');
    return [...tracks];
}

function toLinkedTrainingOption(tdoc: any, selectedSet?: Set<string>): LinkedTrainingOption {
    const id = trainingIdHex(tdoc);
    const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];
    const gespInfo = courseGespSummary(tdoc);
    const gespBadge = gespInfo.badge || '';
    const gespLevels = Array.isArray(gespInfo.levels) ? gespInfo.levels.map(String) : [];
    const language = inferTrainingLanguage(tdoc);
    const tracks = inferTrainingTracks(tdoc, gespLevels);
    return {
        id,
        title: String(tdoc?.title || '未命名训练课程').trim(),
        chapterCount: dag.length,
        problemCount: countUniqueTrainingPids(tdoc),
        gespBadge,
        gespLevels,
        language,
        tracks,
        ...(selectedSet ? { selected: selectedSet.has(id.toLowerCase()) } : {}),
    };
}

async function loadTrainingsByIds(domainId: string, ids: ObjectId[]): Promise<any[]> {
    const uniqueMap = new Map<string, ObjectId>();
    for (const id of ids || []) {
        if (id instanceof ObjectId) uniqueMap.set(id.toHexString(), id);
    }
    const uniqueIds = [...uniqueMap.values()];
    if (!uniqueIds.length) return [];
    const docs = await TrainingModel.getMulti(domainId, {
        $or: [
            { docId: { $in: uniqueIds } },
            { _id: { $in: uniqueIds } },
        ],
    } as any).toArray();
    const byId = new Map<string, any>();
    for (const tdoc of docs) {
        byId.set(trainingIdHex(tdoc), tdoc);
    }
    return uniqueIds.map((id) => byId.get(id.toHexString())).filter(Boolean);
}

/** 根据规划语言与目标赛道自动推荐最多 2 门站内匹配训练课程（仅用于新建规划且未手动选择时）。 */
async function suggestMatchingTrainingIds(
    domainId: string,
    language: StudyLanguage,
    examTrack: ExamTrack,
    examLevel: string,
): Promise<ObjectId[]> {
    if (examTrack === 'CUSTOM') return [];
    const docs = await TrainingModel.getMulti(domainId, {})
        .sort({ pin: -1, _id: -1 })
        .limit(120)
        .toArray();
    if (!docs.length) return [];

    const cnMap: Record<string, string> = {
        1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八',
    };
    const trackUpper = examTrack.toUpperCase();
    const scored: Array<{ id: ObjectId; score: number; pin: number }> = [];

    for (const tdoc of docs) {
        const courseLang = String((tdoc as any)?.dtoj?.language || 'cpp').trim().toLowerCase();
        if (courseLang && courseLang !== language) continue;

        const title = String(tdoc?.title || '');
        const titleUpper = title.toUpperCase();
        const direction = String((tdoc as any)?.dtoj?.direction || '').trim().toUpperCase();
        const summary = courseGespSummary(tdoc);
        let score = 0;

        if (examTrack === 'GESP') {
            if (summary.levels.includes(examLevel as any)) score += 6;
            const cn = cnMap[examLevel];
            if (titleUpper.includes(`GESP ${examLevel}级`) || titleUpper.includes(`GESP${examLevel}级`) || (cn && title.includes(`GESP${cn}级`))) {
                score += 8;
            }
            if (summary.levels.length === 1 && summary.levels[0] === examLevel) score += 3;
        } else if (examTrack === 'CSP-J' || examTrack === 'CSP-S' || examTrack === 'NOIP') {
            if (direction === trackUpper) score += 8;
            if (titleUpper.includes(trackUpper)) score += 8;
        } else if (examTrack === 'CIE') {
            const cn = cnMap[examLevel];
            if (titleUpper.includes('CIE') || title.includes('电子学会')) {
                score += 5;
                if (title.includes(`${examLevel}级`) || (cn && title.includes(`${cn}级`))) score += 5;
            }
        }

        if (score > 0) {
            const oid = (tdoc.docId || tdoc._id) as ObjectId;
            if (oid instanceof ObjectId) {
                scored.push({ id: oid, score, pin: Number((tdoc as any)?.pin) || 0 });
            }
        }
    }

    scored.sort((a, b) => b.score - a.score || b.pin - a.pin);
    return scored.slice(0, 2).map((item) => item.id);
}

function toStudyPlanView(
    doc: StudyPlanDoc,
    trainingMap: Map<string, LinkedTrainingOption>,
    udict: Record<number, any>,
    nowMs?: number,
    trainingDocMap?: Map<string, any>,
): StudyPlanView {
    const linkedIds = (doc.linkedTrainingIds || [])
        .map((id) => (id instanceof ObjectId ? id.toHexString() : String(id)))
        .filter(Boolean);
    const linkedTrainings = linkedIds
        .map((id) => trainingMap.get(id))
        .filter((item): item is LinkedTrainingOption => Boolean(item));
    const linkedRoadmapChapters = Array.isArray(doc.linkedRoadmapChapters)
        ? doc.linkedRoadmapChapters.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
        : [];
    const linkedRoadmapChapterViews: RoadmapChapterOption[] = [];
    if (linkedRoadmapChapters.length && trainingDocMap) {
        for (const key of linkedRoadmapChapters) {
            const [tidHex, idxStr] = key.split(':');
            const chapterIndex = Number.parseInt(idxStr || '', 10);
            const tdoc = tidHex ? trainingDocMap.get(tidHex) : null;
            const node = tdoc?.dag?.[chapterIndex - 1];
            if (!tdoc || !node) continue;
            const pids = Array.isArray(node.pids)
                ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                : [];
            const title = String(node.title || '').trim();
            linkedRoadmapChapterViews.push({
                key,
                trainingId: tidHex,
                courseTitle: String(tdoc.title || '').trim(),
                chapterIndex,
                chapterTitle: title || `第 ${chapterIndex} 章`,
                level: doc.examLevel || '',
                problemCount: pids.length,
                isHotspot: doc.language !== 'scratch' && isGespHotspotChapter(title),
                url: doc.language === 'scratch'
                    ? `/training/${tidHex}?part=${encodeURIComponent('练习')}#chapter-${chapterIndex}`
                    : `/training/${tidHex}?part=${encodeURIComponent('练习')}&gesp=${encodeURIComponent(doc.examLevel || '1')}#chapter-${chapterIndex}`,
            });
        }
    }
    const dateStr = formatDateInput(doc.examDate);
    const role: 'student' | 'teacher' = doc.configuredByRole === 'teacher' ? 'teacher' : 'student';

    return {
        id: doc._id.toHexString(),
        active: Boolean(doc.active),
        isPrimary: Boolean(doc.isPrimary),
        language: doc.language,
        languageLabel: STUDY_LANGUAGE_LABELS[doc.language] || doc.language,
        examTrack: doc.examTrack,
        examTrackLabel: EXAM_TRACK_LABELS[doc.examTrack] || doc.examTrack,
        examLevel: doc.examLevel,
        examLevelLabel: formatExamLevelLabel(doc.examTrack, doc.examLevel),
        examScope: doc.examScope,
        examScopeLabel: EXAM_SCOPE_LABELS[doc.examScope] || doc.examScope,
        badgeText: formatPlanBadge(doc),
        examDateInput: dateStr,
        examDateText: dateStr,
        daysRemaining: computeDaysRemaining(doc.examDate, nowMs),
        weeklyQuota: {
            code: Number(doc.weeklyQuota?.code ?? 5),
            theory: Number(doc.weeklyQuota?.theory ?? 10),
            review: Number(doc.weeklyQuota?.review ?? 5),
        },
        linkedTrainingIds: linkedIds,
        linkedTrainings,
        linkedRoadmapChapters,
        linkedRoadmapChapterViews,
        focusChapters: Array.isArray(doc.focusChapters) ? doc.focusChapters : [],
        notes: doc.notes || '',
        templateName: doc.templateName || '',
        configuredByName: userNameOf(udict, doc.configuredBy),
        configuredByRole: role,
        configuredByRoleLabel: role === 'teacher' ? '教师规划' : '自主规划',
        updatedAtText: formatStudyDateTime(doc.updatedAt),
        createdAtText: formatStudyDateTime(doc.createdAt),
    };
}

/** 幂等建立学习规划与班级模板集合索引。 */
export async function ensurePlanIndexes(): Promise<void> {
    if (planIndexPromise) return planIndexPromise;
    planIndexPromise = Promise.all([
        planColl().createIndex({ domainId: 1, uid: 1, active: 1, updatedAt: -1 }),
        templateColl().createIndex({ domainId: 1, ownerUid: 1, updatedAt: -1 }),
    ]).then(() => undefined).catch((err) => {
        planIndexPromise = null;
        throw err;
    });
    return planIndexPromise;
}

function extractRoadmapTrainingIds(keys: string[]): ObjectId[] {
    const seen = new Set<string>();
    const out: ObjectId[] = [];
    for (const key of keys || []) {
        const tidHex = String(key || '').split(':')[0]?.trim().toLowerCase();
        if (!tidHex || seen.has(tidHex) || !ObjectId.isValid(tidHex)) continue;
        seen.add(tidHex);
        out.push(new ObjectId(tidHex));
    }
    return out;
}

function sortTheoryCourses(list: RoadmapTheoryOption[]): RoadmapTheoryOption[] {
    const rank = (t: string) => (t.includes('理论专项') ? 0 : (t.includes('理论训练') ? 1 : 2));
    return list.slice().sort((a, b) => rank(a.title) - rank(b.title));
}

function stripChapterOrderPrefix(title: string): string {
    return String(title || '')
        .trim()
        .replace(/^第[^章]+章\s*/, '')
        .replace(/^\d+[.、\s]+/, '')
        .trim();
}

/** 构造三语言（C++ / Python GESP 1~8 级 + Scratch 4 阶段能力阶梯）同源路线图目录。 */
export async function buildRoadmapCatalogByLanguage(domainId: string): Promise<RoadmapCatalogByLanguage> {
    const docs = await TrainingModel.getMulti(domainId, {})
        .sort({ pin: -1, _id: -1 })
        .limit(200)
        .toArray();
    const gespLevels = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;
    const pythonGespLevels = ['1', '2', '3', '4'] as const;

    const cppChapters = new Map<string, RoadmapChapterOption[]>();
    const cppTheory = new Map<string, RoadmapTheoryOption[]>();
    const pyChapters = new Map<string, RoadmapChapterOption[]>();
    const pyTheory = new Map<string, RoadmapTheoryOption[]>();
    for (const lv of gespLevels) {
        cppChapters.set(lv, []);
        cppTheory.set(lv, []);
    }
    for (const lv of pythonGespLevels) {
        pyChapters.set(lv, []);
        pyTheory.set(lv, []);
    }

    const scChapters = new Map<string, RoadmapChapterOption[]>();
    const scTheory = new Map<string, RoadmapTheoryOption[]>();
    for (const st of scratchStageKeys) {
        scChapters.set(st, []);
        scTheory.set(st, []);
    }

    for (const tdoc of docs) {
        const lang = inferTrainingLanguage(tdoc);
        const cid = trainingIdHex(tdoc).toLowerCase();
        if (!cid) continue;
        const title = String(tdoc?.title || '').trim();
        const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];

        if (lang === 'cpp') {
            if (!/理论|初赛|复赛/.test(title)) {
                for (let i = 0; i < dag.length; i += 1) {
                    const node = dag[i];
                    const pids = Array.isArray(node?.pids)
                        ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                        : [];
                    if (!pids.length) continue;
                    const lv = chapterGespLevel(node?.title || '');
                    if (!lv || lv === 'adv') continue;
                    const bucket = cppChapters.get(lv);
                    if (!bucket) continue;
                    const chTitle = String(node?.title || '').trim();
                    bucket.push({
                        key: `${cid}:${i + 1}`,
                        trainingId: cid,
                        courseTitle: title,
                        chapterIndex: i + 1,
                        chapterTitle: chTitle,
                        level: lv,
                        problemCount: pids.length,
                        isHotspot: isGespHotspotChapter(chTitle),
                        url: `/training/${cid}?part=${encodeURIComponent('练习')}&gesp=${lv}#chapter-${i + 1}`,
                    });
                }
            }
            for (const lv of gespLevels) {
                const cn = gespLevelCnMap[lv];
                if (cn && title.includes(`GESP${cn}级理论`)) {
                    cppTheory.get(lv)!.push({
                        id: cid,
                        title,
                        level: lv,
                        chapterCount: dag.length,
                        problemCount: countUniqueTrainingPids(tdoc),
                        url: `/training/${cid}`,
                    });
                }
            }
        } else if (lang === 'python') {
            const pythonTask = String((tdoc as any)?.dtoj?.pythonTask || '').trim().toLowerCase();
            if (!/理论|初赛|复赛|考试训练/i.test(title) && pythonTask !== 'teach') {
                for (let i = 0; i < dag.length; i += 1) {
                    const node = dag[i];
                    const pids = Array.isArray(node?.pids)
                        ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                        : [];
                    if (!pids.length) continue;
                    const chTitle = String(node?.title || '').trim();
                    const lv = chapterGespLevel(chTitle) || (isPythonGesp1TurtleChapter(chTitle) ? '1' : '');
                    if (!lv || lv === 'adv') continue;
                    const bucket = pyChapters.get(lv);
                    if (!bucket) continue;
                    bucket.push({
                        key: `${cid}:${i + 1}`,
                        trainingId: cid,
                        courseTitle: title,
                        chapterIndex: i + 1,
                        chapterTitle: chTitle,
                        level: lv,
                        problemCount: pids.length,
                        isHotspot: isGespHotspotChapter(chTitle),
                        url: `/training/${cid}?part=${encodeURIComponent('练习')}&gesp=${lv}#chapter-${i + 1}`,
                    });
                }
            }
            for (const lv of pythonGespLevels) {
                const cn = gespLevelCnMap[lv];
                const re = new RegExp(`GESP\\s*(?:Python\\s*)?(?:${lv}|${cn})级理论`, 'i');
                if (re.test(title)) {
                    pyTheory.get(lv)!.push({
                        id: cid,
                        title,
                        level: lv,
                        chapterCount: dag.length,
                        problemCount: countUniqueTrainingPids(tdoc),
                        url: `/training/${cid}`,
                    });
                }
            }
        } else if (lang === 'scratch') {
            if (!/理论|初赛|复赛|考试训练/i.test(title)) {
                for (let i = 0; i < dag.length; i += 1) {
                    const node = dag[i];
                    const pids = Array.isArray(node?.pids)
                        ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                        : [];
                    if (!pids.length) continue;
                    const st = chapterScratchStage(node?.title || '');
                    if (!st) continue;
                    const bucket = scChapters.get(st);
                    if (!bucket) continue;
                    const chTitle = String(node?.title || '').trim();
                    bucket.push({
                        key: `${cid}:${i + 1}`,
                        trainingId: cid,
                        courseTitle: title,
                        chapterIndex: i + 1,
                        chapterTitle: chTitle,
                        level: st,
                        problemCount: pids.length,
                        isHotspot: false,
                        url: `/training/${cid}?part=${encodeURIComponent('练习')}#chapter-${i + 1}`,
                    });
                }
            }
            for (const st of scratchStageKeys) {
                const cn = gespLevelCnMap[st];
                const re = new RegExp(`GESP\\s*(?:Scratch\\s*)?(?:${st}|${cn})级理论`, 'i');
                if (re.test(title)) {
                    scTheory.get(st)!.push({
                        id: cid,
                        title,
                        level: st,
                        chapterCount: dag.length,
                        problemCount: countUniqueTrainingPids(tdoc),
                        url: `/training/${cid}`,
                    });
                }
            }
        }
    }

    const cpp: Record<string, GespRoadmapLevelBundle> = {};
    const python: Record<string, GespRoadmapLevelBundle> = {};
    for (const lv of gespLevels) {
        const cn = gespLevelCnMap[lv] || lv;
        const cCh = cppChapters.get(lv) || [];
        const cTh = sortTheoryCourses(cppTheory.get(lv) || []);
        cpp[lv] = {
            level: lv,
            label: `GESP${cn}级`,
            chapters: cCh,
            theoryCourses: cTh,
            totalCodeProblems: cCh.reduce((sum, ch) => sum + ch.problemCount, 0),
            totalTheoryProblems: cTh.reduce((sum, th) => sum + th.problemCount, 0),
        };
    }
    for (const lv of pythonGespLevels) {
        const cn = gespLevelCnMap[lv] || lv;
        const rawPCh = pyChapters.get(lv) || [];
        const pCh = lv === '1'
            ? rawPCh.slice().sort((a, b) => {
                const aIdx = PYTHON_GESP1_TURTLE_CHAPTERS.indexOf(stripChapterOrderPrefix(a.chapterTitle));
                const bIdx = PYTHON_GESP1_TURTLE_CHAPTERS.indexOf(stripChapterOrderPrefix(b.chapterTitle));
                const aIsTurtle = aIdx !== -1;
                const bIsTurtle = bIdx !== -1;
                if (aIsTurtle !== bIsTurtle) return aIsTurtle ? 1 : -1;
                if (aIsTurtle && bIsTurtle) return aIdx - bIdx;
                return 0;
            })
            : rawPCh;
        const pTh = sortTheoryCourses(pyTheory.get(lv) || []);
        python[lv] = {
            level: lv,
            label: `Python · GESP${cn}级`,
            chapters: pCh,
            theoryCourses: pTh,
            totalCodeProblems: pCh.reduce((sum, ch) => sum + ch.problemCount, 0),
            totalTheoryProblems: pTh.reduce((sum, th) => sum + th.problemCount, 0),
        };
    }

    const scratch: Record<string, GespRoadmapLevelBundle> = {};
    for (const st of scratchStageKeys) {
        const spec = scratchStageSpecs[st];
        const orderIndex = (chTitle: string) => {
            const idx = spec.chapters.indexOf(stripChapterOrderPrefix(chTitle));
            return idx === -1 ? 999 : idx;
        };
        const sCh = (scChapters.get(st) || []).slice().sort((a, b) => orderIndex(a.chapterTitle) - orderIndex(b.chapterTitle));
        const sTh = sortTheoryCourses(scTheory.get(st) || []);
        scratch[st] = {
            level: st,
            label: `${spec.title.replace(/\s*·\s*/g, '·')}（${spec.badges.join(' / ')}）`,
            subtitle: spec.subtitle,
            badges: [...spec.badges],
            chapters: sCh,
            theoryCourses: sTh,
            totalCodeProblems: sCh.reduce((sum, ch) => sum + ch.problemCount, 0),
            totalTheoryProblems: sTh.reduce((sum, th) => sum + th.problemCount, 0),
        };
    }

    return { cpp, python, scratch };
}

/** 按「GESP 1~8 级备考路线图」同源规则构造 C++ 每个级别的编程章节与配套理论训练目录（兼容旧调用）。 */
export async function buildGespRoadmapCatalog(domainId: string): Promise<Record<string, GespRoadmapLevelBundle>> {
    const catalog = await buildRoadmapCatalogByLanguage(domainId);
    return catalog.cpp;
}

/** 列出当前域可供学习规划关联的训练课程（最多 120 门，附带 GESP 徽章与题量）。 */
export async function listDomainTrainingsForPlan(
    domainId: string,
    selectedIds?: string[],
): Promise<LinkedTrainingOption[]> {
    const selectedSet = new Set((selectedIds || []).map((id) => String(id).trim().toLowerCase()).filter(Boolean));
    const docs = await TrainingModel.getMulti(domainId, {})
        .sort({ pin: -1, _id: -1 })
        .limit(120)
        .toArray();
    return docs.map((tdoc) => toLinkedTrainingOption(tdoc, selectedSet));
}

/** 获取指定用户的全部生效并行规划、当前选中目标与历史归档规划列表。 */
export async function getUserPlans(
    domainId: string,
    uid: number,
    selectedPlanId?: string,
): Promise<{ activePlan: StudyPlanView | null; activePlans: StudyPlanView[]; archivedPlans: StudyPlanView[] }> {
    await ensurePlanIndexes();
    const docs = await planColl()
        .find({ domainId, uid })
        .sort({ active: -1, isPrimary: -1, updatedAt: -1 })
        .limit(50)
        .toArray();
    if (!docs.length) {
        return { activePlan: null, activePlans: [], archivedPlans: [] };
    }

    const trainingIds: ObjectId[] = [];
    const uidSet = new Set<number>();
    for (const doc of docs) {
        if (doc.configuredBy) uidSet.add(doc.configuredBy);
        for (const tid of doc.linkedTrainingIds || []) {
            if (tid instanceof ObjectId) trainingIds.push(tid);
        }
        for (const tid of extractRoadmapTrainingIds(doc.linkedRoadmapChapters || [])) {
            trainingIds.push(tid);
        }
    }

    const [trainingDocs, udict] = await Promise.all([
        loadTrainingsByIds(domainId, trainingIds),
        uidSet.size ? UserModel.getList(domainId, [...uidSet]) : Promise.resolve({} as Record<number, any>),
    ]);

    const trainingMap = new Map<string, LinkedTrainingOption>();
    const trainingDocMap = new Map<string, any>();
    for (const tdoc of trainingDocs) {
        const opt = toLinkedTrainingOption(tdoc);
        trainingMap.set(opt.id, opt);
        trainingDocMap.set(opt.id.toLowerCase(), tdoc);
    }

    const nowMs = Date.now();
    const activePlans: StudyPlanView[] = [];
    const archivedPlans: StudyPlanView[] = [];
    for (const doc of docs) {
        const view = toStudyPlanView(doc, trainingMap, udict, nowMs, trainingDocMap);
        if (doc.active) activePlans.push(view);
        else archivedPlans.push(view);
    }
    if (activePlans.length > 0 && !activePlans.some((p) => p.isPrimary)) {
        activePlans[0].isPrimary = true;
    }

    const cleanSelected = String(selectedPlanId || '').trim().toLowerCase();
    const activePlan = (cleanSelected && activePlans.find((p) => p.id.toLowerCase() === cleanSelected))
        || activePlans[0]
        || null;

    return { activePlan, activePlans, archivedPlans };
}

/** 保存或新建学生学习规划（支持原地编辑指定目标、追加并行目标、或归档当前目标开启新阶段）。 */
export async function saveStudentPlan(
    domainId: string,
    uid: number,
    rawInput: Record<string, unknown>,
    actor: {
        uid: number;
        role: 'student' | 'teacher';
        planId?: ObjectId;
        addParallel?: boolean;
        createNew?: boolean;
        templateId?: ObjectId;
        templateName?: string;
    },
): Promise<StudyPlanDoc> {
    await ensurePlanIndexes();
    const cleaned = sanitizePlanInput(rawInput);
    const activeDocs = await planColl()
        .find({ domainId, uid, active: true })
        .sort({ isPrimary: -1, updatedAt: -1 })
        .toArray();

    const targetActive = (actor.planId && activeDocs.find((d) => d._id.equals(actor.planId!)))
        || activeDocs[0]
        || null;

    const isInsertingNew = Boolean(actor.addParallel || actor.createNew || !targetActive);
    if (actor.addParallel && activeDocs.length >= MAX_ACTIVE_PLANS) {
        throw new ValidationError('max_active_plans', null, `最多同时启用 ${MAX_ACTIVE_PLANS} 个并行目标，请先归档已完成的目标`);
    }

    let linkedTrainingIds = parseObjectIds(cleaned.linkedTrainingIds);
    let linkedRoadmapChapters = cleaned.linkedRoadmapChapters;
    // 新建规划且未显式勾选训练课程/路线图章节时，按对应语言路线图优先自动绑定章节 + 配套理论
    if (!linkedTrainingIds.length && !linkedRoadmapChapters.length && isInsertingNew) {
        try {
            let bundle: GespRoadmapLevelBundle | null = null;
            if ((cleaned.language === 'cpp' || cleaned.language === 'python') && cleaned.examTrack === 'GESP') {
                const catalog = await buildRoadmapCatalogByLanguage(domainId);
                bundle = catalog[cleaned.language]?.[cleaned.examLevel] || null;
            } else if (cleaned.language === 'scratch') {
                const catalog = await buildRoadmapCatalogByLanguage(domainId);
                const stageKey = resolveScratchStageKey(cleaned.examLevel);
                bundle = catalog.scratch?.[stageKey] || null;
            }

            if (bundle && (bundle.chapters.length > 0 || bundle.theoryCourses.length > 0)) {
                if (cleaned.examScope !== 'theory') {
                    linkedRoadmapChapters = bundle.chapters.map((ch) => ch.key);
                }
                if (cleaned.examScope !== 'code') {
                    linkedTrainingIds = parseObjectIds(bundle.theoryCourses.map((th) => th.id));
                }
            } else {
                linkedTrainingIds = await suggestMatchingTrainingIds(
                    domainId,
                    cleaned.language,
                    cleaned.examTrack,
                    cleaned.examLevel,
                );
            }
        } catch (err) {
            logger.warn('auto roadmap/training suggestion failed: %o', err);
        }
    }

    const now = new Date();
    if (isInsertingNew) {
        let shouldBePrimary = activeDocs.length === 0;
        if (actor.addParallel && activeDocs.length > 0 && !activeDocs.some((d) => d.isPrimary)) {
            await planColl().updateOne(
                { _id: activeDocs[0]._id, domainId, uid },
                { $set: { isPrimary: true } },
            );
        }
        if (actor.createNew && targetActive) {
            shouldBePrimary = Boolean(targetActive.isPrimary || activeDocs.length <= 1);
            await planColl().updateOne(
                { _id: targetActive._id, domainId, uid },
                { $set: { active: false, isPrimary: false, updatedAt: now } },
            );
        }
        const doc: StudyPlanDoc = {
            _id: new ObjectId(),
            domainId,
            uid,
            active: true,
            isPrimary: shouldBePrimary,
            language: cleaned.language,
            examTrack: cleaned.examTrack,
            examLevel: cleaned.examLevel,
            examScope: cleaned.examScope,
            examDate: cleaned.examDate,
            weeklyQuota: cleaned.weeklyQuota,
            linkedTrainingIds,
            linkedRoadmapChapters,
            focusChapters: cleaned.focusChapters,
            notes: cleaned.notes,
            ...(actor.templateId ? { templateId: actor.templateId } : {}),
            ...(actor.templateName ? { templateName: actor.templateName } : {}),
            configuredBy: actor.uid,
            configuredByRole: actor.role,
            createdAt: now,
            updatedAt: now,
        };
        await planColl().insertOne(doc);
        return doc;
    }

    const existingActive = targetActive!;

    const updateSet: Record<string, any> = {
        language: cleaned.language,
        examTrack: cleaned.examTrack,
        examLevel: cleaned.examLevel,
        examScope: cleaned.examScope,
        examDate: cleaned.examDate,
        weeklyQuota: cleaned.weeklyQuota,
        linkedTrainingIds,
        linkedRoadmapChapters,
        focusChapters: cleaned.focusChapters,
        notes: cleaned.notes,
        configuredBy: actor.uid,
        configuredByRole: actor.role,
        updatedAt: now,
    };
    const updateUnset: Record<string, 1> = {};
    if (actor.templateId) {
        updateSet.templateId = actor.templateId;
        if (actor.templateName) updateSet.templateName = actor.templateName;
    } else {
        updateUnset.templateId = 1;
        updateUnset.templateName = 1;
    }

    await planColl().updateOne(
        { _id: existingActive._id, domainId, uid },
        {
            $set: updateSet,
            ...(Object.keys(updateUnset).length ? { $unset: updateUnset } : {}),
        },
    );

    return {
        ...existingActive,
        ...updateSet,
        templateId: actor.templateId,
        templateName: actor.templateId ? actor.templateName : undefined,
    };
}

/** 将指定生效目标设为主目标（总览与考纲页默认展示）。 */
export async function setPrimaryPlan(
    domainId: string,
    uid: number,
    planId: ObjectId,
): Promise<boolean> {
    await ensurePlanIndexes();
    const target = await planColl().findOne({ _id: planId, domainId, uid, active: true });
    if (!target) return false;
    await planColl().updateMany(
        { domainId, uid, active: true, _id: { $ne: planId } },
        { $set: { isPrimary: false } },
    );
    await planColl().updateOne(
        { _id: planId, domainId, uid },
        { $set: { isPrimary: true, updatedAt: new Date() } },
    );
    return true;
}

/** 归档一条生效目标；若归档的是主目标，自动提升剩余最近目标为主目标。 */
export async function archiveActivePlan(
    domainId: string,
    uid: number,
    planId: ObjectId,
): Promise<boolean> {
    await ensurePlanIndexes();
    const target = await planColl().findOne({ _id: planId, domainId, uid, active: true });
    if (!target) return false;
    const now = new Date();
    await planColl().updateOne(
        { _id: planId, domainId, uid },
        { $set: { active: false, isPrimary: false, updatedAt: now } },
    );
    if (target.isPrimary) {
        const nextPrimary = await planColl().findOne(
            { domainId, uid, active: true },
            { sort: { updatedAt: -1 } },
        );
        if (nextPrimary) {
            await planColl().updateOne(
                { _id: nextPrimary._id, domainId, uid },
                { $set: { isPrimary: true } },
            );
        }
    }
    return true;
}

/** 重新启用一条历史归档规划作为并行生效目标（最多同时启用 MAX_ACTIVE_PLANS 个）。 */
export async function activateArchivedPlan(
    domainId: string,
    uid: number,
    planId: ObjectId,
): Promise<boolean> {
    await ensurePlanIndexes();
    const target = await planColl().findOne({ _id: planId, domainId, uid });
    if (!target) return false;
    if (target.active) return true;

    const activeCount = await planColl().countDocuments({ domainId, uid, active: true });
    if (activeCount >= MAX_ACTIVE_PLANS) {
        throw new ValidationError('max_active_plans', null, `最多同时启用 ${MAX_ACTIVE_PLANS} 个并行目标，请先归档已完成的目标`);
    }

    const now = new Date();
    await planColl().updateOne(
        { _id: planId, domainId, uid },
        { $set: { active: true, isPrimary: activeCount === 0, updatedAt: now } },
    );
    return true;
}

/** 删除一条规划记录；若删掉的是主目标，则自动提升剩余生效目标为主目标。 */
export async function deleteArchivedPlan(
    domainId: string,
    uid: number,
    planId: ObjectId,
): Promise<boolean> {
    await ensurePlanIndexes();
    const target = await planColl().findOne({ _id: planId, domainId, uid });
    if (!target) return false;

    await planColl().deleteOne({ _id: planId, domainId, uid });
    if (target.active && target.isPrimary) {
        const nextActive = await planColl().findOne(
            { domainId, uid, active: true },
            { sort: { updatedAt: -1 } },
        );
        if (nextActive) {
            await planColl().updateOne(
                { _id: nextActive._id, domainId, uid },
                { $set: { isPrimary: true } },
            );
        }
    }
    return true;
}

/** 列出教师/管理员有权查看与管理的班级规划模板。 */
export async function listPlanTemplates(
    domainId: string,
    actor: GroupActorLike,
): Promise<StudyPlanTemplateView[]> {
    if (!canManageGroups(actor)) return [];
    await ensurePlanIndexes();

    let docs: StudyPlanTemplateDoc[];
    if (managesAllGroups(actor)) {
        docs = await templateColl()
            .find({ domainId })
            .sort({ updatedAt: -1 })
            .limit(100)
            .toArray();
    } else {
        const groups = await manageableGroups(domainId, actor);
        const managedNames = groups.map((g) => g.name).filter(Boolean);
        const orClause: any[] = [{ ownerUid: actor._id }];
        if (managedNames.length) {
            orClause.push({ groupNames: { $in: managedNames } });
        }
        docs = await templateColl()
            .find({ domainId, $or: orClause })
            .sort({ updatedAt: -1 })
            .limit(100)
            .toArray();
    }

    if (!docs.length) return [];

    const ownerUids = [...new Set(docs.map((d) => d.ownerUid).filter((u) => Number.isSafeInteger(u) && u > 0))];
    const udict = ownerUids.length ? await UserModel.getList(domainId, ownerUids) : {};

    return docs.map((doc) => {
        const dateStr = formatDateInput(doc.examDate);
        return {
            id: doc._id.toHexString(),
            name: doc.name,
            groupNames: Array.isArray(doc.groupNames) ? doc.groupNames : [],
            language: doc.language,
            languageLabel: STUDY_LANGUAGE_LABELS[doc.language] || doc.language,
            examTrack: doc.examTrack,
            examLevel: doc.examLevel,
            examScope: doc.examScope,
            examScopeLabel: EXAM_SCOPE_LABELS[doc.examScope] || doc.examScope,
            badgeText: formatPlanBadge(doc),
            examDateInput: dateStr,
            examDateText: dateStr,
            weeklyQuota: {
                code: Number(doc.weeklyQuota?.code ?? 5),
                theory: Number(doc.weeklyQuota?.theory ?? 10),
                review: Number(doc.weeklyQuota?.review ?? 5),
            },
            linkedTrainingIds: (doc.linkedTrainingIds || []).map((id) => (
                id instanceof ObjectId ? id.toHexString() : String(id)
            )),
            linkedRoadmapChapters: Array.isArray(doc.linkedRoadmapChapters) ? doc.linkedRoadmapChapters : [],
            focusChapters: Array.isArray(doc.focusChapters) ? doc.focusChapters : [],
            notes: doc.notes || '',
            appliedCount: Number(doc.appliedCount || 0),
            lastAppliedText: doc.lastAppliedAt ? formatStudyDateTime(doc.lastAppliedAt) : '',
            ownerName: userNameOf(udict, doc.ownerUid),
        };
    });
}

/** 新建或更新班级规划模板（校验名称与非管理员的小组权限边界）。 */
export async function savePlanTemplate(
    domainId: string,
    ownerUid: number,
    rawInput: Record<string, unknown>,
    allowedGroupNames: Set<string> | null,
): Promise<StudyPlanTemplateDoc> {
    await ensurePlanIndexes();
    const name = String(rawInput.name ?? '').trim().slice(0, 60);
    if (!name) {
        throw new ValidationError('name', null, '模板名称不能为空');
    }

    const cleaned = sanitizePlanInput(rawInput);
    const linkedTrainingIds = parseObjectIds(cleaned.linkedTrainingIds);
    const linkedRoadmapChapters = cleaned.linkedRoadmapChapters;
    const rawGroups = parseGroupNames(rawInput.groupNames ?? rawInput.groups);
    const groupNames = allowedGroupNames === null
        ? rawGroups
        : rawGroups.filter((g) => allowedGroupNames.has(g));

    const now = new Date();
    const rawTemplateId = String(rawInput.templateId ?? rawInput.id ?? '').trim();
    if (rawTemplateId && ObjectId.isValid(rawTemplateId)) {
        const tid = new ObjectId(rawTemplateId);
        const existing = await templateColl().findOne({ _id: tid, domainId });
        if (!existing) throw new NotFoundError('StudyPlanTemplate');
        // 非全域管理员仅允许编辑本人创建的模板
        if (allowedGroupNames !== null && existing.ownerUid !== ownerUid) {
            throw new ForbiddenError();
        }
        const updateSet = {
            name,
            groupNames,
            language: cleaned.language,
            examTrack: cleaned.examTrack,
            examLevel: cleaned.examLevel,
            examScope: cleaned.examScope,
            examDate: cleaned.examDate,
            weeklyQuota: cleaned.weeklyQuota,
            linkedTrainingIds,
            linkedRoadmapChapters,
            focusChapters: cleaned.focusChapters,
            notes: cleaned.notes,
            updatedAt: now,
        };
        await templateColl().updateOne({ _id: tid, domainId }, { $set: updateSet });
        return { ...existing, ...updateSet };
    }

    const doc: StudyPlanTemplateDoc = {
        _id: new ObjectId(),
        domainId,
        ownerUid,
        name,
        groupNames,
        language: cleaned.language,
        examTrack: cleaned.examTrack,
        examLevel: cleaned.examLevel,
        examScope: cleaned.examScope,
        examDate: cleaned.examDate,
        weeklyQuota: cleaned.weeklyQuota,
        linkedTrainingIds,
        linkedRoadmapChapters,
        focusChapters: cleaned.focusChapters,
        notes: cleaned.notes,
        appliedCount: 0,
        createdAt: now,
        updatedAt: now,
    };
    await templateColl().insertOne(doc);
    return doc;
}

/** 删除班级规划模板（管理员或模板创建者本人可执行）。 */
export async function deletePlanTemplate(
    domainId: string,
    templateId: ObjectId,
    actor: GroupActorLike,
): Promise<boolean> {
    if (!canManageGroups(actor)) throw new ForbiddenError();
    await ensurePlanIndexes();
    const doc = await templateColl().findOne({ _id: templateId, domainId });
    if (!doc) return false;
    if (!managesAllGroups(actor) && doc.ownerUid !== actor._id) {
        throw new ForbiddenError();
    }
    await templateColl().deleteOne({ _id: templateId, domainId });
    return true;
}

/** 将班级规划模板批量下发到指定小组（默认保护学生已有自主规划，可选强制覆盖）。 */
export async function applyTemplateToGroups(
    domainId: string,
    templateId: ObjectId,
    actor: GroupActorLike,
    options?: { groupNames?: string[]; overwriteStudentPlan?: boolean },
): Promise<{ appliedCount: number; skippedCount: number; totalTargets: number }> {
    if (!canManageGroups(actor)) throw new ForbiddenError();
    await ensurePlanIndexes();

    const tpl = await templateColl().findOne({ _id: templateId, domainId });
    if (!tpl) throw new NotFoundError('StudyPlanTemplate');

    const requestedGroups = options?.groupNames !== undefined
        ? parseGroupNames(options.groupNames)
        : (tpl.groupNames || []);
    if (!requestedGroups.length) {
        throw new ValidationError('groupNames', null, '请至少选择一个要下发的班级小组');
    }

    const { groups } = await getTeacherManagedStudents(domainId, actor);
    const groupUidMap = new Map<string, number[]>(groups.map((g) => [g.name, g.uids]));

    const isAdmin = managesAllGroups(actor);
    const allowedTargetGroups: string[] = [];
    for (const gName of requestedGroups) {
        if (groupUidMap.has(gName)) {
            allowedTargetGroups.push(gName);
        } else if (!isAdmin) {
            throw new ForbiddenError();
        }
    }
    if (!allowedTargetGroups.length) {
        throw new ValidationError('groupNames', null, '所选班级小组不存在或无权管理');
    }

    const targetUidSet = new Set<number>();
    for (const gName of allowedTargetGroups) {
        for (const uid of groupUidMap.get(gName) || []) {
            if (Number.isSafeInteger(uid) && uid > 0) targetUidSet.add(uid);
        }
    }
    const targetUids = [...targetUidSet];
    const now = new Date();

    if (!targetUids.length) {
        await templateColl().updateOne(
            { _id: tpl._id, domainId },
            { $set: { lastAppliedAt: now, updatedAt: now } },
        );
        return { appliedCount: 0, skippedCount: 0, totalTargets: 0 };
    }

    const overwrite = Boolean(options?.overwriteStudentPlan);
    const existingActivePlans = await planColl()
        .find({ domainId, uid: { $in: targetUids }, active: true })
        .toArray();
    const activeByUid = new Map<number, StudyPlanDoc[]>();
    for (const p of existingActivePlans) {
        const arr = activeByUid.get(p.uid);
        if (arr) arr.push(p);
        else activeByUid.set(p.uid, [p]);
    }

    const templatePayload = {
        language: tpl.language,
        examTrack: tpl.examTrack,
        examLevel: tpl.examLevel,
        examScope: tpl.examScope,
        examDate: tpl.examDate ?? null,
        weeklyQuota: {
            code: Number(tpl.weeklyQuota?.code ?? 5),
            theory: Number(tpl.weeklyQuota?.theory ?? 10),
            review: Number(tpl.weeklyQuota?.review ?? 5),
        },
        linkedTrainingIds: Array.isArray(tpl.linkedTrainingIds) ? [...tpl.linkedTrainingIds] : [],
        linkedRoadmapChapters: Array.isArray(tpl.linkedRoadmapChapters) ? [...tpl.linkedRoadmapChapters] : [],
        focusChapters: Array.isArray(tpl.focusChapters) ? [...tpl.focusChapters] : [],
        notes: tpl.notes || '',
        templateId: tpl._id,
        templateName: tpl.name,
        configuredBy: actor._id,
        configuredByRole: 'teacher' as const,
        updatedAt: now,
    };

    let appliedCount = 0;
    let skippedCount = 0;
    const newDocs: StudyPlanDoc[] = [];

    if (overwrite) {
        await planColl().updateMany(
            { domainId, uid: { $in: targetUids }, active: true },
            { $set: { active: false, isPrimary: false, updatedAt: now } },
        );
        for (const uid of targetUids) {
            newDocs.push({
                _id: new ObjectId(),
                domainId,
                uid,
                active: true,
                isPrimary: true,
                ...templatePayload,
                createdAt: now,
            });
            appliedCount += 1;
        }
    } else {
        // 默认追加为并行目标：若该生已有同语言同赛道同级别生效目标则原地更新；达到 MAX_ACTIVE_PLANS 上限则跳过
        for (const uid of targetUids) {
            const list = activeByUid.get(uid) || [];
            const sameGoal = list.find((p) => (
                p.language === tpl.language
                && p.examTrack === tpl.examTrack
                && p.examLevel === tpl.examLevel
            ));
            if (sameGoal) {
                await planColl().updateOne(
                    { _id: sameGoal._id, domainId, uid },
                    { $set: templatePayload },
                );
                appliedCount += 1;
            } else if (list.length < MAX_ACTIVE_PLANS) {
                newDocs.push({
                    _id: new ObjectId(),
                    domainId,
                    uid,
                    active: true,
                    isPrimary: list.length === 0,
                    ...templatePayload,
                    createdAt: now,
                });
                appliedCount += 1;
            } else {
                skippedCount += 1;
            }
        }
    }

    if (newDocs.length) {
        await planColl().insertMany(newDocs);
    }

    await templateColl().updateOne(
        { _id: tpl._id, domainId },
        {
            $inc: { appliedCount },
            $set: { lastAppliedAt: now, updatedAt: now },
        },
    );

    return {
        appliedCount,
        skippedCount,
        totalTargets: targetUids.length,
    };
}

/** 构造「学情与考纲进度」完整分析视图模型（无规划时仍提供难度阶梯、趋势、题型对比与错题训练方向）。 */
export async function buildStudyAnalyticsView(
    domainId: string,
    uid: number,
    handler: UrlBuilder,
    uidQuery = '',
    selectedPlanId?: string,
    claimedRewardKeys?: readonly string[],
): Promise<StudyAnalyticsView> {
    await Promise.all([
        ensurePlanIndexes(),
        ensureUserBackfill(domainId, uid, 'recent90'),
    ]);

    const nowMs = Date.now();
    const thisWeekStartMs = startOfWeekUtc8(nowMs);
    const thisWeekStartOid = ObjectId.createFromTime(Math.max(0, Math.floor(thisWeekStartMs / 1000)));
    const thisWeekQueryOid = ObjectId.createFromTime(Math.max(0, Math.floor((thisWeekStartMs - 1000) / 1000)));
    const eightWeeksAgoMs = thisWeekStartMs - 7 * WEEK_MS;
    const eightWeeksAgoOid = ObjectId.createFromTime(Math.max(0, Math.floor((eightWeeksAgoMs - 1000) / 1000)));

    const [activePlanDocs, allMistakes, rawSolvedPids, rawSolvedBeforeWeekPids, recentAcRecords, weekObjectiveRecords] = await Promise.all([
        planColl().find({ domainId, uid, active: true }).sort({ isPrimary: -1, updatedAt: -1 }).limit(MAX_ACTIVE_PLANS).toArray(),
        mistakeColl().find({ domainId, uid }).sort({ updatedAt: -1 }).toArray(),
        RecordModel.coll.distinct('pid', { domainId, uid, status: STATUS.STATUS_ACCEPTED }) as Promise<unknown[]>,
        RecordModel.coll.distinct('pid', {
            domainId,
            uid,
            status: STATUS.STATUS_ACCEPTED,
            _id: { $lt: thisWeekStartOid },
        }) as Promise<unknown[]>,
        RecordModel.coll
            .find({
                domainId,
                uid,
                status: STATUS.STATUS_ACCEPTED,
                _id: { $gte: eightWeeksAgoOid },
            })
            .sort({ _id: -1 })
            .project<{ _id: ObjectId; pid: number }>({ _id: 1, pid: 1 })
            .limit(800)
            .toArray(),
        RecordModel.coll
            .find({
                domainId,
                uid,
                lang: '_',
                _id: { $gte: thisWeekQueryOid },
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            })
            .sort({ _id: -1 })
            .project<{ _id: ObjectId; pid: number; status?: number; code?: unknown; testCases?: any[] }>({
                _id: 1,
                pid: 1,
                status: 1,
                code: 1,
                testCases: 1,
            })
            .limit(400)
            .toArray(),
    ]);

    const cleanSelectedId = String(selectedPlanId || '').trim().toLowerCase();
    const activePlanDoc = (cleanSelectedId && activePlanDocs.find((d) => d._id.toHexString().toLowerCase() === cleanSelectedId))
        || activePlanDocs[0]
        || null;

    const activeMistakes = allMistakes.filter((m) => !m.archived);
    const solvedPids = [...new Set(
        (rawSolvedPids || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0),
    )];
    const solvedPidSet = new Set<number>(solvedPids);

    let planView: StudyPlanView | null = null;
    let specs: SyllabusChapterSpec[] = [];

    if (activePlanDoc) {
        const allNeededTrainingIds = [
            ...(activePlanDoc.linkedTrainingIds || []),
            ...extractRoadmapTrainingIds(activePlanDoc.linkedRoadmapChapters || []),
        ];
        const [linkedTrainingDocs, udict] = await Promise.all([
            loadTrainingsByIds(domainId, allNeededTrainingIds),
            activePlanDoc.configuredBy
                ? UserModel.getList(domainId, [activePlanDoc.configuredBy])
                : Promise.resolve({} as Record<number, any>),
        ]);
        const trainingMap = new Map<string, LinkedTrainingOption>();
        const trainingDocMap = new Map<string, any>();
        for (const tdoc of linkedTrainingDocs) {
            const opt = toLinkedTrainingOption(tdoc);
            trainingMap.set(opt.id, opt);
            trainingDocMap.set(opt.id.toLowerCase(), tdoc);
        }
        planView = toStudyPlanView(activePlanDoc, trainingMap, udict, nowMs, trainingDocMap);
        specs = buildSyllabusSpec(activePlanDoc, linkedTrainingDocs);
    }

    const neededPidSet = new Set<number>(solvedPids);
    for (const m of activeMistakes) {
        if (Number.isSafeInteger(m.pid) && m.pid > 0) neededPidSet.add(m.pid);
        for (const cpid of m.consolidation?.pids || []) {
            if (Number.isSafeInteger(cpid) && cpid > 0) neededPidSet.add(cpid);
        }
    }
    for (const spec of specs) {
        for (const pid of spec.trainingPids || []) {
            if (Number.isSafeInteger(pid) && pid > 0) neededPidSet.add(pid);
        }
    }
    for (const rec of recentAcRecords) {
        const pid = Number(rec?.pid);
        if (Number.isSafeInteger(pid) && pid > 0) neededPidSet.add(pid);
    }
    for (const rec of weekObjectiveRecords) {
        const pid = Number(rec?.pid);
        if (Number.isSafeInteger(pid) && pid > 0) neededPidSet.add(pid);
    }

    const neededPids = [...neededPidSet];
    const [neededPdocs, rawCandidatePool] = await Promise.all([
        neededPids.length
            ? ProblemModel.getMulti(domainId, { docId: { $in: neededPids } }, ANALYTICS_PROBLEM_PROJECTION).toArray()
            : Promise.resolve([] as any[]),
        ProblemModel.getMulti(domainId, { hidden: false }, ANALYTICS_PROBLEM_PROJECTION)
            .sort({ nAccept: -1, docId: -1 })
            .limit(240)
            .toArray(),
    ]);
    const targetLanguage = activePlanDoc?.language || 'cpp';
    const candidatePool = rawCandidatePool.filter((pdoc: any) => isLanguageCompatibleCandidate(targetLanguage, pdoc));

    const pdictByDocId: Record<number, any> = {};
    for (const pdoc of candidatePool) {
        const docId = Number(pdoc?.docId);
        if (Number.isSafeInteger(docId) && docId > 0) pdictByDocId[docId] = pdoc;
    }
    for (const pdoc of neededPdocs) {
        const docId = Number(pdoc?.docId);
        if (Number.isSafeInteger(docId) && docId > 0) pdictByDocId[docId] = pdoc;
    }

    const solvedPdocs = solvedPids.map((pid) => pdictByDocId[pid]).filter(Boolean);

    // 统计本周配额进度（本周自然周编程 AC 去重数、理论答对小题去重数、错题订正/巩固/掌握数）
    let quotaProgress: WeeklyQuotaProgress | null = null;
    if (activePlanDoc) {
        const weekCodePids = new Set<number>();
        const weekTheorySubKeys = new Set<string>();
        for (const rec of recentAcRecords) {
            const atMs = rec?._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN;
            if (!Number.isFinite(atMs) || atMs < thisWeekStartMs) continue;
            const pid = Number(rec.pid);
            if (!Number.isSafeInteger(pid) || pid <= 0) continue;
            const pdoc = pdictByDocId[pid];
            if (isObjectiveProblem(pdoc)) {
                for (const subKey of extractObjectiveCorrectSubKeys(pdoc, { status: STATUS.STATUS_ACCEPTED })) {
                    weekTheorySubKeys.add(`${pid}:${subKey}`);
                }
            } else {
                weekCodePids.add(pid);
            }
        }
        for (const rec of weekObjectiveRecords) {
            const atMs = rec?._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN;
            if (!Number.isFinite(atMs) || atMs < thisWeekStartMs) continue;
            const pid = Number(rec.pid);
            if (!Number.isSafeInteger(pid) || pid <= 0) continue;
            const pdoc = pdictByDocId[pid];
            if (!isObjectiveProblem(pdoc)) continue;
            for (const subKey of extractObjectiveCorrectSubKeys(pdoc, rec)) {
                weekTheorySubKeys.add(`${pid}:${subKey}`);
            }
        }

        let weekMistakesReviewed = 0;
        for (const m of activeMistakes) {
            const masteredMs = m.status === 'mastered' ? toTimestampMs(m.verifiedAt ?? m.updatedAt) : NaN;
            const fixedMs = toTimestampMs(m.fixedAt);
            const passedMs = toTimestampMs(m.consolidation?.passedAt);
            if (
                (Number.isFinite(masteredMs) && masteredMs >= thisWeekStartMs)
                || (Number.isFinite(fixedMs) && fixedMs >= thisWeekStartMs)
                || (Number.isFinite(passedMs) && passedMs >= thisWeekStartMs)
            ) {
                weekMistakesReviewed += 1;
            }
        }

        quotaProgress = computeWeeklyQuotaProgress(activePlanDoc.weeklyQuota, {
            weekCodeSolved: weekCodePids.size,
            weekTheorySolved: weekTheorySubKeys.size,
            weekMistakesReviewed,
        });
    }

    const mistakesBaseUrl = handler.url('dtoj_study_mistakes');
    const problemUrlOf = (pdoc: any) => handler.url('problem_detail', { pid: pdoc?.pid || pdoc?.docId });
    const mistakeDetailUrlOf = (id: string) => `${handler.url('dtoj_study_mistake_detail', { id })}${uidQuery}`;

    let syllabusSummary: StudyAnalyticsView['syllabusSummary'] = {
        totalChapters: 0,
        solidCount: 0,
        progressingCount: 0,
        weakCount: 0,
        unstartedCount: 0,
        coveragePct: 0,
        hotspotGapCount: 0,
    };
    let chapters: SyllabusChapterRow[] = [];

    if (activePlanDoc && specs.length) {
        const examDifficultyBand = resolveExamDifficultyBand(activePlanDoc.examTrack, activePlanDoc.examLevel, activePlanDoc.language);
        const matrix = computeSyllabusMatrix({
            specs,
            solvedPdocs,
            activeMistakes,
            focusChapters: activePlanDoc.focusChapters || [],
            mistakesBaseUrl,
            uidQuery,
            problemUrlOf,
            pdictByDocId,
            difficultyBand: examDifficultyBand,
            claimedRewardKeys,
            language: activePlanDoc.language,
        });
        syllabusSummary = matrix.summary;
        chapters = matrix.chapters;

        const solvedBeforeWeekPids = [...new Set(
            (rawSolvedBeforeWeekPids || []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0),
        )];
        const solvedBeforeWeekPdocs = solvedBeforeWeekPids.map((pid) => pdictByDocId[pid]).filter(Boolean);
        const activeMistakesBeforeWeek = activeMistakes.filter((m) => {
            const createdMs = m.createdAt instanceof Date ? m.createdAt.getTime() : 0;
            return createdMs < thisWeekStartMs;
        });
        const beforeMatrix = computeSyllabusMatrix({
            specs,
            solvedPdocs: solvedBeforeWeekPdocs,
            activeMistakes: activeMistakesBeforeWeek,
            focusChapters: activePlanDoc.focusChapters || [],
            mistakesBaseUrl,
            uidQuery,
            problemUrlOf,
            pdictByDocId,
            difficultyBand: examDifficultyBand,
            claimedRewardKeys,
            language: activePlanDoc.language,
        });
        const beforeWeekCoveragePct = beforeMatrix.summary.coveragePct;
        syllabusSummary = {
            ...matrix.summary,
            beforeWeekCoveragePct,
            weeklyGrowthPct: Math.max(0, Number((matrix.summary.coveragePct - beforeWeekCoveragePct).toFixed(1))),
        };
    }

    const directions = computeTrainingDirections({
        plan: activePlanDoc
            ? {
                language: activePlanDoc.language,
                examTrack: activePlanDoc.examTrack,
                examLevel: activePlanDoc.examLevel,
                examScope: activePlanDoc.examScope,
                examDate: activePlanDoc.examDate ?? null,
                focusChapters: activePlanDoc.focusChapters || [],
            }
            : null,
        chapters,
        specs,
        activeMistakes,
        solvedPidSet,
        candidatePool,
        pdictByDocId,
        mistakesBaseUrl,
        uidQuery,
        problemUrlOf,
        mistakeDetailUrlOf,
        nowMs,
    });

    const difficultyLadder = computeDifficultyLadder(solvedPdocs, activeMistakes, activePlanDoc?.language);

    const solvedEvents = recentAcRecords
        .map((rec) => ({
            atMs: rec?._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN,
            pid: Number(rec?.pid),
        }))
        .filter((ev) => Number.isFinite(ev.atMs) && Number.isSafeInteger(ev.pid) && ev.pid > 0);
    const growthTrend = computeGrowthTrend8Weeks(solvedEvents, activeMistakes, nowMs);

    let codeSolved = 0;
    let theorySolved = 0;
    for (const pdoc of solvedPdocs) {
        if (isObjectiveProblem(pdoc)) theorySolved += 1;
        else codeSolved += 1;
    }

    let codeMistakes = 0;
    let codeUnmastered = 0;
    let theoryMistakes = 0;
    let theoryUnmastered = 0;
    const reasonCounts = new Map<ErrorReasonKey, number>();

    for (const m of activeMistakes) {
        if (m.kind === 'objective') {
            theoryMistakes += 1;
            if (m.status === 'unmastered') theoryUnmastered += 1;
        } else if (m.kind === 'code') {
            codeMistakes += 1;
            if (m.status === 'unmastered') codeUnmastered += 1;
        }
        for (const r of new Set(m.errorReasons || [])) {
            if (!Object.hasOwn(ERROR_REASON_MAP, r)) continue;
            reasonCounts.set(r, (reasonCounts.get(r) || 0) + 1);
        }
    }

    const topErrorReasons = [...reasonCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 4)
        .map(([key, count]) => ({
            key,
            label: ERROR_REASON_MAP[key].label,
            count,
            hint: ERROR_REASON_MAP[key].hint,
        }));

    return {
        plan: planView,
        quotaProgress,
        syllabusSummary,
        chapters,
        directions,
        difficultyLadder,
        growthTrend,
        kindComparison: {
            codeSolved,
            codeMistakes,
            codeUnmastered,
            theorySolved,
            theoryMistakes,
            theoryUnmastered,
        },
        topErrorReasons,
    };
}

/** 为 `/study` 总览页提供轻量生效规划摘要（无生效规划时立即返回 null，避免额外查询）。 */
export async function getActivePlanSummary(
    domainId: string,
    uid: number,
    handler: UrlBuilder,
    uidQuery = '',
    selectedPlanId?: string,
): Promise<ActivePlanOverviewSummary | null> {
    await ensurePlanIndexes();
    const exists = await planColl().findOne(
        { domainId, uid, active: true },
        { projection: { _id: 1 } },
    );
    if (!exists) return null;

    const analytics = await buildStudyAnalyticsView(domainId, uid, handler, uidQuery, selectedPlanId);
    if (!analytics.plan || !analytics.quotaProgress) return null;

    return {
        plan: analytics.plan,
        quotaProgress: analytics.quotaProgress,
        syllabusCoveragePct: analytics.syllabusSummary.coveragePct,
        syllabusCoverageBeforeWeekPct: analytics.syllabusSummary.beforeWeekCoveragePct ?? analytics.syllabusSummary.coveragePct,
        syllabusGrowthPct: analytics.syllabusSummary.weeklyGrowthPct ?? 0,
        hotspotGapCount: analytics.syllabusSummary.hotspotGapCount,
        topDirections: analytics.directions.slice(0, 2),
    };
}

/** 批量汇总班级学生的规划摘要与本周配额达成率（O(1) 次聚合查询）。 */
export async function getBatchStudentPlanMetrics(
    domainId: string,
    uids: number[],
): Promise<Record<number, { planBadge: string; planDaysRemaining: number | null; weeklyProgressPct: number | null }>> {
    const cleanUids = [...new Set((uids || []).filter((u) => Number.isSafeInteger(u) && u > 0))];
    if (!cleanUids.length) return {};

    await ensurePlanIndexes();
    const plans = await planColl()
        .find({ domainId, uid: { $in: cleanUids }, active: true })
        .sort({ isPrimary: -1, updatedAt: -1 })
        .toArray();
    if (!plans.length) return {};

    const planByUid = new Map<number, StudyPlanDoc>();
    const activeCountByUid = new Map<number, number>();
    for (const p of plans) {
        activeCountByUid.set(p.uid, (activeCountByUid.get(p.uid) || 0) + 1);
        if (!planByUid.has(p.uid)) planByUid.set(p.uid, p);
    }
    const planUids = [...planByUid.keys()];

    const nowMs = Date.now();
    const thisWeekStartMs = startOfWeekUtc8(nowMs);
    const weekStartDate = new Date(thisWeekStartMs);
    const weekStartOid = ObjectId.createFromTime(Math.max(0, Math.floor((thisWeekStartMs - 1000) / 1000)));

    const [weekAcRecords, weekObjectiveRecords, weekReviewedMistakes] = await Promise.all([
        RecordModel.coll
            .find({
                domainId,
                uid: { $in: planUids },
                status: STATUS.STATUS_ACCEPTED,
                _id: { $gte: weekStartOid },
            })
            .project<{ _id: ObjectId; uid: number; pid: number }>({ _id: 1, uid: 1, pid: 1 })
            .toArray(),
        RecordModel.coll
            .find({
                domainId,
                uid: { $in: planUids },
                lang: '_',
                _id: { $gte: weekStartOid },
                contest: { $nin: [RecordModel.RECORD_PRETEST, RecordModel.RECORD_GENERATE] },
            })
            .project<{ _id: ObjectId; uid: number; pid: number; status?: number; code?: unknown; testCases?: any[] }>({
                _id: 1,
                uid: 1,
                pid: 1,
                status: 1,
                code: 1,
                testCases: 1,
            })
            .toArray(),
        mistakeColl()
            .find({
                domainId,
                uid: { $in: planUids },
                archived: { $ne: true },
                $or: [
                    { status: 'mastered', verifiedAt: { $gte: weekStartDate } },
                    { status: 'mastered', verifiedAt: { $exists: false }, updatedAt: { $gte: weekStartDate } },
                    { fixedAt: { $gte: weekStartDate } },
                    { 'consolidation.passedAt': { $gte: weekStartDate } },
                ],
            })
            .project<{ uid: number }>({ uid: 1 })
            .toArray(),
    ]);

    const allPidSet = new Set<number>();
    const validAcRecords: Array<{ uid: number; pid: number }> = [];
    for (const rec of weekAcRecords) {
        const atMs = rec?._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN;
        if (!Number.isFinite(atMs) || atMs < thisWeekStartMs) continue;
        const pid = Number(rec.pid);
        if (!Number.isSafeInteger(pid) || pid <= 0) continue;
        allPidSet.add(pid);
        validAcRecords.push({ uid: rec.uid, pid });
    }
    const validObjectiveRecords: Array<{ uid: number; pid: number; status?: number; code?: unknown; testCases?: any[] }> = [];
    for (const rec of weekObjectiveRecords) {
        const atMs = rec?._id instanceof ObjectId ? rec._id.getTimestamp().getTime() : NaN;
        if (!Number.isFinite(atMs) || atMs < thisWeekStartMs) continue;
        const pid = Number(rec.pid);
        if (!Number.isSafeInteger(pid) || pid <= 0) continue;
        allPidSet.add(pid);
        validObjectiveRecords.push({ uid: rec.uid, pid, status: rec.status, code: rec.code, testCases: rec.testCases });
    }

    const pdocById = new Map<number, any>();
    if (allPidSet.size) {
        const pdocs = await ProblemModel.getMulti(
            domainId,
            { docId: { $in: [...allPidSet] } },
            ['docId', 'config'] as any,
        ).toArray();
        for (const pdoc of pdocs) {
            pdocById.set(Number(pdoc.docId), pdoc);
        }
    }

    const weekCodeByUid = new Map<number, Set<number>>();
    const weekTheorySubKeysByUid = new Map<number, Set<string>>();
    for (const rec of validAcRecords) {
        const pdoc = pdocById.get(rec.pid);
        if (isObjectiveProblem(pdoc)) {
            let set = weekTheorySubKeysByUid.get(rec.uid);
            if (!set) {
                set = new Set<string>();
                weekTheorySubKeysByUid.set(rec.uid, set);
            }
            for (const subKey of extractObjectiveCorrectSubKeys(pdoc, { status: STATUS.STATUS_ACCEPTED })) {
                set.add(`${rec.pid}:${subKey}`);
            }
        } else {
            let set = weekCodeByUid.get(rec.uid);
            if (!set) {
                set = new Set<number>();
                weekCodeByUid.set(rec.uid, set);
            }
            set.add(rec.pid);
        }
    }
    for (const rec of validObjectiveRecords) {
        const pdoc = pdocById.get(rec.pid);
        if (!isObjectiveProblem(pdoc)) continue;
        const correctKeys = extractObjectiveCorrectSubKeys(pdoc, rec);
        if (!correctKeys.length) continue;
        let set = weekTheorySubKeysByUid.get(rec.uid);
        if (!set) {
            set = new Set<string>();
            weekTheorySubKeysByUid.set(rec.uid, set);
        }
        for (const subKey of correctKeys) {
            set.add(`${rec.pid}:${subKey}`);
        }
    }

    const weekReviewedByUid = new Map<number, number>();
    for (const m of weekReviewedMistakes) {
        weekReviewedByUid.set(m.uid, (weekReviewedByUid.get(m.uid) || 0) + 1);
    }

    const result: Record<number, { planBadge: string; planDaysRemaining: number | null; weeklyProgressPct: number | null }> = {};
    for (const [uid, plan] of planByUid.entries()) {
        const qp = computeWeeklyQuotaProgress(plan.weeklyQuota, {
            weekCodeSolved: weekCodeByUid.get(uid)?.size || 0,
            weekTheorySolved: weekTheorySubKeysByUid.get(uid)?.size || 0,
            weekMistakesReviewed: weekReviewedByUid.get(uid) || 0,
        });
        const extraCount = Math.max(0, (activeCountByUid.get(uid) || 1) - 1);
        const baseBadge = formatPlanBadge(plan);
        result[uid] = {
            planBadge: extraCount > 0 ? `${baseBadge} +${extraCount}` : baseBadge,
            planDaysRemaining: computeDaysRemaining(plan.examDate, nowMs),
            weeklyProgressPct: qp.overallPct,
        };
    }

    return result;
}

/** 获取学生全部生效学习规划的错题统计口径（支持当前选中目标与全部生效目标并集）。 */
export async function getActivePlanMistakeScopes(
    domainId: string,
    uid: number,
    selectedPlanId?: string,
): Promise<{
    selected: (PlanMistakeScopeContext & { id: string; badgeText: string }) | null;
    all: Array<PlanMistakeScopeContext & { id: string; badgeText: string }>;
}> {
    await ensurePlanIndexes();
    const activeDocs = await planColl()
        .find({ domainId, uid, active: true })
        .sort({ isPrimary: -1, updatedAt: -1 })
        .limit(MAX_ACTIVE_PLANS)
        .toArray();
    if (!activeDocs.length) return { selected: null, all: [] };

    const allNeededIds: ObjectId[] = [];
    for (const doc of activeDocs) {
        for (const tid of doc.linkedTrainingIds || []) allNeededIds.push(tid);
        for (const tid of extractRoadmapTrainingIds(doc.linkedRoadmapChapters || [])) allNeededIds.push(tid);
    }
    const allTrainings = allNeededIds.length ? await loadTrainingsByIds(domainId, allNeededIds) : [];
    const trainingById = new Map<string, any>();
    for (const t of allTrainings) trainingById.set(trainingIdHex(t).toLowerCase(), t);

    const scopes = activeDocs.map((doc) => {
        const docIds = new Set<string>([
            ...(doc.linkedTrainingIds || []).map((id) => id.toHexString().toLowerCase()),
            ...extractRoadmapTrainingIds(doc.linkedRoadmapChapters || []).map((id) => id.toHexString().toLowerCase()),
        ]);
        const docTrainings = [...docIds].map((id) => trainingById.get(id)).filter(Boolean);
        const specs = buildSyllabusSpec(doc, docTrainings);

        const trainingPidSet = new Set<number>();
        const syllabusFamilies = new Set<string>();
        for (const spec of specs) {
            for (const pid of spec.trainingPids || []) {
                if (Number.isSafeInteger(pid) && pid > 0) trainingPidSet.add(pid);
            }
            for (const fam of spec.tagFamilies || []) {
                if (fam) syllabusFamilies.add(fam);
            }
        }
        return {
            id: doc._id.toHexString(),
            badgeText: formatPlanBadge(doc),
            language: doc.language,
            examTrack: doc.examTrack,
            examLevel: doc.examLevel,
            examScope: doc.examScope,
            trainingPidSet,
            syllabusFamilies,
        };
    });

    const cleanSelected = String(selectedPlanId || '').trim().toLowerCase();
    const selected = (cleanSelected && scopes.find((s) => s.id.toLowerCase() === cleanSelected))
        || scopes[0]
        || null;

    return { selected, all: scopes };
}

/** 兼容旧调用：获取当前选中/主目标的错题统计口径。 */
export async function getActivePlanMistakeScope(
    domainId: string,
    uid: number,
    selectedPlanId?: string,
): Promise<(PlanMistakeScopeContext & { badgeText: string }) | null> {
    const { selected } = await getActivePlanMistakeScopes(domainId, uid, selectedPlanId);
    return selected;
}
