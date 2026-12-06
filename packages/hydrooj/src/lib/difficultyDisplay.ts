export const LUOGU_DIFFICULTY_LABELS = [
    '入门',
    '普及−',
    '普及/提高−',
    '普及+/提高',
    '提高+/省选−',
    '省选/NOI−',
    'NOI/NOI+/CTSC',
] as const;

export const SCRATCH_DIFFICULTY_LABELS = [
    '启蒙',
    '入门',
    '基础',
    '进阶',
    '挑战',
] as const;

export type DifficultyScale = 'luogu' | 'scratch';

export interface ProblemDifficultyInfo {
    value: number;
    label: string;
    scale: DifficultyScale;
}

export interface DifficultyProblemLike {
    pid?: string | number | null;
    tag?: unknown;
    difficulty?: unknown;
    config?: unknown;
}

const SCRATCH_TAG_RE = /^(?:scratch|scratch作品题|图形化)$/i;
const SCRATCH_PID_RE = /^(?:SCPROG|SCWORK)/i;

function isExclusiveScratchLangs(config: unknown): boolean {
    if (!config || typeof config !== 'object' || Array.isArray(config)) return false;
    const langs = (config as { langs?: unknown }).langs;
    if (!Array.isArray(langs) || !langs.length) return false;
    return langs.every((lang) => typeof lang === 'string' && lang.trim().toLowerCase().split('.')[0] === 'scratch');
}

export function isScratchProblem(pdoc: DifficultyProblemLike | null | undefined): boolean {
    if (!pdoc) return false;
    if (Array.isArray(pdoc.tag)) {
        for (const raw of pdoc.tag) {
            if (typeof raw === 'string' && SCRATCH_TAG_RE.test(raw.trim())) return true;
        }
    }
    const pid = typeof pdoc.pid === 'string' ? pdoc.pid.trim() : '';
    if (pid && SCRATCH_PID_RE.test(pid)) return true;
    return isExclusiveScratchLangs(pdoc.config);
}

export function resolveProblemDifficulty(
    pdoc: DifficultyProblemLike | null | undefined,
): ProblemDifficultyInfo | null {
    const n = Number(pdoc?.difficulty);
    if (!Number.isInteger(n) || n < 1) return null;
    if (isScratchProblem(pdoc) && n <= SCRATCH_DIFFICULTY_LABELS.length) {
        return {
            value: n,
            label: SCRATCH_DIFFICULTY_LABELS[n - 1],
            scale: 'scratch',
        };
    }
    if (n <= LUOGU_DIFFICULTY_LABELS.length) {
        return {
            value: n,
            label: LUOGU_DIFFICULTY_LABELS[n - 1],
            scale: 'luogu',
        };
    }
    return null;
}
