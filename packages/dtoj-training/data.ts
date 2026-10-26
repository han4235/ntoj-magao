export const directions = ['CSP-X', 'CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI', 'GESP', '其他'];
export const courseKinds = ['基础入门', '算法专题', '真题训练', '集训', '日常'];
export const missingNote = '讲义待补充';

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

export const gesp1TheoryTopicPaperPids: Record<Gesp1TheoryTopicId, string> = {
    computer: 'G1T01-PAPER',
    syntax: 'G1T02-PAPER',
    types: 'G1T03-PAPER',
    operators: 'G1T04-PAPER',
    conditions: 'G1T05-PAPER',
    loops: 'G1T06-PAPER',
    patterns: 'G1T07-PAPER',
    numbers: 'G1T08-PAPER',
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

export function buildGesp1TheoryTopicGroups(
    papers: Array<{ pid: string, chapter: string }>,
    topicPapers: Array<{ pid: string, chapter: string }>,
    topicCourseFound: boolean,
) {
    const groups = gesp1TheoryTopics.map((topic) => ({ ...topic, questions: [] as Array<{
        pid: string,
        number: number,
        title: string,
        paper: string,
        questionLabel: string,
    }> }));
    const groupById = new Map<Gesp1TheoryTopicId, (typeof groups)[number]>();
    for (const group of groups) groupById.set(group.id, group);
    const topicPaperById = new Map<Gesp1TheoryTopicId, string>();
    let total = 0;
    let validInventory = true;
    const configuredPids = Object.keys(gesp1TheoryQuestionInventory).sort();
    const coursePids = [...new Set(papers.map((paper) => String(paper.pid)))].sort();

    for (const paper of topicPapers) {
        const topic = gesp1TheoryTopics.find((item) => item.name === paper.chapter);
        if (!topic || paper.pid !== gesp1TheoryTopicPaperPids[topic.id] || topicPaperById.has(topic.id)) {
            validInventory = false;
            continue;
        }
        topicPaperById.set(topic.id, paper.pid);
    }
    if (topicPaperById.size !== gesp1TheoryTopics.length || topicPapers.length !== gesp1TheoryTopics.length) {
        validInventory = false;
    }

    for (const [pid, questions] of Object.entries(gesp1TheoryQuestionInventory)) {
        if (questions.length !== 25) validInventory = false;
        for (const [index, question] of questions.entries()) {
            const group = groupById.get(question.topic);
            if (!group) {
                validInventory = false;
                continue;
            }
            const sourceNumber = index + 1;
            const number = group.questions.length + 1;
            group.questions.push({
                pid: topicPaperById.get(question.topic) || '',
                number,
                title: question.title,
                paper: gesp1TheoryPaperNames[pid] || pid,
                questionLabel: sourceNumber <= 15 ? `原卷第${sourceNumber}题（单选）` : `原卷第${sourceNumber}题（判断）`,
            });
            total++;
        }
    }

    const expectedTotal = Object.values(gesp1TheoryQuestionInventory).reduce((sum, questions) => sum + questions.length, 0);
    const coverageComplete = validInventory
        && total === expectedTotal
        && configuredPids.length === coursePids.length
        && configuredPids.every((pid, index) => pid === coursePids[index])
        && topicCourseFound
        && gesp1TheoryTopics.every((topic) => !!topicPaperById.get(topic.id));
    return { groups, total, coverageComplete };
}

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
export function directionBucket(raw: string, vocabDirections: string[]) {
    const d = (raw || '').trim();
    if (!d || d === '其他') return '其他';
    const known = vocabDirections.filter((name) => name !== '其他');
    if (known.includes(d)) return d;
    return '其他';
}

export function listed(tdoc: MarkDoc, direction: string, kind: string, vocabDirections: string[] = directions) {
    const mark = markOf(tdoc);
    const bucket = directionBucket(mark.direction, vocabDirections);
    let byDirection = true;
    if (direction === '其他') byDirection = bucket === '其他';
    else if (direction) byDirection = bucket === direction;
    const byKind = kind ? mark.kind === kind : true;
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
