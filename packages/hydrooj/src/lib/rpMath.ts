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
