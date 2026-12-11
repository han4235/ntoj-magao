export type VerifyCodeLangFamily = 'cpp' | 'python' | null;

export interface CodeLineStats {
    totalLines: number;
    effectiveLines: number;
    commentLines: number;
}

export interface CodeDnaProfile {
    langFamily: 'cpp' | 'python';
    effectiveLines: number;
    hasBitsHeader: boolean;
    hasFastIo: boolean;
    usesUsingStd: boolean;
    avgIdentLen: number;
    longIdentCount: number;
    commentRatio: number;
    hasAiStepComments: boolean;
    advancedTokens: string[];
}

export interface HistoricalDnaBaseline {
    sampleCount: number;
    bitsHeaderRate: number;
    fastIoRate: number;
    avgIdentLen: number;
    avgCommentRatio: number;
}

export interface OriginalityRiskInput {
    code: string;
    lang: string;
    difficulty: number;
    studentRp: number;
    statementLength: number;
    solveDurationSec: number | null;
    recentCrossProblemCount: number;
    sampleCopied: boolean;
    usedPretest: boolean;
    statementCopied: boolean;
    isOfficialExam?: boolean;
    hasPriorSubmission?: boolean;
    codePasted?: boolean;
    randomVal?: number;
    baseline?: HistoricalDnaBaseline | null;
    forceVerify?: boolean;
}

export type OriginalityTriggerMode = 'none' | 'force' | 'score' | 'instant_hard' | 'gray_spotcheck';

export interface OriginalityRiskResult {
    eligible: boolean;
    triggered: boolean;
    triggerMode: OriginalityTriggerMode;
    hasAiFingerprint: boolean;
    canUseRateExemption: boolean;
    riskScore: number;
    reasons: string[];
    lineStats: CodeLineStats;
    dna: CodeDnaProfile | null;
}

export interface VerifySnippetLine {
    lineNo: number;
    text: string;
    highlight: boolean;
}

export interface CodeVerifyQuestion {
    source: 'ai' | 'local';
    signature: string;
    lineNo: number;
    snippet: VerifySnippetLine[];
    question: string;
    options: [string, string, string, string];
    correctIndex: number;
}

export const CODE_VERIFY_MIN_EFFECTIVE_LINES = 12;
export const CODE_VERIFY_INSTANT_SUBMIT_SEC = 25;
export const CODE_VERIFY_INSTANT_MIN_LINES = 15;
export const CODE_VERIFY_GRAY_SPOTCHECK_PROB = 0.4;
export const CODE_VERIFY_PASS_EXEMPTION_COUNT = 2;
export const CODE_VERIFY_RISK_THRESHOLD = 65;
export const CODE_VERIFY_DURATION_SEC = 60;
export const CODE_VERIFY_COOLDOWN_SEC = 180;

export function resolveVerifyLangFamily(lang: string): VerifyCodeLangFamily {
    const norm = String(lang || '').trim().toLowerCase();
    if (!norm || norm === '_' || norm.startsWith('scratch')) return null;
    if (norm === 'c' || norm === 'cc' || norm === 'cpp' || norm === 'cxx'
        || norm.startsWith('cc.') || norm.startsWith('cpp.') || norm.startsWith('c.')) {
        return 'cpp';
    }
    if (norm === 'py' || norm === 'python' || norm === 'pypy'
        || norm.startsWith('py.') || norm.startsWith('python.') || norm.startsWith('pypy.')) {
        return 'python';
    }
    return null;
}

export function countEffectiveCodeLines(code: string, langFamily: 'cpp' | 'python'): CodeLineStats {
    const lines = String(code || '').replace(/\r\n?/g, '\n').split('\n');
    let effectiveLines = 0;
    let commentLines = 0;
    let inBlockComment = false;

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (langFamily === 'cpp') {
            if (inBlockComment) {
                commentLines++;
                if (line.includes('*/')) inBlockComment = false;
                continue;
            }
            if (line.startsWith('//')) {
                commentLines++;
                continue;
            }
            if (line.startsWith('/*')) {
                commentLines++;
                if (!line.includes('*/')) inBlockComment = true;
                continue;
            }
            effectiveLines++;
        } else {
            if (line.startsWith('#')) {
                commentLines++;
                continue;
            }
            effectiveLines++;
        }
    }
    return { totalLines: lines.length, effectiveLines, commentLines };
}

const CPP_KEYWORDS = new Set([
    'int', 'long', 'double', 'float', 'char', 'bool', 'void', 'string', 'auto', 'const',
    'return', 'if', 'else', 'for', 'while', 'do', 'break', 'continue', 'switch', 'case',
    'default', 'using', 'namespace', 'std', 'include', 'bits', 'iostream', 'cstdio',
    'algorithm', 'vector', 'cmath', 'cstring', 'main', 'cin', 'cout', 'endl', 'true',
    'false', 'struct', 'class', 'public', 'private', 'static', 'signed', 'unsigned',
    'short', 'sizeof', 'define', 'typedef', 'min', 'max', 'sort', 'swap', 'printf', 'scanf',
]);

const PY_KEYWORDS = new Set([
    'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'pass',
    'import', 'from', 'as', 'in', 'not', 'and', 'or', 'is', 'None', 'True', 'False',
    'print', 'input', 'int', 'str', 'float', 'list', 'dict', 'set', 'tuple', 'len',
    'range', 'sum', 'min', 'max', 'abs', 'sorted', 'map', 'split', 'append', 'join',
    'class', 'try', 'except', 'with', 'open', 'lambda', 'global', 'nonlocal',
]);

const AI_STEP_COMMENT_RE = /(?:\/\/|#)\s*(?:[1-9]\s*[.、:：]|step\s*[1-9]|步骤\s*[1-9一二三四五]|时间复杂度|空间复杂度|读取输入|初始化|状态转移|输出结果|边界条件|核心逻辑|主函数)/i;

export function extractCodeDna(code: string, langFamily: 'cpp' | 'python'): CodeDnaProfile {
    const src = String(code || '').replace(/\r\n?/g, '\n');
    const stats = countEffectiveCodeLines(src, langFamily);
    const hasBitsHeader = langFamily === 'cpp' && /#include\s*<\s*bits\/stdc\+\+\.h\s*>/.test(src);
    const hasFastIo = langFamily === 'cpp'
        ? (/sync_with_stdio\s*\(\s*(?:false|0)\s*\)/.test(src) || /cin\.tie\s*\(\s*(?:nullptr|NULL|0)\s*\)/.test(src))
        : /sys\.stdin\.(?:read|readline|buffer)/.test(src);
    const usesUsingStd = langFamily === 'cpp' && /using\s+namespace\s+std\s*;/.test(src);

    const keywords = langFamily === 'cpp' ? CPP_KEYWORDS : PY_KEYWORDS;
    // 剔除字符串与注释后提取标识符长度特征
    const stripped = src
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ')
        .replace(/#[^\n]*/g, langFamily === 'python' ? ' ' : '$&')
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, ' ');
    const identMatches = stripped.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) || [];
    let identLenSum = 0;
    let identCount = 0;
    let longIdentCount = 0;
    const seenLong = new Set<string>();
    for (const token of identMatches) {
        if (keywords.has(token)) continue;
        identLenSum += token.length;
        identCount++;
        if (token.length >= 8 && (/[a-z][A-Z]/.test(token) || token.includes('_'))) {
            seenLong.add(token);
        }
    }
    longIdentCount = seenLong.size;
    const avgIdentLen = identCount > 0 ? Math.round((identLenSum / identCount) * 100) / 100 : 0;

    const advancedTokens: string[] = [];
    if (langFamily === 'cpp') {
        if (/\bunordered_map\b|\bunordered_set\b/.test(stripped)) advancedTokens.push('unordered_map/set');
        if (/\[[&=,\s]*\]\s*\([^)]*\)\s*(?:->\s*[^{]+)?\{/.test(stripped)) advancedTokens.push('lambda表达式');
        if (/\bsync_with_stdio\b/.test(stripped) && /\bcin\.tie\b/.test(stripped)) advancedTokens.push('快读关闭同步');
        if (/\bstringstream\b|\bistringstream\b/.test(stripped)) advancedTokens.push('stringstream');
        if (/\bauto\s*&?\s*\[[^\]]+\]/.test(stripped)) advancedTokens.push('结构化绑定');
        if (/\bnumeric_limits\b/.test(stripped)) advancedTokens.push('numeric_limits');
        if (/\bvector\s*<\s*pair\s*</.test(stripped)) advancedTokens.push('vector<pair>');
        if (/\bpriority_queue\b/.test(stripped)) advancedTokens.push('priority_queue');
    } else {
        if (/sys\.stdin\.read\s*\(/.test(stripped)) advancedTokens.push('sys.stdin.read');
        if (/def\s+\w+\s*\([^)]*:\s*[A-Za-z_\[\]]+/.test(stripped) || /\)\s*->\s*[A-Za-z_\[\]]+\s*:/.test(stripped)) {
            advancedTokens.push('类型注解');
        }
        if (/\b(?:Counter|defaultdict|deque)\b/.test(stripped)) advancedTokens.push('collections高阶容器');
        if (/\b(?:heapq|bisect|functools|lru_cache)\b/.test(stripped)) advancedTokens.push('heapq/bisect/functools');
        if (/if\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(src)) advancedTokens.push('__main__工程封装');
    }

    const commentRatio = stats.effectiveLines > 0
        ? Math.round((stats.commentLines / stats.effectiveLines) * 100) / 100
        : 0;
    const hasAiStepComments = AI_STEP_COMMENT_RE.test(src);

    return {
        langFamily,
        effectiveLines: stats.effectiveLines,
        hasBitsHeader,
        hasFastIo,
        usesUsingStd,
        avgIdentLen,
        longIdentCount,
        commentRatio,
        hasAiStepComments,
        advancedTokens,
    };
}

export function buildHistoricalDnaBaseline(profiles: CodeDnaProfile[]): HistoricalDnaBaseline | null {
    if (!profiles.length) return null;
    const n = profiles.length;
    let bits = 0;
    let fastIo = 0;
    let identSum = 0;
    let commentSum = 0;
    for (const p of profiles) {
        if (p.hasBitsHeader) bits++;
        if (p.hasFastIo) fastIo++;
        identSum += p.avgIdentLen;
        commentSum += p.commentRatio;
    }
    return {
        sampleCount: n,
        bitsHeaderRate: bits / n,
        fastIoRate: fastIo / n,
        avgIdentLen: Math.round((identSum / n) * 100) / 100,
        avgCommentRatio: Math.round((commentSum / n) * 100) / 100,
    };
}

/** 估算人类「读题 + 本地手敲 + 编译测样例」的物理耗时下限（秒） */
export function estimateMinHumanSolveSec(difficulty: number, effectiveLines: number, statementLength: number): number {
    const diff = Math.max(1, Math.min(7, Number(difficulty) || 2));
    const readSec = Math.min(90, Math.max(15, Math.round((statementLength || 200) / 14)));
    const codeSec = Math.round(effectiveLines * (diff >= 3 ? 3.2 : 2.2));
    const debugBase = diff >= 4 ? 45 : (diff === 3 ? 30 : 15);
    return Math.min(360, readSec + codeSec + debugBase);
}

export function evaluateCodeOriginalityRisk(input: OriginalityRiskInput): OriginalityRiskResult {
    const langFamily = resolveVerifyLangFamily(input.lang);
    if (!langFamily) {
        return {
            eligible: false,
            triggered: false,
            triggerMode: 'none',
            hasAiFingerprint: false,
            canUseRateExemption: false,
            riskScore: 0,
            reasons: [],
            lineStats: { totalLines: 0, effectiveLines: 0, commentLines: 0 },
            dna: null,
        };
    }

    const lineStats = countEffectiveCodeLines(input.code, langFamily);
    const dna = extractCodeDna(input.code, langFamily);
    if (lineStats.effectiveLines < CODE_VERIFY_MIN_EFFECTIVE_LINES && !input.forceVerify) {
        return {
            eligible: false,
            triggered: false,
            triggerMode: 'none',
            hasAiFingerprint: false,
            canUseRateExemption: false,
            riskScore: 0,
            reasons: [],
            lineStats,
            dna,
        };
    }

    let dim1 = 0;
    let dim2 = 0;
    let dim3 = 0;
    let dim4 = 0;
    const reasons: string[] = [];

    // 维度一：物理耗时与连刷节奏（最高 50 分：极速 +30 与 15 分钟连刷 >=3 题 +20 叠加未自测 +15 达 65 分服务端兜底）
    const minSec = estimateMinHumanSolveSec(input.difficulty, lineStats.effectiveLines, input.statementLength);
    const hasValidDuration = typeof input.solveDurationSec === 'number'
        && Number.isFinite(input.solveDurationSec)
        && input.solveDurationSec >= 0;
    if (hasValidDuration) {
        if (input.solveDurationSec! < minSec * 0.5) {
            dim1 += 30;
            reasons.push(`开题仅 ${Math.round(input.solveDurationSec!)} 秒即提交 ${lineStats.effectiveLines} 行代码（远快于常规手敲下限 ${minSec} 秒）`);
        } else if (input.solveDurationSec! < minSec * 0.8) {
            dim1 += 15;
            reasons.push(`开题至提交耗时偏短（${Math.round(input.solveDurationSec!)} 秒 / 常规下限 ${minSec} 秒）`);
        }
    }
    if ((input.recentCrossProblemCount || 0) >= 3) {
        dim1 += 20;
        reasons.push(`15 分钟内连续跨题提交 ${input.recentCrossProblemCount} 道题`);
    }
    dim1 = Math.min(50, dim1);

    // 维度二：本地调试链路缺失与题面复制（最高 20 分）
    // 正常花时间在 Dev-C++ 手敲样例自测的同学不扣分，仅当提交耗时明显偏短且未复制样例/未自测时计辅助分
    if (!input.sampleCopied && !input.usedPretest) {
        const fastSubmit = hasValidDuration && input.solveDurationSec! < minSec;
        if (fastSubmit) {
            dim2 += 15;
            reasons.push('开题耗时偏短且未复制样例/未使用自测即直接提交');
        }
    }
    if (input.statementCopied) {
        dim2 += 15;
        reasons.push('监测到整段复制题面正文操作');
    }
    dim2 = Math.min(20, dim2);

    // 维度三：大纲超纲语法与 AI 模板指纹（最高 50 分）
    const isLowRp = (Number(input.studentRp) || 0) < 55;
    if (dna.advancedTokens.length > 0) {
        if (isLowRp) {
            const pts = dna.advancedTokens.length >= 2 ? 35 : 25;
            dim3 += pts;
            reasons.push(`当前基础段位（RP ${Math.round(input.studentRp || 0)}）出现超纲/工程写法：${dna.advancedTokens.slice(0, 3).join('、')}`);
        } else if (dna.advancedTokens.length >= 3) {
            dim3 += 15;
            reasons.push(`集中出现典型模板写法：${dna.advancedTokens.slice(0, 3).join('、')}`);
        }
    }
    if (dna.hasAiStepComments) {
        dim3 += 25;
        reasons.push('包含典型 AI 教科书式分步讲解注释');
    } else if (dna.longIdentCount >= 3 && isLowRp) {
        dim3 += 15;
        reasons.push('出现多组规范英文长变量名，疑似 AI 生成命名风格');
    }
    dim3 = Math.min(50, dim3);

    // 维度四：个人历史代码 DNA 断崖突变（最高 25 分）
    const base = input.baseline;
    if (base && base.sampleCount >= 5) {
        let drifts = 0;
        const driftNotes: string[] = [];
        if (base.avgIdentLen > 0 && dna.avgIdentLen - base.avgIdentLen >= 2.2) {
            drifts++;
            driftNotes.push('变量命名长度骤增');
        }
        if (base.fastIoRate < 0.15 && dna.hasFastIo) {
            drifts++;
            driftNotes.push('首次突然启用快读模板');
        }
        if (base.avgCommentRatio < 0.05 && dna.commentRatio >= 0.2) {
            drifts++;
            driftNotes.push('注释密度陡增');
        }
        if (dna.langFamily === 'cpp' && base.bitsHeaderRate > 0.85 && !dna.hasBitsHeader) {
            drifts++;
            driftNotes.push('头文件习惯突变');
        }
        if (drifts >= 2) {
            dim4 = drifts >= 3 ? 25 : 15;
            reasons.push(`与本人近 ${base.sampleCount} 题代码习惯明显偏离（${driftNotes.join('、')}）`);
        }
    }

    const baseScore = Math.min(100, dim1 + dim2 + dim3 + dim4);
    const hasAiFingerprint = dim3 > 0;

    // 规则 1：单题物理不可能硬触发（首次开题至提交 < 25s + 有效代码 >= 15 行 + 本题无历史提交）
    const isInstantHard = !input.hasPriorSubmission
        && lineStats.effectiveLines >= CODE_VERIFY_INSTANT_MIN_LINES
        && hasValidDuration
        && input.solveDurationSec! < CODE_VERIFY_INSTANT_SUBMIT_SEC;
    if (isInstantHard) {
        reasons.push(`首次开题仅 ${Math.round(input.solveDurationSec!)} 秒即提交 ${lineStats.effectiveLines} 行代码（触发单题物理极速硬拦截）`);
    }

    // 规则 2：重点题灰区 40% 概率抽检（官方真题或普及−及以上 + 大段粘贴 + 无自测/未复制样例 + 耗时 < 常规下限）
    const isKeyProblem = Boolean(input.isOfficialExam) || (Number(input.difficulty) || 0) >= 2;
    const isGrayCandidate = isKeyProblem
        && Boolean(input.codePasted)
        && !input.usedPretest
        && !input.sampleCopied
        && hasValidDuration
        && input.solveDurationSec! < minSec;
    let isGraySpotcheckHit = false;
    if (!input.forceVerify && !isInstantHard && baseScore < CODE_VERIFY_RISK_THRESHOLD && isGrayCandidate) {
        const roll = typeof input.randomVal === 'number' && Number.isFinite(input.randomVal)
            ? input.randomVal
            : Math.random();
        if (roll < CODE_VERIFY_GRAY_SPOTCHECK_PROB) {
            isGraySpotcheckHit = true;
            reasons.push(`重点题（${input.isOfficialExam ? '官方真题' : '普及−及以上'}）未自测/未复制样例且大段粘贴提交，命中 40% 随机抽检`);
        }
    }

    let triggerMode: OriginalityTriggerMode = 'none';
    if (input.forceVerify) {
        triggerMode = 'force';
    } else if (baseScore >= CODE_VERIFY_RISK_THRESHOLD) {
        triggerMode = 'score';
    } else if (isInstantHard) {
        triggerMode = 'instant_hard';
    } else if (isGraySpotcheckHit) {
        triggerMode = 'gray_spotcheck';
    }

    const triggered = triggerMode !== 'none';
    const riskScore = (isInstantHard || isGraySpotcheckHit)
        ? Math.max(baseScore, CODE_VERIFY_RISK_THRESHOLD)
        : baseScore;
    if (input.forceVerify && !reasons.length) {
        reasons.push('本题上次原创验证未通过，冷却后重交需通过新题验证');
    }

    // 规则 4：纯速率/粘贴类触发在「普通练习题」且无 AI 指纹时允许消耗通过微验证获得的 2 次免检额度；官方真题与 AI 指纹绝不豁免
    const canUseRateExemption = triggered
        && !input.forceVerify
        && !input.isOfficialExam
        && !hasAiFingerprint;

    return {
        eligible: true,
        triggered,
        triggerMode,
        hasAiFingerprint,
        canUseRateExemption,
        riskScore,
        reasons,
        lineStats,
        dna,
    };
}

export function buildCodeSnippet(code: string, targetLineNo: number, radius = 3): VerifySnippetLine[] {
    const lines = String(code || '').replace(/\r\n?/g, '\n').split('\n');
    const clamped = Math.max(1, Math.min(lines.length, Math.round(targetLineNo) || 1));
    const start = Math.max(1, clamped - radius);
    const end = Math.min(lines.length, clamped + radius);
    const snippet: VerifySnippetLine[] = [];
    for (let i = start; i <= end; i++) {
        snippet.push({
            lineNo: i,
            text: lines[i - 1] ?? '',
            highlight: i === clamped,
        });
    }
    return snippet;
}

function deterministicShuffle<T>(items: T[], seed: number): T[] {
    const arr = [...items];
    let s = Math.abs(seed) || 1;
    for (let i = arr.length - 1; i > 0; i--) {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        const j = s % (i + 1);
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

/**
 * 纯本地毫秒级兜底出题器（当 AI 3 秒超时或服务不可用时无缝降级）：
 * 自动定位最核心的循环/条件/状态更新行，生成 ≤45 字逻辑意图或核心条件 4 选 1 题目。
 */
export function buildLocalFallbackQuestion(
    code: string,
    langFamily: 'cpp' | 'python',
    excludeSignatures: string[] = [],
    seed = Date.now(),
): CodeVerifyQuestion {
    const lines = String(code || '').replace(/\r\n?/g, '\n').split('\n');
    const excluded = new Set(excludeSignatures);

    interface Candidate {
        priority: number;
        lineNo: number;
        signature: string;
        question: string;
        correct: string;
        distractors: [string, string, string];
    }

    const candidates: Candidate[] = [];

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const t = raw.trim();
        const lineNo = i + 1;
        if (!t || t.startsWith('//') || t.startsWith('#') || t.startsWith('/*') || t.startsWith('*')) continue;

        // 1. 倒序循环（如 01 背包 / 逆向扫描）
        if (/for\s*\([^;]*;[^;]*>=?[^;]*;[^)]*--/.test(t) || /range\s*\([^,]+,\s*[^,]+,\s*-1\s*\)/.test(t)) {
            candidates.push({
                priority: 100,
                lineNo,
                signature: `local:revloop:${lineNo}`,
                question: `高亮的第 ${lineNo} 行循环为什么采用从大到小倒序遍历？`,
                correct: '按逆序更新避免覆盖或重复使用',
                distractors: ['为了把输入数据自动从小到大排序', '防止程序输出负数导致编译失败', '统计一共读取了多少组测试数据'],
            });
            continue;
        }

        // 2. 条件判断语句（if / elif / while）
        const condMatch = langFamily === 'cpp'
            ? t.match(/^(?:else\s+)?(if|while)\s*\((.{3,42})\)/)
            : t.match(/^(?:el)?(if|while)\s+(.{3,42}):/);
        if (condMatch) {
            const cond = condMatch[2].trim();
            const opMut = cond.includes('<=') ? cond.replace('<=', '<')
                : cond.includes('>=') ? cond.replace('>=', '>')
                    : cond.includes('==') ? cond.replace('==', '!=')
                        : cond.includes('!=') ? cond.replace('!=', '==')
                            : cond.includes('<') ? cond.replace('<', '<=')
                                : cond.includes('>') ? cond.replace('>', '>=')
                                    : '';
            if (opMut && opMut !== cond && cond.length <= 20) {
                const alt1 = opMut.slice(0, 20);
                const alt2 = (cond.includes('+') ? cond.replace('+', '-') : `${cond} && false`).slice(0, 20);
                const alt3 = (cond.includes('-') ? cond.replace('-', '+') : `!(${cond})`).slice(0, 20);
                candidates.push({
                    priority: 90,
                    lineNo,
                    signature: `local:cond:${lineNo}`,
                    question: `高亮第 ${lineNo} 行原本写的核心判断条件是哪一个？`,
                    correct: cond.slice(0, 20),
                    distractors: [alt1, alt2 !== cond ? alt2 : `${cond} + 1`.slice(0, 20), alt3 !== cond ? alt3 : `0 == 1`],
                });
                continue;
            }
        }

        // 3. 状态累加 / 极值更新
        const assignMatch = t.match(/^([A-Za-z_][A-Za-z0-9_\[\]]*)\s*(\+=|-=|\*=|=)\s*(.+?);?$/);
        if (assignMatch && !t.startsWith('int ') && !t.startsWith('long ') && !t.startsWith('for') && assignMatch[3].length <= 48) {
            const lhs = assignMatch[1];
            const op = assignMatch[2];
            const rhs = assignMatch[3].trim();
            if (/max|min/.test(rhs)) {
                candidates.push({
                    priority: 85,
                    lineNo,
                    signature: `local:minmax:${lineNo}`,
                    question: `高亮第 ${lineNo} 行对变量 ${lhs} 的赋值起什么作用？`,
                    correct: `维护并更新 ${lhs} 的最优值`,
                    distractors: ['把所有输入数据按升序重新排列', '判断当前输入是否已经结束', '清空数组中的所有历史元素'],
                });
            } else if (op === '+=' || op === '-=') {
                candidates.push({
                    priority: 75,
                    lineNo,
                    signature: `local:accum:${lineNo}`,
                    question: `高亮第 ${lineNo} 行中，变量 ${lhs} 正在执行什么操作？`,
                    correct: op === '+=' ? `累加更新 ${lhs} 的当前结果` : `从 ${lhs} 中扣减对应数值`,
                    distractors: ['直接重置为 0 重新开始', '比较两个数的大小并交换', '向屏幕输出最终答案'],
                });
            }
        }
    }

    // 兜底：选代码中间偏后的一行有效代码
    if (!candidates.length) {
        const midLine = Math.max(1, Math.min(lines.length, Math.ceil(lines.length * 0.6)));
        candidates.push({
            priority: 10,
            lineNo: midLine,
            signature: `local:fallback:${midLine}`,
            question: `你刚才提交的代码主要通过什么方式得到最终输出？`,
            correct: '按题意模拟或计算后输出目标结果',
            distractors: ['直接输出固定常数无需读取输入', '把输入原样倒序输出不做计算', '随机生成一个数字作为答案'],
        });
    }

    candidates.sort((a, b) => b.priority - a.priority);
    const chosen = candidates.find((c) => !excluded.has(c.signature)) || candidates[0];
    const allOpts = deterministicShuffle(
        [
            { text: chosen.correct, isCorrect: true },
            ...chosen.distractors.map((text) => ({ text, isCorrect: false })),
        ],
        seed + chosen.lineNo,
    );
    const correctIndex = allOpts.findIndex((o) => o.isCorrect);

    // 若是 cond 类型，把高亮行里的原条件在展示代码片段中做轻度遮罩，防止直接照抄
    const snippet = buildCodeSnippet(code, chosen.lineNo, 3).map((item) => {
        if (chosen.signature.startsWith('local:cond:') && item.highlight) {
            return { ...item, text: item.text.replace(chosen.correct, '【  ?  】') };
        }
        return item;
    });

    return {
        source: 'local',
        signature: chosen.signature,
        lineNo: chosen.lineNo,
        snippet,
        question: chosen.question,
        options: [allOpts[0].text, allOpts[1].text, allOpts[2].text, allOpts[3].text],
        correctIndex,
    };
}

export function buildAiVerifyQuestionPrompt(code: string, langFamily: 'cpp' | 'python', excludeQuestions: string[] = []): string {
    const numbered = String(code || '')
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .slice(0, 120)
        .map((line, idx) => `${idx + 1}: ${line}`)
        .join('\n');
    return [
        '你是青少年信息学（NOI/GESP）原创代码核验助手。',
        '请针对下面这段学生刚刚提交的代码，出 1 道极简「四选一单选题」，检验学生是否真的理解自己写的核心逻辑。',
        '硬性要求：',
        '1. 只问「某一行为什么这么写 / 某核心变量代表什么 / 改掉某边界条件会发生什么」，不要问死记硬背行号或语法术语；',
        '2. 题干不超过 45 个汉字；4 个选项每项不超过 15 个汉字，且只有 1 个正确答案，其余 3 个干扰项合理但明显错误；',
        '3. 只输出纯 JSON 对象，不要 markdown 代码块或额外解释，格式严格如下：',
        '{"lineNo": 14, "question": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0}',
        excludeQuestions.length ? `4. 请避开以下已考过的问题，换一个全新切入点：${excludeQuestions.join('；')}` : '',
        `语言：${langFamily === 'cpp' ? 'C++' : 'Python'}`,
        '学生提交代码（带行号）：',
        numbered,
    ].filter(Boolean).join('\n');
}

export function parseAiVerifyQuestionJson(rawText: string, code: string): CodeVerifyQuestion | null {
    const text = String(rawText || '').trim();
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    try {
        const parsed = JSON.parse(jsonMatch[0]);
        const lineCount = String(code || '').replace(/\r\n?/g, '\n').split('\n').length;
        const lineNo = Number(parsed.lineNo);
        const question = String(parsed.question || '').trim();
        const options = Array.isArray(parsed.options)
            ? parsed.options.map((x: unknown) => String(x || '').trim()).filter(Boolean)
            : [];
        const correctIndex = Number(parsed.correctIndex);
        if (!Number.isInteger(lineNo) || lineNo < 1 || lineNo > lineCount) return null;
        if (!question || question.length > 80) return null;
        if (options.length !== 4 || new Set(options).size !== 4) return null;
        if (options.some((o: string) => o.length > 32)) return null;
        if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) return null;
        return {
            source: 'ai',
            signature: `ai:${lineNo}:${question.slice(0, 16)}`,
            lineNo,
            snippet: buildCodeSnippet(code, lineNo, 3),
            question,
            options: [options[0], options[1], options[2], options[3]],
            correctIndex,
        };
    } catch {
        return null;
    }
}
