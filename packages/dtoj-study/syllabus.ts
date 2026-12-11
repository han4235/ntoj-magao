import {
    chapterGespLevel,
    chapterGespLevelMap,
    gesp1TheoryTopics,
    gespHotspotChapterSet,
    gespLevelCnMap,
    gespLevelLabel,
    gespShortLabel,
    isGespHotspotChapter,
    scratchDifficultyLabel,
    scratchDifficultyLabels,
    scratchStageSpecs,
    type ScratchStageKey,
} from '../dtoj-training/data';
import { familyRelation, tagFamily } from '../dtoj-ui/problemTag';
import {
    CHAPTER_STATUS_META,
    DIFFICULTY_LABELS,
    ERROR_REASON_MAP,
    EXAM_LEVEL_OPTIONS,
    MISTAKE_KIND_LABELS,
    STUDY_LANGUAGE_LABELS,
    difficultyLabel,
    tagFamilyLabel,
} from './types';
import type {
    ChapterMasteryStatus,
    ChapterSizeTier,
    DifficultyLadderRow,
    ErrorReasonKey,
    ExamScope,
    ExamTrack,
    GrowthTrendPoint,
    MistakeKind,
    StudyAnalyticsView,
    StudyLanguage,
    StudyMistakeDoc,
    SyllabusChapterRow,
    SyllabusChapterSpec,
    TrainingDirectionCard,
    TrainingDirectionProblem,
    WeeklyQuotaConfig,
    WeeklyQuotaProgress,
} from './types';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const UTC8_OFFSET_MS = 8 * 3_600_000;
const MAX_SYLLABUS_CHAPTERS = 24;
const MAX_DIRECTION_CARDS = 3;
const MAX_DIRECTION_PROBLEMS = 1;

const VALID_LANGUAGES = new Set<StudyLanguage>(['cpp', 'python', 'scratch']);
const VALID_TRACKS = new Set<ExamTrack>(['GESP', 'CSP-J', 'CSP-S', 'NOIP', 'CIE', 'CUSTOM']);
const VALID_SCOPES = new Set<ExamScope>(['both', 'code', 'theory']);
const HEX_OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const DATE_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const GESP_TAG_RE = /^GESP\s*([一二三四五六七八1-8])级$/i;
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
const GESP_LEVEL_ORDER = ['1', '2', '3', '4', '5', '6', '7', '8', 'adv'];

/** data.ts 中阶段 B 迁移过渡期旧章节别名，生成官方考纲时排除以避免重复 */
const LEGACY_CHAPTER_ALIASES = new Set<string>([
    '顺序与输入输出',
    '分支结构',
    '单层循环',
    '一维数组',
    '字符与字符串',
    '简单模拟',
    '暴力枚举',
    '同余与逆元',
    '线性DP',
    '单源最短路',
    '权值线段树与扫描线',
    '二分图染色与匹配',
]);

/** Python GESP 语法/容器类章节名适配 */
const PYTHON_GESP_RENAME: Record<string, string> = {
    格式化输入输出: '输入输出与格式化',
    数组遍历与统计: '列表遍历与统计',
    二维数组: '二维列表与矩阵',
    结构体: '字典与自定义结构',
    指针与引用: '列表与引用语义',
    文件操作: '文件读写',
    结构体排序: '自定义排序与key函数',
    STL容器: 'Python常用容器',
};

/** Python GESP 1 级海龟绘图标准考纲章节（按教学顺序紧随原 6 个基础语法章之后） */
export const PYTHON_GESP1_TURTLE_CHAPTERS: readonly string[] = [
    '认识小海龟：前进与转向',
    '抬笔落笔与坐标定位',
    '画笔颜色、粗细与填色',
    '圆形、弧线与简单组合画',
    '循环画正多边形与五角星',
];

const PYTHON_GESP1_TURTLE_CHAPTER_SET = new Set<string>(PYTHON_GESP1_TURTLE_CHAPTERS);

/** 判断章节标题是否为 Python GESP 1 级官方海龟绘图章节 */
export function isPythonGesp1TurtleChapter(title: string): boolean {
    const cleaned = stripChapterPrefix(title) || String(title || '').trim();
    return PYTHON_GESP1_TURTLE_CHAPTER_SET.has(cleaned);
}

/** 精排章节语义表（覆盖 GESP 1~8 级高频核心章节，避免同族章节误判） */
const CHAPTER_SEMANTICS: Record<string, { tagFamilies: string[]; keywords: string[] }> = {
    // GESP 1
    变量与算术运算: { tagFamilies: ['basic'], keywords: ['变量与算术运算', '变量', '算术', '顺序结构', '运算符', '数据类型'] },
    格式化输入输出: { tagFamilies: ['basic'], keywords: ['格式化输入输出', '格式化输出', '输入输出', 'printf', 'scanf'] },
    输入输出与格式化: { tagFamilies: ['basic'], keywords: ['输入输出与格式化', '格式化输出', '输入输出', 'print', 'input'] },
    基础条件判断: { tagFamilies: ['basic'], keywords: ['基础条件判断', '分支结构', '条件判断', '选择结构', 'if'] },
    多分支与复合条件: { tagFamilies: ['basic'], keywords: ['多分支与复合条件', '多分支', 'switch', '复合条件', '逻辑运算'] },
    循环累加与最值: { tagFamilies: ['basic'], keywords: ['循环累加与最值', '单层循环', '循环结构', '累加', '最值'] },
    循环控制与规律: { tagFamilies: ['basic', 'enumerate'], keywords: ['循环控制与规律', '循环控制', 'break', 'continue', '找规律'] },
    // GESP 1 Python 海龟绘图（仅归属 Python GESP 1 级）
    '认识小海龟：前进与转向': {
        tagFamilies: ['basic'],
        keywords: ['认识小海龟：前进与转向', 'turtle', '海龟', '海龟绘图', 'Turtle指令与图形绘制', '前进', '后退', '转向', 'forward', 'backward', 'left', 'right', 'setheading', 'seth'],
    },
    抬笔落笔与坐标定位: {
        tagFamilies: ['basic'],
        keywords: ['抬笔落笔与坐标定位', 'turtle', '海龟', '海龟绘图', 'Turtle指令与图形绘制', '抬笔', '落笔', 'penup', 'pendown', 'goto', 'setpos', 'home', '坐标'],
    },
    '画笔颜色、粗细与填色': {
        tagFamilies: ['basic'],
        keywords: ['画笔颜色、粗细与填色', 'turtle', '海龟', '海龟绘图', 'Turtle指令与图形绘制', '画笔颜色', 'pencolor', 'fillcolor', 'color', 'pensize', 'width', '粗细', '填色', 'begin_fill', 'end_fill'],
    },
    '圆形、弧线与简单组合画': {
        tagFamilies: ['basic', 'enumerate'],
        keywords: ['圆形、弧线与简单组合画', 'turtle', '海龟', '海龟绘图', 'Turtle指令与图形绘制', 'circle', 'dot', '圆形', '画圆', '弧线', '组合画'],
    },
    循环画正多边形与五角星: {
        tagFamilies: ['basic', 'enumerate'],
        keywords: ['循环画正多边形与五角星', 'turtle', '海龟', '海龟绘图', 'Turtle指令与图形绘制', '正多边形', '多边形', '五角星', '循环画', '外角'],
    },
    // GESP 2
    嵌套循环: { tagFamilies: ['basic'], keywords: ['嵌套循环', '多重循环', '二重循环'] },
    图形输出: { tagFamilies: ['basic', 'enumerate'], keywords: ['图形输出', '打印图形', '图案', '字符画'] },
    数位拆解: { tagFamilies: ['math', 'basic'], keywords: ['数位拆解', '数位拆分', '数位', '各位数字', '回文数', '水仙花'] },
    数学库函数: { tagFamilies: ['math', 'basic'], keywords: ['数学库函数', 'cmath', 'math', 'sqrt', 'pow', '数学函数'] },
    // GESP 3
    字符与ASCII: { tagFamilies: ['string', 'basic'], keywords: ['字符与ASCII', 'ascii', '字符', '大小写转换'] },
    数组遍历与统计: { tagFamilies: ['array'], keywords: ['数组遍历与统计', '一维数组', '数组遍历', '数组统计', '数组'] },
    列表遍历与统计: { tagFamilies: ['array'], keywords: ['列表遍历与统计', '数组遍历与统计', '列表', '一维数组', '数组'] },
    桶标记与去重: { tagFamilies: ['array'], keywords: ['桶标记与去重', '桶标记', '去重', '计数数组', '桶'] },
    字符串处理与模拟: { tagFamilies: ['string', 'enumerate'], keywords: ['字符串处理与模拟', '字符与字符串', '字符串', 'string'] },
    回文与子串处理: { tagFamilies: ['string'], keywords: ['回文与子串处理', '回文串', '回文', '子串'] },
    进制转换: { tagFamilies: ['math', 'basic'], keywords: ['进制转换', '进制', '二进制', '八进制', '十六进制'] },
    位运算: { tagFamilies: ['technique'], keywords: ['位运算', '按位', '异或', 'lowbit'] },
    过程模拟: { tagFamilies: ['enumerate'], keywords: ['过程模拟', '简单模拟', '模拟'] },
    规则与计分模拟: { tagFamilies: ['enumerate'], keywords: ['规则与计分模拟', '计分', '规则模拟', '模拟'] },
    日期与周期模拟: { tagFamilies: ['enumerate', 'math'], keywords: ['日期与周期模拟', '日期', '闰年', '星期', '周期'] },
    单重与多重枚举: { tagFamilies: ['enumerate'], keywords: ['单重与多重枚举', '暴力枚举', '枚举', '暴力'] },
    // GESP 4
    二维数组: { tagFamilies: ['array'], keywords: ['二维数组', '矩阵'] },
    二维列表与矩阵: { tagFamilies: ['array'], keywords: ['二维列表与矩阵', '二维数组', '矩阵', '列表'] },
    函数与作用域: { tagFamilies: ['function'], keywords: ['函数与作用域', '函数', '作用域'] },
    结构体: { tagFamilies: ['basic', 'ds'], keywords: ['结构体', 'struct'] },
    字典与自定义结构: { tagFamilies: ['ds', 'basic'], keywords: ['字典与自定义结构', '字典', 'dict', '结构体'] },
    指针与引用: { tagFamilies: ['basic'], keywords: ['指针与引用', '指针', '引用'] },
    列表与引用语义: { tagFamilies: ['array', 'basic'], keywords: ['列表与引用语义', '列表', '浅拷贝', '深拷贝', '引用'] },
    文件操作: { tagFamilies: ['basic'], keywords: ['文件操作', 'freopen', '文件读写'] },
    文件读写: { tagFamilies: ['basic'], keywords: ['文件读写', '文件操作', 'open', '文本读写'] },
    二维矩阵模拟: { tagFamilies: ['array', 'enumerate'], keywords: ['二维矩阵模拟', '矩阵模拟', '二维矩阵', '方向数组', '棋盘'] },
    枚举优化: { tagFamilies: ['enumerate'], keywords: ['枚举优化', '枚举'] },
    递推: { tagFamilies: ['function', 'dp'], keywords: ['递推', '递推关系', '斐波那契'] },
    基础排序: { tagFamilies: ['sort'], keywords: ['基础排序', '冒泡排序', '选择排序', '插入排序', '排序'] },
    结构体排序: { tagFamilies: ['sort'], keywords: ['结构体排序', '自定义排序', 'sort'] },
    自定义排序与key函数: { tagFamilies: ['sort'], keywords: ['自定义排序与key函数', '结构体排序', '自定义排序', '排序'] },
    桶排与计数排序: { tagFamilies: ['sort'], keywords: ['桶排与计数排序', '计数排序', '桶排序', '基数排序'] },
    一维前缀和: { tagFamilies: ['prefix'], keywords: ['一维前缀和', '前缀和'] },
    // GESP 5
    STL容器: { tagFamilies: ['ds'], keywords: ['STL容器', 'stl', 'vector', 'set', 'map'] },
    Python常用容器: { tagFamilies: ['ds'], keywords: ['Python常用容器', 'list', 'set', 'dict', '容器', 'stl'] },
    高精度运算: { tagFamilies: ['technique', 'math'], keywords: ['高精度运算', '高精度', '大整数'] },
    复杂模拟: { tagFamilies: ['enumerate'], keywords: ['复杂模拟', '大模拟', '模拟'] },
    思维构造: { tagFamilies: ['technique', 'enumerate'], keywords: ['思维构造', '构造', '思维'] },
    二进制枚举: { tagFamilies: ['enumerate', 'technique'], keywords: ['二进制枚举', '子集枚举', '位运算枚举'] },
    递归: { tagFamilies: ['function'], keywords: ['递归', '汉诺塔'] },
    分治: { tagFamilies: ['technique', 'function'], keywords: ['分治'] },
    快速排序与第k大: { tagFamilies: ['sort', 'technique'], keywords: ['快速排序与第k大', '快速排序', '第k大'] },
    归并排序与逆序对: { tagFamilies: ['sort', 'technique'], keywords: ['归并排序与逆序对', '归并排序', '逆序对'] },
    二维前缀和: { tagFamilies: ['prefix'], keywords: ['二维前缀和', '前缀和'] },
    一维差分: { tagFamilies: ['prefix'], keywords: ['一维差分', '差分'] },
    二维差分: { tagFamilies: ['prefix'], keywords: ['二维差分', '差分'] },
    双指针: { tagFamilies: ['technique'], keywords: ['双指针', '尺取法'] },
    滑动窗口: { tagFamilies: ['technique'], keywords: ['滑动窗口', '双指针'] },
    二分查找: { tagFamilies: ['search-binary'], keywords: ['二分查找', '二分', '折半查找'] },
    二分答案: { tagFamilies: ['search-binary'], keywords: ['二分答案', '二分'] },
    实数二分: { tagFamilies: ['search-binary'], keywords: ['实数二分', '浮点二分', '二分'] },
    直接贪心与构造: { tagFamilies: ['greedy'], keywords: ['直接贪心与构造', '贪心'] },
    排序贪心: { tagFamilies: ['greedy', 'sort'], keywords: ['排序贪心', '贪心'] },
    区间贪心: { tagFamilies: ['greedy'], keywords: ['区间贪心', '区间调度', '贪心'] },
    邻项交换贪心: { tagFamilies: ['greedy'], keywords: ['邻项交换贪心', '邻项交换', '贪心'] },
    中位数与均分贪心: { tagFamilies: ['greedy'], keywords: ['中位数与均分贪心', '中位数', '贪心'] },
    链表: { tagFamilies: ['ds'], keywords: ['链表', '双向链表'] },
    整除与GCD: { tagFamilies: ['math'], keywords: ['整除与GCD', 'gcd', 'lcm', '最大公约数', '最小公倍数', '整除'] },
    质数与素数筛: { tagFamilies: ['math'], keywords: ['质数与素数筛', '质数', '素数', '筛法', '欧拉筛', '埃氏筛'] },
    唯一分解与约数: { tagFamilies: ['math'], keywords: ['唯一分解与约数', '质因数分解', '约数', '因数'] },
    快速幂: { tagFamilies: ['math'], keywords: ['快速幂'] },
    同余与模运算: { tagFamilies: ['math'], keywords: ['同余与模运算', '同余', '取模', '逆元'] },
    // GESP 6
    面向对象与类: { tagFamilies: ['basic', 'ds'], keywords: ['面向对象与类', '面向对象', 'class', '类'] },
    优先队列贪心: { tagFamilies: ['greedy', 'ds'], keywords: ['优先队列贪心', '反悔贪心', '贪心'] },
    排列组合搜索: { tagFamilies: ['search-traverse'], keywords: ['排列组合搜索', '全排列', 'dfs', '深度优先搜索', '搜索'] },
    迷宫与回溯: { tagFamilies: ['search-traverse'], keywords: ['迷宫与回溯', '回溯', '迷宫', 'dfs', '搜索'] },
    搜索剪枝: { tagFamilies: ['search-traverse'], keywords: ['搜索剪枝', '剪枝', 'dfs', '搜索'] },
    网格最短步BFS: { tagFamilies: ['search-traverse'], keywords: ['网格最短步BFS', 'bfs', '广度优先搜索', '迷宫'] },
    状态空间BFS: { tagFamilies: ['search-traverse'], keywords: ['状态空间BFS', 'bfs', '广度优先搜索', '状态搜索'] },
    栈: { tagFamilies: ['ds'], keywords: ['栈', 'stack', '括号匹配'] },
    表达式求值: { tagFamilies: ['ds', 'string'], keywords: ['表达式求值', '后缀表达式', '中缀表达式', '栈'] },
    队列: { tagFamilies: ['ds'], keywords: ['队列', 'queue'] },
    优先队列: { tagFamilies: ['ds'], keywords: ['优先队列', '堆', 'priority_queue'] },
    一维线性DP: { tagFamilies: ['dp'], keywords: ['一维线性DP', '线性dp', '动态规划', 'dp'] },
    状态机与划分DP: { tagFamilies: ['dp'], keywords: ['状态机与划分DP', '状态机dp', '划分dp', '动态规划'] },
    '01背包': { tagFamilies: ['dp'], keywords: ['01背包', '背包', '动态规划'] },
    完全背包: { tagFamilies: ['dp'], keywords: ['完全背包', '背包', '动态规划'] },
    树的存储与遍历: { tagFamilies: ['tree'], keywords: ['树的存储与遍历', '树', '树的遍历'] },
    二叉树遍历: { tagFamilies: ['tree'], keywords: ['二叉树遍历', '二叉树', '前序', '中序', '后序'] },
    二叉搜索树: { tagFamilies: ['tree'], keywords: ['二叉搜索树', 'bst'] },
    哈夫曼树: { tagFamilies: ['tree', 'greedy'], keywords: ['哈夫曼树', 'huffman', '哈夫曼'] },
    // GESP 7
    连通块与洪水填充: { tagFamilies: ['search-traverse', 'graph'], keywords: ['连通块与洪水填充', '连通块', '洪水填充', 'floodfill'] },
    记忆化搜索: { tagFamilies: ['dp', 'search-traverse'], keywords: ['记忆化搜索', '记忆化'] },
    多源BFS: { tagFamilies: ['search-traverse'], keywords: ['多源BFS', 'bfs', '广度优先搜索'] },
    哈希表: { tagFamilies: ['ds'], keywords: ['哈希表', '散列表', 'hash'] },
    并查集: { tagFamilies: ['ds'], keywords: ['并查集', 'dsu'] },
    二维序列DP: { tagFamilies: ['dp'], keywords: ['二维序列DP', '二维dp', '动态规划'] },
    LIS与LCS: { tagFamilies: ['dp'], keywords: ['LIS与LCS', 'lis', 'lcs', '最长上升子序列', '最长公共子序列'] },
    网格DP: { tagFamilies: ['dp'], keywords: ['网格DP', '棋盘dp', '路径dp'] },
    多重与分组背包: { tagFamilies: ['dp'], keywords: ['多重与分组背包', '多重背包', '分组背包', '背包'] },
    二维费用与背包计数: { tagFamilies: ['dp'], keywords: ['二维费用与背包计数', '二维费用背包', '背包计数', '背包'] },
    区间DP: { tagFamilies: ['dp'], keywords: ['区间DP', '石子合并'] },
    DFS序与子树统计: { tagFamilies: ['tree'], keywords: ['DFS序与子树统计', 'dfs序', '子树'] },
    树的直径与重心: { tagFamilies: ['tree'], keywords: ['树的直径与重心', '树的直径', '树的重心'] },
    图的存储与遍历: { tagFamilies: ['graph'], keywords: ['图的存储与遍历', '图论', '图的遍历', '邻接表'] },
    二分图判定与染色: { tagFamilies: ['graph'], keywords: ['二分图判定与染色', '二分图', '染色'] },
    树形DP: { tagFamilies: ['dp', 'tree'], keywords: ['树形DP', '树上dp'] },
    // GESP 8
    树上倍增与LCA: { tagFamilies: ['tree'], keywords: ['树上倍增与LCA', 'lca', '最近公共祖先', '树上倍增'] },
    树上差分: { tagFamilies: ['tree', 'prefix'], keywords: ['树上差分', '差分'] },
    Dijkstra最短路: { tagFamilies: ['graph'], keywords: ['Dijkstra最短路', 'dijkstra', '最短路', '单源最短路'] },
    多源最短路Floyd: { tagFamilies: ['graph'], keywords: ['多源最短路Floyd', 'floyd', '多源最短路', '最短路'] },
    最小生成树: { tagFamilies: ['graph'], keywords: ['最小生成树', 'kruskal', 'prim', 'mst'] },
    倍增: { tagFamilies: ['technique', 'ds'], keywords: ['倍增', 'st表'] },
    计数与排列组合: { tagFamilies: ['math'], keywords: ['计数与排列组合', '排列组合', '组合数学', '计数'] },
    杨辉三角与组合数: { tagFamilies: ['math'], keywords: ['杨辉三角与组合数', '杨辉三角', '组合数'] },
    基础平面几何: { tagFamilies: ['math'], keywords: ['基础平面几何', '平面几何', '计算几何', '几何'] },
};

const FAMILY_REGEX_RULES: Array<[string, RegExp]> = [
    ['dp', /dp|动规|动态规划|背包|记忆化/i],
    ['graph', /图论|最短路|dijkstra|floyd|spfa|生成树|mst|拓扑|dag|连通|tarjan|二分图|欧拉|网络流|割点|2-sat/i],
    ['tree', /二叉树|二叉搜索|哈夫曼|lca|树形|树上|子树|树的|树链剖分/i],
    ['search-traverse', /搜索|dfs|bfs|回溯|剪枝|洪水填充|迷宫/i],
    ['search-binary', /二分|三分|折半/i],
    ['greedy', /贪心/i],
    ['sort', /排序|逆序对/i],
    ['prefix', /前缀和|差分/i],
    ['technique', /双指针|滑动窗口|位运算|高精度|离散化|分治|构造|倍增|扫描线/i],
    ['ds', /栈|队列|优先队列|堆|链表|哈希|散列|并查集|树状数组|线段树|平衡树|st表|分块|莫队|stl|容器|字典|集合/i],
    ['string', /字符串|回文|子串|kmp|trie|自动机|ascii|字符/i],
    ['math', /数论|质数|素数|约数|因数|gcd|lcm|同余|逆元|快速幂|组合|排列|概率|期望|矩阵|博弈|几何|进制|数位|整除|数学/i],
    ['function', /函数|递归|递推/i],
    ['array', /数组|列表|元组|矩阵/i],
    ['enumerate', /模拟|枚举|暴力|找规律/i],
    ['basic', /变量|循环|分支|条件|输入输出|语法|文件|指针|结构体|异常|面向/i],
];

const THEORY_TOPIC_LOOKUP = new Map<string, string>();
for (const topic of gesp1TheoryTopics) {
    THEORY_TOPIC_LOOKUP.set(topic.id.toLowerCase(), topic.id);
    THEORY_TOPIC_LOOKUP.set(topic.name.trim().toLowerCase(), topic.id);
}

const GESP1_THEORY_HOTSPOTS = new Set(['syntax', 'operators', 'conditions', 'loops']);
const GESP1_THEORY_FAMILIES: Record<string, string[]> = {
    computer: ['basic'],
    syntax: ['basic'],
    types: ['basic'],
    operators: ['basic', 'math'],
    conditions: ['basic'],
    loops: ['basic'],
    patterns: ['basic', 'enumerate'],
    numbers: ['math', 'basic'],
};

interface ChapterTemplateItem {
    key: string;
    name: string;
    kind: 'code' | 'theory';
    isHotspot: boolean;
    tagFamilies: string[];
    keywords: string[];
}

const GESP_HIGHER_THEORY_MODULES: Record<'2' | '34' | '56' | '78', ChapterTemplateItem[]> = {
    2: [
        { key: 'theory:gesp:computer', name: '计算机基础与编码常识', kind: 'theory', isHotspot: true, tagFamilies: ['basic'], keywords: ['计算机', '编码', 'ascii', '二进制', '内存', '存储', '常识'] },
        { key: 'theory:gesp:loop_trace', name: '嵌套循环与程序跟踪', kind: 'theory', isHotspot: true, tagFamilies: ['basic'], keywords: ['嵌套循环', '程序阅读', '程序跟踪', '循环', '追踪'] },
        { key: 'theory:gesp:flow_math', name: '流程图与基础数学', kind: 'theory', isHotspot: false, tagFamilies: ['math', 'basic'], keywords: ['流程图', '数学', '数位', '逻辑'] },
        { key: 'theory:gesp:complete', name: '完善程序与综合判断', kind: 'theory', isHotspot: false, tagFamilies: ['basic'], keywords: ['完善程序', '判断', '程序补全', '综合'] },
    ],
    34: [
        { key: 'theory:gesp:encoding', name: '计算机编码与进制原理', kind: 'theory', isHotspot: true, tagFamilies: ['math', 'technique'], keywords: ['进制', '原码', '反码', '补码', '位运算', '编码', '计算机'] },
        { key: 'theory:gesp:array_str', name: '数组与字符串程序阅读', kind: 'theory', isHotspot: true, tagFamilies: ['array', 'string'], keywords: ['数组', '字符串', '指针', '结构体', '程序阅读', '跟踪'] },
        { key: 'theory:gesp:sort_comp', name: '排序与递推复杂度分析', kind: 'theory', isHotspot: true, tagFamilies: ['sort', 'function'], keywords: ['排序', '递推', '时间复杂度', '空间复杂度', '复杂度', '稳定性'] },
        { key: 'theory:gesp:func_complete', name: '程序补全与作用域细节', kind: 'theory', isHotspot: false, tagFamilies: ['function', 'basic'], keywords: ['程序补全', '完善程序', '作用域', '函数', '文件'] },
    ],
    56: [
        { key: 'theory:gesp:ds_algo', name: '数据结构与算法原理', kind: 'theory', isHotspot: true, tagFamilies: ['ds', 'tree'], keywords: ['链表', '栈', '队列', '二叉树', '哈夫曼', '数据结构', '原理'] },
        { key: 'theory:gesp:trace_algo', name: '递归、二分与贪心程序跟踪', kind: 'theory', isHotspot: true, tagFamilies: ['function', 'search-binary', 'greedy'], keywords: ['递归', '分治', '二分', '贪心', '搜索', 'dp', '程序阅读'] },
        { key: 'theory:gesp:math_comp', name: '复杂度与数论数学基础', kind: 'theory', isHotspot: true, tagFamilies: ['math'], keywords: ['复杂度', '主定理', '素数', '数论', '同余', '数学'] },
        { key: 'theory:gesp:oop_complete', name: '面向对象与代码填空', kind: 'theory', isHotspot: false, tagFamilies: ['basic', 'ds'], keywords: ['面向对象', '类', '继承', '多态', '程序阅读', '程序补全'] },
    ],
    78: [
        { key: 'theory:gesp:graph_tree', name: '图论与树形结构理论', kind: 'theory', isHotspot: true, tagFamilies: ['graph', 'tree'], keywords: ['图论', '最短路', '生成树', '拓扑', '二叉树', '树', 'lca'] },
        { key: 'theory:gesp:dp_search', name: '动态规划与搜索原理', kind: 'theory', isHotspot: true, tagFamilies: ['dp', 'search-traverse'], keywords: ['动态规划', 'dp', '背包', '区间dp', '搜索', '记忆化'] },
        { key: 'theory:gesp:combo_comp', name: '排列组合与复杂度分析', kind: 'theory', isHotspot: true, tagFamilies: ['math'], keywords: ['排列组合', '组合数', '杨辉三角', '容斥', '复杂度', '数学'] },
        { key: 'theory:gesp:adv_reading', name: '高阶程序阅读与代码填空', kind: 'theory', isHotspot: false, tagFamilies: ['ds', 'dp'], keywords: ['程序阅读', '完善程序', '代码填空', '并查集', '哈希'] },
    ],
};

const CSP_J_CODE_CHAPTERS: ChapterTemplateItem[] = [
    { key: 'cspj:sim', name: '过程模拟', kind: 'code', isHotspot: true, tagFamilies: ['enumerate'], keywords: ['过程模拟', '模拟', '简单模拟', '规则模拟', '矩阵模拟'] },
    { key: 'cspj:enum', name: '枚举与枚举优化', kind: 'code', isHotspot: true, tagFamilies: ['enumerate'], keywords: ['枚举与枚举优化', '枚举', '枚举优化', '暴力枚举', '二进制枚举'] },
    { key: 'cspj:sort', name: '排序与结构体排序', kind: 'code', isHotspot: true, tagFamilies: ['sort'], keywords: ['排序与结构体排序', '基础排序', '结构体排序', '排序', '桶排序', '计数排序'] },
    { key: 'cspj:prefix', name: '前缀和与差分', kind: 'code', isHotspot: true, tagFamilies: ['prefix'], keywords: ['前缀和与差分', '前缀和', '一维前缀和', '二维前缀和', '差分'] },
    { key: 'cspj:greedy', name: '贪心策略与区间贪心', kind: 'code', isHotspot: true, tagFamilies: ['greedy'], keywords: ['贪心策略与区间贪心', '贪心', '排序贪心', '区间贪心'] },
    { key: 'cspj:binary', name: '二分查找与二分答案', kind: 'code', isHotspot: true, tagFamilies: ['search-binary'], keywords: ['二分查找与二分答案', '二分', '二分查找', '二分答案'] },
    { key: 'cspj:search', name: 'DFS与BFS搜索', kind: 'code', isHotspot: true, tagFamilies: ['search-traverse'], keywords: ['DFS与BFS搜索', '搜索', 'dfs', 'bfs', '回溯', '剪枝', '迷宫'] },
    { key: 'cspj:linear_dp', name: '一维线性DP', kind: 'code', isHotspot: true, tagFamilies: ['dp'], keywords: ['一维线性DP', '线性dp', '动态规划', 'dp', '递推'] },
    { key: 'cspj:knapsack', name: '01背包与完全背包', kind: 'code', isHotspot: true, tagFamilies: ['dp'], keywords: ['01背包与完全背包', '01背包', '完全背包', '背包'] },
    { key: 'cspj:tree', name: '二叉树与树遍历', kind: 'code', isHotspot: false, tagFamilies: ['tree'], keywords: ['二叉树与树遍历', '二叉树', '树的存储与遍历', '二叉树遍历', '树'] },
    { key: 'cspj:math', name: '基础数论与整除', kind: 'code', isHotspot: false, tagFamilies: ['math'], keywords: ['基础数论与整除', '数论', '素数', '质数', 'gcd', '约数', '整除', '快速幂'] },
];

const CSP_J_THEORY_CHAPTERS: ChapterTemplateItem[] = [
    { key: 'theory:cspj:computer', name: '计算机基础与信息编码', kind: 'theory', isHotspot: true, tagFamilies: ['basic', 'math'], keywords: ['计算机', '进制', '编码', '原码', '补码', '网络', '操作系统', '初赛'] },
    { key: 'theory:cspj:ds_tree', name: '数据结构与树图基础理论', kind: 'theory', isHotspot: true, tagFamilies: ['ds', 'tree', 'graph'], keywords: ['栈', '队列', '链表', '二叉树', '图', '数据结构', '哈夫曼'] },
    { key: 'theory:cspj:combo', name: '组合数学与复杂度分析', kind: 'theory', isHotspot: true, tagFamilies: ['math'], keywords: ['排列组合', '组合数学', '概率', '时间复杂度', '递推', '复杂度'] },
    { key: 'theory:cspj:reading', name: '初赛程序阅读与完善程序', kind: 'theory', isHotspot: true, tagFamilies: ['enumerate', 'dp'], keywords: ['程序阅读', '完善程序', '初赛', '递归', '模拟', '二分', 'dp'] },
];

const CSP_S_CODE_CHAPTERS: ChapterTemplateItem[] = [
    { key: 'csps:binary_greedy', name: '二分答案与贪心进阶', kind: 'code', isHotspot: true, tagFamilies: ['search-binary', 'greedy'], keywords: ['二分答案与贪心进阶', '二分答案', '二分', '三分', '贪心', '反悔贪心'] },
    { key: 'csps:pq_dsu', name: '优先队列与并查集', kind: 'code', isHotspot: true, tagFamilies: ['ds'], keywords: ['优先队列与并查集', '优先队列', '堆', '并查集', '单调栈', '单调队列'] },
    { key: 'csps:sp_mst', name: '图论最短路与最小生成树', kind: 'code', isHotspot: true, tagFamilies: ['graph'], keywords: ['图论最短路与最小生成树', '最短路', 'dijkstra', 'floyd', 'spfa', '分层图', '最小生成树', 'mst'] },
    { key: 'csps:topo_scc', name: '拓扑排序与强连通分量', kind: 'code', isHotspot: true, tagFamilies: ['graph'], keywords: ['拓扑排序与强连通分量', '拓扑排序', 'dag', '强连通分量', 'tarjan', '割点', '桥', '2-sat'] },
    { key: 'csps:dp_basic', name: '线性与背包DP进阶', kind: 'code', isHotspot: true, tagFamilies: ['dp'], keywords: ['线性与背包DP进阶', '线性dp', '背包', '多重背包', '分组背包', 'lis', 'lcs', '记忆化搜索'] },
    { key: 'csps:dp_tree_range', name: '树形DP与区间DP', kind: 'code', isHotspot: true, tagFamilies: ['dp', 'tree'], keywords: ['树形DP与区间DP', '树形dp', '换根dp', '树上背包', '区间dp'] },
    { key: 'csps:dp_bitmask', name: '状压DP与数位DP', kind: 'code', isHotspot: false, tagFamilies: ['dp'], keywords: ['状压DP与数位DP', '状压dp', '状态压缩', '数位dp', '概率dp', '期望dp'] },
    { key: 'csps:bit_seg', name: '树状数组与线段树', kind: 'code', isHotspot: true, tagFamilies: ['ds'], keywords: ['树状数组与线段树', '树状数组', '线段树', 'st表', '扫描线', '权值线段树'] },
    { key: 'csps:lca', name: '树上倍增与LCA', kind: 'code', isHotspot: true, tagFamilies: ['tree'], keywords: ['树上倍增与LCA', 'lca', '树上倍增', '树上差分', '树的直径', '树的重心', '树链剖分'] },
    { key: 'csps:str', name: '字符串哈希与KMP/Trie', kind: 'code', isHotspot: false, tagFamilies: ['string'], keywords: ['字符串哈希与KMP/Trie', '字符串哈希', 'kmp', 'trie', '字典树', '01trie', 'ac自动机'] },
    { key: 'csps:math', name: '数论与组合数学', kind: 'code', isHotspot: true, tagFamilies: ['math'], keywords: ['数论与组合数学', '数论', '逆元', '快速幂', '扩展欧几里得', 'crt', '排列组合', '组合数学', '容斥', '卡特兰'] },
];

const NOIP_EXTRA_CHAPTER: ChapterTemplateItem = {
    key: 'noip:search_adv',
    name: '搜索剪枝与折半搜索',
    kind: 'code',
    isHotspot: false,
    tagFamilies: ['search-traverse'],
    keywords: ['搜索剪枝与折半搜索', '搜索剪枝', '折半搜索', '迭代加深', '01bfs', '双向bfs'],
};

const CSP_S_THEORY_CHAPTERS: ChapterTemplateItem[] = [
    { key: 'theory:csps:computer', name: '提高组计算机与逻辑原理', kind: 'theory', isHotspot: false, tagFamilies: ['basic', 'technique'], keywords: ['计算机', '编码', '位运算', '逻辑', '操作系统', '编译'] },
    { key: 'theory:csps:ds_graph', name: '树图与高级数据结构理论', kind: 'theory', isHotspot: true, tagFamilies: ['ds', 'tree', 'graph'], keywords: ['线段树', '树状数组', '并查集', '堆', '最短路', '生成树', '拓扑', '强连通'] },
    { key: 'theory:csps:combo', name: '组合计数、概率与主定理', kind: 'theory', isHotspot: true, tagFamilies: ['math'], keywords: ['排列组合', '容斥', '概率', '期望', '复杂度', '主定理', '递推'] },
    { key: 'theory:csps:reading', name: '提高级程序阅读与完善程序', kind: 'theory', isHotspot: true, tagFamilies: ['dp', 'graph', 'ds'], keywords: ['程序阅读', '完善程序', '初赛', 'dp', '图论', '搜索', '数据结构'] },
];

const CIE_CODE_BY_LEVEL: Record<string, Array<{ name: string; cppName?: string; isHotspot: boolean; tagFamilies: string[]; keywords: string[] }>> = {
    1: [
        { name: '变量与输入输出', isHotspot: true, tagFamilies: ['basic'], keywords: ['变量与输入输出', '变量', '输入输出', '格式化'] },
        { name: '数据类型与运算符', isHotspot: true, tagFamilies: ['basic'], keywords: ['数据类型与运算符', '数据类型', '运算符', '算术'] },
        { name: '基础条件判断', isHotspot: true, tagFamilies: ['basic'], keywords: ['基础条件判断', '分支结构', '条件判断', 'if'] },
        { name: '多分支与逻辑条件', isHotspot: false, tagFamilies: ['basic'], keywords: ['多分支与逻辑条件', '多分支', '逻辑运算'] },
        { name: '基础循环与累加', isHotspot: true, tagFamilies: ['basic'], keywords: ['基础循环与累加', '循环结构', '累加', '最值'] },
        { name: '规律模拟与简单图形', isHotspot: false, tagFamilies: ['basic', 'enumerate'], keywords: ['规律模拟与简单图形', '找规律', '图形输出', '模拟'] },
    ],
    2: [
        { name: '列表与序列基础', cppName: '一维数组基础', isHotspot: true, tagFamilies: ['array'], keywords: ['列表与序列基础', '列表', '一维数组', '数组'] },
        { name: '字符串常用处理', isHotspot: true, tagFamilies: ['string'], keywords: ['字符串常用处理', '字符串', '子串', '回文'] },
        { name: '嵌套循环与统计', isHotspot: true, tagFamilies: ['basic'], keywords: ['嵌套循环与统计', '嵌套循环', '统计'] },
        { name: '字典与集合计数', cppName: '桶标记与去重', isHotspot: true, tagFamilies: ['ds', 'array'], keywords: ['字典与集合计数', '字典', '集合', '桶标记', '去重'] },
        { name: '数位拆分与进制入门', isHotspot: false, tagFamilies: ['math'], keywords: ['数位拆分与进制入门', '数位', '进制'] },
        { name: '规则模拟与枚举', isHotspot: false, tagFamilies: ['enumerate'], keywords: ['规则模拟与枚举', '模拟', '枚举'] },
    ],
    3: [
        { name: '二维列表与矩阵', cppName: '二维数组与矩阵', isHotspot: true, tagFamilies: ['array'], keywords: ['二维列表与矩阵', '二维数组', '矩阵'] },
        { name: '进制转换与编码', isHotspot: true, tagFamilies: ['math', 'basic'], keywords: ['进制转换与编码', '进制转换', 'ascii', '编码'] },
        { name: '文件读写操作', isHotspot: true, tagFamilies: ['basic'], keywords: ['文件读写操作', '文件操作', 'csv', '文本读写'] },
        { name: '自定义排序与去重', isHotspot: true, tagFamilies: ['sort'], keywords: ['自定义排序与去重', '排序', '结构体排序'] },
        { name: '枚举优化与条件筛选', isHotspot: false, tagFamilies: ['enumerate'], keywords: ['枚举优化与条件筛选', '枚举', '枚举优化'] },
        { name: '综合数据处理模拟', isHotspot: false, tagFamilies: ['enumerate', 'string'], keywords: ['综合数据处理模拟', '数据处理', '模拟'] },
    ],
    4: [
        { name: '自定义函数与作用域', isHotspot: true, tagFamilies: ['function'], keywords: ['自定义函数与作用域', '函数', '作用域'] },
        { name: '递归思想与实现', isHotspot: true, tagFamilies: ['function'], keywords: ['递归思想与实现', '递归', '汉诺塔'] },
        { name: '递推与规律建模', isHotspot: true, tagFamilies: ['function', 'dp'], keywords: ['递推与规律建模', '递推', '斐波那契'] },
        { name: '分治与归并思路', isHotspot: false, tagFamilies: ['technique', 'sort'], keywords: ['分治与归并思路', '分治', '归并排序'] },
        { name: '模块与结构体应用', isHotspot: false, tagFamilies: ['basic', 'ds'], keywords: ['模块与结构体应用', '结构体', '面向对象', '模块'] },
        { name: '基础数论与约数', isHotspot: false, tagFamilies: ['math'], keywords: ['基础数论与约数', '质数', '素数', 'gcd', '约数'] },
    ],
    5: [
        { name: '栈与队列应用', isHotspot: true, tagFamilies: ['ds'], keywords: ['栈与队列应用', '栈', '队列', '表达式'] },
        { name: '链表与常用容器', isHotspot: false, tagFamilies: ['ds'], keywords: ['链表与常用容器', '链表', '哈希表', 'stl'] },
        { name: '二分查找与二分答案', isHotspot: true, tagFamilies: ['search-binary'], keywords: ['二分查找与二分答案', '二分', '二分查找', '二分答案'] },
        { name: '排序算法进阶', isHotspot: true, tagFamilies: ['sort'], keywords: ['排序算法进阶', '快速排序', '归并排序', '逆序对', '排序'] },
        { name: '贪心算法策略', isHotspot: true, tagFamilies: ['greedy'], keywords: ['贪心算法策略', '贪心', '区间贪心'] },
        { name: '前缀和、差分与双指针', isHotspot: false, tagFamilies: ['prefix', 'technique'], keywords: ['前缀和、差分与双指针', '前缀和', '差分', '双指针', '滑动窗口'] },
    ],
    6: [
        { name: '深度优先搜索DFS', isHotspot: true, tagFamilies: ['search-traverse'], keywords: ['深度优先搜索DFS', 'dfs', '回溯', '剪枝', '搜索'] },
        { name: '广度优先搜索BFS', isHotspot: true, tagFamilies: ['search-traverse'], keywords: ['广度优先搜索BFS', 'bfs', '最短步', '搜索'] },
        { name: '线性动态规划', isHotspot: true, tagFamilies: ['dp'], keywords: ['线性动态规划', '线性dp', '动态规划', 'dp'] },
        { name: '背包问题', isHotspot: true, tagFamilies: ['dp'], keywords: ['背包问题', '01背包', '完全背包', '背包'] },
        { name: '树与二叉树基础', isHotspot: false, tagFamilies: ['tree'], keywords: ['树与二叉树基础', '二叉树', '树'] },
        { name: '图论与最短路入门', isHotspot: false, tagFamilies: ['graph'], keywords: ['图论与最短路入门', '图论', '最短路', '并查集'] },
    ],
};

const CORE_FALLBACK_CHAPTERS = [
    '基础语法与循环',
    '数组与字符串',
    '模拟与枚举',
    '排序与贪心',
    '搜索与递推',
    '基础数据结构',
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function toTimestampMs(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        const ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : NaN;
    }
    return NaN;
}

function utc8CalendarDayIndex(ms: number): number {
    return Math.floor((ms + UTC8_OFFSET_MS) / DAY_MS);
}

/** 计算给定时间戳所在 UTC+8 自然周的周一 00:00:00 对应 UTC 毫秒数 */
function startOfWeekUtc8(nowMs: number): number {
    const shifted = new Date(nowMs + UTC8_OFFSET_MS);
    const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // 周一=0 .. 周日=6
    return Date.UTC(
        shifted.getUTCFullYear(),
        shifted.getUTCMonth(),
        shifted.getUTCDate() - dayOfWeek,
    ) - UTC8_OFFSET_MS;
}

function normalizeText(value: string): string {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, '');
}

function stripChapterPrefix(title: string): string {
    return String(title || '')
        .trim()
        .replace(/^第[一二三四五六七八九十百零\d]+[章节讲课单元]\s*[:：\-—.]?\s*/, '')
        .replace(/^\d+[.、\s\-—:：]+/, '')
        .trim();
}

function normalizeChapterTitle(title: string): string {
    return normalizeText(stripChapterPrefix(title));
}

function parseQuotaInt(value: unknown, fallback: number, min: number, max: number): number {
    if (value === undefined || value === null || value === '') return fallback;
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return clamp(Math.round(num), min, max);
}

function parseDateInputUtc8(raw: unknown): Date | null {
    if (raw === undefined || raw === null || raw === '') return null;
    if (raw instanceof Date) {
        return Number.isFinite(raw.getTime()) ? new Date(raw.getTime()) : null;
    }
    const text = String(raw).trim();
    if (!text) return null;
    const match = text.match(DATE_INPUT_RE);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    // 以 UTC+8 12:00（即 UTC 04:00）存储，保证 UTC+8 与 UTC 下日期均一致
    const utcNoon = new Date(Date.UTC(year, month - 1, day, 4, 0, 0));
    if (
        utcNoon.getUTCFullYear() !== year
        || utcNoon.getUTCMonth() !== month - 1
        || utcNoon.getUTCDate() !== day
    ) {
        return null;
    }
    return utcNoon;
}

/** 轻量级客观题判定（无外部 YAML 依赖，与 rules.ts 语义一致） */
function isObjectiveDoc(pdoc: any): boolean {
    const config = pdoc?.config;
    if (!config) return false;
    if (typeof config === 'object' && !Array.isArray(config)) {
        return String(config.type || '').trim().toLowerCase() === 'objective';
    }
    if (typeof config === 'string') {
        const trimmed = config.replace(/^\uFEFF/, '').trim();
        if (!trimmed) return false;
        if (trimmed.startsWith('{')) {
            try {
                const parsed = JSON.parse(trimmed);
                return !!parsed && typeof parsed === 'object' && String(parsed.type || '').trim().toLowerCase() === 'objective';
            } catch {
                return false;
            }
        }
        for (const line of trimmed.split(/\r?\n/)) {
            if (/^type\s*:\s*['"]?objective['"]?\s*(?:#.*)?$/i.test(line)) return true;
        }
    }
    return false;
}

/** 从题目文档提取标签族、GESP 等级、理论专项与难度 */
function extractTagsMeta(pdoc: any): {
    tags: string[];
    tagFamilies: string[];
    gespLevels: string[];
    theoryTopic: string;
    difficulty: number;
} {
    const tags: string[] = Array.isArray(pdoc?.tag)
        ? pdoc.tag.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)
        : [];
    const builtinFamilies: string[] = [];
    const rawFamilies: string[] = [];
    const seenBuiltin = new Set<string>();
    const seenRaw = new Set<string>();
    const gespSet = new Set<string>();
    let theoryTopic = '';

    for (const tag of tags) {
        const gespMatch = tag.match(GESP_TAG_RE);
        if (gespMatch) {
            const rawLevel = gespMatch[1];
            const normalized = GESP_CN_TO_NUM[rawLevel] || rawLevel;
            if (normalized) gespSet.add(normalized);
        }

        const chapterLevel = chapterGespLevel(tag);
        if (chapterLevel) gespSet.add(chapterLevel);

        if (!theoryTopic) {
            const matchedTopic = THEORY_TOPIC_LOOKUP.get(tag.toLowerCase());
            if (matchedTopic) theoryTopic = matchedTopic;
        }

        if (gespMatch) continue;
        const family = tagFamily(tag);
        if (!family) continue;
        if (family.startsWith('raw:')) {
            if (!seenRaw.has(family)) {
                seenRaw.add(family);
                rawFamilies.push(family);
            }
        } else if (!seenBuiltin.has(family)) {
            seenBuiltin.add(family);
            builtinFamilies.push(family);
        }
    }

    return {
        tags,
        tagFamilies: [...builtinFamilies, ...rawFamilies].slice(0, 4),
        gespLevels: GESP_LEVEL_ORDER.filter((lv) => gespSet.has(lv)),
        theoryTopic,
        difficulty: Number(pdoc?.difficulty) || 0,
    };
}

function inferChapterSemantics(name: string): { tagFamilies: string[]; keywords: string[] } {
    const cleaned = stripChapterPrefix(name) || String(name || '').trim();
    if (CHAPTER_SEMANTICS[cleaned]) {
        return {
            tagFamilies: [...CHAPTER_SEMANTICS[cleaned].tagFamilies],
            keywords: [...CHAPTER_SEMANTICS[cleaned].keywords],
        };
    }

    const families: string[] = [];
    const directFamily = tagFamily(cleaned);
    if (directFamily && !directFamily.startsWith('raw:')) {
        families.push(directFamily);
    }
    for (const [family, re] of FAMILY_REGEX_RULES) {
        if (re.test(cleaned) && !families.includes(family)) {
            families.push(family);
            if (families.length >= 2) break;
        }
    }

    const keywords: string[] = [];
    const addKeyword = (kw: string) => {
        const trimmed = kw.trim();
        if (trimmed && !keywords.includes(trimmed)) keywords.push(trimmed);
    };
    addKeyword(cleaned);
    for (const part of cleaned.split(/[与和及/、,，()（）]+/)) {
        if (part.trim().length >= 2) addKeyword(part);
    }
    return { tagFamilies: families, keywords };
}

function computeTargetCount(trainingPidsCount: number, isHotspot: boolean): number {
    return clamp(trainingPidsCount || (isHotspot ? 5 : 3), 3, 8);
}

function toSpec(item: ChapterTemplateItem, trainingPids: number[] = []): SyllabusChapterSpec {
    return {
        key: item.key,
        name: item.name,
        kind: item.kind,
        isHotspot: item.isHotspot,
        tagFamilies: [...item.tagFamilies],
        keywords: [...item.keywords],
        trainingPids: [...trainingPids],
        targetCount: computeTargetCount(trainingPids.length, item.isHotspot),
    };
}

function buildMistakesFilterUrl(
    mistakesBaseUrl: string,
    uidQuery: string,
    params: Record<string, string>,
): string {
    const base = mistakesBaseUrl || '/study/mistakes';
    const [pathname, existingQuery = ''] = base.split('?');
    const search = new URLSearchParams(existingQuery);
    for (const [k, v] of Object.entries(params)) {
        if (v) search.set(k, v);
    }
    const cleanUidQuery = String(uidQuery || '').replace(/^[?&]+/, '');
    if (cleanUidQuery) {
        const extra = new URLSearchParams(cleanUidQuery);
        for (const [k, v] of extra.entries()) {
            if (!search.has(k) && v) search.set(k, v);
        }
    }
    const qs = search.toString();
    return qs ? `${pathname}?${qs}` : pathname;
}

/** 1. 格式化考试赛道下的级别标签 */
export function formatExamLevelLabel(examTrack: ExamTrack, examLevel: string): string {
    const options = EXAM_LEVEL_OPTIONS[examTrack] || [];
    const matched = options.find((opt) => opt.value === examLevel);
    if (matched) return matched.label;
    if (examTrack === 'GESP') return gespShortLabel(examLevel) || examLevel;
    return examLevel || options[0]?.label || '';
}

/** 2. 生成规划摘要徽章文本（如 "C++ · GESP四级 · 编程+理论"） */
export function formatPlanBadge(plan: {
    language: StudyLanguage;
    examTrack: ExamTrack;
    examLevel: string;
    examScope: ExamScope;
}): string {
    const langLabel = STUDY_LANGUAGE_LABELS[plan.language] || 'C++';
    const scopeShort: Record<ExamScope, string> = {
        both: '编程+理论',
        code: '仅编程',
        theory: '仅理论',
    };

    let targetPart: string;
    if (plan.examTrack === 'GESP') {
        targetPart = gespLevelLabel(plan.examLevel) || `GESP${formatExamLevelLabel('GESP', plan.examLevel)}`;
    } else if (plan.examTrack === 'CIE') {
        targetPart = `CIE${formatExamLevelLabel('CIE', plan.examLevel)}`;
    } else if (plan.examTrack === 'CSP-J' || plan.examTrack === 'CSP-S') {
        const stage = plan.examLevel === 'first'
            ? '初赛'
            : plan.examLevel === 'second'
                ? '复赛'
                : '初赛+复赛';
        targetPart = `${plan.examTrack} ${stage}`;
    } else if (plan.examTrack === 'NOIP') {
        targetPart = 'NOIP 联赛';
    } else {
        targetPart = '自定义目标';
    }

    return `${langLabel} · ${targetPart} · ${scopeShort[plan.examScope] || scopeShort.both}`;
}

/** 3. 计算距考试日剩余天数（按 UTC+8 自然日差，考试当天返回 0，已过期返回负数） */
export function computeDaysRemaining(examDate?: Date | null, nowMs?: number): number | null {
    if (!examDate) return null;
    const targetMs = toTimestampMs(examDate);
    if (!Number.isFinite(targetMs)) return null;
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    return utc8CalendarDayIndex(targetMs) - utc8CalendarDayIndex(now);
}

/** 4. 将日期格式化为 UTC+8 的 YYYY-MM-DD 输入值 */
export function formatDateInput(examDate?: Date | null): string {
    if (!examDate) return '';
    const ms = toTimestampMs(examDate);
    if (!Number.isFinite(ms)) return '';
    const shifted = new Date(ms + UTC8_OFFSET_MS);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shifted.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/** 5. 清洗并校验学习规划表单输入 */
export function sanitizePlanInput(raw: Record<string, unknown>): {
    language: StudyLanguage;
    examTrack: ExamTrack;
    examLevel: string;
    examScope: ExamScope;
    examDate: Date | null;
    weeklyQuota: WeeklyQuotaConfig;
    linkedTrainingIds: string[];
    linkedRoadmapChapters: string[];
    focusChapters: string[];
    notes: string;
} {
    const input = raw && typeof raw === 'object' ? raw : {};

    const rawLang = String(input.language ?? '').trim().toLowerCase() as StudyLanguage;
    const language: StudyLanguage = VALID_LANGUAGES.has(rawLang) ? rawLang : 'cpp';

    const rawTrack = String(input.examTrack ?? '').trim() as ExamTrack;
    const examTrack: ExamTrack = VALID_TRACKS.has(rawTrack) ? rawTrack : 'GESP';

    const levelOptions = EXAM_LEVEL_OPTIONS[examTrack] || EXAM_LEVEL_OPTIONS.GESP;
    const rawLevel = String(input.examLevel ?? '').trim();
    const examLevel = levelOptions.some((opt) => opt.value === rawLevel)
        ? rawLevel
        : levelOptions[0].value;

    const rawScope = String(input.examScope ?? '').trim().toLowerCase() as ExamScope;
    const examScope: ExamScope = VALID_SCOPES.has(rawScope) ? rawScope : 'both';

    const examDate = parseDateInputUtc8(input.examDate);

    const quotaObj = (input.weeklyQuota && typeof input.weeklyQuota === 'object' && !Array.isArray(input.weeklyQuota))
        ? input.weeklyQuota as Record<string, unknown>
        : {};
    const weeklyQuota: WeeklyQuotaConfig = {
        code: parseQuotaInt(quotaObj.code ?? input.quotaCode ?? input['weeklyQuota.code'], 5, 0, 50),
        theory: parseQuotaInt(quotaObj.theory ?? input.quotaTheory ?? input['weeklyQuota.theory'], 10, 0, 100),
        review: parseQuotaInt(quotaObj.review ?? input.quotaReview ?? input['weeklyQuota.review'], 5, 0, 50),
    };

    const rawIds = input.linkedTrainingIds;
    const idTokens = Array.isArray(rawIds)
        ? rawIds.flatMap((v) => String(v ?? '').split(/[,，;\s\r\n]+/))
        : typeof rawIds === 'string'
            ? rawIds.split(/[,，;\s\r\n]+/)
            : [];
    const linkedTrainingIds: string[] = [];
    const seenIds = new Set<string>();
    for (const token of idTokens) {
        const cleaned = token.trim();
        if (!HEX_OBJECT_ID_RE.test(cleaned)) continue;
        const normalized = cleaned.toLowerCase();
        if (seenIds.has(normalized)) continue;
        seenIds.add(normalized);
        linkedTrainingIds.push(cleaned);
        if (linkedTrainingIds.length >= 20) break;
    }

    const rawRoadmapChapters = input.linkedRoadmapChapters;
    const roadmapTokens = Array.isArray(rawRoadmapChapters)
        ? rawRoadmapChapters.flatMap((v) => String(v ?? '').split(/[,，;\s\r\n]+/))
        : typeof rawRoadmapChapters === 'string'
            ? rawRoadmapChapters.split(/[,，;\s\r\n]+/)
            : [];
    const linkedRoadmapChapters: string[] = [];
    const seenRoadmap = new Set<string>();
    const ROADMAP_CHAPTER_KEY_RE = /^[0-9a-f]{24}:[1-9]\d{0,2}$/i;
    for (const token of roadmapTokens) {
        const cleaned = token.trim().toLowerCase();
        if (!ROADMAP_CHAPTER_KEY_RE.test(cleaned) || seenRoadmap.has(cleaned)) continue;
        seenRoadmap.add(cleaned);
        linkedRoadmapChapters.push(cleaned);
        if (linkedRoadmapChapters.length >= 40) break;
    }

    const rawFocus = input.focusChapters;
    const focusTokens = Array.isArray(rawFocus)
        ? rawFocus.flatMap((v) => String(v ?? '').split(/[,，\r\n]+/))
        : typeof rawFocus === 'string'
            ? rawFocus.split(/[,，\r\n]+/)
            : [];
    const focusChapters: string[] = [];
    const seenFocus = new Set<string>();
    for (const token of focusTokens) {
        const cleaned = token.trim().slice(0, 30).trim();
        if (!cleaned || seenFocus.has(cleaned)) continue;
        seenFocus.add(cleaned);
        focusChapters.push(cleaned);
        if (focusChapters.length >= 12) break;
    }

    const notes = input.notes === undefined || input.notes === null
        ? ''
        : String(input.notes).trim().slice(0, 500);

    return {
        language,
        examTrack,
        examLevel,
        examScope,
        examDate,
        weeklyQuota,
        linkedTrainingIds,
        linkedRoadmapChapters,
        focusChapters,
        notes,
    };
}

function buildGespCodeSpecs(language: StudyLanguage, examLevel: string): SyllabusChapterSpec[] {
    const specs: SyllabusChapterSpec[] = [];
    for (const [rawName, lv] of Object.entries(chapterGespLevelMap)) {
        if (lv !== examLevel || LEGACY_CHAPTER_ALIASES.has(rawName)) continue;
        const displayName = language === 'python' && PYTHON_GESP_RENAME[rawName]
            ? PYTHON_GESP_RENAME[rawName]
            : rawName;
        const isHotspot = gespHotspotChapterSet.has(rawName);
        const sem = inferChapterSemantics(displayName);
        // Python 改名后的章节仍保留原 GESP 章节名作为关键词，确保题库标签命中
        if (displayName !== rawName && !sem.keywords.includes(rawName)) {
            sem.keywords.push(rawName);
        }
        specs.push(toSpec({
            key: `gesp:${examLevel}:${rawName}`,
            name: displayName,
            kind: 'code',
            isHotspot,
            tagFamilies: sem.tagFamilies,
            keywords: sem.keywords,
        }));
    }
    if (language === 'python' && examLevel === '1') {
        for (const turtleName of PYTHON_GESP1_TURTLE_CHAPTERS) {
            const sem = inferChapterSemantics(turtleName);
            specs.push(toSpec({
                key: `gesp:1:${turtleName}`,
                name: turtleName,
                kind: 'code',
                isHotspot: false,
                tagFamilies: sem.tagFamilies,
                keywords: sem.keywords,
            }));
        }
    }
    return specs;
}

function buildGespTheorySpecs(examLevel: string): SyllabusChapterSpec[] {
    if (examLevel === '1') {
        return gesp1TheoryTopics.map((topic) => {
            const descKeywords = topic.description
                .split(/[、，,\s与]+/)
                .map((s) => s.trim())
                .filter((s) => s.length >= 2);
            return toSpec({
                key: `theory:gesp1:${topic.id}`,
                name: topic.name,
                kind: 'theory',
                isHotspot: GESP1_THEORY_HOTSPOTS.has(topic.id),
                tagFamilies: GESP1_THEORY_FAMILIES[topic.id] || ['basic'],
                keywords: [topic.id, topic.name, ...descKeywords],
            });
        });
    }
    const bucket = examLevel === '2'
        ? '2'
        : (examLevel === '3' || examLevel === '4')
            ? '34'
            : (examLevel === '5' || examLevel === '6')
                ? '56'
                : '78';
    return GESP_HIGHER_THEORY_MODULES[bucket].map((item) => toSpec({
        ...item,
        key: `${item.key}:${examLevel}`,
    }));
}

function buildCieSpecs(language: StudyLanguage, examLevel: string, examScope: ExamScope): SyllabusChapterSpec[] {
    const levelKey = CIE_CODE_BY_LEVEL[examLevel] ? examLevel : '1';
    const specs: SyllabusChapterSpec[] = [];

    if (examScope !== 'theory') {
        const items = CIE_CODE_BY_LEVEL[levelKey];
        for (const [idx, item] of items.entries()) {
            const name = language === 'cpp' && item.cppName ? item.cppName : item.name;
            specs.push(toSpec({
                key: `cie:${levelKey}:c${idx + 1}`,
                name,
                kind: 'code',
                isHotspot: item.isHotspot,
                tagFamilies: item.tagFamilies,
                keywords: item.keywords,
            }));
        }
    }

    if (examScope !== 'code') {
        const theoryTemplates: ChapterTemplateItem[] = [
            {
                key: `theory:cie:${levelKey}:concept`,
                name: `CIE${formatExamLevelLabel('CIE', levelKey)}基础概念与语法`,
                kind: 'theory',
                isHotspot: true,
                tagFamilies: ['basic'],
                keywords: ['cie', '概念', '语法', '数据类型', '运算符', '理论'],
            },
            {
                key: `theory:cie:${levelKey}:reading`,
                name: `CIE${formatExamLevelLabel('CIE', levelKey)}程序阅读与判断`,
                kind: 'theory',
                isHotspot: true,
                tagFamilies: ['basic', 'enumerate'],
                keywords: ['程序阅读', '判断', '跟踪', '输出', 'cie'],
            },
        ];
        if (examScope === 'theory') {
            theoryTemplates.push(
                {
                    key: `theory:cie:${levelKey}:trace`,
                    name: `CIE${formatExamLevelLabel('CIE', levelKey)}结构与算法原理`,
                    kind: 'theory',
                    isHotspot: false,
                    tagFamilies: ['array', 'function'],
                    keywords: ['数组', '列表', '函数', '算法', '结构', '原理'],
                },
                {
                    key: `theory:cie:${levelKey}:complete`,
                    name: `CIE${formatExamLevelLabel('CIE', levelKey)}程序完善与排错`,
                    kind: 'theory',
                    isHotspot: false,
                    tagFamilies: ['basic'],
                    keywords: ['程序完善', '填空', '排错', '调试'],
                },
            );
        }
        for (const item of theoryTemplates) specs.push(toSpec(item));
    }

    return specs;
}

export function resolveScratchStageKey(examLevel?: string | null): ScratchStageKey {
    const raw = String(examLevel || '').trim();
    if (raw === '1' || raw === '2' || raw === '3' || raw === '4') return raw;
    if (raw === '5' || raw === '6' || raw === '7' || raw === '8') return '4';
    return '1';
}

function buildScratchStageCodeSpecs(stageKey: ScratchStageKey): SyllabusChapterSpec[] {
    const stageSpec = scratchStageSpecs[stageKey] || scratchStageSpecs['1'];
    return stageSpec.chapters.map((chapterName) => {
        const sem = inferChapterSemantics(chapterName);
        return toSpec({
            key: `scratch:${stageKey}:${chapterName}`,
            name: chapterName,
            kind: 'code',
            isHotspot: false,
            tagFamilies: sem.tagFamilies,
            keywords: [...new Set([chapterName, ...sem.keywords])],
        });
    });
}

function buildScratchStageTheorySpecs(stageKey: ScratchStageKey): SyllabusChapterSpec[] {
    const stageSpec = scratchStageSpecs[stageKey] || scratchStageSpecs['1'];
    const cn = gespLevelCnMap[stageKey] || stageKey;
    return [
        toSpec({
            key: `theory:scratch:${stageKey}:gesp`,
            name: `GESP Scratch ${cn}级理论专项`,
            kind: 'theory',
            isHotspot: true,
            tagFamilies: ['basic'],
            keywords: ['scratch', '理论', `GESP${cn}级`, `GESP Scratch ${cn}级`, stageSpec.shortTitle, ...stageSpec.chapters],
        }),
    ];
}

/** 8. 根据学习规划和关联训练课程构建考纲章节规范表 */
export function buildSyllabusSpec(
    plan: {
        language: StudyLanguage;
        examTrack: ExamTrack;
        examLevel: string;
        examScope: ExamScope;
        focusChapters?: string[];
        linkedTrainingIds?: Array<string | { toHexString?: () => string }>;
        linkedRoadmapChapters?: string[];
    },
    linkedTrainings?: Array<{
        docId?: string | { toHexString?: () => string };
        title?: string;
        dag?: Array<{ title?: string; pids?: number[] }>;
    }>,
): SyllabusChapterSpec[] {
    const focusSet = new Set((plan.focusChapters || []).map(normalizeChapterTitle).filter(Boolean));
    let codeSpecs: SyllabusChapterSpec[] = [];
    let theorySpecs: SyllabusChapterSpec[] = [];

    const trainingIdOf = (t: any): string => {
        if (!t?.docId) return '';
        return typeof t.docId === 'string'
            ? t.docId.trim().toLowerCase()
            : typeof t.docId?.toHexString === 'function'
                ? t.docId.toHexString().toLowerCase()
                : String(t.docId).trim().toLowerCase();
    };

    // 三语言路线图章节级精确关联模式：
    // - C++ / Python + GESP：按用户勾选的 GESP 路线图编程章节 + 配套理论训练生成考纲矩阵
    // - Scratch（含 GESP / CIE / CUSTOM）：按用户勾选的 4 阶段能力阶梯模块章节 + 配套理论训练生成考纲矩阵
    const roadmapKeys = Array.isArray(plan.linkedRoadmapChapters)
        ? plan.linkedRoadmapChapters.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
        : [];
    const explicitLinkedTrainingIdSet = new Set(
        (plan.linkedTrainingIds || []).map((id) => (
            typeof id === 'string'
                ? id.trim().toLowerCase()
                : typeof id?.toHexString === 'function'
                    ? id.toHexString().toLowerCase()
                    : String(id || '').trim().toLowerCase()
        )).filter(Boolean),
    );
    const supportsRoadmap = plan.language === 'scratch'
        || (plan.examTrack === 'GESP' && (plan.language === 'cpp' || plan.language === 'python'));
    const isRoadmapActive = supportsRoadmap
        && (linkedTrainings?.length || 0) > 0
        && (roadmapKeys.length > 0 || (plan.examScope === 'theory' && explicitLinkedTrainingIdSet.size > 0));

    if (isRoadmapActive) {
        const isScratch = plan.language === 'scratch';
        const level = isScratch
            ? resolveScratchStageKey(plan.examLevel)
            : (EXAM_LEVEL_OPTIONS.GESP.some((o) => o.value === plan.examLevel) ? plan.examLevel : '1');
        const trainingById = new Map<string, { docId?: any; title?: string; dag?: Array<{ title?: string; pids?: number[] }> }>();
        for (const t of linkedTrainings || []) {
            const tid = trainingIdOf(t);
            if (tid) trainingById.set(tid, t);
        }

        const roadmapCodeSpecs: SyllabusChapterSpec[] = [];
        if (plan.examScope !== 'theory') {
            for (const key of roadmapKeys) {
                const [tidHex, idxStr] = key.split(':');
                const chapterIndex = Number.parseInt(idxStr || '', 10);
                if (!tidHex || !Number.isFinite(chapterIndex) || chapterIndex < 1) continue;
                const training = trainingById.get(tidHex);
                const node = training?.dag?.[chapterIndex - 1];
                if (!training || !node) continue;
                const pids = Array.isArray(node.pids)
                    ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                    : [];
                const rawTitle = String(node.title || '').trim();
                const cleanedTitle = stripChapterPrefix(rawTitle) || rawTitle || `第 ${chapterIndex} 章`;
                const sem = inferChapterSemantics(cleanedTitle);
                const isHotspot = !isScratch && (isGespHotspotChapter(rawTitle) || isGespHotspotChapter(cleanedTitle));
                const roadmapUrl = isScratch
                    ? `/training/${tidHex}?part=${encodeURIComponent('练习')}#chapter-${chapterIndex}`
                    : `/training/${tidHex}?part=${encodeURIComponent('练习')}&gesp=${encodeURIComponent(level)}#chapter-${chapterIndex}`;
                roadmapCodeSpecs.push({
                    key: `roadmap:${tidHex}:${chapterIndex}`,
                    name: rawTitle || cleanedTitle,
                    kind: 'code',
                    isHotspot,
                    tagFamilies: sem.tagFamilies,
                    keywords: [...new Set([cleanedTitle, ...sem.keywords])],
                    trainingPids: pids,
                    targetCount: pids.length > 0 ? pids.length : computeTargetCount(0, isHotspot),
                    courseTitle: String(training.title || '').trim(),
                    roadmapUrl,
                });
            }
        }

        const roadmapTheorySpecs: SyllabusChapterSpec[] = [];
        if (plan.examScope !== 'code') {
            const matchedTheoryTrainings = (linkedTrainings || []).filter((t) => {
                const tid = trainingIdOf(t);
                const title = String(t?.title || '');
                if (!tid || !/理论/.test(title)) return false;
                if (explicitLinkedTrainingIdSet.size > 0) return explicitLinkedTrainingIdSet.has(tid);
                return true;
            });
            for (const t of matchedTheoryTrainings) {
                const tid = trainingIdOf(t);
                const pids = [...new Set(
                    (t.dag || []).flatMap((n) => Array.isArray(n?.pids) ? n.pids : [])
                        .map(Number)
                        .filter((n) => Number.isSafeInteger(n) && n > 0),
                )];
                const title = String(t.title || '配套理论训练').trim();
                const sem = inferChapterSemantics(title);
                roadmapTheorySpecs.push({
                    key: `roadmap:theory:${tid}`,
                    name: title,
                    kind: 'theory',
                    isHotspot: true,
                    tagFamilies: sem.tagFamilies,
                    keywords: [...new Set([title, ...sem.keywords])],
                    trainingPids: pids,
                    targetCount: pids.length > 0 ? pids.length : computeTargetCount(0, true),
                    courseTitle: '配套理论训练',
                    roadmapUrl: `/training/${tid}`,
                });
            }
            if (!roadmapTheorySpecs.length && !roadmapCodeSpecs.length) {
                if (isScratch) {
                    roadmapTheorySpecs.push(...buildScratchStageTheorySpecs(level as ScratchStageKey));
                } else {
                    roadmapTheorySpecs.push(...buildGespTheorySpecs(level));
                }
            }
        }

        const combined = [...roadmapCodeSpecs, ...roadmapTheorySpecs];
        if (combined.length > 0) {
            return combined.slice(0, MAX_SYLLABUS_CHAPTERS);
        }
    }

    const isCustomMode = plan.examTrack === 'CUSTOM' && plan.language !== 'scratch';
    if (isCustomMode) {
        const derivedMap = new Map<string, SyllabusChapterSpec>();
        for (const training of linkedTrainings || []) {
            for (const node of training?.dag || []) {
                const rawTitle = stripChapterPrefix(node?.title || '');
                const pids = Array.isArray(node?.pids)
                    ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                    : [];
                if (!rawTitle && !pids.length) continue;
                const title = rawTitle || `${String(training?.title || '课程').trim()} 章节`;
                const norm = normalizeChapterTitle(title);
                const existing = derivedMap.get(norm);
                if (existing) {
                    const pidSet = new Set(existing.trainingPids);
                    for (const pid of pids) pidSet.add(pid);
                    existing.trainingPids = [...pidSet];
                    existing.targetCount = computeTargetCount(existing.trainingPids.length, existing.isHotspot);
                } else if (derivedMap.size < MAX_SYLLABUS_CHAPTERS) {
                    const sem = inferChapterSemantics(title);
                    const isHotspot = isGespHotspotChapter(title);
                    derivedMap.set(norm, {
                        key: `custom:${derivedMap.size + 1}:${norm}`,
                        name: title,
                        kind: plan.examScope === 'theory' ? 'theory' : 'code',
                        isHotspot,
                        tagFamilies: sem.tagFamilies,
                        keywords: sem.keywords,
                        trainingPids: pids,
                        targetCount: computeTargetCount(pids.length, isHotspot),
                    });
                }
            }
        }

        if (derivedMap.size > 0) {
            return [...derivedMap.values()];
        }

        const fallbackNames = (plan.focusChapters && plan.focusChapters.length > 0)
            ? plan.focusChapters.slice(0, 12)
            : CORE_FALLBACK_CHAPTERS;

        return fallbackNames.map((rawName, idx) => {
            const name = stripChapterPrefix(rawName) || rawName;
            const sem = inferChapterSemantics(name);
            const isHotspot = isGespHotspotChapter(name);
            return {
                key: `custom:fb:${idx + 1}`,
                name,
                kind: plan.examScope === 'theory' ? 'theory' : 'code',
                isHotspot,
                tagFamilies: sem.tagFamilies,
                keywords: sem.keywords,
                trainingPids: [],
                targetCount: computeTargetCount(0, isHotspot),
            };
        });
    }

    if (plan.language === 'scratch') {
        const stageKey = resolveScratchStageKey(plan.examLevel);
        if (plan.examScope !== 'theory') {
            codeSpecs = buildScratchStageCodeSpecs(stageKey);
        }
        if (plan.examScope !== 'code') {
            theorySpecs = buildScratchStageTheorySpecs(stageKey);
        }
    } else if (plan.examTrack === 'GESP') {
        const level = EXAM_LEVEL_OPTIONS.GESP.some((o) => o.value === plan.examLevel) ? plan.examLevel : '1';
        if (plan.examScope !== 'theory') {
            codeSpecs = buildGespCodeSpecs(plan.language, level);
        }
        if (plan.examScope !== 'code') {
            theorySpecs = buildGespTheorySpecs(level);
        }
    } else if (plan.examTrack === 'CSP-J') {
        if (plan.examScope !== 'theory') {
            codeSpecs = CSP_J_CODE_CHAPTERS.map((item) => toSpec(item));
        }
        if (plan.examScope !== 'code') {
            theorySpecs = CSP_J_THEORY_CHAPTERS.map((item) => toSpec(item));
        }
    } else if (plan.examTrack === 'CSP-S' || plan.examTrack === 'NOIP') {
        if (plan.examScope !== 'theory') {
            const items = plan.examTrack === 'NOIP'
                ? [...CSP_S_CODE_CHAPTERS, NOIP_EXTRA_CHAPTER]
                : CSP_S_CODE_CHAPTERS;
            codeSpecs = items.map((item) => toSpec(item));
        }
        if (plan.examScope !== 'code') {
            theorySpecs = CSP_S_THEORY_CHAPTERS.map((item) => toSpec(item));
        }
    } else if (plan.examTrack === 'CIE') {
        const cieSpecs = buildCieSpecs(plan.language, plan.examLevel, plan.examScope);
        codeSpecs = cieSpecs.filter((s) => s.kind === 'code');
        theorySpecs = cieSpecs.filter((s) => s.kind === 'theory');
    }

    // 若单级别章节超过 24（例如 GESP 五级），优先保留热点章节、学生重点章节及全部理论专题
    const maxCodeSlots = Math.max(0, MAX_SYLLABUS_CHAPTERS - theorySpecs.length);
    if (codeSpecs.length > maxCodeSlots) {
        const mustKeep = new Set<number>();
        codeSpecs.forEach((spec, idx) => {
            if (spec.isHotspot || focusSet.has(normalizeChapterTitle(spec.name))) {
                mustKeep.add(idx);
            }
        });
        const kept: SyllabusChapterSpec[] = [];
        for (let i = 0; i < codeSpecs.length; i += 1) {
            if (mustKeep.has(i)) kept.push(codeSpecs[i]);
        }
        for (let i = 0; i < codeSpecs.length && kept.length < maxCodeSlots; i += 1) {
            if (!mustKeep.has(i)) kept.push(codeSpecs[i]);
        }
        // 保持原始考纲先后顺序
        const keptSet = new Set(kept);
        codeSpecs = codeSpecs.filter((s) => keptSet.has(s));
    }

    const specs: SyllabusChapterSpec[] = [...codeSpecs, ...theorySpecs];

    // 合并关联训练课程 DAG 中的章节题号池，并补充尚未覆盖的训练章节（总计不超过 24 章）
    const extraChapters = new Map<string, SyllabusChapterSpec>();
    for (const training of linkedTrainings || []) {
        for (const node of training?.dag || []) {
            const cleanedTitle = stripChapterPrefix(node?.title || '');
            const nodeNorm = normalizeChapterTitle(cleanedTitle);
            const pids = Array.isArray(node?.pids)
                ? [...new Set(node.pids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))]
                : [];
            if (!cleanedTitle && !pids.length) continue;

            const matchedSpec = specs.find((spec) => {
                if (!nodeNorm) return false;
                if (normalizeChapterTitle(spec.name) === nodeNorm) return true;
                return spec.keywords.some((kw) => normalizeChapterTitle(kw) === nodeNorm);
            });

            if (matchedSpec) {
                const mergedSet = new Set(matchedSpec.trainingPids);
                for (const pid of pids) mergedSet.add(pid);
                matchedSpec.trainingPids = [...mergedSet];
                matchedSpec.targetCount = computeTargetCount(matchedSpec.trainingPids.length, matchedSpec.isHotspot);
                continue;
            }

            if (!cleanedTitle) continue;
            const existingExtra = extraChapters.get(nodeNorm);
            if (existingExtra) {
                const mergedSet = new Set(existingExtra.trainingPids);
                for (const pid of pids) mergedSet.add(pid);
                existingExtra.trainingPids = [...mergedSet];
                existingExtra.targetCount = computeTargetCount(existingExtra.trainingPids.length, existingExtra.isHotspot);
            } else {
                const sem = inferChapterSemantics(cleanedTitle);
                const isHotspot = isGespHotspotChapter(cleanedTitle);
                extraChapters.set(nodeNorm, {
                    key: `linked:${extraChapters.size + 1}:${nodeNorm}`,
                    name: cleanedTitle,
                    kind: plan.examScope === 'theory' ? 'theory' : 'code',
                    isHotspot,
                    tagFamilies: sem.tagFamilies,
                    keywords: sem.keywords,
                    trainingPids: pids,
                    targetCount: computeTargetCount(pids.length, isHotspot),
                });
            }
        }
    }

    for (const extra of extraChapters.values()) {
        if (specs.length >= MAX_SYLLABUS_CHAPTERS) break;
        specs.push(extra);
    }

    return specs;
}

/** 6. 生成各赛道+等级对应的预设重点章节映射表（供规划配置面板动态渲染 chips） */
export function buildChapterPresetsMap(): Record<string, string[]> {
    const map: Record<string, string[]> = {};
    for (const [track, options] of Object.entries(EXAM_LEVEL_OPTIONS) as Array<[ExamTrack, Array<{ value: string; label: string }>]>) {
        for (const opt of options) {
            const scope: ExamScope = (track === 'CSP-J' || track === 'CSP-S')
                ? (opt.value === 'first' ? 'theory' : opt.value === 'second' ? 'code' : 'both')
                : 'both';
            const specs = buildSyllabusSpec({
                language: 'cpp',
                examTrack: track,
                examLevel: opt.value,
                examScope: scope,
            });
            map[`${track}:${opt.value}`] = specs.map((s) => s.name);
        }
    }
    return map;
}

/** 7. 推荐默认重点章节（热点优先，最多返回 6 项） */
export function defaultFocusChapterSuggestions(
    language: StudyLanguage,
    examTrack: ExamTrack,
    examLevel: string,
    examScope: ExamScope,
): string[] {
    const specs = buildSyllabusSpec({ language, examTrack, examLevel, examScope });
    const hotspots = specs.filter((s) => s.isHotspot).map((s) => s.name);
    const others = specs.filter((s) => !s.isHotspot).map((s) => s.name);
    return [...hotspots, ...others].slice(0, 6);
}

/** 9. 计算本周刷题/理论/错题复盘配额完成进度 */
export function computeWeeklyQuotaProgress(
    quota: WeeklyQuotaConfig,
    stats: { weekCodeSolved: number; weekTheorySolved: number; weekMistakesReviewed: number },
): WeeklyQuotaProgress {
    const codeTarget = Math.max(0, Math.floor(Number(quota?.code) || 0));
    const theoryTarget = Math.max(0, Math.floor(Number(quota?.theory) || 0));
    const reviewTarget = Math.max(0, Math.floor(Number(quota?.review) || 0));

    const codeDone = Math.max(0, Math.floor(Number(stats?.weekCodeSolved) || 0));
    const theoryDone = Math.max(0, Math.floor(Number(stats?.weekTheorySolved) || 0));
    const reviewDone = Math.max(0, Math.floor(Number(stats?.weekMistakesReviewed) || 0));

    const pctOf = (done: number, target: number) => (
        target > 0 ? clamp(Math.round((done / target) * 100), 0, 100) : (done > 0 ? 100 : 0)
    );

    const codePct = pctOf(codeDone, codeTarget);
    const theoryPct = pctOf(theoryDone, theoryTarget);
    const reviewPct = pctOf(reviewDone, reviewTarget);

    const activePcts: number[] = [];
    if (codeTarget > 0) activePcts.push(codePct);
    if (theoryTarget > 0) activePcts.push(theoryPct);
    if (reviewTarget > 0) activePcts.push(reviewPct);

    const overallPct = activePcts.length > 0
        ? Math.round(activePcts.reduce((sum, v) => sum + v, 0) / activePcts.length)
        : ((codeDone + theoryDone + reviewDone) > 0 ? 100 : 0);

    return {
        codeDone,
        codeTarget,
        codePct,
        theoryDone,
        theoryTarget,
        theoryPct,
        reviewDone,
        reviewTarget,
        reviewPct,
        overallPct,
    };
}

interface PreparedSpec {
    spec: SyllabusChapterSpec;
    pidSet: Set<number>;
    familySet: Set<string>;
    normName: string;
    normKeywords: string[];
}

function prepareSpecs(specs: SyllabusChapterSpec[]): PreparedSpec[] {
    return (specs || []).map((spec) => ({
        spec,
        pidSet: new Set(spec.trainingPids || []),
        familySet: new Set(spec.tagFamilies || []),
        normName: normalizeChapterTitle(spec.name),
        normKeywords: (spec.keywords || []).map(normalizeText).filter(Boolean),
    }));
}

/** 过于宽泛的通用大类家族：严禁仅凭它们把无关错题或公共杂题归入具体考纲章节（如「图形输出」）。 */
const BROAD_TAG_FAMILIES = new Set(['basic', 'enumerate']);

export interface ExamDifficultyBand {
    min: number;
    max: number;
    preferred: number;
    gespLevel?: string;
    scale?: 'luogu' | 'scratch';
}

/**
 * 解析目标考级 / 竞赛对应的真题标准难度边界：
 * - C++ / Python：站内 1~7 级洛谷梯度（1=入门, 2=普及−, 3=普及/提高−, 4=普及+/提高, 5=提高+/省选−, 6=省选/NOI−, 7=NOI/NOI+/CTSC）
 * - Scratch：站内 1~5 级图形化梯度（1=启蒙, 2=入门, 3=基础, 4=进阶, 5=挑战；其中 5=挑战 归为超纲拔高 1:1 折抵）
 */
export function resolveExamDifficultyBand(
    examTrack?: ExamTrack | string | null,
    examLevel?: string | null,
    language?: StudyLanguage | string | null,
): ExamDifficultyBand | null {
    const lang = String(language || '').trim().toLowerCase();
    if (lang === 'scratch') {
        const stage = resolveScratchStageKey(examLevel);
        const scratchBandMap: Record<ScratchStageKey, ExamDifficultyBand> = {
            '1': { min: 1, max: 2, preferred: 2, scale: 'scratch' },
            '2': { min: 1, max: 3, preferred: 2, scale: 'scratch' },
            '3': { min: 2, max: 4, preferred: 3, scale: 'scratch' },
            '4': { min: 2, max: 4, preferred: 4, scale: 'scratch' },
        };
        return scratchBandMap[stage];
    }
    const track = String(examTrack || '').trim().toUpperCase();
    const lv = String(examLevel || '').trim();
    if (!track || track === 'CUSTOM') return null;

    if (track === 'GESP') {
        const levelMap: Record<string, ExamDifficultyBand> = {
            '1': { min: 1, max: 1, preferred: 1, gespLevel: '1' },
            '2': { min: 1, max: 2, preferred: 1, gespLevel: '2' },
            '3': { min: 1, max: 2, preferred: 2, gespLevel: '3' },
            '4': { min: 1, max: 3, preferred: 2, gespLevel: '4' },
            '5': { min: 2, max: 3, preferred: 3, gespLevel: '5' },
            '6': { min: 2, max: 4, preferred: 3, gespLevel: '6' },
            '7': { min: 3, max: 4, preferred: 4, gespLevel: '7' },
            '8': { min: 3, max: 5, preferred: 4, gespLevel: '8' },
        };
        return levelMap[lv] || null;
    }
    if (track === 'CSP-J') return { min: 1, max: 3, preferred: 2 };
    if (track === 'CSP-S') return { min: 3, max: 5, preferred: 4 };
    if (track === 'NOIP') return { min: 4, max: 6, preferred: 5 };
    if (track === 'CIE') {
        if (lv === '1' || lv === '2') return { min: 1, max: 2, preferred: 1 };
        if (lv === '3' || lv === '4') return { min: 2, max: 3, preferred: 2 };
        if (lv === '5' || lv === '6') return { min: 3, max: 4, preferred: 3 };
        return { min: 1, max: 3, preferred: 2 };
    }
    return null;
}

function isWithinDifficultyBand(pdoc: any, band: ExamDifficultyBand | null): boolean {
    if (!band || !pdoc) return true;
    if (isObjectiveDoc(pdoc)) return true;
    const diff = Number(pdoc?.difficulty) || 0;
    if (diff <= 0) return true;
    return diff >= band.min && diff <= band.max;
}

/** 判断题目是否达到本考级上限难度（>= band.max，做对超纲拔高题同样计入高难达标） */
export function isCoreExamProblem(pdoc: any, band: ExamDifficultyBand | null): boolean {
    if (!band || !pdoc || isObjectiveDoc(pdoc)) return false;
    const diff = Number(pdoc?.difficulty) || 0;
    return diff >= band.max;
}

/** 判断题目是否带有官方真题标签（不含客观题） */
export function isOfficialExamProblem(pdoc: any): boolean {
    if (!pdoc || isObjectiveDoc(pdoc)) return false;
    const tags: string[] = Array.isArray(pdoc?.tag) ? pdoc.tag : [];
    return tags.some((t) => /官方真题|真题/i.test(String(t || '')));
}

/** 判断题目是否属于本考级上限难度（>= band.max）的官方真题 */
export function isOfficialCoreExamProblem(pdoc: any, band: ExamDifficultyBand | null): boolean {
    if (!isCoreExamProblem(pdoc, band)) return false;
    return isOfficialExamProblem(pdoc);
}

export const CHAPTER_SIZE_TIER_LABELS: Record<ChapterSizeTier, string> = {
    L1: '常规小章',
    L2: '重点中章',
    L3: '高频大章',
    L4: '压轴巨章',
};

export interface TierMatrixRule {
    cap: number;
    coreFloor: number;
    officialFloor: number;
}

const TIER_MATRIX_BY_STAGE: Record<'basic' | 'core' | 'advanced', Record<ChapterSizeTier, TierMatrixRule>> = {
    // 基础熟练段（band.max <= 2：GESP 1~3 / CIE 1~2）
    basic: {
        L1: { cap: 10, coreFloor: 2, officialFloor: 1 },
        L2: { cap: 15, coreFloor: 3, officialFloor: 2 },
        L3: { cap: 22, coreFloor: 5, officialFloor: 4 },
        L4: { cap: 30, coreFloor: 6, officialFloor: 5 },
    },
    // 核心算法段（band.max === 3：GESP 4~5 / CSP-J / CIE 3~4）
    core: {
        L1: { cap: 8, coreFloor: 2, officialFloor: 1 },
        L2: { cap: 13, coreFloor: 3, officialFloor: 2 },
        L3: { cap: 18, coreFloor: 4, officialFloor: 3 },
        L4: { cap: 24, coreFloor: 5, officialFloor: 4 },
    },
    // 高阶难题段（band.max >= 4：GESP 6~8 / CSP-S / NOIP / CIE 5~6）
    advanced: {
        L1: { cap: 6, coreFloor: 2, officialFloor: 1 },
        L2: { cap: 10, coreFloor: 3, officialFloor: 2 },
        L3: { cap: 14, coreFloor: 4, officialFloor: 3 },
        L4: { cap: 18, coreFloor: 5, officialFloor: 4 },
    },
};

const PREV_SIZE_TIER: Record<ChapterSizeTier, ChapterSizeTier | null> = {
    L1: null,
    L2: 'L1',
    L3: 'L2',
    L4: 'L3',
};

export function getTierMatrixRule(bandMax: number, tier: ChapterSizeTier): TierMatrixRule {
    const stage: 'basic' | 'core' | 'advanced' = bandMax <= 2 ? 'basic' : bandMax === 3 ? 'core' : 'advanced';
    return TIER_MATRIX_BY_STAGE[stage][tier];
}

/**
 * 官方真题驱动的章节体量 4 档自动定档（普通练习题增删零抖动）：
 * - 若 spec.tierOverride 存在，直接使用教研手动覆写档位；
 * - L4 压轴巨章：本章官方真题 >= 6（或教研高频且 >= 5）；
 * - L3 高频大章：本章官方真题 >= 4，或本级真题 >= 12 且本章占比 >= 15%（且 >= 3）；
 * - L2 重点中章：本章官方真题 >= 2，或为高频/重点章；
 * - L1 常规小章：其余章节。
 */
export function resolveChapterSizeTier(options: {
    spec: SyllabusChapterSpec;
    officialInPool: number;
    totalLevelOfficial?: number;
    isFocused?: boolean;
}): ChapterSizeTier {
    if (options.spec.tierOverride) return options.spec.tierOverride;
    const official = Math.max(0, Number(options.officialInPool) || 0);
    const totalLevel = Math.max(0, Number(options.totalLevelOfficial) || 0);
    const share = totalLevel > 0 ? official / totalLevel : 0;
    if (official >= 6 || (options.spec.isHotspot && official >= 5)) return 'L4';
    if (official >= 4 || (totalLevel >= 12 && share >= 0.15 && official >= 3)) return 'L3';
    if (official >= 2 || options.spec.isHotspot || options.isFocused) return 'L2';
    return 'L1';
}

/**
 * 判断章节是否属于「作品轨」（Scratch 实操作品章 或 Python GESP 1 级海龟绘图作品章）：
 * 作品轨与算法轨共用底层掌握度/错题/棘轮/三段紫钻引擎，但采用独立的作品制达标参数与单位（「个作品」）。
 */
export function isArtworkTrackChapter(
    spec: Pick<SyllabusChapterSpec, 'kind' | 'name'>,
    language?: StudyLanguage | string | null,
    band?: ExamDifficultyBand | null,
): boolean {
    if (spec.kind !== 'code') return false;
    const lang = String(language || '').trim().toLowerCase();
    if (lang === 'scratch' || band?.scale === 'scratch') return true;
    if (isPythonGesp1TurtleChapter(spec.name)) return true;
    return false;
}

/**
 * 按「引擎同构、参数分轨」原则计算单章通关目标：
 * - 算法轨（C++ / Python 2~8 级算法章）：按「4 档体量（官方真题驱动）× 3 级别难度段」矩阵计算 cap / 高难保底 / 真题保底；
 * - 作品轨（Scratch 4 阶段实操章 / Python 1 级海龟绘图章）：
 *   - Scratch：使用 5 级图形化梯度（启蒙/入门/基础/进阶/挑战），2 档作品上限（L1 封顶 4 / L2 封顶 6），题池有才卡保底，真题池 ≥ 2 才卡 1；
 *   - Python 海龟：固定 L1 封顶 4 个作品、难度保底 ≤ 1、不卡真题；
 * - 小题库自然封顶为 min(有效题池, cap)；理论专题按套封顶 8 套。
 */
export function computeDifficultyAwareChapterTarget(
    spec: SyllabusChapterSpec,
    pdictByDocId: Record<number, any>,
    band: ExamDifficultyBand | null,
    isFocused: boolean,
    context?: { totalLevelOfficial?: number; language?: StudyLanguage },
): {
    targetCount: number;
    poolCount: number;
    effectivePool: number;
    stretchCount: number;
    coreTargetCount: number;
    officialCoreTargetCount: number;
    coreDifficultyLabel: string;
    sizeTier: ChapterSizeTier;
    sizeTierLabel: string;
    officialPoolCount: number;
    isArtwork: boolean;
} {
    const poolPids = Array.isArray(spec.trainingPids) ? spec.trainingPids : [];
    const poolCount = poolPids.length;
    const isScratchArtwork = spec.kind === 'code' && (context?.language === 'scratch' || band?.scale === 'scratch');
    const isPythonTurtle = spec.kind === 'code' && !isScratchArtwork && isPythonGesp1TurtleChapter(spec.name);
    const isArtwork = isScratchArtwork || isPythonTurtle;

    if (!band) {
        const sizeTier: ChapterSizeTier = spec.tierOverride || ((spec.isHotspot || isFocused) ? 'L2' : 'L1');
        return {
            targetCount: Math.max(1, spec.targetCount || 3),
            poolCount,
            effectivePool: poolCount,
            stretchCount: 0,
            coreTargetCount: 0,
            officialCoreTargetCount: 0,
            coreDifficultyLabel: '',
            sizeTier,
            sizeTierLabel: CHAPTER_SIZE_TIER_LABELS[sizeTier],
            officialPoolCount: 0,
            isArtwork,
        };
    }
    if (spec.kind === 'theory') {
        const base = poolCount > 0 ? poolCount : (spec.targetCount || 3);
        const sizeTier: ChapterSizeTier = spec.tierOverride || ((spec.isHotspot || isFocused) ? 'L2' : 'L1');
        return {
            targetCount: Math.max(1, Math.min(base, 8)),
            poolCount,
            effectivePool: poolCount,
            stretchCount: 0,
            coreTargetCount: 0,
            officialCoreTargetCount: 0,
            coreDifficultyLabel: '',
            sizeTier,
            sizeTierLabel: CHAPTER_SIZE_TIER_LABELS[sizeTier],
            officialPoolCount: 0,
            isArtwork: false,
        };
    }

    const coreDifficultyLabel = band.scale === 'scratch'
        ? (scratchDifficultyLabel(band.max) || difficultyLabel(band.max))
        : difficultyLabel(band.max);
    let inBandCount = 0;
    let stretchCount = 0;
    let coreAvailable = 0;
    let officialCoreAvailable = 0;
    let officialPoolCount = 0;
    for (const pid of poolPids) {
        const pdoc = pdictByDocId?.[pid];
        const diff = Number(pdoc?.difficulty) || 0;
        if (diff > band.max) {
            stretchCount += 1;
        } else {
            inBandCount += 1;
        }
        if (pdoc && isOfficialExamProblem(pdoc)) {
            officialPoolCount += 1;
        }
        if (pdoc && isCoreExamProblem(pdoc, band)) {
            coreAvailable += 1;
            if (isOfficialCoreExamProblem(pdoc, band)) {
                officialCoreAvailable += 1;
            }
        }
    }

    let sizeTier: ChapterSizeTier;
    let cap: number;
    let coreFloor: number;
    let officialFloor: number;

    if (isScratchArtwork) {
        // Scratch 作品轨：收敛为 L1(常规 4 作品) / L2(重点 6 作品) 两档，题池有才卡保底，真题池 >= 2 才卡 1
        sizeTier = spec.tierOverride || ((officialPoolCount >= 2 || spec.isHotspot || isFocused) ? 'L2' : 'L1');
        cap = sizeTier === 'L1' ? 4 : 6;
        coreFloor = band.max <= 3 ? 1 : (sizeTier === 'L2' ? 2 : 1);
        officialFloor = officialCoreAvailable >= 2 ? 1 : 0;
    } else if (isPythonTurtle) {
        // Python 1 级海龟作品章：固定 L1 封顶 4 个作品、难度保底 <= 1、不卡真题
        sizeTier = spec.tierOverride || 'L1';
        cap = 4;
        coreFloor = 1;
        officialFloor = 0;
    } else {
        sizeTier = resolveChapterSizeTier({
            spec,
            officialInPool: officialPoolCount,
            totalLevelOfficial: context?.totalLevelOfficial,
            isFocused,
        });
        const rule = getTierMatrixRule(band.max, sizeTier);
        cap = rule.cap;
        coreFloor = rule.coreFloor;
        officialFloor = rule.officialFloor;
    }

    const sizeTierLabel = CHAPTER_SIZE_TIER_LABELS[sizeTier];

    if (poolCount === 0) {
        return {
            targetCount: Math.max(1, Math.min(spec.targetCount || 3, cap)),
            poolCount: 0,
            effectivePool: 0,
            stretchCount: 0,
            coreTargetCount: 0,
            officialCoreTargetCount: 0,
            coreDifficultyLabel,
            sizeTier,
            sizeTierLabel,
            officialPoolCount: 0,
            isArtwork,
        };
    }

    const effectivePool = inBandCount > 0 ? inBandCount : poolCount;
    const targetCount = Math.max(1, Math.min(effectivePool, cap));
    const coreTargetCount = coreAvailable > 0 ? Math.min(coreAvailable, targetCount, coreFloor) : 0;
    const officialCoreTargetCount = officialCoreAvailable > 0
        ? Math.min(officialCoreAvailable, coreTargetCount, officialFloor)
        : 0;
    return {
        targetCount,
        poolCount,
        effectivePool,
        stretchCount,
        coreTargetCount,
        officialCoreTargetCount,
        coreDifficultyLabel,
        sizeTier,
        sizeTierLabel,
        officialPoolCount,
        isArtwork,
    };
}

/** 严格判断一道题目是否属于指定考纲章节（宁缺毋滥，禁止用 basic/enumerate 宽泛大类强行匹配）。 */
function scoreProblemForChapterStrict(ps: PreparedSpec, pdoc: any): number {
    if (!pdoc) return 0;
    const docId = Number(pdoc?.docId) || 0;
    if (docId > 0 && ps.pidSet.has(docId)) return 10;

    const pdocKind: 'code' | 'theory' = isObjectiveDoc(pdoc) ? 'theory' : 'code';
    if (pdocKind !== ps.spec.kind) return 0;

    const meta = extractTagsMeta(pdoc);
    const normTags = meta.tags.map(normalizeText).filter(Boolean);
    const normTitle = normalizeText(String(pdoc?.title || ''));
    const normTopic = normalizeText(meta.theoryTopic);

    let score = 0;
    if (normTopic && ps.normKeywords.includes(normTopic)) {
        score += 8;
    }
    if (ps.normName && (normTags.some((t) => t === ps.normName) || (ps.normName.length >= 2 && normTitle.includes(ps.normName)))) {
        score += 7;
    }
    for (const kw of ps.normKeywords) {
        if (kw.length < 2) continue;
        if (normTags.some((t) => t === kw || t.includes(kw))) {
            score += 6;
            break;
        }
        if (normTitle.includes(kw)) {
            score += 4;
            break;
        }
    }

    if (score > 0) return score;

    // 仅当章节属于非宽泛专项家族（如 dp/graph/sort/prefix 等，不含 basic/enumerate）时，允许精准同家族匹配
    const specificFamilies = [...ps.familySet].filter((f) => !BROAD_TAG_FAMILIES.has(f));
    if (specificFamilies.length > 0 && specificFamilies.length === ps.familySet.size) {
        for (const sf of specificFamilies) {
            if (meta.tagFamilies.includes(sf)) return 3;
        }
    }
    return 0;
}

const TURTLE_GENERIC_KEYWORDS = new Set(['turtle', '海龟', '海龟绘图', 'turtle指令与图形绘制']);

function matchItemToSpecKeys(
    prepared: PreparedSpec[],
    item: {
        pid: number;
        kind: 'code' | 'theory';
        tags: string[];
        title: string;
        tagFamilies: string[];
        theoryTopic: string;
    },
): string[] {
    const strongKeys: string[] = [];
    const specificTurtleKeys: string[] = [];
    const genericTurtleKeys: string[] = [];
    const familyKeys: string[] = [];
    const normTags = item.tags.map(normalizeText).filter(Boolean);
    const normTitle = normalizeText(item.title);
    const normTopic = normalizeText(item.theoryTopic);
    const itemHasTurtle = normTags.some((t) => /turtle|海龟/i.test(t)) || /turtle|海龟/i.test(normTitle);

    for (const ps of prepared) {
        if (item.pid > 0 && ps.pidSet.has(item.pid)) {
            strongKeys.push(ps.spec.key);
            continue;
        }
        // 已绑定明确路线图/课程题单（trainingPids 非空）的章节，严格只统计本题单内题目，
        // 禁止通过宽泛大类（如 dp / tree / graph）或模糊关键词将章外题广播进来导致一题多算。
        if (ps.pidSet.size > 0) {
            continue;
        }
        const isTurtleChapter = ps.normKeywords.includes('turtle') || ps.normKeywords.includes('海龟');
        const isTurtleCrossKind = item.kind === 'theory'
            && ps.spec.kind === 'code'
            && itemHasTurtle
            && isTurtleChapter;
        if (ps.spec.kind !== item.kind && !isTurtleCrossKind) continue;

        let strongHit = false;
        let specificTurtleHit = false;
        if (normTopic && ps.normKeywords.includes(normTopic)) {
            strongHit = true;
            if (isTurtleChapter && !TURTLE_GENERIC_KEYWORDS.has(normTopic)) specificTurtleHit = true;
        }
        if (!strongHit && ps.normName && (normTags.some((t) => t === ps.normName) || (ps.normName.length >= 2 && normTitle.includes(ps.normName)))) {
            strongHit = true;
            if (isTurtleChapter) specificTurtleHit = true;
        }
        if (!strongHit || (isTurtleChapter && !specificTurtleHit)) {
            for (const kw of ps.normKeywords) {
                const matched = normTags.some((t) => t === kw || (kw.length >= 2 && t.includes(kw)))
                    || (kw.length >= 2 && normTitle.includes(kw));
                if (!matched) continue;
                strongHit = true;
                if (isTurtleChapter && !TURTLE_GENERIC_KEYWORDS.has(kw)) {
                    specificTurtleHit = true;
                    break;
                }
                if (!isTurtleChapter) break;
            }
        }

        if (strongHit) {
            if (isTurtleChapter) {
                if (specificTurtleHit) specificTurtleKeys.push(ps.spec.key);
                else genericTurtleKeys.push(ps.spec.key);
            } else {
                strongKeys.push(ps.spec.key);
            }
        } else if (!isTurtleCrossKind) {
            // 严禁仅靠 basic / enumerate 这类宽泛大类把无关错题误归入具体考纲章节（如「图形输出」「嵌套循环」）
            const specificChapterFamilies = [...ps.familySet].filter((f) => !BROAD_TAG_FAMILIES.has(f));
            if (
                specificChapterFamilies.length > 0
                && specificChapterFamilies.length === ps.familySet.size
                && item.tagFamilies.some((f) => specificChapterFamilies.includes(f))
            ) {
                familyKeys.push(ps.spec.key);
            }
        }
    }

    const turtleKeys = specificTurtleKeys.length > 0 ? specificTurtleKeys : genericTurtleKeys;
    const allStrongKeys = [...strongKeys, ...turtleKeys];
    return allStrongKeys.length > 0 ? allStrongKeys : familyKeys;
}

/** 10. 计算考纲章节覆盖与掌握矩阵 */
export function computeSyllabusMatrix(options: {
    specs: SyllabusChapterSpec[];
    solvedPdocs: any[];
    activeMistakes: StudyMistakeDoc[];
    focusChapters: string[];
    mistakesBaseUrl: string;
    uidQuery: string;
    problemUrlOf: (pdoc: any) => string;
    pdictByDocId: Record<number, any>;
    difficultyBand?: ExamDifficultyBand | null;
    claimedRewardKeys?: readonly string[];
    language?: StudyLanguage;
}): { summary: StudyAnalyticsView['syllabusSummary']; chapters: SyllabusChapterRow[] } {
    const prepared = prepareSpecs(options.specs || []);
    const focusNormSet = new Set((options.focusChapters || []).map(normalizeChapterTitle).filter(Boolean));
    const solvedPidSet = new Set<number>();
    const difficultyBand = options.difficultyBand ?? null;
    const claimedKeySet = new Set<string>(options.claimedRewardKeys || []);
    const language = options.language ?? (difficultyBand?.scale === 'scratch' ? 'scratch' : undefined);

    // 统计本级所有编程章节的官方真题总量（用于 L3 真题占比 >= 15% 判定）
    let totalLevelOfficial = 0;
    for (const { spec } of prepared) {
        if (spec.kind !== 'code') continue;
        for (const pid of spec.trainingPids || []) {
            if (isOfficialExamProblem(options.pdictByDocId?.[pid])) {
                totalLevelOfficial += 1;
            }
        }
    }

    const solvedByKey = new Map<string, Set<number>>();
    const coreSolvedByKey = new Map<string, Set<number>>();
    const officialCoreSolvedByKey = new Map<string, Set<number>>();
    const mistakesByKey = new Map<string, StudyMistakeDoc[]>();
    for (const ps of prepared) {
        solvedByKey.set(ps.spec.key, new Set<number>());
        coreSolvedByKey.set(ps.spec.key, new Set<number>());
        officialCoreSolvedByKey.set(ps.spec.key, new Set<number>());
        mistakesByKey.set(ps.spec.key, []);
    }

    for (const pdoc of options.solvedPdocs || []) {
        const docId = Number(pdoc?.docId);
        if (!Number.isSafeInteger(docId) || docId <= 0) continue;
        solvedPidSet.add(docId);
        const meta = extractTagsMeta(pdoc);
        const kind: 'code' | 'theory' = isObjectiveDoc(pdoc) ? 'theory' : 'code';
        const matchedKeys = matchItemToSpecKeys(prepared, {
            pid: docId,
            kind,
            tags: meta.tags,
            title: String(pdoc?.title || ''),
            tagFamilies: meta.tagFamilies,
            theoryTopic: meta.theoryTopic,
        });
        const isCore = isCoreExamProblem(pdoc, difficultyBand);
        const isOfficialCore = isCore && isOfficialCoreExamProblem(pdoc, difficultyBand);
        for (const key of matchedKeys) {
            solvedByKey.get(key)?.add(docId);
            if (isCore) coreSolvedByKey.get(key)?.add(docId);
            if (isOfficialCore) officialCoreSolvedByKey.get(key)?.add(docId);
        }
    }

    for (const m of options.activeMistakes || []) {
        if (!m || m.archived) continue;
        const pdoc = options.pdictByDocId?.[m.pid];
        const pdocMeta = pdoc ? extractTagsMeta(pdoc) : null;
        const kind: 'code' | 'theory' = m.kind === 'objective' ? 'theory' : 'code';
        const combinedFamilies = [...new Set([...(m.tagFamilies || []), ...(pdocMeta?.tagFamilies || [])])];
        const title = [String(pdoc?.title || ''), String(m.questionPreview || '')].filter(Boolean).join(' ');
        const matchedKeys = matchItemToSpecKeys(prepared, {
            pid: Number(m.pid) || 0,
            kind,
            tags: pdocMeta?.tags || [],
            title,
            tagFamilies: combinedFamilies,
            theoryTopic: m.theoryTopic || pdocMeta?.theoryTopic || '',
        });
        for (const key of matchedKeys) {
            mistakesByKey.get(key)?.push(m);
        }
    }

    let solidCount = 0;
    let progressingCount = 0;
    let weakCount = 0;
    let unstartedCount = 0;
    let hotspotGapCount = 0;

    const chapters: SyllabusChapterRow[] = prepared.map(({ spec }) => {
        const isFocused = focusNormSet.has(normalizeChapterTitle(spec.name));
        const solvedCount = solvedByKey.get(spec.key)?.size || 0;
        const coreSolvedCount = coreSolvedByKey.get(spec.key)?.size || 0;
        const officialCoreSolvedCount = officialCoreSolvedByKey.get(spec.key)?.size || 0;
        const matchedMistakes = mistakesByKey.get(spec.key) || [];
        const mistakeCount = matchedMistakes.length;
        const unmasteredCount = matchedMistakes.filter((m) => m.status === 'unmastered').length;
        const consolidatingCount = matchedMistakes.filter((m) => m.status === 'consolidating').length;
        const computed = computeDifficultyAwareChapterTarget(
            spec,
            options.pdictByDocId,
            difficultyBand,
            isFocused,
            { totalLevelOfficial, language },
        );
        let targetCount = computed.targetCount;
        const { poolCount, effectivePool, stretchCount, coreDifficultyLabel, sizeTier, sizeTierLabel, officialPoolCount, isArtwork } = computed;
        let coreTargetCount = computed.coreTargetCount;
        let officialCoreTargetCount = computed.officialCoreTargetCount;

        const s3Claimed = claimedKeySet.has(`ch:${spec.key}`);
        const s2Claimed = claimedKeySet.has(`ch:${spec.key}:s2`);
        let ratchetLocked = false;

        // 快达标（s2）在途学生保护锁：若已领 s2 且因真题入库升档导致目标上升，回退 1 档避免临门一脚被拉长
        if (s2Claimed && !s3Claimed && spec.kind === 'code' && difficultyBand) {
            const prevTier = PREV_SIZE_TIER[sizeTier];
            if (prevTier) {
                const prevRule = isArtwork
                    ? { cap: 4, coreFloor: 1, officialFloor: 0 }
                    : getTierMatrixRule(difficultyBand.max, prevTier);
                const prevTarget = effectivePool > 0
                    ? Math.max(1, Math.min(effectivePool, prevRule.cap))
                    : Math.max(1, Math.min(spec.targetCount || 3, prevRule.cap));
                if (prevTarget < targetCount && solvedCount >= Math.ceil(prevTarget * 0.6)) {
                    targetCount = prevTarget;
                    coreTargetCount = Math.min(coreTargetCount, prevRule.coreFloor, targetCount);
                    officialCoreTargetCount = Math.min(officialCoreTargetCount, coreTargetCount, prevRule.officialFloor);
                    ratchetLocked = true;
                }
            }
        }

        const coreDeficit = Math.max(0, coreTargetCount - coreSolvedCount);
        const officialCoreDeficit = Math.max(0, officialCoreTargetCount - officialCoreSolvedCount);
        const needsHigherDifficulty = coreDeficit > 0 || officialCoreDeficit > 0;
        const dynamicIsHotspot = Boolean(spec.isHotspot || sizeTier === 'L3' || sizeTier === 'L4');

        let masteryPct = 0;
        let status: ChapterMasteryStatus;
        if (solvedCount === 0 && mistakeCount === 0) {
            status = 'unstarted';
            masteryPct = 0;
        } else {
            const baseProgress = Math.min(1, solvedCount / targetCount);
            const penalty = (unmasteredCount * 1.5 + consolidatingCount * 0.5) / (targetCount + 1);
            masteryPct = Math.round(clamp((baseProgress - penalty) * 100, 0, 100));
            if (unmasteredCount > 0) masteryPct = Math.min(masteryPct, 75);
            if (consolidatingCount > 0) masteryPct = Math.min(masteryPct, 84);
            if (needsHigherDifficulty) masteryPct = Math.min(masteryPct, 84);

            if (
                unmasteredCount >= 2
                || (unmasteredCount >= 1 && solvedCount < targetCount)
                || masteryPct < 45
            ) {
                status = 'weak';
            } else if (
                unmasteredCount === 0
                && consolidatingCount === 0
                && !needsHigherDifficulty
                && (solvedCount >= targetCount || masteryPct >= 85)
            ) {
                status = 'solid';
            } else {
                status = 'progressing';
            }
        }

        // 已通关（s3）防倒退永久锁：已领本章通关奖的学生永不因后续新增真题/升档被剥夺已通关状态
        if (s3Claimed) {
            status = 'solid';
            masteryPct = Math.max(masteryPct, 85);
            ratchetLocked = true;
        }

        if (status === 'solid') solidCount += 1;
        else if (status === 'progressing') progressingCount += 1;
        else if (status === 'weak') weakCount += 1;
        else unstartedCount += 1;

        if (dynamicIsHotspot && (status === 'weak' || status === 'unstarted')) {
            hotspotGapCount += 1;
        }

        const matchedPids = [...new Set(
            matchedMistakes
                .map((m) => Number(m.pid))
                .filter((n) => Number.isSafeInteger(n) && n > 0),
        )].sort((a, b) => a - b);

        const filterParams: Record<string, string> = matchedPids.length > 0
            ? {
                pids: matchedPids.slice(0, 80).join(','),
                chapter: spec.name,
                ...(spec.kind === 'theory' ? { kind: 'objective' } : {}),
            }
            : spec.kind === 'theory'
                ? { kind: 'objective' }
                : spec.tagFamilies[0]
                    ? { family: spec.tagFamilies[0] }
                    : { q: spec.name };
        const mistakeFilterUrl = buildMistakesFilterUrl(options.mistakesBaseUrl, options.uidQuery, filterParams);

        // 推荐去刷题链接：路线图直达章节优先 -> 未做关联课程题 -> 首个关联课程题 -> 题库关键词检索
        let practiceUrl = `/dtoj/p?q=${encodeURIComponent(spec.name)}`;
        let practiceTitle = `去题库刷「${spec.name}」`;
        if (spec.roadmapUrl) {
            practiceUrl = spec.roadmapUrl;
            practiceTitle = `前往路线图章节：${spec.courseTitle ? `${spec.courseTitle} · ` : ''}${spec.name}`;
        } else {
            const unattemptedPid = (spec.trainingPids || []).find((pid) => !solvedPidSet.has(pid) && options.pdictByDocId?.[pid]);
            const fallbackTrainingPid = (spec.trainingPids || []).find((pid) => options.pdictByDocId?.[pid]);
            const chosenPid = unattemptedPid ?? fallbackTrainingPid ?? (spec.trainingPids || [])[0];
            if (chosenPid) {
                const chosenDoc = options.pdictByDocId?.[chosenPid];
                if (chosenDoc) {
                    practiceUrl = options.problemUrlOf(chosenDoc);
                    practiceTitle = String(chosenDoc.title || `P${chosenPid}`);
                } else {
                    practiceUrl = `/p/${chosenPid}`;
                    practiceTitle = `题号 #${chosenPid}`;
                }
            }
        }

        const statusMeta = CHAPTER_STATUS_META[status];
        return {
            key: spec.key,
            name: spec.name,
            kind: spec.kind,
            kindLabel: spec.kind === 'theory' ? '理论专题' : '编程实操',
            courseTitle: spec.courseTitle,
            roadmapUrl: spec.roadmapUrl,
            isHotspot: dynamicIsHotspot,
            isFocused,
            tagFamilies: [...spec.tagFamilies],
            solvedCount,
            mistakeCount,
            unmasteredCount,
            consolidatingCount,
            targetCount,
            poolCount,
            stretchCount,
            coreDifficultyLabel,
            coreTargetCount,
            coreSolvedCount,
            coreDeficit,
            officialCoreTargetCount,
            officialCoreSolvedCount,
            officialCoreDeficit,
            sizeTier,
            sizeTierLabel,
            officialPoolCount,
            ratchetLocked,
            isArtwork,
            masteryPct,
            status,
            statusLabel: statusMeta.label,
            statusTone: statusMeta.tone,
            mistakeFilterUrl,
            practiceUrl,
            practiceTitle,
        };
    });

    const totalChapters = chapters.length;
    const coveragePct = totalChapters > 0
        ? Math.round(chapters.reduce((sum, ch) => sum + ch.masteryPct, 0) / totalChapters)
        : 0;

    return {
        summary: {
            totalChapters,
            solidCount,
            progressingCount,
            weakCount,
            unstartedCount,
            coveragePct,
            hotspotGapCount,
        },
        chapters,
    };
}

/** 11. 计算难度阶梯分布（C++/Python 为 1~7 级洛谷梯度；Scratch 为 1~5 级图形化梯度：启蒙/入门/基础/进阶/挑战） */
export function computeDifficultyLadder(
    solvedPdocs: any[],
    activeMistakes: StudyMistakeDoc[],
    language?: StudyLanguage,
): DifficultyLadderRow[] {
    const labels: readonly string[] = language === 'scratch'
        ? scratchDifficultyLabels.map((_, idx) => scratchDifficultyLabel(idx + 1) || scratchDifficultyLabels[idx])
        : DIFFICULTY_LABELS;
    const rows: DifficultyLadderRow[] = labels.map((label, idx) => ({
        level: idx + 1,
        label,
        solvedCount: 0,
        mistakeCount: 0,
        unmasteredCount: 0,
    }));

    const seenSolved = new Set<number>();
    for (const pdoc of solvedPdocs || []) {
        const docId = Number(pdoc?.docId);
        if (Number.isSafeInteger(docId) && docId > 0) {
            if (seenSolved.has(docId)) continue;
            seenSolved.add(docId);
        }
        const lv = Number(pdoc?.difficulty);
        if (Number.isInteger(lv) && lv >= 1 && lv <= rows.length) {
            rows[lv - 1].solvedCount += 1;
        }
    }

    for (const m of activeMistakes || []) {
        if (!m || m.archived) continue;
        const lv = Number(m.difficulty);
        if (Number.isInteger(lv) && lv >= 1 && lv <= rows.length) {
            rows[lv - 1].mistakeCount += 1;
            if (m.status === 'unmastered') rows[lv - 1].unmasteredCount += 1;
        }
    }

    return rows;
}

/** 12. 计算近 8 周（UTC+8 周一为界）AC 刷题量与错题新增/掌握趋势 */
export function computeGrowthTrend8Weeks(
    solvedEvents: Array<{ atMs: number; pid: number }>,
    mistakes: StudyMistakeDoc[],
    nowMs?: number,
): GrowthTrendPoint[] {
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const thisWeekStart = startOfWeekUtc8(now);
    const firstWeekStart = thisWeekStart - 7 * WEEK_MS;

    const solvedSets = Array.from({ length: 8 }, () => new Set<number>());
    const points: GrowthTrendPoint[] = Array.from({ length: 8 }, (_, idx) => {
        const startMs = firstWeekStart + idx * WEEK_MS;
        let label: string;
        if (idx === 7) label = '本周';
        else if (idx === 6) label = '上周';
        else {
            const shifted = new Date(startMs + UTC8_OFFSET_MS);
            const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
            const dd = String(shifted.getUTCDate()).padStart(2, '0');
            label = `${mm}/${dd}`;
        }
        return {
            label,
            solvedCount: 0,
            mistakeAdded: 0,
            mistakeMastered: 0,
        };
    });

    for (const ev of solvedEvents || []) {
        if (!ev || !Number.isFinite(ev.atMs)) continue;
        const pid = Number(ev.pid);
        if (!Number.isSafeInteger(pid) || pid <= 0) continue;
        const idx = Math.floor((ev.atMs - firstWeekStart) / WEEK_MS);
        if (idx >= 0 && idx < 8) {
            solvedSets[idx].add(pid);
        }
    }

    for (const m of mistakes || []) {
        if (!m || m.archived) continue;
        const createdMs = toTimestampMs(m.createdAt);
        if (Number.isFinite(createdMs)) {
            const idx = Math.floor((createdMs - firstWeekStart) / WEEK_MS);
            if (idx >= 0 && idx < 8) points[idx].mistakeAdded += 1;
        }
        if (m.status === 'mastered') {
            const masteredMs = toTimestampMs(m.verifiedAt ?? m.updatedAt);
            if (Number.isFinite(masteredMs)) {
                const idx = Math.floor((masteredMs - firstWeekStart) / WEEK_MS);
                if (idx >= 0 && idx < 8) points[idx].mistakeMastered += 1;
            }
        }
    }

    for (let i = 0; i < 8; i += 1) {
        points[i].solvedCount = solvedSets[i].size;
    }
    return points;
}

function buildPitfallHint(chapterMistakes: StudyMistakeDoc[], kind: 'code' | 'theory'): string {
    const counts = new Map<ErrorReasonKey, number>();
    for (const m of chapterMistakes) {
        for (const reason of new Set(m.errorReasons || [])) {
            if (!Object.hasOwn(ERROR_REASON_MAP, reason)) continue;
            counts.set(reason, (counts.get(reason) || 0) + 1);
        }
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (ranked.length > 0) {
        const [topKey, topCount] = ranked[0];
        const topOpt = ERROR_REASON_MAP[topKey];
        const secondOpt = ranked[1] ? ERROR_REASON_MAP[ranked[1][0]] : null;
        const secondTail = secondOpt ? ` 其次留意「${secondOpt.shortLabel}」。` : '';
        return `高频错因：${topOpt.label}（${topCount}次）——重点排查${topOpt.hint}。${secondTail}`;
    }
    if (chapterMistakes.length > 0) {
        return '该专题错题暂未标注错因，建议订正时复盘审题条件、边界数据与实现细节并补充错因标签。';
    }
    if (kind === 'theory') {
        return '理论题建议逐行手算跟踪程序变量变化，警惕运算符优先级、循环边界与概念混淆。';
    }
    return '编码前先确认数据范围与时间复杂度，写完后手测 0/1 边界、极值与溢出场景。';
}

function buildReasonSummary(
    ch: SyllabusChapterRow,
    daysRemaining: number | null,
    isUrgentExam: boolean,
): string {
    const isTheory = ch.kind === 'theory';
    const unit = isTheory ? '套' : '题';
    const parts: string[] = [];
    if (ch.isHotspot) parts.push('考纲高频考点');
    if (ch.isFocused) parts.push('已列为当前重点');
    if (ch.unmasteredCount > 0) parts.push(`仍有 ${ch.unmasteredCount} 道未掌握错题`);
    if (ch.consolidatingCount > 0) parts.push(`${ch.consolidatingCount} 道待迁移巩固`);
    if (ch.status === 'unstarted') {
        parts.push(
            isTheory
                ? `尚未开始刷卷（建议先完成 ${ch.targetCount} 套达标训练）`
                : `尚未开始刷题（建议先完成 ${ch.targetCount} 道达标练习）`,
        );
    } else if (ch.solvedCount < ch.targetCount) {
        parts.push(`当前已刷 ${ch.solvedCount}/${ch.targetCount} ${unit}，掌握度 ${ch.masteryPct}%`);
    } else {
        parts.push(`当前掌握度 ${ch.masteryPct}%`);
    }
    if (isUrgentExam && daysRemaining !== null) {
        parts.push(`距考试仅剩 ${daysRemaining} 天`);
    }
    return `${parts.join('，')}。`;
}

function selectDirectionProblems(options: {
    spec: SyllabusChapterSpec;
    chapter?: SyllabusChapterRow;
    slotRole?: 'finish' | 'exam' | 'balance';
    chapterMistakes: StudyMistakeDoc[];
    solvedPidSet: Set<number>;
    candidatePool: any[];
    pdictByDocId: Record<number, any>;
    difficultyBand: ExamDifficultyBand | null;
    problemUrlOf: (pdoc: any) => string;
    mistakeDetailUrlOf: (id: string) => string;
}): TrainingDirectionProblem[] {
    const selected: TrainingDirectionProblem[] = [];
    const usedDocIds = new Set<number>();
    const candidateByDocId = new Map<number, any>();
    for (const pdoc of options.candidatePool || []) {
        const docId = Number(pdoc?.docId);
        if (Number.isSafeInteger(docId) && docId > 0) candidateByDocId.set(docId, pdoc);
    }

    const resolveDoc = (pid: number) => options.pdictByDocId?.[pid] || candidateByDocId.get(pid) || null;
    const [preparedSpec] = prepareSpecs([options.spec]);
    const band = options.difficultyBand;

    // 结合本章节错题本身难度与 GESP 目标真题难度，确定本章节最合适的参考难度
    const mistakeDiffs = options.chapterMistakes
        .map((m) => Number(resolveDoc(m.pid)?.difficulty || m.difficulty || 0))
        .filter((d) => d > 0)
        .sort((a, b) => a - b);
    const chapterMistakeDiff = mistakeDiffs.length > 0
        ? mistakeDiffs[Math.floor(mistakeDiffs.length / 2)]
        : 0;
    const targetDiff = chapterMistakeDiff > 0
        ? (band ? clamp(chapterMistakeDiff, band.min, band.max) : chapterMistakeDiff)
        : (band?.preferred || 0);

    const gespLevelBonus = (pdoc: any): number => {
        if (!band?.gespLevel || !pdoc) return 0;
        const meta = extractTagsMeta(pdoc);
        const targetLabel = normalizeText(gespLevelLabel(band.gespLevel));
        const targetShort = normalizeText(gespShortLabel(band.gespLevel));
        const normTags = meta.tags.map(normalizeText);
        if (
            (targetLabel && normTags.some((t) => t === targetLabel || t.includes(targetLabel)))
            || (targetShort && normTags.some((t) => t === targetShort || t.includes(targetShort)))
            || normTags.some((t) => t === `gesp${band.gespLevel}` || t === `gesp${band.gespLevel}级`)
        ) {
            return 6;
        }
        return 0;
    };

    const difficultyProximityBonus = (pdoc: any, refDiff: number): number => {
        const candDiff = Number(pdoc?.difficulty) || 0;
        if (refDiff <= 0 || candDiff <= 0) return 0;
        const delta = Math.abs(candDiff - refDiff);
        if (delta === 0) return 5;
        if (delta === 1) return 2;
        return 0;
    };

    const pushItem = (
        pid: number,
        badgeLabel: string,
        badgeTone: 'consolidating' | 'unmastered' | 'fresh',
        overrideKind?: MistakeKind,
        mistakeDetailUrl?: string,
        titleSuffix?: string,
    ) => {
        if (selected.length >= MAX_DIRECTION_PROBLEMS) return;
        if (!Number.isSafeInteger(pid) || pid <= 0 || usedDocIds.has(pid)) return;
        const pdoc = resolveDoc(pid);
        usedDocIds.add(pid);
        const kind: MistakeKind = overrideKind || (isObjectiveDoc(pdoc) ? 'objective' : 'code');
        const difficulty = Number(pdoc?.difficulty) || 0;
        const baseTitle = String(pdoc?.title || `P${pid}`);
        selected.push({
            docId: pid,
            slug: pdoc?.pid ?? pdoc?.docId ?? pid,
            title: titleSuffix ? `${baseTitle}${titleSuffix}` : baseTitle,
            url: pdoc ? options.problemUrlOf(pdoc) : `/p/${pid}`,
            kind,
            kindLabel: MISTAKE_KIND_LABELS[kind] || '编程题',
            difficulty,
            difficultyText: difficultyLabel(difficulty),
            badgeLabel,
            badgeTone,
            ...(mistakeDetailUrl ? { mistakeDetailUrl } : {}),
        });
    };

    // 第 1 梯队：待巩固错题的未通过迁移练习题（展示层即时严格校验：必须匹配本章节知识点且落在目标难度边界内）
    const consolidatingMistakes = options.chapterMistakes
        .filter((m) => m.status === 'consolidating')
        .sort((a, b) => toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
    const verifiedConsolidations: Array<{ pid: number; detailUrl: string; score: number; diff: number }> = [];
    const seenConsolPid = new Set<number>();
    for (const m of consolidatingMistakes) {
        const passedSet = new Set(m.consolidation?.passedPids || []);
        const detailUrl = options.mistakeDetailUrlOf(String(m._id));
        const mistakeDiff = Number(resolveDoc(m.pid)?.difficulty || m.difficulty || targetDiff || 0);
        for (const candPid of m.consolidation?.pids || []) {
            if (passedSet.has(candPid) || options.solvedPidSet.has(candPid) || seenConsolPid.has(candPid)) continue;
            const candPdoc = resolveDoc(candPid);
            if (!candPdoc) continue;
            const chapterScore = scoreProblemForChapterStrict(preparedSpec, candPdoc);
            if (chapterScore <= 0) continue;
            if (!isWithinDifficultyBand(candPdoc, band)) continue;
            seenConsolPid.add(candPid);
            const totalScore = chapterScore
                + difficultyProximityBonus(candPdoc, mistakeDiff)
                + gespLevelBonus(candPdoc);
            verifiedConsolidations.push({
                pid: candPid,
                detailUrl,
                score: totalScore,
                diff: Number(candPdoc?.difficulty) || 9,
            });
        }
    }
    verifiedConsolidations.sort((a, b) => b.score - a.score || a.diff - b.diff || a.pid - b.pid);
    for (const item of verifiedConsolidations) {
        pushItem(item.pid, '迁移巩固', 'consolidating', undefined, item.detailUrl);
        if (selected.length >= MAX_DIRECTION_PROBLEMS) return selected;
    }

    // 第 2 梯队：本章节未掌握错题原题
    const unmasteredMistakes = options.chapterMistakes
        .filter((m) => m.status === 'unmastered')
        .sort((a, b) => (b.wrongCount || 0) - (a.wrongCount || 0) || toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt));
    for (const m of unmasteredMistakes) {
        const suffix = m.kind === 'objective' && m.questionNumber ? `（第${m.questionNumber}题）` : '';
        pushItem(m.pid, '待订正错题', 'unmastered', m.kind, options.mistakeDetailUrlOf(String(m._id)), suffix);
        if (selected.length >= MAX_DIRECTION_PROBLEMS) return selected;
    }

    const needOfficialCore = (options.chapter?.officialCoreDeficit || 0) > 0;
    const needCore = (options.chapter?.coreDeficit || 0) > 0;
    const slotRole = options.slotRole;

    const gapAlignmentBonus = (pdoc: any): { bonus: number; badgeLabel: string } => {
        if (!pdoc || !band || options.spec.kind === 'theory') {
            return { bonus: 0, badgeLabel: '考纲强化' };
        }
        const isOffCore = isOfficialCoreExamProblem(pdoc, band);
        const isCore = isCoreExamProblem(pdoc, band);
        if (slotRole === 'exam' || (slotRole !== 'balance' && (needOfficialCore || needCore))) {
            if (needOfficialCore && isOffCore) return { bonus: 32, badgeLabel: '官方真题' };
            if ((needOfficialCore || needCore) && isCore) return { bonus: 22, badgeLabel: '真题攻坚' };
            if (slotRole === 'exam') {
                if (isOffCore) return { bonus: 18, badgeLabel: '官方真题' };
                if (isCore) return { bonus: 12, badgeLabel: '真题攻坚' };
            }
        }
        if (slotRole === 'balance') {
            // 新开章/薄弱章平滑起步：避免直接推超纲题
            const diff = Number(pdoc?.difficulty) || 0;
            if (diff > band.max) return { bonus: -12, badgeLabel: '考纲强化' };
        }
        return { bonus: 0, badgeLabel: '考纲强化' };
    };

    // 第 3 梯队（A）：关联训练课程章节中尚未 AC 的题目（按通关缺口对齐 + 难度贴近排序）
    const trainingCandidates = (options.spec.trainingPids || [])
        .filter((pid) => Number.isSafeInteger(pid) && pid > 0 && !options.solvedPidSet.has(pid) && !usedDocIds.has(pid))
        .map((pid, orderIdx) => {
            const pdoc = resolveDoc(pid);
            const diff = Number(pdoc?.difficulty) || 0;
            const prox = difficultyProximityBonus(pdoc, targetDiff);
            const gesp = gespLevelBonus(pdoc);
            const gap = gapAlignmentBonus(pdoc);
            return { pid, orderIdx, score: gap.bonus + prox + gesp, badgeLabel: gap.badgeLabel, diff: diff || 9 };
        })
        .sort((a, b) => b.score - a.score || a.diff - b.diff || a.orderIdx - b.orderIdx);

    for (const tc of trainingCandidates) {
        pushItem(tc.pid, tc.badgeLabel, 'fresh');
        if (selected.length >= MAX_DIRECTION_PROBLEMS) return selected;
    }

    // 第 3 梯队（B）：候选公共题库中严格匹配本章节且落在 GESP 难度边界内的未做题目（宁缺毋滥，不凑数）
    const scoredCandidates: Array<{ pdoc: any; docId: number; score: number; badgeLabel: string }> = [];

    for (const pdoc of options.candidatePool || []) {
        const docId = Number(pdoc?.docId);
        if (!Number.isSafeInteger(docId) || docId <= 0) continue;
        if (options.solvedPidSet.has(docId) || usedDocIds.has(docId)) continue;
        const chapterScore = scoreProblemForChapterStrict(preparedSpec, pdoc);
        if (chapterScore <= 0) continue;
        if (!isWithinDifficultyBand(pdoc, band)) continue;

        const gap = gapAlignmentBonus(pdoc);
        const score = chapterScore
            + gap.bonus
            + gespLevelBonus(pdoc)
            + difficultyProximityBonus(pdoc, targetDiff);
        scoredCandidates.push({ pdoc, docId, score, badgeLabel: gap.badgeLabel });
    }

    scoredCandidates.sort((a, b) => (
        b.score - a.score
        || (Number(a.pdoc?.difficulty) || 9) - (Number(b.pdoc?.difficulty) || 9)
        || (Number(b.pdoc?.nAccept) || 0) - (Number(a.pdoc?.nAccept) || 0)
        || a.docId - b.docId
    ));

    for (const cand of scoredCandidates) {
        pushItem(cand.docId, cand.badgeLabel, 'fresh');
        if (selected.length >= MAX_DIRECTION_PROBLEMS) break;
    }

    return selected;
}

/** 13. 生成 Top 2~3 可落地行动训练方向（三槽位配比：错题/临门收尾 + 真题攻坚破84% + 高频防偏科） */
export function computeTrainingDirections(options: {
    plan: { language?: StudyLanguage; examTrack?: ExamTrack; examLevel?: string; examScope?: ExamScope; examDate?: Date | null; focusChapters: string[] } | null;
    chapters: SyllabusChapterRow[];
    specs: SyllabusChapterSpec[];
    activeMistakes: StudyMistakeDoc[];
    solvedPidSet: Set<number>;
    candidatePool: any[];
    pdictByDocId: Record<number, any>;
    mistakesBaseUrl: string;
    uidQuery: string;
    problemUrlOf: (pdoc: any) => string;
    mistakeDetailUrlOf: (id: string) => string;
    nowMs?: number;
}): TrainingDirectionCard[] {
    const activeMistakes = (options.activeMistakes || []).filter((m) => m && !m.archived);
    const daysRemaining = computeDaysRemaining(options.plan?.examDate ?? null, options.nowMs);
    const isUrgentExam = daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 30;

    // 兜底模式：尚未配置考纲规划时，根据错题薄弱知识族自动生成训练方向
    if (!options.chapters || options.chapters.length === 0) {
        if (!activeMistakes.length) return [];
        const familyBuckets = new Map<string, StudyMistakeDoc[]>();
        for (const m of activeMistakes) {
            const families = (m.tagFamilies && m.tagFamilies.length > 0) ? m.tagFamilies : ['misc'];
            for (const f of new Set(families)) {
                const list = familyBuckets.get(f) || [];
                list.push(m);
                familyBuckets.set(f, list);
            }
        }

        const rankedFamilies = [...familyBuckets.entries()]
            .map(([family, list]) => {
                const unmastered = list.filter((m) => m.status === 'unmastered').length;
                const consolidating = list.filter((m) => m.status === 'consolidating').length;
                const score = unmastered * 30 + consolidating * 16 + list.length * 4;
                return { family, list, unmastered, consolidating, score };
            })
            .sort((a, b) => b.score - a.score || b.unmastered - a.unmastered || a.family.localeCompare(b.family));

        const preferred = rankedFamilies.filter((item) => item.unmastered + item.consolidating > 0);
        const topFamilies = (preferred.length > 0 ? preferred : rankedFamilies).slice(0, MAX_DIRECTION_CARDS);

        return topFamilies.map((entry, idx) => {
            const label = tagFamilyLabel(entry.family);
            const hasObjectiveOnly = entry.list.every((m) => m.kind === 'objective');
            const kind: 'code' | 'theory' = hasObjectiveOnly ? 'theory' : 'code';
            const virtualSpec: SyllabusChapterSpec = {
                key: `fallback:${entry.family}`,
                name: label,
                kind,
                isHotspot: false,
                tagFamilies: [entry.family],
                keywords: [label],
                trainingPids: [],
                targetCount: 3,
            };
            const mistakeFilterUrl = buildMistakesFilterUrl(
                options.mistakesBaseUrl,
                options.uidQuery,
                kind === 'theory' ? { kind: 'objective' } : { family: entry.family },
            );
            const problems = selectDirectionProblems({
                spec: virtualSpec,
                chapterMistakes: entry.list,
                solvedPidSet: options.solvedPidSet,
                candidatePool: options.candidatePool,
                pdictByDocId: options.pdictByDocId,
                problemUrlOf: options.problemUrlOf,
                mistakeDetailUrlOf: options.mistakeDetailUrlOf,
            });
            const priorityTone: 'high' | 'medium' | 'normal' = entry.unmastered >= 2
                ? 'high'
                : (entry.unmastered >= 1 || entry.consolidating >= 1)
                    ? 'medium'
                    : 'normal';
            const priorityLabel = priorityTone === 'high' ? '优先攻坚' : priorityTone === 'medium' ? '重点强化' : '稳步推进';
            const summaryParts: string[] = [`「${label}」累计 ${entry.list.length} 道错题`];
            if (entry.unmastered > 0) summaryParts.push(`${entry.unmastered} 道未掌握`);
            if (entry.consolidating > 0) summaryParts.push(`${entry.consolidating} 道待迁移巩固`);

            return {
                rank: idx + 1,
                title: entry.unmastered > 0 ? `攻坚「${label}」薄弱环节` : `巩固「${label}」专项题型`,
                focusChapter: label,
                isHotspot: false,
                isFocused: false,
                priorityTone,
                priorityLabel,
                reasonSummary: `${summaryParts.join('，')}。`,
                errorPitfallHint: buildPitfallHint(entry.list, kind),
                mistakeFilterUrl,
                problems,
            };
        });
    }

    // 考纲规划模式：按章节归集错题并计算优先级评分
    const prepared = prepareSpecs(options.specs || []);
    const specByKey = new Map<string, SyllabusChapterSpec>();
    const mistakesByKey = new Map<string, StudyMistakeDoc[]>();
    for (const ps of prepared) {
        specByKey.set(ps.spec.key, ps.spec);
        mistakesByKey.set(ps.spec.key, []);
    }

    for (const m of activeMistakes) {
        const pdoc = options.pdictByDocId?.[m.pid];
        const pdocMeta = pdoc ? extractTagsMeta(pdoc) : null;
        const kind: 'code' | 'theory' = m.kind === 'objective' ? 'theory' : 'code';
        const combinedFamilies = [...new Set([...(m.tagFamilies || []), ...(pdocMeta?.tagFamilies || [])])];
        const title = [String(pdoc?.title || ''), String(m.questionPreview || '')].filter(Boolean).join(' ');
        const keys = matchItemToSpecKeys(prepared, {
            pid: Number(m.pid) || 0,
            kind,
            tags: pdocMeta?.tags || [],
            title,
            tagFamilies: combinedFamilies,
            theoryTopic: m.theoryTopic || pdocMeta?.theoryTopic || '',
        });
        for (const key of keys) {
            mistakesByKey.get(key)?.push(m);
        }
    }

    const nonSolid = options.chapters.filter((ch) => ch.status !== 'solid');
    const pool = nonSolid.length > 0 ? nonSolid : options.chapters;

    const scored = pool.map((ch) => {
        const statusBonus = ch.status === 'weak'
            ? 20
            : ch.status === 'unstarted'
                ? 12
                : ch.status === 'progressing'
                    ? 6
                    : 0;
        const urgencyBoost = (
            isUrgentExam
            && (ch.unmasteredCount > 0 || (ch.isHotspot && (ch.status === 'weak' || ch.status === 'unstarted')))
        ) ? 12 : 0;
        const score = ch.unmasteredCount * 30
            + ch.consolidatingCount * 16
            + (ch.isFocused ? 22 : 0)
            + (ch.isHotspot ? 18 : 0)
            + statusBonus
            + urgencyBoost;
        return { ch, score };
    });

    const byBaseScore = (a: { ch: SyllabusChapterRow; score: number }, b: { ch: SyllabusChapterRow; score: number }) => (
        b.score - a.score
        || b.ch.unmasteredCount - a.ch.unmasteredCount
        || Number(b.ch.isFocused) - Number(a.ch.isFocused)
        || Number(b.ch.isHotspot) - Number(a.ch.isHotspot)
        || a.ch.masteryPct - b.ch.masteryPct
        || a.ch.key.localeCompare(b.ch.key)
    );
    scored.sort(byBaseScore);

    const remainingToPass = (ch: SyllabusChapterRow) => Math.max(0, ch.targetCount - ch.solvedCount);
    const hasExamGap = (ch: SyllabusChapterRow) => (ch.officialCoreDeficit || 0) > 0 || (ch.coreDeficit || 0) > 0;
    const isNearDirectFinish = (ch: SyllabusChapterRow) => {
        if (ch.status === 'solid') return false;
        if (ch.unmasteredCount > 0 || ch.consolidatingCount > 0) return false;
        const rem = remainingToPass(ch);
        if (!hasExamGap(ch) && rem > 0 && rem <= 2) return true;
        // 距起步段紫钻仅差 1 题
        const s1Need = Math.max(1, Math.min(Math.ceil(ch.targetCount * 0.3), 8));
        return ch.solvedCount > 0 && (s1Need - ch.solvedCount) === 1;
    };

    // 三槽位配比选章（互不重复，且平滑兜底）：
    // #1 错题清零 / 临门收尾位（稳拿正反馈）
    // #2 真题攻坚位（专破 84% 卡关，对齐上限难度与官方真题保底）
    // #3 高频补短 / 理论防偏科位（平衡编程与理论，平滑推进新章）
    const chosen: Array<{ entry: { ch: SyllabusChapterRow; score: number }; slotRole: 'finish' | 'exam' | 'balance' }> = [];
    const pickedKeys = new Set<string>();
    const pick = (entry: { ch: SyllabusChapterRow; score: number } | undefined, slotRole: 'finish' | 'exam' | 'balance') => {
        if (!entry || pickedKeys.has(entry.ch.key)) return;
        pickedKeys.add(entry.ch.key);
        chosen.push({ entry, slotRole });
    };

    // 槽位 #1：优先有未清/待巩固错题 -> 次选临门一脚通关/领起步钻 -> 兜底最高分
    if (scored.length > 0) {
        const mistakePool = scored.filter(({ ch }) => ch.unmasteredCount > 0 || ch.consolidatingCount > 0);
        const nearFinishPool = scored
            .filter(({ ch }) => isNearDirectFinish(ch))
            .sort((a, b) => remainingToPass(a.ch) - remainingToPass(b.ch) || byBaseScore(a, b));
        pick(mistakePool[0] || nearFinishPool[0] || scored[0], 'finish');
    }

    // 槽位 #2：优先选存在高难/官方真题缺口的章（已达标进度 >=60% 或卡在 84% 的章优先）
    const rem1 = scored.filter(({ ch }) => !pickedKeys.has(ch.key));
    if (rem1.length > 0 && chosen.length < MAX_DIRECTION_CARDS) {
        const examGapPool = rem1
            .filter(({ ch }) => hasExamGap(ch))
            .sort((a, b) => {
                const aCapped = Number(a.ch.solvedCount >= Math.ceil(a.ch.targetCount * 0.85) || a.ch.masteryPct >= 80);
                const bCapped = Number(b.ch.solvedCount >= Math.ceil(b.ch.targetCount * 0.85) || b.ch.masteryPct >= 80);
                const aOff = Number((a.ch.officialCoreDeficit || 0) > 0);
                const bOff = Number((b.ch.officialCoreDeficit || 0) > 0);
                return (bCapped - aCapped)
                    || (bOff - aOff)
                    || (b.ch.masteryPct - a.ch.masteryPct)
                    || byBaseScore(a, b);
            });
        pick(examGapPool[0] || rem1[0], 'exam');
    }

    // 槽位 #3：若规划含编程+理论且前两槽全为编程，优先补未通关理论章；否则补最落后的高频/重点章
    const rem2 = scored.filter(({ ch }) => !pickedKeys.has(ch.key));
    if (rem2.length > 0 && chosen.length < MAX_DIRECTION_CARDS) {
        const bothScope = !options.plan?.examScope || options.plan.examScope === 'both';
        const allPickedAreCode = chosen.every(({ entry }) => entry.ch.kind === 'code');
        const theoryFallback = (bothScope && allPickedAreCode)
            ? rem2.filter(({ ch }) => ch.kind === 'theory')
            : [];
        const hotspotLagPool = rem2
            .filter(({ ch }) => ch.isHotspot || ch.isFocused)
            .sort((a, b) => a.ch.masteryPct - b.ch.masteryPct || byBaseScore(a, b));
        const lowestMasteryPool = [...rem2].sort((a, b) => a.ch.masteryPct - b.ch.masteryPct || byBaseScore(a, b));
        pick(theoryFallback[0] || hotspotLagPool[0] || lowestMasteryPool[0] || rem2[0], 'balance');
    }

    const buildGoalTag = (ch: SyllabusChapterRow): string => {
        const unit = ch.kind === 'theory' ? '套' : (ch.isArtwork ? '个作品' : '题');
        const rem = remainingToPass(ch);
        if (ch.unmasteredCount > 0) return `清 ${ch.unmasteredCount} 道错题`;
        if (ch.consolidatingCount > 0) return `完成 ${ch.consolidatingCount} 道迁移巩固`;
        if ((ch.officialCoreDeficit || 0) > 0) {
            return `差 ${ch.officialCoreDeficit} ${ch.isArtwork ? '个' : '道'}「${ch.coreDifficultyLabel || '核心'}」真题通关`;
        }
        if ((ch.coreDeficit || 0) > 0) {
            return `差 ${ch.coreDeficit} ${ch.isArtwork ? '个' : '道'}「${ch.coreDifficultyLabel || '核心'}」${ch.isArtwork ? '作品' : '题'}通关`;
        }
        if (rem > 0 && rem <= 2) return `再过 ${rem} ${unit}即通关`;
        if (ch.status === 'unstarted') return '开启本章起步';
        if (rem > 0) return `距达标还差 ${rem} ${unit}`;
        return '考前保持手感';
    };

    const difficultyBand = resolveExamDifficultyBand(options.plan?.examTrack, options.plan?.examLevel, options.plan?.language);

    return chosen.map(({ entry: { ch, score }, slotRole }, idx) => {
        const spec: SyllabusChapterSpec = specByKey.get(ch.key) || {
            key: ch.key,
            name: ch.name,
            kind: ch.kind,
            isHotspot: ch.isHotspot,
            tagFamilies: ch.tagFamilies,
            keywords: [ch.name],
            trainingPids: [],
            targetCount: ch.targetCount,
        };
        const chapterMistakes = mistakesByKey.get(ch.key) || [];
        const problems = selectDirectionProblems({
            spec,
            chapter: ch,
            slotRole,
            chapterMistakes,
            solvedPidSet: options.solvedPidSet,
            candidatePool: options.candidatePool,
            pdictByDocId: options.pdictByDocId,
            difficultyBand,
            problemUrlOf: options.problemUrlOf,
            mistakeDetailUrlOf: options.mistakeDetailUrlOf,
        });

        const priorityTone: 'high' | 'medium' | 'normal' = (
            score >= 60
            || ch.unmasteredCount >= 2
            || (isUrgentExam && ch.isHotspot && ch.unmasteredCount >= 1)
            || (slotRole === 'exam' && hasExamGap(ch) && ch.masteryPct >= 80)
        )
            ? 'high'
            : (score >= 32 || ch.status === 'weak' || ch.isFocused || (slotRole === 'exam' && hasExamGap(ch)))
                ? 'medium'
                : 'normal';
        const priorityLabel = priorityTone === 'high' ? '优先攻坚' : priorityTone === 'medium' ? '重点强化' : '稳步推进';

        let title: string;
        if (ch.unmasteredCount > 0) title = `攻坚「${ch.name}」薄弱环节`;
        else if (ch.consolidatingCount > 0) title = `完成「${ch.name}」迁移巩固`;
        else if (slotRole === 'exam' && hasExamGap(ch)) title = `攻坚「${ch.name}」${ch.coreDifficultyLabel || '核心'}真题`;
        else if (ch.status === 'unstarted') title = `开启「${ch.name}」考纲首刷`;
        else title = `强化「${ch.name}」核心题型`;

        return {
            rank: idx + 1,
            chapterKey: ch.key,
            slotRole,
            goalTag: buildGoalTag(ch),
            title,
            focusChapter: ch.name,
            isHotspot: ch.isHotspot,
            isFocused: ch.isFocused,
            priorityTone,
            priorityLabel,
            reasonSummary: buildReasonSummary(ch, daysRemaining, isUrgentExam),
            errorPitfallHint: buildPitfallHint(chapterMistakes, ch.kind),
            mistakeFilterUrl: ch.mistakeFilterUrl,
            problems,
        };
    });
}
