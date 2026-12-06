import difficultyAlgorithm from './difficulty';
import { isScratchProblem } from './difficultyDisplay';
import { chapterGespLevel } from './gespChapterLevel';

const { log, max, min } = Math;

export type RpTierBucket = 1 | 2 | 3 | 4;
export type RpBucketTotals = Record<RpTierBucket, number>;

/** 入门难度（difficulty=1）按 GESP 级别细化后的满分基础分：G1/未标级 0.6、G2 0.8、G3 1.0、G4+ 1.2 */
export const ENTRY_DIFFICULTY_1_BASE_RAW: Record<RpTierBucket, number> = {
    1: 0.6,
    2: 0.8,
    3: 1.0,
    4: 1.2,
};

/** 嵌套累计对数缓坡缓冲带参数（满额区内 1:1 计入，超额后按 full + k * ln(1 + (x - full) / k) 平滑减速） */
export const RP_TIER_BUCKET_CURVES = {
    1: { full: 18, k: 8 },
    2: { full: 55, k: 12 },
    3: { full: 115, k: 15 },
} as const;

const GESP_ANY_TEXT_RE = /GESP(?:\s*\d{4,6})?\s*([一二三四五六七八1-8])级/ig;
const GESP_PID_PREFIX_RE = /^(?:G|GPY|GSC)([1-8])T\d+/i;
const GESP_ADV_TAG_RE = /竞赛进阶|提高|省选|noip|csp-s/i;
const GESP_CN_TO_NUM: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
};

function extractGespNumericLevels(text: unknown): number[] {
    const raw = String(text ?? '');
    if (!raw) return [];
    const out: number[] = [];
    for (const m of raw.matchAll(GESP_ANY_TEXT_RE)) {
        const num = GESP_CN_TO_NUM[m[1]] || Number(m[1]);
        if (Number.isInteger(num) && num >= 1 && num <= 8) out.push(num);
    }
    return out;
}

/**
 * 解析题目所属 RP 分级桶（1=GESP 1级, 2=GESP 2级, 3=GESP 3级, 4=GESP 4级及以上/竞赛进阶）：
 * 1. 优先取题目标签（GESPx级 / 课程章节映射）、标题、标准 GESP 题号前缀中的最高 GESP 级别；
 * 2. 无 GESP 级别时按难度兜底：
 *    - Scratch 作品题与客观理论卷：d1→1、d2→2、d3→3、d4+→4；
 *    - 普通编程题（C++/Python）：d1→1、d2→2、d3+→4（普及/提高− 及以上不进 G1~G3 缓冲带）。
 */
export function resolveProblemRpBucket(pdoc: ProblemRpEntry): RpTierBucket {
    let maxNum = 0;
    let hasAdv = false;

    if (Array.isArray(pdoc?.tag)) {
        for (const rawTag of pdoc.tag) {
            const tag = String(rawTag ?? '').trim();
            if (!tag) continue;
            for (const lv of extractGespNumericLevels(tag)) {
                if (lv > maxNum) maxNum = lv;
            }
            const chLv = chapterGespLevel(tag);
            if (chLv === 'adv') {
                hasAdv = true;
            } else if (chLv) {
                const n = Number(chLv);
                if (Number.isInteger(n) && n > maxNum) maxNum = n;
            }
            if (!maxNum && GESP_ADV_TAG_RE.test(tag)) {
                hasAdv = true;
            }
        }
    }

    for (const lv of extractGespNumericLevels(pdoc?.title)) {
        if (lv > maxNum) maxNum = lv;
    }

    const pidMatch = String(pdoc?.pid ?? '').trim().match(GESP_PID_PREFIX_RE);
    if (pidMatch?.[1]) {
        const n = Number(pidMatch[1]);
        if (Number.isInteger(n) && n > maxNum) maxNum = n;
    }

    if (maxNum > 0) {
        if (maxNum === 1) return 1;
        if (maxNum === 2) return 2;
        if (maxNum === 3) return 3;
        return 4;
    }
    if (hasAdv) return 4;

    const difficulty = +pdoc?.difficulty || difficultyAlgorithm(pdoc?.nSubmit || 0, pdoc?.nAccept || 0) || 5;
    if (difficulty <= 1) return 1;
    if (difficulty === 2) return 2;
    if (difficulty === 3) {
        const isObj = parseObjectivePaperMeta(pdoc?.config) !== null;
        if (isScratchProblem(pdoc) || isObj) return 3;
        return 4;
    }
    return 4;
}

/** 旧版按纯难度线性权重的计算函数（仅用于 2026-11 及更早历史月榜冻结兼容）。 */
export function getLegacyProblemWeight(pdoc: { difficulty?: any; nSubmit?: number; nAccept?: number }): number {
    const difficulty = +pdoc.difficulty || difficultyAlgorithm(pdoc.nSubmit || 0, pdoc.nAccept || 0) || 5;
    return difficulty / 100;
}

/** 计算编程题 / Scratch 作品题的每分权重（difficulty=1 按 GESP 级别细化为 0.006/0.008/0.010/0.012，d2~d7 保持 0.02~0.07）。 */
export function getProblemWeight(pdoc: ProblemRpEntry): number {
    const difficulty = +pdoc.difficulty || difficultyAlgorithm(pdoc.nSubmit || 0, pdoc.nAccept || 0) || 5;
    if (difficulty === 1) {
        return ENTRY_DIFFICULTY_1_BASE_RAW[resolveProblemRpBucket(pdoc)] / 100;
    }
    return difficulty / 100;
}

export function applyLogSoftTail(value: number, full: number, k: number): number {
    if (!Number.isFinite(value) || value <= 0) return 0;
    if (value <= full || k <= 0) return value;
    return full + k * log(1 + (value - full) / k);
}

export function createEmptyRpBuckets(): RpBucketTotals {
    return { 1: 0, 2: 0, 3: 0, 4: 0 };
}

export function addProblemEntryToBuckets(
    buckets: RpBucketTotals,
    pdoc: ProblemRpEntry,
    rawDelta: number,
): void {
    if (!Number.isFinite(rawDelta) || rawDelta <= 0) return;
    const bucket = resolveProblemRpBucket(pdoc);
    buckets[bucket] += rawDelta;
}

/** 计算嵌套累计对数缓坡折算后的有效原始分：G1(18,k=8) → G1~2(55,k=12) → G1~3(115,k=15) → +G4+。 */
export function calcEffectiveRawFromBuckets(buckets: Partial<Record<RpTierBucket, number>>): number {
    const g1 = max(0, Number(buckets[1]) || 0);
    const g2 = max(0, Number(buckets[2]) || 0);
    const g3 = max(0, Number(buckets[3]) || 0);
    const g4 = max(0, Number(buckets[4]) || 0);
    const eff1 = applyLogSoftTail(g1, RP_TIER_BUCKET_CURVES[1].full, RP_TIER_BUCKET_CURVES[1].k);
    const eff12 = applyLogSoftTail(eff1 + g2, RP_TIER_BUCKET_CURVES[2].full, RP_TIER_BUCKET_CURVES[2].k);
    const eff123 = applyLogSoftTail(eff12 + g3, RP_TIER_BUCKET_CURVES[3].full, RP_TIER_BUCKET_CURVES[3].k);
    return eff123 + g4;
}

export function calcProblemRpFromRaw(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    if (raw <= 2) return raw;
    return min(raw, log(raw) / log(1.03));
}

export function calcProblemRpFromBuckets(buckets: Partial<Record<RpTierBucket, number>>): number {
    return calcProblemRpFromRaw(calcEffectiveRawFromBuckets(buckets));
}

export interface ProblemRpEntry {
    docId?: number;
    pid?: string | number | null;
    title?: unknown;
    tag?: unknown;
    owner?: number;
    difficulty?: any;
    nSubmit?: number;
    nAccept?: number;
    hidden?: boolean;
    config?: unknown;
}

export interface ObjectivePaperMeta {
    questionCount: number;
    totalScore: number;
}

function extractAnswerScore(entry: unknown): number {
    if (Array.isArray(entry)) {
        if (entry.length >= 2 && typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0) {
            return entry[1];
        }
        return 0;
    }
    if (entry && typeof entry === 'object') {
        let best = 0;
        for (const val of Object.values(entry as Record<string, unknown>)) {
            const num = Number(val);
            if (Number.isFinite(num) && num > best) best = num;
        }
        return best;
    }
    return 0;
}

function parseObjectiveObject(obj: Record<string, unknown>): ObjectivePaperMeta | null {
    if (typeof obj.type !== 'string' || obj.type.trim().toLowerCase() !== 'objective') return null;
    const { answers } = obj;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
        const { count, objectiveTotalScore } = obj;
        if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
            && typeof objectiveTotalScore === 'number' && Number.isFinite(objectiveTotalScore) && objectiveTotalScore >= 0) {
            return { questionCount: count, totalScore: objectiveTotalScore };
        }
        return { questionCount: 0, totalScore: 0 };
    }
    const entries = Object.values(answers as Record<string, unknown>);
    let totalScore = 0;
    for (const entry of entries) {
        totalScore += extractAnswerScore(entry);
    }
    return {
        questionCount: entries.length,
        totalScore: totalScore > 0 ? totalScore : 100,
    };
}

/**
 * 解析客观题配置中的小题数量与试卷满分（totalScore）：
 * - 非客观题（type !== 'objective'）返回 null；
 * - 兼容已解析对象、JSON 字符串和 YAML 字符串；
 * - 客观题单题分值未声明时 totalScore 兜底为 100。
 */
export function parseObjectivePaperMeta(config: unknown): ObjectivePaperMeta | null {
    if (!config) return null;
    if (typeof config === 'object') {
        if (Array.isArray(config)) return null;
        return parseObjectiveObject(config as Record<string, unknown>);
    }
    if (typeof config !== 'string') return null;

    const trimmed = config.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return parseObjectiveObject(parsed as Record<string, unknown>);
            }
        } catch {
            // 非合法 JSON，继续按 YAML 解析
        }
    }

    if (!/^type\s*:\s*['"]?objective['"]?\s*(?:#.*)?$/m.test(trimmed)) return null;

    const lines = trimmed.split(/\r?\n/);
    let inAnswers = false;
    let baseIndent: number | null = null;
    const keyScores = new Map<string, number>();
    let currentKey: string | null = null;
    for (const line of lines) {
        if (!inAnswers) {
            const answersMatch = line.match(/^answers\s*:\s*(.*)$/);
            if (answersMatch) {
                const rest = answersMatch[1].trim();
                if (rest.startsWith('{')) {
                    try {
                        const parsed = JSON.parse(rest);
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            return parseObjectiveObject({ type: 'objective', answers: parsed });
                        }
                    } catch {
                        // 忽略并按多行 YAML 继续扫描
                    }
                }
                inAnswers = true;
            }
            continue;
        }
        const stripped = line.trim();
        if (!stripped || stripped.startsWith('#')) continue;
        const indent = line.length - line.trimStart().length;
        if (indent === 0) break;
        if (baseIndent === null) baseIndent = indent;
        if (indent === baseIndent) {
            const keyMatch = stripped.match(/^(?:'([^']+)'|"([^"]+)"|((?!-\s)[^:\s#][^:]*?))\s*:\s*(.*)$/);
            if (keyMatch) {
                const key = (keyMatch[1] ?? keyMatch[2] ?? keyMatch[3] ?? '').trim();
                const rest = (keyMatch[4] || '').trim();
                currentKey = key || null;
                if (currentKey) {
                    let score = 0;
                    const inlineArr = rest.match(/,\s*(\d+(?:\.\d+)?)\s*\]/);
                    if (inlineArr) score = Number(inlineArr[1]) || 0;
                    keyScores.set(currentKey, score);
                }
            }
            continue;
        }
        if (indent > baseIndent && currentKey) {
            // 多行列表项 "- 2" 或选项映射 "A: 2"
            const listNum = stripped.match(/^-\s*(\d+(?:\.\d+)?)\s*(?:#.*)?$/);
            const mapNum = stripped.match(/^[^:\s#][^:]*:\s*(\d+(?:\.\d+)?)\s*(?:#.*)?$/);
            const num = listNum ? Number(listNum[1]) : (mapNum ? Number(mapNum[1]) : 0);
            if (Number.isFinite(num) && num > (keyScores.get(currentKey) || 0)) {
                keyScores.set(currentKey, num);
            }
        }
    }
    let totalScore = 0;
    for (const sc of keyScores.values()) totalScore += sc;
    return {
        questionCount: keyScores.size,
        totalScore: totalScore > 0 ? totalScore : 100,
    };
}

export function parseObjectiveQuestionCount(config: unknown): number | null {
    const meta = parseObjectivePaperMeta(config);
    return meta ? meta.questionCount : null;
}

/**
 * 客观题满分的 raw 上限：
 * <=1 题（单道客观小题）-> 0（不计 RP）；
 * 2~10 题 -> 0.5; 11~20 题 -> 1.0; 21~30 题 -> 1.5; >=31 题 -> 2.0
 */
export function getObjectiveMaxRaw(questionCount: number): number {
    if (!Number.isFinite(questionCount) || questionCount <= 1) return 0;
    if (questionCount <= 10) return 0.5;
    if (questionCount <= 20) return 1.0;
    if (questionCount <= 30) return 1.5;
    return 2.0;
}

/**
 * 计算单题在给定有效得分下贡献的 raw 值：
 * - 客观题：1 题单道小题不计 RP（返回 0）；>=2 题理论卷按真实满分 totalScore 的得分率 >=60% 折算；
 * - 普通编程题 / Scratch 作品题：min(score, 100) * getProblemWeight(pdoc)。
 */
export function calcProblemEntryRaw(pdoc: ProblemRpEntry, effectiveScore: number): number {
    const rawScore = Number(effectiveScore) || 0;
    if (rawScore <= 0) return 0;
    const objMeta = parseObjectivePaperMeta(pdoc.config);
    if (objMeta !== null) {
        if (objMeta.questionCount <= 1 || objMeta.totalScore <= 0) return 0;
        const ratio = min(rawScore / objMeta.totalScore, 1);
        return ratio >= 0.6 ? ratio * getObjectiveMaxRaw(objMeta.questionCount) : 0;
    }
    return min(rawScore, 100) * getProblemWeight(pdoc);
}

/**
 * 合并单用户的标准评测得分与 Scratch 审核通过作品（每题满分 100，按 pid 去重）并按分级桶累计 raw：
 * - 标准题要求 pdoc.nAccept > 0 且未隐藏；
 * - Scratch 审核通过作品不走评测机，pdoc.nAccept 可为 0，仅要求未隐藏；
 * - 两类均排除出题人自刷（pdoc.owner === uid）。
 */
export function calcCombinedProblemBuckets(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
): RpBucketTotals {
    const pids = new Set<number>([...standardScores.keys(), ...approvedScratchPids]);
    const buckets = createEmptyRpBuckets();
    for (const pid of pids) {
        const pdoc = problemMap.get(pid);
        if (!pdoc || pdoc.hidden || pdoc.owner === uid) continue;
        const fromScratch = approvedScratchPids.has(pid) ? 100 : 0;
        const stdScore = standardScores.get(pid) || 0;
        const fromStandard = stdScore > 0 && (pdoc.nAccept || 0) > 0 ? min(stdScore, 100) : 0;
        const effectiveScore = max(fromStandard, fromScratch);
        if (effectiveScore <= 0) continue;
        const entryRaw = calcProblemEntryRaw(pdoc, effectiveScore);
        if (entryRaw > 0) addProblemEntryToBuckets(buckets, pdoc, entryRaw);
    }
    return buckets;
}

export function calcCombinedProblemRaw(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
): number {
    const buckets = calcCombinedProblemBuckets(uid, standardScores, approvedScratchPids, problemMap);
    return buckets[1] + buckets[2] + buckets[3] + buckets[4];
}

export function calcCombinedProblemRp(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
): number {
    return calcProblemRpFromBuckets(
        calcCombinedProblemBuckets(uid, standardScores, approvedScratchPids, problemMap),
    );
}

export function sumRpInfo(rpInfo: Record<string, unknown> | undefined | null): number {
    if (!rpInfo || typeof rpInfo !== 'object') return 0;
    let total = 0;
    for (const value of Object.values(rpInfo)) {
        const n = Number(value);
        if (Number.isFinite(n)) total += n;
    }
    return max(0, total);
}

export function roundTwoDecimals(value: unknown): number {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100) / 100;
}

/**
 * 按升序变更流水解析某历史时刻 targetMs 的 Joycode RP 基线：
 * - 优先取 <= targetMs 的最近一条记录；
 * - 过渡期流水不足 X 天时，回退取最早一条已记录的值（不把上线前存量误算成新增）；
 * - 若尚无任何流水，回退为当前值。
 */
export function resolveJoycodeBaseline(
    history: ReadonlyArray<{ recordedAt: Date | number; rp: number }>,
    targetMs: number,
    currentRp: number,
): number {
    if (!history.length) return roundTwoDecimals(currentRp);
    let candidate: number | null = null;
    for (const entry of history) {
        const ts = entry.recordedAt instanceof Date ? entry.recordedAt.getTime() : Number(entry.recordedAt);
        if (!Number.isFinite(ts)) continue;
        if (ts <= targetMs) candidate = roundTwoDecimals(entry.rp);
        else break;
    }
    if (candidate !== null) return candidate;
    return roundTwoDecimals(history[0].rp);
}

export function roundRpChange(diff: number): number {
    if (!Number.isFinite(diff)) return 0;
    const rounded = Math.round(diff * 10) / 10;
    return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatRpChange(value: number): string {
    const rounded = roundRpChange(value);
    if (rounded > 0) return `+${rounded}`;
    return `${rounded}`;
}
