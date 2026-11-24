/**
 * 标签归一化。
 *
 * 题库里的标签是自由文本：「DP」「动态规划」「动规」指向同一件事，
 * 「背包」是「动态规划」的下级，「并查集」属于「数据结构」。
 * 推荐要让这些写法互相认得，否则弱项统计会被同义写法拆散。
 *
 * 每个标签收敛到一个族（family），族之间用 parent 表示上下级关系。
 */

interface TagFamily {
    id: string;
    /** 归入该族的全部写法，统一按 normalizeTag 后比较 */
    labels: string[];
    /** 上级族：命中上级标签时按折扣计入弱项 */
    parent?: string;
}

const FAMILIES: TagFamily[] = [
    { id: 'basic', labels: ['基础语法', '顺序结构', '分支结构', '循环结构', '输入输出', '变量', '数据类型', '运算符', '常量', '格式化输出'] },
    { id: 'array', labels: ['数组', '一维数组', '二维数组', '字符数组'], parent: 'basic' },
    { id: 'prefix', labels: ['前缀和', '差分', '二维前缀和', '二维差分', '前缀最大值'], parent: 'array' },
    { id: 'function', labels: ['函数', '递归', '递推', '汉诺塔', '递推关系'], parent: 'basic' },
    { id: 'sort', labels: ['排序', '冒泡排序', '选择排序', '插入排序', '归并排序', '快速排序', '计数排序', '基数排序', 'sort', '结构体排序'], parent: 'basic' },
    { id: 'search-binary', labels: ['二分', '二分查找', '二分答案', '三分', '折半查找'], parent: 'basic' },
    { id: 'enumerate', labels: ['模拟', '枚举', '暴力', '打表', '找规律'], parent: 'basic' },
    { id: 'greedy', labels: ['贪心', '贪心算法', 'greedy'] },
    { id: 'technique', labels: ['双指针', '离散化', '位运算', '高精度', '分治', '构造', '扫描线', '滑动窗口'] },
    { id: 'ds', labels: ['数据结构', '栈', '队列', '单调队列', '单调栈', '堆', '优先队列', '链表', '哈希表', '散列表', '并查集', '树状数组', '线段树', '平衡树', 'st表', 'set', 'map'] },
    { id: 'tree', labels: ['树', '二叉树', '二叉搜索树', '树的直径', '树的重心', 'lca', '最近公共祖先', '树链剖分'], parent: 'ds' },
    { id: 'graph', labels: ['图论', '图的遍历', '最短路', '最小生成树', '拓扑排序', '强连通分量', '二分图', '网络流', '欧拉路', '差分约束'], parent: 'ds' },
    { id: 'dp', labels: ['动态规划', 'dp', '动规', '线性dp', '背包', '01背包', '完全背包', '多重背包', '分组背包', '区间dp', '树形dp', '状压dp', '数位dp', '记忆化搜索', 'dagdp'] },
    { id: 'search-traverse', labels: ['搜索', '深度优先搜索', '广度优先搜索', 'dfs', 'bfs', '回溯', '剪枝', '迭代加深'] },
    { id: 'string', labels: ['字符串', 'kmp', 'trie', '字典树', '字符串哈希', '后缀数组', 'manacher', '回文串'] },
    { id: 'math', labels: ['数学', '数论', '素数', '筛法', '质因数分解', '最大公约数', '最小公倍数', 'gcd', '快速幂', '组合数学', '排列组合', '概率', '期望', '矩阵', '多项式', '博弈论', '计算几何', '同余'] },
    { id: 'misc', labels: ['系统测试', '交互题', '提交答案', '杂项', '综合'] },
];

const normalizeTag = (tag: string) => tag.trim().toLowerCase().replace(/\s+/g, '');

const FAMILY_BY_LABEL = new Map<string, string>();
const FAMILY_PARENT = new Map<string, string>();
for (const family of FAMILIES) {
    FAMILY_PARENT.set(family.id, family.parent || '');
    for (const label of family.labels) FAMILY_BY_LABEL.set(normalizeTag(label), family.id);
}

/** 标签归一化身份：能归族就返回族 id，否则退化为原始写法。 */
export function tagFamily(tag: string): string {
    const key = normalizeTag(tag);
    if (!key) return '';
    return FAMILY_BY_LABEL.get(key) || `raw:${key}`;
}

/** 自身 + 各级上级族，由近及远。 */
export function familyChain(family: string): string[] {
    const chain = [family];
    let parent = FAMILY_PARENT.get(family) || '';
    while (parent) {
        chain.push(parent);
        parent = FAMILY_PARENT.get(parent) || '';
    }
    return chain;
}

/** 两个族的相关度：同一个 1，差一级 0.6，差两级 0.35，其余 0。 */
export function familyRelation(a: string, b: string): number {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const chainA = familyChain(a);
    const chainB = familyChain(b);
    for (const [index, family] of chainA.entries()) {
        if (family === b) return index === 1 ? 0.6 : 0.35;
    }
    for (const [index, family] of chainB.entries()) {
        if (family === a) return index === 1 ? 0.6 : 0.35;
    }
    return 0;
}
