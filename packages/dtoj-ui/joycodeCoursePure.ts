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

export type JoycodeGuardMode = 'off' | 'standard' | 'strict';

export interface JoycodeGuardConfig {
    mode: JoycodeGuardMode;
    switchWarn: number;
    switchDanger: number;
    pasteWarn: number;
    pasteDanger: number;
    metricsRevealed: boolean;
}

export interface JoycodeContestStatusLike {
    attend?: number;
    startAt?: Date | string | null;
    endAt?: Date | string | null;
    pauseAt?: Date | string | null;
    pausedTotal?: number;
}

export type JoycodeIntegrityReviewStatus = 'pending' | 'confirmed' | 'dismissed';
export type JoycodeProfileSignal = 'none' | 'warn' | 'corroborated';
export type JoycodeIntegrityLevel = 'none' | 'yellow' | 'red';

export interface JoycodeIntegrityStudentRecord {
    ojUid: number;
    userId?: string;
    linked?: boolean;
    nickname?: string;
    switchCount: number;
    hiddenCount: number;
    blurCount: number;
    focusLossMs: number;
    pasteBlockCount: number;
    dropBlockCount: number;
    tabConflictCount: number;
    multiSessionCount: number;
    heartbeatGapCount: number;
    profileSignal: JoycodeProfileSignal;
    profileSummary?: string;
    reviewStatus: JoycodeIntegrityReviewStatus;
    reviewNote?: string;
    reviewBy?: number | null;
    reviewByName?: string;
    reviewedAt?: string | null;
    lastEventAt?: string | null;
    lastHeartbeatAt?: string | null;
}

export interface JoycodeIntegrityResponse {
    contestKey: string;
    students: Record<string, JoycodeIntegrityStudentRecord>;
}

export interface JoycodeIntegrityEvaluation {
    rawLevel: JoycodeIntegrityLevel;
    badgeLevel: JoycodeIntegrityLevel;
    reasons: string[];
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

/** 严格防作弊赛中仅按总星数排名（同星并列，不暴露步数顺序）。 */
export function compareJoycodeContestStarsOnly(
    a: Pick<JoycodeContestStudentSummary, 'totalStars'>,
    b: Pick<JoycodeContestStudentSummary, 'totalStars'>,
): number {
    return b.totalStars - a.totalStars;
}

function clampThreshold(raw: unknown, min: number, max: number, fallback: number): number {
    const parsed = Math.floor(Number(raw));
    if (!Number.isFinite(parsed) || parsed < 1) return fallback;
    if (parsed < min) return min;
    return Math.min(max, parsed);
}

export function normalizeJoycodeGuardMode(raw: unknown): JoycodeGuardMode {
    const val = String(raw ?? '').trim().toLowerCase();
    if (val === 'off' || val === 'standard' || val === 'strict') return val;
    return 'standard';
}

export function normalizeJoycodeGuard(raw: unknown): JoycodeGuardConfig {
    const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const mode = normalizeJoycodeGuardMode(src.mode);
    const switchWarn = clampThreshold(src.switchWarn, 1, 99, 3);
    const switchDanger = clampThreshold(src.switchDanger, switchWarn, 99, Math.max(5, switchWarn));
    const pasteWarn = clampThreshold(src.pasteWarn, 1, 99, 1);
    const pasteDanger = clampThreshold(src.pasteDanger, pasteWarn, 99, Math.max(2, pasteWarn));
    return {
        mode,
        switchWarn,
        switchDanger,
        pasteWarn,
        pasteDanger,
        metricsRevealed: Boolean(src.metricsRevealed),
    };
}

export function joycodeGuardModeLabel(mode?: JoycodeGuardMode | string): string {
    if (mode === 'off') return '关闭';
    if (mode === 'strict') return '严格（赛中隐藏步数）';
    return '标准';
}

function parseEpochMs(raw: Date | string | number | null | undefined): number {
    if (raw instanceof Date) return raw.getTime();
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN;
    if (!raw) return Number.NaN;
    return Date.parse(String(raw));
}

/** 判断严格等级下是否对非教师公开步数/指令/耗时详情。 */
export function shouldRevealJoycodeContestMetrics(options: {
    mode: JoycodeGuardMode;
    metricsRevealed?: boolean;
    isStaff?: boolean;
    endAt?: Date | string | null;
    allowPause?: boolean;
    durationHours?: number | null;
    statuses?: JoycodeContestStatusLike[];
    now?: Date | number;
}): boolean {
    if (options.isStaff) return true;
    if (options.mode !== 'strict') return true;
    if (options.metricsRevealed) return true;

    const nowMs = parseEpochMs(options.now ?? Date.now());
    const windowEndMs = parseEpochMs(options.endAt);
    if (!Number.isFinite(nowMs) || !Number.isFinite(windowEndMs) || nowMs < windowEndMs) {
        return false;
    }

    const attended = (options.statuses || []).filter((item) => Number(item?.attend) > 0);
    if (!attended.length) return true;

    const durationHours = Number(options.durationHours) || 0;
    const allowPause = Boolean(options.allowPause);

    return attended.every((st) => {
        const personalDoneAt = parseEpochMs(st.endAt);
        if (Number.isFinite(personalDoneAt) && personalDoneAt <= nowMs) return true;
        if (!allowPause) return true;
        if (st.pauseAt) return false;
        const pausedTotal = Math.max(0, Number(st.pausedTotal) || 0);
        if (durationHours > 0) {
            const startMs = parseEpochMs(st.startAt);
            if (!Number.isFinite(startMs)) return false;
            return nowMs >= startMs + durationHours * 3600000 + pausedTotal;
        }
        return nowMs >= windowEndMs + pausedTotal;
    });
}

/** 根据 Hydro 阈值计算单名学生的原始风控等级与榜单教师徽章等级。 */
export function evaluateJoycodeIntegrityLevel(
    record: Partial<JoycodeIntegrityStudentRecord> | null | undefined,
    guardInput: JoycodeGuardConfig | unknown,
): JoycodeIntegrityEvaluation {
    const guard = normalizeJoycodeGuard(guardInput);
    if (guard.mode === 'off' || !record) {
        return { rawLevel: 'none', badgeLevel: 'none', reasons: [] };
    }

    const switchCount = Math.max(0, Math.floor(Number(record.switchCount) || 0));
    const pasteCount = Math.max(0, Math.floor(Number(record.pasteBlockCount) || 0))
        + Math.max(0, Math.floor(Number(record.dropBlockCount) || 0));
    const tabConflictCount = Math.max(0, Math.floor(Number(record.tabConflictCount) || 0));
    const multiSessionCount = Math.max(0, Math.floor(Number(record.multiSessionCount) || 0));
    const heartbeatGapCount = Math.max(0, Math.floor(Number(record.heartbeatGapCount) || 0));
    const profileSignal: JoycodeProfileSignal = record.profileSignal === 'corroborated' || record.profileSignal === 'warn'
        ? record.profileSignal
        : 'none';
    const reviewStatus: JoycodeIntegrityReviewStatus = record.reviewStatus === 'confirmed' || record.reviewStatus === 'dismissed'
        ? record.reviewStatus
        : 'pending';

    const reasons: string[] = [];
    let hasRed = false;
    let hasYellow = false;

    if (switchCount >= guard.switchDanger) {
        hasRed = true;
        reasons.push(`切屏/失焦 ${switchCount} 次（≥${guard.switchDanger}）`);
    } else if (switchCount >= guard.switchWarn) {
        hasYellow = true;
        reasons.push(`切屏/失焦 ${switchCount} 次（≥${guard.switchWarn}）`);
    }

    if (pasteCount >= guard.pasteDanger) {
        hasRed = true;
        reasons.push(`外部粘贴/拖入拦截 ${pasteCount} 次（≥${guard.pasteDanger}）`);
    } else if (pasteCount >= guard.pasteWarn) {
        hasYellow = true;
        reasons.push(`外部粘贴/拖入拦截 ${pasteCount} 次（≥${guard.pasteWarn}）`);
    }

    if (multiSessionCount >= 1) {
        hasRed = true;
        reasons.push(`并发多会话 ${multiSessionCount} 次`);
    }
    if (tabConflictCount >= 1) {
        hasYellow = true;
        reasons.push(`同账号多标签页冲突 ${tabConflictCount} 次`);
    }
    if (heartbeatGapCount >= 1) {
        hasYellow = true;
        reasons.push(`心跳中断 (>60s) ${heartbeatGapCount} 次`);
    }
    if (profileSignal === 'corroborated') {
        hasRed = true;
        reasons.push(`作答画像异常且伴随同关切屏/粘贴${record.profileSummary ? `（${record.profileSummary}）` : ''}`);
    } else if (profileSignal === 'warn') {
        hasYellow = true;
        reasons.push(`作答画像待关注（仅参考${record.profileSummary ? `：${record.profileSummary}` : ''}）`);
    }

    const rawLevel: JoycodeIntegrityLevel = hasRed ? 'red' : (hasYellow ? 'yellow' : 'none');
    const badgeLevel: JoycodeIntegrityLevel = reviewStatus === 'confirmed'
        ? 'red'
        : (reviewStatus === 'dismissed' ? 'none' : rawLevel);

    return { rawLevel, badgeLevel, reasons };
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
