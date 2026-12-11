import {
    AUDIT_LANGUAGE_LABELS,
    formatAuditDifficulty,
    maxDifficultyScale,
    type AuditConfidence,
    type AuditLanguage,
    type DifficultyBandRule,
} from './problemAuditRubric';

export type AiAuditVerdict = 'ok' | 'adjust_difficulty' | 'misplaced_chapter' | 'needs_manual';
export type AiChapterFit = 'fit' | 'too_easy_for_chapter' | 'too_hard_for_chapter' | 'wrong_topic';
export type AiReviewScope = 'auto_batch' | 'all_pending' | 'chapters' | 'problems' | 'selected';

/** 解析管理员手动输入的批量题号（支持中英文逗号、分号、空格、换行分隔，自动去重，上限 100） */
export function parseCustomProblemTokens(raw: unknown): string[] {
    if (raw === undefined || raw === null || raw === '') return [];
    const pieces = Array.isArray(raw)
        ? raw.flatMap((item) => String(item ?? '').split(/[,，;；\s]+/))
        : String(raw).split(/[,，;；\s]+/);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of pieces) {
        const token = part.trim();
        if (!token) continue;
        const key = token.toUpperCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(token);
        if (out.length >= 100) break;
    }
    return out;
}

export interface ProblemAuditAiResult {
    verdict: AiAuditVerdict;
    suggestedDifficulty: number | null;
    chapterFit: AiChapterFit;
    suggestedChapterHint: string;
    confidence: AuditConfidence;
    reason: string;
}

export interface ProblemAuditAiInput {
    language: AuditLanguage;
    pidSlug: string;
    problemTitle: string;
    rawContent?: unknown;
    tags: string[];
    currentDifficulty: number | null;
    nSubmit: number;
    nAccept: number;
    isOfficialGesp: boolean;
    officialLevel: string;
    trainingTitle: string;
    chapterTitle: string;
    chapterLevelLabel: string;
    rule: DifficultyBandRule | null;
    existingIssueReason?: string;
}

export const AI_AUDIT_VERDICT_LABELS: Record<AiAuditVerdict, string> = {
    ok: 'AI 复核：原标定合理',
    adjust_difficulty: 'AI 建议调整难度',
    misplaced_chapter: 'AI 疑似挂错章节',
    needs_manual: 'AI 建议人工复核',
};

export const AI_CHAPTER_FIT_LABELS: Record<AiChapterFit, string> = {
    fit: '与章节考点匹配',
    too_easy_for_chapter: '相对本章节偏简单',
    too_hard_for_chapter: '相对本章节偏难',
    wrong_topic: '疑似与本章节考点不符',
};

/** 从题目原始 content（JSON 多语言对象或纯 Markdown 字符串）中安全提取题面摘要 */
export function extractAuditStatementSnippet(rawContent: unknown, maxChars = 1400): string {
    if (typeof rawContent !== 'string') return '';
    let text = rawContent.trim();
    if (!text) return '';
    if (text.startsWith('{')) {
        try {
            const parsed = JSON.parse(text);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const rec = parsed as Record<string, unknown>;
                if (typeof rec.zh === 'string' && rec.zh.trim()) {
                    text = rec.zh.trim();
                } else {
                    const first = Object.values(rec).find((v) => typeof v === 'string' && v.trim());
                    if (typeof first === 'string') text = first.trim();
                }
            }
        } catch {
            // 非 JSON 多语言字典时按普通 Markdown 处理
        }
    }
    // 剔除内联 base64 图片与多余空行，控制上下文体积
    text = text
        .replace(/!\[[^\]]*\]\(data:image\/[^)]+\)/gi, '[图片]')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (text.length <= maxChars) return text;
    return `${text.slice(0, maxChars)}\n...(已截断)`;
}

/** 构造用于边界题语义深度复核的教研提示词（要求严格 JSON 输出） */
export function buildProblemAuditAiPrompt(input: ProblemAuditAiInput): string {
    const langLabel = AUDIT_LANGUAGE_LABELS[input.language];
    const scaleDesc = input.language === 'scratch'
        ? 'Scratch 独立 5 级标尺：1=启蒙, 2=入门, 3=基础, 4=进阶, 5=挑战（严格不得超过 5）'
        : '洛谷 7 级标尺：1=入门, 2=普及−, 3=普及/提高−, 4=普及+/提高, 5=提高+/省选−, 6=省选/NOI−, 7=NOI/NOI+/CTSC';

    const ruleDesc = input.rule
        ? `主力难度 ${formatAuditDifficulty(input.rule.primaryMin, input.language)}~${formatAuditDifficulty(input.rule.primaryMax, input.language)}，允许区间 ${formatAuditDifficulty(input.rule.allowedMin, input.language)}~${formatAuditDifficulty(input.rule.allowedMax, input.language)}`
        : '该章节未映射到固定级别区间，请结合课程与章节名称判断';

    const passRateText = input.nSubmit > 0
        ? `${input.nAccept}/${input.nSubmit}（${Math.round((input.nAccept / input.nSubmit) * 100)}%）`
        : '暂无提交数据';

    const statement = extractAuditStatementSnippet(input.rawContent, 1400) || '（无题面正文，仅能根据标题与标签判断）';

    const lines = [
        '你是一名资深的青少年信息学竞赛（GESP / CSP-J / Scratch）教研专家，正在对题库中的“边界/争议题”做语义深度复核。',
        '',
        '【评测标尺】',
        `- 语言轨道：${langLabel}`,
        `- 难度标尺：${scaleDesc}`,
        `- 当前所在课程与章节：《${input.trainingTitle}》 / 「${input.chapterTitle}」（映射级别：${input.chapterLevelLabel}）`,
        `- 该级别允许区间：${ruleDesc}`,
        '',
        '【题目信息】',
        `- 题号与标题：${input.pidSlug} · ${input.problemTitle}`,
        `- 当前标定难度：${formatAuditDifficulty(input.currentDifficulty, input.language)}`,
        `- 现有标签：${input.tags.length ? input.tags.join('、') : '无'}`,
        `- 历史通过率：${passRateText}`,
        `- 官方真题标记：${input.isOfficialGesp ? `是（识别级别：${input.officialLevel ? `GESP ${input.officialLevel}级` : '未明'}）` : '否'}`,
    ];
    if (input.existingIssueReason) {
        lines.push(`- 规则初检提示：${input.existingIssueReason}`);
    }
    lines.push(
        '',
        '【题面摘要】',
        statement,
        '',
        '【复核要求】',
        '请根据题面考查的真实算法/语法/数据规模与所在章节的匹配度，仅输出一个合法的 JSON 对象（不要输出任何 Markdown 解释或额外文字），字段定义如下：',
        '{',
        '  "verdict": "ok | adjust_difficulty | misplaced_chapter | needs_manual",',
        `  "suggestedDifficulty": 整数(1..${maxDifficultyScale(input.language)}) 或 null,`,
        '  "chapterFit": "fit | too_easy_for_chapter | too_hard_for_chapter | wrong_topic",',
        '  "suggestedChapterHint": "若挂错章节则简述建议归属的级别或知识点章节（不超过25字），否则为空字符串",',
        '  "confidence": "high | medium",',
        '  "reason": "1~2句具体中文教研复核依据（结合题面核心知识点、数据范围或边界坑点，不超过120字）"',
        '}',
        '',
        '判定原则：',
        '1. 若当前难度与章节归属都合理，verdict 设为 "ok"，suggestedDifficulty 填当前难度或 null。',
        '2. 若主要是难度标高/标低，verdict 设为 "adjust_difficulty"，必须给出明确的 suggestedDifficulty 整数。',
        '3. 若题目核心考点明显不属于当前章节（例如把图论题挂在入门循环章），verdict 设为 "misplaced_chapter"，填写 suggestedChapterHint。',
        '4. 若题面信息不足或疑似测试数据/卡常导致通过率低，verdict 设为 "needs_manual"。',
    );
    return lines.join('\n');
}

/** 健壮解析大模型返回的 JSON 复核结果，严格校验数值范围并防止异常输出破坏流程 */
export function parseProblemAuditAiResponse(
    rawText: string,
    language: AuditLanguage,
): ProblemAuditAiResult | null {
    const text = String(rawText || '').trim();
    if (!text) return null;

    // 优先提取 ```json ... ``` 代码块，其次尝试匹配最外层 {...}
    const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    let candidate = fenceMatch?.[1]?.trim() || text;
    if (!candidate.startsWith('{')) {
        const firstBrace = candidate.indexOf('{');
        const lastBrace = candidate.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
            candidate = candidate.slice(firstBrace, lastBrace + 1);
        }
    }

    let parsed: Record<string, unknown>;
    try {
        const obj = JSON.parse(candidate);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
        parsed = obj as Record<string, unknown>;
    } catch {
        return null;
    }

    const rawVerdict = String(parsed.verdict || '').trim();
    const verdict: AiAuditVerdict = (
        rawVerdict === 'ok'
        || rawVerdict === 'adjust_difficulty'
        || rawVerdict === 'misplaced_chapter'
        || rawVerdict === 'needs_manual'
    ) ? rawVerdict : 'needs_manual';

    const maxScale = maxDifficultyScale(language);
    let suggestedDifficulty: number | null = null;
    if (parsed.suggestedDifficulty !== null && parsed.suggestedDifficulty !== undefined && parsed.suggestedDifficulty !== '') {
        const num = Math.round(Number(parsed.suggestedDifficulty));
        if (Number.isFinite(num) && num >= 1) {
            suggestedDifficulty = Math.max(1, Math.min(maxScale, num));
        }
    }

    const rawFit = String(parsed.chapterFit || '').trim();
    const chapterFit: AiChapterFit = (
        rawFit === 'fit'
        || rawFit === 'too_easy_for_chapter'
        || rawFit === 'too_hard_for_chapter'
        || rawFit === 'wrong_topic'
    ) ? rawFit : 'fit';

    const suggestedChapterHint = String(parsed.suggestedChapterHint || '').trim().slice(0, 60);
    const confidence: AuditConfidence = String(parsed.confidence || '').trim() === 'high' ? 'high' : 'medium';
    const reason = String(parsed.reason || '').trim().slice(0, 220) || 'AI 已完成题面语义复核，请结合教研经验最终确认。';

    return {
        verdict,
        suggestedDifficulty,
        chapterFit,
        suggestedChapterHint,
        confidence,
        reason,
    };
}

/** 调用大模型执行单题语义深度复核（可注入自定义 AI 调用器用于单元测试） */
export async function reviewProblemWithAi(
    input: ProblemAuditAiInput,
    aiCaller: (prompt: string) => Promise<string>,
    timeoutMs = 45_000,
): Promise<ProblemAuditAiResult> {
    const prompt = buildProblemAuditAiPrompt(input);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('AI 单题复核超时（>45s）')), timeoutMs);
    });
    let rawText: string;
    try {
        rawText = await Promise.race([aiCaller(prompt), timeoutPromise]);
    } finally {
        if (timer) clearTimeout(timer);
    }

    const parsed = parseProblemAuditAiResponse(rawText, input.language);
    if (!parsed) {
        return {
            verdict: 'needs_manual',
            suggestedDifficulty: null,
            chapterFit: 'fit',
            suggestedChapterHint: '',
            confidence: 'medium',
            reason: `AI 返回非标准格式，已保留人工复核：${String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 100)}`,
        };
    }
    return parsed;
}
