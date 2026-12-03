export const directions = ['CSP-X', 'CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI', 'GESP', '其他'];
export const courseKinds = ['基础入门', '算法专题', '真题训练', '集训', '日常'];
export const pythonLearningStages = ['入门', '基础', '进阶'];
export const pythonCourseTopics = ['Python基础', '海龟绘图', '算法训练', '综合项目', 'GESP等考', 'GESP理论专项', 'CIE等考'];
export const scratchLearningStages = ['启蒙入门', '逻辑基础', '数据进阶', '算法与综合创作'];
export const scratchCourseTopics = ['模块专题', 'GESP等考', 'GESP理论专项', 'CIE等考', 'CIE全国素养赛'];
export const missingNote = '讲义待补充';

export type GespLevelKey = '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | 'adv';

export const gespFilterKeys: GespLevelKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', 'adv'];

export const gespLevelCnMap: Record<string, string> = {
    1: '一',
    2: '二',
    3: '三',
    4: '四',
    5: '五',
    6: '六',
    7: '七',
    8: '八',
};

const gespCnToNumMap: Record<string, GespLevelKey> = {
    一: '1',
    二: '2',
    三: '3',
    四: '4',
    五: '5',
    六: '6',
    七: '7',
    八: '8',
};

export const chapterGespLevelMap: Record<string, GespLevelKey> = {
    // GESP 一级 (6)
    变量与算术运算: '1',
    格式化输入输出: '1',
    基础条件判断: '1',
    多分支与复合条件: '1',
    循环累加与最值: '1',
    循环控制与规律: '1',
    // GESP 二级 (4)
    嵌套循环: '2',
    图形输出: '2',
    数位拆解: '2',
    数学库函数: '2',
    // GESP 三级 (11)
    字符与ASCII: '3',
    数组遍历与统计: '3',
    桶标记与去重: '3',
    字符串处理与模拟: '3',
    回文与子串处理: '3',
    进制转换: '3',
    位运算: '3',
    过程模拟: '3',
    规则与计分模拟: '3',
    日期与周期模拟: '3',
    单重与多重枚举: '3',
    // GESP 四级 (12)
    二维数组: '4',
    函数与作用域: '4',
    结构体: '4',
    指针与引用: '4',
    文件操作: '4',
    二维矩阵模拟: '4',
    枚举优化: '4',
    递推: '4',
    基础排序: '4',
    结构体排序: '4',
    桶排与计数排序: '4',
    一维前缀和: '4',
    // GESP 五级 (28)
    STL容器: '5',
    高精度运算: '5',
    复杂模拟: '5',
    思维构造: '5',
    二进制枚举: '5',
    递归: '5',
    分治: '5',
    快速排序与第k大: '5',
    归并排序与逆序对: '5',
    二维前缀和: '5',
    一维差分: '5',
    二维差分: '5',
    双指针: '5',
    滑动窗口: '5',
    二分查找: '5',
    二分答案: '5',
    实数二分: '5',
    直接贪心与构造: '5',
    排序贪心: '5',
    区间贪心: '5',
    邻项交换贪心: '5',
    中位数与均分贪心: '5',
    链表: '5',
    整除与GCD: '5',
    质数与素数筛: '5',
    唯一分解与约数: '5',
    快速幂: '5',
    同余与模运算: '5',
    // GESP 六级 (19)
    面向对象与类: '6',
    优先队列贪心: '6',
    排列组合搜索: '6',
    迷宫与回溯: '6',
    搜索剪枝: '6',
    网格最短步BFS: '6',
    状态空间BFS: '6',
    栈: '6',
    表达式求值: '6',
    队列: '6',
    优先队列: '6',
    一维线性DP: '6',
    状态机与划分DP: '6',
    '01背包': '6',
    完全背包: '6',
    树的存储与遍历: '6',
    二叉树遍历: '6',
    二叉搜索树: '6',
    哈夫曼树: '6',
    // GESP 七级 (16)
    连通块与洪水填充: '7',
    记忆化搜索: '7',
    多源BFS: '7',
    哈希表: '7',
    并查集: '7',
    二维序列DP: '7',
    LIS与LCS: '7',
    网格DP: '7',
    多重与分组背包: '7',
    二维费用与背包计数: '7',
    区间DP: '7',
    DFS序与子树统计: '7',
    树的直径与重心: '7',
    图的存储与遍历: '7',
    二分图判定与染色: '7',
    树形DP: '7',
    // GESP 八级 (9)
    树上倍增与LCA: '8',
    树上差分: '8',
    Dijkstra最短路: '8',
    多源最短路Floyd: '8',
    最小生成树: '8',
    倍增: '8',
    计数与排列组合: '8',
    杨辉三角与组合数: '8',
    基础平面几何: '8',
    // 竞赛进阶 (57)
    离散化: 'adv',
    三分: 'adv',
    反悔贪心: 'adv',
    折半搜索: 'adv',
    迭代加深: 'adv',
    '01BFS': 'adv',
    双向BFS: 'adv',
    优先队列BFS: 'adv',
    单调栈: 'adv',
    单调队列: 'adv',
    扩展域与带权并查集: 'adv',
    基环树: 'adv',
    树链剖分: 'adv',
    拓扑排序与DAG: 'adv',
    SPFA与负环次短路: 'adv',
    分层图最短路: 'adv',
    差分约束: 'adv',
    欧拉路径与回路: 'adv',
    强连通分量: 'adv',
    '2-SAT': 'adv',
    割点与桥: 'adv',
    二分图匹配: 'adv',
    最大流与最小割: 'adv',
    费用流: 'adv',
    树上背包: 'adv',
    换根DP: 'adv',
    状压DP: 'adv',
    数位DP: 'adv',
    概率期望DP: 'adv',
    单调队列优化DP: 'adv',
    斜率优化DP: 'adv',
    ST表: 'adv',
    树状数组: 'adv',
    线段树基础: 'adv',
    权值线段树: 'adv',
    扫描线: 'adv',
    可持久化线段树: 'adv',
    笛卡尔树: 'adv',
    平衡树: 'adv',
    分块: 'adv',
    莫队: 'adv',
    字符串哈希: 'adv',
    KMP: 'adv',
    字典树Trie: 'adv',
    '01Trie': 'adv',
    马拉车: 'adv',
    AC自动机: 'adv',
    后缀结构: 'adv',
    逆元与欧拉定理: 'adv',
    卡特兰数与特殊计数: 'adv',
    容斥原理: 'adv',
    扩展欧几里得与CRT: 'adv',
    矩阵快速幂: 'adv',
    高斯消元: 'adv',
    概率与期望: 'adv',
    博弈论: 'adv',
    计算几何: 'adv',
    // 阶段 B 迁移过渡期兼容旧章节名（存量课程迁移完成后可清理）
    顺序与输入输出: '1',
    分支结构: '1',
    单层循环: '1',
    一维数组: '3',
    字符与字符串: '3',
    简单模拟: '3',
    暴力枚举: '3',
    同余与逆元: '5',
    线性DP: '6',
    单源最短路: '8',
    权值线段树与扫描线: 'adv',
    二分图染色与匹配: '7',
};

// GESP Python 一级考纲涵盖的海龟绘图基础章节（精准对应 2026 CCF GESP Python 1 级海龟绘图要求）
export const pythonGesp1TurtleChapters = [
    '认识小海龟：前进与转向',
    '抬笔落笔与坐标定位',
    '画笔颜色、粗细与填色',
    '圆形、弧线与简单组合画',
    '循环画正多边形与五角星',
] as const;

// Python 适配章节名映射（独立存放，避免 dtoj-study/syllabus.ts 遍历 chapterGespLevelMap 时污染 C++ 考纲或产生重复章）
export const pythonChapterGespLevelMap: Record<string, GespLevelKey> = {
    输入输出与格式化: '1',
    '认识小海龟：前进与转向': '1',
    抬笔落笔与坐标定位: '1',
    '画笔颜色、粗细与填色': '1',
    '圆形、弧线与简单组合画': '1',
    循环画正多边形与五角星: '1',
    列表遍历与统计: '3',
    二维列表与矩阵: '4',
    字典与自定义结构: '4',
    列表与引用语义: '4',
    文件读写: '4',
    自定义排序与key函数: '4',
    Python常用容器: '5',
};

export function gespLevelLabel(k: string): string {
    if (k === 'adv') return '竞赛进阶';
    const cn = gespLevelCnMap[k];
    return cn ? `GESP${cn}级` : '';
}

export function gespShortLabel(k: string): string {
    if (k === 'adv') return '竞赛进阶';
    const cn = gespLevelCnMap[k];
    return cn ? `${cn}级` : '';
}

export function chapterGespLevel(title: string): GespLevelKey | '' {
    const raw = String(title || '').trim();
    if (!raw) return '';
    if (chapterGespLevelMap[raw]) return chapterGespLevelMap[raw];
    if (pythonChapterGespLevelMap[raw]) return pythonChapterGespLevelMap[raw];
    const stripped = raw
        .replace(/^第[^章]+章\s*/, '')
        .replace(/^\d+[.、\s]+/, '')
        .trim();
    return chapterGespLevelMap[stripped] || pythonChapterGespLevelMap[stripped] || '';
}

// 基于 2023.03~2026.09 CCF GESP 官方编程真题实测考频的高频章节兜底表
export const gespHotspotChapterSet = new Set<string>([
    // GESP 一级
    '循环累加与最值', '变量与算术运算', '循环控制与规律', '多分支与复合条件',
    // GESP 二级
    '图形输出', '嵌套循环', '数位拆解',
    // GESP 三级
    '字符串处理与模拟', '数组遍历与统计', '列表遍历与统计', '字符与ASCII', '位运算',
    // GESP 四级
    '基础排序', '二维矩阵模拟', '结构体排序', '自定义排序与key函数',
    // GESP 五级
    '排序贪心', '质数与素数筛', '唯一分解与约数',
    // GESP 六级
    '一维线性DP', '树的存储与遍历', '01背包',
    // GESP 七级
    '图的存储与遍历', '树形DP',
    // GESP 八级
    '计数与排列组合', 'Dijkstra最短路',
]);

export function isGespHotspotChapter(title: string): boolean {
    const raw = String(title || '').trim();
    if (!raw) return false;
    if (gespHotspotChapterSet.has(raw)) return true;
    const stripped = raw
        .replace(/^第[^章]+章\s*/, '')
        .replace(/^\d+[.、\s]+/, '')
        .trim();
    return gespHotspotChapterSet.has(stripped);
}

export function courseGespSummary(tdoc: { title?: string, dag?: Array<{ title?: string, pids?: any[] }> }): {
    levels: GespLevelKey[],
    badge: string,
} {
    const title = String(tdoc?.title || '').trim();
    const cnMatch = title.match(/GESP(?:\s*(?:C\+\+|Python|Scratch))?\s*([一二三四五六七八])级/i);
    if (cnMatch) {
        const num = gespCnToNumMap[cnMatch[1]];
        if (num) return { levels: [num], badge: `GESP ${num}级` };
    }
    const numMatch = title.match(/GESP(?:\s*(?:C\+\+|Python|Scratch))?\s*([1-8])级/i);
    if (numMatch) {
        const num = numMatch[1] as GespLevelKey;
        return { levels: [num], badge: `GESP ${num}级` };
    }
    const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];
    const activeNodes = dag.filter((node) => Array.isArray(node?.pids) && node.pids.length > 0);
    const nodes = activeNodes.length ? activeNodes : dag;
    const found = new Set<GespLevelKey>();
    for (const node of nodes) {
        const lv = chapterGespLevel(node?.title || '');
        if (lv) found.add(lv);
    }
    if (!found.size) return { levels: [], badge: '' };
    const levels = gespFilterKeys.filter((key) => found.has(key));
    const nums = levels.filter((key) => key !== 'adv').map(Number);
    const hasAdv = found.has('adv');
    let numBadge = '';
    if (nums.length === 1) numBadge = `GESP ${nums[0]}级`;
    else if (nums.length > 1) numBadge = `GESP ${nums[0]}~${nums[nums.length - 1]}级`;
    let badge = numBadge;
    if (hasAdv) badge = badge ? `${badge} · 竞赛进阶` : '竞赛进阶';
    return { levels, badge };
}

export type ScratchStageKey = '1' | '2' | '3' | '4';

export const scratchStageKeys: ScratchStageKey[] = ['1', '2', '3', '4'];

export interface ScratchStageSpec {
    key: ScratchStageKey;
    title: string;
    shortTitle: string;
    subtitle: string;
    badges: string[];
    chapters: string[];
}

export const scratchStageSpecs: Record<ScratchStageKey, ScratchStageSpec> = {
    1: {
        key: '1',
        title: '第一阶段 · 启蒙入门',
        shortTitle: '启蒙入门',
        subtitle: '舞台、角色、事件与顺序交互，建立图形化编程直觉',
        badges: ['GESP 1级', 'CIE 1级'],
        chapters: ['界面造型与背景', '运动坐标与方向', '事件触发与顺序', '声音与外观特效'],
    },
    2: {
        key: '2',
        title: '第二阶段 · 逻辑基础',
        shortTitle: '逻辑基础',
        subtitle: '循环、条件分支、侦测交互、广播协作与画笔绘图',
        badges: ['GESP 2级', 'CIE 2级'],
        chapters: ['基础循环与嵌套', '条件分支与布尔逻辑', '碰撞侦测与交互', '消息广播与多角色', '画笔与图形绘制'],
    },
    3: {
        key: '3',
        title: '第三阶段 · 数据进阶',
        shortTitle: '数据进阶',
        subtitle: '变量、数学随机、克隆分身、字符串与列表操作',
        badges: ['GESP 3级', 'CIE 3级'],
        chapters: ['变量计分与状态', '数学与随机运算', '克隆机制与分身', '字符串拼接与处理', '列表存储与遍历'],
    },
    4: {
        key: '4',
        title: '第四阶段 · 算法与综合创作',
        shortTitle: '算法与综合创作',
        subtitle: '自制积木、递推枚举、排序去重与竞赛压轴实操',
        badges: ['GESP 4级', 'CIE 4级', 'CIE素养赛'],
        chapters: ['自制积木与模块化', '递推与规律模拟', '枚举与查找思维', '列表排序与去重', '综合创意游戏', '竞赛压轴实操'],
    },
};

export const scratchChapterStageMap: Record<string, ScratchStageKey> = {
    // 第一阶段 · 启蒙入门 (4)
    界面造型与背景: '1',
    运动坐标与方向: '1',
    事件触发与顺序: '1',
    声音与外观特效: '1',
    // 第二阶段 · 逻辑基础 (5)
    基础循环与嵌套: '2',
    条件分支与布尔逻辑: '2',
    碰撞侦测与交互: '2',
    消息广播与多角色: '2',
    画笔与图形绘制: '2',
    // 第三阶段 · 数据进阶 (5)
    变量计分与状态: '3',
    数学与随机运算: '3',
    克隆机制与分身: '3',
    字符串拼接与处理: '3',
    列表存储与遍历: '3',
    // 第四阶段 · 算法与综合创作 (6)
    自制积木与模块化: '4',
    递推与规律模拟: '4',
    枚举与查找思维: '4',
    列表排序与去重: '4',
    综合创意游戏: '4',
    竞赛压轴实操: '4',
};

const scratchStageNameToKey: Record<string, ScratchStageKey> = {
    启蒙入门: '1',
    逻辑基础: '2',
    数据进阶: '3',
    算法与综合创作: '4',
};

const scratchLevelCnToKey: Record<string, ScratchStageKey> = {
    一: '1',
    二: '2',
    三: '3',
    四: '4',
    1: '1',
    2: '2',
    3: '3',
    4: '4',
};

export function chapterScratchStage(title: string): ScratchStageKey | '' {
    const raw = String(title || '').trim();
    if (!raw) return '';
    if (scratchChapterStageMap[raw]) return scratchChapterStageMap[raw];
    const stripped = raw
        .replace(/^第[^章]+章\s*/, '')
        .replace(/^\d+[.、\s]+/, '')
        .trim();
    return scratchChapterStageMap[stripped] || '';
}

export function courseScratchSummary(tdoc: {
    title?: string,
    dtoj?: { direction?: string, kind?: string },
    dag?: Array<{ title?: string, pids?: any[] }>,
}): {
    stages: ScratchStageKey[],
    stageLabel: string,
    badge: string,
    badges: string[],
} {
    const title = String(tdoc?.title || '').trim();
    const gespMatch = title.match(/GESP(?:\s*Scratch)?\s*([一二三四1-4])级/i);
    if (gespMatch) {
        const key = scratchLevelCnToKey[gespMatch[1]];
        if (key) {
            const spec = scratchStageSpecs[key];
            return {
                stages: [key],
                stageLabel: spec.shortTitle,
                badge: `GESP ${key}级`,
                badges: [`GESP ${key}级`],
            };
        }
    }
    const cieMatch = title.match(/CIE(?:\s*Scratch)?\s*([一二三四1-4])级/i);
    if (cieMatch) {
        const key = scratchLevelCnToKey[cieMatch[1]];
        if (key) {
            const spec = scratchStageSpecs[key];
            return {
                stages: [key],
                stageLabel: spec.shortTitle,
                badge: `CIE ${key}级`,
                badges: [`CIE ${key}级`],
            };
        }
    }
    if (/素养赛/.test(title)) {
        return {
            stages: ['4'],
            stageLabel: scratchStageSpecs['4'].shortTitle,
            badge: 'CIE素养赛',
            badges: ['CIE素养赛'],
        };
    }
    const dag = Array.isArray(tdoc?.dag) ? tdoc.dag : [];
    const activeNodes = dag.filter((node) => Array.isArray(node?.pids) && node.pids.length > 0);
    const nodes = activeNodes.length ? activeNodes : dag;
    const found = new Set<ScratchStageKey>();
    for (const node of nodes) {
        const st = chapterScratchStage(node?.title || '');
        if (st) found.add(st);
    }
    if (!found.size) {
        const dirKey = scratchStageNameToKey[String(tdoc?.dtoj?.direction || '').trim()];
        if (dirKey) found.add(dirKey);
    }
    if (!found.size) return { stages: [], stageLabel: '', badge: '', badges: [] };
    const stages = scratchStageKeys.filter((key) => found.has(key));
    const badges: string[] = [];
    for (const key of stages) {
        for (const b of scratchStageSpecs[key].badges) {
            if (!badges.includes(b)) badges.push(b);
        }
    }
    if (stages.length === 1) {
        const spec = scratchStageSpecs[stages[0]];
        return {
            stages,
            stageLabel: spec.shortTitle,
            badge: spec.badges.join(' · '),
            badges,
        };
    }
    const first = scratchStageSpecs[stages[0]];
    const last = scratchStageSpecs[stages[stages.length - 1]];
    return {
        stages,
        stageLabel: `${first.shortTitle}~${last.shortTitle}`,
        badge: `第${first.key}~${last.key}阶段`,
        badges,
    };
}

export const luoguDifficultyLabels = ['入门', '普及−', '普及/提高−', '普及+/提高', '提高+/省选−', '省选/NOI−', 'NOI/NOI+/CTSC'] as const;
export const scratchDifficultyLabels = ['启蒙', '入门', '基础', '进阶', '挑战'] as const;

export interface DifficultyDisplay {
    value: number;
    label: string;
    tone: string;
    bg: string;
    fg: string;
    scale: 'luogu' | 'scratch';
}

const luoguDifficultyPalette: ReadonlyArray<{ bg: string, fg: string }> = [
    { bg: '#fe4c61', fg: '#1a1a1a' },
    { bg: '#f39c11', fg: '#1a1a1a' },
    { bg: '#ffc116', fg: '#1a1a1a' },
    { bg: '#52c41a', fg: '#1a1a1a' },
    { bg: '#3498db', fg: '#1a1a1a' },
    { bg: '#9d3dcf', fg: '#ffffff' },
    { bg: '#0e1d69', fg: '#ffffff' },
];

const scratchDifficultyPalette: ReadonlyArray<{ bg: string, fg: string }> = [
    { bg: '#d9f99d', fg: '#1a2e05' },
    { bg: '#bbf7d0', fg: '#052e16' },
    { bg: '#bae6fd', fg: '#082f49' },
    { bg: '#fed7aa', fg: '#431407' },
    { bg: '#e9d5ff', fg: '#3b0764' },
];

export function scratchDifficultyLabel(difficulty: unknown): string {
    const n = Number(difficulty);
    if (!Number.isInteger(n) || n < 1 || n > scratchDifficultyLabels.length) return '';
    return scratchDifficultyLabels[n - 1];
}

export function difficultyDisplay(difficulty: unknown, language: string = 'cpp'): DifficultyDisplay | null {
    const n = Number(difficulty);
    if (!Number.isInteger(n) || n < 1) return null;
    const lang = String(language || '').trim().toLowerCase();
    if (lang === 'scratch') {
        if (n > scratchDifficultyLabels.length) return null;
        const palette = scratchDifficultyPalette[n - 1];
        return {
            value: n,
            label: scratchDifficultyLabels[n - 1],
            tone: `sc-${n}`,
            bg: palette.bg,
            fg: palette.fg,
            scale: 'scratch',
        };
    }
    if (n > luoguDifficultyLabels.length) return null;
    const palette = luoguDifficultyPalette[n - 1];
    return {
        value: n,
        label: luoguDifficultyLabels[n - 1],
        tone: `lg-${n}`,
        bg: palette.bg,
        fg: palette.fg,
        scale: 'luogu',
    };
}

export type ExamBadge = {
    label: string;
    tone: string;
};

export const officialExamTags = ['CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI', 'IOI', 'APIO', 'CTSC', 'WC'] as const;

/**
 * 提取官方真题的考试来源徽章（纯函数）
 * @param tags 题目拥有的标签数组
 * @param hasGespLevel 是否已有 GESP 分级徽章（或包含 GESP 一~八级）
 * @returns 考试徽章列表，元素包含 label 和 tone
 */
export function officialExamBadges(tags: string[], hasGespLevel = false): ExamBadge[] {
    if (!Array.isArray(tags) || !tags.length) return [];
    if (hasGespLevel) return [];
    const cleanTags = tags.map((t) => String(t || '').trim()).filter(Boolean);
    if (cleanTags.some((t) => /^GESP[一二三四五六七八]级$/.test(t))) return [];

    const tagSet = new Set(cleanTags);

    // 1. 全国/国际顶尖赛事（最高级别，独立展示，不与下层方向标签混用）
    const topContests = ['IOI', 'NOI', 'APIO', 'CTSC', 'WC'];
    for (const contest of topContests) {
        if (tagSet.has(contest)) {
            return [{ label: contest, tone: 'noi' }];
        }
    }

    // 2. 省选（各省省队选拔赛）
    if (tagSet.has('省选')) {
        return [{ label: '省选', tone: 'provincial' }];
    }

    // 3. NOIP（全国青少年信息学奥林匹克联赛）
    // 若同时包含 CSP-S 或 CSP-J，代表 NOIP 提高组 / NOIP 普及组真题，最多保留 2 个徽章（NOIP + 组别）
    if (tagSet.has('NOIP')) {
        const badges: ExamBadge[] = [{ label: 'NOIP', tone: 'noip' }];
        if (tagSet.has('CSP-S')) {
            badges.push({ label: 'CSP-S', tone: 'csp-s' });
        } else if (tagSet.has('CSP-J')) {
            badges.push({ label: 'CSP-J', tone: 'csp-j' });
        }
        return badges;
    }

    // 4. CSP-S / CSP-J（官方复赛真题）
    if (tagSet.has('CSP-S')) {
        return [{ label: 'CSP-S', tone: 'csp-s' }];
    }
    if (tagSet.has('CSP-J')) {
        return [{ label: 'CSP-J', tone: 'csp-j' }];
    }

    return [];
}

export type OfficialExamKey = 'GESP' | 'CSP-J' | 'CSP-S' | 'NOIP' | '省选' | 'NOI' | 'CIE_CONTEST' | 'CIE';

export interface ChapterHotspotRow {
    key: string;
    label: string;
    count: number;
    flames: number;
    tone: string;
}

export const hotspotIdentityOrder: readonly OfficialExamKey[] = [
    'GESP', 'CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI', 'CIE_CONTEST', 'CIE',
];

export const hotspotToneByKey: Record<OfficialExamKey, string> = {
    GESP: 'gesp',
    'CSP-J': 'csp-j',
    'CSP-S': 'csp-s',
    NOIP: 'noip',
    省选: 'provincial',
    NOI: 'noi',
    CIE_CONTEST: 'cie-contest',
    CIE: 'cie',
};

export const hotspotLabelByKey: Record<OfficialExamKey, string> = {
    GESP: 'GESP热点',
    'CSP-J': 'CSP-J热点',
    'CSP-S': 'CSP-S热点',
    NOIP: 'NOIP热点',
    省选: '省选热点',
    NOI: 'NOI热点',
    CIE_CONTEST: 'CIE素养赛热点',
    CIE: 'CIE等考热点',
};

/**
 * 单题归类纯函数：确保每道「官方真题」只计入 1 个主考试身份、严禁重复计数
 */
export function classifyOfficialExamKey(tags: string[]): OfficialExamKey | '' {
    if (!Array.isArray(tags) || !tags.length) return '';
    const cleanTags = tags.map((t) => String(t || '').trim()).filter(Boolean);
    if (!cleanTags.length) return '';

    // 若含 GESP 或 /^GESP[一二三四五六七八]级$/ → 'GESP'
    if (cleanTags.some((t) => t === 'GESP' || t.includes('GESP') || /^GESP[一二三四五六七八]级$/.test(t))) {
        return 'GESP';
    }

    const tagSet = new Set(cleanTags);

    // 否则若含 NOI / IOI / APIO / CTSC / WC → 'NOI'
    const topContests = ['NOI', 'IOI', 'APIO', 'CTSC', 'WC'];
    for (const contest of topContests) {
        if (tagSet.has(contest)) return 'NOI';
    }

    // 否则若含 省选 → '省选'
    if (tagSet.has('省选')) return '省选';

    // 否则若含 NOIP → 'NOIP'（避免 NOIP 普及/提高组同时计入 CSP-J/S 和 NOIP 造成双倍计数）
    if (tagSet.has('NOIP')) return 'NOIP';

    // 否则若含 CSP-J → 'CSP-J'
    if (tagSet.has('CSP-J')) return 'CSP-J';

    // 否则若含 CSP-S → 'CSP-S'
    if (tagSet.has('CSP-S')) return 'CSP-S';

    // 否则若含 CIE全国素养赛 或 同时含 CIE 与 (素养赛/初赛/复赛) → 'CIE_CONTEST'
    const hasCie = cleanTags.some((t) => /(?:^|[^A-Za-z])CIE(?:[^A-Za-z]|$)/i.test(t));
    if (hasCie) {
        if (cleanTags.some((t) => t.includes('CIE全国素养赛') || /素养赛|初赛|复赛/.test(t))) {
            return 'CIE_CONTEST';
        }
        return 'CIE';
    }

    return '';
}

/**
 * 数量转 1~5 颗火苗
 * - count <= 0 返回 0
 * - GESP（跨度 1~11 题）：1 -> 1、2~3 -> 2、4~5 -> 3、6~7 -> 4、>= 8 -> 5
 * - 其他竞赛（跨度 1~6 题）：Math.min(5, count)（1 -> 1, 2 -> 2, 3 -> 3, 4 -> 4, >= 5 -> 5）
 */
export function hotspotFlameCount(key: string, count: number): number {
    if (!count || count <= 0) return 0;
    const n = Math.floor(count);
    if (key === 'GESP') {
        if (n <= 0) return 0;
        if (n === 1) return 1;
        if (n <= 3) return 2;
        if (n <= 5) return 3;
        if (n <= 7) return 4;
        return 5;
    }
    return Math.min(5, Math.max(1, n));
}

/**
 * 聚合章节热点纯函数：多重身份分行展示，无真题返回空数组 []
 */
export function buildChapterHotspots(counts: Record<string, number>): ChapterHotspotRow[] {
    if (!counts) return [];
    const rows: ChapterHotspotRow[] = [];
    for (const key of hotspotIdentityOrder) {
        const count = counts[key] || 0;
        if (count > 0) {
            rows.push({
                key,
                label: hotspotLabelByKey[key] || `${key}热点`,
                count,
                flames: hotspotFlameCount(key, count),
                tone: hotspotToneByKey[key] || 'gesp',
            });
        }
    }
    return rows;
}

export type Gesp1TheoryTopicId = 'computer' | 'syntax' | 'types' | 'operators' | 'conditions' | 'loops' | 'patterns' | 'numbers';

export const gesp1TheoryTopics: Array<{ id: Gesp1TheoryTopicId, name: string, description: string }> = [
    { id: 'computer', name: '计算机基础与开发环境', description: '计算机组成、输入输出设备、操作系统、IDE 与调试' },
    { id: 'syntax', name: 'C++语法与变量', description: '变量、标识符、关键字、声明与程序书写' },
    { id: 'types', name: '数据类型与输入输出', description: '整型与浮点型、类型转换、cin/cout 与 printf/scanf' },
    { id: 'operators', name: '运算符与表达式', description: '算术、取模、自增、赋值、逻辑与表达式求值' },
    { id: 'conditions', name: '条件判断与分支', description: '关系比较、if/else、条件表达式与多条件判断' },
    { id: 'loops', name: '循环结构与程序跟踪', description: 'for/while、循环边界、break/continue 与执行顺序' },
    { id: 'patterns', name: '循环应用与基础程序模式', description: '求和、计数、交换、最值、阶乘与简单数列' },
    { id: 'numbers', name: '数字处理与整除', description: '数位拆分、因数、倍数、回文、素数与周期计算' },
];

export const gesp1TheoryPaperNames: Record<string, string> = {
    ait588224: '2025年3月认证',
    GESP2025610: '2025年6月认证',
    GESP12509: '2025年9月认证',
    GESP12512: '2025年12月认证',
    aitbd1772: '2026年3月认证',
    ait7a1fd2: '2026年6月认证',
    ait63cbcb: '2026年9月认证',
    aitcb7063: '2024年9月认证',
    ait3b5137: '2024年12月认证',
    H262: '模拟卷（十六）',
};

type Gesp1TheoryQuestion = { topic: Gesp1TheoryTopicId, title: string };

// 每份试卷按题号顺序列出 15 道单选和 10 道判断。所有题目只归入一个主考点。
export const gesp1TheoryQuestionInventory: Record<string, Gesp1TheoryQuestion[]> = {
    GESP2025610: [
        { topic: 'computer', title: '传感器与输入设备' },
        { topic: 'computer', title: 'IDE断点调试' },
        { topic: 'syntax', title: '标识符大小写' },
        { topic: 'syntax', title: '合法变量名' },
        { topic: 'operators', title: '算术运算优先级' },
        { topic: 'patterns', title: '用算术运算交换变量' },
        { topic: 'operators', title: '自增与复合赋值' },
        { topic: 'operators', title: '自增表达式的合法性' },
        { topic: 'types', title: 'printf格式占位符' },
        { topic: 'numbers', title: '星期与日期周期计算' },
        { topic: 'loops', title: 'continue与break执行顺序' },
        { topic: 'numbers', title: '枚举整数因数' },
        { topic: 'loops', title: 'continue、break与累加' },
        { topic: 'types', title: '浮点数自增' },
        { topic: 'numbers', title: '三位数数位拆分' },
        { topic: 'computer', title: '智能设备与操作系统' },
        { topic: 'operators', title: '逻辑非运算' },
        { topic: 'loops', title: 'continue与break对循环的影响' },
        { topic: 'loops', title: '删除continue后的循环输出' },
        { topic: 'loops', title: 'for循环边界与步长' },
        { topic: 'loops', title: 'while循环中的语句顺序' },
        { topic: 'patterns', title: '循环计数与累加' },
        { topic: 'types', title: 'int与浮点数混合运算' },
        { topic: 'syntax', title: '关键字能否作为变量名' },
        { topic: 'operators', title: '连续比较表达式求值' },
    ],
    GESP12509: [
        { topic: 'computer', title: '大模型基础概念' },
        { topic: 'loops', title: '偶数求和的循环结构' },
        { topic: 'syntax', title: '变量命名规则' },
        { topic: 'operators', title: '赋值表达式与输出' },
        { topic: 'operators', title: '算术运算顺序' },
        { topic: 'types', title: 'scanf连续读取输入' },
        { topic: 'numbers', title: '月份周期计算' },
        { topic: 'loops', title: 'for循环代码跟踪' },
        { topic: 'loops', title: '负数循环边界' },
        { topic: 'loops', title: 'break跳出位置' },
        { topic: 'numbers', title: '整数反转循环条件' },
        { topic: 'patterns', title: '交换变量的方法' },
        { topic: 'numbers', title: '按位提取数字' },
        { topic: 'loops', title: 'while循环执行次数' },
        { topic: 'conditions', title: '一组输入的最大值与最小值' },
        { topic: 'computer', title: 'IDE中调试代码' },
        { topic: 'operators', title: '取模运算的操作数类型' },
        { topic: 'loops', title: 'break对循环结果的影响' },
        { topic: 'loops', title: 'for循环求和' },
        { topic: 'loops', title: '循环起点与累计结果' },
        { topic: 'loops', title: '循环终止条件' },
        { topic: 'patterns', title: 'while循环求和' },
        { topic: 'types', title: 'int与double表达式' },
        { topic: 'loops', title: '无限循环判断' },
        { topic: 'patterns', title: '斐波那契数列' },
    ],
    GESP12512: [
        { topic: 'computer', title: '计算机系统中的处理器' },
        { topic: 'syntax', title: '非法字符与编译错误' },
        { topic: 'syntax', title: '变量基础规则' },
        { topic: 'operators', title: '逗号表达式与自增' },
        { topic: 'operators', title: '算术运算与取模' },
        { topic: 'operators', title: '变量赋值与代码跟踪' },
        { topic: 'types', title: 'scanf输入与格式化输出' },
        { topic: 'numbers', title: '周期序列按位取数' },
        { topic: 'loops', title: '循环输出跟踪' },
        { topic: 'loops', title: 'for步长与continue' },
        { topic: 'loops', title: 'continue对循环执行的影响' },
        { topic: 'numbers', title: '辗转相减与最大公因数' },
        { topic: 'numbers', title: '数字特征与整除判断' },
        { topic: 'numbers', title: '奇因数求和与倍数判断' },
        { topic: 'numbers', title: '四位数拆分与枚举' },
        { topic: 'computer', title: '操作系统的作用' },
        { topic: 'operators', title: '取模表达式等价判断' },
        { topic: 'loops', title: 'break对循环结果的影响' },
        { topic: 'loops', title: 'for循环起止边界' },
        { topic: 'loops', title: '循环执行次数与死循环' },
        { topic: 'numbers', title: '回文数判断' },
        { topic: 'loops', title: '循环范围与累计结果' },
        { topic: 'types', title: 'printf浮点数精度' },
        { topic: 'types', title: '条件表达式的类型转换' },
        { topic: 'syntax', title: '关键字与标识符' },
    ],
    aitbd1772: [
        { topic: 'computer', title: '输入设备辨析' },
        { topic: 'computer', title: '文件重命名操作' },
        { topic: 'types', title: 'double类型声明' },
        { topic: 'operators', title: '算术表达式取模' },
        { topic: 'operators', title: '复合赋值与输出' },
        { topic: 'operators', title: '变量赋值结果' },
        { topic: 'conditions', title: '输入数据与条件判断' },
        { topic: 'loops', title: 'for循环次数与计数' },
        { topic: 'patterns', title: '正负交替数列求和' },
        { topic: 'loops', title: 'continue与break程序跟踪' },
        { topic: 'numbers', title: '数位和' },
        { topic: 'numbers', title: '奇数数位计数' },
        { topic: 'numbers', title: '拼接整数与整除判断' },
        { topic: 'numbers', title: '高低位数值拆分' },
        { topic: 'numbers', title: '奇数位与偶数位数位和' },
        { topic: 'computer', title: '操作系统与智能手表' },
        { topic: 'operators', title: '整数表达式取模' },
        { topic: 'loops', title: 'break退出条件' },
        { topic: 'patterns', title: '循环累加到N' },
        { topic: 'loops', title: 'while循环与无限执行' },
        { topic: 'numbers', title: '对称数判断' },
        { topic: 'operators', title: '一元负号与表达式结果' },
        { topic: 'types', title: 'printf格式与浮点实参' },
        { topic: 'patterns', title: '循环计数与结果' },
        { topic: 'types', title: 'printf宽度与左对齐' },
    ],
    ait7a1fd2: [
        { topic: 'computer', title: '传感器与输入设备' },
        { topic: 'computer', title: 'IDE代码编辑操作' },
        { topic: 'types', title: 'float与混合运算' },
        { topic: 'operators', title: '负数与取模表达式' },
        { topic: 'operators', title: '变量赋值与输出' },
        { topic: 'types', title: '输入日期与格式解析' },
        { topic: 'conditions', title: '条件分支判断' },
        { topic: 'loops', title: 'for循环与计数' },
        { topic: 'loops', title: '循环内取模与变量变化' },
        { topic: 'loops', title: 'continue控制循环' },
        { topic: 'conditions', title: '条件判断与代码结果' },
        { topic: 'loops', title: '循环变量与累计结果' },
        { topic: 'numbers', title: '四位数数位拆分' },
        { topic: 'numbers', title: '秒针周期位置计算' },
        { topic: 'numbers', title: '素数判断' },
        { topic: 'computer', title: '操作系统与AI眼镜' },
        { topic: 'numbers', title: '十位数提取等价式' },
        { topic: 'loops', title: 'for循环与条件中断' },
        { topic: 'patterns', title: '阶乘累积' },
        { topic: 'numbers', title: '输出整数各位数字' },
        { topic: 'types', title: 'printf换行输出' },
        { topic: 'operators', title: '浮点数与取模运算限制' },
        { topic: 'patterns', title: '循环累计乘积' },
        { topic: 'operators', title: '逻辑表达式与整除' },
        { topic: 'loops', title: 'continue对循环的影响' },
    ],
    ait63cbcb: [
        { topic: 'computer', title: 'IDE功能与调试' },
        { topic: 'computer', title: '计算机代际划分依据' },
        { topic: 'operators', title: '负数算术表达式' },
        { topic: 'operators', title: '负数取模等价式' },
        { topic: 'types', title: 'printf格式输出' },
        { topic: 'operators', title: '变量赋值与结果跟踪' },
        { topic: 'operators', title: '自增与复合赋值优先级' },
        { topic: 'loops', title: 'for循环计数' },
        { topic: 'loops', title: '循环计数与变量变化' },
        { topic: 'loops', title: 'break与continue执行顺序' },
        { topic: 'loops', title: '循环条件与累计' },
        { topic: 'patterns', title: '倒序输出整数序列' },
        { topic: 'loops', title: 'while循环边界' },
        { topic: 'numbers', title: '从右侧提取第M位' },
        { topic: 'conditions', title: '鸡兔同笼条件计算' },
        { topic: 'types', title: 'cin/scanf与输入设备' },
        { topic: 'numbers', title: '百位数位提取' },
        { topic: 'loops', title: 'continue与循环条件' },
        { topic: 'conditions', title: 'if分支条件比较' },
        { topic: 'patterns', title: '1到N求和' },
        { topic: 'operators', title: '负数取模结果' },
        { topic: 'types', title: '浮点数与整型输出' },
        { topic: 'syntax', title: '全下划线变量命名' },
        { topic: 'types', title: '整型取模与double赋值' },
        { topic: 'loops', title: 'continue与break程序跟踪' },
    ],
    H262: [
        { topic: 'computer', title: '输入设备辨析' },
        { topic: 'computer', title: '文件重命名操作' },
        { topic: 'types', title: 'double类型声明' },
        { topic: 'operators', title: '算术表达式取模' },
        { topic: 'operators', title: '复合赋值与输出' },
        { topic: 'operators', title: '变量赋值结果' },
        { topic: 'conditions', title: '输入数据与条件判断' },
        { topic: 'loops', title: 'for循环次数与计数' },
        { topic: 'patterns', title: '正负交替数列求和' },
        { topic: 'loops', title: 'continue与break程序跟踪' },
        { topic: 'numbers', title: '数位和' },
        { topic: 'numbers', title: '奇数数位计数' },
        { topic: 'numbers', title: '拼接整数与整除判断' },
        { topic: 'numbers', title: '高低位数值拆分' },
        { topic: 'numbers', title: '奇数位与偶数位数位和' },
        { topic: 'computer', title: '操作系统与智能手表' },
        { topic: 'operators', title: '整数表达式取模' },
        { topic: 'loops', title: 'break退出条件' },
        { topic: 'patterns', title: '循环累加到N' },
        { topic: 'loops', title: 'while循环与无限执行' },
        { topic: 'numbers', title: '对称数判断' },
        { topic: 'operators', title: '一元负号与表达式结果' },
        { topic: 'types', title: 'printf格式与浮点实参' },
        { topic: 'patterns', title: '循环计数与结果' },
        { topic: 'types', title: 'printf宽度与左对齐' },
    ],
    ait588224: [
        { topic: 'computer', title: '人工智能与科技应用' },
        { topic: 'computer', title: '集成开发环境的功能' },
        { topic: 'syntax', title: 'Python字符串引号' },
        { topic: 'operators', title: '整除与取模表达式' },
        { topic: 'operators', title: '整除取模混合运算' },
        { topic: 'types', title: '格式化字符串输出' },
        { topic: 'types', title: 'input输入与字符串拼接' },
        { topic: 'types', title: 'input与print函数' },
        { topic: 'conditions', title: '逻辑条件与整除判断' },
        { topic: 'patterns', title: '循环区间求和' },
        { topic: 'loops', title: 'continue对循环输出的影响' },
        { topic: 'loops', title: 'continue与break程序跟踪' },
        { topic: 'loops', title: '循环步长与海龟朝向' },
        { topic: 'loops', title: '循环绘制正多边形' },
        { topic: 'patterns', title: '循环绘图与画笔控制' },
        { topic: 'computer', title: '高级语言与机器指令' },
        { topic: 'operators', title: '乘方与整除表达式' },
        { topic: 'types', title: '字符串重复与输出' },
        { topic: 'loops', title: 'if与continue执行顺序' },
        { topic: 'syntax', title: '下划线标识符规则' },
        { topic: 'loops', title: 'range边界与循环次数' },
        { topic: 'operators', title: '乘方与乘法表达式' },
        { topic: 'syntax', title: '变量名中的非法字符' },
        { topic: 'loops', title: '海龟转向与循环跟踪' },
        { topic: 'loops', title: '循环绘制同心多边形' },
    ],
    ait3b5137: [
        { topic: 'computer', title: '人工智能研究方向' },
        { topic: 'computer', title: '操作系统辨析' },
        { topic: 'syntax', title: 'C++程序语句辨析' },
        { topic: 'operators', title: '算术与逻辑运算优先级' },
        { topic: 'operators', title: '整除与取模混合运算' },
        { topic: 'types', title: 'cout输出与格式化文本' },
        { topic: 'numbers', title: '星期与日期周期计算' },
        { topic: 'loops', title: '循环代码执行结果' },
        { topic: 'loops', title: '循环变量与程序跟踪' },
        { topic: 'loops', title: '循环条件与累计结果' },
        { topic: 'conditions', title: '偶数与整除条件判断' },
        { topic: 'loops', title: '循环语句执行顺序' },
        { topic: 'patterns', title: '循环变量与正方形周长' },
        { topic: 'operators', title: '关系表达式与整数运算' },
        { topic: 'numbers', title: '逐位递增数判断' },
        { topic: 'computer', title: '文件复制操作' },
        { topic: 'operators', title: '除法与取模运算' },
        { topic: 'types', title: 'cin输入与cout输出' },
        { topic: 'loops', title: '循环输出结果判断' },
        { topic: 'loops', title: '循环执行次数判断' },
        { topic: 'loops', title: '循环标记行执行次数' },
        { topic: 'operators', title: '逗号表达式求值' },
        { topic: 'syntax', title: 'C++合法变量名' },
        { topic: 'types', title: '浮点输入与关系表达式' },
        { topic: 'loops', title: 'break与continue执行顺序' },
    ],
    aitcb7063: [
        { topic: 'computer', title: '计算机存储器发展' },
        { topic: 'computer', title: '程序调试手段' },
        { topic: 'syntax', title: 'C++表达式辨析' },
        { topic: 'operators', title: '算术运算优先级' },
        { topic: 'operators', title: '整除与取模混合运算' },
        { topic: 'types', title: 'printf格式化输出' },
        { topic: 'types', title: '连续输入与输出' },
        { topic: 'loops', title: '循环代码执行结果' },
        { topic: 'loops', title: '循环变量与程序跟踪' },
        { topic: 'loops', title: '循环条件与累计结果' },
        { topic: 'types', title: '表达式输入与数据读取' },
        { topic: 'loops', title: '循环执行结果分析' },
        { topic: 'numbers', title: '整数位数统计' },
        { topic: 'numbers', title: '提取百位并累计求和' },
        { topic: 'numbers', title: '相邻整数乘积判断' },
        { topic: 'computer', title: '高级语言与面向对象' },
        { topic: 'operators', title: '除法与取模运算' },
        { topic: 'types', title: 'scanf输入数据范围' },
        { topic: 'loops', title: '循环累计结果跟踪' },
        { topic: 'operators', title: '自增与逗号表达式' },
        { topic: 'loops', title: '循环终值与最后一次输出' },
        { topic: 'conditions', title: 'break与if条件配合' },
        { topic: 'syntax', title: '变量名中的非法字符' },
        { topic: 'types', title: '不同数据类型的比较' },
        { topic: 'conditions', title: '连续关系表达式求值' },
    ],
};

// 键是训练 id。表外的训练不写方向、不写类型，章节用「讲义待补充」。
export const courseTable: Record<string, { direction: string, kind: string, notes: Record<number, string> }> = {
    a10000000000000000000001: {
        direction: 'CSP-J',
        kind: '基础入门',
        notes: {
            1: '先写清输入有几个数、输出要什么。拿最小的一组数在纸上算一遍，再写代码。',
            2: '循环从哪开始、到哪结束，先标在旁边。起点和终点各拿一个例子试一次。',
        },
    },
    a10000000000000000000002: {
        direction: 'CSP-S',
        kind: '算法专题',
        notes: {
            1: '用一句话写下这一步必须记住的信息。记不住的内容不要放进状态。',
            2: '转移只写从哪来、代价是多少。先保证答案对，再想能不能少算几次。',
        },
    },
    a10000000000000000000003: {
        direction: 'NOIP',
        kind: '真题训练',
        notes: {
            1: '先做自己会的那一题。样例和自己编的一组数据都对上，再换下一题。',
        },
    },
    a10000000000000000000004: {
        direction: 'GESP',
        kind: '集训',
        notes: {
            1: '这一节只练一个新知识点。写完后用自己的话讲一遍，讲不清就回到定义。',
        },
    },
    a10000000000000000000005: {
        direction: '省选',
        kind: '日常',
        notes: {
            1: '今天只改一处：读题、边界或复杂度。改完记下改的是哪一处。',
        },
    },
};

export function courseMark(id: string) {
    const row = courseTable[id];
    if (!row) return { direction: '', kind: '' };
    return {
        direction: directions.includes(row.direction) ? row.direction : '',
        kind: courseKinds.includes(row.kind) ? row.kind : '',
    };
}

type MarkDoc = { docId: { toHexString(): string }, dtoj?: { direction?: string, kind?: string, notes?: Record<string, string> } };

export function markOf(tdoc: MarkDoc) {
    if (tdoc.dtoj) {
        return {
            direction: (tdoc.dtoj.direction || '').trim(),
            kind: (tdoc.dtoj.kind || '').trim(),
        };
    }
    return courseMark(tdoc.docId.toHexString());
}

/** 与训练列表 tally 一致：未配置或不在词表里的方向归入「其他」。 */
export function directionBucket(raw: string, vocabDirections: string[], fallback = '其他') {
    const d = (raw || '').trim();
    if (!d || d === fallback) return fallback;
    const known = vocabDirections.filter((name) => name !== fallback);
    if (known.includes(d)) return d;
    return fallback;
}

function tagBucket(raw: string, vocabulary: string[], fallback: string) {
    const value = (raw || '').trim();
    if (!value || value === fallback) return fallback;
    const known = vocabulary.filter((name) => name !== fallback);
    return known.includes(value) ? value : fallback;
}

export function listed(
    tdoc: MarkDoc, direction: string, kind: string, vocabDirections: string[] = directions,
    fallback = '其他', vocabKinds?: string[], kindFallback = '',
) {
    const mark = markOf(tdoc);
    const bucket = directionBucket(mark.direction, vocabDirections, fallback);
    let byDirection = true;
    if (direction === fallback) byDirection = bucket === fallback;
    else if (direction) byDirection = bucket === direction;
    const kindBucket = vocabKinds ? tagBucket(mark.kind, vocabKinds, kindFallback) : mark.kind;
    const byKind = kind ? kindBucket === kind : true;
    return byDirection && byKind;
}

export function chapterNote(id: string, index: number) {
    const text = courseTable[id]?.notes?.[index];
    if (typeof text === 'string' && text.trim()) return text.trim();
    return missingNote;
}

export function noteOf(tdoc: MarkDoc, nodeId: number, index: number) {
    if (tdoc.dtoj) {
        const notes = tdoc.dtoj.notes || {};
        const text = notes[String(nodeId)];
        if (typeof text === 'string' && text.trim()) return text.trim();
        return missingNote;
    }
    return chapterNote(tdoc.docId.toHexString(), index);
}
