import {
    chapterGespLevel,
    chapterScratchStage,
    gespLevelCnMap,
    luoguDifficultyLabels,
    pythonChapterGespLevelMap,
    pythonGesp1TurtleChapters,
    scratchDifficultyLabels,
    scratchStageSpecs,
    type GespLevelKey,
    type ScratchStageKey,
} from '../dtoj-training/data';

export type AuditLanguage = 'cpp' | 'python' | 'scratch';

export type AuditConfidence = 'high' | 'medium';

export type AuditIssueType =
    | 'missing_difficulty'
    | 'difficulty_out_of_range'
    | 'level_mismatch'
    | 'objective_misplaced'
    | 'objective_difficulty'
    | 'language_mismatch'
    | 'pass_rate_anomaly'
    | 'ai_semantic_review';

export const AUDIT_RULE_VERSIONS: Record<AuditLanguage, string> = {
    cpp: 'cpp:v1.3',
    python: 'python:v1.3',
    scratch: 'scratch:v1',
};

export const AUDIT_LANGUAGE_LABELS: Record<AuditLanguage, string> = {
    cpp: 'C++ 题库',
    python: 'Python 题库',
    scratch: 'Scratch 题库',
};

export const AUDIT_ISSUE_LABELS: Record<AuditIssueType, string> = {
    missing_difficulty: '缺失/越界难度',
    difficulty_out_of_range: '难度超出章节级别区间',
    level_mismatch: '官方真题级别与章节不匹配',
    objective_misplaced: '理论客观卷误挂编程章',
    objective_difficulty: '理论客观卷难度待校准',
    language_mismatch: '跨语言章节归属异常',
    pass_rate_anomaly: '通过率与标定难度反差较大',
    ai_semantic_review: 'AI 语义深度复核',
};

export interface DifficultyBandRule {
    primaryMin: number;
    primaryMax: number;
    allowedMin: number;
    allowedMax: number;
    /** 常规非真题上限（如 GESP3 级常规题 1~2，真题最高 3） */
    regularMax?: number;
    objectiveDefault: number;
}

export const CPP_PYTHON_GESP_RULES: Record<GespLevelKey, DifficultyBandRule> = {
    '1': { primaryMin: 1, primaryMax: 1, allowedMin: 1, allowedMax: 2, objectiveDefault: 1 },
    '2': { primaryMin: 1, primaryMax: 1, allowedMin: 1, allowedMax: 2, objectiveDefault: 1 },
    '3': { primaryMin: 1, primaryMax: 2, allowedMin: 1, allowedMax: 3, objectiveDefault: 1 },
    '4': { primaryMin: 2, primaryMax: 2, allowedMin: 1, allowedMax: 3, objectiveDefault: 2 },
    '5': { primaryMin: 2, primaryMax: 3, allowedMin: 1, allowedMax: 4, objectiveDefault: 2 },
    '6': { primaryMin: 3, primaryMax: 3, allowedMin: 2, allowedMax: 4, objectiveDefault: 2 },
    '7': { primaryMin: 3, primaryMax: 4, allowedMin: 2, allowedMax: 5, objectiveDefault: 2 },
    '8': { primaryMin: 4, primaryMax: 4, allowedMin: 3, allowedMax: 5, objectiveDefault: 2 },
    adv: { primaryMin: 4, primaryMax: 6, allowedMin: 3, allowedMax: 7, objectiveDefault: 2 },
};

export const SCRATCH_STAGE_RULES: Record<ScratchStageKey, DifficultyBandRule> = {
    '1': { primaryMin: 1, primaryMax: 1, allowedMin: 1, allowedMax: 2, objectiveDefault: 1 },
    '2': { primaryMin: 2, primaryMax: 2, allowedMin: 1, allowedMax: 3, objectiveDefault: 1 },
    '3': { primaryMin: 3, primaryMax: 3, allowedMin: 2, allowedMax: 4, objectiveDefault: 2 },
    '4': { primaryMin: 4, primaryMax: 4, allowedMin: 3, allowedMax: 5, objectiveDefault: 2 },
};

const CPP_ONLY_CHAPTERS = new Set([
    '指针与引用',
    'STL容器',
    '格式化输入输出',
    '结构体',
    '结构体排序',
    '面向对象与类',
]);

const PYTHON_ONLY_CHAPTERS = new Set([
    ...Object.keys(pythonChapterGespLevelMap),
    ...pythonGesp1TurtleChapters,
]);

const PYTHON_TURTLE_SET = new Set<string>(pythonGesp1TurtleChapters);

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

export function maxDifficultyScale(language: AuditLanguage): number {
    return language === 'scratch' ? scratchDifficultyLabels.length : luoguDifficultyLabels.length;
}

export function formatAuditDifficulty(difficulty: number | null | undefined, language: AuditLanguage): string {
    const n = Number(difficulty);
    if (!Number.isInteger(n) || n < 1) return '未定级';
    if (language === 'scratch') {
        if (n > scratchDifficultyLabels.length) return `异常(${n})`;
        return `${n} · ${scratchDifficultyLabels[n - 1]}`;
    }
    if (n > luoguDifficultyLabels.length) return `异常(${n})`;
    return `${n} · ${luoguDifficultyLabels[n - 1]}`;
}

export function stripChapterPrefix(title: string): string {
    return String(title || '')
        .trim()
        .replace(/^第[^章]+章\s*/, '')
        .replace(/^\d+[.、\s]+/, '')
        .trim();
}

export function isTheoryCourseTitle(courseTitle: string, chapterTitle = ''): boolean {
    const combined = `${courseTitle || ''} ${chapterTitle || ''}`;
    return /理论|初赛|笔试|客观|选择题|判断题/.test(combined);
}

export function isObjectiveProblemDoc(pdoc: { config?: unknown } | null | undefined): boolean {
    const raw = pdoc?.config;
    if (!raw) return false;
    if (typeof raw === 'string') {
        return /^\s*type\s*:\s*['"]?objective['"]?\s*(?:#.*)?$/im.test(raw);
    }
    if (typeof raw === 'object') {
        return String((raw as Record<string, unknown>).type || '').trim().toLowerCase() === 'objective';
    }
    return false;
}

export function detectOfficialGespAnchor(pdoc: {
    pid?: string;
    title?: string;
    tag?: unknown[];
}): { isOfficial: boolean; level: string } {
    const tags = Array.isArray(pdoc?.tag) ? pdoc.tag.map((t) => String(t || '').trim()) : [];
    const pidStr = String(pdoc?.pid || '').trim().toUpperCase();
    const titleStr = String(pdoc?.title || '').trim();

    const hasOfficialTag = tags.includes('官方真题');
    const codingPrefixMatch = pidStr.match(/^G(?:PY|SC)?([1-8])T\d+/i);
    const isYearGespPid = /^GESP20\d{2}/i.test(pidStr);
    const nonYearGespPidMatch = !isYearGespPid ? pidStr.match(/^GESP([1-8])(?:[^0-9]|$)/i) : null;

    let level = '';
    if (codingPrefixMatch?.[1]) {
        level = codingPrefixMatch[1];
    }

    if (!level) {
        for (const t of tags) {
            const cnMatch = t.match(/^GESP\s*([一二三四五六七八])级$/i);
            if (cnMatch?.[1] && GESP_CN_TO_NUM[cnMatch[1]]) {
                level = GESP_CN_TO_NUM[cnMatch[1]];
                break;
            }
            const numMatch = t.match(/^GESP\s*([1-8])级$/i);
            if (numMatch?.[1]) {
                level = numMatch[1];
                break;
            }
        }
    }

    const isOfficial = Boolean(hasOfficialTag || codingPrefixMatch || isYearGespPid || nonYearGespPidMatch);

    if (!level && isOfficial) {
        const titleCn = titleStr.match(/GESP(?:\s*(?:C\+\+|Python|Scratch|\d{4,6}))*\s*([一二三四五六七八])级/i);
        if (titleCn?.[1] && GESP_CN_TO_NUM[titleCn[1]]) {
            level = GESP_CN_TO_NUM[titleCn[1]];
        } else {
            const titleNum = titleStr.match(/GESP(?:\s*(?:C\+\+|Python|Scratch|\d{4,6}))*\s*([1-8])级/i);
            if (titleNum?.[1]) level = titleNum[1];
        }
    }

    if (!level && nonYearGespPidMatch?.[1]) {
        level = nonYearGespPidMatch[1];
    }

    return { isOfficial, level };
}

export interface AuditProblemInput {
    docId: number;
    pid?: string;
    title?: string;
    difficulty?: number;
    tag?: string[];
    config?: unknown;
    nSubmit?: number;
    nAccept?: number;
}

export interface AuditChapterContext {
    language: AuditLanguage;
    trainingId: string;
    trainingTitle: string;
    nodeId: number;
    chapterTitle: string;
    /** 课程标题推断的级别兜底（例如课程本身叫「GESP二级理论专项」） */
    courseLevelFallback?: string;
}

export interface AuditFinding {
    issueType: AuditIssueType;
    confidence: AuditConfidence;
    autoApplySafe: boolean;
    reason: string;
    currentDifficulty: number | null;
    suggestedDifficulty: number | null;
    chapterLevelLabel: string;
}

export function resolveChapterLevel(ctx: AuditChapterContext): {
    levelKey: string;
    levelLabel: string;
    rule: DifficultyBandRule | null;
    isTurtle: boolean;
} {
    const cleanTitle = stripChapterPrefix(ctx.chapterTitle);
    if (ctx.language === 'scratch') {
        const st = chapterScratchStage(cleanTitle) || (
            ctx.courseLevelFallback && ['1', '2', '3', '4'].includes(ctx.courseLevelFallback)
                ? (ctx.courseLevelFallback as ScratchStageKey)
                : ''
        );
        if (!st) {
            return { levelKey: '', levelLabel: '未映射阶段', rule: null, isTurtle: false };
        }
        const spec = scratchStageSpecs[st];
        return {
            levelKey: st,
            levelLabel: `第${st}阶段·${spec.shortTitle}`,
            rule: SCRATCH_STAGE_RULES[st],
            isTurtle: false,
        };
    }

    const isTurtle = ctx.language === 'python' && PYTHON_TURTLE_SET.has(cleanTitle);
    const lv = (chapterGespLevel(cleanTitle) || (isTurtle ? '1' : '') || (
        ctx.courseLevelFallback && Object.hasOwn(CPP_PYTHON_GESP_RULES, ctx.courseLevelFallback)
            ? (ctx.courseLevelFallback as GespLevelKey)
            : ''
    )) as GespLevelKey | '';

    if (!lv) {
        return { levelKey: '', levelLabel: '未映射级别', rule: null, isTurtle };
    }

    const baseRule = CPP_PYTHON_GESP_RULES[lv];
    const effectiveRule: DifficultyBandRule = isTurtle
        ? { ...baseRule, allowedMax: 2 }
        : baseRule;

    const label = lv === 'adv' ? '竞赛进阶' : `GESP${gespLevelCnMap[lv] || lv}级`;
    return {
        levelKey: lv,
        levelLabel: isTurtle ? `${label}·海龟绘图` : label,
        rule: effectiveRule,
        isTurtle,
    };
}

export interface ObjectiveExamBand {
    min: number;
    max: number;
    defaultDiff: number;
    label: string;
}

/**
 * 按考试等级解析理论客观试卷（type: objective）的允许难度区间。
 * 无法映射到具体考试等级时返回 null，绝不静默兜底为 1·入门。
 */
export function resolveObjectiveExamBand(
    pdoc: AuditProblemInput,
    ctx: AuditChapterContext,
    chapterInfo: { levelKey: string; levelLabel: string },
    official: { isOfficial: boolean; level: string },
): ObjectiveExamBand | null {
    const hay = `${ctx.trainingTitle || ''} ${ctx.chapterTitle || ''} ${pdoc.pid || ''} ${pdoc.title || ''}`;

    if (/CSP[-\s]*S|NOIP\s*提高|提高组?\s*初赛/i.test(hay)) {
        return { min: 3, max: 4, defaultDiff: 3, label: 'CSP-S 初赛试卷' };
    }
    if (/CSP[-\s]*J|NOIP\s*普及|普及组?\s*初赛/i.test(hay)) {
        return { min: 2, max: 3, defaultDiff: 3, label: 'CSP-J 初赛试卷' };
    }

    if (ctx.language === 'scratch') {
        if (chapterInfo.levelKey === '1' || chapterInfo.levelKey === '2') {
            return { min: 1, max: 2, defaultDiff: 1, label: `Scratch 第${chapterInfo.levelKey}阶段理论卷` };
        }
        if (chapterInfo.levelKey === '3' || chapterInfo.levelKey === '4') {
            return { min: 2, max: 3, defaultDiff: 2, label: `Scratch 第${chapterInfo.levelKey}阶段理论卷` };
        }
        return null;
    }

    const gespLevel = (chapterInfo.levelKey && chapterInfo.levelKey !== 'adv') ? chapterInfo.levelKey : official.level;
    if (gespLevel === '1' || gespLevel === '2' || gespLevel === '3') {
        return { min: 1, max: 2, defaultDiff: 1, label: `GESP${gespLevelCnMap[gespLevel] || gespLevel}级理论卷` };
    }
    if (gespLevel === '4' || gespLevel === '5' || gespLevel === '6') {
        return { min: 2, max: 3, defaultDiff: 2, label: `GESP${gespLevelCnMap[gespLevel] || gespLevel}级理论卷` };
    }
    if (gespLevel === '7' || gespLevel === '8') {
        return { min: 2, max: 3, defaultDiff: 3, label: `GESP${gespLevelCnMap[gespLevel] || gespLevel}级理论卷` };
    }
    return null;
}

/**
 * 确定性规则体检单道「课程章节内的题目」（纯函数，便于单元测试与扫描引擎复用）
 */
export function auditCourseChapterProblem(
    pdoc: AuditProblemInput,
    ctx: AuditChapterContext,
): AuditFinding[] {
    const findings: AuditFinding[] = [];
    const maxScale = maxDifficultyScale(ctx.language);
    const rawDiff = Number(pdoc.difficulty);
    const hasValidDiff = Number.isInteger(rawDiff) && rawDiff >= 1 && rawDiff <= maxScale;
    const currentDifficulty = Number.isInteger(rawDiff) && rawDiff > 0 ? rawDiff : null;

    const cleanChapter = stripChapterPrefix(ctx.chapterTitle);
    const chapterInfo = resolveChapterLevel(ctx);
    const isTheoryCourse = isTheoryCourseTitle(ctx.trainingTitle, ctx.chapterTitle);
    const isObjective = isObjectiveProblemDoc(pdoc);
    const official = detectOfficialGespAnchor(pdoc);

    // 1. 跨语言章节归属检查
    if (ctx.language === 'python' && CPP_ONLY_CHAPTERS.has(cleanChapter)) {
        findings.push({
            issueType: 'language_mismatch',
            confidence: 'high',
            autoApplySafe: false,
            reason: `Python 课程中出现了 C++ 专属章节「${cleanChapter}」，请核对是否误归语言轨。`,
            currentDifficulty,
            suggestedDifficulty: null,
            chapterLevelLabel: chapterInfo.levelLabel,
        });
    } else if (ctx.language === 'cpp' && PYTHON_ONLY_CHAPTERS.has(cleanChapter)) {
        findings.push({
            issueType: 'language_mismatch',
            confidence: 'high',
            autoApplySafe: false,
            reason: `C++ 课程中出现了 Python 专属章节「${cleanChapter}」，请核对是否误归语言轨。`,
            currentDifficulty,
            suggestedDifficulty: null,
            chapterLevelLabel: chapterInfo.levelLabel,
        });
    }

    // 2. 理论客观卷检查（按考试等级独立定级；未映射级别绝不静默兜底为 1·入门）
    if (isObjective) {
        if (!isTheoryCourse) {
            findings.push({
                issueType: 'objective_misplaced',
                confidence: 'high',
                autoApplySafe: false,
                reason: `该题为理论客观卷（objective），但挂在编程训练章节「${ctx.chapterTitle}」下，建议移至对应理论专项课程。`,
                currentDifficulty,
                suggestedDifficulty: null,
                chapterLevelLabel: chapterInfo.levelLabel,
            });
        }
        const examBand = resolveObjectiveExamBand(pdoc, ctx, chapterInfo, official);
        if (!examBand) {
            if (!hasValidDiff) {
                findings.push({
                    issueType: 'missing_difficulty',
                    confidence: 'medium',
                    autoApplySafe: false,
                    reason: '理论客观卷尚未设置有效难度，且当前课程/章节未映射到具体考试等级，请人工核对标定。',
                    currentDifficulty,
                    suggestedDifficulty: null,
                    chapterLevelLabel: chapterInfo.levelLabel,
                });
            }
            return findings;
        }
        if (!hasValidDiff) {
            findings.push({
                issueType: 'objective_difficulty',
                confidence: 'high',
                autoApplySafe: true,
                reason: `理论客观卷当前未设置有效难度，按「${examBand.label}」规则建议标定为「${formatAuditDifficulty(examBand.defaultDiff, ctx.language)}」。`,
                currentDifficulty,
                suggestedDifficulty: examBand.defaultDiff,
                chapterLevelLabel: examBand.label,
            });
        } else if (rawDiff < examBand.min || rawDiff > examBand.max) {
            const suggested = rawDiff < examBand.min ? examBand.min : examBand.max;
            const boundDesc = `${formatAuditDifficulty(examBand.min, ctx.language)} ~ ${formatAuditDifficulty(examBand.max, ctx.language)}`;
            findings.push({
                issueType: 'objective_difficulty',
                confidence: 'medium',
                autoApplySafe: false,
                reason: `理论客观卷当前难度为「${formatAuditDifficulty(currentDifficulty, ctx.language)}」，超出「${examBand.label}」允许区间（${boundDesc}），建议人工核对调整为「${formatAuditDifficulty(suggested, ctx.language)}」。`,
                currentDifficulty,
                suggestedDifficulty: suggested,
                chapterLevelLabel: examBand.label,
            });
        }
        return findings;
    }

    // 3. 官方 GESP 真题跨级硬锚点检查
    if (
        official.isOfficial
        && official.level
        && chapterInfo.levelKey
        && chapterInfo.levelKey !== 'adv'
        && official.level !== chapterInfo.levelKey
    ) {
        findings.push({
            issueType: 'level_mismatch',
            confidence: 'high',
            autoApplySafe: false,
            reason: `官方真题标记为 GESP ${official.level}级，但当前位于「${chapterInfo.levelLabel} · ${ctx.chapterTitle}」，请人工核对章节归属（不自动跨级迁移）。`,
            currentDifficulty,
            suggestedDifficulty: null,
            chapterLevelLabel: chapterInfo.levelLabel,
        });
    }

    // 4. 缺失/非法难度检查
    if (!hasValidDiff) {
        const suggested = chapterInfo.rule
            ? (rawDiff > maxScale ? chapterInfo.rule.allowedMax : chapterInfo.rule.primaryMin)
            : 1;
        const clamped = Math.max(1, Math.min(maxScale, suggested));
        const reason = currentDifficulty === null
            ? `题目未设置有效难度，结合所在「${chapterInfo.levelLabel}」章节建议标定为「${formatAuditDifficulty(clamped, ctx.language)}」。`
            : `题目难度值 ${rawDiff} 超出${ctx.language === 'scratch' ? ' Scratch 5 级（1~5）' : ' 7 级（1~7）'}上限，建议修正为「${formatAuditDifficulty(clamped, ctx.language)}」。`;
        findings.push({
            issueType: 'missing_difficulty',
            confidence: 'high',
            autoApplySafe: true,
            reason,
            currentDifficulty,
            suggestedDifficulty: clamped,
            chapterLevelLabel: chapterInfo.levelLabel,
        });
        return findings;
    }

    // 5. 难度超出所在章节允许区间检查
    if (chapterInfo.rule) {
        const effectiveMax = (!official.isOfficial && chapterInfo.rule.regularMax)
            ? chapterInfo.rule.regularMax
            : chapterInfo.rule.allowedMax;
        if (rawDiff < chapterInfo.rule.allowedMin || rawDiff > effectiveMax) {
            const suggested = rawDiff < chapterInfo.rule.allowedMin
                ? chapterInfo.rule.allowedMin
                : effectiveMax;
            const boundDesc = `${formatAuditDifficulty(chapterInfo.rule.allowedMin, ctx.language)} ~ ${formatAuditDifficulty(effectiveMax, ctx.language)}`;
            findings.push({
                issueType: 'difficulty_out_of_range',
                confidence: 'high',
                autoApplySafe: true,
                reason: `当前难度「${formatAuditDifficulty(rawDiff, ctx.language)}」超出「${chapterInfo.levelLabel}」允许区间（${boundDesc}），建议调整为「${formatAuditDifficulty(suggested, ctx.language)}」。`,
                currentDifficulty,
                suggestedDifficulty: suggested,
                chapterLevelLabel: chapterInfo.levelLabel,
            });
        }
    }

    // 6. 通过率反差异常预警（中等置信度，仅提示人工复核，不自动应用）
    const nSubmit = Number(pdoc.nSubmit || 0);
    const nAccept = Number(pdoc.nAccept || 0);
    if (nSubmit >= 20) {
        const passRate = nAccept / nSubmit;
        const pct = Math.round(passRate * 100);
        if (rawDiff === 1 && passRate < 0.15) {
            findings.push({
                issueType: 'pass_rate_anomaly',
                confidence: 'medium',
                autoApplySafe: false,
                reason: `当前标定为「${formatAuditDifficulty(rawDiff, ctx.language)}」，但历史通过率仅 ${pct}%（${nAccept}/${nSubmit}），疑似难度偏低或测试数据存在卡点，建议人工复核。`,
                currentDifficulty,
                suggestedDifficulty: Math.min(maxScale, rawDiff + 1),
                chapterLevelLabel: chapterInfo.levelLabel,
            });
        } else if (rawDiff >= 4 && passRate > 0.85) {
            findings.push({
                issueType: 'pass_rate_anomaly',
                confidence: 'medium',
                autoApplySafe: false,
                reason: `当前标定为「${formatAuditDifficulty(rawDiff, ctx.language)}」，但历史通过率高达 ${pct}%（${nAccept}/${nSubmit}），疑似难度偏高，建议人工复核。`,
                currentDifficulty,
                suggestedDifficulty: Math.max(1, rawDiff - 1),
                chapterLevelLabel: chapterInfo.levelLabel,
            });
        }
    }

    return findings;
}

export interface SortableProblemMeta {
    difficulty?: number;
    nSubmit?: number;
    nAccept?: number;
}

/**
 * 将章节题目按难度由易到难排序（纯函数）：
 * - 主排序键：有效难度（1..maxScale）升序，缺失/非法难度排在末尾（9999）
 * - 次排序键：默认保持原章节顺序（稳定排序）；开启 byPassRate 时，同难度内提交数 >= 10 的题按通过率降序排在前面，不足 10 次提交的保持原相对顺序
 */
export function sortChapterPidsByDifficulty(
    pids: number[],
    pdocMap: Map<number, SortableProblemMeta>,
    options: { language: AuditLanguage; byPassRate?: boolean },
): { sortedPids: number[]; changed: boolean } {
    const cleanPids = Array.isArray(pids) ? pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
    if (cleanPids.length <= 1) {
        return { sortedPids: [...cleanPids], changed: false };
    }

    const maxScale = maxDifficultyScale(options.language);
    const byPassRate = Boolean(options.byPassRate);

    const indexed = cleanPids.map((pid, idx) => {
        const meta = pdocMap.get(pid);
        const rawDiff = Number(meta?.difficulty);
        const diffKey = Number.isInteger(rawDiff) && rawDiff >= 1 && rawDiff <= maxScale ? rawDiff : 9999;
        const nSubmit = Number(meta?.nSubmit || 0);
        const nAccept = Number(meta?.nAccept || 0);
        const hasPassRate = byPassRate && nSubmit >= 10;
        const passRate = hasPassRate ? nAccept / nSubmit : -1;
        return { pid, idx, diffKey, hasPassRate, passRate };
    });

    indexed.sort((a, b) => {
        if (a.diffKey !== b.diffKey) return a.diffKey - b.diffKey;
        if (byPassRate) {
            if (a.hasPassRate !== b.hasPassRate) return a.hasPassRate ? -1 : 1;
            if (a.hasPassRate && b.hasPassRate && a.passRate !== b.passRate) {
                return b.passRate - a.passRate;
            }
        }
        return a.idx - b.idx;
    });

    const sortedPids = indexed.map((item) => item.pid);
    const changed = sortedPids.some((pid, i) => pid !== cleanPids[i]);
    return { sortedPids, changed };
}

/** 与站内题单/作业/课堂一致：近 30 天内新录入的题目带 new 标记 */
export const NEW_PROBLEM_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function getProblemCreatedAtMs(pdoc: { _id?: unknown } | null | undefined): number {
    const rawId = pdoc?._id as any;
    if (!rawId) return 0;
    if (typeof rawId.getTimestamp === 'function') {
        const dt = rawId.getTimestamp();
        if (dt instanceof Date && Number.isFinite(dt.getTime())) return dt.getTime();
    }
    if (typeof rawId === 'string' && /^[a-f0-9]{24}$/i.test(rawId)) {
        const sec = parseInt(rawId.slice(0, 8), 16);
        if (Number.isFinite(sec) && sec > 0) return sec * 1000;
    }
    return 0;
}

export function isNewBadgeProblem(
    pdoc: { _id?: unknown } | null | undefined,
    nowMs = Date.now(),
): boolean {
    const createdMs = getProblemCreatedAtMs(pdoc);
    if (!createdMs) return false;
    const ageMs = nowMs - createdMs;
    return ageMs >= 0 && ageMs <= NEW_PROBLEM_WINDOW_MS;
}

/** 新题增量扫描判定：仅扫描近 30 天内新录入（带 new 标记）且从未体检过的题目 */
export function shouldScanInIncrementalMode(
    pdoc: { _id?: unknown; auditCheckedAt?: unknown } | null | undefined,
    nowMs = Date.now(),
): boolean {
    if (!isNewBadgeProblem(pdoc, nowMs)) return false;
    const checkedAt = pdoc?.auditCheckedAt;
    if (checkedAt instanceof Date && Number.isFinite(checkedAt.getTime()) && checkedAt.getTime() > 0) {
        return false;
    }
    return true;
}

export interface AuditMigrationCandidateChapter {
    trainingId: string;
    trainingTitle: string;
    nodeId: number;
    chapterTitle: string;
    cleanChapterTitle: string;
    levelKey: string;
    levelLabel: string;
    isTheory: boolean;
    isLessonLocked?: boolean;
}

export interface AuditSuggestedMigration {
    trainingId: string;
    trainingTitle: string;
    nodeId: number;
    chapterTitle: string;
    chapterLevelLabel: string;
    matchReason: string;
}

const COURSE_DOMAIN_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
    ['语法入门', '进阶语法与容器', '模拟与构造', 'Python基础'],
    ['初等数论', '组合与进阶数学'],
    ['动态规划基础', '动态规划进阶'],
    ['图论基础', '图论进阶'],
    ['树论专题'],
    ['深度优先搜索', '广度优先搜索'],
    ['基础数据结构', '高级数据结构'],
    ['排序、前缀和与双指针', '二分与三分', '枚举、递推与分治', '贪心算法'],
    ['字符串算法'],
];

function courseDomainGroupIndex(title: string): number {
    const clean = String(title || '').trim();
    if (!clean) return -1;
    for (let i = 0; i < COURSE_DOMAIN_GROUPS.length; i += 1) {
        if (COURSE_DOMAIN_GROUPS[i].some((name) => clean === name || clean.includes(name))) {
            return i;
        }
    }
    return -1;
}

function tokenOverlapScore(sourceText: string, targetText: string): number {
    const a = String(sourceText || '').toLowerCase();
    const b = String(targetText || '').toLowerCase();
    if (!a || !b) return 0;
    const keywords = [
        '数论', '质数', '素数', '约数', '因数', '整除', 'gcd', '同余', '快速幂', '计数', '组合', '排列', '几何',
        'dp', '动态规划', '背包', '区间', '树形', '线性', '状态', '序列',
        '图论', '最短路', 'dijkstra', 'floyd', '生成树', '拓扑', '二分图', '图',
        '树', '二叉树', 'lca', '差分', '子树',
        '搜索', 'dfs', 'bfs', '回溯', '剪枝', '连通块', '记忆化',
        '贪心', '排序', '二分', '前缀和', '双指针', '枚举', '递推', '递归', '分治',
        '字符串', '字符', '进制', '位运算', '模拟', '循环', '数组', '列表', '结构体', '指针', '容器', '栈', '队列', '哈希', '并查集',
    ];
    let score = 0;
    for (const kw of keywords) {
        if (a.includes(kw) && b.includes(kw)) score += 2;
    }
    return score;
}

function extractLevelFromReason(reason: string): string {
    const m = String(reason || '').match(/GESP\s*([1-8])级/i);
    return m?.[1] || '';
}

function pickBestCandidate(
    list: AuditMigrationCandidateChapter[],
    tagText: string,
): AuditMigrationCandidateChapter | null {
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    let best = list[0];
    let bestScore = -1;
    for (const c of list) {
        const score = tokenOverlapScore(tagText, `${c.trainingTitle} ${c.cleanChapterTitle}`);
        if (score > bestScore) {
            bestScore = score;
            best = c;
        }
    }
    return best;
}

function toMigrationResult(
    cand: AuditMigrationCandidateChapter,
    matchReason: string,
): AuditSuggestedMigration {
    return {
        trainingId: cand.trainingId,
        trainingTitle: cand.trainingTitle,
        nodeId: cand.nodeId,
        chapterTitle: cand.chapterTitle,
        chapterLevelLabel: cand.levelLabel,
        matchReason,
    };
}

/**
 * 为可迁移的体检建议（level_mismatch / objective_misplaced / 带章节提示的 ai_semantic_review）
 * 解析最合适的目标课程与章节（纯函数，严格排除当前章节与课时锁定课程）。
 */
export function resolveSuggestedMigrationTarget(params: {
    issueType: AuditIssueType;
    language: AuditLanguage;
    currentTrainingId: string;
    currentTrainingTitle: string;
    currentNodeId: number;
    currentChapterTitle: string;
    pdoc?: { pid?: string; title?: string; tag?: unknown[] } | null;
    reason?: string;
    aiSuggestedChapterHint?: string;
    candidates: AuditMigrationCandidateChapter[];
}): AuditSuggestedMigration | null {
    const {
        issueType,
        currentTrainingId,
        currentTrainingTitle,
        currentNodeId,
        currentChapterTitle,
        pdoc,
        reason,
        aiSuggestedChapterHint,
        candidates,
    } = params;

    const pool = (candidates || []).filter(
        (c) => !c.isLessonLocked && !(c.trainingId === currentTrainingId && c.nodeId === currentNodeId),
    );
    if (!pool.length) return null;

    const tags = Array.isArray(pdoc?.tag)
        ? pdoc!.tag.map((t) => String(t || '').trim()).filter(Boolean)
        : [];
    const tagSet = new Set(tags);
    const tagText = `${tags.join(' ')} ${currentTrainingTitle} ${currentChapterTitle} ${pdoc?.title || ''}`;
    const official = pdoc ? detectOfficialGespAnchor(pdoc) : { isOfficial: false, level: '' };

    // 1. 理论客观卷误挂编程章 -> 迁移至对应考试级别的理论训练课程
    if (issueType === 'objective_misplaced') {
        const theoryPool = pool.filter((c) => c.isTheory);
        if (!theoryPool.length) return null;

        const hay = `${pdoc?.pid || ''} ${pdoc?.title || ''} ${tags.join(' ')} ${reason || ''}`;
        let targetTheory: AuditMigrationCandidateChapter[] = [];
        if (/CSP[-\s]*S|NOIP\s*提高|提高组?\s*初赛/i.test(hay)) {
            targetTheory = theoryPool.filter((c) => /CSP[-\s]*S/i.test(c.trainingTitle));
        } else if (/CSP[-\s]*J|NOIP\s*普及|普及组?\s*初赛/i.test(hay)) {
            targetTheory = theoryPool.filter((c) => /CSP[-\s]*J/i.test(c.trainingTitle));
        } else {
            const lv = official.level || extractLevelFromReason(reason || '');
            if (lv) {
                const cn = gespLevelCnMap[lv] || lv;
                const re = new RegExp(`GESP\\s*(?:C\\+\\+|Python|Scratch)?\\s*(?:${lv}|${cn})级`, 'i');
                targetTheory = theoryPool.filter((c) => re.test(c.trainingTitle) || c.levelKey === lv);
            }
        }
        const matched = targetTheory.length ? targetTheory : theoryPool;
        const preferred = matched.filter((c) => !/专项/.test(c.trainingTitle));
        const finalPool = preferred.length ? preferred : matched;
        const picked = finalPool.find((c) => /历年真题|模拟试卷/.test(c.cleanChapterTitle)) || finalPool[0];
        return picked ? toMigrationResult(picked, '理论客观卷归入对应理论课程') : null;
    }

    const codingPool = pool.filter((c) => !c.isTheory);
    if (!codingPool.length) return null;

    // 2. AI 语义复核给出了明确建议归属章节提示
    if (issueType === 'ai_semantic_review' && aiSuggestedChapterHint && aiSuggestedChapterHint.trim()) {
        const hint = aiSuggestedChapterHint.trim();
        const hintTokens = hint
            .split(/[\/·・\-—\s,，]+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 2 && !/^GESP[一二三四五六七八1-8]级$/i.test(s));

        const exact = codingPool.find(
            (c) => c.cleanChapterTitle === hint
                || hintTokens.some((tok) => c.cleanChapterTitle === tok),
        );
        if (exact) return toMigrationResult(exact, '按 AI 复核建议匹配章节');

        const fuzzy = codingPool.find(
            (c) => hintTokens.some((tok) => c.cleanChapterTitle.includes(tok) || tok.includes(c.cleanChapterTitle)),
        );
        if (fuzzy) return toMigrationResult(fuzzy, '按 AI 复核建议匹配相近章节');
        return null;
    }

    // 3. 官方真题级别与章节不匹配（level_mismatch）
    if (issueType === 'level_mismatch') {
        const targetLevel = official.level || extractLevelFromReason(reason || '');
        if (!targetLevel) return null;

        const sameLevelPool = codingPool.filter((c) => c.levelKey === targetLevel);

        // P1: 题目标签精确命中同级别章节名
        if (tagSet.size > 0 && sameLevelPool.length > 0) {
            const tagMatched = sameLevelPool.filter(
                (c) => tagSet.has(c.cleanChapterTitle) || tagSet.has(c.chapterTitle),
            );
            if (tagMatched.length > 0) {
                const picked = tagMatched.find((c) => c.trainingId === currentTrainingId) || tagMatched[0];
                return toMigrationResult(picked, `标签命中 GESP ${targetLevel}级对应章节`);
            }
        }

        // P2: 同课程内存在目标级别章节
        const sameCourseSameLevel = sameLevelPool.filter((c) => c.trainingId === currentTrainingId);
        if (sameCourseSameLevel.length > 0) {
            const picked = pickBestCandidate(sameCourseSameLevel, tagText);
            if (picked) return toMigrationResult(picked, `同课程内迁移至 GESP ${targetLevel}级章节`);
        }

        // P3: 同知识大类课程内存在目标级别章节
        const curGroupIdx = courseDomainGroupIndex(currentTrainingTitle);
        if (curGroupIdx >= 0 && sameLevelPool.length > 0) {
            const sameDomainSameLevel = sameLevelPool.filter(
                (c) => courseDomainGroupIndex(c.trainingTitle) === curGroupIdx,
            );
            if (sameDomainSameLevel.length > 0) {
                const picked = pickBestCandidate(sameDomainSameLevel, tagText);
                if (picked) return toMigrationResult(picked, `同知识大类迁移至 GESP ${targetLevel}级章节`);
            }
        }

        // P4: 高阶真题（6~8级）在同课程或同知识大类下有「竞赛进阶(adv)」章节
        if (Number(targetLevel) >= 6) {
            const advPool = codingPool.filter((c) => c.levelKey === 'adv');
            const sameCourseAdv = advPool.filter((c) => c.trainingId === currentTrainingId);
            if (sameCourseAdv.length > 0) {
                const picked = pickBestCandidate(sameCourseAdv, tagText);
                if (picked) return toMigrationResult(picked, '同课程内迁移至竞赛进阶章节');
            }
            if (curGroupIdx >= 0) {
                const sameDomainAdv = advPool.filter(
                    (c) => courseDomainGroupIndex(c.trainingTitle) === curGroupIdx,
                );
                if (sameDomainAdv.length > 0) {
                    const picked = pickBestCandidate(sameDomainAdv, tagText);
                    if (picked) return toMigrationResult(picked, '同知识大类迁移至竞赛进阶章节');
                }
            }
        }

        // P5: 兜底——当前语言下任意非理论课程中目标级别最相关的章节
        if (sameLevelPool.length > 0) {
            const picked = pickBestCandidate(sameLevelPool, tagText);
            if (picked) return toMigrationResult(picked, `按官方 GESP ${targetLevel}级匹配对应章节`);
        }
    }

    return null;
}

