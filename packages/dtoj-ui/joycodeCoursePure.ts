export const JOYCODE_LANGS = ['scratch', 'python', 'cpp'] as const;
export type JoycodeLang = '' | typeof JOYCODE_LANGS[number];

export interface JoycodeCatalogLevel {
    levelId: string;
    title: string;
    order: number;
    languages: string[];
    minStarsToPass: number;
}

export interface JoycodeCatalogSection {
    sectionId: string;
    title: string;
    order: number;
    levels: JoycodeCatalogLevel[];
}

export interface JoycodeCatalogChapter {
    chapterId: string;
    title: string;
    order: number;
    sections: JoycodeCatalogSection[];
}

export interface JoycodeCatalog {
    chapters: JoycodeCatalogChapter[];
}

export interface ResolvedJoycodeLevel {
    levelId: string;
    title: string;
    chapterId: string;
    chapterTitle: string;
    sectionId: string;
    sectionTitle: string;
    languages: string[];
    minStarsToPass: number;
    missing?: boolean;
}

export interface JoycodeStudentLevelLangProgress {
    bestStars: number;
    attempts: number;
    passed: boolean;
    lastPlayedAt: string | null;
}

export interface JoycodeStudentLevelProgress {
    bestStars: number;
    passed: boolean;
    attempted: boolean;
    lastPlayedAt: string | null;
    clearedLanguages: string[];
    langs: Record<string, JoycodeStudentLevelLangProgress>;
}

export interface JoycodeStudentProgress {
    linked: boolean;
    nickname?: string;
    levels: Record<string, JoycodeStudentLevelProgress>;
}

export interface JoycodeProgressResponse {
    thresholds: Record<string, number>;
    students: Record<string, JoycodeStudentProgress>;
}

export interface JoycodeLevelEvaluation {
    linked: boolean;
    passed: boolean;
    attempted: boolean;
    stars: number;
    threshold: number;
    lastPlayedAt: Date | null;
    clearedLanguages: string[];
}

export interface JoycodeContestLevelProgress {
    bestStars: number;
    bestSteps: number | null;
    bestInstructions: number | null;
    bestElapsedSec: number | null;
    attempts: number;
    attempted: boolean;
    lastPlayedAt: string | null;
    bestLang?: string | null;
}

export interface JoycodeContestStudentProgress {
    linked: boolean;
    nickname?: string;
    levels: Record<string, JoycodeContestLevelProgress>;
}

export interface JoycodeContestProgressResponse {
    contestKey: string;
    levelStats: Record<string, { nSubmit: number, nAccept: number }>;
    students: Record<string, JoycodeContestStudentProgress>;
}

export interface JoycodeContestStudentSummary {
    uid: number;
    totalStars: number;
    totalSteps: number;
    totalInstructions: number;
    totalTimeSec: number;
    solvedCount: number;
}

export const CONTEST_ID_RE = /^[0-9a-fA-F]{24}$/;
export const DOMAIN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const DEFAULT_HYDRO_ORIGIN = 'https://mahao.anosm.com';
export const DEFAULT_JOYCODE_ORIGIN = 'https://joycode.anosm.com';
export const LEVEL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_JOYCODE_LEVELS = 200;

function parseOriginUrl(raw?: string): string {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(clean)) return '';
    try {
        const url = new URL(clean);
        if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin === clean) {
            return clean;
        }
    } catch {
        // ignore invalid origin
    }
    return '';
}

export function resolveHydroOrigin(
    serverUrlSetting?: string,
    envPublicUrl?: string,
    reqHost?: string,
    forwardedProto?: string,
): string {
    const fromEnv = parseOriginUrl(envPublicUrl);
    if (fromEnv) return fromEnv;
    const fromSetting = parseOriginUrl(serverUrlSetting);
    if (fromSetting) return fromSetting;
    const host = String(reqHost || '').split(',')[0].trim();
    if (host && !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) && /^[A-Za-z0-9.:-]+$/.test(host)) {
        const proto = String(forwardedProto || '').split(',')[0].trim().toLowerCase() === 'http' ? 'http' : 'https';
        return `${proto}://${host}`;
    }
    return DEFAULT_HYDRO_ORIGIN;
}

export function joycodeOrigin(): string {
    const raw = (process.env.JOYCODE_PUBLIC_URL || DEFAULT_JOYCODE_ORIGIN).replace(/\/+$/, '');
    try {
        const url = new URL(raw);
        if (url.protocol === 'https:' && url.origin === raw) return raw;
    } catch {
        // ignore invalid env URL and fall back
    }
    return DEFAULT_JOYCODE_ORIGIN;
}

export function parseJoycodeLevelIds(raw: unknown): string[] {
    const parts = Array.isArray(raw)
        ? raw.map((item) => String(item ?? ''))
        : typeof raw === 'string'
            ? raw.split(/[\s,，]+/)
            : [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
        const lid = part.trim();
        if (!lid || seen.has(lid) || !LEVEL_ID_RE.test(lid)) continue;
        seen.add(lid);
        out.push(lid);
        if (out.length >= MAX_JOYCODE_LEVELS) break;
    }
    return out;
}

export function normalizeJoycodeLang(raw: unknown): JoycodeLang {
    const value = String(raw ?? '').trim().toLowerCase();
    return (JOYCODE_LANGS as readonly string[]).includes(value) ? (value as JoycodeLang) : '';
}

export function joycodeLangLabel(lang?: string): string {
    const clean = normalizeJoycodeLang(lang);
    if (clean === 'scratch') return '图形化';
    if (clean === 'python') return 'Python';
    if (clean === 'cpp') return 'C++';
    return '任意语言';
}

export function joycodeLevelLaunchUrl(levelId: string, lang?: string): string {
    const origin = joycodeOrigin();
    const lid = String(levelId || '').trim();
    if (!LEVEL_ID_RE.test(lid)) return `${origin}/`;
    const url = new URL(`${origin}/api/auth/oj/start`);
    url.searchParams.set('levelId', lid);
    const cleanLang = normalizeJoycodeLang(lang);
    if (cleanLang) url.searchParams.set('lang', cleanLang);
    return url.toString();
}

export function joycodeContestLaunchUrl(
    contestId: string,
    domainId: string,
    levelId: string,
    lang?: string,
): string {
    const origin = joycodeOrigin();
    const cid = String(contestId || '').trim();
    const did = String(domainId || 'system').trim() || 'system';
    const lid = String(levelId || '').trim();
    if (!CONTEST_ID_RE.test(cid) || !DOMAIN_ID_RE.test(did) || !LEVEL_ID_RE.test(lid)) {
        return `${origin}/`;
    }
    const url = new URL(`${origin}/api/auth/oj/start`);
    url.searchParams.set('contestId', cid);
    url.searchParams.set('domainId', did);
    url.searchParams.set('levelId', lid);
    const cleanLang = normalizeJoycodeLang(lang);
    if (cleanLang) url.searchParams.set('lang', cleanLang);
    return url.toString();
}

export function drawRandomJoycodeLevels(
    catalog: JoycodeCatalog | null | undefined,
    options: {
        chapterIds?: string[];
        count: number;
        lang?: JoycodeLang;
        excludeIds?: string[];
        rng?: () => number;
    },
): string[] {
    const targetCount = Math.floor(Number(options?.count) || 0);
    if (targetCount <= 0 || !catalog?.chapters?.length) return [];
    const chapterFilter = options.chapterIds?.length ? new Set(options.chapterIds.map(String)) : null;
    const exclude = new Set((options.excludeIds || []).map(String));
    const requiredLang = normalizeJoycodeLang(options.lang);
    const seen = new Set<string>();
    const pool: string[] = [];

    for (const ch of catalog.chapters) {
        if (chapterFilter && !chapterFilter.has(String(ch.chapterId || ''))) continue;
        for (const sec of ch.sections || []) {
            for (const lv of sec.levels || []) {
                const lid = String(lv.levelId || '').trim();
                if (!lid || !LEVEL_ID_RE.test(lid) || seen.has(lid) || exclude.has(lid)) continue;
                const langs = Array.isArray(lv.languages) && lv.languages.length
                    ? lv.languages
                    : [...JOYCODE_LANGS];
                if (requiredLang && !langs.includes(requiredLang)) continue;
                seen.add(lid);
                pool.push(lid);
            }
        }
    }

    const rng = typeof options.rng === 'function' ? options.rng : Math.random;
    for (let i = pool.length - 1; i > 0; i--) {
        const raw = rng();
        const safe = Number.isFinite(raw) ? Math.min(0.999999999999, Math.max(0, raw)) : 0;
        const j = Math.floor(safe * (i + 1));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
    }
    return pool.slice(0, Math.min(targetCount, MAX_JOYCODE_LEVELS, pool.length));
}

export function summarizeJoycodeContestStudent(
    uid: number,
    levelIds: string[],
    student?: JoycodeContestStudentProgress | null,
): JoycodeContestStudentSummary {
    let totalStars = 0;
    let totalSteps = 0;
    let totalInstructions = 0;
    let totalTimeSec = 0;
    let solvedCount = 0;
    for (const lid of levelIds) {
        const lv = student?.levels?.[lid];
        const stars = Math.min(3, Math.max(0, Math.floor(Number(lv?.bestStars) || 0)));
        if (stars <= 0) continue;
        solvedCount += 1;
        totalStars += stars;
        totalSteps += Math.max(0, Math.floor(Number(lv?.bestSteps) || 0));
        totalInstructions += Math.max(0, Math.floor(Number(lv?.bestInstructions) || 0));
        totalTimeSec += Math.max(0, Math.floor(Number(lv?.bestElapsedSec) || 0));
    }
    return {
        uid,
        totalStars,
        totalSteps,
        totalInstructions,
        totalTimeSec,
        solvedCount,
    };
}

/** 乐叮岛比赛排行榜排序：总星数降序 → 有效总步数升序 → 有效总指令数升序 → 有效总耗时升序。 */
export function compareJoycodeContestSummaries(
    a: JoycodeContestStudentSummary,
    b: JoycodeContestStudentSummary,
): number {
    if (a.totalStars !== b.totalStars) return b.totalStars - a.totalStars;
    if (a.totalSteps !== b.totalSteps) return a.totalSteps - b.totalSteps;
    if (a.totalInstructions !== b.totalInstructions) return a.totalInstructions - b.totalInstructions;
    return a.totalTimeSec - b.totalTimeSec;
}

export function resolveJoycodeLevels(levelIds: string[], catalog: JoycodeCatalog | null): ResolvedJoycodeLevel[] {
    const index = new Map<string, ResolvedJoycodeLevel>();
    for (const chapter of catalog?.chapters || []) {
        for (const section of chapter.sections || []) {
            for (const level of section.levels || []) {
                index.set(level.levelId, {
                    levelId: level.levelId,
                    title: level.title || level.levelId,
                    chapterId: chapter.chapterId || '',
                    chapterTitle: chapter.title || '',
                    sectionId: section.sectionId || '',
                    sectionTitle: section.title || '',
                    languages: Array.isArray(level.languages) && level.languages.length
                        ? level.languages
                        : [...JOYCODE_LANGS],
                    minStarsToPass: Number.isFinite(level.minStarsToPass) ? level.minStarsToPass : 1,
                });
            }
        }
    }
    return levelIds.map((levelId) => index.get(levelId) || {
        levelId,
        title: levelId,
        chapterId: '',
        chapterTitle: '',
        sectionId: '',
        sectionTitle: '',
        languages: [...JOYCODE_LANGS],
        minStarsToPass: 1,
        missing: true,
    });
}

function parseIsoDate(raw: string | null | undefined): Date | null {
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
}

export function evaluateJoycodeLevel(
    student: JoycodeStudentProgress | null | undefined,
    levelId: string,
    requiredLang: JoycodeLang = '',
    thresholdFallback = 1,
): JoycodeLevelEvaluation {
    if (!student || !student.linked) {
        return {
            linked: false,
            passed: false,
            attempted: false,
            stars: 0,
            threshold: thresholdFallback,
            lastPlayedAt: null,
            clearedLanguages: [],
        };
    }
    const lv = student.levels?.[levelId];
    if (!lv) {
        return {
            linked: true,
            passed: false,
            attempted: false,
            stars: 0,
            threshold: thresholdFallback,
            lastPlayedAt: null,
            clearedLanguages: [],
        };
    }
    if (requiredLang) {
        const shard = lv.langs?.[requiredLang];
        if (!shard) {
            return {
                linked: true,
                passed: false,
                attempted: false,
                stars: 0,
                threshold: thresholdFallback,
                lastPlayedAt: null,
                clearedLanguages: [],
            };
        }
        const stars = Number(shard.bestStars) || 0;
        const attempts = Number(shard.attempts) || 0;
        const passed = !!shard.passed;
        const attempted = passed || stars > 0 || attempts > 0;
        return {
            linked: true,
            passed,
            attempted,
            stars,
            threshold: thresholdFallback,
            lastPlayedAt: attempted ? parseIsoDate(shard.lastPlayedAt) : null,
            clearedLanguages: passed ? [requiredLang] : [],
        };
    }
    const stars = Number(lv.bestStars) || 0;
    const passed = !!lv.passed;
    const attempted = passed || !!lv.attempted || stars > 0;
    return {
        linked: true,
        passed,
        attempted,
        stars,
        threshold: thresholdFallback,
        lastPlayedAt: attempted ? parseIsoDate(lv.lastPlayedAt) : null,
        clearedLanguages: Array.isArray(lv.clearedLanguages) ? lv.clearedLanguages : [],
    };
}

export function hasPassedAllJoycodeLevels(
    student: JoycodeStudentProgress | null | undefined,
    levelIds: string[],
    requiredLang: JoycodeLang = '',
    thresholds: Record<string, number> = {},
): boolean {
    if (!levelIds.length) return true;
    return levelIds.every((lid) => evaluateJoycodeLevel(
        student,
        lid,
        requiredLang,
        thresholds[lid] ?? 1,
    ).passed);
}

/** 乐叮岛关卡取并集：保留那份在前，按传入顺序去重合并。 */
export function mergedJoycodeLevels(tdocs: any[]): string[] {
    const raw: string[] = [];
    for (const tdoc of tdocs) {
        for (const lid of parseJoycodeLevelIds(tdoc?.joycodeLevels)) raw.push(lid);
    }
    return parseJoycodeLevelIds(raw);
}

/** 合并后建议/要求语言：所有非空值一致时保留，存在多种不同语言限制时放宽为任意语言（空串）。 */
export function mergedJoycodeLang(tdocs: any[]): JoycodeLang {
    const langs = [...new Set(tdocs
        .map((tdoc) => normalizeJoycodeLang(tdoc?.joycodeLang))
        .filter(Boolean))];
    return langs.length === 1 ? langs[0] : '';
}
