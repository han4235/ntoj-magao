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
        raw += effectiveScore * getProblemWeight(pdoc);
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
