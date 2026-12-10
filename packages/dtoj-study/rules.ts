import * as yaml from 'js-yaml';
import { STATUS, STATUS_SHORT_TEXTS } from '@hydrooj/common';
import { splitObjectiveQuestions } from '../dtoj-ui/homeworkObjective';
import { tagFamily } from '../dtoj-ui/problemTag';
import { chapterGespLevel, chapterScratchStage, gesp1TheoryTopics, gespLevelLabel } from '../dtoj-training/data';
import {
    ERROR_REASON_MAP,
    MISTAKE_KIND_LABELS,
    MISTAKE_STATUS_META,
    tagFamilyLabel,
} from './types';
import type {
    DistributionBar,
    ErrorReasonKey,
    ErrorReasonOption,
    ExamScope,
    ExamTrack,
    ExtractedObjectiveResult,
    MistakeCardView,
    MistakeDisplayEntry,
    MistakeKind,
    MistakePaperGroupView,
    MistakeSource,
    MistakeStatus,
    ObjectiveSubMistake,
    ProblemStudyMeta,
    StudyLanguage,
    StudyMistakeDoc,
    StudyOverviewStats,
    TeacherPendingDisplayEntry,
    TeacherPendingItem,
    TeacherPendingPaperGroupView,
    WeakTopicRow,
    WeeklyTrendPoint,
} from './types';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const UTC8_OFFSET_MS = 8 * 3_600_000;

const GESP_TAG_RE = /^GESP\s*([一二三四五六七八1-8])级$/i;
const GESP_ANY_TEXT_RE = /GESP(?:\s*\d{4,6})?\s*([一二三四五六七八1-8])级/ig;
const GESP_PID_PREFIX_RE = /^(?:G|GPY)([1-8])T\d+/i;
const GESP_CN_TO_NUM: Record<string, string> = {
    一: '1',
    二: '2',
    三: '3',
    四: '4',
    五: '5',
    六: '6',
    七: '7',
    八: '8',
};
const GESP_LEVEL_ORDER = ['1', '2', '3', '4', '5', '6', '7', '8', 'adv'];

const THEORY_TOPIC_LOOKUP = new Map<string, string>();
const THEORY_TOPIC_NAME_BY_ID = new Map<string, string>();
for (const topic of gesp1TheoryTopics) {
    THEORY_TOPIC_LOOKUP.set(topic.id.toLowerCase(), topic.id);
    THEORY_TOPIC_LOOKUP.set(topic.name.trim().toLowerCase(), topic.id);
    THEORY_TOPIC_NAME_BY_ID.set(topic.id, topic.name.trim());
}

/** 将数字码（'3'/'adv'）或中文考级文案（'GESP三级'/'GESP202609三级客观题'/'竞赛进阶'）归一化为标准级别码。 */
export function normalizeGespLevelCode(raw: unknown): string {
    const text = String(raw ?? '').trim();
    if (!text) return '';
    if (GESP_LEVEL_ORDER.includes(text)) return text;
    if (/竞赛进阶|提高|省选|noip|csp-s/i.test(text)) return 'adv';
    const m = text.match(/GESP(?:\s*\d{4,6})?\s*([一二三四五六七八1-8])级/i);
    if (m) return GESP_CN_TO_NUM[m[1]] || m[1];
    return '';
}

/** 从任意文本（如题目标题或长标签）中提取所有提及的 GESP 考级码。 */
export function extractGespLevelsFromText(text: unknown): string[] {
    const raw = String(text ?? '');
    if (!raw) return [];
    const out = new Set<string>();
    for (const m of raw.matchAll(GESP_ANY_TEXT_RE)) {
        const num = GESP_CN_TO_NUM[m[1]] || m[1];
        if (num && GESP_LEVEL_ORDER.includes(num)) out.add(num);
    }
    return GESP_LEVEL_ORDER.filter((lv) => out.has(lv));
}

/** 噪音过滤后的有效编程失败状态（包含 WA/TLE/MLE/OLE/RE/CE，排除待评测、系统异常及 Hack 状态） */
const NOISE_FREE_FAILURE_STATUSES = new Set<number>([
    STATUS.STATUS_WRONG_ANSWER,
    STATUS.STATUS_TIME_LIMIT_EXCEEDED,
    STATUS.STATUS_MEMORY_LIMIT_EXCEEDED,
    STATUS.STATUS_OUTPUT_LIMIT_EXCEEDED,
    STATUS.STATUS_RUNTIME_ERROR,
    STATUS.STATUS_COMPILE_ERROR,
]);

/** 永远不自动收入错题本的状态（AC、评测中、系统/忽略/格式/Hack 评测记录） */
const NON_CAPTURABLE_STATUSES = new Set<number>([
    STATUS.STATUS_ACCEPTED,
    STATUS.STATUS_WAITING,
    STATUS.STATUS_FETCHED,
    STATUS.STATUS_COMPILING,
    STATUS.STATUS_JUDGING,
    STATUS.STATUS_SYSTEM_ERROR,
    STATUS.STATUS_CANCELED,
    STATUS.STATUS_IGNORED,
    STATUS.STATUS_ETC,
    STATUS.STATUS_FORMAT_ERROR,
    STATUS.STATUS_HACK_SUCCESSFUL,
    STATUS.STATUS_HACK_UNSUCCESSFUL,
]);

const OBJECTIVE_CASE_MESSAGES = new Set(['Correct', 'Incorrect', 'Partially Correct', 'No answer']);

function isPlainObject(value: unknown): value is Record<string, any> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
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

/** 解析题目 config（兼容已解析对象与 YAML 字符串），识别是否为客观题并提取标准答案映射。 */
export function parseObjectiveConfig(config: unknown): { isObjective: boolean; answers: Record<string, unknown> } {
    let parsed: unknown = config;
    if (typeof config === 'string') {
        if (!config.trim()) return { isObjective: false, answers: {} };
        try {
            parsed = yaml.load(config);
        } catch {
            return { isObjective: false, answers: {} };
        }
    }
    if (!isPlainObject(parsed)) return { isObjective: false, answers: {} };
    const isObjective = String(parsed.type || '').trim().toLowerCase() === 'objective';
    if (!isObjective) return { isObjective: false, answers: {} };
    const answers = isPlainObject(parsed.answers) ? parsed.answers : {};
    return { isObjective: true, answers };
}

/** 判断题目是否为客观理论题。 */
export function isObjectiveProblem(pdoc: any): boolean {
    if (!pdoc) return false;
    return parseObjectiveConfig(pdoc.config).isObjective;
}

/** 将 Hydro 客观题标准答案或作答值格式化为人类可读字符串（如 `"A"`、`"A, B"`）。 */
export function formatObjectiveAnswer(ans: unknown): string {
    if (ans === null || ans === undefined) return '';
    if (Array.isArray(ans)) {
        // Hydro 标准答案格式：[stdAns, score]，其中第二项为分值数字
        if (ans.length === 2 && typeof ans[1] === 'number') {
            return formatObjectiveAnswer(ans[0]);
        }
        return ans
            .map((item) => formatObjectiveAnswer(item))
            .filter(Boolean)
            .join(', ');
    }
    if (isPlainObject(ans)) {
        // Hydro 选项分值映射格式：{ A: 2, B: 0 }
        return Object.entries(ans)
            .filter(([, score]) => Number(score) > 0)
            .map(([option]) => String(option).trim())
            .filter(Boolean)
            .join(', ');
    }
    return String(ans).trim();
}

/** 按 hydrojudge 客观题判题规则直接比对作答与标准答案（用于 testCases 缺失时的兜底）。 */
function isObjectiveAnswerCorrect(stdInfo: unknown, studentVal: unknown): boolean {
    if (studentVal === undefined || studentVal === null) return false;
    if (Array.isArray(studentVal) && !studentVal.length) return false;
    const rawStudentText = Array.isArray(studentVal)
        ? studentVal.map((v) => String(v ?? '').trim()).filter(Boolean).join(',')
        : String(studentVal).trim();
    if (!rawStudentText) return false;

    if (Array.isArray(stdInfo)) {
        const stdAns = (stdInfo.length === 2 && typeof stdInfo[1] === 'number') ? stdInfo[0] : stdInfo;
        if (Array.isArray(stdAns)) {
            const stdSet = new Set(stdAns.map((v) => String(v ?? '').trim()).filter(Boolean));
            const usrArr = Array.isArray(studentVal) ? studentVal : [studentVal];
            const usrSet = new Set(usrArr.map((v) => String(v ?? '').trim()).filter(Boolean));
            if (stdSet.size !== usrSet.size) return false;
            for (const item of usrSet) {
                if (!stdSet.has(item)) return false;
            }
            return stdSet.size > 0;
        }
        return String(stdAns ?? '').trim() === rawStudentText;
    }
    if (isPlainObject(stdInfo)) {
        return Number(stdInfo[rawStudentText]) > 0;
    }
    return String(stdInfo ?? '').trim() === rawStudentText;
}

/** 从客观题评测记录中拆分各小题的正误详情与题干片段。 */
export function extractObjectiveMistakes(pdoc: any, rdoc: any): ExtractedObjectiveResult {
    const parsed = parseObjectiveConfig(pdoc?.config);
    if (!parsed.isObjective) {
        return { isObjective: false, wrongItems: [], correctKeys: [] };
    }
    const answers = parsed.answers;
    const answerKeys = Object.keys(answers);
    if (!answerKeys.length) {
        return { isObjective: true, wrongItems: [], correctKeys: [] };
    }

    // 解析学生提交的 YAML 答案映射
    let submitted: Record<string, unknown> = {};
    if (typeof rdoc?.code === 'string' && rdoc.code.trim()) {
        try {
            const loaded = yaml.load(rdoc.code);
            if (isPlainObject(loaded)) submitted = loaded;
        } catch {
            submitted = {};
        }
    } else if (isPlainObject(rdoc?.code)) {
        submitted = rdoc.code;
    }

    // 按 hydrojudge/src/judge/objective.ts 规则从 testCases 还原每道小题的评测状态
    const tcStatusByKey = new Map<string, number>();
    const testCases = Array.isArray(rdoc?.testCases) ? rdoc.testCases : [];
    for (const tc of testCases) {
        if (!tc || tc.subtaskId === undefined || tc.subtaskId === null) continue;
        const answerKey = tc.id ? `${tc.subtaskId}-${tc.id}` : String(tc.subtaskId);
        if (typeof tc.status === 'number') {
            tcStatusByKey.set(answerKey, tc.status);
        }
    }

    // 尝试拆分题面获取各小题题号、预览与 Markdown，题面非标准时安全降级
    const splitMap = new Map<string, { number: number; preview: string; markdown: string }>();
    if (typeof pdoc?.content === 'string' && pdoc.content.trim()) {
        try {
            const questions = splitObjectiveQuestions(pdoc.content, answers);
            for (const q of questions) {
                const md = q.content.zh || q.content.en || Object.values(q.content)[0] || '';
                splitMap.set(q.answerKey, {
                    number: q.number,
                    preview: q.preview,
                    markdown: md,
                });
            }
        } catch {
            // 非标准题面格式允许静默降级
        }
    }

    const fallbackTitle = String(pdoc?.title || '理论题').trim() || '理论题';
    const hasSubmitted = Object.keys(submitted).length > 0;
    const wrongItems: ObjectiveSubMistake[] = [];
    const correctKeys: string[] = [];

    for (const [index, answerKey] of answerKeys.entries()) {
        let isCorrect: boolean;
        if (tcStatusByKey.has(answerKey)) {
            isCorrect = tcStatusByKey.get(answerKey) === STATUS.STATUS_ACCEPTED;
        } else if (!tcStatusByKey.size && !hasSubmitted && rdoc?.status === STATUS.STATUS_ACCEPTED) {
            isCorrect = true;
        } else {
            isCorrect = isObjectiveAnswerCorrect(answers[answerKey], submitted[answerKey]);
        }

        if (isCorrect) {
            correctKeys.push(answerKey);
            continue;
        }

        const split = splitMap.get(answerKey);
        wrongItems.push({
            answerKey,
            questionNumber: split?.number ?? (index + 1),
            preview: split?.preview || fallbackTitle,
            studentAnswer: formatObjectiveAnswer(submitted[answerKey]),
            correctAnswer: formatObjectiveAnswer(answers[answerKey]),
            markdown: split?.markdown || '',
        });
    }

    wrongItems.sort((a, b) => a.questionNumber - b.questionNumber);
    return { isObjective: true, wrongItems, correctKeys };
}

/**
 * 轻量提取单次客观题提交中答对的小题键（无需拆分 Markdown 题干，适用于周训练量统计）。
 * - 整卷 AC 时直接返回全部标准答案键（答案表为空时兜底返回 `['1']`）；
 * - 非 AC 终态提交优先按 `testCases` 判定各小题，缺失时回退比对 `rdoc.code` YAML 作答；
 * - 评测中/系统异常/忽略等非终态或非客观题返回空数组。
 */
export function extractObjectiveCorrectSubKeys(pdoc: any, rdoc: any): string[] {
    const parsed = parseObjectiveConfig(pdoc?.config);
    if (!parsed.isObjective || !rdoc) return [];
    const answers = parsed.answers;
    const answerKeys = Object.keys(answers);

    if (rdoc.status === STATUS.STATUS_ACCEPTED) {
        return answerKeys.length ? answerKeys : ['1'];
    }
    if (typeof rdoc.status === 'number' && NON_CAPTURABLE_STATUSES.has(rdoc.status)) {
        return [];
    }

    const tcStatusByKey = new Map<string, number>();
    const testCases = Array.isArray(rdoc.testCases) ? rdoc.testCases : [];
    for (const tc of testCases) {
        if (!tc || tc.subtaskId === undefined || tc.subtaskId === null) continue;
        const answerKey = tc.id ? `${tc.subtaskId}-${tc.id}` : String(tc.subtaskId);
        if (typeof tc.status === 'number') {
            tcStatusByKey.set(answerKey, tc.status);
        }
    }

    if (!answerKeys.length) {
        const out: string[] = [];
        for (const [k, st] of tcStatusByKey.entries()) {
            if (st === STATUS.STATUS_ACCEPTED) out.push(k);
        }
        return out;
    }

    let submitted: Record<string, unknown> | null = null;
    const getSubmitted = (): Record<string, unknown> => {
        if (submitted !== null) return submitted;
        submitted = {};
        if (typeof rdoc.code === 'string' && rdoc.code.trim()) {
            try {
                const loaded = yaml.load(rdoc.code);
                if (isPlainObject(loaded)) submitted = loaded;
            } catch {
                submitted = {};
            }
        } else if (isPlainObject(rdoc.code)) {
            submitted = rdoc.code;
        }
        return submitted;
    };

    const correctKeys: string[] = [];
    for (const answerKey of answerKeys) {
        if (tcStatusByKey.has(answerKey)) {
            if (tcStatusByKey.get(answerKey) === STATUS.STATUS_ACCEPTED) {
                correctKeys.push(answerKey);
            }
        } else if (isObjectiveAnswerCorrect(answers[answerKey], getSubmitted()[answerKey])) {
            correctKeys.push(answerKey);
        }
    }
    return correctKeys;
}

/** 仅对有学习价值的编程题失败状态（WA / TLE / MLE / OLE / RE / CE）返回 true。 */
export function isNoiseFreeProgrammingFailure(status: number): boolean {
    return NOISE_FREE_FAILURE_STATUSES.has(status);
}

/** 判断是否为虚拟比赛 ID（如自测 PRETEST / 数据生成 GENERATE 等 0000...）。 */
export function isVirtualContestId(contest: unknown): boolean {
    if (!contest) return false;
    const hex = typeof contest === 'object' && contest !== null && typeof (contest as any).toHexString === 'function'
        ? (contest as { toHexString: () => string }).toHexString()
        : String(contest).trim();
    return hex.startsWith('0000');
}

/** 根据评测记录上下文判定错题来源（课堂练习 > 作业 > 真实比赛 > 日常刷题）。 */
export function resolveRecordMistakeSource(rdoc: any): Exclude<MistakeSource, 'manual'> {
    const origin = String(rdoc?.submissionOrigin || '').trim();
    const classroomId = rdoc?.submissionClassroomId;
    const hasClassroomId = Boolean(
        classroomId
        && (typeof classroomId === 'object' && typeof classroomId.toHexString === 'function'
            ? classroomId.toHexString().trim()
            : String(classroomId).trim()),
    );
    if (origin === 'classroom' || hasClassroomId) return 'classroom';
    if (origin === 'homework') return 'homework';
    if (rdoc?.contest && !isVirtualContestId(rdoc.contest)) {
        const hex = typeof rdoc.contest === 'object' && typeof rdoc.contest.toHexString === 'function'
            ? rdoc.contest.toHexString().trim()
            : String(rdoc.contest).trim();
        if (hex) return 'contest';
    }
    return 'auto_fail';
}

/** 判断错题来源是否属于严格考核场景（比赛或作业）。 */
export function isStrictExamSource(source: MistakeSource): boolean {
    return source === 'contest' || source === 'homework';
}

const MISTAKE_SOURCE_PRIORITY: Record<MistakeSource, number> = {
    auto_fail: 1,
    manual: 1,
    classroom: 2,
    contest: 3,
    homework: 4,
};

/** 合并错题来源优先级（homework > contest > classroom > auto_fail），确保高优先级不被低优先级覆盖。 */
export function pickHigherPriorityMistakeSource(
    current: MistakeSource,
    incoming: Exclude<MistakeSource, 'manual'>,
): MistakeSource {
    return MISTAKE_SOURCE_PRIORITY[incoming] > (MISTAKE_SOURCE_PRIORITY[current] ?? 0)
        ? incoming
        : current;
}

/** 日常/课堂/作业编程题在 AC 后仍永久留存错题本的累计失败次数门槛（1~3 次内自行调通 AC 静默清理，≥ 4 次留存）。 */
export const CODE_MISTAKE_PERSIST_FAIL_THRESHOLD = 4;

/** 历史回扫编程题是否应收录进错题本（与实时采集+1~3次失败AC自动清理口径一致；比赛仍为错1次即留存）。 */
export function shouldBackfillCodeMistake(params: {
    hasAc: boolean;
    noiseFreeFailCount: number;
    strictExamFailCount: number;
}): boolean {
    return params.strictExamFailCount > 0
        || (!params.hasAc && params.noiseFreeFailCount >= 1)
        || params.noiseFreeFailCount >= CODE_MISTAKE_PERSIST_FAIL_THRESHOLD;
}

/** 实时 AC 时判断是否应静默清理「日常/课堂/作业失败不足 4 次且无人工痕迹」的临时错题记录（比赛/手动收录不清理）。 */
export function shouldCleanupSingleFailOnAc(
    doc: Pick<StudyMistakeDoc, 'source' | 'wrongCount' | 'relapseCount' | 'studentNote' | 'teacherNotes' | 'consolidation'>,
): boolean {
    if (doc.source !== 'auto_fail' && doc.source !== 'classroom' && doc.source !== 'homework') return false;
    if ((doc.wrongCount || 0) >= CODE_MISTAKE_PERSIST_FAIL_THRESHOLD) return false;
    if ((doc.relapseCount || 0) !== 0) return false;
    if (String(doc.studentNote || '').trim()) return false;
    if (doc.teacherNotes && doc.teacherNotes.length > 0) return false;
    if (doc.consolidation?.assignedBy === 'teacher') return false;
    return true;
}

/** 判断客观题错题小题是否应自动收入错题本（作业/比赛含空白未答；日常/课堂仅收录实际选错的小题）。 */
export function shouldCaptureObjectiveWrongItem(
    wrong: Pick<ObjectiveSubMistake, 'studentAnswer'>,
    source: MistakeSource,
): boolean {
    if (String(wrong?.studentAnswer || '').trim()) return true;
    return isStrictExamSource(source);
}

/** 判断编程题提交是否应自动收录进错题本（排除 AC 与非终态/系统异常）。 */
export function shouldAutoCaptureProgramming(rdoc: any, isContestOrHomework: boolean): boolean {
    if (!rdoc || typeof rdoc.status !== 'number') return false;
    if (NON_CAPTURABLE_STATUSES.has(rdoc.status)) return false;
    if (isNoiseFreeProgrammingFailure(rdoc.status)) return true;
    if (isContestOrHomework) {
        const score = typeof rdoc.score === 'number' ? rdoc.score : 0;
        return score < 100;
    }
    return false;
}

/** 提取题目的规范标签族、GESP 等级、理论专项与难度元信息。 */
export function extractProblemMeta(pdoc: any): ProblemStudyMeta {
    const tags: string[] = Array.isArray(pdoc?.tag)
        ? pdoc.tag.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)
        : [];

    const builtinFamilies: string[] = [];
    const rawFamilies: string[] = [];
    const seenBuiltin = new Set<string>();
    const seenRaw = new Set<string>();
    const gespSet = new Set<string>();
    let theoryTopic = '';

    for (const tag of tags) {
        const gespMatch = tag.match(GESP_TAG_RE);
        if (gespMatch) {
            const rawLevel = gespMatch[1];
            const normalized = GESP_CN_TO_NUM[rawLevel] || rawLevel;
            if (normalized) gespSet.add(normalized);
        } else {
            for (const lv of extractGespLevelsFromText(tag)) gespSet.add(lv);
        }

        const chapterLevel = chapterGespLevel(tag);
        if (chapterLevel) gespSet.add(chapterLevel);

        if (!theoryTopic) {
            const matchedTopic = THEORY_TOPIC_LOOKUP.get(tag.toLowerCase());
            if (matchedTopic) theoryTopic = matchedTopic;
        }

        if (gespMatch) continue;
        const family = tagFamily(tag);
        if (!family || isNoiseKnowledgeTag(family)) continue;
        if (family.startsWith('raw:')) {
            if (!seenRaw.has(family)) {
                seenRaw.add(family);
                rawFamilies.push(family);
            }
        } else if (!seenBuiltin.has(family)) {
            seenBuiltin.add(family);
            builtinFamilies.push(family);
        }
    }

    // 标题中明确包含 GESP 级别（如 GESP202609三级客观题 / GESP三级理论专项卷）或题号前缀（如 G3T03-Q001 / GPY2T01-Q001）时补齐考级
    for (const lv of extractGespLevelsFromText(pdoc?.title)) {
        gespSet.add(lv);
    }
    const pidPrefixMatch = String(pdoc?.pid || '').trim().match(GESP_PID_PREFIX_RE);
    if (pidPrefixMatch?.[1] && GESP_LEVEL_ORDER.includes(pidPrefixMatch[1])) {
        gespSet.add(pidPrefixMatch[1]);
    }

    const tagFamilies = [...builtinFamilies, ...rawFamilies].slice(0, 4);
    const gespLevels = GESP_LEVEL_ORDER.filter((lv) => gespSet.has(lv));
    const difficulty = Number(pdoc?.difficulty) || 0;

    return {
        tagFamilies,
        gespLevels,
        theoryTopic,
        difficulty,
    };
}

/** 清洗并校验错因标签列表（支持数组或逗号分隔字符串，去重后最多保留 3 项）。 */
export function sanitizeErrorReasons(raw: unknown): ErrorReasonKey[] {
    let tokens: string[] = [];
    if (Array.isArray(raw)) {
        tokens = raw.flatMap((item) => String(item ?? '').split(/[,，\r\n]+/));
    } else if (typeof raw === 'string') {
        tokens = raw.split(/[,，\r\n]+/);
    } else {
        return [];
    }

    const result: ErrorReasonKey[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
        const key = token.trim();
        if (!key || seen.has(key)) continue;
        if (!Object.hasOwn(ERROR_REASON_MAP, key)) continue;
        seen.add(key);
        result.push(key as ErrorReasonKey);
        if (result.length >= 3) break;
    }
    return result;
}

/** 清洗自定义错题分组名称（支持数组或中英文逗号/换行分隔，单项最多 20 字，去重最多 5 个）。 */
export function sanitizeFolders(raw: unknown): string[] {
    let tokens: string[] = [];
    if (Array.isArray(raw)) {
        tokens = raw.flatMap((item) => String(item ?? '').split(/[,，\r\n]+/));
    } else if (typeof raw === 'string') {
        tokens = raw.split(/[,，\r\n]+/);
    } else {
        return [];
    }

    const result: string[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
        const name = token.trim().slice(0, 20).trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        result.push(name);
        if (result.length >= 5) break;
    }
    return result;
}

/** 原题再次作答后的状态流转计算（含比赛/作业场景下的已掌握复发）。 */
export function computeStatusAfterOwnAttempt(
    current: MistakeStatus,
    accepted: boolean,
    isContestOrHomework: boolean,
): { nextStatus: MistakeStatus; relapsed: boolean } {
    if (accepted) {
        if (current === 'unmastered') {
            return { nextStatus: 'consolidating', relapsed: false };
        }
        return { nextStatus: current, relapsed: false };
    }
    if (current === 'mastered' && isContestOrHomework) {
        return { nextStatus: 'unmastered', relapsed: true };
    }
    return { nextStatus: current, relapsed: false };
}

/** 巩固迁移题作答后的状态流转计算（仅在待巩固状态下生效）。 */
export function computeStatusAfterConsolidationAttempt(
    current: MistakeStatus,
    accepted: boolean,
): { nextStatus: MistakeStatus; passed: boolean } {
    if (current !== 'consolidating') {
        return { nextStatus: current, passed: false };
    }
    if (accepted) {
        return { nextStatus: 'pending_review', passed: true };
    }
    return { nextStatus: 'consolidating', passed: false };
}

/** 计算给定时间戳所在 UTC+8 自然周的周一 00:00:00 对应 UTC 毫秒数。 */
function startOfWeekUtc8(nowMs: number): number {
    const shifted = new Date(nowMs + UTC8_OFFSET_MS);
    const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // 周一=0 .. 周日=6
    return Date.UTC(
        shifted.getUTCFullYear(),
        shifted.getUTCMonth(),
        shifted.getUTCDate() - dayOfWeek,
    ) - UTC8_OFFSET_MS;
}

/** 聚合错题本总览统计：KPI、多维分布、近 4 周趋势与薄弱专题排行。 */
export function computeOverviewStats(mistakes: StudyMistakeDoc[], nowMs?: number): StudyOverviewStats {
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const active = (mistakes || []).filter((item) => !item?.archived);
    const totalActive = active.length;

    let unmasteredCount = 0;
    let consolidatingCount = 0;
    let pendingReviewCount = 0;
    let masteredCount = 0;

    const weekStart = now - WEEK_MS;
    const prevWeekStart = now - 2 * WEEK_MS;
    let weekNewCount = 0;
    let prevWeekNewCount = 0;
    let weekMasteredCount = 0;
    let prevWeekMasteredCount = 0;

    const familyStats = new Map<string, { total: number; unmastered: number; consolidating: number }>();
    const reasonStats = new Map<string, { count: number; unmastered: number }>();
    const kindStats = new Map<MistakeKind, { count: number; unmastered: number }>();
    const gespStats = new Map<string, { count: number; unmastered: number }>();

    // 近 4 周（UTC+8 周一为界）趋势桶
    const thisWeekStart = startOfWeekUtc8(now);
    const trendLabels = ['3周前', '2周前', '上周', '本周'];
    const trendStarts = [0, 1, 2, 3].map((i) => thisWeekStart - (3 - i) * WEEK_MS);
    const weeklyTrend: WeeklyTrendPoint[] = trendStarts.map((start, i) => ({
        label: trendLabels[i],
        startIso: new Date(start + UTC8_OFFSET_MS).toISOString().slice(0, 10),
        added: 0,
        mastered: 0,
    }));

    for (const item of active) {
        const isUnmastered = item.status === 'unmastered';
        const isConsolidating = item.status === 'consolidating';
        if (isUnmastered) unmasteredCount += 1;
        else if (isConsolidating) consolidatingCount += 1;
        else if (item.status === 'pending_review') pendingReviewCount += 1;
        else if (item.status === 'mastered') masteredCount += 1;

        const createdMs = toTimestampMs(item.createdAt);
        if (Number.isFinite(createdMs)) {
            if (createdMs >= weekStart && createdMs <= now) weekNewCount += 1;
            else if (createdMs >= prevWeekStart && createdMs < weekStart) prevWeekNewCount += 1;

            for (let i = 0; i < 4; i += 1) {
                if (createdMs >= trendStarts[i] && createdMs < trendStarts[i] + WEEK_MS) {
                    weeklyTrend[i].added += 1;
                    break;
                }
            }
        }

        if (item.status === 'mastered') {
            const masteredMs = toTimestampMs(item.verifiedAt ?? item.updatedAt);
            if (Number.isFinite(masteredMs)) {
                if (masteredMs >= weekStart && masteredMs <= now) weekMasteredCount += 1;
                else if (masteredMs >= prevWeekStart && masteredMs < weekStart) prevWeekMasteredCount += 1;

                for (let i = 0; i < 4; i += 1) {
                    if (masteredMs >= trendStarts[i] && masteredMs < trendStarts[i] + WEEK_MS) {
                        weeklyTrend[i].mastered += 1;
                        break;
                    }
                }
            }
        }

        for (const family of new Set(item.tagFamilies || [])) {
            if (!family || isNoiseKnowledgeTag(family)) continue;
            const entry = familyStats.get(family) || { total: 0, unmastered: 0, consolidating: 0 };
            entry.total += 1;
            if (isUnmastered) entry.unmastered += 1;
            if (isConsolidating) entry.consolidating += 1;
            familyStats.set(family, entry);
        }

        for (const reason of new Set(item.errorReasons || [])) {
            if (!reason || !Object.hasOwn(ERROR_REASON_MAP, reason)) continue;
            const entry = reasonStats.get(reason) || { count: 0, unmastered: 0 };
            entry.count += 1;
            if (isUnmastered) entry.unmastered += 1;
            reasonStats.set(reason, entry);
        }

        const kind: MistakeKind = item.kind === 'objective' || item.kind === 'artwork' ? item.kind : 'code';
        const kindEntry = kindStats.get(kind) || { count: 0, unmastered: 0 };
        kindEntry.count += 1;
        if (isUnmastered) kindEntry.unmastered += 1;
        kindStats.set(kind, kindEntry);

        const validLevels = [...new Set(item.gespLevels || [])].filter((lv) => GESP_LEVEL_ORDER.includes(lv));
        if (validLevels.length) {
            for (const lv of validLevels) {
                const entry = gespStats.get(lv) || { count: 0, unmastered: 0 };
                entry.count += 1;
                if (isUnmastered) entry.unmastered += 1;
                gespStats.set(lv, entry);
            }
        } else {
            const entry = gespStats.get('none') || { count: 0, unmastered: 0 };
            entry.count += 1;
            if (isUnmastered) entry.unmastered += 1;
            gespStats.set('none', entry);
        }
    }

    const toPercent = (count: number) => (totalActive > 0 ? Math.min(100, Math.round((count / totalActive) * 100)) : 0);

    const byFamily: DistributionBar[] = [...familyStats.entries()]
        .sort((a, b) => b[1].total - a[1].total || b[1].unmastered - a[1].unmastered || a[0].localeCompare(b[0]))
        .slice(0, 8)
        .map(([family, stat]) => ({
            key: family,
            label: tagFamilyLabel(family),
            count: stat.total,
            unmastered: stat.unmastered,
            percent: toPercent(stat.total),
            filterParam: 'family',
            filterValue: family,
        }));

    const byReason: DistributionBar[] = [...reasonStats.entries()]
        .sort((a, b) => b[1].count - a[1].count || b[1].unmastered - a[1].unmastered || a[0].localeCompare(b[0]))
        .slice(0, 7)
        .map(([reason, stat]) => ({
            key: reason,
            label: ERROR_REASON_MAP[reason]?.shortLabel || reason,
            count: stat.count,
            unmastered: stat.unmastered,
            percent: toPercent(stat.count),
            filterParam: 'reason',
            filterValue: reason,
        }));

    const kindOrder: MistakeKind[] = ['code', 'objective', 'artwork'];
    const byKind: DistributionBar[] = kindOrder
        .filter((kind) => (kindStats.get(kind)?.count || 0) > 0)
        .map((kind) => {
            const stat = kindStats.get(kind)!;
            return {
                key: kind,
                label: MISTAKE_KIND_LABELS[kind],
                count: stat.count,
                unmastered: stat.unmastered,
                percent: toPercent(stat.count),
                filterParam: 'kind',
                filterValue: kind,
            };
        });

    const gespOrder = [...GESP_LEVEL_ORDER, 'none'];
    const byGespLevel: DistributionBar[] = gespOrder
        .filter((lv) => (gespStats.get(lv)?.count || 0) > 0)
        .map((lv) => {
            const stat = gespStats.get(lv)!;
            const label = lv === 'none' ? '未分级' : gespLevelLabel(lv);
            return {
                key: lv,
                label,
                count: stat.count,
                unmastered: stat.unmastered,
                percent: toPercent(stat.count),
                filterParam: 'q',
                filterValue: lv === 'none' ? '' : label,
            };
        });

    const weakTopics: WeakTopicRow[] = [...familyStats.entries()]
        .filter(([, stat]) => stat.unmastered + stat.consolidating > 0)
        .map(([family, stat]) => ({
            family,
            label: tagFamilyLabel(family),
            total: stat.total,
            unmastered: stat.unmastered,
            consolidating: stat.consolidating,
            weakRate: stat.total > 0 ? Math.round(((stat.unmastered + stat.consolidating) / stat.total) * 100) : 0,
        }))
        .sort((a, b) => (b.unmastered * 2 + b.consolidating) - (a.unmastered * 2 + a.consolidating)
            || b.weakRate - a.weakRate
            || b.total - a.total
            || a.family.localeCompare(b.family))
        .slice(0, 5);

    const masteryRate = totalActive > 0 ? Math.round((masteredCount / totalActive) * 100) : 0;
    const reviewProgressRate = totalActive > 0
        ? Math.round(((consolidatingCount + pendingReviewCount + masteredCount) / totalActive) * 100)
        : 0;

    return {
        totalActive,
        unmasteredCount,
        consolidatingCount,
        pendingReviewCount,
        masteredCount,
        weekNewCount,
        weekNewDelta: weekNewCount - prevWeekNewCount,
        weekMasteredCount,
        weekMasteredDelta: weekMasteredCount - prevWeekMasteredCount,
        masteryRate,
        reviewProgressRate,
        byFamily,
        byReason,
        byKind,
        byGespLevel,
        weeklyTrend,
        weakTopics,
    };
}

function resolveCardGespLevelCode(card: MistakeCardView): string {
    for (const lv of card.gespLevels || []) {
        const code = normalizeGespLevelCode(lv);
        if (code) return code;
    }
    if (card.roadmapGespLevel) {
        const code = normalizeGespLevelCode(card.roadmapGespLevel);
        if (code) return code;
    }
    for (const tf of card.tagFamilies || []) {
        const fromId = normalizeGespLevelCode(tf?.id);
        if (fromId) return fromId;
        const fromLabel = normalizeGespLevelCode(tf?.label);
        if (fromLabel) return fromLabel;
        const fromChapter = chapterGespLevel(String(tf?.label || ''));
        if (fromChapter) return fromChapter;
    }
    const fromTitle = extractGespLevelsFromText(card.problemTitle || card.problemDisplayTitle);
    if (fromTitle.length) return fromTitle[0];
    return '';
}

function extractTheoryTopicFromTitle(title: string): string {
    const raw = String(title || '').trim();
    if (!raw) return '';
    // 例：GESP三级理论专项卷 - C++基础语法与数据类型
    const dashMatch = raw.match(/理论专项(?:卷|训练)?\s*[-—:：·]\s*([^（()）]+?)(?:[（(].*)?$/);
    if (dashMatch?.[1]) {
        const topic = dashMatch[1].trim();
        if (topic && !isNoiseKnowledgeTag(topic)) return topic;
    }
    // 例：GESP二级理论专项训练嵌套循环与图形输出(部分)
    const inlineMatch = raw.match(/理论专项(?:卷|训练)\s*([^（()）\-—:：·]+?)(?:[（(].*)?$/);
    if (inlineMatch?.[1]) {
        const topic = inlineMatch[1].trim();
        if (topic && !isNoiseKnowledgeTag(topic)) return topic;
    }
    return '';
}

function resolveCardTopicGroup(card: MistakeCardView): { key: string; label: string; badge?: string } {
    const cleanFamilies = (card.tagFamilies || []).filter(
        (tf) => tf && tf.id && !isNoiseKnowledgeTag(tf.id) && !isNoiseKnowledgeTag(tf.label),
    );
    const gespCode = resolveCardGespLevelCode(card);
    const gespLabel = gespCode ? gespLevelLabel(gespCode) : '';

    if (card.kind === 'objective') {
        // 理论题优先按理论专项考点归拢
        if (card.theoryTopic) {
            const label = THEORY_TOPIC_NAME_BY_ID.get(card.theoryTopic) || card.theoryTopic;
            return {
                key: `theory:${label.toLowerCase()}`,
                label,
                badge: gespLabel ? `理论专项 · ${gespLabel}` : '理论专项',
            };
        }
        const firstClean = cleanFamilies[0];
        if (firstClean) {
            const label = firstClean.label || tagFamilyLabel(firstClean.id);
            return {
                key: `theory:${label.toLowerCase()}`,
                label,
                badge: gespLabel ? `理论专项 · ${gespLabel}` : '理论专项',
            };
        }
        const fromTitle = extractTheoryTopicFromTitle(card.problemTitle || card.problemDisplayTitle || '');
        if (fromTitle) {
            return {
                key: `theory:${fromTitle.toLowerCase()}`,
                label: fromTitle,
                badge: gespLabel ? `理论专项 · ${gespLabel}` : '理论专项',
            };
        }
        if (gespCode) {
            return {
                key: `theory_exam:${gespCode}`,
                label: `${gespLabel}综合理论真题`,
                badge: '理论真题',
            };
        }
        return { key: 'theory_exam:general', label: '综合理论试卷', badge: '理论真题' };
    }

    // 编程题 / 作品题：优先按 GESP 路线图章节考点归拢
    if (card.roadmapChapter) {
        const lv = card.roadmapGespLevel || chapterGespLevel(card.roadmapChapter) || gespCode;
        return {
            key: `roadmap:${card.roadmapChapter}`,
            label: card.roadmapChapter,
            badge: lv ? `编程 · ${gespLevelLabel(lv)}` : '编程路线图',
        };
    }
    const roadmapHit = cleanFamilies.find((tf) => Boolean(chapterGespLevel(tf.label)));
    if (roadmapHit) {
        const lv = chapterGespLevel(roadmapHit.label) || gespCode;
        return {
            key: `roadmap:${roadmapHit.label}`,
            label: roadmapHit.label,
            badge: lv ? `编程 · ${gespLevelLabel(lv)}` : '编程路线图',
        };
    }
    const primary = cleanFamilies[0];
    if (primary?.id) {
        return {
            key: primary.id,
            label: primary.label || tagFamilyLabel(primary.id),
            badge: gespLabel ? `编程 · ${gespLabel}` : '编程考点',
        };
    }
    return { key: 'unclassified', label: '未分类专题' };
}

/** 将错题卡片按专题 / 错因 / GESP 等级分组展示。 */
export function groupMistakes(
    cards: MistakeCardView[],
    mode: 'topic' | 'reason' | 'gesp',
): Array<{ key: string; label: string; badge?: string; count: number; unmastered: number; items: MistakeCardView[] }> {
    const groups = new Map<string, { key: string; label: string; badge?: string; count: number; unmastered: number; items: MistakeCardView[] }>();

    const pushToGroup = (key: string, label: string, card: MistakeCardView, badge?: string) => {
        let group = groups.get(key);
        if (!group) {
            group = {
                key,
                label,
                ...(badge ? { badge } : {}),
                count: 0,
                unmastered: 0,
                items: [],
            };
            groups.set(key, group);
        } else if (!group.badge && badge) {
            group.badge = badge;
        }
        group.items.push(card);
        group.count += 1;
        if (card.status === 'unmastered') group.unmastered += 1;
    };

    for (const card of cards || []) {
        if (mode === 'topic') {
            const topic = resolveCardTopicGroup(card);
            pushToGroup(topic.key, topic.label, card, topic.badge);
        } else if (mode === 'reason') {
            const primary = card.errorReasons?.[0];
            if (primary?.key) {
                pushToGroup(primary.key, primary.label || primary.shortLabel || primary.key, card);
            } else {
                pushToGroup('unclassified', '未标记错因', card);
            }
        } else {
            const primary = resolveCardGespLevelCode(card);
            if (primary) {
                pushToGroup(primary, gespLevelLabel(primary), card);
            } else {
                pushToGroup('unclassified', '未分级', card);
            }
        }
    }

    const list = [...groups.values()];
    if (mode === 'gesp') {
        const orderIndex = (key: string) => {
            const idx = GESP_LEVEL_ORDER.indexOf(key);
            return idx >= 0 ? idx : GESP_LEVEL_ORDER.length;
        };
        list.sort((a, b) => orderIndex(a.key) - orderIndex(b.key));
    } else {
        list.sort((a, b) => {
            if (a.key === 'unclassified' && b.key !== 'unclassified') return 1;
            if (b.key === 'unclassified' && a.key !== 'unclassified') return -1;
            return b.unmastered - a.unmastered || b.count - a.count || a.label.localeCompare(b.label, 'zh-Hans-CN');
        });
    }
    return list;
}

/** 生成评测测试点的简洁中文摘要（编程题/客观题分别适配）。 */
export function summarizeFailedCases(rdoc: any): string {
    if (!rdoc) return '';
    const testCases = Array.isArray(rdoc.testCases) ? rdoc.testCases : [];
    const isObjectiveRecord = rdoc.lang === '_'
        || (testCases.length > 0 && testCases.every((tc: any) => OBJECTIVE_CASE_MESSAGES.has(String(tc?.message || ''))));

    if (testCases.length > 0) {
        const total = testCases.length;
        const passed = testCases.filter((tc: any) => tc?.status === STATUS.STATUS_ACCEPTED).length;
        if (isObjectiveRecord) {
            return `答对 ${passed}/${total} 题`;
        }
        const firstFailIdx = testCases.findIndex((tc: any) => tc?.status !== STATUS.STATUS_ACCEPTED);
        if (firstFailIdx < 0) {
            return `通过 ${passed}/${total} 个测试点`;
        }
        const firstFail = testCases[firstFailIdx];
        const caseNo = (typeof firstFail?.id === 'number' && firstFail.id > 0)
            ? firstFail.id
            : (firstFailIdx + 1);
        const verdict = STATUS_SHORT_TEXTS[firstFail?.status as STATUS] || 'WA';
        return `通过 ${passed}/${total} 个测试点，首个出错：#${caseNo} ${verdict}`;
    }

    if (typeof rdoc.score === 'number') {
        const verdict = typeof rdoc.status === 'number' ? (STATUS_SHORT_TEXTS[rdoc.status as STATUS] || '') : '';
        return verdict ? `得分 ${rdoc.score}（${verdict}）` : `得分 ${rdoc.score}`;
    }
    return '';
}

export type ProblemLanguageTrack = 'cpp' | 'python' | 'scratch' | 'neutral';

export function languageTrackLabel(track?: ProblemLanguageTrack | string | null): string {
    if (track === 'cpp') return 'C++';
    if (track === 'python') return 'Python';
    if (track === 'scratch') return 'Scratch';
    return '';
}

/** 根据提交记录的评测语言标识（如 `py.py3`、`cc.cc14o2`、`scratch`）推断实际作答语言轨。 */
export function inferLanguageTrackFromRecordLang(lang?: string | null): 'cpp' | 'python' | 'scratch' | '' {
    const raw = String(lang || '').trim().toLowerCase();
    if (!raw) return '';
    const prefix = raw.split(/[.\s/_-]+/)[0];
    if (prefix === 'py' || prefix === 'py3' || prefix === 'python' || prefix === 'python3' || prefix === 'pypy' || prefix === 'pypy3') {
        return 'python';
    }
    if (prefix === 'cc' || prefix === 'cpp' || prefix === 'c++' || prefix === 'c') {
        return 'cpp';
    }
    if (prefix === 'scratch') {
        return 'scratch';
    }
    return '';
}

/** 解析错题的归属语言轨：编程题优先按学生实际提交语言分轨，缺失时回退题目本身语言推断；客观题/作品题按题目推断。 */
export function resolveMistakeLanguageTrack(
    pdoc: any,
    kind: MistakeKind,
    recordLang?: string | null,
): ProblemLanguageTrack {
    if (kind === 'code') {
        const byRecord = inferLanguageTrackFromRecordLang(recordLang);
        if (byRecord) return byRecord;
    }
    return inferProblemLanguageTrack(pdoc);
}

const ARTWORK_OR_TEACHING_TAG_RE = /(?:教学题|作品题|海龟绘图|海龟作品|turtle|scratch)/i;
const SCRATCH_TAG_RE = /scratch/i;
const PYTHON_TAG_RE = /(?:python|海龟|turtle|cie等考|教学题)/i;
const CPP_TAG_RE = /(?:c\+\+|cpp|noip|csp-[js]|省选|noi|ioi)/i;

/** 判断题目是否为 Scratch / 海龟 / 作品教学题（不应用于普通算法迁移巩固推荐）。 */
export function isArtworkOrTeachingProblem(pdoc: any): boolean {
    if (!pdoc) return false;
    const pidText = String(pdoc.pid || '').trim();
    if (/^(?:SCWORK|SCRATCH)/i.test(pidText)) return true;
    const tags = Array.isArray(pdoc.tag) ? pdoc.tag : [];
    return tags.some((t: unknown) => ARTWORK_OR_TEACHING_TAG_RE.test(String(t || '')));
}

/** 根据题目标签、题号前缀与允许语言配置推断所属语言体系。 */
export function inferProblemLanguageTrack(pdoc: any): ProblemLanguageTrack {
    if (!pdoc) return 'neutral';
    const pidText = String(pdoc.pid || '').trim();
    const tags = (Array.isArray(pdoc.tag) ? pdoc.tag : []).map((t: unknown) => String(t || '').trim());

    if (/^(?:SCWORK|SCRATCH|GSC[1-4]T)/i.test(pidText) || tags.some((t) => SCRATCH_TAG_RE.test(t))) {
        return 'scratch';
    }
    if (/^GPY[1-8]T/i.test(pidText)) {
        return 'python';
    }
    if (/^(?:G[1-8]T|CSP[JS]TQ)/i.test(pidText)) {
        return 'cpp';
    }
    const hasPython = tags.some((t) => PYTHON_TAG_RE.test(t));
    const hasCpp = tags.some((t) => CPP_TAG_RE.test(t));
    if (hasPython && !hasCpp) return 'python';
    if (hasCpp && !hasPython) return 'cpp';
    if (!hasPython && !hasCpp && tags.some((t) => Boolean(chapterScratchStage(t)))) {
        return 'scratch';
    }

    // 兜底检查 config.langs 是否仅限定单一语言族
    const langs: string[] = Array.isArray(pdoc?.config?.langs) ? pdoc.config.langs : [];
    if (langs.length) {
        const families = new Set<string>();
        for (const l of langs) {
            const prefix = String(l || '').trim().toLowerCase().split('.')[0];
            if (['cc', 'cpp', 'c++'].includes(prefix)) families.add('cpp');
            else if (['py', 'python', 'python3'].includes(prefix)) families.add('python');
            else if (prefix === 'scratch') families.add('scratch');
        }
        if (families.size === 1) {
            const only = families.values().next().value;
            if (only === 'cpp' || only === 'python' || only === 'scratch') return only;
        }
    }
    return 'neutral';
}

/** 校验候选推荐题是否与目标语言体系兼容（防止 C++ 错题推 Python/Scratch 课程题，反之亦然）。 */
export function isLanguageCompatibleCandidate(
    targetLanguage: 'cpp' | 'python' | 'scratch',
    candPdoc: any,
    options?: { allowArtwork?: boolean },
): boolean {
    if (!candPdoc) return false;
    const track = inferProblemLanguageTrack(candPdoc);
    const allowArtwork = Boolean(options?.allowArtwork);
    if (targetLanguage === 'scratch') {
        return track === 'scratch';
    }
    if (track === 'scratch') {
        return false;
    }
    // 作品题/海龟教学题巩固模式：仅匹配同语言作品/海龟题，防止混入纯算法 OJ 题
    if (allowArtwork) {
        return track === targetLanguage && isArtworkOrTeachingProblem(candPdoc);
    }
    // 非作品题模式：排除作品/海龟教学题
    if (isArtworkOrTeachingProblem(candPdoc)) {
        return false;
    }
    if (targetLanguage === 'cpp') {
        // C++ 体系严格排除带 Python 课程标签的题目，保留 C++ 与通用算法题
        return track !== 'python';
    }
    // Python 体系排除纯 C++ 竞赛专有题，保留 Python 与通用算法题
    return track !== 'cpp';
}

const NOISE_KNOWLEDGE_EXACT = new Set([
    '专项试卷', '理论试卷', '模拟试卷', '真题试卷', '单元测试', '阶段测试',
    '单选题', '多选题', '判断题', '填空题', '编程题', '客观题', '理论题', '选择题',
    '阅读程序', '完善程序', '官方真题', '真题', '模拟题', '练习题', '作业题', '竞赛题',
    '普及组', '提高组', '入门组', 'gesp', 'c++', 'cpp', 'python', 'scratch',
    'csp-j', 'csp-s', 'noip', 'noi', 'cie', 'cie等考', '教学题', '作品题',
]);

const NOISE_KNOWLEDGE_RE = /^(?:gesp\s*[一二三四五六七八1-8]?级?(?:理论|编程|专项|训练|真题|模拟|冲刺|客观题)*|csp-[js](?:初赛|复赛)?|noip(?:普及组|提高组)?|cie\s*\d*级?|python(?:语言)?入门|c\+\+入门)$/i;

/** 判断标签/知识点族是否为非知识点的形式噪音（如「专项试卷」「单选题」「gesp一级理论」）。 */
export function isNoiseKnowledgeTag(familyOrTag: string): boolean {
    const raw = String(familyOrTag || '').trim();
    if (!raw) return true;
    const stripped = raw.startsWith('raw:') ? raw.slice(4).trim() : raw;
    if (!stripped) return true;
    const lower = stripped.toLowerCase();
    if (NOISE_KNOWLEDGE_EXACT.has(lower)) return true;
    return NOISE_KNOWLEDGE_RE.test(stripped);
}

export interface PlanMistakeScopeContext {
    language: StudyLanguage;
    examTrack: ExamTrack;
    examLevel: string;
    examScope: ExamScope;
    trainingPidSet: Set<number>;
    syllabusFamilies: Set<string>;
}

const GESP_LEVEL_TEXT_RE = /gesp\s*([一二三四五六七八1-8])级/i;

function extractMentionedGespLevels(doc: StudyMistakeDoc): string[] {
    const out = new Set<string>();
    for (const lv of doc.gespLevels || []) {
        const clean = String(lv || '').trim();
        if (GESP_LEVEL_ORDER.includes(clean)) out.add(clean);
    }
    for (const fam of doc.tagFamilies || []) {
        const raw = String(fam || '').replace(/^raw:/, '').trim();
        const m = raw.match(GESP_LEVEL_TEXT_RE);
        if (m?.[1]) {
            const norm = GESP_CN_TO_NUM[m[1]] || m[1];
            if (norm) out.add(norm);
        }
    }
    return [...out];
}

/** 判断单条错题是否属于当前生效学习规划范围（双挂共享编程题优先按 `lastWrongLang` 精准分轨）。 */
export function matchesPlanMistakeScope(
    m: StudyMistakeDoc,
    ctx: PlanMistakeScopeContext,
): boolean {
    if (!m || m.archived) return false;

    // 1. 考核内容与语言题型过滤
    if (ctx.examScope === 'code' && m.kind === 'objective') return false;
    if (ctx.examScope === 'theory' && m.kind !== 'objective') return false;
    if (ctx.language !== 'scratch' && m.kind === 'artwork') return false;
    if (ctx.language === 'scratch' && m.kind === 'code') return false;
    if (m.kind === 'code' && m.lastWrongLang) {
        const recordTrack = inferLanguageTrackFromRecordLang(m.lastWrongLang);
        if (recordTrack && recordTrack !== ctx.language) return false;
    }

    const targetLevel = String(ctx.examLevel || '').trim();

    // 2. 精确命中已关联路线图章节 / 配套理论 / 课程题池
    if (ctx.trainingPidSet.size > 0 && ctx.trainingPidSet.has(m.pid)) {
        return true;
    }

    // 3. GESP 赛道：严格按级别隔离（有级别标签但非目标级别直接排除；无级别标签时按考纲知识点兜底）
    if (ctx.examTrack === 'GESP' && /^[1-8]$/.test(targetLevel)) {
        const mentioned = extractMentionedGespLevels(m);
        if (mentioned.length > 0) {
            return mentioned.includes(targetLevel);
        }
        if (ctx.syllabusFamilies.size > 0) {
            return (m.tagFamilies || []).some((f) => !isNoiseKnowledgeTag(f) && ctx.syllabusFamilies.has(f));
        }
        return false;
    }

    // 4. 非 GESP 赛道（CSP-J/S、NOIP、CIE、CUSTOM）
    if (ctx.syllabusFamilies.size > 0) {
        return (m.tagFamilies || []).some((f) => !isNoiseKnowledgeTag(f) && ctx.syllabusFamilies.has(f));
    }
    return true;
}

/** 按当前生效学习规划范围过滤错题：题池精确命中 + 目标考级/考核内容匹配（绝不混入其他级别错题）。 */
export function filterMistakesForPlan(
    mistakes: StudyMistakeDoc[],
    ctx: PlanMistakeScopeContext,
): StudyMistakeDoc[] {
    if (!Array.isArray(mistakes) || !mistakes.length) return [];
    return mistakes.filter((m) => matchesPlanMistakeScope(m, ctx));
}

const AUTO_GENERATED_SLUG_RE = /^(?:hwpaper[0-9a-f]{12,}|clpaper[0-9a-f]{12,}|hwq\d+q\d+|paper[0-9a-f]{16,}|ait[0-9a-f]{6,})$/i;

/** 清洗题目展示标题：自动生成的超长 hwpaper/hwq/ait 随机 slug 不拼接前缀，保留常规题号（如 P1014 · 标题）。 */
export function formatCleanProblemTitle(slug: string | number | undefined, title: string | undefined): string {
    const cleanTitle = String(title || '').trim();
    const cleanSlug = String(slug ?? '').trim();
    if (!cleanTitle) return cleanSlug || '未命名题目';
    if (!cleanSlug || AUTO_GENERATED_SLUG_RE.test(cleanSlug)) return cleanTitle;
    if (cleanTitle.startsWith(cleanSlug)) return cleanTitle;
    return `${cleanSlug} · ${cleanTitle}`;
}

/** 清洗理论小题预览文本，去除与「第 N 小题：」重复的前导题号（含判断题重新从第1题编号的情况）。 */
export function formatCleanQuestionPreview(preview: string | undefined, _questionNumber?: number): string {
    let text = String(preview || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const leadingRe = /^(?:第\s*\d+\s*小?题|(?:Question|Q)\s*\d+)\s*[：:.、)）\-]?\s*/i;
    text = text.replace(leadingRe, '').trim();
    return text;
}

function compareSubQuestionOrder(
    a: { questionNumber: number; subKey: string },
    b: { questionNumber: number; subKey: string },
): number {
    const numA = a.questionNumber || 0;
    const numB = b.questionNumber || 0;
    if (numA !== numB) return numA - numB;
    return String(a.subKey || '').localeCompare(String(b.subKey || ''), 'en', { numeric: true });
}

/** 将同一张理论试卷（kind='objective' 且 pid 相同，>=2 道小题）收合为 1 张试卷卡，保留原列表顺序与单题独立记录。 */
export function collapseObjectivePapers(cards: MistakeCardView[]): MistakeDisplayEntry[] {
    if (!Array.isArray(cards) || !cards.length) return [];

    const byPid = new Map<number, MistakeCardView[]>();
    for (const card of cards) {
        if (card.kind !== 'objective') continue;
        const list = byPid.get(card.pid);
        if (list) list.push(card);
        else byPid.set(card.pid, [card]);
    }

    const emittedPids = new Set<number>();
    const entries: MistakeDisplayEntry[] = [];

    for (const card of cards) {
        if (card.kind !== 'objective') {
            entries.push({ entryType: 'single', single: card });
            continue;
        }
        const group = byPid.get(card.pid) || [];
        if (group.length < 2) {
            entries.push({ entryType: 'single', single: card });
            continue;
        }
        if (emittedPids.has(card.pid)) continue;
        emittedPids.add(card.pid);

        const subItems = [...group].sort(compareSubQuestionOrder);
        let unmasteredCount = 0;
        let consolidatingCount = 0;
        let pendingReviewCount = 0;
        let masteredCount = 0;
        let totalWrongCount = 0;

        const tagMap = new Map<string, { id: string; label: string }>();
        const gespSet = new Set<string>();
        const reasonMap = new Map<string, ErrorReasonOption>();
        const folderSet = new Set<string>();

        for (const item of subItems) {
            if (item.status === 'unmastered') unmasteredCount += 1;
            else if (item.status === 'consolidating') consolidatingCount += 1;
            else if (item.status === 'pending_review') pendingReviewCount += 1;
            else if (item.status === 'mastered') masteredCount += 1;

            totalWrongCount += item.wrongCount || 1;
            for (const tag of item.tagFamilies || []) {
                if (tag?.id && !tagMap.has(tag.id)) tagMap.set(tag.id, tag);
            }
            for (const lv of item.gespLevels || []) {
                if (lv) gespSet.add(lv);
            }
            for (const r of item.errorReasons || []) {
                if (r?.key && !reasonMap.has(r.key)) reasonMap.set(r.key, r);
            }
            for (const f of item.folders || []) {
                if (f) folderSet.add(f);
            }
        }

        const dominantStatus: MistakeStatus = unmasteredCount > 0
            ? 'unmastered'
            : consolidatingCount > 0
                ? 'consolidating'
                : pendingReviewCount > 0
                    ? 'pending_review'
                    : 'mastered';
        const statusMeta = MISTAKE_STATUS_META[dominantStatus];
        const firstUnfinished = subItems.find((s) => s.status !== 'mastered') || subItems[0];

        const activeIds = subItems.filter((s) => !s.archived).map((s) => s.id);
        const archivedIds = subItems.filter((s) => s.archived).map((s) => s.id);

        const paper: MistakePaperGroupView = {
            pid: card.pid,
            problemSlug: card.problemSlug,
            problemTitle: card.problemTitle,
            problemDisplayTitle: card.problemDisplayTitle || formatCleanProblemTitle(card.problemSlug, card.problemTitle),
            problemUrl: card.problemUrl,
            difficulty: card.difficulty,
            difficultyText: card.difficultyText,
            source: card.source,
            sourceLabel: card.sourceLabel,
            status: dominantStatus,
            statusLabel: statusMeta.label,
            statusTone: statusMeta.tone,
            totalCount: subItems.length,
            unmasteredCount,
            consolidatingCount,
            pendingReviewCount,
            masteredCount,
            totalWrongCount,
            tagFamilies: [...tagMap.values()].slice(0, 6),
            gespLevels: [...gespSet].slice(0, 4),
            errorReasons: [...reasonMap.values()].slice(0, 3),
            folders: [...folderSet].slice(0, 5),
            updatedAtText: card.updatedAtText,
            primaryDetailUrl: firstUnfinished.detailUrl,
            activeCount: activeIds.length,
            activeIdsCsv: activeIds.join(','),
            archivedCount: archivedIds.length,
            archivedIdsCsv: archivedIds.join(','),
            subItems,
        };
        entries.push({ entryType: 'paper', paper });
    }

    return entries;
}

/** 将教师待验收队列中同一学生同一理论试卷（>=2 道待验收小题）收合为 1 张整卷验收卡。 */
export function collapseTeacherPendingByPaper(items: TeacherPendingItem[]): TeacherPendingDisplayEntry[] {
    if (!Array.isArray(items) || !items.length) return [];

    const byKey = new Map<string, TeacherPendingItem[]>();
    for (const item of items) {
        if (item.kind !== 'objective') continue;
        const key = `${item.studentUid}:${item.pid}`;
        const list = byKey.get(key);
        if (list) list.push(item);
        else byKey.set(key, [item]);
    }

    const emitted = new Set<string>();
    const entries: TeacherPendingDisplayEntry[] = [];

    for (const item of items) {
        if (item.kind !== 'objective') {
            entries.push({ entryType: 'single', single: item });
            continue;
        }
        const key = `${item.studentUid}:${item.pid}`;
        const group = byKey.get(key) || [];
        if (group.length < 2) {
            entries.push({ entryType: 'single', single: item });
            continue;
        }
        if (emitted.has(key)) continue;
        emitted.add(key);

        const subItems = [...group].sort(compareSubQuestionOrder);
        const reasonMap = new Map<string, ErrorReasonOption>();
        let totalWrongCount = 0;
        for (const sub of subItems) {
            totalWrongCount += sub.wrongCount || 1;
            for (const r of sub.errorReasons || []) {
                if (r?.key && !reasonMap.has(r.key)) reasonMap.set(r.key, r);
            }
        }
        const itemIds = subItems.map((s) => s.id);
        const paper: TeacherPendingPaperGroupView = {
            studentUid: item.studentUid,
            studentName: item.studentName,
            studentUname: item.studentUname,
            studentStudyUrl: item.studentStudyUrl,
            groupNames: item.groupNames,
            pid: item.pid,
            problemSlug: item.problemSlug,
            problemTitle: item.problemTitle,
            problemDisplayTitle: item.problemDisplayTitle || formatCleanProblemTitle(item.problemSlug, item.problemTitle),
            problemUrl: item.problemUrl,
            totalCount: subItems.length,
            totalWrongCount,
            itemIds,
            itemIdsCsv: itemIds.join(','),
            errorReasons: [...reasonMap.values()].slice(0, 3),
            updatedAtText: item.updatedAtText,
            primaryDetailUrl: subItems[0].detailUrl,
            subItems,
        };
        entries.push({ entryType: 'paper', paper });
    }

    return entries;
}

/** 管理员在教师工作台主动查看全站所有已分组学生时使用的特殊 group 筛选值。 */
export const TEACHER_ALL_GROUPS_VALUE = '__all__';

export interface TeacherGroupLike {
    name: string;
    displayName?: string;
    owner?: number;
    maintainers?: number[];
    uids?: number[];
}

export interface NormalizedTeacherGroup {
    name: string;
    displayName?: string;
    uids: number[];
    owned: boolean;
}

export interface TeacherGroupScopeResult {
    allGroups: NormalizedTeacherGroup[];
    ownedGroups: NormalizedTeacherGroup[];
    otherGroups: NormalizedTeacherGroup[];
    activeGroups: NormalizedTeacherGroup[];
    studentUids: number[];
    groupNamesByUid: Map<number, string[]>;
    effectiveScope: 'mine' | 'all' | 'group';
    normalizedSelectedGroup: string;
}

/**
 * 解析教师/管理员「名下学生」的小组统计范围（纯函数）：
 * - 无论普通教师还是管理员，学生始终只按真实小组的成员去重并集统计，不纳入未分组散客；
 * - 默认（selectedGroup 为空）只统计当前账号自己 owner / maintainers 所属小组；
 * - 仅当 isAdmin 为 true 时，允许通过 selectedGroup === '__all__' 查看全站所有小组，或指定任意其他小组。
 */
export function resolveTeacherGroupScope(
    rawGroups: TeacherGroupLike[],
    actorUid: number,
    isAdmin: boolean,
    selectedGroup = '',
    hiddenUids: ReadonlySet<number> = new Set([1, 2]),
): TeacherGroupScopeResult {
    const normalized: NormalizedTeacherGroup[] = [];
    for (const g of rawGroups || []) {
        const name = String(g?.name || '').trim();
        if (!name) continue;
        const owned = g.owner === actorUid || (Array.isArray(g.maintainers) && g.maintainers.includes(actorUid));
        if (!isAdmin && !owned) continue;
        const uidSet = new Set<number>();
        for (const uid of g.uids || []) {
            if (Number.isSafeInteger(uid) && uid > 0 && !hiddenUids.has(uid)) {
                uidSet.add(uid);
            }
        }
        normalized.push({
            name, uids: [...uidSet], owned, ...(g.displayName ? { displayName: g.displayName } : {}),
        });
    }

    const ownedGroups = normalized
        .filter((g) => g.owned)
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    const otherGroups = normalized
        .filter((g) => !g.owned)
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    const allGroups = [...ownedGroups, ...otherGroups];

    const picked = String(selectedGroup || '').trim();
    let effectiveScope: 'mine' | 'all' | 'group' = 'mine';
    let normalizedSelectedGroup = '';
    let activeGroups: NormalizedTeacherGroup[] = ownedGroups;

    if (picked === TEACHER_ALL_GROUPS_VALUE && isAdmin) {
        effectiveScope = 'all';
        normalizedSelectedGroup = TEACHER_ALL_GROUPS_VALUE;
        activeGroups = allGroups;
    } else if (picked) {
        const hit = allGroups.find((g) => g.name === picked);
        if (hit) {
            effectiveScope = 'group';
            normalizedSelectedGroup = hit.name;
            activeGroups = [hit];
        }
    }

    const groupNamesByUid = new Map<number, string[]>();
    for (const g of activeGroups) {
        const label = g.displayName || g.name;
        for (const uid of g.uids) {
            const list = groupNamesByUid.get(uid);
            if (list) list.push(label);
            else groupNamesByUid.set(uid, [label]);
        }
    }

    return {
        allGroups,
        ownedGroups,
        otherGroups,
        activeGroups,
        studentUids: [...groupNamesByUid.keys()],
        groupNamesByUid,
        effectiveScope,
        normalizedSelectedGroup,
    };
}

const MAX_CONSOLIDATION_SEEN_PIDS = 40;

/** 计算「换一批自动推荐」时应排除的历史题号并集，以及换批后新的已看记录（满圈自动重置）。 */
export function buildConsolidationRefreshExcludes(
    sourcePid: number,
    prevPids: number[],
    existingSeenPids: number[] = [],
): number[] {
    const out = new Set<number>();
    if (Number.isSafeInteger(sourcePid) && sourcePid > 0) out.add(sourcePid);
    for (const pid of existingSeenPids || []) {
        if (Number.isSafeInteger(pid) && pid > 0) out.add(pid);
    }
    for (const pid of prevPids || []) {
        if (Number.isSafeInteger(pid) && pid > 0) out.add(pid);
    }
    return [...out];
}

export function mergeConsolidationSeenPids(
    prevPids: number[],
    existingSeenPids: number[],
    nextPids: number[],
    cycleReset: boolean,
): number[] {
    const base = cycleReset ? [...(prevPids || []), ...(nextPids || [])] : [...(existingSeenPids || []), ...(prevPids || []), ...(nextPids || [])];
    const deduped: number[] = [];
    const seen = new Set<number>();
    for (const pid of base) {
        if (!Number.isSafeInteger(pid) || pid <= 0 || seen.has(pid)) continue;
        seen.add(pid);
        deduped.push(pid);
    }
    return deduped.slice(-MAX_CONSOLIDATION_SEEN_PIDS);
}

/**
 * 判断一条「未掌握」编程错题在其错误记录（wrongRid）之后是否已有更新的 AC 提交：
 * - 若被退回/记录的 wrongRid 本身已经是 AC（例如老师因代码规范退回 AC 提交），除非后面有更新的 AC，否则不自动推进；
 * - 若 wrongRid 是未通过记录（WA/TLE/RE 等），只要后面存在时间严格晚于它的 AC 记录，即返回最早那条订正 AC。
 */
export function findLaterFixAcRecord<T extends { _id: { toHexString(): string; getTimestamp(): Date }; status?: number }>(
    wrongRidHex: string | undefined,
    wrongRecordStatus: number | undefined,
    acRecords: T[],
): T | null {
    if (!wrongRidHex || !Array.isArray(acRecords) || !acRecords.length) return null;
    const wrongIsAc = wrongRecordStatus === STATUS.STATUS_ACCEPTED;
    const sorted = [...acRecords]
        .filter((r) => r && r._id && (r.status === undefined || r.status === STATUS.STATUS_ACCEPTED))
        .sort((a, b) => a._id.toHexString().localeCompare(b._id.toHexString()));

    for (const rec of sorted) {
        const hex = rec._id.toHexString();
        if (hex > wrongRidHex) return rec;
        if (!wrongIsAc && hex === wrongRidHex) continue;
    }
    return null;
}

/** 过于宽泛的大类/语言标签：只要题目本身带有更细粒度的考点标签，严禁靠这些标签去全库拉无关题。 */
const BROAD_MATCHER_TAGS = new Set([
    '基础语法', '语法', '入门', '基础', '基础算法', '算法', '模拟', '简单模拟', '枚举', '暴力枚举',
    '综合', '综合应用', '数据结构', '数学', '竞赛', '普及', '提高', '省选', 'noi', 'noip',
    'c++', 'cpp', 'python', 'scratch', 'gesp', '官方真题', '真题', '模拟题', '练习题', '作业题',
    'scratch作品题', 'python作品题', '海龟作品', '海龟绘图', 'turtle',
]);

/**
 * 提取题目的核心细粒度考点标签（用于迁移巩固题检索）：
 * 1. 优先路线图章节名（如「数组遍历与统计」「图形输出」「数位拆解」或 Scratch 模块标签「画笔与图形绘制」）；
 * 2. 其次为其他细粒度知识点标签（剔除「基础语法」「C++」「GESP三级」等宽泛/形式标签）；
 * 3. 仅当题目完全没有任何细粒度标签时，才退回非噪音宽泛标签。
 */
export function extractSpecificTopicTags(pdoc: any): { primaryTags: string[]; isStrict: boolean } {
    const rawTags: string[] = Array.isArray(pdoc?.tag)
        ? pdoc.tag.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)
        : [];
    const roadmapTags: string[] = [];
    const specificTags: string[] = [];
    const fallbackTags: string[] = [];
    const seen = new Set<string>();

    for (const tag of rawTags) {
        const lower = tag.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);

        if (GESP_TAG_RE.test(tag) || isNoiseKnowledgeTag(tag)) continue;

        if (chapterGespLevel(tag) || chapterScratchStage(tag)) {
            roadmapTags.push(tag);
        } else if (!BROAD_MATCHER_TAGS.has(lower)) {
            specificTags.push(tag);
        } else {
            fallbackTags.push(tag);
        }
    }

    if (roadmapTags.length > 0 || specificTags.length > 0) {
        return { primaryTags: [...roadmapTags, ...specificTags], isStrict: true };
    }
    return { primaryTags: fallbackTags, isStrict: false };
}

/**
 * 校验候选题的 GESP 级别是否允许作为原题的迁移巩固题（严禁降级退化）：
 * - 若原题有明确 GESP 数字级别（如三级），严格拒绝明显更低级别（如一级/二级）的候选题，
 *   同时也避免跨度过大（不超过原题级别 + 1）；
 * - 候选题未标 GESP 级别（通用同考点题）允许进入低优先级备选层；
 * - 若原题本身无 GESP 级别，则不加级别限制。
 */
export function isCandidateLevelAllowed(sourceLevels: string[], candLevels: string[]): { allowed: boolean; exact: boolean } {
    const srcNums = (sourceLevels || [])
        .map((lv) => Number(normalizeGespLevelCode(lv)))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
    if (!srcNums.length) {
        return { allowed: true, exact: false };
    }
    const minSrc = Math.min(...srcNums);
    const maxSrc = Math.max(...srcNums);

    const candNums = (candLevels || [])
        .map((lv) => Number(normalizeGespLevelCode(lv)))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 8);
    if (!candNums.length) {
        // 通用无考级标签题允许作为非同级备选（仅在同级池不足时补位）
        return { allowed: true, exact: false };
    }

    const exact = candNums.some((c) => srcNums.includes(c));
    if (exact) return { allowed: true, exact: true };

    // 严禁降级到比原题更低的级别（例如三级错题绝不推二级/一级）；向上最多允许 +1 级
    const hasValidNonDowngrade = candNums.some((c) => c >= minSrc && c <= maxSrc + 1);
    return { allowed: hasValidNonDowngrade, exact: false };
}

/**
 * 在已锁定的高质量未 AC 候选池内做无退化轮换：
 * - 优先取池中尚未看过（不在 seenPids ∪ prevPids）的前 limit 题；
 * - 若池总数 <= limit，说明同考点同级别未 AC 题已全部展示，原样返回并标记 exhausted=true（绝不退化）；
 * - 若池总数 > limit 且未看题耗尽，在池内自动重置一轮并避开当前展示的 prevPids。
 */
export function selectBatchFromQualityPool(
    poolPids: number[],
    prevPids: number[],
    seenPids: number[],
    limit: number,
): { pids: number[]; nextSeenPids: number[]; exhausted: boolean } {
    const cleanPool: number[] = [];
    const seenInPool = new Set<number>();
    for (const pid of poolPids || []) {
        if (Number.isSafeInteger(pid) && pid > 0 && !seenInPool.has(pid)) {
            seenInPool.add(pid);
            cleanPool.push(pid);
        }
    }
    if (!cleanPool.length) {
        return { pids: [], nextSeenPids: [], exhausted: true };
    }

    const k = Math.max(1, limit);
    if (cleanPool.length <= k) {
        const next = cleanPool.slice(0, k);
        return {
            pids: next,
            nextSeenPids: next,
            exhausted: true,
        };
    }

    const prevSet = new Set(prevPids || []);
    const historySet = new Set([...(seenPids || []), ...(prevPids || [])]);
    const unseen = cleanPool.filter((pid) => !historySet.has(pid));

    if (unseen.length >= k) {
        const next = unseen.slice(0, k);
        return {
            pids: next,
            nextSeenPids: mergeConsolidationSeenPids(prevPids, seenPids, next, false),
            exhausted: false,
        };
    }

    // 未看题不足 k 道时：先拿剩余未看题，再用池中排除 prevPids 后的头部补齐，并开启新一轮 seenPids
    const next = [...unseen];
    const nextSet = new Set(next);
    for (const pid of cleanPool) {
        if (next.length >= k) break;
        if (nextSet.has(pid) || prevSet.has(pid)) continue;
        next.push(pid);
        nextSet.add(pid);
    }
    for (const pid of cleanPool) {
        if (next.length >= k) break;
        if (nextSet.has(pid)) continue;
        next.push(pid);
        nextSet.add(pid);
    }

    return {
        pids: next,
        nextSeenPids: mergeConsolidationSeenPids(prevPids, [], next, true),
        exhausted: false,
    };
}

export interface ObjectiveSubReconciledItem<T> {
    sub: ObjectiveSubMistake;
    status: 'unmastered' | 'consolidating';
    fixAcRec: T | null;
}

/**
 * 从客观题错误提交中拆出真实错题小题，并结合后续提交记录判定每道小题的当前状态：
 * - 若后续最新提交中整卷 AC 或该小题已答对，状态推进为 'consolidating' 并返回对应的订正记录；
 * - 若后续从未答对（或答对后最新提交又答错），保持 'unmastered'。
 */
export function resolveObjectiveSubMistakeStates<
    T extends { _id: { toHexString(): string; getTimestamp(): Date }; status?: number; code?: unknown; testCases?: any[] },
>(
    pdoc: any,
    wrongRec: T | null | undefined,
    laterRecords: T[],
): { items: Array<ObjectiveSubReconciledItem<T>>; wholePaperFixedBy: T | null } {
    const orderedLater = [...(laterRecords || [])]
        .filter((r) => Boolean(r && r._id))
        .sort((a, b) => a._id.toHexString().localeCompare(b._id.toHexString()));

    let wholePaperFixedBy: T | null = null;
    for (const rec of orderedLater) {
        if (rec.status === STATUS.STATUS_ACCEPTED) {
            wholePaperFixedBy = rec;
        }
    }

    if (!pdoc || !wrongRec) {
        return { items: [], wholePaperFixedBy };
    }
    const baseExtracted = extractObjectiveMistakes(pdoc, wrongRec);
    if (!baseExtracted.isObjective || !baseExtracted.wrongItems.length) {
        return { items: [], wholePaperFixedBy };
    }

    const laterExtracted = orderedLater.map((rec) => ({
        rec,
        isFullAc: rec.status === STATUS.STATUS_ACCEPTED,
        extracted: rec.status === STATUS.STATUS_ACCEPTED ? null : extractObjectiveMistakes(pdoc, rec),
    }));

    const items: Array<ObjectiveSubReconciledItem<T>> = baseExtracted.wrongItems.map((sub) => {
        let fixed = false;
        let fixAcRec: T | null = null;
        for (const entry of laterExtracted) {
            if (entry.isFullAc) {
                fixed = true;
                fixAcRec = entry.rec;
                continue;
            }
            if (!entry.extracted?.isObjective) continue;
            if (entry.extracted.correctKeys.includes(sub.answerKey)) {
                fixed = true;
                fixAcRec = entry.rec;
            } else if (entry.extracted.wrongItems.some((w) => w.answerKey === sub.answerKey)) {
                fixed = false;
                fixAcRec = null;
            }
        }
        return {
            sub,
            status: fixed ? 'consolidating' : 'unmastered',
            fixAcRec,
        };
    });

    return { items, wholePaperFixedBy };
}

const TEMP_OBJECTIVE_PID_RE = /^(?:hwq\d+q\d+|hwpaper[0-9a-f]{12,}|clpaper[0-9a-f]{12,}|paper[0-9a-f]{16,})/i;
const STANDARD_THEORY_SINGLE_PID_RE = /^(?:G[1-8]T\d+-?Q\d+|GPY[1-8]T\d+-?Q\d+|CSP[JS]TQ\d+)/i;

/** 判断客观题是否为干净的「1 题 1 练」理论独立单题（排除 15~66 题大卷与临时 hwq 拆题）。 */
export function isCleanTheorySingleProblem(pdoc: any): { ok: boolean; isStandardSpec: boolean; answerCount: number } {
    if (!pdoc) return { ok: false, isStandardSpec: false, answerCount: 0 };
    const parsed = parseObjectiveConfig(pdoc.config);
    if (!parsed.isObjective) return { ok: false, isStandardSpec: false, answerCount: 0 };
    const answerCount = Object.keys(parsed.answers).length;
    const pidText = String(pdoc.pid || '').trim();
    if (TEMP_OBJECTIVE_PID_RE.test(pidText)) {
        return { ok: false, isStandardSpec: false, answerCount };
    }
    if (answerCount !== 1) {
        return { ok: false, isStandardSpec: false, answerCount };
    }
    return {
        ok: true,
        isStandardSpec: STANDARD_THEORY_SINGLE_PID_RE.test(pidText),
        answerCount,
    };
}

const THEORY_QUESTION_TOPIC_RULES: Array<{ re: RegExp; topics: string[] }> = [
    {
        re: /二进制|八进制|十六进制|十进制|进制|原码|反码|补码|字节|byte|\bkb\b|\bmb\b|\bgb\b|\bbit\b|编码|ascii|utf-?8|unicode/i,
        topics: ['数制表示与计算机编码', '数字处理与进制转换', '字符与字符串'],
    },
    {
        re: /按位|位运算|异或|\bxor\b|左移|右移|掩码|<<|>>|&\s*\d|\|\s*\d|\^/i,
        topics: ['位运算与位掩码'],
    },
    {
        re: /流程图|冯[·•]?诺依曼|cpu|内存|rom|ram|硬盘|外存|操作系统|编译器|解释器|传感器|输入设备|输出设备|ide|断点|计算机基础|图灵|开源/i,
        topics: ['计算机基础与流程图', '计算机基础与开发环境'],
    },
    {
        re: /时间复杂度|空间复杂度|o\s*\(\s*n|渐近|复杂度|排序算法|稳定性|稳定的|冒泡排序|插入排序|选择排序|归并排序|快速排序|计数排序|桶排序|基数排序|二分查找/i,
        topics: ['算法复杂度分析', '排序算法与稳定性', '排序与查找'],
    },
    {
        re: /素数|质数|筛法|埃氏筛|欧拉筛|gcd|lcm|最大公约数|最小公倍数|同余|取模|因数|约数|分解质因数/i,
        topics: ['数论与素数筛', '数字处理与整除'],
    },
    {
        re: /二叉树|前序|中序|后序|层序|哈夫曼|满二叉树|完全二叉树|叶子节点|树的深度/i,
        topics: ['二叉树结构与遍历'],
    },
    {
        re: /邻接矩阵|邻接表|最短路|dijkstra|floyd|bfs|dfs|广度优先|深度优先|连通|拓扑排序|最小生成树|无向图|有向图/i,
        topics: ['图论与图搜索'],
    },
    {
        re: /动态规划|状态转移|背包|最长上升|子序列|阶段|无后效性/i,
        topics: ['动态规划'],
    },
    {
        re: /链表|头指针|尾指针|双向链表|循环链表|线性表/i,
        topics: ['链表与线性表'],
    },
    {
        re: /栈|队列|先进先出|后进先出|fifo|lifo|入栈|出栈|入队|出队|循环队列/i,
        topics: ['栈与队列'],
    },
    {
        re: /指针|\*\s*p|&[a-z_]|地址|引用|new\s+|delete\s+|解引用/i,
        topics: ['指针与地址运算', '函数、指针与程序流程'],
    },
    {
        re: /结构体|struct|class|面向对象|封装|继承|多态|构造函数|析构函数|成员函数|private|public/i,
        topics: ['结构体与数据组织', '面向对象与 C++ 类'],
    },
    {
        re: /递归|递推|分治|斐波那契|汉诺塔|终止条件|调用栈/i,
        topics: ['递推、递归与分治'],
    },
    {
        re: /函数|形参|实参|局部变量|全局变量|作用域|返回值|重载/i,
        topics: ['函数、参数与作用域', '函数、指针与程序流程'],
    },
    {
        re: /字符串|string|substr|strlen|strcmp|回文|子串|char\s+\w+\[/i,
        topics: ['字符与字符串'],
    },
    {
        re: /二维数组|矩阵|数组|下标|越界|\[\s*\d+\s*\]/i,
        topics: ['数组与多维数组', '数组'],
    },
    {
        re: /嵌套循环|二重循环|图形|星号|金字塔|菱形/i,
        topics: ['嵌套循环与图形输出', '循环结构与程序跟踪'],
    },
    {
        re: /for\s*\(|while\s*\(|do\s*\{|break|continue|循环/i,
        topics: ['循环结构与程序跟踪', '单层循环与流程控制', '分支循环与程序跟踪'],
    },
    {
        re: /if\s*\(|else|switch|条件判断|分支|逻辑运算|&&|\|\|/i,
        topics: ['运算符与条件判断', '条件判断与分支', '分支循环与程序跟踪'],
    },
    {
        re: /printf|scanf|cin|cout|freopen|fstream|文件读写|异常|try|catch|格式化|占位符/i,
        topics: ['数据类型与输入输出', '输入输出流与异常处理', 'C++基础、类型与输入输出'],
    },
    {
        re: /优先级|自增|\+\+|--|运算符|表达式|类型转换|sizeof|int|double|bool|变量名|标识符|关键字/i,
        topics: ['运算符与表达式', 'C++语法与变量', 'C++基础、类型与输入输出', 'C++语言基础与表达式'],
    },
];

/** 当理论错题来自整套综合真题卷时，根据该小题题干关键词反推对应的理论专项考点名。 */
export function inferTheoryTopicHintsFromQuestion(questionText: unknown): string[] {
    const raw = String(questionText || '').trim();
    if (!raw) return [];
    // 剔除语言/编译器名中的 ++（如 C++ / Dev-C++ / g++），避免误触发自增运算符（++）考点规则
    const normalized = raw.replace(/\b(?:dev-)?[cg]\+\+/gi, ' ');
    const out: string[] = [];
    const seen = new Set<string>();
    for (const rule of THEORY_QUESTION_TOPIC_RULES) {
        if (rule.re.test(normalized)) {
            for (const topic of rule.topics) {
                if (!seen.has(topic)) {
                    seen.add(topic);
                    out.push(topic);
                }
            }
        }
    }
    return out;
}

function normalizeQuestionFingerprint(text: unknown): string {
    return formatCleanQuestionPreview(String(text || ''))
        .replace(/\{\{\s*select\([^)]*\)\s*\}\}/gi, '')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, '')
        .toLowerCase();
}

/** 防止把同一道真题原题拆成的理论专项单题推回给原题本身作为迁移巩固题。 */
export function isSameObjectiveQuestionText(sourcePreview: unknown, candPdoc: any): boolean {
    const srcFp = normalizeQuestionFingerprint(sourcePreview);
    if (srcFp.length < 12) return false;
    const candRaw = typeof candPdoc?.content === 'string'
        ? candPdoc.content
        : (typeof candPdoc?.title === 'string' ? candPdoc.title : '');
    const candFp = normalizeQuestionFingerprint(candRaw);
    if (candFp.length < 12) return false;
    const probe = srcFp.slice(0, Math.min(28, srcFp.length));
    return candFp.includes(probe);
}

const BACKFILL_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function firstTrimmedString(raw: unknown): string {
    const val = Array.isArray(raw) ? raw[0] : raw;
    if (val === undefined || val === null) return '';
    return String(val).trim();
}

function formatUtc8Ymd(ms: number): string {
    const shifted = new Date(ms + UTC8_OFFSET_MS);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shifted.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function parseUtc8YmdStartMs(ymd: string): number | null {
    const m = ymd.match(BACKFILL_YMD_RE);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const utcMidnight = Date.UTC(year, month - 1, day);
    const check = new Date(utcMidnight);
    if (
        check.getUTCFullYear() !== year
        || check.getUTCMonth() !== month - 1
        || check.getUTCDate() !== day
    ) {
        return null;
    }
    return utcMidnight - UTC8_OFFSET_MS;
}

/**
 * 解析自定义历史回扫时间段（统一按东八区 UTC+8 自然日计算）。
 * - 传了 fromDate 和/或 toDate：仅传 fromDate 时 toDate 默认今天；仅传 toDate 时 fromDate 默认往前 30 天；起止倒挂或非法日历日返回 null。
 * - 未传日期但传了合法正整数 days（1~3650）：以 nowMs 为 endMs，startMs 为往前 days 天的 UTC+8 零点。
 * - 均未传返回 null。
 */
export function parseBackfillDateRange(input: {
    fromDate?: unknown;
    toDate?: unknown;
    days?: unknown;
    nowMs?: number;
}): { startMs: number; endMs: number; fromLabel: string; toLabel: string } | null {
    const now = typeof input?.nowMs === 'number' && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
    const rawFrom = firstTrimmedString(input?.fromDate);
    const rawTo = firstTrimmedString(input?.toDate);

    if (rawFrom || rawTo) {
        let fromStartMs: number | null = null;
        let toStartMs: number | null = null;
        let fromLabel = rawFrom;
        let toLabel = rawTo;

        if (rawFrom) {
            fromStartMs = parseUtc8YmdStartMs(rawFrom);
            if (fromStartMs === null) return null;
        }
        if (rawTo) {
            toStartMs = parseUtc8YmdStartMs(rawTo);
            if (toStartMs === null) return null;
        }

        if (fromStartMs !== null && toStartMs === null) {
            toLabel = formatUtc8Ymd(now);
            toStartMs = parseUtc8YmdStartMs(toLabel)!;
        } else if (fromStartMs === null && toStartMs !== null) {
            fromStartMs = toStartMs - 30 * DAY_MS;
            fromLabel = formatUtc8Ymd(fromStartMs);
        }

        const startMs = fromStartMs!;
        const endMs = toStartMs! + DAY_MS - 1;
        if (startMs > endMs) return null;
        return { startMs, endMs, fromLabel, toLabel };
    }

    const rawDays = firstTrimmedString(input?.days);
    if (!rawDays || !/^\d+$/.test(rawDays)) return null;
    const days = Number(rawDays);
    if (!Number.isSafeInteger(days) || days < 1 || days > 3650) return null;

    const toLabel = formatUtc8Ymd(now);
    const todayStartMs = parseUtc8YmdStartMs(toLabel)!;
    const startMs = todayStartMs - days * DAY_MS;
    const fromLabel = formatUtc8Ymd(startMs);
    return { startMs, endMs: now, fromLabel, toLabel };
}

/**
 * 清理理论客观题题干 Markdown，便于在错题详情页以只读 Markdown 正确渲染：
 * - 将题面附件引用 `file://...` 解析为目标题目文件 URL（跳过围栏代码块）
 * - 移除 `{{ select(...) }}` / `{{ multiselect(...) }}` / `{{ dropdown(...) }}` 交互表单标记
 * - 将 `{{ input(...) }}` / `{{ textarea(...) }}` 占位符转换为可读的填空下划线
 */
export function formatObjectiveStemMarkdown(
    markdown: string,
    options?: { fileBaseUrl?: string, additionalFileNames?: string[] },
): string {
    const raw = String(markdown || '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) return '';

    const fileBaseUrl = String(options?.fileBaseUrl || '').replace(/\/+$/, '');
    const fileSet = new Set(
        (options?.additionalFileNames || []).map((name) => String(name || '')).filter(Boolean),
    );

    const transformSegment = (segment: string): string => {
        let out = segment;
        if (fileBaseUrl && fileSet.size > 0) {
            out = out.replace(/file:\/\/([^ \n)\\"]+)/g, (full, fileinfo: string) => {
                let filename = fileinfo.split('?')[0];
                try {
                    filename = decodeURIComponent(filename);
                } catch {
                    // keep raw filename when percent-decoding fails
                }
                if (!fileSet.has(filename)) return full;
                return `${fileBaseUrl}/${fileinfo}`;
            });
        }
        out = out
            .replace(/^[ \t]*\{\{\s*(?:select|multiselect|dropdown)\(\d+(?:-\d+)?\)(?:\[[^\]]*\])?\s*\}\}[ \t]*$/gm, '')
            .replace(/\{\{\s*(?:select|multiselect|dropdown)\(\d+(?:-\d+)?\)(?:\[[^\]]*\])?\s*\}\}/g, '')
            .replace(/\{\{\s*(?:input|textarea)\(\d+(?:-\d+)?\)(?:\[[^\]]*\])?\s*\}\}/g, '______');
        return out;
    };

    const parts = raw.split(/(```[\s\S]*?```)/g);
    const cleaned = parts
        .map((part, idx) => (idx % 2 === 1 ? part : transformSegment(part)))
        .join('')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    return cleaned;
}

/**
 * 判定客观题错题详情中的作答对比展示：
 * - 若来源为手动收录且无真实错选记录，或提取到的作答与标准答案一致（如已 AC 题被手动收录），
 *   则标记 `hasWrongAnswer: false`，前端以中性样式展示，避免把正确答案标红成「你的错选答案」。
 */
export function resolveObjectiveAnswerComparison(params: {
    studentAnswer?: string | null;
    correctAnswer?: string | null;
    source?: string | null;
    wrongRecordStatus?: number;
    hasRecordedWrongAnswer?: boolean;
}): { studentAnswer: string; correctAnswer: string; hasWrongAnswer: boolean } {
    const studentAnswer = String(params.studentAnswer || '').trim();
    const correctAnswer = String(params.correctAnswer || '').trim();
    const normalizedStudent = studentAnswer.toUpperCase();
    const normalizedCorrect = correctAnswer.toUpperCase();
    const sameAsCorrect = Boolean(normalizedStudent && normalizedCorrect && normalizedStudent === normalizedCorrect);
    const fromAcOnly = params.wrongRecordStatus === STATUS.STATUS_ACCEPTED && !params.hasRecordedWrongAnswer;
    const manualWithoutSubmission = params.source === 'manual' && !studentAnswer && params.wrongRecordStatus === undefined;
    const hasWrongAnswer = !sameAsCorrect && !fromAcOnly && !manualWithoutSubmission;
    return { studentAnswer, correctAnswer, hasWrongAnswer };
}
