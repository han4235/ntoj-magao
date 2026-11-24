"""青石练习场统一细粒度算法/语法标签词表与 5 阶段 19 门课程目录真源。

核心职责：
1. 维护「5 大教学阶段 · 19 门 C++ 标准课程 · 122 个细粒度标准标签」（外加 5 个 Python 专属语法标签）。
2. 提供严格白名单校验、近义词自动转正、粗大类自动吸收/提示细化、底层语法去噪、主考点置顶与所属大类自动补齐。
3. 为入库后自动归课（app/training.py）提供零歧义的 1:1「主考点细粒度标签 → (标准课程, 标准章节, 章节顺序)」映射。
"""
from __future__ import annotations

import re
from dataclasses import dataclass

GESP_LEVEL_OR_THEORY_RE = re.compile(r'^GESP\s*(?:[1-8]|[一二三四五六七八])\s*级(?:理论)?$')
PYTHON_EXAM_LEVEL_RE = re.compile(r'^(?:GESP\s*Python\s*[1-8]级|Python[一二三四五六七八]级)$')
EXAM_PERIOD_TAG_RE = re.compile(r'^(?:19|20)\d{2}年(?:0?[1-9]|1[0-2])月(?:认证)?$')

# 外层单独管理的竞赛/题型元数据标签，不参与知识点词表校验
META_SKIP_TAGS = {
    '官方真题', 'CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI',
    'CIE', 'GESP', 'Python', 'C++', '编程题', '单选题', '判断题', '客观题', '理论', '理论专项',
}


@dataclass(frozen=True)
class CourseSpec:
    title: str
    stage: int
    direction: str
    kind: str
    umbrella: str
    chapters: tuple[str, ...]


# 5 大教学阶段 · 19 门标准 C++ 课程（合计 122 个细粒度标准章节标签）
STAGE_COURSES: tuple[CourseSpec, ...] = (
    # 第一阶段：语法入门与进阶（GESP 1~4 级 / CSP-X）
    CourseSpec(
        title='语法入门',
        stage=1,
        direction='CSP-X',
        kind='基础入门',
        umbrella='基础语法',
        chapters=(
            '顺序与输入输出', '分支结构', '单层循环', '嵌套循环',
            '图形输出', '数位拆解', '数学库函数',
        ),
    ),
    CourseSpec(
        title='进阶语法与容器',
        stage=1,
        direction='CSP-X',
        kind='基础入门',
        umbrella='基础语法',
        chapters=(
            '一维数组', '二维数组', '字符与字符串', '函数与作用域',
            '结构体', '指针与引用', '文件操作', 'STL容器',
        ),
    ),
    # 第二阶段：普及基础算法（GESP 3~5 级 / CSP-J 前两题）
    CourseSpec(
        title='模拟与构造',
        stage=2,
        direction='CSP-J',
        kind='基础入门',
        umbrella='模拟',
        chapters=(
            '简单模拟', '二维矩阵模拟', '日期与周期模拟', '高精度运算',
            '表达式求值', '复杂模拟', '思维构造',
        ),
    ),
    CourseSpec(
        title='枚举、递推与分治',
        stage=2,
        direction='CSP-J',
        kind='基础入门',
        umbrella='枚举',
        chapters=(
            '暴力枚举', '二进制枚举', '递推', '递归', '分治', '归并排序与逆序对',
        ),
    ),
    CourseSpec(
        title='排序、前缀和与双指针',
        stage=2,
        direction='CSP-J',
        kind='算法专题',
        umbrella='前缀和',
        chapters=(
            '基础排序', '结构体排序', '桶排与计数排序', '离散化',
            '一维前缀和', '二维前缀和', '一维差分', '二维差分',
            '双指针', '滑动窗口',
        ),
    ),
    CourseSpec(
        title='二分与三分',
        stage=2,
        direction='CSP-J',
        kind='算法专题',
        umbrella='二分',
        chapters=(
            '二分查找', '二分答案', '实数二分', '三分',
        ),
    ),
    CourseSpec(
        title='贪心算法',
        stage=2,
        direction='CSP-J',
        kind='算法专题',
        umbrella='贪心',
        chapters=(
            '排序贪心', '区间贪心', '优先队列贪心', '邻项交换贪心',
            '反悔贪心', '中位数与均分贪心',
        ),
    ),
    # 第三阶段：普及核心算法与结构（GESP 5~7 级 / CSP-J 压轴 ~ CSP-S 入门）
    CourseSpec(
        title='深度优先搜索',
        stage=3,
        direction='CSP-J',
        kind='算法专题',
        umbrella='搜索',
        chapters=(
            '排列组合搜索', '连通块与洪水填充', '迷宫与回溯',
            '搜索剪枝', '记忆化搜索', '迭代加深',
        ),
    ),
    CourseSpec(
        title='广度优先搜索',
        stage=3,
        direction='CSP-J',
        kind='算法专题',
        umbrella='搜索',
        chapters=(
            '网格最短步BFS', '状态空间BFS', '多源BFS',
            '01BFS', '双向BFS', '优先队列BFS',
        ),
    ),
    CourseSpec(
        title='基础数据结构',
        stage=3,
        direction='CSP-J',
        kind='算法专题',
        umbrella='数据结构',
        chapters=(
            '链表', '栈', '队列', '单调栈', '单调队列',
            '优先队列', '哈希表', '并查集', '扩展域与带权并查集',
        ),
    ),
    CourseSpec(
        title='动态规划基础',
        stage=3,
        direction='CSP-J',
        kind='算法专题',
        umbrella='动态规划',
        chapters=(
            '线性DP', 'LIS与LCS', '网格DP', '01背包', '完全背包',
            '多重与分组背包', '二维费用与背包计数', '区间DP',
        ),
    ),
    # 第四阶段：提高与竞赛进阶（GESP 7~8 级 / CSP-S / NOIP / 省选基础）
    CourseSpec(
        title='树论专题',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='树',
        chapters=(
            '二叉树遍历', '哈夫曼树', 'DFS序与子树统计', '树的直径与重心',
            '树上倍增与LCA', '树上差分', '树链剖分',
        ),
    ),
    CourseSpec(
        title='图论基础',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='图论',
        chapters=(
            '图的存储与遍历', '拓扑排序与DAG', '单源最短路',
            '多源最短路Floyd', '分层图最短路', '最小生成树',
        ),
    ),
    CourseSpec(
        title='图论进阶',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='图论',
        chapters=(
            '差分约束', '欧拉路径与回路', '强连通分量', '割点与桥',
            '二分图染色与匹配', '最大流与最小割', '费用流',
        ),
    ),
    CourseSpec(
        title='动态规划进阶',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='动态规划',
        chapters=(
            '树形DP', '树上背包', '换根DP', '状压DP', '数位DP',
            '概率期望DP', '单调队列优化DP', '斜率优化DP',
        ),
    ),
    CourseSpec(
        title='高级数据结构',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='数据结构',
        chapters=(
            '倍增', 'ST表', '树状数组', '线段树基础',
            '权值线段树与扫描线', '平衡树', '分块', '莫队',
        ),
    ),
    CourseSpec(
        title='字符串算法',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='字符串',
        chapters=(
            '字符串哈希', 'KMP', '字典树Trie', '01Trie',
            '马拉车', 'AC自动机', '后缀结构',
        ),
    ),
    # 第五阶段：数论与组合数学（初等普及 → 组合提高）
    CourseSpec(
        title='初等数论',
        stage=5,
        direction='CSP-J',
        kind='算法专题',
        umbrella='数论',
        chapters=(
            '进制转换', '位运算', '整除与GCD', '质数与素数筛',
            '唯一分解与约数', '快速幂', '同余与逆元',
        ),
    ),
    CourseSpec(
        title='组合与进阶数学',
        stage=5,
        direction='CSP-S',
        kind='算法专题',
        umbrella='数学',
        chapters=(
            '计数与排列组合', '杨辉三角与组合数', '容斥原理', '扩展欧几里得与CRT',
            '矩阵快速幂', '概率与期望', '博弈论', '计算几何',
        ),
    ),
)

# 跨领域细粒度标签的精确所属大类覆盖（让题库大类筛选更符合直觉）
_CUSTOM_UMBRELLA: dict[str, str] = {
    '思维构造': '构造',
    '高精度运算': '高精度',
    '递推': '递推',
    '递归': '递归',
    '分治': '分治',
    '归并排序与逆序对': '排序',
    '基础排序': '排序',
    '结构体排序': '排序',
    '桶排与计数排序': '排序',
    '离散化': '排序',
    '双指针': '双指针',
    '滑动窗口': '双指针',
    '字符与字符串': '字符串',
    '位运算': '位运算',
    '进制转换': '数学',
}

# Python 专属语法细粒度标签（仅 language == 'python' 可用）
PYTHON_ONLY_TAGS: dict[str, str] = {
    '列表': '基础语法',
    '元组': '基础语法',
    '字典与集合': '基础语法',
    '推导式': '基础语法',
    '文件读写': '基础语法',
}

# C++ 专属语法细粒度标签（仅 language == 'cpp' 可用；Python 若误用自动映射或拦截）
CPP_ONLY_TAGS: set[str] = {
    '结构体', '指针与引用', 'STL容器',
}

# Python 误用 C++ 容器标签时的自动等价转换
_CPP_TO_PY_FALLBACK: dict[str, str] = {
    '一维数组': '列表',
    '结构体': '字典与集合',
    'STL容器': '字典与集合',
    '文件操作': '文件读写',
}
_PY_TO_CPP_FALLBACK: dict[str, str] = {
    '列表': '一维数组',
    '字典与集合': '哈希表',
    '文件读写': '文件操作',
}

# 高阶算法存在时自动剔除的底层语法噪音标签（二维数组、结构体、字典与集合保留，因常构成建模核心）
BASIC_SYNTAX_NOISE_TAGS: set[str] = {
    '顺序与输入输出', '分支结构', '单层循环', '嵌套循环',
    '数位拆解', '数学库函数', '一维数组', '函数与作用域',
    '指针与引用', '文件操作', '列表', '元组', '推导式', '文件读写',
}

# 明确超出 GESP 八级大纲的高阶竞赛标签（允许 gesp_level=null，且若模型硬标了 GESP 等级可提示置空）
GESP_OUT_OF_SYLLABUS_TAGS: set[str] = {
    '迭代加深', '双向BFS', '优先队列BFS', '扩展域与带权并查集',
    '树上差分', '树链剖分',
    '分层图最短路', '差分约束', '欧拉路径与回路', '强连通分量',
    '割点与桥', '二分图染色与匹配', '最大流与最小割', '费用流',
    '树上背包', '换根DP', '状压DP', '数位DP', '概率期望DP', '单调队列优化DP', '斜率优化DP',
    'ST表', '树状数组', '线段树基础', '权值线段树与扫描线', '平衡树', '分块', '莫队',
    '字符串哈希', 'KMP', '字典树Trie', '01Trie', '马拉车', 'AC自动机', '后缀结构',
    '容斥原理', '扩展欧几里得与CRT', '矩阵快速幂', '概率与期望', '博弈论',
    '三分', '反悔贪心',
}

# 构建主索引：canonical_tag -> {course, chapter, chapter_idx, stage, direction, kind, umbrella}
COURSE_BY_TITLE: dict[str, CourseSpec] = {c.title: c for c in STAGE_COURSES}
TAG_META: dict[str, dict] = {}
for _course in STAGE_COURSES:
    for _idx, _ch in enumerate(_course.chapters):
        TAG_META[_ch] = {
            'course': _course.title,
            'chapter': _ch,
            'chapter_idx': _idx,
            'stage': _course.stage,
            'direction': _course.direction,
            'kind': _course.kind,
            'umbrella': _CUSTOM_UMBRELLA.get(_ch, _course.umbrella),
        }
for _py_tag, _umb in PYTHON_ONLY_TAGS.items():
    TAG_META[_py_tag] = {
        'course': '',
        'chapter': _py_tag,
        'chapter_idx': 0,
        'stage': 1,
        'direction': '入门',
        'kind': 'Python基础',
        'umbrella': _umb,
    }

ALL_UMBRELLAS: set[str] = {m['umbrella'] for m in TAG_META.values()} | {
    '动态规划', '图论', '树', '数据结构', '搜索', '数论', '数学',
    '字符串', '贪心', '排序', '二分', '前缀和', '双指针', '模拟', '枚举', '基础语法',
}

# 粗大类标签单独出现时的默认兜底细粒度标签（仅在同组没有更细标签时回退，兼容历史/简写输入）
COARSE_UMBRELLA_DEFAULT: dict[str, str] = {
    '模拟': '简单模拟',
    '枚举': '暴力枚举',
    '排序': '基础排序',
    '贪心': '排序贪心',
    '前缀和': '一维前缀和',
    '差分': '一维差分',
    '二分': '二分答案',
    '搜索': '迷宫与回溯',
    '深度优先搜索': '迷宫与回溯',
    '广度优先搜索': '网格最短步BFS',
    '动态规划': '线性DP',
    '背包': '01背包',
    '数据结构': '栈',
    '树': '二叉树遍历',
    '图论': '图的存储与遍历',
    '最短路': '单源最短路',
    '字符串': '字符与字符串',
    '数论': '整除与GCD',
    '数学': '计数与排列组合',
    '基础语法': '顺序与输入输出',
}

# 近义词 / 英文缩写 / 旧版标签 → 标准细粒度标签
TAG_ALIASES: dict[str, str] = {
    # 语法与容器
    '顺序结构': '顺序与输入输出',
    '输入输出': '顺序与输入输出',
    '基本运算': '顺序与输入输出',
    '算术运算': '顺序与输入输出',
    '分支': '分支结构',
    '选择结构': '分支结构',
    '条件判断': '分支结构',
    'if语句': '分支结构',
    '循环': '单层循环',
    '循环结构': '单层循环',
    '多层循环': '嵌套循环',
    '双重循环': '嵌套循环',
    '嵌套循环与图形输出': '嵌套循环',
    '数位拆分': '数位拆解',
    '数字处理': '数位拆解',
    '类型转换': '数学库函数',
    '数组': '一维数组',
    '二维矩阵': '二维数组',
    '多维数组': '二维数组',
    '字符串基础': '字符与字符串',
    '字符串处理': '字符与字符串',
    '字符串模拟': '字符与字符串',
    '函数': '函数与作用域',
    '指针': '指针与引用',
    'STL': 'STL容器',
    '字典': '字典与集合',
    '集合': '字典与集合',
    '列表推导式': '推导式',
    'CSV': '文件读写',
    '文件处理': '文件读写',
    # 模拟、枚举、递推、分治
    '矩阵模拟': '二维矩阵模拟',
    '网格模拟': '二维矩阵模拟',
    '日期模拟': '日期与周期模拟',
    '周期问题': '日期与周期模拟',
    '高精度': '高精度运算',
    '大整数': '高精度运算',
    '表达式模拟': '表达式求值',
    '括号匹配': '栈',
    '大模拟': '复杂模拟',
    '构造': '思维构造',
    '构造算法': '思维构造',
    '状态压缩枚举': '二进制枚举',
    '子集枚举': '二进制枚举',
    '递推算法': '递推',
    '递归算法': '递归',
    '分治算法': '分治',
    '归并排序': '归并排序与逆序对',
    '逆序对': '归并排序与逆序对',
    # 排序、前缀和、双指针、二分、贪心
    '排序算法': '基础排序',
    '快速排序': '基础排序',
    '冒泡排序': '基础排序',
    '插入排序': '基础排序',
    '选择排序': '基础排序',
    '自定义排序': '结构体排序',
    '多关键字排序': '结构体排序',
    '桶排序': '桶排与计数排序',
    '计数排序': '桶排与计数排序',
    '差分数组': '一维差分',
    '尺取法': '双指针',
    '双指针算法': '双指针',
    '单调窗口': '滑动窗口',
    '二分法': '二分答案',
    '整数二分': '二分答案',
    '浮点数二分': '实数二分',
    '三分法': '三分',
    '三分查找': '三分',
    '简单贪心': '排序贪心',
    '基础贪心': '排序贪心',
    '区间调度': '区间贪心',
    '堆贪心': '优先队列贪心',
    '哈夫曼贪心': '优先队列贪心',
    '微扰法': '邻项交换贪心',
    '邻项交换': '邻项交换贪心',
    '后悔贪心': '反悔贪心',
    '中位数贪心': '中位数与均分贪心',
    # 搜索
    'DFS': '迷宫与回溯',
    'dfs': '迷宫与回溯',
    '深搜': '迷宫与回溯',
    '回溯': '迷宫与回溯',
    '回溯法': '迷宫与回溯',
    '回溯算法': '迷宫与回溯',
    '全排列': '排列组合搜索',
    '组合搜索': '排列组合搜索',
    '指数型枚举': '排列组合搜索',
    '连通块': '连通块与洪水填充',
    '洪水填充': '连通块与洪水填充',
    '泛洪算法': '连通块与洪水填充',
    'FloodFill': '连通块与洪水填充',
    'Flood Fill': '连通块与洪水填充',
    '剪枝': '搜索剪枝',
    '深搜剪枝': '搜索剪枝',
    '记忆化': '记忆化搜索',
    'IDA*': '迭代加深',
    '迭代加深搜索': '迭代加深',
    'BFS': '网格最短步BFS',
    'bfs': '网格最短步BFS',
    '广搜': '网格最短步BFS',
    '最短步数': '网格最短步BFS',
    '状态搜索': '状态空间BFS',
    '0-1BFS': '01BFS',
    '双端队列BFS': '01BFS',
    '双向搜索': '双向BFS',
    'meet in the middle': '双向BFS',
    '折半搜索': '双向BFS',
    'A*': '优先队列BFS',
    # 数据结构
    '线性结构': '栈',
    '单链表': '链表',
    '双向链表': '链表',
    '循环队列': '队列',
    '堆': '优先队列',
    '大根堆': '优先队列',
    '小根堆': '优先队列',
    '散列表': '哈希表',
    'Hash': '哈希表',
    'DSU': '并查集',
    '种类并查集': '扩展域与带权并查集',
    '带权并查集': '扩展域与带权并查集',
    '扩展域并查集': '扩展域与带权并查集',
    'RMQ': 'ST表',
    '稀疏表': 'ST表',
    'BIT': '树状数组',
    'Fenwick': '树状数组',
    '线段树': '线段树基础',
    '懒标记线段树': '线段树基础',
    '权值线段树': '权值线段树与扫描线',
    '扫描线': '权值线段树与扫描线',
    '线段树合并': '权值线段树与扫描线',
    '主席树': '权值线段树与扫描线',
    '可持久化线段树': '权值线段树与扫描线',
    'Treap': '平衡树',
    'Splay': '平衡树',
    'FHQ-Treap': '平衡树',
    '二叉搜索树': '平衡树',
    '二叉排序树': '平衡树',
    '根号分治': '分块',
    # 动态规划
    'DP': '线性DP',
    'dp': '线性DP',
    '一维DP': '线性DP',
    '序列DP': '线性DP',
    'LIS': 'LIS与LCS',
    'LCS': 'LIS与LCS',
    '最长上升子序列': 'LIS与LCS',
    '最长公共子序列': 'LIS与LCS',
    '坐标DP': '网格DP',
    '路径DP': '网格DP',
    '矩阵DP': '网格DP',
    '背包问题': '01背包',
    '0-1背包': '01背包',
    '多重背包': '多重与分组背包',
    '分组背包': '多重与分组背包',
    '混合背包': '多重与分组背包',
    '二维费用背包': '二维费用与背包计数',
    '背包方案数': '二维费用与背包计数',
    '树上DP': '树形DP',
    '树形背包': '树上背包',
    '二次扫描与换根': '换根DP',
    '状态压缩DP': '状压DP',
    '状压': '状压DP',
    '期望DP': '概率期望DP',
    '概率DP': '概率期望DP',
    '数据结构优化DP': '单调队列优化DP',
    '四边形不等式': '斜率优化DP',
    '决策单调性': '斜率优化DP',
    # 树与图论
    '二叉树': '二叉树遍历',
    '树的遍历': '二叉树遍历',
    '哈夫曼编码': '哈夫曼树',
    'DFS序': 'DFS序与子树统计',
    '子树统计': 'DFS序与子树统计',
    '树的直径': '树的直径与重心',
    '树的重心': '树的直径与重心',
    '树的中心': '树的直径与重心',
    'LCA': '树上倍增与LCA',
    '最近公共祖先': '树上倍增与LCA',
    '树上倍增': '树上倍增与LCA',
    '重链剖分': '树链剖分',
    '图的遍历': '图的存储与遍历',
    '拓扑排序': '拓扑排序与DAG',
    'DAG': '拓扑排序与DAG',
    '有向无环图': '拓扑排序与DAG',
    '最短路径': '单源最短路',
    'Dijkstra': '单源最短路',
    'SPFA': '单源最短路',
    'Bellman-Ford': '单源最短路',
    'Floyd': '多源最短路Floyd',
    '全源最短路': '多源最短路Floyd',
    '分层图': '分层图最短路',
    'MST': '最小生成树',
    'Kruskal': '最小生成树',
    'Prim': '最小生成树',
    '欧拉回路': '欧拉路径与回路',
    '欧拉路': '欧拉路径与回路',
    'SCC': '强连通分量',
    'Tarjan': '强连通分量',
    '缩点': '强连通分量',
    '割点': '割点与桥',
    '桥': '割点与桥',
    '双连通分量': '割点与桥',
    '二分图': '二分图染色与匹配',
    '二分图匹配': '二分图染色与匹配',
    '匈牙利算法': '二分图染色与匹配',
    '染色法判二分图': '二分图染色与匹配',
    '网络流': '最大流与最小割',
    '最大流': '最大流与最小割',
    '最小割': '最大流与最小割',
    'Dinic': '最大流与最小割',
    '最小费用最大流': '费用流',
    # 字符串进阶
    '字符串Hash': '字符串哈希',
    '前缀函数': 'KMP',
    'KMP算法': 'KMP',
    '字典树': '字典树Trie',
    'Trie': '字典树Trie',
    '01字典树': '01Trie',
    '异或字典树': '01Trie',
    'Manacher': '马拉车',
    '回文自动机': '后缀结构',
    '后缀数组': '后缀结构',
    '后缀自动机': '后缀结构',
    'SAM': '后缀结构',
    # 数论与组合数学
    '位掩码': '位运算',
    '异或性质': '位运算',
    'GCD': '整除与GCD',
    'LCM': '整除与GCD',
    '最大公约数': '整除与GCD',
    '最小公倍数': '整除与GCD',
    '辗转相除法': '整除与GCD',
    '整除': '整除与GCD',
    '质数': '质数与素数筛',
    '素数': '质数与素数筛',
    '筛法': '质数与素数筛',
    '素数筛': '质数与素数筛',
    '埃氏筛': '质数与素数筛',
    '线性筛': '质数与素数筛',
    '欧拉筛': '质数与素数筛',
    '约数': '唯一分解与约数',
    '因数': '唯一分解与约数',
    '质因数分解': '唯一分解与约数',
    '唯一分解定理': '唯一分解与约数',
    '同余': '同余与逆元',
    '乘法逆元': '同余与逆元',
    '逆元': '同余与逆元',
    '费马小定理': '同余与逆元',
    '排列组合': '计数与排列组合',
    '组合数学': '计数与排列组合',
    '加法原理': '计数与排列组合',
    '乘法原理': '计数与排列组合',
    '组合数': '杨辉三角与组合数',
    '杨辉三角': '杨辉三角与组合数',
    'Lucas定理': '杨辉三角与组合数',
    'exgcd': '扩展欧几里得与CRT',
    '扩展欧几里得': '扩展欧几里得与CRT',
    '中国剩余定理': '扩展欧几里得与CRT',
    'CRT': '扩展欧几里得与CRT',
    '矩阵乘法': '矩阵快速幂',
    '数学期望': '概率与期望',
    'Nim游戏': '博弈论',
    'SG函数': '博弈论',
    '凸包': '计算几何',
    '平面几何': '计算几何',
}


def is_meta_tag(tag: str) -> bool:
    t = str(tag or '').strip()
    if not t:
        return True
    if t in META_SKIP_TAGS:
        return True
    if GESP_LEVEL_OR_THEORY_RE.match(t) or PYTHON_EXAM_LEVEL_RE.match(t) or EXAM_PERIOD_TAG_RE.match(t):
        return True
    return False


def _canonicalize_one(raw: str, language: str) -> tuple[str | None, str | None, str | None]:
    """将单个输入标签转为 (细粒度标准词, 粗大类词, 错误信息)。"""
    t = str(raw or '').strip()
    if not t or is_meta_tag(t):
        return None, None, None

    # 1. 先检查是否直接命中细粒度标准标签
    if t in TAG_META:
        if language == 'python' and t in CPP_ONLY_TAGS:
            return _CPP_TO_PY_FALLBACK.get(t, t), None, None
        if language == 'cpp' and t in PYTHON_ONLY_TAGS:
            return _PY_TO_CPP_FALLBACK.get(t, t), None, None
        return t, None, None

    # 2. 检查精确别名映射（不区分大小写辅助匹配英文缩写）
    alias_hit = TAG_ALIASES.get(t)
    if not alias_hit:
        lower_map = {k.lower(): v for k, v in TAG_ALIASES.items()}
        alias_hit = lower_map.get(t.lower())
    if alias_hit:
        if language == 'python' and alias_hit in CPP_ONLY_TAGS:
            alias_hit = _CPP_TO_PY_FALLBACK.get(alias_hit, alias_hit)
        elif language == 'cpp' and alias_hit in PYTHON_ONLY_TAGS:
            alias_hit = _PY_TO_CPP_FALLBACK.get(alias_hit, alias_hit)
        return alias_hit, None, None

    # 3. 检查是否为粗大类词（用于与细粒度词同现时吸收，或单独出现时兜底）
    if t in COARSE_UMBRELLA_DEFAULT:
        return None, t, None

    return None, None, f'非标准算法标签「{t}」不在 5 阶段标准词表中，请从标准细粒度标签清单中选择精确标签'


def resolve_knowledge_tags(
    raw_tags: list[str],
    primary_tag: str | None = None,
    *,
    language: str = 'cpp',
    max_tags: int = 4,
    strict_fine_grained: bool = False,
) -> tuple[list[str], list[str]]:
    """校验并归一化知识点标签，返回 (normalized_tags, issues)。

    输出保证：
    1. normalized_tags[0] 永远是唯一核心细粒度主考点标签（供 19 门课程 1:1 归类）。
    2. 若存在中高级算法标签，自动剔除「单层循环/分支结构/一维数组」等底层语法噪音。
    3. 自动在末尾补齐主考点的精炼所属大类标签（如「01背包」自动补「动态规划」），总长不超过 max_tags。
    """
    lang = 'python' if language == 'python' else 'cpp'
    candidates: list[str] = []
    if primary_tag and str(primary_tag).strip():
        candidates.append(str(primary_tag).strip())
    for item in (raw_tags or []):
        if str(item or '').strip():
            candidates.append(str(item).strip())

    fine_tags: list[str] = []
    coarse_tags: list[str] = []
    issues: list[str] = []

    for raw in candidates:
        fine, coarse, err = _canonicalize_one(raw, lang)
        if err:
            issues.append(err)
        elif fine and fine not in fine_tags:
            fine_tags.append(fine)
        elif coarse and coarse not in coarse_tags:
            coarse_tags.append(coarse)

    if issues:
        return [], issues

    # 处理粗大类标签：若已有同大类的细粒度标签，则粗大类自动吸收；否则看是否需要报错细化或平滑回退
    covered_umbrellas = {TAG_META[f]['umbrella'] for f in fine_tags}
    for coarse in coarse_tags:
        fallback = COARSE_UMBRELLA_DEFAULT[coarse]
        umb = TAG_META[fallback]['umbrella']
        if coarse in covered_umbrellas or umb in covered_umbrellas:
            continue
        if strict_fine_grained:
            options = [k for k, m in TAG_META.items() if m['umbrella'] == umb and (lang == 'python' or k not in PYTHON_ONLY_TAGS)]
            issues.append(f'标签「{coarse}」粒度过粗，请改选具体细粒度标签：{" / ".join(options[:10])}')
        else:
            if lang == 'python' and fallback in CPP_ONLY_TAGS:
                fallback = _CPP_TO_PY_FALLBACK.get(fallback, fallback)
            if fallback not in fine_tags:
                fine_tags.append(fallback)
                covered_umbrellas.add(umb)

    if issues:
        return [], issues

    if not fine_tags:
        return [], ['缺少有效知识点标签，请从标准细粒度标签清单中选择 1~3 个标签']

    # 底层语法去噪：只要存在非基础噪音的进阶算法/结构标签，就剔除底层语法噪音标签
    advanced = [t for t in fine_tags if t not in BASIC_SYNTAX_NOISE_TAGS]
    if advanced:
        fine_tags = advanced

    # 控制细粒度标签最多保留前 3 个（留位置给所属大类标签），主考点恒在 fine_tags[0]
    primary = fine_tags[0]
    primary_umbrella = TAG_META[primary]['umbrella']

    result: list[str] = []
    for t in fine_tags[:3]:
        if t not in result:
            result.append(t)

    # 自动补齐主考点所属大类标签（若与细粒度词不同且未超上限），兼顾题库按大类检索
    if primary_umbrella and primary_umbrella not in result:
        if len(result) >= max_tags:
            result = result[:max_tags - 1]
        result.append(primary_umbrella)

    # 若还有富余槽位，再补次要考点的所属大类
    for t in fine_tags[1:3]:
        if len(result) >= max_tags:
            break
        umb = TAG_META[t]['umbrella']
        if umb and umb not in result:
            result.append(umb)

    return result[:max_tags], []


def has_out_of_gesp_tag(tags: list[str]) -> bool:
    """判断标签列表中是否包含超出 GESP 八级考纲的高阶算法标签。"""
    for raw in tags or []:
        t = str(raw or '').strip()
        fine = t if t in TAG_META else TAG_ALIASES.get(t)
        if fine in GESP_OUT_OF_SYLLABUS_TAGS:
            return True
    return False


def route_cpp_course(tags: list[str]) -> dict | None:
    """根据题目标准标签列表，1:1 路由到 5 阶段 19 门 C++ 标准课程与标准章节。"""
    for raw in tags or []:
        t = str(raw or '').strip()
        if not t or is_meta_tag(t) or t in PYTHON_ONLY_TAGS:
            continue
        fine = t if (t in TAG_META and TAG_META[t]['course']) else TAG_ALIASES.get(t)
        if not fine or fine in PYTHON_ONLY_TAGS:
            fine = COARSE_UMBRELLA_DEFAULT.get(t)
        if fine and fine in TAG_META and TAG_META[fine]['course']:
            meta = TAG_META[fine]
            course_spec = COURSE_BY_TITLE[meta['course']]
            return {
                'course': course_spec.title,
                'chapter': meta['chapter'],
                'chapter_idx': meta['chapter_idx'],
                'course_chapters': list(course_spec.chapters),
                'direction': course_spec.direction,
                'kind': course_spec.kind,
                'umbrella': meta['umbrella'],
                'primary_tag': fine,
            }
    return None


def compact_taxonomy_markdown(include_python: bool = False) -> str:
    """生成嵌入 LLM System Prompt 的紧凑版 5 阶段标准细粒度标签表（约 1800 字）。"""
    stage_titles = {
        1: '一阶·语法入门与进阶',
        2: '二阶·普及基础算法',
        3: '三阶·普及核心算法与结构',
        4: '四阶·提高与竞赛进阶',
        5: '五阶·数论与组合数学',
    }
    lines: list[str] = []
    cur_stage = 0
    for c in STAGE_COURSES:
        if c.stage != cur_stage:
            cur_stage = c.stage
            lines.append(f'- **{stage_titles[cur_stage]}**：')
        chs = [ch for ch in c.chapters if include_python or ch not in PYTHON_ONLY_TAGS]
        if not include_python:
            pass
        else:
            chs = [ch for ch in chs if ch not in CPP_ONLY_TAGS]
        lines.append(f'  - {c.title}：`{"` · `".join(chs)}`')
    if include_python:
        py_tags = '` · `'.join(PYTHON_ONLY_TAGS.keys())
        lines.append(f'  - Python专属容器与IO：`{py_tags}`')
    return '\n'.join(lines)
