"""青石练习场统一细粒度算法/语法标签词表与 5 阶段 19 门课程目录真源。

核心职责：
1. 维护「5 大教学阶段 · 19 门 C++ 标准课程 · 162 个细粒度标准标签」（外加 5 个 Python 专属语法标签）。
2. 为每章维护权威的「GESP 1~8 级 / 竞赛进阶」与「NOI 2025 大纲级别」双轨元数据。
3. 提供严格白名单校验、近义词自动转正、粗大类自动吸收/提示细化、底层语法去噪、主考点置顶与所属大类自动补齐。
4. 为入库后自动归课（app/training.py）提供零歧义的 1:1「主考点细粒度标签 → (标准课程, 标准章节, 章节顺序)」映射。
"""
from __future__ import annotations

import re
from dataclasses import dataclass

GESP_LEVEL_OR_THEORY_RE = re.compile(r'^GESP\s*(?:[1-8]|[一二三四五六七八])\s*级(?:理论)?$')
PYTHON_EXAM_LEVEL_RE = re.compile(
    r'^(?:(?:GESP|CIE)\s*Python\s*(?:[1-8]|[一二三四五六七八])级|Python\s*(?:[1-8]|[一二三四五六七八])级)$'
)
EXAM_PERIOD_TAG_RE = re.compile(r'^(?:19|20)\d{2}年(?:0?[1-9]|1[0-2])月(?:认证)?$')

# 外层单独管理的竞赛/题型元数据标签，不参与知识点词表校验
META_SKIP_TAGS = {
    '官方真题', 'CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI',
    'CIE', 'CIE素养赛', 'GESP', 'Python', 'C++', '仅C++', '编程题', '单选题', '判断题', '客观题', '理论', '理论专项',
}


@dataclass(frozen=True)
class CourseSpec:
    title: str
    stage: int
    direction: str
    kind: str
    umbrella: str
    chapters: tuple[str, ...]
    language: str = 'cpp'


# 5 大教学阶段 · 19 门标准 C++ 课程（合计 162 个细粒度标准章节标签）
STAGE_COURSES: tuple[CourseSpec, ...] = (
    # 第一阶段：语法入门与进阶（GESP 1~6 级 / CSP-X）
    CourseSpec(
        title='语法入门',
        stage=1,
        direction='CSP-X',
        kind='基础入门',
        umbrella='基础语法',
        chapters=(
            '变量与算术运算', '格式化输入输出', '基础条件判断', '多分支与复合条件',
            '循环累加与最值', '循环控制与规律', '嵌套循环', '图形输出',
            '数位拆解', '数学库函数',
        ),
    ),
    CourseSpec(
        title='进阶语法与容器',
        stage=1,
        direction='CSP-X',
        kind='基础入门',
        umbrella='基础语法',
        chapters=(
            '数组遍历与统计', '桶标记与去重', '二维数组', '字符与ASCII',
            '字符串处理与模拟', '回文与子串处理', '进制转换', '位运算',
            '函数与作用域', '结构体', '指针与引用', '文件操作',
            '面向对象与类', 'STL容器',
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
            '过程模拟', '规则与计分模拟', '二维矩阵模拟', '日期与周期模拟',
            '高精度运算', '复杂模拟', '思维构造',
        ),
    ),
    CourseSpec(
        title='枚举、递推与分治',
        stage=2,
        direction='CSP-J',
        kind='基础入门',
        umbrella='枚举',
        chapters=(
            '单重与多重枚举', '枚举优化', '二进制枚举', '递推',
            '递归', '分治', '快速排序与第k大', '归并排序与逆序对',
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
            '直接贪心与构造', '排序贪心', '区间贪心', '优先队列贪心',
            '邻项交换贪心', '反悔贪心', '中位数与均分贪心',
        ),
    ),
    # 第三阶段：普及核心算法与结构（GESP 5~8 级 / CSP-J 压轴 ~ CSP-S 入门）
    CourseSpec(
        title='深度优先搜索',
        stage=3,
        direction='CSP-J',
        kind='算法专题',
        umbrella='搜索',
        chapters=(
            '排列组合搜索', '连通块与洪水填充', '迷宫与回溯',
            '搜索剪枝', '记忆化搜索', '折半搜索', '迭代加深',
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
            '链表', '栈', '表达式求值', '队列', '单调栈', '单调队列',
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
            '一维线性DP', '状态机与划分DP', '二维序列DP', 'LIS与LCS', '网格DP',
            '01背包', '完全背包', '多重与分组背包', '二维费用与背包计数', '区间DP',
        ),
    ),
    # 第四阶段：提高与竞赛进阶（GESP 6~8 级 / CSP-S / NOIP / 省选基础）
    CourseSpec(
        title='树论专题',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='树',
        chapters=(
            '树的存储与遍历', '二叉树遍历', '二叉搜索树', '哈夫曼树', 'DFS序与子树统计',
            '树的直径与重心', '树上倍增与LCA', '树上差分', '基环树', '树链剖分',
        ),
    ),
    CourseSpec(
        title='图论基础',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='图论',
        chapters=(
            '图的存储与遍历', '拓扑排序与DAG', 'Dijkstra最短路',
            'SPFA与负环次短路', '多源最短路Floyd', '分层图最短路', '最小生成树',
            '二分图判定与染色',
        ),
    ),
    CourseSpec(
        title='图论进阶',
        stage=4,
        direction='CSP-S',
        kind='算法专题',
        umbrella='图论',
        chapters=(
            '差分约束', '欧拉路径与回路', '强连通分量', '2-SAT', '割点与桥',
            '二分图匹配', '最大流与最小割', '费用流',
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
            '权值线段树', '扫描线', '可持久化线段树', '笛卡尔树',
            '平衡树', '分块', '莫队',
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
            '整除与GCD', '质数与素数筛', '唯一分解与约数',
            '快速幂', '同余与模运算', '逆元与欧拉定理',
        ),
    ),
    CourseSpec(
        title='组合与进阶数学',
        stage=5,
        direction='CSP-S',
        kind='算法专题',
        umbrella='数学',
        chapters=(
            '计数与排列组合', '杨辉三角与组合数', '卡特兰数与特殊计数', '容斥原理',
            '扩展欧几里得与CRT', '矩阵快速幂', '高斯消元',
            '概率与期望', '博弈论', '基础平面几何', '计算几何',
        ),
    ),
)

# 162 章 GESP 等级映射真源（'1'..'8' 或 'adv'=竞赛进阶/超GESP8级）
CHAPTER_GESP_LEVEL: dict[str, str] = {
    # GESP 一级 (6)
    '变量与算术运算': '1',
    '格式化输入输出': '1',
    '基础条件判断': '1',
    '多分支与复合条件': '1',
    '循环累加与最值': '1',
    '循环控制与规律': '1',
    # GESP 二级 (4)
    '嵌套循环': '2',
    '图形输出': '2',
    '数位拆解': '2',
    '数学库函数': '2',
    # GESP 三级 (11)
    '字符与ASCII': '3',
    '数组遍历与统计': '3',
    '桶标记与去重': '3',
    '字符串处理与模拟': '3',
    '回文与子串处理': '3',
    '进制转换': '3',
    '位运算': '3',
    '过程模拟': '3',
    '规则与计分模拟': '3',
    '日期与周期模拟': '3',
    '单重与多重枚举': '3',
    # GESP 四级 (12)
    '二维数组': '4',
    '函数与作用域': '4',
    '结构体': '4',
    '指针与引用': '4',
    '文件操作': '4',
    '二维矩阵模拟': '4',
    '枚举优化': '4',
    '递推': '4',
    '基础排序': '4',
    '结构体排序': '4',
    '桶排与计数排序': '4',
    '一维前缀和': '4',
    # GESP 五级 (28)
    'STL容器': '5',
    '高精度运算': '5',
    '复杂模拟': '5',
    '思维构造': '5',
    '二进制枚举': '5',
    '递归': '5',
    '分治': '5',
    '快速排序与第k大': '5',
    '归并排序与逆序对': '5',
    '二维前缀和': '5',
    '一维差分': '5',
    '二维差分': '5',
    '双指针': '5',
    '滑动窗口': '5',
    '二分查找': '5',
    '二分答案': '5',
    '实数二分': '5',
    '直接贪心与构造': '5',
    '排序贪心': '5',
    '区间贪心': '5',
    '邻项交换贪心': '5',
    '中位数与均分贪心': '5',
    '链表': '5',
    '整除与GCD': '5',
    '质数与素数筛': '5',
    '唯一分解与约数': '5',
    '快速幂': '5',
    '同余与模运算': '5',
    # GESP 六级 (19)
    '面向对象与类': '6',
    '优先队列贪心': '6',
    '排列组合搜索': '6',
    '迷宫与回溯': '6',
    '搜索剪枝': '6',
    '网格最短步BFS': '6',
    '状态空间BFS': '6',
    '栈': '6',
    '表达式求值': '6',
    '队列': '6',
    '优先队列': '6',
    '一维线性DP': '6',
    '状态机与划分DP': '6',
    '01背包': '6',
    '完全背包': '6',
    '树的存储与遍历': '6',
    '二叉树遍历': '6',
    '二叉搜索树': '6',
    '哈夫曼树': '6',
    # GESP 七级 (16)
    '连通块与洪水填充': '7',
    '记忆化搜索': '7',
    '多源BFS': '7',
    '哈希表': '7',
    '并查集': '7',
    '二维序列DP': '7',
    'LIS与LCS': '7',
    '网格DP': '7',
    '多重与分组背包': '7',
    '二维费用与背包计数': '7',
    '区间DP': '7',
    'DFS序与子树统计': '7',
    '树的直径与重心': '7',
    '图的存储与遍历': '7',
    '二分图判定与染色': '7',
    '树形DP': '7',
    # GESP 八级 (9)
    '树上倍增与LCA': '8',
    '树上差分': '8',
    'Dijkstra最短路': '8',
    '多源最短路Floyd': '8',
    '最小生成树': '8',
    '倍增': '8',
    '计数与排列组合': '8',
    '杨辉三角与组合数': '8',
    '基础平面几何': '8',
    # 竞赛进阶 (57)
    '离散化': 'adv',
    '三分': 'adv',
    '反悔贪心': 'adv',
    '折半搜索': 'adv',
    '迭代加深': 'adv',
    '01BFS': 'adv',
    '双向BFS': 'adv',
    '优先队列BFS': 'adv',
    '单调栈': 'adv',
    '单调队列': 'adv',
    '扩展域与带权并查集': 'adv',
    '基环树': 'adv',
    '树链剖分': 'adv',
    '拓扑排序与DAG': 'adv',
    'SPFA与负环次短路': 'adv',
    '分层图最短路': 'adv',
    '差分约束': 'adv',
    '欧拉路径与回路': 'adv',
    '强连通分量': 'adv',
    '2-SAT': 'adv',
    '割点与桥': 'adv',
    '二分图匹配': 'adv',
    '最大流与最小割': 'adv',
    '费用流': 'adv',
    '树上背包': 'adv',
    '换根DP': 'adv',
    '状压DP': 'adv',
    '数位DP': 'adv',
    '概率期望DP': 'adv',
    '单调队列优化DP': 'adv',
    '斜率优化DP': 'adv',
    'ST表': 'adv',
    '树状数组': 'adv',
    '线段树基础': 'adv',
    '权值线段树': 'adv',
    '扫描线': 'adv',
    '可持久化线段树': 'adv',
    '笛卡尔树': 'adv',
    '平衡树': 'adv',
    '分块': 'adv',
    '莫队': 'adv',
    '字符串哈希': 'adv',
    'KMP': 'adv',
    '字典树Trie': 'adv',
    '01Trie': 'adv',
    '马拉车': 'adv',
    'AC自动机': 'adv',
    '后缀结构': 'adv',
    '逆元与欧拉定理': 'adv',
    '卡特兰数与特殊计数': 'adv',
    '容斥原理': 'adv',
    '扩展欧几里得与CRT': 'adv',
    '矩阵快速幂': 'adv',
    '高斯消元': 'adv',
    '概率与期望': 'adv',
    '博弈论': 'adv',
    '计算几何': 'adv',
}

# 162 章 NOI 2025 大纲级别与难度系数参考
CHAPTER_NOI_LEVEL: dict[str, str] = {
    '变量与算术运算': '入门【01~02】',
    '格式化输入输出': '入门【02】',
    '基础条件判断': '入门【01~02】',
    '多分支与复合条件': '入门【02】',
    '循环累加与最值': '入门【02】',
    '循环控制与规律': '入门【02】',
    '嵌套循环': '入门【03】',
    '图形输出': '入门【03】',
    '数位拆解': '入门【02】',
    '数学库函数': '入门【03】',
    '数组遍历与统计': '入门【01】',
    '桶标记与去重': '入门【01~03】',
    '二维数组': '入门【03】',
    '字符与ASCII': '入门【02】',
    '字符串处理与模拟': '入门【02】',
    '回文与子串处理': '入门【02~03】',
    '进制转换': '入门【01】',
    '位运算': '入门【02】 / 提高【05】',
    '函数与作用域': '入门【02~03】',
    '结构体': '入门【03】',
    '指针与引用': '入门【04~05】',
    '文件操作': '入门【02】',
    '面向对象与类': '提高【06】',
    'STL容器': '入门【04】~提高【05】',
    '过程模拟': '入门【01】',
    '规则与计分模拟': '入门【01~02】',
    '二维矩阵模拟': '入门【03】',
    '日期与周期模拟': '入门【01~02】',
    '高精度运算': '入门【04】',
    '复杂模拟': '入门【03~04】',
    '思维构造': '入门【04】~NOI【09】',
    '单重与多重枚举': '入门【01】',
    '枚举优化': '入门【02~03】',
    '二进制枚举': '入门【02~04】',
    '递推': '入门【03】',
    '递归': '入门【02~04】',
    '分治': '提高【06】 / NOI【09】',
    '快速排序与第k大': '提高【05】',
    '归并排序与逆序对': '提高【05】',
    '基础排序': '入门【03】',
    '结构体排序': '入门【03】',
    '桶排与计数排序': '入门【03】~提高【06】',
    '离散化': '提高【06】',
    '一维前缀和': '入门【03】',
    '二维前缀和': '入门【03】',
    '一维差分': '入门【04】',
    '二维差分': '入门【04】',
    '双指针': '入门【04】~提高【05】',
    '滑动窗口': '入门【04】~提高【05】',
    '二分查找': '入门【04】',
    '二分答案': '入门【04】',
    '实数二分': '入门【04】',
    '三分': '提高【06】',
    '直接贪心与构造': '入门【03】',
    '排序贪心': '入门【03】',
    '区间贪心': '入门【03~04】',
    '优先队列贪心': '提高【05~06】',
    '邻项交换贪心': '入门【04】~提高【05】',
    '反悔贪心': '提高【06~07】',
    '中位数与均分贪心': '入门【04】',
    '排列组合搜索': '入门【05】',
    '连通块与洪水填充': '入门【05】',
    '迷宫与回溯': '入门【05】',
    '搜索剪枝': '提高【06】',
    '记忆化搜索': '提高【06】',
    '折半搜索': '提高【07】',
    '迭代加深': '提高【07】',
    '网格最短步BFS': '入门【05】',
    '状态空间BFS': '入门【05】',
    '多源BFS': '入门【05】~提高【06】',
    '01BFS': '提高【05~06】',
    '双向BFS': '提高【07】',
    '优先队列BFS': '提高【07】',
    '链表': '入门【03】',
    '栈': '入门【03】',
    '表达式求值': '入门【03~04】',
    '队列': '入门【03】',
    '单调栈': '提高【05】',
    '单调队列': '提高【05】',
    '优先队列': '提高【05~06】',
    '哈希表': '提高【05~06】',
    '并查集': '提高【06】',
    '扩展域与带权并查集': '提高【06~07】',
    '一维线性DP': '入门【04】',
    '状态机与划分DP': '入门【04】~提高【06】',
    '二维序列DP': '提高【06】',
    'LIS与LCS': '入门【04~05】',
    '网格DP': '入门【04】~提高【06】',
    '01背包': '入门【05】',
    '完全背包': '入门【05】',
    '多重与分组背包': '入门【05】~提高【06】',
    '二维费用与背包计数': '提高【06】',
    '区间DP': '入门【05】',
    '树的存储与遍历': '入门【03~04】',
    '二叉树遍历': '入门【03~04】',
    '二叉搜索树': '入门【04】',
    '哈夫曼树': '入门【04】',
    'DFS序与子树统计': '提高【06】',
    '树的直径与重心': '提高【06】',
    '树上倍增与LCA': '提高【06】',
    '树上差分': '提高【06】',
    '基环树': 'NOI【08】',
    '树链剖分': 'NOI【08】~【10】',
    '图的存储与遍历': '入门【04】~提高【05】',
    '拓扑排序与DAG': '提高【06】',
    'Dijkstra最短路': '提高【06】',
    'SPFA与负环次短路': '提高【06~07】',
    '多源最短路Floyd': '提高【06】',
    '分层图最短路': '提高【06~07】',
    '最小生成树': '提高【06】',
    '二分图判定与染色': '提高【05】',
    '差分约束': '提高【06~07】',
    '欧拉路径与回路': '提高【06】',
    '强连通分量': '提高【07】',
    '2-SAT': 'NOI【08】',
    '割点与桥': '提高【07】',
    '二分图匹配': '提高【07】',
    '最大流与最小割': 'NOI【08】',
    '费用流': 'NOI【08~09】',
    '树形DP': '提高【06】',
    '树上背包': '提高【06~07】',
    '换根DP': '提高【06~07】',
    '状压DP': '提高【07】',
    '数位DP': '提高【07】',
    '概率期望DP': 'NOI【08~09】',
    '单调队列优化DP': '提高【08】',
    '斜率优化DP': '提高【08】~NOI【09】',
    '倍增': '入门【04】~提高【06】',
    'ST表': '提高【06】',
    '树状数组': '提高【06】',
    '线段树基础': '提高【06】',
    '权值线段树': '提高【07】',
    '扫描线': '提高【07】',
    '可持久化线段树': 'NOI【08】',
    '笛卡尔树': '提高【07】',
    '平衡树': '提高【08】',
    '分块': 'NOI【08】',
    '莫队': 'NOI【08】',
    '字符串哈希': '提高【06】',
    'KMP': '提高【06】 / NOI【08】',
    '字典树Trie': '提高【06】',
    '01Trie': '提高【07】',
    '马拉车': '提高【07】',
    'AC自动机': 'NOI【08】',
    '后缀结构': 'NOI【08~10】',
    '整除与GCD': '入门【03】',
    '质数与素数筛': '入门【03~04】',
    '唯一分解与约数': '入门【03】',
    '快速幂': '入门【04】~提高【05】',
    '同余与模运算': '入门【03】~提高【05】',
    '逆元与欧拉定理': '提高【07】',
    '计数与排列组合': '入门【02~04】~提高【06】',
    '杨辉三角与组合数': '入门【04】~提高【06】',
    '卡特兰数与特殊计数': '提高【06~07】',
    '容斥原理': '提高【07】',
    '扩展欧几里得与CRT': '提高【07】',
    '矩阵快速幂': '提高【06】',
    '高斯消元': '提高【07】',
    '概率与期望': 'NOI【08~10】',
    '博弈论': 'NOI【09】',
    '基础平面几何': '入门【01】~提高【06】',
    '计算几何': 'NOI【08~09】',
}

# 跨领域细粒度标签的精确所属大类覆盖（让题库大类筛选更符合直觉）
_CUSTOM_UMBRELLA: dict[str, str] = {
    '思维构造': '构造',
    '高精度运算': '高精度',
    '递推': '递推',
    '递归': '递归',
    '分治': '分治',
    '快速排序与第k大': '排序',
    '归并排序与逆序对': '排序',
    '基础排序': '排序',
    '结构体排序': '排序',
    '桶排与计数排序': '排序',
    '离散化': '排序',
    '双指针': '双指针',
    '滑动窗口': '双指针',
    '字符与ASCII': '字符串',
    '字符串处理与模拟': '字符串',
    '回文与子串处理': '字符串',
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
    '结构体', '指针与引用', 'STL容器', '面向对象与类',
}

# Python 误用 C++ 容器标签时的自动等价转换
_CPP_TO_PY_FALLBACK: dict[str, str] = {
    '数组遍历与统计': '列表',
    '桶标记与去重': '列表',
    '结构体': '字典与集合',
    'STL容器': '字典与集合',
    '文件操作': '文件读写',
}
_PY_TO_CPP_FALLBACK: dict[str, str] = {
    '列表': '数组遍历与统计',
    '字典与集合': '哈希表',
    '文件读写': '文件操作',
}

# 高阶算法存在时自动剔除的底层语法噪音标签（二维数组、桶标记与去重、结构体、字典与集合保留，因常构成建模核心）
BASIC_SYNTAX_NOISE_TAGS: set[str] = {
    '变量与算术运算', '格式化输入输出', '基础条件判断', '多分支与复合条件',
    '循环累加与最值', '循环控制与规律', '嵌套循环',
    '数位拆解', '数学库函数', '数组遍历与统计', '函数与作用域',
    '指针与引用', '文件操作', '列表', '元组', '推导式', '文件读写',
}

# 明确超出 GESP 八级大纲的高阶竞赛标签（由 CHAPTER_GESP_LEVEL == 'adv' 自动派生，单一真源）
GESP_OUT_OF_SYLLABUS_TAGS: set[str] = {
    ch for ch, lv in CHAPTER_GESP_LEVEL.items() if lv == 'adv'
}

# 构建主索引：canonical_tag -> {course, chapter, chapter_idx, stage, direction, kind, umbrella, gesp_level, noi_level}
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
            'gesp_level': CHAPTER_GESP_LEVEL[_ch],
            'noi_level': CHAPTER_NOI_LEVEL[_ch],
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
        'gesp_level': '3',
        'noi_level': '',
    }

# Python 同源 5 阶段标准课程体系（复用 C++ 19 门标准课，剔除纯 C++ 专属章并做 Python 适配命名）
PYTHON_EXCLUDED_CHAPTERS: frozenset[str] = frozenset({
    '指针与引用',
    '高精度运算',
})

# C++ GESP 1~4 级语言无关题目 → Python 1~4 级标准课单向自动同步配置
PYTHON_SYNC_MAX_GESP_LEVEL = 4
CPP_ONLY_SYNTAX_TAGS: frozenset[str] = frozenset({'仅C++', '指针与引用', '文件操作'})

# 对齐 packages/dtoj-study/syllabus.ts PYTHON_GESP_RENAME 的 Python 章节适配命名
PYTHON_CHAPTER_RENAME: dict[str, str] = {
    '格式化输入输出': '输入输出与格式化',
    '数组遍历与统计': '列表遍历与统计',
    '二维数组': '二维列表与矩阵',
    '结构体': '字典与自定义结构',
    '结构体排序': '自定义排序与key函数',
    'STL容器': 'Python常用容器',
}

_PYTHON_RENAME_TO_CPP: dict[str, str] = {v: k for k, v in PYTHON_CHAPTER_RENAME.items()}

# Python 专属语法标签 → Python 标准章节映射
_PYTHON_ONLY_TO_CHAPTER: dict[str, str] = {
    '列表': '列表遍历与统计',
    '元组': '列表遍历与统计',
    '字典与集合': '字典与自定义结构',
    '推导式': 'Python常用容器',
    '文件读写': '文件操作',
}

_PYTHON_STAGE_DIRECTION: dict[int, str] = {
    1: '入门',
    2: '基础',
    3: '进阶',
    4: '进阶',
    5: '进阶',
}

_PYTHON_STAGE_KIND: dict[int, str] = {
    1: 'Python基础',
    2: '算法训练',
    3: '算法训练',
    4: '算法训练',
    5: '算法训练',
}


def _build_python_stage_courses() -> tuple[CourseSpec, ...]:
    courses: list[CourseSpec] = []
    for c in STAGE_COURSES:
        py_chapters = tuple(
            PYTHON_CHAPTER_RENAME.get(ch, ch)
            for ch in c.chapters
            if ch not in PYTHON_EXCLUDED_CHAPTERS
        )
        if not py_chapters:
            continue
        courses.append(CourseSpec(
            title=f'Python {c.title}',
            stage=c.stage,
            direction=_PYTHON_STAGE_DIRECTION[c.stage],
            kind=_PYTHON_STAGE_KIND[c.stage],
            umbrella=c.umbrella,
            chapters=py_chapters,
            language='python',
        ))
    return tuple(courses)


PYTHON_STAGE_COURSES: tuple[CourseSpec, ...] = _build_python_stage_courses()
PYTHON_COURSE_BY_TITLE: dict[str, CourseSpec] = {c.title: c for c in PYTHON_STAGE_COURSES}
PYTHON_TAG_META: dict[str, dict] = {}
for _py_course in PYTHON_STAGE_COURSES:
    for _idx, _py_ch in enumerate(_py_course.chapters):
        _cpp_ch = _PYTHON_RENAME_TO_CPP.get(_py_ch, _py_ch)
        PYTHON_TAG_META[_py_ch] = {
            'course': _py_course.title,
            'chapter': _py_ch,
            'chapter_idx': _idx,
            'stage': _py_course.stage,
            'direction': _py_course.direction,
            'kind': _py_course.kind,
            'language': 'python',
            'umbrella': _CUSTOM_UMBRELLA.get(_cpp_ch, _py_course.umbrella),
            'gesp_level': CHAPTER_GESP_LEVEL[_cpp_ch],
            'noi_level': CHAPTER_NOI_LEVEL[_cpp_ch],
        }

# 4 大成长阶段 · 8 门 Scratch 标准模块课程（合计 20 个标准模块章节，独立命名空间）
SCRATCH_STAGE_COURSES: tuple[CourseSpec, ...] = (
    # 第一阶段：启蒙入门（GESP 1级 / CIE 1级）
    CourseSpec(
        title='Scratch 舞台、角色与运动',
        stage=1,
        direction='启蒙入门',
        kind='模块专题',
        umbrella='启蒙入门',
        chapters=('界面造型与背景', '运动坐标与方向'),
        language='scratch',
    ),
    CourseSpec(
        title='Scratch 事件、声音与顺序交互',
        stage=1,
        direction='启蒙入门',
        kind='模块专题',
        umbrella='启蒙入门',
        chapters=('事件触发与顺序', '声音与外观特效'),
        language='scratch',
    ),
    # 第二阶段：逻辑基础（GESP 2级 / CIE 2级）
    CourseSpec(
        title='Scratch 循环、分支与侦测',
        stage=2,
        direction='逻辑基础',
        kind='模块专题',
        umbrella='逻辑基础',
        chapters=('基础循环与嵌套', '条件分支与布尔逻辑', '碰撞侦测与交互'),
        language='scratch',
    ),
    CourseSpec(
        title='Scratch 广播协作与画笔绘图',
        stage=2,
        direction='逻辑基础',
        kind='模块专题',
        umbrella='逻辑基础',
        chapters=('消息广播与多角色', '画笔与图形绘制'),
        language='scratch',
    ),
    # 第三阶段：数据进阶（GESP 3级 / CIE 3级）
    CourseSpec(
        title='Scratch 变量、运算与克隆',
        stage=3,
        direction='数据进阶',
        kind='模块专题',
        umbrella='数据进阶',
        chapters=('变量计分与状态', '数学与随机运算', '克隆机制与分身'),
        language='scratch',
    ),
    CourseSpec(
        title='Scratch 字符串与列表基础',
        stage=3,
        direction='数据进阶',
        kind='模块专题',
        umbrella='数据进阶',
        chapters=('字符串拼接与处理', '列表存储与遍历'),
        language='scratch',
    ),
    # 第四阶段：算法与综合创作（GESP 4级 / CIE 4级 / CIE素养赛）
    CourseSpec(
        title='Scratch 自制积木与算法思维',
        stage=4,
        direction='算法与综合创作',
        kind='模块专题',
        umbrella='算法与综合创作',
        chapters=('自制积木与模块化', '递推与规律模拟', '枚举与查找思维', '列表排序与去重'),
        language='scratch',
    ),
    CourseSpec(
        title='Scratch 综合游戏与竞赛实战',
        stage=4,
        direction='算法与综合创作',
        kind='模块专题',
        umbrella='算法与综合创作',
        chapters=('综合创意游戏', '竞赛压轴实操'),
        language='scratch',
    ),
)

SCRATCH_COURSE_BY_TITLE: dict[str, CourseSpec] = {c.title: c for c in SCRATCH_STAGE_COURSES}
SCRATCH_TAG_META: dict[str, dict] = {}
for _sc_course in SCRATCH_STAGE_COURSES:
    for _idx, _sc_ch in enumerate(_sc_course.chapters):
        SCRATCH_TAG_META[_sc_ch] = {
            'course': _sc_course.title,
            'chapter': _sc_ch,
            'chapter_idx': _idx,
            'stage': _sc_course.stage,
            'direction': _sc_course.direction,
            'kind': _sc_course.kind,
            'language': 'scratch',
            'umbrella': _sc_course.umbrella,
            'gesp_level': str(_sc_course.stage),
        }

# Scratch 常见近义词/旧标签 → 20 标准模块章节归一化映射（独立命名空间，不影响 C++/Python）
SCRATCH_TAG_ALIASES: dict[str, str] = {
    # 第一阶段：启蒙入门
    'Scratch界面、造型与背景': '界面造型与背景',
    '界面与背景': '界面造型与背景',
    '造型与背景': '界面造型与背景',
    '舞台与角色': '界面造型与背景',
    '外观与造型': '界面造型与背景',
    '运动、坐标与方向': '运动坐标与方向',
    '运动与坐标': '运动坐标与方向',
    '运动与方向': '运动坐标与方向',
    '运动与外观': '运动坐标与方向',
    '坐标与方向': '运动坐标与方向',
    '事件、侦测与控制': '事件触发与顺序',
    '事件触发': '事件触发与顺序',
    '事件与顺序': '事件触发与顺序',
    '顺序结构': '事件触发与顺序',
    '声音与音量': '声音与外观特效',
    '声音与音乐': '声音与外观特效',
    '声音与特效': '声音与外观特效',
    '外观特效': '声音与外观特效',
    # 第二阶段：逻辑基础
    '循环与角色行为': '基础循环与嵌套',
    '循环结构': '基础循环与嵌套',
    '嵌套循环': '基础循环与嵌套',
    '循环与分支': '基础循环与嵌套',
    '循环控制': '基础循环与嵌套',
    '条件判断': '条件分支与布尔逻辑',
    '条件分支': '条件分支与布尔逻辑',
    '逻辑运算': '条件分支与布尔逻辑',
    '布尔逻辑': '条件分支与布尔逻辑',
    '侦测与交互': '碰撞侦测与交互',
    '碰撞侦测': '碰撞侦测与交互',
    '侦测': '碰撞侦测与交互',
    '消息广播': '消息广播与多角色',
    '广播与消息': '消息广播与多角色',
    '广播与音乐': '消息广播与多角色',
    '广播机制': '消息广播与多角色',
    '画笔与图章': '画笔与图形绘制',
    '画笔与绘图': '画笔与图形绘制',
    '画笔': '画笔与图形绘制',
    '图形绘制': '画笔与图形绘制',
    # 第三阶段：数据进阶
    '变量': '变量计分与状态',
    '变量与运算': '变量计分与状态',
    '变量与计分': '变量计分与状态',
    '数学运算': '数学与随机运算',
    '运算与随机': '数学与随机运算',
    '随机数': '数学与随机运算',
    '克隆机制': '克隆机制与分身',
    '事件与克隆': '克隆机制与分身',
    '克隆': '克隆机制与分身',
    '克隆与分身': '克隆机制与分身',
    '字符串处理': '字符串拼接与处理',
    '字符串': '字符串拼接与处理',
    '字符串与文本': '字符串拼接与处理',
    '列表与数据处理': '列表存储与遍历',
    '列表': '列表存储与遍历',
    '列表操作': '列表存储与遍历',
    '列表与统计': '列表存储与遍历',
    # 第四阶段：算法与综合创作
    '自制积木与程序跟踪': '自制积木与模块化',
    '自制积木': '自制积木与模块化',
    '函数与模块化': '自制积木与模块化',
    '递归与自制积木': '自制积木与模块化',
    '递推': '递推与规律模拟',
    '规律模拟': '递推与规律模拟',
    '过程模拟': '递推与规律模拟',
    '枚举与综合算法': '枚举与查找思维',
    '枚举': '枚举与查找思维',
    '枚举与查找': '枚举与查找思维',
    '查找算法': '枚举与查找思维',
    '排序算法': '列表排序与去重',
    '排序': '列表排序与去重',
    '排序与去重': '列表排序与去重',
    '冒泡排序': '列表排序与去重',
    '综合游戏': '综合创意游戏',
    '游戏开发': '综合创意游戏',
    '创意游戏': '综合创意游戏',
    '竞赛实战': '竞赛压轴实操',
    '压轴实操': '竞赛压轴实操',
}

ALL_UMBRELLAS: set[str] = {m['umbrella'] for m in TAG_META.values()} | {
    '动态规划', '图论', '树', '数据结构', '搜索', '数论', '数学',
    '字符串', '贪心', '排序', '二分', '前缀和', '双指针', '模拟', '枚举', '基础语法',
}

# 粗大类标签单独出现时的默认兜底细粒度标签（仅在同组没有更细标签时回退，兼容历史/简写输入）
COARSE_UMBRELLA_DEFAULT: dict[str, str] = {
    '模拟': '过程模拟',
    '枚举': '单重与多重枚举',
    '排序': '基础排序',
    '贪心': '排序贪心',
    '前缀和': '一维前缀和',
    '差分': '一维差分',
    '二分': '二分答案',
    '搜索': '迷宫与回溯',
    '深度优先搜索': '迷宫与回溯',
    '广度优先搜索': '网格最短步BFS',
    '动态规划': '一维线性DP',
    '背包': '01背包',
    '数据结构': '栈',
    '树': '二叉树遍历',
    '图论': '图的存储与遍历',
    '最短路': 'Dijkstra最短路',
    '字符串': '字符串处理与模拟',
    '数论': '整除与GCD',
    '数学': '计数与排列组合',
    '基础语法': '变量与算术运算',
}

# 近义词 / 英文缩写 / 旧版章节名兼容映射 → 标准细粒度标签
TAG_ALIASES: dict[str, str] = {
    # 被拆分旧章名向后兼容（确保历史 YAML / 存量标签平滑过渡）
    '顺序与输入输出': '变量与算术运算',
    '分支结构': '基础条件判断',
    '单层循环': '循环累加与最值',
    '一维数组': '数组遍历与统计',
    '字符与字符串': '字符串处理与模拟',
    '简单模拟': '过程模拟',
    '暴力枚举': '单重与多重枚举',
    '线性DP': '一维线性DP',
    '单源最短路': 'Dijkstra最短路',
    '同余与逆元': '同余与模运算',
    '权值线段树与扫描线': '权值线段树',
    '二分图染色与匹配': '二分图判定与染色',
    # 语法与容器
    '顺序结构': '变量与算术运算',
    '基本运算': '变量与算术运算',
    '算术运算': '变量与算术运算',
    '输入输出': '格式化输入输出',
    '分支': '基础条件判断',
    '选择结构': '基础条件判断',
    '条件判断': '基础条件判断',
    'if语句': '基础条件判断',
    'switch': '多分支与复合条件',
    '循环': '循环累加与最值',
    '循环结构': '循环累加与最值',
    '多层循环': '嵌套循环',
    '双重循环': '嵌套循环',
    '嵌套循环与图形输出': '嵌套循环',
    '数位拆分': '数位拆解',
    '数字处理': '数位拆解',
    '类型转换': '数学库函数',
    '数组': '数组遍历与统计',
    '桶标记': '桶标记与去重',
    '二维矩阵': '二维数组',
    '多维数组': '二维数组',
    'ASCII': '字符与ASCII',
    '字符串基础': '字符串处理与模拟',
    '字符串处理': '字符串处理与模拟',
    '字符串模拟': '字符串处理与模拟',
    '回文串': '回文与子串处理',
    '函数': '函数与作用域',
    '指针': '指针与引用',
    '引用': '指针与引用',
    '面向对象': '面向对象与类',
    'OOP': '面向对象与类',
    '类与对象': '面向对象与类',
    '运算符重载': '面向对象与类',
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
    'CDQ分治': '分治',
    '整体二分': '分治',
    '快排': '快速排序与第k大',
    '快速排序': '快速排序与第k大',
    '快速选择': '快速排序与第k大',
    '第k大': '快速排序与第k大',
    '归并排序': '归并排序与逆序对',
    '逆序对': '归并排序与逆序对',
    # 排序、前缀和、双指针、二分、贪心
    '排序算法': '基础排序',
    '冒泡排序': '基础排序',
    '插入排序': '基础排序',
    '选择排序': '基础排序',
    '自定义排序': '结构体排序',
    '多关键字排序': '结构体排序',
    '桶排序': '桶排与计数排序',
    '计数排序': '桶排与计数排序',
    '基数排序': '桶排与计数排序',
    '差分数组': '一维差分',
    '尺取法': '双指针',
    '双指针算法': '双指针',
    '单调窗口': '滑动窗口',
    '二分法': '二分答案',
    '整数二分': '二分答案',
    '浮点数二分': '实数二分',
    '三分法': '三分',
    '三分查找': '三分',
    '简单贪心': '直接贪心与构造',
    '基础贪心': '直接贪心与构造',
    '直接贪心': '直接贪心与构造',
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
    'meet in the middle': '折半搜索',
    '双向搜索': '折半搜索',
    'IDA*': '迭代加深',
    '迭代加深搜索': '迭代加深',
    'BFS': '网格最短步BFS',
    'bfs': '网格最短步BFS',
    '广搜': '网格最短步BFS',
    '最短步数': '网格最短步BFS',
    '状态搜索': '状态空间BFS',
    '0-1BFS': '01BFS',
    '双端队列BFS': '01BFS',
    'A*': '优先队列BFS',
    # 数据结构
    '线性结构': '栈',
    '单链表': '链表',
    '双向链表': '链表',
    '循环队列': '队列',
    '堆': '优先队列',
    '二叉堆': '优先队列',
    '大根堆': '优先队列',
    '小根堆': '优先队列',
    '左偏树': '优先队列',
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
    '线段树合并': '权值线段树',
    '主席树': '可持久化线段树',
    '可持久化数据结构': '可持久化线段树',
    'Treap': '平衡树',
    'Splay': '平衡树',
    'FHQ-Treap': '平衡树',
    '树套树': '平衡树',
    'k-d树': '平衡树',
    '根号分治': '分块',
    '块状链表': '分块',
    # 动态规划
    'DP': '一维线性DP',
    'dp': '一维线性DP',
    '一维DP': '一维线性DP',
    '序列DP': '一维线性DP',
    '划分DP': '状态机与划分DP',
    '状态机DP': '状态机与划分DP',
    '二维DP': '二维序列DP',
    '双串DP': '二维序列DP',
    '编辑距离': '二维序列DP',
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
    '树的遍历': '树的存储与遍历',
    '树的存储': '树的存储与遍历',
    '一般树遍历': '树的存储与遍历',
    'BST': '二叉搜索树',
    '二叉排序树': '二叉搜索树',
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
    'LCT': '树链剖分',
    '动态树': '树链剖分',
    '虚树': '树链剖分',
    '图的遍历': '图的存储与遍历',
    '拓扑排序': '拓扑排序与DAG',
    'DAG': '拓扑排序与DAG',
    '有向无环图': '拓扑排序与DAG',
    '最短路径': 'Dijkstra最短路',
    'Dijkstra': 'Dijkstra最短路',
    'SPFA': 'SPFA与负环次短路',
    'Bellman-Ford': 'SPFA与负环次短路',
    '负环': 'SPFA与负环次短路',
    '次短路': 'SPFA与负环次短路',
    '单源次短路': 'SPFA与负环次短路',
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
    '二分图': '二分图判定与染色',
    '二分图染色': '二分图判定与染色',
    '匈牙利算法': '二分图匹配',
    'KM算法': '二分图匹配',
    '染色法判二分图': '二分图判定与染色',
    '网络流': '最大流与最小割',
    '最大流': '最大流与最小割',
    '最小割': '最大流与最小割',
    'Dinic': '最大流与最小割',
    '最小费用最大流': '费用流',
    # 字符串进阶
    '字符串Hash': '字符串哈希',
    '前缀函数': 'KMP',
    'KMP算法': 'KMP',
    '扩展KMP': 'KMP',
    'Z函数': 'KMP',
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
    'bitset': '位运算',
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
    '同余': '同余与模运算',
    '模运算': '同余与模运算',
    '乘法逆元': '逆元与欧拉定理',
    '逆元': '逆元与欧拉定理',
    '费马小定理': '逆元与欧拉定理',
    '欧拉函数': '逆元与欧拉定理',
    '欧拉定理': '逆元与欧拉定理',
    '威尔逊定理': '逆元与欧拉定理',
    'BSGS': '逆元与欧拉定理',
    '原根': '逆元与欧拉定理',
    '莫比乌斯反演': '逆元与欧拉定理',
    '狄利克雷卷积': '逆元与欧拉定理',
    '排列组合': '计数与排列组合',
    '组合数学': '计数与排列组合',
    '加法原理': '计数与排列组合',
    '乘法原理': '计数与排列组合',
    '组合数': '杨辉三角与组合数',
    '杨辉三角': '杨辉三角与组合数',
    'Lucas定理': '杨辉三角与组合数',
    '卡特兰数': '卡特兰数与特殊计数',
    'Catalan': '卡特兰数与特殊计数',
    '错排': '卡特兰数与特殊计数',
    '错排列': '卡特兰数与特殊计数',
    '圆排列': '卡特兰数与特殊计数',
    '鸽巢原理': '卡特兰数与特殊计数',
    '抽屉原理': '卡特兰数与特殊计数',
    '斯特林数': '卡特兰数与特殊计数',
    'Burnside': '卡特兰数与特殊计数',
    'Polya': '卡特兰数与特殊计数',
    '母函数': '卡特兰数与特殊计数',
    '生成函数': '卡特兰数与特殊计数',
    'Prufer序列': '卡特兰数与特殊计数',
    'exgcd': '扩展欧几里得与CRT',
    '扩展欧几里得': '扩展欧几里得与CRT',
    '中国剩余定理': '扩展欧几里得与CRT',
    'CRT': '扩展欧几里得与CRT',
    '裴蜀定理': '扩展欧几里得与CRT',
    '矩阵乘法': '矩阵快速幂',
    '多项式': '矩阵快速幂',
    'FFT': '矩阵快速幂',
    'NTT': '矩阵快速幂',
    '线性基': '高斯消元',
    '行列式': '高斯消元',
    '单纯形法': '高斯消元',
    '数学期望': '概率与期望',
    'Nim游戏': '博弈论',
    'SG函数': '博弈论',
    '平面几何': '基础平面几何',
    '凸包': '计算几何',
    '二维凸包': '计算几何',
    '半平面交': '计算几何',
    '向量叉积': '计算几何',
    '旋转卡壳': '计算几何',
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
    2. 若存在中高级算法标签，自动剔除「循环累加与最值/基础条件判断/数组遍历与统计」等底层语法噪音。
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


_TAG_ALIASES_LOWER: dict[str, str] = {k.lower(): v for k, v in TAG_ALIASES.items()}


def _resolve_python_chapter(tag: str) -> str | None:
    """将单个非元数据标签解析为 Python 标准章节名；纯 C++ 排除章节返回 None。"""
    if tag in PYTHON_EXCLUDED_CHAPTERS:
        return None
    if tag in PYTHON_TAG_META:
        return tag
    if tag in _PYTHON_ONLY_TO_CHAPTER:
        return _PYTHON_ONLY_TO_CHAPTER[tag]
    if tag in PYTHON_CHAPTER_RENAME:
        return PYTHON_CHAPTER_RENAME[tag]
    alias_hit = TAG_ALIASES.get(tag) or _TAG_ALIASES_LOWER.get(tag.lower())
    if alias_hit:
        if alias_hit in PYTHON_EXCLUDED_CHAPTERS:
            return None
        if alias_hit in _PYTHON_ONLY_TO_CHAPTER:
            return _PYTHON_ONLY_TO_CHAPTER[alias_hit]
        adapted = PYTHON_CHAPTER_RENAME.get(alias_hit, alias_hit)
        if adapted in PYTHON_TAG_META:
            return adapted
    return None


def _python_route_result(py_chapter: str) -> dict:
    meta = PYTHON_TAG_META[py_chapter]
    course_spec = PYTHON_COURSE_BY_TITLE[meta['course']]
    return {
        'course': course_spec.title,
        'chapter': meta['chapter'],
        'chapter_idx': meta['chapter_idx'],
        'course_chapters': list(course_spec.chapters),
        'direction': course_spec.direction,
        'kind': course_spec.kind,
        'language': course_spec.language,
        'umbrella': meta['umbrella'],
        'primary_tag': py_chapter,
    }


def route_python_course(tags: list[str]) -> dict | None:
    """根据题目标准标签列表，1:1 路由到同源 5 阶段 Python 标准课程与适配章节。"""
    cleaned = [str(raw or '').strip() for raw in (tags or [])]
    # 第一轮：优先匹配细粒度标准标签 / Python 专属标签 / 别名，避免粗大类遮蔽细粒度考点
    for t in cleaned:
        if not t or is_meta_tag(t):
            continue
        py_ch = _resolve_python_chapter(t)
        if py_ch:
            return _python_route_result(py_ch)
    # 第二轮：仅存在粗大类标签时平滑兜底
    for t in cleaned:
        if not t or is_meta_tag(t):
            continue
        fallback = COARSE_UMBRELLA_DEFAULT.get(t)
        if fallback:
            py_ch = _resolve_python_chapter(fallback)
            if py_ch:
                return _python_route_result(py_ch)
    return None


_SYNC_OBJECTIVE_TAGS: frozenset[str] = frozenset({
    '单选题', '判断题', '客观题', '理论', '理论专项', '专项试卷', '选择题', '填空题',
})
_SYNC_OBJECTIVE_TITLE_KEYS: tuple[str, ...] = (
    '客观题', '单选题', '判断题', '理论专项', '专项试卷',
)
_SYNC_TURTLE_OR_TEACHING_TAG_KEYS: tuple[str, ...] = (
    '海龟', 'turtle', '作品题', '教学作品', '情境教学', '综合创作', 'python作品',
)
_SYNC_TURTLE_OR_TEACHING_EXACT_TAGS: frozenset[str] = frozenset({'作品', '教学'})
_SYNC_TURTLE_OR_TEACHING_TITLE_KEYS: tuple[str, ...] = (
    '海龟', 'turtle', '作品题', '教学作品', '情境教学',
)
_CPP_ONLY_SYNTAX_TITLE_RE = re.compile(
    r'(?i)(?:(?<![a-z0-9_])(?:printf|scanf|freopen|sizeof|cin|cout|getchar|putchar|'
    r'memset|memcpy|malloc|nullptr|iostream|cstdio|iomanip)(?![a-z0-9_])|指针|引用传递)',
)


def is_python_l14_sync_eligible(tags: list[str], title: str = '') -> dict | None:
    """判定通用/C++ 编程题是否符合「GESP 1~4 级单向自动同步进 Python 标准课」条件。

    符合条件时返回对应的 Python 标准课程路由字典（含 `language='python'`、
    `python_task='program'`、`sync_from_cpp=True`），否则返回 None。
    """
    cleaned = [str(raw or '').strip() for raw in (tags or []) if str(raw or '').strip()]
    if not cleaned:
        return None
    title_str = str(title or '')
    title_low = title_str.lower()

    # 1. 排除客观题 / 理论题 / 专项试卷
    if any(k in title_str for k in _SYNC_OBJECTIVE_TITLE_KEYS):
        return None
    for t in cleaned:
        if t in _SYNC_OBJECTIVE_TAGS or '理论' in t or '客观题' in t or '专项试卷' in t:
            return None

    # 2. 排除 Scratch 题、显式 Python 题、海龟绘图 / 情境教学作品题
    if any(k in title_low for k in _SYNC_TURTLE_OR_TEACHING_TITLE_KEYS):
        return None
    for t in cleaned:
        low = t.lower()
        if (
            low == 'scratch'
            or low.startswith('scratch')
            or t.startswith('GESP Scratch')
            or t.startswith('CIE Scratch')
            or SCRATCH_EXAM_LEVEL_RE.match(t)
        ):
            return None
        if (
            t == 'Python'
            or t.startswith('Python')
            or low == 'python'
            or t.startswith('GESP Python')
            or t.startswith('CIE Python')
            or PYTHON_EXAM_LEVEL_RE.match(t)
            or t in PYTHON_ONLY_TAGS
        ):
            return None
        if t in _SYNC_TURTLE_OR_TEACHING_EXACT_TAGS or any(
            k in low for k in _SYNC_TURTLE_OR_TEACHING_TAG_KEYS
        ):
            return None

    # 3. 排除纯 C++ 语法特化标签或标题
    if _CPP_ONLY_SYNTAX_TITLE_RE.search(title_str):
        return None
    for t in cleaned:
        if t in CPP_ONLY_SYNTAX_TAGS:
            return None
        alias_hit = TAG_ALIASES.get(t) or _TAG_ALIASES_LOWER.get(t.lower())
        if alias_hit in CPP_ONLY_SYNTAX_TAGS:
            return None

    # 4. 仅当 C++ 主考点属于 GESP 1~4 级且不在 Python 排除章节中时，映射至 Python 标准课
    cpp_route = route_cpp_course(cleaned)
    if not cpp_route:
        return None
    primary_tag = cpp_route['primary_tag']
    if primary_tag in PYTHON_EXCLUDED_CHAPTERS or primary_tag in CPP_ONLY_SYNTAX_TAGS:
        return None
    gesp_level = str(CHAPTER_GESP_LEVEL.get(primary_tag) or '')
    if not (gesp_level.isdigit() and 1 <= int(gesp_level) <= PYTHON_SYNC_MAX_GESP_LEVEL):
        return None

    py_chapter = PYTHON_CHAPTER_RENAME.get(primary_tag, primary_tag)
    if py_chapter not in PYTHON_TAG_META:
        return None

    result = _python_route_result(py_chapter)
    result['language'] = 'python'
    result['python_task'] = 'program'
    result['sync_from_cpp'] = True
    return result


_SCRATCH_TAG_ALIASES_LOWER: dict[str, str] = {k.lower(): v for k, v in SCRATCH_TAG_ALIASES.items()}
_SCRATCH_META_SKIP_TAGS = frozenset({
    'Scratch', 'scratch', 'Scratch作品题', 'Scratch编程题', '作品题', '实操题', '专项试卷',
})
SCRATCH_EXAM_LEVEL_RE = re.compile(
    r'^(?:(?:GESP|CIE)\s*Scratch\s*(?:[1-4]|[一二三四])级|Scratch\s*(?:[1-4]|[一二三四])级)$',
    re.IGNORECASE,
)


def _is_scratch_meta_tag(tag: str) -> bool:
    if not tag or is_meta_tag(tag):
        return True
    if tag in _SCRATCH_META_SKIP_TAGS or SCRATCH_EXAM_LEVEL_RE.match(tag):
        return True
    return False


def _scratch_route_result(sc_chapter: str) -> dict:
    meta = SCRATCH_TAG_META[sc_chapter]
    course_spec = SCRATCH_COURSE_BY_TITLE[meta['course']]
    return {
        'course': course_spec.title,
        'chapter': meta['chapter'],
        'chapter_idx': meta['chapter_idx'],
        'course_chapters': list(course_spec.chapters),
        'stage': course_spec.stage,
        'direction': course_spec.direction,
        'kind': course_spec.kind,
        'language': course_spec.language,
        'umbrella': meta['umbrella'],
        'primary_tag': sc_chapter,
    }


def route_scratch_course(tags: list[str]) -> dict | None:
    """根据 Scratch 题目标签列表，1:1 路由到 4 阶段 8 门 Scratch 标准模块课程与标准章节。"""
    cleaned = [str(raw or '').strip() for raw in (tags or [])]
    # 第一轮：优先命中 20 个标准模块章节词，避免旧标签遮蔽已规范化的主模块标签
    for t in cleaned:
        if _is_scratch_meta_tag(t):
            continue
        if t in SCRATCH_TAG_META:
            return _scratch_route_result(t)
    # 第二轮：按 Scratch 近义词/旧标签表归一化
    for t in cleaned:
        if _is_scratch_meta_tag(t):
            continue
        alias_hit = SCRATCH_TAG_ALIASES.get(t) or _SCRATCH_TAG_ALIASES_LOWER.get(t.lower())
        if alias_hit and alias_hit in SCRATCH_TAG_META:
            return _scratch_route_result(alias_hit)
    return None


def compact_taxonomy_markdown(include_python: bool = False) -> str:
    """生成嵌入 LLM System Prompt 的紧凑版 5 阶段标准细粒度标签表。"""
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
        if include_python:
            chs = [ch for ch in chs if ch not in CPP_ONLY_TAGS]
        lines.append(f'  - {c.title}：`{"` · `".join(chs)}`')
    if include_python:
        py_tags = '` · `'.join(PYTHON_ONLY_TAGS.keys())
        lines.append(f'  - Python专属容器与IO：`{py_tags}`')
    return '\n'.join(lines)
