import difficultyAlgorithm from './difficulty';

const { log, max, min } = Math;

export function getProblemWeight(pdoc: { difficulty?: any; nSubmit?: number; nAccept?: number }): number {
    const difficulty = +pdoc.difficulty || difficultyAlgorithm(pdoc.nSubmit || 0, pdoc.nAccept || 0) || 5;
    return difficulty / 100;
}

export function calcProblemRpFromRaw(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    if (raw <= 2) return raw;
    return min(raw, log(raw) / log(1.03));
}

export interface ProblemRpEntry {
    docId: number;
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
 * 合并单用户的标准评测得分与 Scratch 审核通过作品（每题满分 100，按 pid 去重）并计算 raw 总值：
 * - 标准题要求 pdoc.nAccept > 0 且未隐藏；
 * - Scratch 审核通过作品不走评测机，pdoc.nAccept 可为 0，仅要求未隐藏；
 * - 两类均排除出题人自刷（pdoc.owner === uid）。
 */
export function calcCombinedProblemRaw(
    uid: number,
    standardScores: ReadonlyMap<number, number>,
    approvedScratchPids: ReadonlySet<number>,
    problemMap: ReadonlyMap<number, ProblemRpEntry>,
): number {
    const pids = new Set<number>([...standardScores.keys(), ...approvedScratchPids]);
    let raw = 0;
    for (const pid of pids) {
        const pdoc = problemMap.get(pid);
        if (!pdoc || pdoc.hidden || pdoc.owner === uid) continue;
        const fromScratch = approvedScratchPids.has(pid) ? 100 : 0;
        const stdScore = standardScores.get(pid) || 0;
        const fromStandard = stdScore > 0 && (pdoc.nAccept || 0) > 0 ? min(stdScore, 100) : 0;
        const effectiveScore = max(fromStandard, fromScratch);
        if (effectiveScore <= 0) continue;
        raw += calcProblemEntryRaw(pdoc, effectiveScore);
    }
    return raw;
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
