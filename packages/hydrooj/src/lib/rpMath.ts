import difficultyAlgorithm from './difficulty';

const { log, max, min } = Math;

export function getProblemWeight(pdoc: { difficulty?: any; nSubmit?: number; nAccept?: number }): number {
    const difficulty = +pdoc.difficulty || difficultyAlgorithm(pdoc.nSubmit || 0, pdoc.nAccept || 0) || 5;
    return difficulty / 100;
}

export function calcProblemRpFromRaw(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return max(0, min(raw, log(raw) / log(1.03)));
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

function parseObjectiveObject(obj: Record<string, unknown>): number | null {
    if (typeof obj.type !== 'string' || obj.type.trim() !== 'objective') return null;
    const { answers } = obj;
    if (answers && typeof answers === 'object' && !Array.isArray(answers)) {
        return Object.keys(answers).length;
    }
    return 0;
}

/**
 * 解析客观题配置中的小题数量：
 * - 非客观题（type !== 'objective'）返回 null；
 * - 兼容已解析对象、JSON 字符串和 YAML 字符串；
 * - 若确认是客观题但未解析出题号，返回 0。
 */
export function parseObjectiveQuestionCount(config: unknown): number | null {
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
    const keys = new Set<string>();

    for (const line of lines) {
        if (!inAnswers) {
            const answersMatch = line.match(/^answers\s*:\s*(.*)$/);
            if (answersMatch) {
                const rest = answersMatch[1].trim();
                if (rest.startsWith('{')) {
                    try {
                        const parsed = JSON.parse(rest);
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            return Object.keys(parsed).length;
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
        if (indent !== baseIndent) continue;

        const keyMatch = stripped.match(/^(?:'([^']+)'|"([^"]+)"|((?!-\s)[^:\s#][^:]*?))\s*:(?:\s|$)/);
        if (keyMatch) {
            const key = (keyMatch[1] ?? keyMatch[2] ?? keyMatch[3] ?? '').trim();
            if (key) keys.add(key);
        }
    }

    return keys.size;
}

/**
 * 客观题满分的 raw 上限（精简 5 档阶梯）：
 * <=0 -> 0; 1 -> 0.05; 2~10 -> 0.5; 11~20 -> 1.0; 21~30 -> 1.5; >=31 -> 2.0
 */
export function getObjectiveMaxRaw(questionCount: number): number {
    if (!Number.isFinite(questionCount) || questionCount <= 0) return 0;
    if (questionCount === 1) return 0.05;
    if (questionCount <= 10) return 0.5;
    if (questionCount <= 20) return 1.0;
    if (questionCount <= 30) return 1.5;
    return 2.0;
}

/**
 * 计算单题在给定有效得分下贡献的 raw 值：
 * - 客观题：1 题需满分 100 得 0.05；>=2 题需及格 >=60 按比例折算；
 * - 普通编程题 / Scratch 作品题：score * getProblemWeight(pdoc)。
 */
export function calcProblemEntryRaw(pdoc: ProblemRpEntry, effectiveScore: number): number {
    const score = min(max(Number(effectiveScore) || 0, 0), 100);
    if (score <= 0) return 0;
    const qCount = parseObjectiveQuestionCount(pdoc.config);
    if (qCount !== null) {
        if (qCount <= 0) return 0;
        if (qCount === 1) return score >= 100 ? 0.05 : 0;
        return score >= 60 ? (score / 100) * getObjectiveMaxRaw(qCount) : 0;
    }
    return score * getProblemWeight(pdoc);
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
