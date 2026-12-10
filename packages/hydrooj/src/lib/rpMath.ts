import difficultyAlgorithm from './difficulty';
import { isScratchProblem } from './difficultyDisplay';
import { chapterGespLevel } from './gespChapterLevel';

const { log, max, min } = Math;

export type RpTierBucket = 1 | 2 | 3 | 4;
export type RpLaneKey = 'd1' | 'd2' | 'obj' | 'd3p';
export type RpTierMap = Record<RpTierBucket, number>;
export interface RpBucketTotals {
    /** 车道 1：入门（difficulty=1，含 Scratch 启蒙）按 GESP 级别分档累计 */
    d1: RpTierMap;
    /** 车道 2：普及−（difficulty=2，含 Scratch 入门）按 GESP 级别分档累计 */
    d2: RpTierMap;
    /** 车道 3：客观理论卷（多小题试卷）按 GESP 级别分档累计 */
    obj: RpTierMap;
    /** 车道 4：普及/提高− 及以上（difficulty≥3，含 Scratch 基础~挑战）直通叠加 */
    d3p: number;
}

/** 入门难度（difficulty=1）按 GESP 级别细化后的满分基础分：G1/未标级 0.6、G2 0.8、G3 1.0、G4+ 1.2 */
export const ENTRY_DIFFICULTY_1_BASE_RAW: Record<RpTierBucket, number> = {
    1: 0.6,
    2: 0.8,
    3: 1.0,
    4: 1.2,
};

/** 阶梯挑战部分分：对 difficulty >= 2（普及- 及以上，含 Scratch 入门/基础/进阶/挑战）开放；d1 入门仍必须 100 分 AC */
export const CHALLENGE_PARTIAL_MIN_DIFFICULTY = 2;
/** 自动评测普及- 及以上题目（d2+）有效部分分起评门槛（≥10 分即按 0.6x 折算鼓励） */
export const CHALLENGE_PARTIAL_MIN_SCORE = 10;
/** 自动评测普及- 及以上题目（d2+）未 AC 部分分的挑战折算系数（预留 40%+ 作为 AC 突破尾款） */
export const CHALLENGE_PARTIAL_MULTIPLIER = 0.6;
/** 人工审核普及- 及以上作品题（d2+ Python 海龟 / Scratch 作品）「基础达标·冲满贯」的折算比例 */
export const ARTWORK_PARTIAL_MULTIPLIER = 0.5;

/** 四车道各自的对数缓坡缓冲带参数（满额区内 1:1 计入，超额后按 full + k * ln(1 + (x - full) / k) 平滑减速） */
export const RP_LANE_CURVES = {
    d1: {
        1: { full: 18, k: 8 },
        2: { full: 32, k: 8 },
        3: { full: 55, k: 10 },
        4: { full: 85, k: 12 },
    },
    d2: {
        2: { full: 24, k: 6 },
        3: { full: 56, k: 10 },
    },
    obj: {
        1: { full: 4, k: 2.5 },
        2: { full: 10, k: 4 },
        3: { full: 18, k: 6 },
    },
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

/** 解析题目所属 RP 独立车道（客观理论卷 obj / 入门 d1 / 普及− d2 / 高难度直通 d3p），不同难度互不挤占。 */
export function resolveProblemRpLane(pdoc: ProblemRpEntry): RpLaneKey {
    if (parseObjectivePaperMeta(pdoc?.config) !== null) return 'obj';
    const difficulty = +pdoc?.difficulty || difficultyAlgorithm(pdoc?.nSubmit || 0, pdoc?.nAccept || 0) || 5;
    if (difficulty <= 1) return 'd1';
    if (difficulty === 2) return 'd2';
    return 'd3p';
}

export function createEmptyRpBuckets(): RpBucketTotals {
    return {
        d1: { 1: 0, 2: 0, 3: 0, 4: 0 },
        d2: { 1: 0, 2: 0, 3: 0, 4: 0 },
        obj: { 1: 0, 2: 0, 3: 0, 4: 0 },
        d3p: 0,
    };
}

export function addProblemEntryToBuckets(
    buckets: RpBucketTotals,
    pdoc: ProblemRpEntry,
    rawDelta: number,
): void {
    if (!Number.isFinite(rawDelta) || rawDelta <= 0) return;
    const lane = resolveProblemRpLane(pdoc);
    if (lane === 'd3p') {
        buckets.d3p += rawDelta;
        return;
    }
    const bucket = resolveProblemRpBucket(pdoc);
    buckets[lane][bucket] += rawDelta;
}

function readTier(map: Partial<RpTierMap> | undefined, tier: RpTierBucket): number {
    return max(0, Number(map?.[tier]) || 0);
}

/**
 * 计算四车道各自折算后的总有效原始分（四条车道互不挤占）：
 * - 车道 1（入门 d1）：G1(18,k=8) → G1~2(32,k=8) → G1~3(55,k=10) → 全部入门含 G4+(85,k=12)
 * - 车道 2（普及− d2）：G1~2(24,k=6) → G1~3(56,k=10) → +G4+ 普及−
 * - 车道 3（客观理论卷 obj）：G1(4,k=2.5) → G1~2(10,k=4) → G1~3(18,k=6) → +G4+ 理论卷
 * - 车道 4（d3+ 高难度直通车）：1:1 直接叠加
 */
export function calcEffectiveRawFromBuckets(buckets: Partial<RpBucketTotals>): number {
    const d1_1 = applyLogSoftTail(readTier(buckets.d1, 1), RP_LANE_CURVES.d1[1].full, RP_LANE_CURVES.d1[1].k);
    const d1_12 = applyLogSoftTail(d1_1 + readTier(buckets.d1, 2), RP_LANE_CURVES.d1[2].full, RP_LANE_CURVES.d1[2].k);
    const d1_123 = applyLogSoftTail(d1_12 + readTier(buckets.d1, 3), RP_LANE_CURVES.d1[3].full, RP_LANE_CURVES.d1[3].k);
    const d1Eff = applyLogSoftTail(d1_123 + readTier(buckets.d1, 4), RP_LANE_CURVES.d1[4].full, RP_LANE_CURVES.d1[4].k);

    const d2_12 = applyLogSoftTail(
        readTier(buckets.d2, 1) + readTier(buckets.d2, 2),
        RP_LANE_CURVES.d2[2].full,
        RP_LANE_CURVES.d2[2].k,
    );
    const d2_123 = applyLogSoftTail(d2_12 + readTier(buckets.d2, 3), RP_LANE_CURVES.d2[3].full, RP_LANE_CURVES.d2[3].k);
    const d2Eff = d2_123 + readTier(buckets.d2, 4);

    const obj_1 = applyLogSoftTail(readTier(buckets.obj, 1), RP_LANE_CURVES.obj[1].full, RP_LANE_CURVES.obj[1].k);
    const obj_12 = applyLogSoftTail(obj_1 + readTier(buckets.obj, 2), RP_LANE_CURVES.obj[2].full, RP_LANE_CURVES.obj[2].k);
    const obj_123 = applyLogSoftTail(obj_12 + readTier(buckets.obj, 3), RP_LANE_CURVES.obj[3].full, RP_LANE_CURVES.obj[3].k);
    const objEff = obj_123 + readTier(buckets.obj, 4);

    const d3pEff = max(0, Number(buckets.d3p) || 0);
    return d1Eff + d2Eff + objEff + d3pEff;
}

export function calcProblemRpFromRaw(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    if (raw <= 2) return raw;
    return min(raw, log(raw) / log(1.03));
}

export function calcProblemRpFromBuckets(buckets: Partial<RpBucketTotals>): number {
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

/** 解析题目数值难度（未显式标级时回退至通过率算法，兜底 5）。 */
export function resolveProblemDifficultyNum(pdoc: ProblemRpEntry): number {
    return +pdoc?.difficulty || difficultyAlgorithm(pdoc?.nSubmit || 0, pdoc?.nAccept || 0) || 5;
}

/** 判定题目是否支持「阶梯挑战部分分 / 作品基础达标」（仅 d3+ 非客观卷题目开放；d1/d2 必须 100 分 AC）。 */
export function isChallengePartialEligibleProblem(pdoc: ProblemRpEntry): boolean {
    if (!pdoc) return false;
    if (parseObjectivePaperMeta(pdoc.config) !== null) return false;
    return resolveProblemDifficultyNum(pdoc) >= CHALLENGE_PARTIAL_MIN_DIFFICULTY;
}

/** 判定标准自动评测题是否具备 RP 计分资格：d3+ 挑战题不再被全站 nAccept > 0 锁死，低阶与客观卷沿用 nAccept > 0。 */
export function canStandardProblemScoreRp(pdoc: ProblemRpEntry): boolean {
    if (!pdoc) return false;
    return isChallengePartialEligibleProblem(pdoc) || (pdoc.nAccept || 0) > 0;
}

/**
 * 计算单题在给定有效得分下贡献的 raw 值：
 * - 客观题：1 题单道小题不计 RP（返回 0）；>=2 题理论卷按真实满分 totalScore 的得分率 >=60% 折算；
 * - d1 / d2 普通编程题：收紧为必须 100 分 AC 才计入（返回满分权重，未 AC 返回 0）；
 * - d3+ 中高阶编程题：50 分起评，50~99 分按得分率 * 0.6 挑战折算，100 分 AC 释放 100% 满分权重。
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
    const score = min(rawScore, 100);
    const fullRaw = 100 * getProblemWeight(pdoc);
    if (score >= 100) return fullRaw;
    if (!isChallengePartialEligibleProblem(pdoc)) return 0;
    if (score < CHALLENGE_PARTIAL_MIN_SCORE) return 0;
    return fullRaw * (score / 100) * CHALLENGE_PARTIAL_MULTIPLIER;
}

/**
 * 计算人工审核作品题（Scratch 作品题 / Python 海龟作品题）在指定审核档位下贡献的 raw 值：
 * - approved：全难度发放 100% 满分权重；
 * - partial（基础达标·冲满贯）：仅对 d3+ 进阶作品发放 50% 权重，d1/d2 返回 0。
 */
export function calcArtworkEntryRaw(pdoc: ProblemRpEntry, tier: 'partial' | 'approved'): number {
    const fullRaw = calcProblemEntryRaw(pdoc, 100);
    if (fullRaw <= 0) return 0;
    if (tier === 'approved') return fullRaw;
    if (tier === 'partial' && isChallengePartialEligibleProblem(pdoc)) {
        return fullRaw * ARTWORK_PARTIAL_MULTIPLIER;
    }
    return 0;
}

/**
 * 合并单用户的标准评测得分与作品审核结果（满贯 100% / d3+ 基础达标 50%，按 pid 去重取高）并按分级桶累计 raw：
 * - 标准题：d3+ 放开 nAccept > 0 限制，d1/d2 与客观卷要求 pdoc.nAccept > 0，且均需未隐藏；
 * - 作品题不走评测机，pdoc.nAccept 可为 0，仅要求未隐藏；
 * - 两类均排除出题人自刷（pdoc.owner === uid）。
 */
export function calcCombinedProblemBuckets(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
    partialArtworkPids?: ReadonlySet<number>,
): RpBucketTotals {
    const pids = new Set<number>([
        ...standardScores.keys(),
        ...approvedScratchPids,
        ...(partialArtworkPids ? partialArtworkPids : []),
    ]);
    const buckets = createEmptyRpBuckets();
    for (const pid of pids) {
        const pdoc = problemMap.get(pid);
        if (!pdoc || pdoc.hidden || pdoc.owner === uid) continue;
        const stdScore = standardScores.get(pid) || 0;
        const stdRaw = stdScore > 0 && canStandardProblemScoreRp(pdoc)
            ? calcProblemEntryRaw(pdoc, min(stdScore, 100))
            : 0;
        const artRaw = approvedScratchPids.has(pid)
            ? calcArtworkEntryRaw(pdoc, 'approved')
            : (partialArtworkPids?.has(pid) ? calcArtworkEntryRaw(pdoc, 'partial') : 0);
        const entryRaw = max(stdRaw, artRaw);
        if (entryRaw > 0) addProblemEntryToBuckets(buckets, pdoc, entryRaw);
    }
    return buckets;
}

export function calcCombinedProblemRaw(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
    partialArtworkPids?: ReadonlySet<number>,
): number {
    const b = calcCombinedProblemBuckets(uid, standardScores, approvedScratchPids, problemMap, partialArtworkPids);
    const sumTier = (m: RpTierMap) => m[1] + m[2] + m[3] + m[4];
    return sumTier(b.d1) + sumTier(b.d2) + sumTier(b.obj) + b.d3p;
}

/** 轨道一（实力 RP）：中高阶题（d2/d3+/G3+客观卷）按单题基础分降序的指数衰减因子（Σ h_i · 0.98^i） */
export const PROBLEM_STRENGTH_DECAY_FACTOR = 0.98;
/** 轨道一（实力 RP）：低阶入门题（所有 d1 及 G1~G2 客观卷）专属更快衰减因子（Σ l_j · 0.92^j，绝对上界 15） */
export const PROBLEM_STRENGTH_LOW_DECAY_FACTOR = 0.92;
/** 轨道一（实力 RP）：低阶入门题随中高阶实力 RP (H) 折减的尺度参数（乘 e^{-H/18}；因 18 > L_max=15，数学严格单调不降） */
export const PROBLEM_STRENGTH_LOW_DAMPING_SCALE = 18;
/** 乐叮岛闯关分计入总实力 RP 的柔和折算参数：≤4 1:1 计入，超出后按 4 + 8*(1 - e^{-(x-4)/8}) 柔和封顶 12 */
export const JOYCODE_STRENGTH_FULL = 4;
export const JOYCODE_STRENGTH_CAP = 12;

export interface ProblemStrengthEntry {
    score: number;
    isLowTier?: boolean;
}

/** 判定题目是否属于轨道一「低阶入门题」：所有 d1（含 Scratch 启蒙）及 G1~G2 客观理论卷。 */
export function isLowTierStrengthProblem(pdoc: ProblemRpEntry): boolean {
    const lane = resolveProblemRpLane(pdoc);
    if (lane === 'd1') return true;
    if (lane === 'obj') return resolveProblemRpBucket(pdoc) <= 2;
    return false;
}

function sumDescendingDecay(scores: number[], decay: number): number {
    if (!scores.length) return 0;
    scores.sort((a, b) => b - a);
    let sum = 0;
    let weight = 1;
    for (const value of scores) {
        sum += value * weight;
        weight *= decay;
    }
    return sum;
}

/**
 * 计算轨道一「题目实力 RP」：
 * - 中高阶题（d2 / d3+ / G3+ 客观卷）：H = Σ h_i · 0.98^i（保护前排靠难题获得的绝对分）；
 * - 低阶入门题（所有 d1 + G1~G2 客观卷）：L = Σ l_j · 0.92^j，随高阶实力分折减为 L · e^{-H / 18}；
 * - 数学保证：因 L_max = 1.2 / (1 - 0.92) = 15 < 18，对任意合法题集严格单调不降。
 */
export function calcProblemStrengthRpFromEntries(entries: Iterable<ProblemStrengthEntry>): number {
    const highScores: number[] = [];
    const lowScores: number[] = [];
    for (const entry of entries) {
        const raw = Number(entry?.score);
        if (!Number.isFinite(raw) || raw <= 0) continue;
        if (entry.isLowTier) lowScores.push(raw);
        else highScores.push(raw);
    }
    const highRp = sumDescendingDecay(highScores, PROBLEM_STRENGTH_DECAY_FACTOR);
    if (!lowScores.length) return highRp;
    const lowBase = sumDescendingDecay(lowScores, PROBLEM_STRENGTH_LOW_DECAY_FACTOR);
    const lowRp = lowBase * Math.exp(-highRp / PROBLEM_STRENGTH_LOW_DAMPING_SCALE);
    return highRp + lowRp;
}

/** 按单题基础分从高到低排序并以 0.98^i 指数衰减求和，计算轨道一「题目实力 RP」（纯数值兼容入口）。 */
export function calcProblemStrengthRpFromScores(scores: Iterable<number>): number {
    const valid: number[] = [];
    for (const raw of scores) {
        if (Number.isFinite(raw) && raw > 0) valid.push(raw);
    }
    return sumDescendingDecay(valid, PROBLEM_STRENGTH_DECAY_FACTOR);
}

/** 将乐叮岛原始闯关分柔和折算为计入总实力 RP 的分值（≤4 1:1，超出按柔和封顶渐近逼近 12；商城月度活跃分仍 100% 全额计入）。 */
export function calcJoycodeStrengthRp(rawJoycode: number): number {
    const val = Number(rawJoycode);
    if (!Number.isFinite(val) || val <= 0) return 0;
    if (val <= JOYCODE_STRENGTH_FULL) return val;
    const headroom = JOYCODE_STRENGTH_CAP - JOYCODE_STRENGTH_FULL;
    return JOYCODE_STRENGTH_FULL + headroom * (1 - Math.exp(-(val - JOYCODE_STRENGTH_FULL) / headroom));
}

export function calcCombinedProblemStrengthRp(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
    partialArtworkPids?: ReadonlySet<number>,
): number {
    const pids = new Set<number>([
        ...standardScores.keys(),
        ...approvedScratchPids,
        ...(partialArtworkPids ? partialArtworkPids : []),
    ]);
    const entries: ProblemStrengthEntry[] = [];
    for (const pid of pids) {
        const pdoc = problemMap.get(pid);
        if (!pdoc || pdoc.hidden || pdoc.owner === uid) continue;
        const stdScore = standardScores.get(pid) || 0;
        const stdRaw = stdScore > 0 && canStandardProblemScoreRp(pdoc)
            ? calcProblemEntryRaw(pdoc, min(stdScore, 100))
            : 0;
        const artRaw = approvedScratchPids.has(pid)
            ? calcArtworkEntryRaw(pdoc, 'approved')
            : (partialArtworkPids?.has(pid) ? calcArtworkEntryRaw(pdoc, 'partial') : 0);
        const entryRaw = max(stdRaw, artRaw);
        if (entryRaw > 0) entries.push({ score: entryRaw, isLowTier: isLowTierStrengthProblem(pdoc) });
    }
    return calcProblemStrengthRpFromEntries(entries);
}

export function calcCombinedProblemRp(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
    partialArtworkPids?: ReadonlySet<number>,
): number {
    return calcProblemRpFromBuckets(
        calcCombinedProblemBuckets(uid, standardScores, approvedScratchPids, problemMap, partialArtworkPids),
    );
}

export function sumRpInfo(rpInfo: Record<string, unknown> | undefined | null): number {
    if (!rpInfo || typeof rpInfo !== 'object') return 0;
    let total = 0;
    for (const [key, value] of Object.entries(rpInfo)) {
        const n = Number(value);
        if (!Number.isFinite(n)) continue;
        total += key === 'joycode' ? calcJoycodeStrengthRp(n) : n;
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

export interface RecordRpBadgeInfo {
    gain: number;
    remaining: number;
    tone: 'full' | 'partial' | 'upgrade';
    text: string;
    title: string;
}

/**
 * 给定单道题的历史已获最高 raw 与本次提交达成的新 raw，计算记录页阶梯 +RP 徽标：
 * - 无净增量返回 null；
 * - 未达满分返回琥珀/青蓝阶梯提示（挑战/突破/达标 +X · AC/满分再 +Y）；
 * - 达满分返回绿色满贯徽标（直接满分显示 +X，从部分分补满显示 满贯 +X）。
 */
export function buildRecordRpBadge(
    pdoc: ProblemRpEntry,
    prevRaw: number,
    curRaw: number,
    kind: 'standard' | 'artwork' = 'standard',
): RecordRpBadgeInfo | null {
    if (!Number.isFinite(curRaw) || curRaw <= prevRaw + 1e-9) return null;
    const gain = roundRpChange(curRaw - Math.max(0, prevRaw));
    if (gain <= 0) return null;
    const objMeta = kind === 'standard' ? parseObjectivePaperMeta(pdoc.config) : null;
    const fullRaw = objMeta
        ? (objMeta.questionCount > 1 ? getObjectiveMaxRaw(objMeta.questionCount) : 0)
        : calcProblemEntryRaw(pdoc, 100);
    const remaining = roundRpChange(Math.max(0, fullRaw - curRaw));
    if (remaining <= 0) {
        if (prevRaw > 1e-9) {
            const label = kind === 'artwork' ? '满贯' : (objMeta ? '满分' : 'AC 满贯');
            return {
                gain,
                remaining: 0,
                tone: 'full',
                text: `${label} +${gain}`,
                title: `${label}补齐尾款 +${gain} RP（本题累计基础分 +${roundRpChange(fullRaw)}）`,
            };
        }
        return {
            gain,
            remaining: 0,
            tone: 'full',
            text: `+${gain}`,
            title: kind === 'artwork'
                ? `首次确认本题基础分 +${gain}（实力 RP 按难度降序 0.98ⁱ 加权计入；商城月度活跃分按四车道独立累计）`
                : `首次通过本题基础分 +${gain}（实力 RP 按难度降序 0.98ⁱ 加权计入；商城月度活跃分按四车道独立累计）`,
        };
    }
    const prefix = kind === 'artwork'
        ? '基础达标'
        : (objMeta ? '达标' : (prevRaw > 1e-9 ? '突破' : '挑战'));
    const targetWord = kind === 'artwork' ? '满贯' : (objMeta ? '满分' : 'AC');
    return {
        gain,
        remaining,
        tone: prevRaw > 1e-9 ? 'upgrade' : 'partial',
        text: `${prefix} +${gain} · ${targetWord}再 +${remaining}`,
        title: `${prefix}入账 +${gain} RP，补至${targetWord}还可再解锁 +${remaining} RP（实力 RP 按 0.98ⁱ 衰减计入）`,
    };
}
