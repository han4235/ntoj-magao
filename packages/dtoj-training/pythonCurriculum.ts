import { TrainingLesson, TrainingNode } from 'hydrooj';

interface StageSeed {
    title: string;
    focus: string;
    lessons: string[];
}

interface CourseSeed {
    key: string;
    title: string;
    direction: string;
    kind: string;
    summary: string;
    stages: StageSeed[];
    pythonTask?: 'turtle' | 'program' | 'teach';
}

interface LessonTopic {
    name: string;
    idea: string;
    concepts: string[];
    workedExample?: string;
    task: string;
    code: string;
}

export interface PythonClassroomGuide {
    kind: 'branch' | 'loop' | 'list' | 'string' | 'sort' | 'search' | 'function' | 'base' | 'variables'
        | 'dictionary' | 'set' | 'enumeration' | 'gcd' | 'complexity' | 'exception' | 'file' | 'object' | 'project'
        | 'types' | 'format';
    scene: string;
    teacherQuestion: string;
    teacherTalk: string;
    labTitle: string;
    labInstruction: string;
    challenge: string;
}

export interface PythonTurtleWorkshopStep {
    title: string;
    teacherTalk: string;
    observation: string;
    code: string;
}

export interface PythonTurtleWorkshop {
    target: string;
    challenge: string;
    steps: PythonTurtleWorkshopStep[];
}

const turtleSetup = `import turtle as t
t.speed(0)
t.penup()
t.goto(-120, 0)
`;

/**
 * 让每节 Python 课都围绕一个能看见的 Turtle 作品展开。
 * 每个 code 是新增的一步；页面按顺序累积代码后再运行，和 Turtle 作品题保持一致。
 */
function focusedTurtleWorkshop(title: string, kind: PythonClassroomGuide['kind']): PythonTurtleWorkshop | null {
    if (kind === 'variables') return {
        target: '用一个边长变量画出小房子，亲眼看见变量里的数字怎样控制作品大小。',
        challenge: '把 side 先改成 55，再改成 100。先猜房子会变大还是变小，再运行比较。',
        steps: [
            { title: '给小房子准备画布', teacherTalk: '先画一条地面，再从地面上选一个起点。每条指令按顺序执行，画笔会留下走过的路线。', observation: '画面先出现地面；接下来我们用一个名字保存房子的边长。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-120, -90)\nt.pendown()\nt.forward(240)' },
            { title: '把边长装进变量盒子', teacherTalk: 'side 是变量名，70 是放进盒子里的数字。四条墙边都使用 side，所以房子的大小由同一个数控制。', observation: '运行后出现一间方方的房子，四条边长度相同。', code: 'side = 70\nt.penup()\nt.goto(-55, -90)\nt.pendown()\nt.color("#4b83c3")\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.penup()\nt.goto(-55, -20)\nt.pendown()\nt.color("#e28b55")\nt.goto(-20, 20)\nt.goto(15, -20)\nt.penup()' },
            { title: '只改变量，重画大房子', teacherTalk: '把 side 从 70 改成 100，墙边的指令不用重写；重新运行后，变量的新值会让房子变大。', observation: '房子主体变宽变高，说明同一个变量可以被多条指令重复使用。', code: 't.clear()\nt.color("#90b9dc")\nt.penup()\nt.goto(-130, -90)\nt.pendown()\nt.forward(260)\nside = 100\nt.penup()\nt.goto(-50, -90)\nt.pendown()\nt.color("#4b83c3")\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.penup()\nt.goto(-50, 10)\nt.pendown()\nt.color("#e28b55")\nt.goto(0, 60)\nt.goto(50, 10)\nt.penup()\nt.goto(-45, -70)\nt.write("side = " + str(side), font=("Arial", 14, "normal"))' },
        ],
    };

    if (kind === 'types') return {
        target: '给水果摊做一张价签：分清键盘收到的文字和可以拿来计算的数字。',
        challenge: '把 raw_count 改成 "4"，把 price 改成 3。先口算总价，再运行；比较文字拼接和数字相加的不同。',
        steps: [
            { title: '画出水果摊的文字牌', teacherTalk: '键盘收到的内容先是文字。文字“3”和数字 3 看起来相似，但电脑会用不同方式处理它们。', observation: '价签先显示收到的是文字“3”，还没有拿它做计算。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-150, 70)\nt.write("水果摊 · 今日价签", font=("Arial", 18, "normal"))\nraw_count = "3"\nt.goto(-150, 25)\nt.write("收到的文字：" + raw_count, font=("Arial", 15, "normal"))' },
            { title: '把数字文字变成数量', teacherTalk: 'int(raw_count) 把数字文字转成整数。转换后，数量才能和单价相乘。', observation: '3 个苹果，每个 2 元，价签显示总价 6 元。', code: 'count = int(raw_count)\nprice = 2\ntotal = count * price\nt.goto(-150, -15)\nt.dot(22, "#e76f51")\nt.goto(-125, -25)\nt.write(str(count) + " 个苹果 × " + str(price) + " 元 = " + str(total) + " 元", font=("Arial", 14, "normal"))' },
            { title: '比较文字拼接和数字相加', teacherTalk: '文字和文字相加会接在一起；数字和数字相加才会做加法。先看两种结果，再决定要用哪一种。', observation: '文字“3”加“2”得到“32”；数字 3 加 2 得到 5。', code: 'text_result = raw_count + "2"\nnumber_result = count + 2\nt.goto(-150, -75)\nt.write("文字相接：" + text_result, font=("Arial", 14, "normal"))\nt.goto(-150, -105)\nt.write("数字相加：" + str(number_result), font=("Arial", 14, "normal"))' },
        ],
    };

    if (kind === 'format') return {
        target: '制作一张会换名字和分数的小奖状，练习把变量放进完整、易读的句子里。',
        challenge: '把姓名改成自己的名字，分数改成 88；再把提示文字改成一句鼓励的话。',
        steps: [
            { title: '先画出奖状的标题', teacherTalk: '奖状的标题和装饰可以固定不变；姓名、分数每次会不同，适合放进变量。', observation: '画布出现奖状标题和装饰圆点。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-130, 75)\nt.write("小小创作奖", font=("Arial", 22, "normal"))\nt.goto(-130, 35)\nt.dot(14, "#e8b44f")\nt.goto(105, 35)\nt.dot(14, "#e8b44f")' },
            { title: '把姓名和分数放进句子', teacherTalk: 'name 保存姓名，score 保存分数。用加号把固定文字和变量组合起来，就能写出完整的祝贺语。', observation: '奖状中显示“小禾”和 96 分；改变变量就能制作另一张。', code: 'name = "小禾"\nscore = 96\nmessage = "恭喜 " + name + " 获得 " + str(score) + " 分！"\nt.goto(-130, -10)\nt.write(message, font=("Arial", 16, "normal"))' },
            { title: '换一位同学再生成', teacherTalk: '固定的句子结构不用变，只替换 name 和 score。程序就能按相同格式做出新的奖状。', observation: '第二次运行显示新姓名和分数，说明格式模板可以重复使用。', code: 't.clear()\nt.goto(-130, 75)\nt.write("小小创作奖", font=("Arial", 22, "normal"))\nt.goto(-130, 35)\nt.dot(14, "#e8b44f")\nt.goto(105, 35)\nt.dot(14, "#e8b44f")\nname = "小林"\nscore = 88\nmessage = "恭喜 " + name + " 获得 " + str(score) + " 分！继续加油。"\nt.goto(-130, -10)\nt.write(message, font=("Arial", 16, "normal"))' },
        ],
    };

    if (kind === 'function') return {
        target: '把画五角星的动作装进一个可重复使用的小函数，再用参数改变星星大小。',
        challenge: '再调用一次 draw_star，换一个位置和 size，做出一大一小两颗星。',
        steps: [
            { title: '先画星星的一条边', teacherTalk: '前进和转向是组成星星的基本动作。先观察一条边，再把完整的一组动作收进函数。', observation: '第一步只画出星星的一条边。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-30, 0)\nt.pendown()\nt.forward(60)' },
            { title: '把重复动作收进函数', teacherTalk: '函数像一张动作卡。我们给五角星的画法起名 draw_star，定义好后可以反复请它帮忙。', observation: '这一步定义函数，画布暂时不变；下一步调用后才会画出完整星星。', code: 'def draw_star(size):\n    for _ in range(5):\n        t.forward(size)\n        t.right(144)' },
            { title: '调用函数完成作品', teacherTalk: '调用函数时把 90 交给 size，星星就会按这个长度绘制。换一个参数就能改变作品大小。', observation: '画布上出现完整的五角星；再试 50 或 120。', code: 't.penup()\nt.goto(-30, 0)\nt.setheading(0)\nt.pendown()\ndraw_star(90)' },
        ],
    };

    if (kind === 'project' && /走进 ?Python世界/i.test(title)) return {
        target: '做一张“你好，Python”欢迎卡：从一条线、一处装饰开始，最后组合成自己的第一幅画。',
        challenge: '改欢迎语、移动太阳的位置，再添一个圆点装饰；运行前先猜它会出现在画布哪里。',
        steps: [
            { title: '让小海龟打个招呼', teacherTalk: '先把画笔放到画布合适的位置，再写下一句欢迎语。程序会按代码从上到下执行。', observation: '画布上出现标题；每条 Turtle 指令都会增加作品的一部分。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-130, 50)\nt.write("你好，Python！", font=("Arial", 22, "normal"))' },
            { title: '画出欢迎卡的边线', teacherTalk: '一条线由“落笔、前进、抬笔”几个动作组成。移动画笔时抬起笔，就不会把不同装饰连在一起。', observation: '欢迎卡下方增加一条蓝色边线；顺序改变时，画面也会改变。', code: 't.goto(-130, 25)\nt.color("#4b83c3")\nt.pendown()\nt.forward(250)\nt.penup()' },
            { title: '添上太阳和自己的名字', teacherTalk: '把写字、画圆点和移动画笔组合起来，就完成一张小作品。可以替换文字，让作品属于自己。', observation: '欢迎卡多了太阳装饰和名字；每一步都能在画布上看见。', code: 't.goto(90, 55)\nt.dot(34, "#f4b740")\nt.goto(-130, -5)\nt.color("#26384a")\nt.write("今天我开始学 Python", font=("Arial", 15, "normal"))' },
        ],
    };

    if (kind === 'project') return {
        target: `围绕“${title}”完成一张可视化任务卡：先规划画面，再让数据和代码一起改变作品。`,
        challenge: '换一组数据或文字，先预测作品变化，再运行；最后给作品加一个自己的装饰。',
        steps: [
            { title: '把任务画成一张路线图', teacherTalk: '先说清作品要展示什么，再把画布分成起点、过程和结果。小任务先从一条路线开始。', observation: '路线图标出起点和终点，帮助我们看清任务的先后顺序。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-140, 35)\nt.dot(24, "#55b88a")\nt.goto(-125, 25)\nt.write("开始", font=("Arial", 14, "normal"))\nt.goto(-140, 0)\nt.pendown()\nt.forward(220)\nt.penup()\nt.goto(95, -5)\nt.dot(24, "#e8b44f")\nt.goto(75, -40)\nt.write("完成", font=("Arial", 14, "normal"))' },
            { title: '让变量记录任务进度', teacherTalk: '把当前进度放进变量，程序就能根据它更新画面。先用一个小数字观察变量怎样控制位置。', observation: '进度点随着 step 的值移动，变量变化变成了看得见的位置变化。', code: 'step = 1\nx = -110 + step * 45\nt.goto(x, 0)\nt.dot(18, "#4b83c3")\nt.goto(-140, -55)\nt.write("当前步骤：" + str(step), font=("Arial", 14, "normal"))' },
            { title: '完成后再做一次小改造', teacherTalk: '先运行最小版本，再改一项内容。观察结果和预测是否相同；这就是做项目时反复尝试的办法。', observation: 'step 改成 3 后，进度点和文字都会更新。', code: 't.clear()\nstep = 3\nx = -110 + step * 45\nt.goto(-140, 35)\nt.dot(24, "#55b88a")\nt.goto(-125, 25)\nt.write("开始", font=("Arial", 14, "normal"))\nt.goto(-140, 0)\nt.pendown()\nt.forward(220)\nt.penup()\nt.goto(95, -5)\nt.dot(24, "#e8b44f")\nt.goto(75, -40)\nt.write("完成", font=("Arial", 14, "normal"))\nt.goto(x, 0)\nt.dot(18, "#4b83c3")\nt.goto(-140, -55)\nt.write("当前步骤：" + str(step), font=("Arial", 14, "normal"))' },
        ],
    };

    if (kind === 'object') return {
        target: '做两张机器人状态卡：每个机器人记住自己的分数，并通过动作改变自己的状态。',
        challenge: '再创建第三个机器人，给它不同的初始分数；运行前先预测三张卡片会显示什么。',
        steps: [
            { title: '先设计机器人状态卡', teacherTalk: '每个机器人都有名字和分数。我们先约定卡片上要展示哪些信息。', observation: '画布先出现状态卡标题，下一步把机器人数据放进去。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-145, 85)\nt.write("机器人积分站", font=("Arial", 20, "normal"))' },
            { title: '用类描述机器人的共同动作', teacherTalk: '类像一张设计图，规定机器人有哪些数据，以及怎样执行加分动作。', observation: '定义好 Robot 后还不会自动画卡片；我们要创建具体机器人并调用它的动作。', code: 'class Robot:\n    def __init__(self, name, score):\n        self.name = name\n        self.score = score\n    def add_points(self, points):\n        self.score += points\n\nrobot_a = Robot("小蓝", 3)\nrobot_b = Robot("小绿", 5)\nrobot_a.add_points(2)' },
            { title: '画出两个各自记分的机器人', teacherTalk: 'robot_a 和 robot_b 按同一张设计图创建，但各自保存自己的名字和分数。', observation: '小蓝加了 2 分变成 5 分；小绿仍是 5 分，两个对象互不覆盖。', code: 't.goto(-145, 35)\nt.dot(28, "#70a1d7")\nt.goto(-105, 25)\nt.write(robot_a.name + "：" + str(robot_a.score) + " 分", font=("Arial", 15, "normal"))\nt.goto(-145, -15)\nt.dot(28, "#55b88a")\nt.goto(-105, -25)\nt.write(robot_b.name + "：" + str(robot_b.score) + " 分", font=("Arial", 15, "normal"))' },
        ],
    };

    if (kind === 'branch') return {
        target: '画一盏会根据分数改变颜色的闯关灯，用作品看见 if、elif、else 怎样选择路线。',
        challenge: '把 score 依次改成 58、60、95。先预测灯色和提示，再运行验证边界值。',
        steps: [
            { title: '先画出闯关灯', teacherTalk: '先把画笔移到舞台中央，再画一盏灰色小灯。灰色表示还没有开始检查分数。', observation: '圆点的位置和大小由 goto、dot 的参数决定。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(0, 0)\nt.dot(42, "#cbd5e1")' },
            { title: '让 if 和 else 选择颜色', teacherTalk: 'score 保存分数。达到 60 分走 if 路线，否则走 else 路线。每次只会选择符合条件的那一条。', observation: '58 分低于 60，所以灯会变成橙色，并显示“再练一练”。', code: 'score = 58\nif score >= 60:\n    color = "#22a06b"\n    message = "闯关成功！"\nelse:\n    color = "#f59e0b"\n    message = "再练一练"\nt.goto(0, 0)\nt.dot(42, color)\nt.goto(-95, -55)\nt.write(message, font=("Arial", 16, "normal"))' },
            { title: '加上“优秀”这条路线', teacherTalk: '三种结果可以按顺序检查：先看是否达到 90，再看是否达到 60，剩下的都走 else。', observation: '这一轮清掉旧画面后显示 95 分的结果；把 score 改为 75 或 40 再试。', code: 't.clear()\nscore = 95\nif score >= 90:\n    color = "#22a06b"\n    message = "优秀！"\nelif score >= 60:\n    color = "#22a06b"\n    message = "闯关成功！"\nelse:\n    color = "#f59e0b"\n    message = "再练一练"\nt.penup()\nt.goto(0, 0)\nt.dot(42, color)\nt.goto(-95, -55)\nt.write(str(score) + " 分：" + message, font=("Arial", 16, "normal"))' },
        ],
    };

    if (kind === 'exception') return {
        target: '围绕“' + title + '”给小机器人做一张输入检查卡：收到数字就继续，收到文字就画出友善的提醒。',
        challenge: '把 raw 依次改成 "12"、"苹果"、"0"。先预测机器人会画哪种提示，再运行看看。',
        steps: [
            { title: '先画出等待输入的小机器人', teacherTalk: '先放好机器人的位置和提示牌。画笔抬起时可以移动到下一处，不会把两处连成一条线。', observation: '画布上先出现机器人和等待提示。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(0, 0)\nt.dot(48, "#8ecae6")\nt.goto(-65, -65)\nt.write("ROBOT", font=("Arial", 16, "normal"))' },
            { title: '试着把文字变成数字', teacherTalk: 'int(raw) 会把数字文字变成整数。try 表示先试一次；如果遇到 ValueError，就转到 except 的备用路线。', observation: 'raw 是 "12" 时，机器人显示数字 12 和绿色灯。', code: 'raw = "12"\ntry:\n    value = int(raw)\n    color = "#22a06b"\n    message = "数字：" + str(value)\nexcept ValueError:\n    color = "#e76f51"\n    message = "请输入数字"\nt.penup()\nt.goto(0, 0)\nt.dot(48, color)\nt.goto(-110, -100)\nt.write(message, font=("Arial", 14, "normal"))' },
            { title: '让机器人接住不合适的输入', teacherTalk: '把 raw 改成普通文字，int 就会遇到 ValueError。except 接住这个可预料的问题，程序还能继续画出提醒。', observation: 'raw 是 "苹果" 时，机器人亮起提醒色，程序不会突然停下。', code: 't.clear()\nraw = "苹果"\ntry:\n    value = int(raw)\n    color = "#22a06b"\n    message = "数字：" + str(value)\nexcept ValueError:\n    color = "#e76f51"\n    message = "请输入数字"\nt.penup()\nt.goto(0, 0)\nt.dot(48, color)\nt.goto(-110, -65)\nt.write(message, font=("Arial", 14, "normal"))' },
        ],
    };

    if (kind === 'loop') return {
        target: '围绕“' + title + '”，像 Turtle 作品课里的花朵练习一样，先画一片花瓣，再用循环把它变成完整图案。',
        challenge: '把 range(5) 改成 range(7)，并把 left(60) 改成 left(360 / 7)。先猜花瓣数量，再运行验证。',
        steps: [
            { title: '先画一片闭合花瓣', teacherTalk: '花瓣由两段弧线组成。每画完一段就转向，再画另一段，最后回到花瓣起点。', observation: '小海龟先完成一片花瓣；改圆弧角度会改变花瓣形状。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(0, 0)\nt.pendown()\nt.circle(35, 60)\nt.left(120)\nt.circle(35, 60)\nt.left(120)' },
            { title: '用循环补齐花朵', teacherTalk: '第一片已经画好，把“画两段弧线、转 60 度”重复五次，就能绕中心排好六片花瓣。', observation: '花瓣围绕中心均匀排开；循环次数和转角一起决定花形。', code: 'for _ in range(5):\n    t.circle(35, 60)\n    t.left(120)\n    t.circle(35, 60)\n    t.left(120)\n    t.left(60)' },
            { title: '给作品添上花心', teacherTalk: '作品做好后还可以继续加颜色。先抬笔回到中心，再用一个圆点做花心。', observation: '花心落在六片花瓣中间；改圆点大小观察作品的变化。', code: 't.penup()\nt.goto(0, 0)\nt.dot(24, "#f4b740")' },
        ],
    };

    if (kind === 'enumeration') return {
        target: '围绕“' + title + '”给一排储物柜找出编号是 3 或 5 的倍数的柜子，亲眼看见程序怎样逐个检查。',
        challenge: '把最后一个编号从 12 改成 15，先猜哪些柜子会亮灯。15 同时符合两个条件，也只应标记一次。',
        steps: [
            { title: '画出一排编号柜子', teacherTalk: '先画 1 到 12 号柜子的标签。每个编号的横坐标由循环中的 i 算出来。', observation: '柜子从左到右排好，循环每次负责一个编号。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nfor i in range(1, 13):\n    t.goto(-165 + (i - 1) * 30, 25)\n    t.write(str(i), align="center", font=("Arial", 13, "normal"))' },
            { title: '逐个检查并点亮倍数', teacherTalk: '从 1 开始逐个检查。能被 3 整除，或者能被 5 整除，就在柜子下面画一个标记。', observation: '3、5、6、9、10、12 号被标出；其他编号保持不变。', code: 'for i in range(1, 13):\n    if i % 3 == 0 or i % 5 == 0:\n        t.goto(-165 + (i - 1) * 30, -8)\n        t.dot(10, "#e76f51")' },
            { title: '扩大范围，检查重复条件', teacherTalk: '把范围扩大到 15。or 表示“满足任意一个条件就标记”，所以 15 不会被重复处理。', observation: '15 号只有一个标记。把 or 改成 and 后，只有同时满足两个条件的编号会亮起。', code: 't.clear()\nfor i in range(1, 16):\n    t.penup()\n    t.goto(-175 + (i - 1) * 25, 25)\n    t.write(str(i), align="center", font=("Arial", 12, "normal"))\n    if i % 3 == 0 or i % 5 == 0:\n        t.goto(-175 + (i - 1) * 25, -8)\n        t.dot(10, "#e76f51")' },
        ],
    };

    if (kind === 'sort') return {
        target: '把乱序数字画成一排彩色卡片，用相邻比较和交换让它们从小到大排好。',
        challenge: '把数字改成 [6, 2, 5, 1]，先预测最终顺序，再运行。继续试试已经排好序的列表。',
        steps: [
            { title: '先摆出打乱的数字卡', teacherTalk: '先把数字放进列表，再让画笔按顺序摆出来。现在先不排序，观察原来的队伍。', observation: '上排是原始顺序，每个彩色圆点代表一张数字卡。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nvalues = [4, 1, 3, 2]\nt.goto(-175, 95)\nt.write("原来：")\nfor i, value in enumerate(values):\n    x = -120 + i * 70\n    t.goto(x, 35)\n    t.dot(30, "#70a1d7")\n    t.goto(x, 20)\n    t.write(str(value), align="center", font=("Arial", 14, "normal"))' },
            { title: '比较相邻卡片并交换', teacherTalk: '每次看相邻两张。如果左边比较大，就交换位置。循环一轮后，最大的数字会慢慢来到右边。', observation: '下排展示排好序的结果；比较次数也会显示在卡片旁边。', code: 'comparisons = 0\nfor i in range(len(values)):\n    for j in range(0, len(values) - i - 1):\n        comparisons += 1\n        if values[j] > values[j + 1]:\n            values[j], values[j + 1] = values[j + 1], values[j]\nt.goto(-175, -25)\nt.write("排好：")\nfor i, value in enumerate(values):\n    x = -120 + i * 70\n    t.goto(x, -85)\n    t.dot(30, "#55b88a")\n    t.goto(x, -100)\n    t.write(str(value), align="center", font=("Arial", 14, "normal"))\nt.goto(35, -25)\nt.write("比较：" + str(comparisons) + " 次")' },
            { title: '换一组数字再比较', teacherTalk: '排序步骤不用改，只换列表里的数字。把原图清掉再画新的一组，看看新队伍需要多少次比较。', observation: '改成 [6, 2, 5, 1] 后，顺序和比较次数都会重新计算。', code: 't.clear()\nvalues = [6, 2, 5, 1]\ncomparisons = 0\nfor i in range(len(values)):\n    for j in range(0, len(values) - i - 1):\n        comparisons += 1\n        if values[j] > values[j + 1]:\n            values[j], values[j + 1] = values[j + 1], values[j]\nt.penup()\nt.goto(-175, 45)\nt.write("排好：")\nfor i, value in enumerate(values):\n    x = -120 + i * 70\n    t.goto(x, -15)\n    t.dot(30, "#55b88a")\n    t.goto(x, -30)\n    t.write(str(value), align="center", font=("Arial", 14, "normal"))\nt.goto(35, 45)\nt.write("比较：" + str(comparisons) + " 次")' },
        ],
    };

    if (kind === 'dictionary') return {
        target: '把图书角的编号和书名画成查询卡，练习用键快速找到对应的值。',
        challenge: '给 books 增加一条编号和书名，再把 target 改成新的编号。观察查询结果怎样跟着变化。',
        steps: [
            { title: '先认识编号和书名', teacherTalk: '图书角的每本书都有编号和名字。编号适合拿来查找，书名是查到的内容。', observation: '先看到两列：左边放编号，右边留给书名。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-130, 85)\nt.write("编号       书名", font=("Arial", 16, "normal"))' },
            { title: '用字典保存对应关系', teacherTalk: '字典把键和值成对保存。这里用书号当键、书名当值，再逐对画到查询卡上。', observation: 'A、B、C 三个编号分别对应不同书名。', code: 'books = {"A": "风筝", "B": "皮球", "C": "故事书"}\nfor i, (code, name) in enumerate(books.items()):\n    y = 45 - i * 35\n    t.goto(-130, y)\n    t.write(code, font=("Arial", 14, "normal"))\n    t.goto(5, y)\n    t.write(name, font=("Arial", 14, "normal"))' },
            { title: '输入键，找到对应的书', teacherTalk: '知道键以后，可以直接查到对应的值。把 target 改成另一个编号，结果也会改变。', observation: '画布会突出显示 B 对应的皮球。', code: 'target = "B"\nname = books[target]\nt.goto(-130, -85)\nt.dot(12, "#f4b740")\nt.goto(-105, -95)\nt.write(target + "号是" + name, font=("Arial", 16, "normal"))' },
        ],
    };

    if (kind === 'set') return {
        target: '整理两组运动会报名名单，画出共同报名和去重后的全部名单。',
        challenge: '把 "Mia" 加进其中一组，再分别观察交集和并集。名单里重复的人只保留一次。',
        steps: [
            { title: '画出两组报名队伍', teacherTalk: '两组名单分别用不同颜色表示。先观察谁在跑步队、谁在跳远队。', observation: '两组里都有小明，这位同学会是两组的共同成员。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nrunning = {"小安", "小明", "小禾"}\njumping = {"小明", "小林"}\nt.goto(-150, 80)\nt.write("跑步队", font=("Arial", 16, "normal"))\nt.goto(30, 80)\nt.write("跳远队", font=("Arial", 16, "normal"))' },
            { title: '找出两组都参加的人', teacherTalk: '集合的交集会留下同时在两组名单里的人。用一个小圆点标出共同成员。', observation: '交集只有小明；重复名字不会出现两次。', code: 'common = running & jumping\nfor i, name in enumerate(sorted(running)):\n    y = 45 - i * 28\n    t.goto(-150, y)\n    t.write(name, font=("Arial", 13, "normal"))\n    if name in common:\n        t.goto(-165, y + 5)\n        t.dot(10, "#e76f51")\nfor i, name in enumerate(sorted(jumping)):\n    t.goto(30, 45 - i * 28)\n    t.write(name, font=("Arial", 13, "normal"))' },
            { title: '合并名单并自动去重', teacherTalk: '并集会收集参加过任意一项的人。两组都有小明，合并后也只保存一个小明。', observation: '每个人只出现一次，集合会自动去重。', code: 'all_names = running | jumping\nt.goto(-80, -75)\nt.write("全部：" + "、".join(sorted(all_names)), font=("Arial", 13, "normal"))' },
        ],
    };

    if (kind === 'string') return {
        target: '把一串字母变成角色名字卡，用下标找到字符，再截取其中一段。',
        challenge: '把 word 改成 "TURTLE"。先猜 word[1] 和 word[1:4]，再运行检查。',
        steps: [
            { title: '先看见一整串文字', teacherTalk: '字符串是一串按顺序排好的字符。我们先把角色名字写在画布上。', observation: 'word 中保存着 PYTHON 这 6 个字母。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nword = "PYTHON"\nt.goto(-150, 75)\nt.write(word, font=("Arial", 20, "normal"))' },
            { title: '给每个字符标上位置', teacherTalk: 'Python 从 0 开始数位置。每画一张字符卡，都把它的下标写在下面。', observation: 'P 的下标是 0，N 的下标是 5。', code: 'for i, char in enumerate(word):\n    x = -150 + i * 45\n    t.goto(x, 15)\n    t.dot(26, "#70a1d7")\n    t.goto(x, -2)\n    t.write(char, align="center", font=("Arial", 12, "normal"))\n    t.goto(x, -30)\n    t.write(str(i), align="center", font=("Arial", 11, "normal"))' },
            { title: '剪下一段字符', teacherTalk: '切片 word[1:4] 从下标 1 开始，到下标 4 前停下，所以会取到 Y、T、H。', observation: '切片结果显示为 YTH；右边界 4 不会包含在结果里。', code: 'piece = word[1:4]\nt.goto(-150, -75)\nt.write("word[1:4] = " + piece, font=("Arial", 15, "normal"))' },
        ],
    };

    if (kind === 'gcd') return {
        target: '帮两条彩带剪成一样长的小段，用画布逐行记录辗转相除的过程。',
        challenge: '把 48、18 换成 24、16。先猜最后的最大公约数，再运行查看每一步的余数。',
        steps: [
            { title: '认识两条彩带的长度', teacherTalk: '先把两条彩带的长度写在画布上。我们想找出一个长度，让两条彩带都能刚好剪成整段。', observation: '问题从 48 厘米和 18 厘米开始。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nt.goto(-130, 55)\nt.write("Ribbon A: 48 cm", font=("Arial", 16, "normal"))\nt.goto(-130, 15)\nt.write("Ribbon B: 18 cm", font=("Arial", 16, "normal"))' },
            { title: '每次用余数缩小问题', teacherTalk: '把较大的数除以较小的数。下一轮使用“较小的数”和“余数”；余数变成 0 时，最后一个除数就是答案。', observation: '画布会从上到下显示每轮的除法和余数，最后显示最大公约数。', code: 'a, b = 48, 18\nrow = 0\nwhile b != 0:\n    remainder = a % b\n    t.goto(-130, -25 - row * 28)\n    t.write(str(a) + " % " + str(b) + " = " + str(remainder), font=("Arial", 13, "normal"))\n    a, b = b, remainder\n    row += 1\nt.goto(40, -95)\nt.write("GCD = " + str(a), font=("Arial", 16, "normal"))' },
            { title: '换一组彩带再试', teacherTalk: '程序步骤不变，只改变两条彩带的长度。每一行的新数字都来自上一行的余数。', observation: '改成 24 和 16 后，过程会变短，最后的公约数是 8。', code: 't.clear()\na, b = 24, 16\nrow = 0\nwhile b != 0:\n    remainder = a % b\n    t.goto(-130, 55 - row * 30)\n    t.write(str(a) + " % " + str(b) + " = " + str(remainder), font=("Arial", 14, "normal"))\n    a, b = b, remainder\n    row += 1\nt.goto(40, -95)\nt.write("GCD = " + str(a), font=("Arial", 16, "normal"))' },
        ],
    };

    if (kind === 'complexity') return {
        target: '把同一件整理任务交给两个小助手，比较数据变多时他们要做多少步。',
        challenge: '把 n 从 4 改成 8。先预测两条进度条会怎样变化，再看嵌套循环的步数增加得多快。',
        steps: [
            { title: '设定数字卡片的数量', teacherTalk: '先从 4 张卡片开始。一个办法每张只看一次；另一个办法把每张都和其他卡片比较。', observation: '两种办法面对相同的 n，处理步骤却可能不同。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nn = 4\nt.goto(-150, 70)\nt.write("Cards: " + str(n), font=("Arial", 16, "normal"))' },
            { title: '把处理步数画成进度条', teacherTalk: '单层循环大约做 n 次；两层各重复 n 次时，大约做 n×n 次。我们用相同的比例把步数画成两条线。', observation: 'n=4 时，两层循环的线更长；两条线使用同一比例，便于比较。', code: 'linear_steps = 0\nfor _ in range(n):\n    linear_steps += 1\npair_steps = 0\nfor _ in range(n):\n    for _ in range(n):\n        pair_steps += 1\nt.goto(-150, 25)\nt.write("单层：" + str(linear_steps) + " 步")\nt.goto(-150, 10)\nt.pendown()\nt.forward(linear_steps * 3)\nt.penup()\nt.goto(-150, -25)\nt.write("两层：" + str(pair_steps) + " 步")\nt.goto(-150, -40)\nt.pendown()\nt.forward(pair_steps * 3)\nt.penup()' },
            { title: '增加卡片后再比较', teacherTalk: '把 n 改成 8，再运行同样的循环。注意：卡片只翻倍，两层循环的步数会增加得更多。', observation: '先读出两条步数，再比较长条长度；这就是估计算法效率的直观方法。', code: 't.clear()\nn = 8\nlinear_steps = 0\nfor _ in range(n):\n    linear_steps += 1\npair_steps = 0\nfor _ in range(n):\n    for _ in range(n):\n        pair_steps += 1\nt.goto(-150, 55)\nt.write("Cards: " + str(n))\nt.goto(-150, 20)\nt.write("one loop: " + str(linear_steps))\nt.goto(-150, 5)\nt.pendown()\nt.forward(linear_steps * 12)\nt.penup()\nt.goto(-150, -30)\nt.write("two loops: " + str(pair_steps))\nt.goto(-150, -45)\nt.pendown()\nt.forward(pair_steps * 3)\nt.penup()' },
        ],
    };

    if (kind === 'search' && /二分/.test(title)) return {
        target: '在排好序的数字书架上找目标，观察二分查找怎样每次排除一半范围。',
        challenge: '把 target 改成 2、23 和 10。先猜中间检查几次，再运行查看；二分查找要求数字保持有序。',
        steps: [
            { title: '摆好有序数字书架', teacherTalk: '先把数字从小到大排好。二分查找依赖这个顺序，才能通过比较排除一半候选。', observation: '画布上摆出 7 张有序卡片，绿色卡片表示目标。', code: 'import turtle as t\nt.speed(0)\nt.penup()\nvalues = [2, 5, 8, 12, 15, 19, 23]\nfor i, value in enumerate(values):\n    x = -150 + i * 45\n    t.goto(x, 5)\n    t.dot(26, "#a9bfd4")\n    t.goto(x, -12)\n    t.write(str(value), align="center", font=("Arial", 11, "normal"))' },
            { title: '先检查中间，再缩小范围', teacherTalk: '目标比中间值大就去右边，比中间值小就去左边。每次检查后，另一半就不用再看。', observation: '黄色点是检查过的中间卡片，绿色点是找到的目标。', code: 'target = 15\nleft = 0\nright = len(values) - 1\nvisited = []\nwhile left <= right:\n    mid = (left + right) // 2\n    visited.append(mid)\n    if values[mid] == target:\n        break\n    if values[mid] < target:\n        left = mid + 1\n    else:\n        right = mid - 1\nfor i, value in enumerate(values):\n    x = -150 + i * 45\n    color = "#22a06b" if value == target else ("#f4b740" if i in visited else "#a9bfd4")\n    t.goto(x, 5)\n    t.dot(26, color)\n    t.goto(x, -12)\n    t.write(str(value), align="center", font=("Arial", 11, "normal"))\nt.goto(-150, -55)\nt.write("middle checks: " + str(len(visited)))' },
            { title: '试试找不到的数字', teacherTalk: '把目标换成 10。每次比较都把范围缩小；当范围空了，就能确定书架上没有它。', observation: '没有绿色目标点时，检查次数仍然很少。', code: 't.clear()\ntarget = 10\nleft = 0\nright = len(values) - 1\nvisited = []\nwhile left <= right:\n    mid = (left + right) // 2\n    visited.append(mid)\n    if values[mid] == target:\n        break\n    if values[mid] < target:\n        left = mid + 1\n    else:\n        right = mid - 1\nfor i, value in enumerate(values):\n    x = -150 + i * 45\n    color = "#22a06b" if value == target else ("#f4b740" if i in visited else "#a9bfd4")\n    t.goto(x, 5)\n    t.dot(26, color)\n    t.goto(x, -12)\n    t.write(str(value), align="center", font=("Arial", 11, "normal"))\nt.goto(-150, -55)\nt.write("middle checks: " + str(len(visited)))' },
        ],
    };

    return null;
}

export function pythonTurtleWorkshopFor(title: string, kind: PythonClassroomGuide['kind']): PythonTurtleWorkshop {
    const focused = focusedTurtleWorkshop(title, kind);
    if (focused) return focused;
    if (kind === 'branch') return {
        target: '画一盏会根据分数变颜色的“闯关灯”，看清 if 和 else 怎样选择不同路线。',
        challenge: '把 58 改成 60，再改成 95，重新运行。观察刚好到达门槛时，灯的颜色和提示怎样变化。',
        steps: [
            { title: '先画出闯关灯的位置', teacherTalk: '先把画笔移到左边，画出一盏灰色的小灯。penup 移动画笔时不会留下线。', observation: '画布上先出现一盏灰色灯，位置由 goto 的坐标决定。', code: `${turtleSetup}\nt.goto(0, 0)\nt.dot(42, "#cbd5e1")` },
            { title: '让条件决定灯的颜色', teacherTalk: 'score 保存分数。if 检查分数是否达到 60；满足和不满足时，颜色分别走不同分支。', observation: '把分数设为 58，看看程序进入 else 还是 if。', code: `score = 58\nif score >= 60:\n    color = "#22a06b"\n    message = "闯关成功！"\nelse:\n    color = "#f59e0b"\n    message = "再练一练"\nt.goto(0, 0)\nt.dot(42, color)\nt.penup()\nt.goto(-95, -55)\nt.write(message, font=("Arial", 16, "normal"))` },
            { title: '再加一条“优秀”路线', teacherTalk: '有三种结果时，可以用 if、elif、else 依次检查。条件从上到下判断，命中后就不再检查后面的路线。', observation: '把分数改为 95，观察“优秀”路线；再试 75 和 40。', code: `score = 95\nif score >= 90:\n    message = "优秀！继续保持"\nelif score >= 60:\n    message = "闯关成功！"\nelse:\n    message = "再练一练"\nt.goto(-95, -95)\nt.write("95 分：" + message, font=("Arial", 16, "normal"))` },
        ],
    };

    if (kind === 'loop') return {
        target: '用重复的图形画出一朵小花，感受循环如何替我们重复同一组动作。',
        challenge: '把 range(6) 改成 range(10)，并把 left(60) 改为 left(36)。先猜花瓣数量，再运行验证。',
        steps: [
            { title: '画出第一片花瓣', teacherTalk: '先让小海龟画一个圆。circle 画完后会回到附近的位置，适合作为花瓣的起点。', observation: '先运行这一小段，观察单片花瓣的大小和起点。', code: `${turtleSetup}\nt.goto(0, -35)\nt.pendown()\nt.circle(35)` },
            { title: '用循环重复六次', teacherTalk: 'for 把“画圆、转弯”这两条指令重复六次。每次左转 60 度，六次正好转一圈。', observation: '六片花瓣围成一朵花；修改重复次数或转角会改变图案。', code: `for _ in range(6):\n    t.circle(35)\n    t.left(60)` },
            { title: '给花心添上颜色', teacherTalk: '作品做好后，还可以继续加一段代码。画笔移动到中心点，再用 dot 画花心。', observation: '新增的花心落在花瓣中间；改 dot 的大小看看视觉变化。', code: `t.penup()\nt.goto(0, 0)\nt.dot(28, "#f4b740")` },
        ],
    };

    if (kind === 'list' || kind === 'search') return {
        target: `把“${title}”变成一排会被程序处理的彩色数据卡片。`,
        challenge: '改动 cards 里的数字或颜色，再改变 target。观察卡片顺序、标记位置和文字提示如何一起改变。',
        steps: [
            { title: '先摆好数据卡的位置', teacherTalk: '先在画布上标出卡片队伍的起点。后面每张卡片都会按相同间隔摆放。', observation: '先看到卡片队伍的标题，下一步再把列表里的数字放进来。', code: `${turtleSetup}\nt.goto(-120, 70)\nt.write("Cards", font=("Arial", 16, "normal"))` },
            { title: '把多项数据放进列表', teacherTalk: '列表把好几项数据按顺序放在一起。循环每次取出一项，向右移动后再画下一张卡。', observation: '四个数字按列表顺序出现；改列表内容就会改变卡片。', code: `cards = [3, 8, 5, 2]\nfor i in range(len(cards)):\n    t.penup()\n    t.goto(-120 + i * 65, 30)\n    t.pendown()\n    t.write(str(cards[i]), font=("Arial", 20, "normal"))` },
            { title: '找到目标并做标记', teacherTalk: 'target 是要找的目标。每看一张卡，就比较它和 target；相同的那一张下面画一个圆点。', observation: '把 target 改成 8 或 2，标记会移动到对应卡片下方。', code: `target = 5\nfor i in range(len(cards)):\n    if cards[i] == target:\n        t.penup()\n        t.goto(-110 + i * 65, 5)\n        t.dot(12, "#e76f51")\nt.goto(-120, -45)\nt.write("正在找：" + str(target), font=("Arial", 14, "normal"))` },
        ],
    };

    if (kind === 'project') return {
        target: `用可复用的小函数，和小海龟一起完成“${title}”主题图案。`,
        challenge: '调用 draw_star 时换一个位置、大小或颜色，再添加第二颗星。说说为什么函数让重复创作更轻松。',
        steps: [
            { title: '先画一条星星的边', teacherTalk: '先看一条直线：forward 负责前进，left 负责转向。图形是由简单动作组成的。', observation: '一条边的长度由 forward 里的数字控制。', code: `${turtleSetup}\nt.goto(-30, 0)\nt.pendown()\nt.forward(60)` },
            { title: '把一组动作装进函数', teacherTalk: '函数像一张可以重复使用的动作卡。把画五角星的步骤写进函数，但先不急着执行。', observation: '这一步定义了 draw_star；画布暂时不会多出图案。', code: `def draw_star(size):\n    for _ in range(5):\n        t.forward(size)\n        t.right(144)` },
            { title: '调用函数完成作品', teacherTalk: '调用函数就是请小海龟照着动作卡做一次。参数 size 可以控制星星大小。', observation: '运行函数调用后会画出星星；换坐标、大小就能安排新的位置。', code: `t.penup()\nt.goto(-30, 0)\nt.setheading(0)\nt.pendown()\ndraw_star(90)` },
        ],
    };

    if (kind === 'base') return {
        target: '把数字拆成一格格的数位，用高亮的小方块看见计算步骤。',
        challenge: '把 number 改成 10、13、20，观察被点亮的数位。试着不运行，先预测结果。',
        steps: [
            { title: '先画一条数位线', teacherTalk: '我们先从左到右标出 1、2、4、8 这些位置。每个位置都代表一种数量。', observation: '数位按照从小到大的顺序排列，间隔由坐标控制。', code: `${turtleSetup}\nt.goto(-150, 20)\nt.write("1      2      4      8", font=("Arial", 18, "normal"))` },
            { title: '让程序算出每一位', teacherTalk: '二进制里每个数位只能用 0 或 1。用余数和整除依次拆开数字，就能得到每一位。', observation: '代码把每一位打印出来；改 number 后，结果也会改变。', code: `number = 13\nvalue = number\ndigits = []\nwhile value > 0:\n    digits.append(str(value % 2))\n    value = value // 2\ndigits.reverse()\nresult = "".join(digits)\nt.goto(-150, -25)\nt.write(str(number) + " 的二进制是 " + result, font=("Arial", 16, "normal"))` },
            { title: '把结果写到画布上', teacherTalk: '程序算出的结果可以继续交给 Turtle 展示。文字也是作品的一部分。', observation: '画布显示十进制数字和二进制结果；把 13 改成 20 再试。', code: `t.goto(-150, -65)\nt.write("每一位都可以看作一个 0/1 开关。", font=("Arial", 14, "normal"))` },
        ],
    };

    if (kind === 'file') return {
        target: '把一份“班级清单”逐行展示出来，并统计名单里有几条记录。',
        challenge: '给 names 增加一位同学，重新运行。想一想：真实文件也要先逐行读入，才能做同样的整理。',
        steps: [
            { title: '准备几行清单内容', teacherTalk: 'Turtle 画布不直接读电脑文件，我们先用列表模拟已经读到的几行内容。', observation: '先看到标题，接着把每条记录逐项写出来。', code: `${turtleSetup}\nt.goto(-130, 90)\nt.write("班级清单", font=("Arial", 20, "normal"))` },
            { title: '逐项读取并排好名字', teacherTalk: 'for 会依次取出列表里的每个名字。每读到一个，就移动到下一行写下来。', observation: '名字按列表顺序排列；这和真实文件逐行读取的循环很像。', code: `names = ["小禾", "小安", "小林"]\nfor i in range(len(names)):\n    t.penup()\n    t.goto(-130, 55 - i * 32)\n    t.write(str(i + 1) + ". " + names[i], font=("Arial", 16, "normal"))` },
            { title: '显示记录总数', teacherTalk: 'len 可以数出列表里有几项。统计结果也可以直接写回作品。', observation: '清单底部会显示记录数量；修改名单后再运行看看。', code: `t.penup()\nt.goto(-130, -65)\nt.write("共 " + str(len(names)) + " 位同学", font=("Arial", 14, "normal"))` },
        ],
    };

    return {
        target: `用 Python 的变量和图形动作，为“${title}”制作一张小海龟作品卡。`,
        challenge: '改动 side 的数值并重新运行，观察作品大小变化。再试着移动 goto 的坐标，比较图形的位置。',
        steps: [
            { title: '认识画笔和画布', teacherTalk: 'import turtle as t 就是请来一支名叫 t 的画笔。先移动到作品的起点，再准备绘画。', observation: '画笔位于画布中央附近，penup 移动时不会留下线。', code: turtleSetup },
            { title: '用变量控制边长', teacherTalk: 'side 保存边长。变量像贴着名字的盒子，改盒子里的数字，后面画出的线就会改变。', observation: '画出一条边，长度由 side 决定；尝试把 80 改成 120。', code: `side = 80\nt.pendown()\nt.forward(side)\nt.left(90)` },
            { title: '把几条边连成图案', teacherTalk: '把前进和转向重复几次，就能把简单动作组合成完整图形。', observation: '四条边围成一个正方形；side 变大时，正方形也会变大。', code: `t.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)\nt.forward(side)\nt.left(90)` },
        ],
    };
}

/**
 * Existing courses store lesson text in the database, so refresh the classroom
 * presentation at render time. This keeps older Python courses aligned with
 * the project-first Turtle lesson flow without rewriting course records.
 */
export function pythonLessonPresentationFor(
    title: string,
    classroom: PythonClassroomGuide,
    workshop: PythonTurtleWorkshop,
): Partial<TrainingLesson> {
    const topic = topicFor(title);
    const firstStep = workshop.steps[0];
    const lessonSteps = workshop.steps.map((step, index) => `${index + 1}. ${step.title}：${step.observation}`).join('\n');
    return {
        summary: `跟着老师完成“${title}”：${workshop.target} 每一步都先观察画面，再动手修改。`,
        objectives: [
            `能用自己的话说明${topic.name}在本课作品中的作用。`,
            '能跟着步骤完成作品，并通过修改一项内容观察结果变化。',
        ],
        concepts: topic.concepts,
        activity: `${classroom.scene}\n\n课堂节奏：老师先示范一个小步骤 → 一起预测并运行 → 学生修改一处内容 → 分享画面发生了什么变化。`,
        workedExample: firstStep
            ? `老师先演示“${firstStep.title}”：${firstStep.teacherTalk}\n\n接下来按这个顺序把作品完成：\n${lessonSteps}`
            : `${topic.workedExample || topic.idea}\n\n先运行最小版本，再改一项设置并观察画面。`,
        exercise: workshop.challenge,
    };
}

export function pythonChapterFocusFor(curriculumKey: string, chapterIndex: number, fallback: string): string {
    if (curriculumKey !== 'python-douzhuanxingyi') return fallback;
    const projectFocus = [
        '从第一张问候卡开始，边认识 Python 指令边移动画笔、写字和添装饰；每学一个概念，就在作品上看到变化。',
        '把循环变成重复花纹，把条件变成颜色变化，再用列表排一队数据卡；每一步先猜画面，再运行验证。',
        '用小作品整理文字、名单和编号，练习字符串、集合、字典与异常处理，观察数据怎样被保存和改变。',
        '把常用画法装进函数和模块，像复用一张动作卡一样完成更丰富的图案。',
        '用数字卡和图案动画认识枚举、查找、递归与排序；老师先演示一轮，再由学生预测下一步。',
        '把文件、对象和算法组合成自己的小项目，逐步完成、运行、修改，最后展示作品。',
    ];
    return projectFocus[chapterIndex - 1] || fallback;
}

/**
 * 把讲义从“读完一段文字再做题”变成适合小学生的课堂节奏：
 * 先进入熟悉的情境，再由老师提问和演示，随后用图形小实验验证想法。
 */
export function pythonClassroomFor(title: string): PythonClassroomGuide {
    if (/走进 ?Python世界/i.test(title)) return {
        kind: 'project',
        scene: '小海龟收到一张空白欢迎卡。我们先把画笔移到合适的位置，再一笔一笔添上欢迎语、边线和太阳。',
        teacherQuestion: '如果先写欢迎语再画边线，画布上的内容会按什么顺序出现？',
        teacherTalk: 'Python 会从上到下执行代码。先用 penup 和 goto 移动画笔，再用 write 写出欢迎语；每多写一条指令，画布上的作品就多一部分。',
        labTitle: '跟老师画第一张欢迎卡',
        labInstruction: '每次运行都会接上前面的步骤。先看老师画出标题，再一起加边线和太阳，最后换成自己的欢迎语。',
        challenge: '改欢迎语、移动太阳的位置，再添一个圆点装饰；运行前先猜它会出现在画布哪里。',
    };
    if (/排序/.test(title)) return {
        kind: 'sort',
        scene: '几张写着数字的卡片打乱了顺序。我们要像整理桌面一样，一次比较两张相邻卡片，把较大的放到右边。',
        teacherQuestion: '先猜一猜：第一轮结束时，最大的数字会跑到哪里？',
        teacherTalk: '排序不是让电脑“猜答案”，而是规定好比较和交换的办法。先看相邻两张，再决定要不要交换。',
        labTitle: '数字卡片排排队',
        labInstruction: '按“下一步”观察电脑比较哪两张卡片。先预测，再看它们是否交换。',
        challenge: '试着在每次点击前说出下一对要比较的数字，并观察一轮结束后的变化。',
    };
    if (/复杂度|稳定性/.test(title)) return {
        kind: 'complexity',
        scene: '两位同学整理一大盒数字卡片：一个人每次都从头找最小的，另一个人按顺序扫描。卡片越多，谁需要做的比较越多？',
        teacherQuestion: '卡片数量从 4 张增加到 8 张时，比较次数会变成两倍，还是更多？',
        teacherTalk: '算法不仅要看答案对不对，也要数需要做多少步。同样的任务，比较次数增长更慢的办法，处理很多数据时通常更轻松。',
        labTitle: '比较两种整理办法的步数',
        labInstruction: '调整卡片数量，观察简单排序的比较次数怎样增长。',
        challenge: '分别设为 4、8、12 张卡片，比较步数变化；再说说为什么数据多时要关心算法效率。',
    };
    if (/枚举/.test(title)) return {
        kind: 'enumeration',
        scene: '老师准备给 1 到 12 号储物柜贴标签，要找出编号是 3 的倍数或 5 的倍数的柜子。我们从小到大逐个检查。',
        teacherQuestion: '15 同时是 3 和 5 的倍数，逐个检查时应该把它数一次还是两次？',
        teacherTalk: '枚举就是把可能的答案一个个拿来检查。先画出候选范围，再检查条件；符合多个条件时也要避免重复计数。',
        labTitle: '逐个检查储物柜编号',
        labInstruction: '改变检查到的最大编号，观察哪些编号符合“3 的倍数或 5 的倍数”。',
        challenge: '把范围改成 1 到 15，先猜符合条件的编号，再检查 15 是否被重复计算。',
    };
    if (/文件|硬盘/.test(title)) return {
        kind: 'file',
        scene: '班级成绩单保存在一个文件里。电脑要一行一行读出名字和分数，最后算出平均分并写进另一张成绩单。',
        teacherQuestion: '如果文件里有三行成绩，程序怎样确认每一行都读过了？',
        teacherTalk: '处理文件时，要先打开文件，再逐行读取，最后把结果写好并关闭。使用 with 可以帮我们安全地收好文件。',
        labTitle: '逐行读取成绩单',
        labInstruction: '按顺序读取记录，观察累计分数和平均分如何变化，最后模拟写出结果文件。',
        challenge: '想一想：如果成绩单是空的，平均分应该怎样处理？如果有一行不是数字呢？',
    };
    if (/异常/.test(title)) return {
        kind: 'exception',
        scene: '小机器人请大家输入一个整数。如果输入“十”，它没办法把文字直接当成数字计算，需要礼貌地告诉我们该怎么改。',
        teacherQuestion: '输入 12 和输入“苹果”时，机器人可以走同一条计算路线吗？',
        teacherTalk: '有些输入会让程序无法继续。try 负责尝试，except 负责接住预想中的错误，再给出清楚的提示。',
        labTitle: '帮机器人检查输入',
        labInstruction: '试试输入整数和普通文字，观察程序分别进入哪条处理路线。',
        challenge: '依次试试 0、-3、12 和“苹果”，为每种输入设计合适的提示。',
    };
    if (/元组|集合/.test(title)) return {
        kind: 'set',
        scene: '运动会报名表上有两组同学：参加跑步的和参加跳远的。有人参加两项，也有人只参加一项。',
        teacherQuestion: '怎样找出同时报名两项的同学？怎样列出所有报名过的同学？',
        teacherTalk: '集合会自动合并重复成员。交集找共同成员，并集找所有成员；它不像列表那样按固定位置取值。',
        labTitle: '合并两组报名名单',
        labInstruction: '切换并集、交集和差集，观察名单怎样变化。',
        challenge: '指出两组共同的同学，再找出只参加跑步的同学；说明重复名字为什么只出现一次。',
    };
    if (/字典/.test(title)) return {
        kind: 'dictionary',
        scene: '图书角每本书都有编号和书名。输入编号后，管理员能马上找到对应的书名。',
        teacherQuestion: '我们用书名找编号，还是用编号找书名更方便？',
        teacherTalk: '字典把键和值配成一对。键像编号，值像书名；知道键，就能快速找到对应的值。',
        labTitle: '用编号查找书名',
        labInstruction: '点击不同编号，观察字典怎样返回对应的书名和作者。',
        challenge: '再添加一本书，想想如果两个条目用了相同编号会发生什么。',
    };
    if (/数学算法|最大公约数/.test(title)) return {
        kind: 'gcd',
        scene: '老师有两根彩带，长度分别是 48 厘米和 18 厘米。要剪成一样长的小段，且不剩余，每段最长可以多长？',
        teacherQuestion: '每次用较长的长度除以较短的，余数会怎样帮助我们缩小问题？',
        teacherTalk: '最大公约数可以用辗转相除法求：把“较大的数和较小的数”换成“较小的数和余数”，一直做到余数为 0。',
        labTitle: '让彩带一步步变短',
        labInstruction: '观察每轮的除数和余数，直到余数为 0。',
        challenge: '试着用 24 和 16 再走一遍，先预测每轮余数，再检查最后的公约数。',
    };
    if (/类与对象/.test(title)) return {
        kind: 'object',
        scene: '想象一个会记分的机器人。它有自己的分数，还会执行“加分”和“扣分”两种动作。',
        teacherQuestion: '如果有两个机器人，它们能不能各自保存不同的分数？',
        teacherTalk: '类像机器人的设计图，对象是照着图做出来的具体机器人。每个对象有自己的数据，也可以执行设计好的动作。',
        labTitle: '给机器人加分或扣分',
        labInstruction: '点击按钮改变当前机器人的分数，再创建另一个机器人比较各自的状态。',
        challenge: '让分数增加 3 次再减少 1 次，记录状态变化；想想为什么两个对象的分数可以不同。',
    };
    if (/数据类型|类型转换/.test(title)) return {
        kind: 'types',
        scene: '购物小助手从键盘收到“12”，它先拿到的是一串文字。要算 12 个苹果的总价，需要先把文字变成数字。',
        teacherQuestion: '看起来一样的“12”，作为文字和作为数字，能做同一种计算吗？',
        teacherTalk: 'input 收到的是文字。需要计算时再转成 int 或 float；输入不符合要求时要先检查，不能直接硬算。',
        labTitle: '把文字变成能计算的数字',
        labInstruction: '输入整数、小数或普通文字，再分别尝试保留文本、转换为整数和转换为小数。',
        challenge: '试试“12”“12.5”“苹果”，说出哪些能转成整数或小数，哪些只能作为文字。',
    };
    if (/格式化/.test(title)) return {
        kind: 'format',
        scene: '老师要给每位同学生成一张小奖状。姓名和分数会变，但“恭喜你获得……”这句话的格式保持不变。',
        teacherQuestion: '如果换一位同学，怎样只替换姓名和分数，不用重写整句话？',
        teacherTalk: '格式化输出把变量放进一段固定文字里。f-string 会在大括号的位置放入变量值，也可以控制小数位数。',
        labTitle: '制作一张成绩小奖状',
        labInstruction: '修改姓名和分数，观察程序怎样把变量放进完整句子。',
        challenge: '把分数改成小数，试着让输出只保留 1 位小数，再读一读生成的句子。',
    };
    if (/实战|综合测评|制作|助手|赛车|旅程|项目|发电机|坦克|飞机|篮球|庄园|探险|魔法|气象|网络|城市|星座|山洞|大瀑布|密码大赛/.test(title)) return {
        kind: 'project',
        scene: `今天要一起完成“${title}”小任务。先说清楚想解决什么，再把任务拆成几步，最后让程序给出看得见的结果。`,
        teacherQuestion: '你希望程序收到什么信息？它要做出什么变化，最后展示什么结果？',
        teacherTalk: '做项目时先画出“输入—处理—反馈”。先完成最小版本，试着运行，再根据结果修改，不用一开始就写很多代码。',
        labTitle: '把项目拆成四个小步骤',
        labInstruction: '逐步完成“说目标、选输入、看变化、展示结果”，每一步都可以停下来和老师讨论。',
        challenge: '和同伴说出一个改进点，并预测修改后会出现什么变化，再动手验证。',
    };
    if (/查找|搜索/.test(title)) {
        const binary = /二分/.test(title);
        return {
        kind: 'search',
        scene: '书架上摆着一排编号图书。你要找到指定编号，可以用有顺序的办法缩小范围。',
        teacherQuestion: binary ? '如果目标是 15，第一次应该先看哪一本？为什么不用从头一本本找？' : '如果目标是 15，你会从哪里开始找？找到后怎样证明它就在这里？',
        teacherTalk: binary
            ? '二分查找要求数字已经排好序。每次先看中间，再根据大小排除一半候选；范围越来越小，最后找到目标或确认它不在书架上。'
            : '查找要先明确目标，再按规则检查候选。每看一个位置，就记录“看过了”还是“找到了”。',
        labTitle: binary ? '从中间开始找' : '在数字书架上找一找',
        labInstruction: binary ? '输入目标并点“检查下一个”。观察每一步怎样排除一半候选。' : '输入要找的数字，再点“检查下一个”。每次只检查一个位置。',
        challenge: binary ? '分别找 3、19 和 8。看看目标在两端、在中间或不存在时，候选范围如何变化。' : '分别找最前面的数、最后面的数和书架上没有的数，比较需要检查几次。',
        };
    }
    if (/条件|判断|选择/.test(title)) return {
        kind: 'branch',
        scene: '游戏角色来到一扇闸门前。闸门会检查分数：达到 60 分就通过，否则回去再练习。',
        teacherQuestion: '59 分和 60 分只差 1 分，程序会让它们走同一条路吗？',
        teacherTalk: 'if 就像一道会判断的门。程序先检查条件，再只走符合条件的路线；边界值尤其要亲自试一遍。',
        labTitle: '闯过 60 分关卡',
        labInstruction: '拖动分数，看看“达到 60 分”和“还差一点”分别走哪条路线。',
        challenge: '把分数依次调成 59、60、90。先说出结果，再观察条件分支。',
    };
    if (/循环|约瑟夫|枚举/.test(title)) return {
        kind: 'loop',
        scene: '机器人需要沿着走廊重复送出贴纸。你不用把同一条指令写很多遍，只要告诉它重复几次。',
        teacherQuestion: '重复 4 次时，机器人会停在第几格？如果把次数改成 6 呢？',
        teacherTalk: '循环是把重复的动作交给电脑。每轮都要看清“现在做到第几次”，并确保最后会停下来。',
        labTitle: '给机器人安排重复任务',
        labInstruction: '改变重复次数，观察每一轮出现的数字和累计步数。',
        challenge: '把次数改成 3、5、8，比较循环轮数；再试着解释为什么它不会多走一次。',
    };
    if (/列表|数组|数据整理|元组/.test(title)) return {
        kind: 'list',
        scene: '桌上有几张数字卡片。列表就像按顺序排好的卡片盒，每张卡片有自己的位置编号。',
        teacherQuestion: '点中一张卡片后，电脑怎样同时说出“它在哪”和“它是什么”？',
        teacherTalk: '列表把多个值按顺序放在一起。Python 从位置 0 开始数，所以第一张卡片的下标是 0。',
        labTitle: '点开卡片盒',
        labInstruction: '点击不同数字卡片，观察它的下标和保存的数值。',
        challenge: '点第一张和最后一张卡片，说出它们的下标；想一想下标为什么从 0 开始。',
    };
    if (/字符串|字符|凯撒|维吉尼亚|密码/.test(title)) return {
        kind: 'string',
        scene: '一串字母藏着小秘密。我们先把它拆成一张张字符卡，再观察每个字符的位置。',
        teacherQuestion: '字母 P 在第几个位置？程序里记录的位置和我们平时从 1 开始数一样吗？',
        teacherTalk: '字符串可以看成按顺序排好的字符。和列表一样，下标从 0 开始；切片可以取出其中一段。',
        labTitle: '拆开一串字符',
        labInstruction: '点击字母卡片，查看对应下标；再试试连续点击几张卡片。',
        challenge: '找出第一个和最后一个字符的下标，并用自己的话解释字符串的顺序。',
    };
    if (/递归|分治|函数|模块/.test(title)) return {
        kind: 'function',
        scene: '把一个大任务交给小助手，小助手又把更小的任务交给下一位。任务变小到最简单的一步时，就可以开始往回交答案。',
        teacherQuestion: '如果每个人都继续把任务交给别人，什么时候才会停？',
        teacherTalk: '函数让我们给一组步骤起名字；递归函数还会调用自己。一定要准备一个明确的“最简单情况”作为出口。',
        labTitle: '展开小助手的任务单',
        labInstruction: '逐步展开调用，再逐步收回结果，观察任务是怎样变小和返回的。',
        challenge: '点开调用栈，找出停止继续调用的那一步；再观察答案怎样一层层返回。',
    };
    if (/进制/.test(title)) return {
        kind: 'base',
        scene: '机器人要把十进制数字写进只有 0 和 1 的密码本。每个位置代表不同的数量：1、2、4、8……',
        teacherQuestion: '13 里面有几个 8、几个 4、几个 2 和几个 1？',
        teacherTalk: '二进制每一位只写 0 或 1。把十进制数拆成 2 的幂相加，再从高位到低位写下每一位有没有被用到。',
        labTitle: '把十进制数字装进二进制密码本',
        labInstruction: '调整十进制数字，观察每个数位表示的 2 的幂，以及对应的 0 或 1。',
        challenge: '试试 8、10、13 和 0。先用 1、2、4、8……拼出数字，再核对每一位。',
    };
    if (/变量|输入|输出|求和/.test(title)) return {
        kind: 'variables',
        scene: '给小机器人发任务时，要先把数字装进贴好名字的盒子。盒子里的数变了，后面的计算结果也会跟着变。',
        teacherQuestion: '如果把输入从 3 改成 6，名为“结果”的盒子会发生什么变化？',
        teacherTalk: '变量像贴着标签的小盒子，名字帮助我们找到数据。程序按顺序读取输入、保存数据、完成计算，再把结果告诉我们。',
        labTitle: '给数字找个小盒子',
        labInstruction: '改变输入数字，观察变量盒子和计算结果如何一起更新。',
        challenge: '先猜一个新数字的结果，再调整滑块验证。试着说清楚每个变量保存的是什么。',
    };
    return {
        kind: 'project',
        scene: `今天我们来帮小助手完成“${title}”任务。先把问题拆成几步，再让程序按顺序完成。`,
        teacherQuestion: '任务开始前，我们需要哪些信息？最后要把什么结果告诉别人？',
        teacherTalk: '先说清输入、处理和输出，再动手写代码。每完成一步，都用一个小例子检查程序有没有按预想工作。',
        labTitle: '看一看数据怎样变化',
        labInstruction: '改变输入，观察数据经过程序处理后怎样变成结果。',
        challenge: '试着换一组输入，先预测结果，再用实验台验证你的想法。',
    };
}

const baseStages: StageSeed[] = [
    { title: '认识 Python', focus: '从程序运行、输入输出和基本数据开始，建立读写小程序的习惯。', lessons: ['走进Python世界', '初识变量', '变量的数据类型', '字符串', '字符串的格式化输出', 'Python实战（一）', '条件判断（一）'] },
    { title: '控制流程与列表', focus: '把条件、循环和列表组合起来，解决重复处理与多项数据问题。', lessons: ['条件判断（二）', '循环结构（while）', '循环结构（while进阶）', '循环结构（for循环）', '循环结构（循环嵌套）', '初识列表', '列表进阶'] },
    { title: '组合数据与综合练习', focus: '学习多种容器和异常处理，并用综合任务巩固数据处理流程。', lessons: ['Python实战（二）', '元组与集合', '字典', '共有操作及异常', 'Python实战（三）', '进制转换', '综合测评（一）'] },
    { title: '函数与模块', focus: '拆解重复逻辑，设计函数接口，并用模块组织程序。', lessons: ['数学算法（一）', '函数基础', '函数进阶', '函数高级', '模块使用（上）', '模块使用（下）', 'Python实战（四）'] },
    { title: '枚举、递归与排序', focus: '从暴力枚举过渡到递归和排序，练习分析边界和比较复杂度。', lessons: ['枚举算法（一）', '枚举算法（二）', '递归函数（一）', '递归函数（二）', '排序算法（一）', '排序算法（二）', '查找算法'] },
    { title: '文件、对象与算法设计', focus: '读写文件、抽象对象，并认识分治与算法复杂度。', lessons: ['文件操作', '类与对象（一）', '类与对象（二）', '分治算法（一）', '分治算法（二）', '算法复杂度和稳定性', 'Python实战（五）'] },
];

const geekStages: StageSeed[] = [
    { title: '编程生活', focus: '把输入、计算、条件和循环用于时间、数字与日常决策问题。', lessons: ['求和难题', '时间管理', '生日奥秘', '多维测试', '约瑟夫环', '借贷陷阱', '金融管家'] },
    { title: '趣味函数', focus: '把问题拆成输入、处理和输出，逐步练习函数的抽象与复用。', lessons: ['数字奥秘（入门）', '数字奥秘（进阶）', '数字奥秘（精通）', '概率陷阱（入门）', '概率陷阱（进阶）', '概率陷阱（精通）', '函数精讲'] },
    { title: '秘密任务', focus: '通过编码与解码任务理解字符串、字符映射和规则设计。', lessons: ['任务清单', '侵入系统', '密码破解', '凯撒密码', '维吉尼亚算法（上）', '维吉尼亚算法（下）', '密码大赛'] },
    { title: '智能助手', focus: '将数据结构、检索和规则组合成能够响应输入的程序。', lessons: ['故事大王', '密林围猎（上）', '密林围猎（下）', '智能助手（上）', '智能助手（下）', '知识宝典（上）', '知识宝典（下）'] },
    { title: '算法迷宫', focus: '围绕排序、查找和递归，比较不同策略的步骤与代价。', lessons: ['排序算法（上）', '排序算法（下）', '数据查找', '递归函数', '数列之谜', '快速排序', '代码揭秘'] },
    { title: '制作大师', focus: '把前面学到的控制流程和算法组织成可交互的小项目。', lessons: ['摩拳擦掌', '障眼戏法', '挖宝达人', '赛车追逐（上）', '赛车追逐（中）', '赛车追逐（下）', '辉煌旅程'] },
];

const lightStages: StageSeed[] = [
    { title: '科技与生活', focus: '围绕校园和生活情境，把输入、判断和数据整理写成清晰程序。', lessons: ['神秘庄园', '历史真相', '我的城市', '购买材料', '发明发电机', '篮球队选拔', '十二星座'] },
    { title: '数据的价值', focus: '从数据读取、转换和统计出发，理解程序如何为决策提供依据。', lessons: ['破解密码', '山洞探险', '前进坦克群', '无线电技术', '飞机编队', '魔法师的化学实验', '气象分析'] },
    { title: '计算机世界', focus: '通过图形、动画、设备和网络主题完成多个 Python 综合项目。', lessons: ['跳跃大瀑布', '恢复记忆', '硬盘探秘', '保卫CPU', '账号管家', '告别蓝屏', '网络漫游'] },
];

const algorithmStages: StageSeed[] = [
    { title: '基础算法专题', focus: '集中练习枚举、递归和基础排序，写出可解释、可验证的算法。', lessons: baseStages[4].lessons },
    { title: '进阶算法专题', focus: '用排序、查找和递归分析更大规模的数据，逐步选择更合适的策略。', lessons: geekStages[4].lessons },
];

export const pythonCurriculum: CourseSeed[] = [
    {
        key: 'python-douzhuanxingyi', title: 'Python 基础编程：斗转星移', direction: '入门', kind: 'Python基础', pythonTask: 'teach',
        summary: '从画笔、角色和校园小任务开始，逐步学习 Python 基础。每课先看作品目标，跟老师分步编写并运行，再自己改造作品。', stages: baseStages,
    },
    {
        key: 'python-algorithm-practice', title: 'Python 算法训练', direction: '基础', kind: '算法训练', pythonTask: 'program',
        summary: '通过数字卡片、路线图和可视化搜索，学习枚举、递归、排序和查找；每个专题从一个能观察的任务开始。', stages: algorithmStages,
    },
    {
        key: 'python-data-geek', title: 'Python 进阶应用：数据极客', direction: '进阶', kind: 'Python基础',
        summary: '围绕故事任务组合函数、数据结构、字符串和算法；先看过程怎样变化，再用自己的例子完成挑战。', stages: geekStages,
    },
    {
        key: 'python-tech-light-2', title: 'Python 项目实践：科技之光 2.0', direction: '进阶', kind: '综合项目',
        summary: '围绕科技与生活主题制作 Python 小项目，边演示边处理数据，并把运行结果展示在画布上。', stages: lightStages,
    },
];

function topicFor(title: string): LessonTopic {
    if (/走进 ?Python世界/i.test(title)) return {
        name: '顺序执行与画笔动作',
        idea: '程序按顺序执行一条条指令。小海龟把前进、转向、写字等动作组合起来，就能在画布上完成一张欢迎卡。',
        concepts: ['顺序执行', '画笔位置', '前进与转向'],
        workedExample: '先移动画笔到标题位置，再写欢迎语，最后画一条装饰线。把两条指令交换位置，看看作品顺序如何改变。',
        task: '改写欢迎语，移动太阳的位置，再增加一种自己喜欢的装饰；每改一步都先猜，再运行查看。',
        code: 'import turtle as t\nt.penup()\nt.goto(-130, 50)\nt.write("你好，Python！")\nt.goto(-130, 25)\nt.pendown()\nt.forward(250)',
    };
    if (/初识变量/.test(title)) return {
        name: '变量与赋值',
        idea: '变量像贴着名字的小盒子。先给 side 赋值，再让房子的墙边使用它；重新赋值后，同一组绘图指令会画出不同大小。',
        concepts: ['变量名', '赋值', '重复使用变量'],
        workedExample: 'side = 70 表示把 70 放入 side 这个盒子；把 side 改成 100，再画一次，墙边就变长。',
        task: '改动 side 的数值并重新运行，比较房子大小；再说出画布中的哪几条边共用了这个变量。',
        code: 'side = 70\nprint(side)',
    };
    if (/变量的数据类型/.test(title)) return {
        name: '数据类型与显式转换',
        idea: 'input 读到的是字符串。先判断数据要参与什么操作，再把它转换为 int 或 float；文本标签保持为字符串，避免混合类型计算。',
        concepts: ['str、int、float', '类型转换', '输入校验'],
        workedExample: '输入 “3 2.5”：3 可转换为整数，2.5 可转换为小数；若把字符串 “3” 直接与 2 相加，会发生类型错误。',
        task: '读取商品数量和单价，分别转换为 int、float 后计算总价；再输入一组非法内容，给出明确提示。',
        code: 'raw_count = input("数量：")\nraw_price = input("单价：")\ncount = int(raw_count)\nprice = float(raw_price)\nprint(f"总价：{count * price:.2f} 元")',
    };
    if (/条件判断（一）/.test(title)) return {
        name: '单分支与双分支判断',
        idea: '把文字条件改写为 True 或 False 的表达式。一个条件用 if/else 覆盖两种结果，边界值要按题意决定是否包含。',
        concepts: ['比较运算符', 'if/else', '条件边界'],
        workedExample: '及格线是 60 分时，score=60 应判为及格，因此条件应写 score >= 60，而不是 score > 60。',
        task: '输入分数，输出“及格”或“继续练习”；分别测试 59、60、61，并解释等号放置的位置。',
        code: 'score = int(input("分数："))\nif score >= 60:\n    print("及格")\nelse:\n    print("继续练习")',
    };
    if (/条件判断（二）/.test(title)) return {
        name: '多分支与复合条件',
        idea: '多个分支按从特殊到一般的顺序排列；复合条件用 and/or 组合时，先写出每个子条件再检查优先级。',
        concepts: ['if/elif/else', 'and 与 or', '分支覆盖'],
        workedExample: '分数 90 及以上为优秀、60 到 89 为及格、低于 60 为未及格。先判断 >=90，再判断 >=60，避免高分被前面的宽条件截走。',
        task: '按成绩输出等级，并增加一个 0 到 100 的有效性检查；验证 0、59、60、89、90、100、101。',
        code: 'score = int(input("分数："))\nif not 0 <= score <= 100:\n    print("分数无效")\nelif score >= 90:\n    print("优秀")\nelif score >= 60:\n    print("及格")\nelse:\n    print("未及格")',
    };
    if (/循环结构（while进阶）/.test(title)) return {
        name: 'while 循环与哨兵值',
        idea: 'while 进阶常用于“输入数量未知、遇到停止标记才结束”的任务。先读取，再判断哨兵值，最后更新累计状态。',
        concepts: ['哨兵值', '循环不变量', '循环终止'],
        workedExample: '依次输入 4、7、q：累计值先变成 4，再变成 11；读到 q 时直接结束，不把 q 转成数字。',
        task: '反复读取整数并求和，输入 q 后输出总和与有效数字个数；检查一开始就输入 q 的情况。',
        code: 'total = 0\ncount = 0\nwhile True:\n    raw = input("整数（q 结束）：").strip()\n    if raw.lower() == "q":\n        break\n    total += int(raw)\n    count += 1\nprint(total, count)',
    };
    if (/循环结构（while）/.test(title)) return {
        name: 'while 循环基础',
        idea: 'while 在条件为真时重复执行。循环体必须更新条件依赖的变量，否则可能永远不结束。',
        concepts: ['循环条件', '状态更新', '终止条件'],
        workedExample: '从 3 开始每次减 1：3→2→1→0；当 n>0 不成立时停止，循环体一共执行 3 次。',
        task: '从用户输入的正整数开始倒数到 1 并输出；对 1、较大数和 0 分别说明程序应如何处理。',
        code: 'number = int(input("正整数："))\nwhile number > 0:\n    print(number)\n    number -= 1',
    };
    if (/循环结构（for循环）/.test(title)) return {
        name: 'for 循环与范围',
        idea: 'for 逐项访问序列或 range 产生的整数。range 的结束值不包含在序列中，循环次数应通过小例子核对。',
        concepts: ['for 与 range', '左闭右开', '累计变量'],
        workedExample: 'range(1, 5) 依次产生 1、2、3、4，共 4 个数；求 1 到 4 的和时，终点应写 5。',
        task: '输入 n，计算 1 到 n 的平方和；分别验证 n=1、n=3 和 n=0，避免范围多算或少算。',
        code: 'n = int(input("n："))\ntotal = 0\nfor number in range(1, n + 1):\n    total += number * number\nprint(total)',
    };
    if (/枚举算法（一）/.test(title)) return {
        name: '枚举与逐步验证',
        idea: '从最小规模开始逐个列出候选，检查每个候选是否满足条件。枚举范围要包含所有合法值，避免重复计数。',
        concepts: ['候选范围', '逐个检验', '计数器'],
        workedExample: '枚举 1 到 6 的骰子点数，满足“大于 4”的只有 5、6，因此答案数为 2。',
        task: '枚举 1 到 100 中能被 3 或 5 整除的整数，输出总和；注意同时被 3 和 5 整除的数只计算一次。',
        code: 'total = 0\nfor number in range(1, 101):\n    if number % 3 == 0 or number % 5 == 0:\n        total += number\nprint(total)',
    };
    if (/枚举算法（二）/.test(title)) return {
        name: '多重枚举与剪枝',
        idea: '多重枚举需要估计候选数量，并尽早用必要条件排除无效组合。利用对称性或已知范围缩小搜索，但要证明不会漏解。',
        concepts: ['嵌套枚举', '搜索空间', '必要条件剪枝'],
        workedExample: '两数之和为 10 的无序正整数对有 (1,9)、(2,8)、(3,7)、(4,6)、(5,5)；只枚举 b 从 a 开始可以避免镜像重复。',
        task: '列出 1 到 20 中所有两数之和为 20 的无序正整数对，随后添加“两个数互质”的条件并比较候选数量。',
        code: 'pairs = []\nfor a in range(1, 20):\n    for b in range(a, 20):\n        if a + b == 20:\n            pairs.append((a, b))\nprint(pairs)',
    };
    if (/递归函数（一）/.test(title)) return {
        name: '递归出口与调用展开',
        idea: '先定义规模最小的情况，再让每次调用把问题变小。把调用和返回过程分别写出来，确认每条路径最终都会到达出口。',
        concepts: ['递归出口', '调用栈', '返回值'],
        workedExample: 'sum_to(3)=3+sum_to(2)=3+2+sum_to(1)=3+2+1+sum_to(0)=6；sum_to(0)=0 是递归出口。',
        task: '递归计算 n 的阶乘，画出 n=4 的调用链；规定 0!=1，并拒绝负数输入。',
        code: 'def factorial(n):\n    if n == 0:\n        return 1\n    if n < 0:\n        raise ValueError("n 不能为负数")\n    return n * factorial(n - 1)\n\nprint(factorial(4))',
    };
    if (/递归函数（二）/.test(title)) return {
        name: '递归关系与记忆化',
        idea: '有些递归会重复计算同一个子问题。先画调用树找重复，再用字典缓存已算结果，或改用循环自底向上计算。',
        concepts: ['递推关系', '重复子问题', '记忆化'],
        workedExample: '斐波那契 F(5)=F(4)+F(3)，而 F(4) 又会调用 F(3)；不缓存时 F(3) 被重复计算。',
        task: '分别用朴素递归和记忆化计算斐波那契第 n 项，统计 n=10、20 时的调用次数并比较。',
        code: 'def fibonacci(n, cache=None):\n    if cache is None:\n        cache = {0: 0, 1: 1}\n    if n not in cache:\n        cache[n] = fibonacci(n - 1, cache) + fibonacci(n - 2, cache)\n    return cache[n]\n\nprint(fibonacci(20))',
    };
    if (/排序算法（一）/.test(title)) return {
        name: '冒泡排序与循环不变式',
        idea: '冒泡排序反复比较相邻元素，把较大的值逐步移到右侧。每轮结束后，末尾已固定的区间会扩大一格。',
        concepts: ['相邻比较', '交换', '已排序后缀'],
        workedExample: '对 [4,2,3] 做第一轮：4 与 2 交换得到 [2,4,3]，再交换 4 与 3 得到 [2,3,4]；最大值到达末尾。',
        task: '实现冒泡排序并统计比较次数；在已有序输入上增加“本轮没有交换就提前结束”的优化。',
        code: 'def bubble_sort(values):\n    for end in range(len(values) - 1, 0, -1):\n        changed = False\n        for i in range(end):\n            if values[i] > values[i + 1]:\n                values[i], values[i + 1] = values[i + 1], values[i]\n                changed = True\n        if not changed:\n            break\n    return values\n\nprint(bubble_sort([4, 2, 3]))',
    };
    if (/排序算法（二）/.test(title)) return {
        name: '插入排序与有序前缀',
        idea: '插入排序维护一个已经有序的前缀，每次取出下一个元素，向左移动较大的元素后插入合适位置。',
        concepts: ['有序前缀', '元素移动', '稳定排序'],
        workedExample: '对 [3,1,2]：先把 1 插到 3 前面成为 [1,3,2]，再把 2 插入 1 和 3 之间成为 [1,2,3]。',
        task: '实现插入排序，记录每轮有序前缀；用含相同分数和姓名的记录检查相等键的原始顺序是否保留。',
        code: 'def insertion_sort(values):\n    for i in range(1, len(values)):\n        current = values[i]\n        j = i - 1\n        while j >= 0 and values[j] > current:\n            values[j + 1] = values[j]\n            j -= 1\n        values[j + 1] = current\n    return values\n\nprint(insertion_sort([3, 1, 2]))',
    };
    if (/分治算法（一）/.test(title)) return {
        name: '分治：拆分与合并',
        idea: '把规模较大的问题拆成互不重叠的小问题，分别求解后合并答案。拆分必须缩小规模，合并必须覆盖原问题的所有部分。',
        concepts: ['分解子问题', '递归求解', '合并结果'],
        workedExample: '求 [2,7,1,5] 的和可拆成 [2,7] 与 [1,5]，分别得到 9 和 6，再合并为 15。',
        task: '用分治法求列表最大值：拆成左右两段分别求最大，再比较两个结果；测试单元素和奇数长度列表。',
        code: 'def divide_max(values):\n    if len(values) == 1:\n        return values[0]\n    middle = len(values) // 2\n    left_max = divide_max(values[:middle])\n    right_max = divide_max(values[middle:])\n    return max(left_max, right_max)\n\nprint(divide_max([2, 7, 1, 5]))',
    };
    if (/分治算法（二）/.test(title)) return {
        name: '分治：归并排序',
        idea: '归并排序先递归拆分到单元素序列，再将两个有序序列按较小元素依次合并，最终得到完整有序结果。',
        concepts: ['分半递归', '双指针', '线性合并'],
        workedExample: '[1,4] 与 [2,3] 合并时依次比较队首：取 1、2、3、4，结果为 [1,2,3,4]。',
        task: '实现归并排序并记录合并过程；统计长度 n 的列表在每一层需要扫描多少元素。',
        code: 'def merge(left, right):\n    result = []\n    i = j = 0\n    while i < len(left) and j < len(right):\n        if left[i] <= right[j]:\n            result.append(left[i])\n            i += 1\n        else:\n            result.append(right[j])\n            j += 1\n    return result + left[i:] + right[j:]\n\ndef merge_sort(values):\n    if len(values) <= 1:\n        return values\n    middle = len(values) // 2\n    return merge(merge_sort(values[:middle]), merge_sort(values[middle:]))\n\nprint(merge_sort([4, 1, 3, 2]))',
    };
    if (/类与对象（一）/.test(title)) return {
        name: '类、属性与实例',
        idea: '类描述一类对象共同拥有的数据和行为；创建实例时初始化属性，后续可通过点号读取和更新实例状态。',
        concepts: ['类与实例', '__init__', '实例属性'],
        workedExample: '创建 Student("小林", 90) 后，name 属性是“小林”，score 属性是 90；另一个实例的分数变化不会自动影响它。',
        task: '定义 Student 类保存姓名和分数，并增加一个返回及格状态的方法；创建两个实例验证数据互相独立。',
        code: 'class Student:\n    def __init__(self, name, score):\n        self.name = name\n        self.score = score\n\n    def passed(self):\n        return self.score >= 60\n\nstudent = Student("小林", 90)\nprint(student.name, student.passed())',
    };
    if (/类与对象（二）/.test(title)) return {
        name: '对象方法与状态约束',
        idea: '实例方法通过 self 访问当前对象，并应维护对象的有效状态。把更新规则封装起来，减少外部代码直接写入错误值。',
        concepts: ['实例方法', '状态封装', '不变式'],
        workedExample: '账户余额为 20 元时取款 30 元应失败，余额仍为 20；取款 8 元成功后余额变成 12。',
        task: '实现一个不允许透支的账户类，支持存款、取款和查询余额；验证负数存款与超额取款。',
        code: 'class Account:\n    def __init__(self, balance=0):\n        self.balance = balance\n\n    def deposit(self, amount):\n        if amount > 0:\n            self.balance += amount\n\n    def withdraw(self, amount):\n        if 0 < amount <= self.balance:\n            self.balance -= amount\n            return True\n        return False\n\naccount = Account(20)\nprint(account.withdraw(30), account.balance)\nprint(account.withdraw(8), account.balance)',
    };
    if (/山洞探险/.test(title)) return {
        name: '状态图与路线搜索',
        idea: '把洞穴房间看成图上的节点，通道看成边。先记录当前房间与已访问地点，再根据地图选择下一步，避免在环路中无限重复。',
        concepts: ['图的表示', '访问标记', '可达性'],
        workedExample: '通道 A-B、A-C、B-D 表示从 A 可以到 B 或 C，从 B 可继续到 D；从 A 出发可到达 A、B、C、D。',
        task: '用字典表示洞穴通道，输入起点后找出所有可达房间；加入一条回边，确认访问集合可以阻止重复搜索。',
        code: 'caves = {"A": ["B", "C"], "B": ["A", "D"], "C": ["A"], "D": ["B"]}\nseen = set()\nstack = ["A"]\nwhile stack:\n    room = stack.pop()\n    if room not in seen:\n        seen.add(room)\n        stack.extend(caves[room])\nprint(sorted(seen))',
    };
    if (/辉煌旅程/.test(title)) return {
        name: '综合项目：规划旅程',
        idea: '把旅程规划拆成地点、花费、交通时间与预算约束。先用列表和字典保存数据，再计算总花费并说明超预算的原因。',
        concepts: ['结构化记录', '汇总与筛选', '预算约束'],
        workedExample: '两段行程分别花费 80 元和 120 元，交通时间为 30 分钟和 50 分钟；预算 180 元时总花费 200 元，需要删除或替换一段。',
        task: '设计三站旅程数据，输出路线、总花费和总时长；提供至少两种路线，并根据预算选择可行方案。',
        code: 'stops = [("博物馆", 80, 30), ("公园", 20, 15), ("科技馆", 120, 50)]\nbudget = 180\nspent = sum(cost for _, cost, _ in stops)\nminutes = sum(duration for _, _, duration in stops)\nprint([name for name, _, _ in stops])\nprint("费用", spent, "时间", minutes, "可行", spent <= budget)',
    };
    if (/数学算法（一）/.test(title)) return {
        name: '最大公约数与最小公倍数',
        idea: '欧几里得算法用 gcd(a,b)=gcd(b,a%b) 缩小问题。最小公倍数可由 a×b/gcd(a,b) 得出；先约分再相乘能降低中间数值。',
        concepts: ['最大公约数', '辗转相除', '最小公倍数'],
        workedExample: 'gcd(48,18)：48%18=12，18%12=6，12%6=0，所以最大公约数是 6；最小公倍数为 48×18÷6=144。',
        task: '实现 gcd 和 lcm 两个函数；测试一数整除另一数、两个相等数和其中一个数为 0 的情况。',
        code: 'def gcd(a, b):\n    while b:\n        a, b = b, a % b\n    return a\n\ndef lcm(a, b):\n    if a == 0 or b == 0:\n        return 0\n    return abs(a // gcd(a, b) * b)\n\nprint(gcd(48, 18), lcm(48, 18))',
    };
    if (/排序算法（上）/.test(title)) return {
        name: '归并排序与分治',
        idea: '将序列分为左右两半，分别排好序，再用双指针按较小值合并。合并时每个元素只进结果一次。',
        concepts: ['分治', '双指针', '合并有序序列'],
        workedExample: '合并 [1,4,7] 和 [2,3,8]：依次取 1、2、3、4、7、8，得到 [1,2,3,4,7,8]。',
        task: '实现归并排序并打印左右两半和合并结果；用空序列、重复值和奇数长度数据验证边界。',
        code: 'def merge(left, right):\n    result = []\n    i = j = 0\n    while i < len(left) and j < len(right):\n        if left[i] <= right[j]:\n            result.append(left[i])\n            i += 1\n        else:\n            result.append(right[j])\n            j += 1\n    return result + left[i:] + right[j:]\n\nprint(merge([1, 4, 7], [2, 3, 8]))',
    };
    if (/排序算法（下）/.test(title)) return {
        name: '快速排序与分区',
        idea: '选择基准值，将较小、相等和较大的元素分开，再递归处理两侧。保存相等区域可以正确处理重复值。',
        concepts: ['基准值', '分区', '重复元素'],
        workedExample: '对 [5,2,5,1] 以 2 为基准，分成 [1]、[2]、[5,5]；只递归左右两组，避免重复值造成遗漏。',
        task: '用列表推导实现快速排序，记录每层基准和分区结果；分析选择首元素作基准时，逆序输入会发生什么。',
        code: 'def quick_sort(values):\n    if len(values) <= 1:\n        return values\n    pivot = values[len(values) // 2]\n    left = [value for value in values if value < pivot]\n    same = [value for value in values if value == pivot]\n    right = [value for value in values if value > pivot]\n    return quick_sort(left) + same + quick_sort(right)\n\nprint(quick_sort([5, 2, 5, 1]))',
    };
    if (/查找算法/.test(title)) return {
        name: '线性查找与哨兵结果',
        idea: '线性查找从头到尾逐项比较，找到后立即返回位置；遍历结束仍未匹配时返回 -1，避免把位置 0 误当成未找到。',
        concepts: ['逐项比较', '下标', '未找到标记'],
        workedExample: '在 [8,3,9,4] 查找 9，先比较 8、3，再在下标 2 找到；查找 7 则走完整个列表并返回 -1。',
        task: '实现线性查找并返回第一次出现的位置；测试重复值、空列表和目标不存在的情况。',
        code: 'def linear_search(values, target):\n    for index, value in enumerate(values):\n        if value == target:\n            return index\n    return -1\n\nprint(linear_search([8, 3, 9, 4], 9))\nprint(linear_search([8, 3, 9, 4], 7))',
    };
    if (/数据查找/.test(title)) return {
        name: '二分查找与区间收缩',
        idea: '数据已排序时，可以比较中间元素并排除一半区间。每轮都让 left 或 right 越过 middle，确保区间严格缩小。',
        concepts: ['有序前提', '中间位置', '左右边界更新'],
        workedExample: '在 [2,5,8,12,16] 查找 12：中间值 8，保留右半；再比较 12，找到下标 3。',
        task: '实现二分查找并统计比较次数；使用 1、2、5 个元素和不存在的目标检查循环结束条件。',
        code: 'def binary_search(values, target):\n    left, right = 0, len(values) - 1\n    while left <= right:\n        middle = (left + right) // 2\n        if values[middle] == target:\n            return middle\n        if values[middle] < target:\n            left = middle + 1\n        else:\n            right = middle - 1\n    return -1\n\nprint(binary_search([2, 5, 8, 12, 16], 12))',
    };
    if (/递归函数$/.test(title)) return {
        name: '递归函数与返回链',
        idea: '递归函数先到达出口，再沿调用链返回结果。除了说明递归如何深入，还要说明结果如何一层层组合。',
        concepts: ['递归出口', '调用与返回', '组合结果'],
        workedExample: 'factorial(4)=4×factorial(3)=4×3×factorial(2)=4×3×2×factorial(1)=24。',
        task: '实现递归阶乘并画出 n=4 的调用链；再用循环实现同一功能，比较两种写法的状态。',
        code: 'def factorial(n):\n    if n <= 1:\n        return 1\n    return n * factorial(n - 1)\n\nprint(factorial(4))',
    };
    if (/字典$/.test(title)) return {
        name: '字典与频次统计',
        idea: '字典用键关联值。统计频次时先给缺失键一个初始值，再逐次增加；访问可能缺失的键时用 get 提供默认值。',
        concepts: ['键值对', 'get 默认值', '频次更新'],
        workedExample: '读取 banana：b、a、n 的计数最终分别为 1、3、2；每个字符第一次出现时从 0 开始累计。',
        task: '统计一行文本中每个单词出现次数，按次数从多到少输出；相同次数时按单词顺序排列。',
        code: 'text = "banana"\ncounts = {}\nfor char in text:\n    counts[char] = counts.get(char, 0) + 1\nfor char in sorted(counts):\n    print(char, counts[char])',
    };
    if (/文件操作/.test(title)) return {
        name: '文本文件读写',
        idea: '用 with 打开文件可在代码块结束时自动关闭。读取时逐行清理换行符，写入时明确编码和模式，避免覆盖原文件。',
        concepts: ['with', 'UTF-8 编码', '读取与写入模式'],
        workedExample: 'scores.txt 的三行分别为 80、90、70：读取后平均分是 80；结果写入新文件 result.txt，不改动源文件。',
        task: '读取 UTF-8 成绩文件，跳过空行和非法数据，计算人数与平均分并写到 summary.txt；说明空文件的处理方式。',
        code: 'scores = []\nwith open("scores.txt", encoding="utf-8") as source:\n    for line in source:\n        raw = line.strip()\n        if raw.isdigit():\n            scores.append(int(raw))\naverage = sum(scores) / len(scores) if scores else 0\nwith open("summary.txt", "w", encoding="utf-8") as result:\n    result.write(f"有效人数：{len(scores)}\\n平均分：{average:.1f}\\n")',
    };
    if (/走进Python世界/.test(title)) return {
        name: '程序运行与输入输出',
        idea: '程序按从上到下的顺序执行。print 负责输出，input 读取的一行先是字符串；计算之前要根据数据含义转换类型。',
        concepts: ['语句顺序', '输入与输出', '字符串到整数的转换'],
        workedExample: '输入半径 3：先把文本“3”转换为整数，再计算直径 2×3=6，最后输出“直径是 6”。输入、计算、输出是一个完整的小程序流程。',
        task: '制作一张两行的自我介绍卡：读取姓名和年级，再格式化输出。试着输入带空格的姓名，观察 input 的读取结果。',
        code: 'name = input("姓名：")\ngrade = input("年级：")\nprint("我叫" + name + "，现在读" + grade + "年级。")',
    };
    if (/初识变量/.test(title)) return {
        name: '变量与赋值',
        idea: '变量名指向一个当前值。赋值语句先计算右侧表达式，再把结果放到左侧变量中；同名变量再次赋值会覆盖旧值。',
        concepts: ['变量名', '赋值顺序', '表达式求值'],
        workedExample: '依次执行 score = 80、score = score + 5 后，第二次赋值先读取旧值 80，再把 85 写回 score。等号在这里表示赋值，不是数学等式。',
        task: '读取商品原价和优惠金额，计算实付价格；再交换两个变量的值，并记录每一步变量内容。',
        code: 'price = 36\ndiscount = 8\npay = price - discount\nprint("实付：", pay)',
    };
    if (/维吉尼亚/.test(title)) return {
        name: '维吉尼亚密码',
        idea: '维吉尼亚密码让密钥字符循环对应明文字符，每个位置的位移不同。先统一大小写和密钥规则，再处理字母映射与回绕。',
        concepts: ['循环密钥', '字符编码', '模 26 回绕'],
        workedExample: '以明文 abc、密钥 bc 为例，密钥循环成 bcb，对应位移 1、2、1；逐位加密后得到 bdc。解密时使用相反方向的位移。',
        task: '实现只处理小写英文字母的加密和解密函数。用密钥 key 加密 code，再解密回 code；另测长度为 1 的密钥。',
        code: 'def vigenere(text, key, decrypt=False):\n    result = []\n    for i, ch in enumerate(text):\n        shift = ord(key[i % len(key)]) - ord("a")\n        if decrypt:\n            shift = -shift\n        value = (ord(ch) - ord("a") + shift) % 26\n        result.append(chr(value + ord("a")))\n    return "".join(result)\n\nsecret = vigenere("code", "key")\nprint(secret, vigenere(secret, "key", True))',
    };
    if (/凯撒密码/.test(title)) return {
        name: '凯撒密码',
        idea: '把每个英文字母映射到字母表中固定偏移的位置。用取模处理 z 到 a 的回绕，并保留标点和空格。',
        concepts: ['字符与整数编码', '偏移量', '模运算回绕'],
        workedExample: '偏移量为 3 时，a→d、x→a、z→c。先把字母换成 0 到 25 的编号，加上偏移后对 26 取模，再换回字符。',
        task: '补全大小写都可处理的凯撒加密函数；测试偏移量 0、1、25，以及含空格和标点的句子。',
        code: 'def caesar(text, shift):\n    result = []\n    for ch in text:\n        if "a" <= ch <= "z":\n            base = ord("a")\n        elif "A" <= ch <= "Z":\n            base = ord("A")\n        else:\n            result.append(ch)\n            continue\n        result.append(chr((ord(ch) - base + shift) % 26 + base))\n    return "".join(result)\n\nprint(caesar("xyz!", 3))',
    };
    if (/字符串的格式化输出/.test(title)) return {
        name: '格式化输出',
        idea: 'f-string 把变量或表达式放进花括号。格式说明符可以控制小数位数、对齐和宽度，输出之前先确认单位与精度。',
        concepts: ['f-string', '表达式插值', '小数精度'],
        workedExample: '单价 2.5 元、数量 3 件时，总价是 7.5；格式 {total:.2f} 会显示为 7.50，适合金额输出。',
        task: '读取商品名、单价和数量，打印一张小票：商品名左对齐，金额保留两位小数，并显示总价。',
        code: 'name = input("商品：")\nprice = float(input("单价："))\ncount = int(input("数量："))\ntotal = price * count\nprint(f"{name:<10} {count:>3} 件  合计 {total:.2f} 元")',
    };
    if (/^字符串$/.test(title)) return {
        name: '字符串基础',
        idea: '字符串保存文本，支持拼接、长度计算、下标访问和切片。下标从 0 开始，切片的右端点不包含在结果中。',
        concepts: ['字符下标', '字符串拼接', '切片边界'],
        workedExample: 'word = "Python" 中，word[0] 是 P，word[-1] 是 n，word[1:4] 是 yth；len(word) 为 6。',
        task: '读取一个英文单词，输出首字母、末字母、长度和反转后的文本；先验证空字符串需要怎样处理。',
        code: 'word = input("英文单词：")\nif word:\n    print(word[0], word[-1])\n    print("长度：", len(word))\n    print("反转：", word[::-1])',
    };
    if (/Python实战（一）/.test(title)) return {
        name: '第一个计算小程序',
        idea: '把文字题拆成输入变量、计算表达式和格式化输出。先写出手算公式，再翻译成 Python，避免边写代码边猜公式。',
        concepts: ['输入处理输出', '整数与小数', '公式转代码'],
        workedExample: '矩形长 8、宽 3：面积 = 8×3 = 24，周长 = 2×(8+3) = 22。两个结果要分别存入变量，避免重复计算。',
        task: '输入长方形的长和宽，输出面积与周长；再用正方形验证两个公式在长宽相等时的结果。',
        code: 'length = float(input("长："))\nwidth = float(input("宽："))\narea = length * width\nperimeter = 2 * (length + width)\nprint(f"面积 {area:.2f}，周长 {perimeter:.2f}")',
    };
    if (/Python实战（二）/.test(title)) return {
        name: '列表与循环综合',
        idea: '把一组数据存进列表，用循环逐项累计或筛选。累计变量要在循环前初始化，循环内每次只处理当前元素。',
        concepts: ['列表遍历', '累计器', '条件筛选'],
        workedExample: '分数 [80, 92, 75] 的总分依次变成 80、172、247；只统计大于等于 80 的人数，结果为 2。',
        task: '读取 n 个整数，输出总和、平均值和偶数个数；分别测试 n=1、全为奇数和包含负数的情况。',
        code: 'values = [80, 92, 75]\ntotal = 0\neven_count = 0\nfor value in values:\n    total += value\n    if value % 2 == 0:\n        even_count += 1\nprint(total, total / len(values), even_count)',
    };
    if (/Python实战（三）/.test(title)) return {
        name: '字典与异常综合',
        idea: '字典把科目映射到分数。读取文本数据时逐行解析，遇到格式异常要指出哪一行无效，而不是让整个程序无提示地退出。',
        concepts: ['键值映射', '频次与汇总', '异常处理'],
        workedExample: '记录 math 90、python 96 时，字典分别保存两个键。总分 186，科目数 2，平均分 93。',
        task: '从多行“科目 分数”文本建立字典，计算平均分并找出最高分科目；测试空行和非数字分数。',
        code: 'records = ["math 90", "python 96"]\nscores = {}\nfor line in records:\n    subject, raw_score = line.split()\n    scores[subject] = int(raw_score)\naverage = sum(scores.values()) / len(scores)\nbest = max(scores, key=scores.get)\nprint(f"平均分 {average:.1f}，最高分科目 {best}")',
    };
    if (/Python实战（四）/.test(title)) return {
        name: '函数组织小项目',
        idea: '将输入、计算和显示拆成不同函数。函数通过参数接收数据，以返回值交还结果，主流程负责串起步骤。',
        concepts: ['函数参数', '返回值', '模块化组织'],
        workedExample: 'total([12, 8]) 返回 20；discount(20, 0.1) 返回 18。主流程组合两个函数，测试时也能分别检查每个函数。',
        task: '编写购物结算程序：一个函数计算总价，一个函数应用折扣，一个函数打印小票；用无折扣和满减两组数据验证。',
        code: 'def subtotal(prices):\n    return sum(prices)\n\ndef after_discount(amount, rate):\n    return amount * (1 - rate)\n\namount = subtotal([12, 8])\nprint(f"应付 {after_discount(amount, 0.1):.2f}")',
    };
    if (/Python实战（五）/.test(title)) return {
        name: '文件与对象综合项目',
        idea: '把每条数据解析成对象或字典，再完成统计并保存结果。使用 with 自动关闭文件，并显式指定 UTF-8 编码。',
        concepts: ['文件读写', '记录结构', '数据校验'],
        workedExample: '文件中每行是“姓名,分数”。读取后将分数转为整数，过滤无效行，再计算平均分；输出文件中保存统计结果和有效记录数。',
        task: '处理成绩文本文件，统计有效人数、平均分和最高分；发现格式错误时记录行号，并将汇总写入 result.txt。',
        code: 'scores = []\nwith open("scores.txt", encoding="utf-8") as file:\n    for line in file:\n        parts = line.strip().split(",")\n        if len(parts) == 2 and parts[1].isdigit():\n            scores.append(int(parts[1]))\n\naverage = sum(scores) / len(scores) if scores else 0\nwith open("result.txt", "w", encoding="utf-8") as file:\n    file.write(f"人数：{len(scores)}\\n平均分：{average:.1f}\\n")',
    };
    if (/循环结构（循环嵌套）/.test(title)) return {
        name: '循环嵌套与二维遍历',
        idea: '外层循环控制行，内层循环控制列。每次进入新的一行前要重置本行变量；先画出小规模循环表格，再写输出。',
        concepts: ['内外层循环', '行列坐标', '循环次数乘积'],
        workedExample: '两层循环分别取 i=1..2、j=1..3，会访问 (1,1)、(1,2)、(1,3)、(2,1)、(2,2)、(2,3)，共 2×3=6 次。',
        task: '打印 1 到 9 的乘法表；再只输出乘数不大于被乘数的部分，检查每行的起止范围。',
        code: 'for i in range(1, 10):\n    row = []\n    for j in range(1, i + 1):\n        row.append(f"{j}×{i}={i * j}")\n    print("  ".join(row))',
    };
    if (/初识列表/.test(title)) return {
        name: '列表的创建与访问',
        idea: '列表按顺序保存多个值。可以用下标读取或修改元素，用 append 添加元素；索引必须落在 0 到 len(list)-1 范围内。',
        concepts: ['有序序列', '下标访问', '添加和修改'],
        workedExample: 'scores = [80, 90, 75] 中 scores[1] 是 90；执行 scores.append(88) 后长度变成 4。',
        task: '维护一个待办列表：添加三项，完成一项后删除它，最后按顺序打印剩余事项；注意空列表不能取下标 0。',
        code: 'tasks = ["读题", "写代码", "检查"]\nprint("下一项：", tasks[0])\ntasks.append("提交")\ntasks.pop(0)\nprint(tasks)',
    };
    if (/列表进阶/.test(title)) return {
        name: '列表筛选与切片',
        idea: '遍历列表时可以按条件建立新列表。删除多个满足条件的元素时，优先生成新列表，避免边遍历边删除导致索引跳过。',
        concepts: ['切片', '列表推导式', '安全筛选'],
        workedExample: '从 [3, 8, 5, 10] 筛选偶数：逐项检查后得到 [8, 10]。原列表保持不变，便于比较筛选前后的数据。',
        task: '给定一组成绩，生成及格名单和不及格名单，并按从高到低排序；分别处理空列表与刚好 60 分。',
        code: 'scores = [58, 80, 60, 92, 47]\npassed = sorted([s for s in scores if s >= 60], reverse=True)\nfailed = [s for s in scores if s < 60]\nprint("及格：", passed)\nprint("未及格：", failed)',
    };
    if (/共有操作及异常/.test(title)) return {
        name: '容器共有操作与异常',
        idea: '长度、成员判断和遍历是多种容器都支持的常见操作。异常处理应针对可预期错误，并给出可执行的修正提示。',
        concepts: ['len 与 in', '容器遍历', 'try/except'],
        workedExample: '判断 "python" 是否在课程列表中用 in；把输入转换为整数时可能遇到 ValueError，应提示重新输入，而不是忽略错误。',
        task: '读取若干输入数字，跳过空行，对非法内容提示行号，输出合法数的数量、总和和平均值。',
        code: 'raw_values = ["12", "", "x", "8"]\nvalues = []\nfor line_no, raw in enumerate(raw_values, 1):\n    try:\n        values.append(int(raw))\n    except ValueError:\n        print(f"第 {line_no} 行不是整数")\nprint(len(values), sum(values))',
    };
    if (/综合测评/.test(title)) return {
        name: '综合程序设计',
        idea: '综合题先定义输入格式、结果和边界，再选择合适的数据结构。完成主流程后用最小、正常、边界三类样例检查。',
        concepts: ['需求拆解', '容器选择', '边界测试'],
        workedExample: '统计 [72, 90, 90]：人数 3、总分 252、平均 84、最高分人数 2。先算基本统计，再单独处理并列最高分。',
        task: '编写成绩统计程序，输出平均分、最高分及其人数、及格人数；补测只有一条成绩和所有分数相同的情况。',
        code: 'scores = [72, 90, 90]\nbest = max(scores)\nprint("平均分：", sum(scores) / len(scores))\nprint("最高分及人数：", best, scores.count(best))\nprint("及格人数：", sum(score >= 60 for score in scores))',
    };
    if (/函数基础/.test(title)) return {
        name: '函数定义与调用',
        idea: '用 def 定义函数，用参数接收输入，用 return 返回计算结果。调用函数时传入的实参会对应到形参。',
        concepts: ['def', '形参与实参', 'return'],
        workedExample: 'area(4, 3) 把 4、3 传给 length、width，函数返回 12；调用方可以把返回值继续用于输出或计算。',
        task: '编写温度转换函数和奇偶判断函数；分别测试常见值与 0，说明打印结果和 return 的区别。',
        code: 'def celsius_to_fahrenheit(celsius):\n    return celsius * 9 / 5 + 32\n\ndef is_even(number):\n    return number % 2 == 0\n\nprint(celsius_to_fahrenheit(20))\nprint(is_even(0))',
    };
    if (/函数进阶/.test(title)) return {
        name: '函数拆分与默认参数',
        idea: '把重复计算抽成职责清楚的小函数。默认参数适合可选配置，但可变列表不应直接作为默认值。',
        concepts: ['单一职责', '默认参数', '局部变量'],
        workedExample: 'format_score(87) 使用默认等级线 60；format_score(55, 70) 将门槛改成 70。改变参数不应影响其他次调用。',
        task: '写一个函数，接收成绩列表与可选及格线，返回及格人数和平均分；测试自定义及格线。',
        code: 'def summarize(scores, pass_line=60):\n    passed = [score for score in scores if score >= pass_line]\n    average = sum(scores) / len(scores) if scores else 0\n    return len(passed), average\n\nprint(summarize([55, 70, 88]))\nprint(summarize([55, 70, 88], 70))',
    };
    if (/函数高级|函数精讲/.test(title)) return {
        name: '函数抽象与组合',
        idea: '函数可以组合成处理流水线。每个函数只完成一件事，参数和返回值构成模块之间清楚的接口。',
        concepts: ['函数组合', '纯计算', '接口设计'],
        workedExample: '先用 normalize 清理文本，再用 count_words 统计词数。两个函数可以单独测试，也可在 main 中组合调用。',
        task: '把一段文本统计拆成清理、计数和展示三个函数；明确空文本的返回值，并给每个函数写一组小样例。',
        code: 'def normalize(text):\n    return text.strip().lower()\n\ndef count_chars(text):\n    return len(normalize(text))\n\nprint(count_chars("  Python  "))',
    };
    if (/模块使用（上）/.test(title)) return {
        name: '自定义模块',
        idea: '把可复用函数放进 .py 文件，其他程序用 import 调用。用主程序入口保护测试代码，避免导入时立即执行。',
        concepts: ['模块文件', 'import', '__name__'],
        workedExample: 'geometry.py 提供 rectangle_area；main.py 导入后传入长 8、宽 3，得到 24。函数实现与用户输入分别放在不同文件。',
        task: '设计一个 geometry 模块，提供矩形面积和圆面积函数；编写主文件调用两者并打印结果。',
        code: 'import math\n\ndef circle_area(radius):\n    return math.pi * radius * radius\n\nif __name__ == "__main__":\n    print(f"{circle_area(2):.2f}")',
    };
    if (/模块使用（下）/.test(title)) return {
        name: '标准库与模块复用',
        idea: '标准库提供经过维护的通用功能。先查清函数参数与返回值，再选择模块；随机、数学和日期工具各自解决不同问题。',
        concepts: ['标准库', '模块别名', '文档查阅'],
        workedExample: 'math.gcd(24, 18) 返回 6；random.randint(1, 6) 产生闭区间内的整数。随机结果应通过多次运行观察，而不是当作固定答案。',
        task: '用 math 计算两个数的最大公约数，用 random 模拟掷骰子 100 次并统计各点数出现次数。',
        code: 'import math\nimport random\n\nprint("最大公约数：", math.gcd(24, 18))\ncounts = {point: 0 for point in range(1, 7)}\nfor _ in range(100):\n    counts[random.randint(1, 6)] += 1\nprint(counts)',
    };
    if (/求和难题/.test(title)) return {
        name: '累加与数学规律',
        idea: '先用循环求和建立可靠基线，再观察数列规律是否能化成公式。公式更快，但必须证明边界和项数没有偏差。',
        concepts: ['累加器', '等差数列', '循环与公式比较'],
        workedExample: '1+2+3+4+5 可以按循环累加得到 15，也可用 n(n+1)/2=5×6/2=15；n=0 时结果应为 0。',
        task: '求 1 到 n 中所有 3 的倍数之和；同时写循环版和公式推导版，比较两者对 n=0 的处理。',
        code: 'n = int(input("n："))\ntotal = 0\nfor number in range(3, n + 1, 3):\n    total += number\nprint(total)',
    };
    if (/时间管理/.test(title)) return {
        name: '时间换算与边界',
        idea: '把时间统一转换成分钟或秒进行计算，最后再拆回小时和分钟。整除得到单位数，取余得到剩余部分。',
        concepts: ['单位统一', '整除与取余', '跨小时边界'],
        workedExample: '135 分钟：135//60=2 小时，135%60=15 分钟。若起始时间是 23:30，再加 90 分钟要正确跨过午夜。',
        task: '输入开始时刻和持续分钟数，输出结束时刻；测试持续时间为 0、恰好 60 和跨午夜的情况。',
        code: 'start_hour, start_minute = 23, 30\nduration = 90\nend = (start_hour * 60 + start_minute + duration) % (24 * 60)\nprint(f"{end // 60:02d}:{end % 60:02d}")',
    };
    if (/生日奥秘/.test(title)) return {
        name: '日期条件与闰年',
        idea: '日期题先把自然语言条件拆成可判断的规则。闰年需同时检查 400 年整除，或 4 年整除但不被 100 整除。',
        concepts: ['逻辑组合', '闰年规则', '边界年份'],
        workedExample: '2000 能被 400 整除，是闰年；1900 能被 100 整除但不能被 400 整除，不是闰年；2024 能被 4 整除且不被 100 整除。',
        task: '读取年份，判断是否为闰年并输出二月天数；测试 2000、1900、2024、2023。',
        code: 'year = int(input("年份："))\nleap = year % 400 == 0 or (year % 4 == 0 and year % 100 != 0)\nprint("闰年" if leap else "平年")\nprint(29 if leap else 28)',
    };
    if (/多维测试/.test(title)) return {
        name: '二维数据与行列遍历',
        idea: '二维列表用外层表示行、内层表示列。计算每行和每列时要分清循环变量，并确保矩阵形状一致。',
        concepts: ['二维列表', '行列下标', '嵌套循环'],
        workedExample: '矩阵 [[1,2],[3,4]] 的主对角线和为 1+4=5；第 0 行的和为 3，第 1 列的和为 6。',
        task: '读取一个 3×3 矩阵，输出每行总和、每列总和和主对角线和；用全 0 矩阵检查程序。',
        code: 'matrix = [[1, 2], [3, 4]]\nfor row in matrix:\n    print("行和：", sum(row))\nfor col in range(len(matrix[0])):\n    print("列和：", sum(row[col] for row in matrix))',
    };
    if (/借贷陷阱/.test(title)) return {
        name: '分期与利息模拟',
        idea: '金融计算先明确利率周期、计息方式和舍入规则。简单利息与复利公式不同，逐月模拟有助于发现误把年利率当月利率的问题。',
        concepts: ['百分比', '简单利息与复利', '循环模拟'],
        workedExample: '本金 1000 元，年利率 12%，按月复利时月利率是 1%。一个月后余额为 1000×1.01=1010 元，不是加 12%。',
        task: '输入本金、年利率和月数，逐月计算复利余额；对照一次性按年计算的结果，并解释差异来源。',
        code: 'principal = 1000.0\nannual_rate = 0.12\nmonths = 12\nbalance = principal\nfor _ in range(months):\n    balance *= 1 + annual_rate / 12\nprint(f"{balance:.2f}")',
    };
    if (/金融管家/.test(title)) return {
        name: '账单统计与字典',
        idea: '用字典按类别汇总支出，用列表保留逐笔记录。输出前检查金额单位和空类别，避免统计总额时漏掉数据。',
        concepts: ['分类汇总', '字典更新', '金额格式化'],
        workedExample: '餐饮 18、交通 4、餐饮 12 汇总后，餐饮为 30、交通为 4，总支出 34。',
        task: '读取多笔“类别 金额”记录，按类别输出总额、总支出和最高支出类别；添加一种新的类别测试字典更新。',
        code: 'records = [("餐饮", 18), ("交通", 4), ("餐饮", 12)]\ntotals = {}\nfor category, amount in records:\n    totals[category] = totals.get(category, 0) + amount\nprint(totals, sum(totals.values()))',
    };
    if (/数字奥秘（入门）/.test(title)) return {
        name: '数位拆分',
        idea: '十进制数的个位可用对 10 取余得到，去掉个位可用整除 10。不断重复即可逐位处理整数。',
        concepts: ['取余', '整除', '数位循环'],
        workedExample: '数字 407：个位 7，去掉个位后为 40；再取出 0，最后取出 4。各位数字和为 11。',
        task: '输入非负整数，计算位数与各位数字之和；测试 0、末尾有 0 和多位数。',
        code: 'number = int(input("非负整数："))\nvalue = number\ndigit_sum = 0\ndigits = 1 if value == 0 else 0\nwhile value > 0:\n    digit_sum += value % 10\n    digits += 1\n    value //= 10\nprint(digits, digit_sum)',
    };
    if (/数字奥秘（进阶）/.test(title)) return {
        name: '数位反转与回文',
        idea: '从低位取出数字并追加到新数末尾，可反转整数。比较原数与反转数能判断回文，但要考虑前导零会被数值表示丢弃。',
        concepts: ['整数反转', '位权', '回文判断'],
        workedExample: '反转 120：依次取出 0、2、1，构造结果 0→2→21；整数结果是 21，所以数值反转不保留前导零。',
        task: '判断一个正整数是否为回文数；另外实现文本反转版，比较 12021 与 120。',
        code: 'number = int(input("正整数："))\noriginal = number\nreversed_number = 0\nwhile number > 0:\n    reversed_number = reversed_number * 10 + number % 10\n    number //= 10\nprint(original == reversed_number)',
    };
    if (/数字奥秘（精通）/.test(title)) return {
        name: '数字规律与枚举',
        idea: '把数字按位拆解后可以检验特殊性质。枚举时先限定范围，再用数位函数过滤，最后检查候选数是否遗漏边界。',
        concepts: ['数位函数', '枚举与过滤', '候选验证'],
        workedExample: '153 的各位立方和为 1³+5³+3³=153，因此满足水仙花数条件。需要限定三位数范围，避免把其他位数混进来。',
        task: '找出所有三位水仙花数；输出每个数的数位计算过程，并用 100、999 检查范围边界。',
        code: 'for number in range(100, 1000):\n    a = number // 100\n    b = number // 10 % 10\n    c = number % 10\n    if a ** 3 + b ** 3 + c ** 3 == number:\n        print(number)',
    };
    if (/概率陷阱（入门）/.test(title)) return {
        name: '概率与频率',
        idea: '理论概率描述长期比例，实验频率是有限次试验的观测值。小样本波动较大，不应把一次实验结果当成保证。',
        concepts: ['样本空间', '理论概率', '实验频率'],
        workedExample: '公平硬币正面理论概率为 1/2。抛 4 次出现 3 次正面，实验频率是 3/4，但并不说明硬币变成了 75% 概率。',
        task: '用随机数模拟掷硬币 100、1000、10000 次，记录正面比例，比较样本数增加后的波动。',
        code: 'import random\nfor trials in (100, 1000, 10000):\n    heads = sum(random.randint(0, 1) for _ in range(trials))\n    print(trials, heads / trials)',
    };
    if (/概率陷阱（进阶）/.test(title)) return {
        name: '独立事件与模拟',
        idea: '独立事件连续发生时要把各自概率相乘。模拟可以估计结果，但要先定义成功条件，并区分“至少一次”和“恰好一次”。',
        concepts: ['独立事件', '概率乘法', '至少一次'],
        workedExample: '连续掷两枚公平硬币都正面的概率为 1/2×1/2=1/4；至少有一枚正面则为 1−1/4=3/4。',
        task: '计算并模拟抛 3 枚硬币至少出现一次正面的比例；把代码改成统计恰好一次正面，比较两个条件。',
        code: 'import random\ntrials = 10000\nsuccess = 0\nfor _ in range(trials):\n    tosses = [random.randint(0, 1) for _ in range(3)]\n    if 1 in tosses:\n        success += 1\nprint(success / trials)',
    };
    if (/概率陷阱（精通）/.test(title)) return {
        name: '概率条件与反例',
        idea: '概率题要严格定义样本空间和事件。条件概率会改变可选样本范围；把不等可能的结果误当成等可能，是常见陷阱。',
        concepts: ['样本空间', '条件概率', '等可能性检查'],
        workedExample: '两枚硬币至少一枚正面时，可能结果是 HT、TH、HH；其中恰好两枚正面只有 HH，因此条件概率为 1/3，而不是 1/2。',
        task: '枚举三枚硬币的 8 种结果，计算“至少一枚正面”条件下“第一枚为正面”的概率；用程序列出样本空间核对。',
        code: 'outcomes = [(a, b, c) for a in "HT" for b in "HT" for c in "HT"]\nvalid = [x for x in outcomes if "H" in x]\nfavorable = [x for x in valid if x[0] == "H"]\nprint(len(favorable), len(valid), len(favorable) / len(valid))',
    };
    if (/任务清单/.test(title)) return {
        name: '列表与任务管理',
        idea: '用列表保存有顺序的任务，用函数封装新增、完成和展示操作。删除任务前先检查下标是否有效。',
        concepts: ['可变列表', '函数封装', '索引校验'],
        workedExample: '待办列表 [读题, 编码, 检查] 完成编码后应变为 [读题, 检查]；删除前先找到目标位置，避免错删相邻项。',
        task: '实现一个命令行待办清单，支持添加、列出、完成和退出；输入不存在的编号时给出提示。',
        code: 'tasks = ["读题", "编码"]\nfor index, task in enumerate(tasks, 1):\n    print(index, task)\nnumber = 1\nif 1 <= number <= len(tasks):\n    tasks.pop(number - 1)\nprint(tasks)',
    };
    if (/侵入系统|密码破解/.test(title)) return {
        name: '穷举搜索与安全边界',
        idea: '穷举会遍历所有候选，时间随候选空间增长。课堂练习只对本地生成的短字符串演示，不连接网络、不尝试真实账号。',
        concepts: ['候选空间', '搜索与停止条件', '密码安全常识'],
        workedExample: '若密码由 4 位数字组成，候选数量是 10⁴=10000；增加到 8 位则是 10⁸，规模增长使逐一尝试迅速变得不可行。',
        task: '对本地设置的 2 位数字验证码做穷举，统计尝试次数；再把长度增加到 4 位，比较搜索空间。',
        code: 'secret = "37"\nattempts = 0\nfor first in "0123456789":\n    for second in "0123456789":\n        attempts += 1\n        guess = first + second\n        if guess == secret:\n            print("找到", guess, "尝试", attempts)\n            break\n    else:\n        continue\n    break',
    };
    if (/故事大王/.test(title)) return {
        name: '文本统计与字典',
        idea: '把文本拆成词后用字典统计频次。清洗大小写和标点之前，先确认题目希望保留哪些字符。',
        concepts: ['字符串处理', '字典计数', '排序输出'],
        workedExample: '文本 "red blue red" 拆词后，red 的次数是 2，blue 的次数是 1；相同次数时可以再按词典序排序。',
        task: '统计一段英文短文中的单词频次，输出出现次数最多的 3 个词，并说明标点如何处理。',
        code: 'text = "red blue red green blue red"\ncounts = {}\nfor word in text.split():\n    counts[word] = counts.get(word, 0) + 1\n\ndef rank(item):\n    return (-item[1], item[0])\n\nfor word, count in sorted(counts.items(), key=rank):\n    print(word, count)',
    };
    if (/密林围猎/.test(title)) return {
        name: '网格搜索与移动规则',
        idea: '把地图表示为二维列表，当前位置用一对坐标表示。每次移动前检查边界和障碍，再更新位置或记录发现的目标。',
        concepts: ['二维列表', '坐标更新', '边界检测'],
        workedExample: '在 3×3 地图中，坐标 (1,1) 向右一步变为 (1,2)。如果 (1,2) 是障碍，位置保持不变并反馈“无法移动”。',
        task: '用字符网格表示森林和目标点，按照一串 U/D/L/R 指令移动；统计是否到达目标并测试越界指令。',
        code: 'grid = ["...", ".#.", "..T"]\nr, c = 0, 0\nfor move in "DDR":\n    nr, nc = r, c\n    if move == "D": nr += 1\n    if move == "U": nr -= 1\n    if move == "R": nc += 1\n    if move == "L": nc -= 1\n    if 0 <= nr < len(grid) and 0 <= nc < len(grid[0]) and grid[nr][nc] != "#":\n        r, c = nr, nc\nprint(r, c, grid[r][c])',
    };
    if (/智能助手/.test(title)) return {
        name: '规则匹配与字典映射',
        idea: '简单助手可把关键词映射到回复模板。先处理精确匹配，再提供未知输入的默认回复；规则数量增加时要避免条件分支混乱。',
        concepts: ['字典映射', '字符串匹配', '默认分支'],
        workedExample: '输入“天气”时从字典取出天气提示；输入未收录的关键词时返回通用说明，程序仍能正常结束。',
        task: '为学习助手添加“求和、复习、帮助”三种命令；支持忽略首尾空格，并为未知命令提示可用选项。',
        code: 'answers = {"求和": "请提供一组数字", "复习": "先回顾错题", "帮助": "可用：求和、复习、帮助"}\ncommand = input("命令：").strip()\nprint(answers.get(command, "暂未收录，请输入帮助查看命令"))',
    };
    if (/知识宝典/.test(title)) return {
        name: '索引与快速检索',
        idea: '当数据需要按名称快速查找时，用字典建立索引；显示时可排序键，让结果稳定且便于检查。',
        concepts: ['键值索引', '安全读取', '有序展示'],
        workedExample: '把“列表”映射到“保存有序数据”，查询时直接使用 notes.get("列表")，不存在的键返回提示而不是触发 KeyError。',
        task: '建立一份编程概念词典，支持关键词查询和全部条目排序展示；对未收录词给出友好反馈。',
        code: 'notes = {"列表": "保存有序数据", "字典": "键值映射", "集合": "去重与成员查询"}\nword = input("概念：").strip()\nprint(notes.get(word, "没有找到这个概念"))\nfor key in sorted(notes):\n    print(key)',
    };
    if (/数列之谜/.test(title)) return {
        name: '数列规律与递推',
        idea: '观察数列时记录相邻项关系，再把初值和递推式写清楚。递推程序每轮必须使用上一轮状态，并验证前几项。',
        concepts: ['初始条件', '递推关系', '状态更新'],
        workedExample: '斐波那契数列从 0、1 开始，每项是前两项之和，因此前六项为 0、1、1、2、3、5。',
        task: '输入 n，输出斐波那契数列前 n 项及其总和；分别测试 n=0、1、2。',
        code: 'n = int(input("项数："))\na, b = 0, 1\nsequence = []\nfor _ in range(n):\n    sequence.append(a)\n    a, b = b, a + b\nprint(sequence, sum(sequence))',
    };
    if (/代码揭秘/.test(title)) return {
        name: '代码跟踪与调试',
        idea: '读不熟悉的程序时，先标注变量初值，再逐轮记录条件判断、变量更新和输出。通过缩小样例定位问题。',
        concepts: ['逐行跟踪', '循环不变量', '最小反例'],
        workedExample: '对 [3,1,2] 做一次冒泡比较：3>1 后交换为 [1,3,2]，再比较 3>2 交换为 [1,2,3]。每次交换都要重新记录列表。',
        task: '手动跟踪一段排序代码的每一轮状态，再故意把边界改错，找出能暴露错误的最小输入。',
        code: 'values = [3, 1, 2]\nfor i in range(len(values) - 1):\n    if values[i] > values[i + 1]:\n        values[i], values[i + 1] = values[i + 1], values[i]\n    print("第", i + 1, "步：", values)',
    };
    if (/快速排序/.test(title)) return {
        name: '快速排序',
        idea: '选取基准值，把元素划分到左右两侧后递归排序；关注重复值、最坏划分和递归终止。',
        concepts: ['基准值', '分区', '递归终止'],
        workedExample: '序列 [5,2,5,1] 取 2 为基准，可分成小于 2 的 [1]、等于 2 的 [2]、大于 2 的 [5,5]，再递归处理两侧。',
        task: '对含重复元素的整数序列实现快速排序，记录一次分区结果，并分析已排序输入可能造成的划分。',
        code: 'def quick_sort(values):\n    if len(values) <= 1:\n        return values\n    pivot = values[len(values) // 2]\n    left = [x for x in values if x < pivot]\n    middle = [x for x in values if x == pivot]\n    right = [x for x in values if x > pivot]\n    return quick_sort(left) + middle + quick_sort(right)\n\nprint(quick_sort([5, 2, 5, 1, 4]))',
    };
    if (/前进坦克群|飞机编队/.test(title)) return {
        name: '坐标模拟与队形更新',
        idea: '用坐标保存每个单位的位置，用列表保存队形。每轮根据方向更新坐标，并检查地图边界和单位间距。',
        concepts: ['二维坐标', '列表状态', '边界检查'],
        workedExample: '单位从 (2,3) 向北移动一格变为 (1,3)。若地图最上方是第 0 行，则继续向北前必须检查新行号不小于 0。',
        task: '给定若干单位坐标和移动指令，模拟队形移动；输出移动后坐标，并报告越界的单位。',
        code: 'positions = [(2, 1), (2, 2), (2, 3)]\nnext_positions = [(row - 1, col) for row, col in positions]\ninside = [(r, c) for r, c in next_positions if 0 <= r < 5 and 0 <= c < 5]\nprint(inside)',
    };
    if (/购买材料/.test(title)) return {
        name: '清单与预算计算',
        idea: '把材料名称映射到单价和数量，逐项计算小计并累计总价。金额计算结束后再统一格式化显示。',
        concepts: ['字典记录', '循环累加', '金额格式'],
        workedExample: '纸张 2 包×8 元、笔 3 支×2 元，总价是 2×8+3×2=22 元。逐项小计便于发现输入错误。',
        task: '设计一份材料清单，读取名称、单价、数量，输出每项小计和总预算；检查总价超过预算时的提示。',
        code: 'items = [("纸张", 8, 2), ("笔", 2, 3)]\ntotal = 0\nfor name, price, count in items:\n    subtotal = price * count\n    total += subtotal\n    print(f"{name}: {subtotal:.2f} 元")\nprint(f"合计：{total:.2f} 元")',
    };
    if (/篮球队选拔/.test(title)) return {
        name: '条件筛选与统计',
        idea: '选拔规则应拆成明确条件，再逐人判断。多个条件要用 and/or 表达，统计时分别记录候选名单和人数。',
        concepts: ['布尔表达式', '多条件筛选', '列表统计'],
        workedExample: '若要求身高至少 170 且投篮命中率至少 0.6，(172,0.58) 不符合，(175,0.72) 符合。两个条件缺一不可。',
        task: '从队员的身高和命中率记录中筛选候选人，输出名单、人数和平均身高；测试刚好达到门槛的记录。',
        code: 'players = [("小林", 172, 0.58), ("小周", 175, 0.72), ("小吴", 170, 0.65)]\nselected = [name for name, height, rate in players if height >= 170 and rate >= 0.6]\nprint(selected, len(selected))',
    };
    if (/十二星座/.test(title)) return {
        name: '区间判断与日期规则',
        idea: '日期区间可能跨年，不能简单按 start <= date <= end 判断。跨年区间应拆成“年份末尾或年份开头”两段。',
        concepts: ['闭区间', '跨年条件', '分支顺序'],
        workedExample: '若一个区间从 12 月 20 日延续到 1 月 18 日，则 12 月 25 日和 1 月 5 日都在区间中；判断条件应使用 or。',
        task: '输入月、日，按自己整理的日期区间表输出对应类别；覆盖每个区间起止日和相邻日期，避免重叠或空档。',
        code: 'month, day = 1, 5\nif (month == 12 and day >= 20) or (month == 1 and day <= 18):\n    print("区间 A")\nelse:\n    print("其他区间")',
    };
    if (/气象分析/.test(title)) return {
        name: '数据汇总与趋势',
        idea: '对多天观测记录计算最高、最低、平均值和变化量。平均值应使用有效记录数作分母，缺失数据要明确跳过或标记。',
        concepts: ['列表统计', '最大最小值', '缺失值处理'],
        workedExample: '温度 [18, 20, 17] 的平均值是 55/3≈18.33，最高 20，最低 17；不能把 3 天误当成 4 天。',
        task: '读取一周温度数据，输出最高、最低、平均温度和最高温度出现的日期；测试某天数据缺失的情况。',
        code: 'temps = [18, 20, 17, 22, 19]\nprint("最高：", max(temps))\nprint("最低：", min(temps))\nprint("平均：", sum(temps) / len(temps))',
    };
    if (/神秘庄园/.test(title)) return {
        name: '逻辑分支与规则推理',
        idea: '把线索整理成布尔条件，再逐条排除不可能选项。分支应该互斥且覆盖所有情况，最后用反例检查规则是否过宽。',
        concepts: ['布尔表达式', 'and/or/not', '分支覆盖'],
        workedExample: '若钥匙在书房或客厅，且不在有人的房间，条件可以写成 (room == "书房" or room == "客厅") and not occupied。',
        task: '把三条庄园线索转成条件，遍历候选房间，输出所有符合条件的房间；检查是否恰好只有一个答案。',
        code: 'rooms = ["书房", "客厅", "厨房"]\noccupied = {"客厅"}\nfor room in rooms:\n    possible = room in ("书房", "客厅") and room not in occupied\n    if possible:\n        print("线索符合：", room)',
    };
    if (/历史真相/.test(title)) return {
        name: '记录排序与时间线',
        idea: '把事件保存成“年份、描述”的记录，按年份排序后检查先后关系。若年份相同，还要明确第二排序键。',
        concepts: ['记录结构', '排序键', '稳定输出'],
        workedExample: '事件 [(2001,A),(1998,B),(2001,C)] 按年份排序后是 B、A、C；年份相同时保留原顺序可以帮助追溯记录。',
        task: '输入一组事件记录，按年份输出时间线，并统计每个年代的事件数；测试重复年份和空事件列表。',
        code: 'events = [(2001, "事件 A"), (1998, "事件 B"), (2001, "事件 C")]\n\ndef by_year(event):\n    return event[0]\n\nfor year, name in sorted(events, key=by_year):\n    print(year, name)',
    };
    if (/我的城市/.test(title)) return {
        name: '字典与路线数据',
        idea: '用字典表示地点及其相邻地点，用列表记录已经走过的路线。查询路线时要检查地点是否存在，避免未知名称导致错误。',
        concepts: ['邻接表', '字典查询', '路线累计'],
        workedExample: '若 A 相邻 B、C，B 相邻 A、D，则从 A 到 D 可以沿 A→B→D；邻接表把每个地点的邻居保存在列表中。',
        task: '建立 5 个地点的邻接表，输入起点和终点，先输出一个可行的一步或两步路线；再处理地点不存在的情况。',
        code: 'roads = {"A": ["B", "C"], "B": ["A", "D"], "C": ["A"], "D": ["B"]}\nstart, goal = "A", "D"\nfor neighbor in roads.get(start, []):\n    if goal in roads.get(neighbor, []):\n        print(start, neighbor, goal)',
    };
    if (/发明发电机/.test(title)) return {
        name: '公式建模与单位换算',
        idea: '工程计算先确定物理量、单位和公式，再检查输入范围。把公式拆成中间变量，方便发现单位换算错误。',
        concepts: ['公式建模', '单位换算', '范围检查'],
        workedExample: '若输出功率 P=U×I，电压 5 V、电流 2 A，则功率为 10 W。若输入电流以毫安给出，需先除以 1000。',
        task: '输入电压和毫安电流，计算功率并换算为瓦；用 0 电流和较大电流验证结果。',
        code: 'voltage = float(input("电压（V）："))\ncurrent_ma = float(input("电流（mA）："))\ncurrent_a = current_ma / 1000\npower = voltage * current_a\nprint(f"功率：{power:.3f} W")',
    };
    if (/魔法师的化学实验/.test(title)) return {
        name: '比例计算与数据校验',
        idea: '实验配比题要统一单位后再按比例计算。输入量为负数或总量为 0 时应先处理，避免产生没有意义的结果。',
        concepts: ['比例关系', '单位统一', '输入校验'],
        workedExample: '配制 200 mL、浓度 5% 的溶液，溶质体积按 200×0.05=10 mL 计算，其余 190 mL 为溶剂。',
        task: '输入目标体积和浓度百分比，计算溶质与溶剂体积；测试 0%、100% 和非法负数输入。',
        code: 'total = float(input("总体积（mL）："))\npercent = float(input("浓度（%）："))\nif total < 0 or not 0 <= percent <= 100:\n    print("输入范围不正确")\nelse:\n    solute = total * percent / 100\n    print(f"溶质 {solute:.1f} mL，溶剂 {total - solute:.1f} mL")',
    };
    if (/无线电技术/.test(title)) return {
        name: '编码、解码与校验',
        idea: '通信编码把消息转换为约定符号。编码和解码必须互为逆过程，并可加入校验位发现传输中的单比特错误。',
        concepts: ['二进制表示', '映射表', '奇偶校验'],
        workedExample: '字符 A 的 ASCII 编码是 65，二进制为 01000001。偶校验要求整个编码中 1 的数量为偶数。',
        task: '把 0 到 15 转成 4 位二进制字符串，并添加一位偶校验；翻转任意一位后检测校验是否失败。',
        code: 'number = int(input("0 到 15："))\nbits = format(number, "04b")\nparity = str(bits.count("1") % 2)\npacket = bits + parity\nprint(packet)',
    };
    if (/破解密码|密码大赛/.test(title)) return {
        name: '字符映射与频次分析',
        idea: '对本地示例文本统计字符频次，可以观察简单替换密码的语言规律。频率线索只能帮助提出猜测，不能保证唯一解。',
        concepts: ['字符频次', '字典统计', '猜测与验证'],
        workedExample: '文本 "abaca" 中 a 出现 3 次，b 和 c 各出现 1 次；若密文中某字符频率很高，可以先提出替换假设，再用词形验证。',
        task: '统计一段本地密文中字母频率，忽略空格和标点；对最高频字符提出一个替换猜测，并用另一段文本验证。',
        code: 'cipher = "abaca cab"\ncounts = {}\nfor ch in cipher.lower():\n    if "a" <= ch <= "z":\n        counts[ch] = counts.get(ch, 0) + 1\nfor ch in sorted(counts):\n    print(ch, counts[ch])',
    };
    if (/硬盘探秘/.test(title)) return {
        name: '文件记录与存储统计',
        idea: '把文件名和大小保存为记录，逐项统计容量。展示时统一换算单位，并区分字节、KB 和 MB。',
        concepts: ['文件记录', '单位换算', '聚合统计'],
        workedExample: '三个文件大小为 1024、2048、512 字节，总和 3584 字节，按 1024 字节为 1 KiB 换算约为 3.5 KiB。',
        task: '读取文件名与字节数清单，输出总容量、最大文件名和超过 1 MiB 的文件个数；测试空清单。',
        code: 'files = [("a.txt", 1024), ("photo.bin", 2 * 1024 * 1024), ("b.txt", 512)]\ntotal = sum(size for _, size in files)\nlargest = ("", 0)\nfor name, size in files:\n    if size > largest[1]:\n        largest = (name, size)\nprint(f"总容量 {total / 1024:.1f} KiB，最大文件 {largest[0]}")',
    };
    if (/账号管家/.test(title)) return {
        name: '输入验证与账号记录',
        idea: '把账号字段作为普通本地练习数据，按长度、字符和重复情况逐项校验。真实密码不能明文保存，本练习不连接真实账号或网络。',
        concepts: ['字符串检查', '集合去重', '输入反馈'],
        workedExample: '用户名需要 4 到 12 个字符且不能含空格时，先检查长度，再用空格成员判断；每条规则失败都给出具体原因。',
        task: '为本地昵称列表检查长度、空格和重复值，列出通过与未通过的昵称，并指出每个失败原因。',
        code: 'names = ["lin", "good_name", "good_name", "two words"]\nseen = set()\nfor name in names:\n    if not 4 <= len(name) <= 12:\n        print(name, "长度不合要求")\n    elif " " in name:\n        print(name, "不能含空格")\n    elif name in seen:\n        print(name, "重复")\n    else:\n        seen.add(name)\n        print(name, "通过")',
    };
    if (/网络漫游/.test(title)) return {
        name: '图遍历与可达性',
        idea: '把设备连接关系表示为邻接表，用队列逐层访问可达节点。访问集合能避免重复进入同一个节点。',
        concepts: ['图与邻接表', '广度优先搜索', '访问标记'],
        workedExample: '从 A 出发，先访问 A 的邻居 B、C，再访问 B、C 尚未访问的邻居。访问集合保证有环时也会停下来。',
        task: '给定设备连接图，输入起点，列出所有可达设备；分别测试孤立设备和含环网络。',
        code: 'from collections import deque\n\ngraph = {"A": ["B", "C"], "B": ["A", "D"], "C": ["A"], "D": ["B"], "X": []}\nstart = "A"\nseen = {start}\nqueue = deque([start])\nwhile queue:\n    node = queue.popleft()\n    for neighbor in graph[node]:\n        if neighbor not in seen:\n            seen.add(neighbor)\n            queue.append(neighbor)\nprint(sorted(seen))',
    };
    if (/恢复记忆/.test(title)) return {
        name: '记录重建与排序',
        idea: '把零散线索保存为带时间戳的记录，按时间排序后逐步重建过程。遇到重复或缺失时间要明确处理规则。',
        concepts: ['记录结构', '排序', '缺失数据'],
        workedExample: '碎片 [(3,"到达"),(1,"出发"),(2,"转车")] 排序后形成“出发→转车→到达”的时间线。',
        task: '整理一组打乱顺序的事件记录，输出完整时间线，并把缺少时间的记录单独列出。',
        code: 'clues = [(3, "到达"), (1, "出发"), (2, "转车"), (None, "模糊线索")]\nknown = sorted([item for item in clues if item[0] is not None])\nunknown = [item[1] for item in clues if item[0] is None]\nprint(known, unknown)',
    };
    if (/保卫CPU/.test(title)) return {
        name: '队列与任务调度',
        idea: '用队列保存等待处理的任务，先进先出可以保证提交顺序。对每个任务记录剩余工作量，并累计总用时。',
        concepts: ['先进先出', '任务队列', '累计时间'],
        workedExample: '任务时长 [2,1,3] 按顺序处理：完成时刻分别是 2、3、6；总处理时间为 6。',
        task: '模拟 CPU 按顺序处理任务，输出每个任务开始和结束时刻；添加新任务时检查它是否会超出总时间限制。',
        code: 'tasks = [("A", 2), ("B", 1), ("C", 3)]\ntime = 0\nfor name, duration in tasks:\n    start = time\n    time += duration\n    print(name, start, time)',
    };
    if (/跳跃大瀑布/.test(title)) return {
        name: '状态模拟与碰撞判断',
        idea: '把角色位置、速度和障碍保存为状态，每个时间步先更新再判断是否碰撞。小规模离散模拟能帮助理解连续动画背后的逻辑。',
        concepts: ['状态变量', '逐帧更新', '条件碰撞'],
        workedExample: '角色在地面 y=0，起跳后 y 增加；落回 y≤0 时把 y 设为 0 并结束跳跃。障碍位置与角色重叠时判定碰撞。',
        task: '用整数时间步模拟一次跳跃，输出高度变化；分别测试初速度为 0 和正数，检查落地状态不会低于地面。',
        code: 'height = 0\nvelocity = 3\ngravity = 1\nfor frame in range(6):\n    height += velocity\n    velocity -= gravity\n    if height <= 0:\n        height, velocity = 0, 0\n    print(frame, height)',
    };
    if (/赛车追逐/.test(title)) return {
        name: '多角色回合模拟',
        idea: '给每辆车保存位置和速度，每轮更新所有车辆，再根据终点和碰撞规则判断状态。相同规则应作用于每个参与者。',
        concepts: ['状态更新', '列表记录', '终止条件'],
        workedExample: '两辆车位置为 0、2，速度为 2、1；一轮后位置变成 2、3。到达终点的车辆应停止继续增加距离。',
        task: '模拟三辆车逐轮前进，随机或按固定规则更新速度，输出每轮排名；测试同时到达终点时的并列处理。',
        code: 'cars = {"A": 0, "B": 2, "C": 1}\nspeeds = {"A": 2, "B": 1, "C": 3}\nfinish = 8\n\ndef by_distance(item):\n    return -item[1]\n\nfor turn in range(3):\n    for name in cars:\n        cars[name] = min(finish, cars[name] + speeds[name])\n    print(turn + 1, sorted(cars.items(), key=by_distance))',
    };
    if (/挖宝达人/.test(title)) return {
        name: '网格遍历与目标统计',
        idea: '把地图看作二维列表，双层循环逐格检查宝藏位置。坐标可用 (行,列) 表示，边界和障碍要在移动时处理。',
        concepts: ['网格坐标', '嵌套遍历', '目标统计'],
        workedExample: "在 [['.','*'],['*','.']] 中，宝藏坐标是 (0,1) 和 (1,0)，总数为 2。行列下标都从 0 开始。",
        task: '扫描 5×5 地图，统计宝藏数量并输出坐标；加入障碍后只统计可到达区域中的宝藏。',
        code: 'grid = [".*...", ".....", "*...."]\ntreasures = []\nfor row, line in enumerate(grid):\n    for col, cell in enumerate(line):\n        if cell == "*":\n            treasures.append((row, col))\nprint(treasures)',
    };
    if (/障眼戏法/.test(title)) return {
        name: '字符串变换与规律',
        idea: '所谓“戏法”可以从输入文本中提取特征、变换字符顺序或按规则重排。写程序前先明确变换是否可逆。',
        concepts: ['字符串切片', '字符映射', '可逆变换'],
        workedExample: '把 "abcd" 按奇偶位置拆分，偶数下标得到 "ac"，奇数下标得到 "bd"；重新交错后应还原原文。',
        task: '实现奇偶位拆分与交错还原函数，并用空串、单字符和奇数长度文本验证可逆性。',
        code: 'text = input("文本：")\nfirst = text[::2]\nsecond = text[1::2]\nrestored = "".join(a + b for a, b in zip(first, second))\nif len(first) > len(second):\n    restored += first[-1]\nprint(first, second, restored)',
    };
    if (/摩拳擦掌/.test(title)) return {
        name: '算法热身与测试',
        idea: '先从小规模、结果容易手算的任务热身。把函数输入和输出写清楚，再准备正常样例与边界样例。',
        concepts: ['函数接口', '小样例', '边界检查'],
        workedExample: '输入 [4,1,7] 时最大值应为 7；输入 [5] 时最大值仍为 5；空列表没有最大值，需要明确返回或提示。',
        task: '实现最大值和最小值函数，不直接调用 max/min；测试单元素、重复值和空列表。',
        code: 'def find_max(values):\n    if not values:\n        return None\n    best = values[0]\n    for value in values[1:]:\n        if value > best:\n            best = value\n    return best\n\nprint(find_max([4, 1, 7]))',
    };
    if (/告别蓝屏/.test(title)) return {
        name: '错误定位与异常反馈',
        idea: '通过分段打印和最小输入定位问题。对文件不存在、类型转换失败等预期异常给出明确反馈，其他错误不要被宽泛捕获掩盖。',
        concepts: ['调试步骤', '异常类型', '错误信息'],
        workedExample: 'int("12x") 会产生 ValueError。捕获 ValueError 后提示“请输入整数”，修正输入后重试；不应捕获所有异常后静默继续。',
        task: '制作一个安全的整数读取函数，遇到非法输入继续询问，输入 q 后退出；确认有效输入只被处理一次。',
        code: 'while True:\n    raw = input("输入整数（q 退出）：").strip()\n    if raw.lower() == "q":\n        break\n    try:\n        number = int(raw)\n    except ValueError:\n        print("格式错误，请输入整数")\n        continue\n    print("平方：", number * number)',
    };
    if (/约瑟夫环/.test(title)) return {
        name: '循环模拟',
        idea: '用列表表示仍在圈内的人，按步长循环移动并移除出列者；每次删除后都要重新计算当前位置。',
        concepts: ['循环索引', '删除与重定位', '模拟不变量'],
        task: '给定 n 个人和步长 k，模拟出列顺序并找出最后留下的人。先用 n=5、k=2 手工核对，再处理 k=1。',
        code: 'def josephus(n, k):\n    people = list(range(1, n + 1))\n    index = 0\n    while len(people) > 1:\n        index = (index + k - 1) % len(people)\n        people.pop(index)\n    return people[0]\n\nprint(josephus(5, 2))',
    };
    if (/算法复杂度|稳定性/.test(title)) return {
        name: '算法分析',
        idea: '通过统计基本操作次数观察输入规模增长的影响，并用相同元素的相对次序判断排序是否稳定。',
        concepts: ['输入规模 n', '基本操作次数', '稳定排序'],
        task: '比较一次遍历、两层循环和二分查找的操作次数；用带原始序号的相同分数记录检查排序稳定性。',
        code: 'def count_pairs(n):\n    steps = 0\n    for i in range(n):\n        for j in range(n):\n            steps += 1\n    return steps\n\nfor n in (10, 20, 40):\n    print(n, count_pairs(n))',
    };
    if (/枚举/.test(title)) return {
        name: '枚举算法',
        idea: '枚举所有可能候选，再用必要条件过滤；先估算候选数量，避免搜索范围超出可承受规模。',
        concepts: ['候选空间', '约束过滤', '枚举边界'],
        task: '在 1 到 100 中找出所有满足“个位数与十位数之和为 9”的两位数，说明循环范围是否包含 100。',
        code: 'answers = []\nfor number in range(10, 100):\n    tens = number // 10\n    ones = number % 10\n    if tens + ones == 9:\n        answers.append(number)\nprint(answers)',
    };
    if (/元组与集合/.test(title)) return {
        name: '元组与集合',
        idea: '元组适合表示固定结构的记录，集合适合做去重与成员判断；依据修改需求和查询方式选择容器。',
        concepts: ['不可变序列', '唯一元素', '成员查询'],
        task: '把姓名和分数保存为元组；用集合找出两次名单共同出现的人，并解释为什么名单会先去重。',
        code: 'record = ("小林", 92)\nfirst = {"小林", "小周", "小林"}\nsecond = {"小周", "小吴"}\nprint(record[0], record[1])\nprint(sorted(first & second))',
    };
    if (/进制转换/.test(title)) return {
        name: '数制转换',
        idea: '用除基取余法把十进制整数转换成目标进制：每次保存余数，再反向读取余数序列。',
        concepts: ['基数与数位', '整除和取余', '余数逆序'],
        task: '把一个非负十进制整数转换为二进制。分别测试 0、1、8 和一个较大的数，并说明为什么余数需要倒序输出。',
        code: 'def to_binary(number):\n    if number == 0:\n        return "0"\n    digits = []\n    while number > 0:\n        digits.append(str(number % 2))\n        number //= 2\n    return "".join(reversed(digits))\n\nprint(to_binary(13))',
    };
    if (/类型|元组/.test(title)) return {
        name: '数据类型',
        idea: '选择能准确表达数据含义的类型，并在需要时显式转换；元组适合保存一组不打算原地修改的关联值。',
        concepts: ['整数与小数', '字符串', '类型转换'],
        task: '读取一行“姓名 分数”，把分数转换成整数，输出姓名和分数加 5 后的结果；再解释输入为什么需要转换。',
        code: 'name, raw_score = input("姓名 分数：").split()\nscore = int(raw_score)\nprint(name, score + 5)',
    };
    if (/字符串|凯撒密码|维吉尼亚/.test(title)) return {
        name: '字符串处理',
        idea: '字符串由有顺序的字符组成，可以通过下标访问，也可以逐字符检查并构造新字符串。',
        concepts: ['字符与下标', '切片', '逐字符处理'],
        task: '实现一个只移动英文字母、保留其他字符的凯撒加密小程序，并测试字母边界 z、Z 与空格。',
        code: 'def caesar(text, shift):\n    result = []\n    for ch in text:\n        if "a" <= ch <= "z":\n            result.append(chr((ord(ch) - ord("a") + shift) % 26 + ord("a")))\n        elif "A" <= ch <= "Z":\n            result.append(chr((ord(ch) - ord("A") + shift) % 26 + ord("A")))\n        else:\n            result.append(ch)\n    return "".join(result)\n\nprint(caesar("Python, z!", 3))',
    };
    if (/格式化输出/.test(title)) return {
        name: '格式化输出',
        idea: '格式化字符串可以把变量值嵌入文本，并控制小数位、对齐方式和宽度。',
        concepts: ['f-string', '占位表达式', '数字格式'],
        task: '输入商品名称和单价，计算购买 3 件的总价，按两位小数输出一行清晰的小票。',
        code: 'name = input("商品：")\nprice = float(input("单价："))\nprint(f"{name} × 3 = {price * 3:.2f} 元")',
    };
    if (/条件判断|判断/.test(title)) return {
        name: '条件判断',
        idea: '先把题目条件改写成布尔表达式，再按互斥顺序组织 if、elif 和 else 分支。',
        concepts: ['布尔表达式', '分支顺序', '边界值'],
        task: '输入一个整数，按是否小于 0、等于 0 或大于 0 输出分类；用 -1、0、1 验证三个分支。',
        code: 'number = int(input("整数："))\nif number < 0:\n    print("负数")\nelif number == 0:\n    print("零")\nelse:\n    print("正数")',
    };
    if (/for循环|循环结构（for/.test(title)) return {
        name: 'for 循环',
        idea: 'for 循环适合逐项处理一段可遍历数据；使用 range 时要明确起点包含、终点不包含。',
        concepts: ['可迭代对象', 'range 边界', '累计变量'],
        task: '输入 n，计算 1 到 n 的整数和；再用 n=1 和 n=0 检查循环范围。',
        code: 'n = int(input("n："))\ntotal = 0\nfor number in range(1, n + 1):\n    total += number\nprint(total)',
    };
    if (/while循环|循环结构（while/.test(title)) return {
        name: 'while 循环',
        idea: 'while 循环在条件成立时继续执行，每轮都要让状态朝终止条件变化，避免意外死循环。',
        concepts: ['循环条件', '状态更新', '终止条件'],
        task: '从正整数 n 开始不断整除 2，统计变成 0 前进行了几次；分别测试 1、8 和 16。',
        code: 'n = int(input("正整数："))\nsteps = 0\nwhile n > 0:\n    n //= 2\n    steps += 1\nprint(steps)',
    };
    if (/列表/.test(title)) return {
        name: '列表处理',
        idea: '列表保存有序、可修改的数据。遍历时区分元素和值的位置，修改列表时注意索引边界。',
        concepts: ['下标与长度', '遍历', '筛选'],
        task: '读取一组整数，输出其中的最大值、最小值和偶数个数；分别检查空列表是否需要特殊处理。',
        code: 'values = [7, 2, 9, 4, 6]\nevens = [value for value in values if value % 2 == 0]\nprint(max(values), min(values), len(evens))',
    };
    if (/集合/.test(title)) return {
        name: '集合与去重',
        idea: '集合不保留重复元素，适合成员查询和去重；集合的输出顺序不应当作为业务逻辑依赖。',
        concepts: ['唯一元素', '成员查询', '交集与并集'],
        task: '给两组名单，找出同时出现在两组中的人，并去掉每组内部重复项。',
        code: 'group_a = {"小林", "小周", "小林"}\ngroup_b = {"小周", "小吴"}\nprint(sorted(group_a & group_b))',
    };
    if (/字典/.test(title)) return {
        name: '字典统计',
        idea: '字典用键映射到值，适合统计频次、按编号检索或保存结构化记录。',
        concepts: ['键值对', '安全读取', '频次统计'],
        task: '统计一段文本中每个字符出现的次数，输出频次最高的字符及次数。',
        code: 'text = "banana"\ncounts = {}\nfor ch in text:\n    counts[ch] = counts.get(ch, 0) + 1\nprint(max(counts, key=counts.get), max(counts.values()))',
    };
    if (/数学算法|最大公约数/.test(title)) return {
        name: '数学算法',
        idea: '欧几里得算法反复用较小数替换两数，并保留余数，直到余数为 0。',
        concepts: ['最大公约数', '取余', '循环不变量'],
        task: '实现最大公约数函数，并用 48 和 18 手动记录每轮的 (a, b) 变化。',
        code: 'def gcd(a, b):\n    while b != 0:\n        a, b = b, a % b\n    return a\n\nprint(gcd(48, 18))',
    };
    if (/异常/.test(title)) return {
        name: '异常处理',
        idea: '用 try/except 处理可预期的输入错误；不要用空 except 隐藏程序中的真实问题。',
        concepts: ['异常类型', '输入校验', '错误反馈'],
        task: '反复读取一个整数，遇到非整数输入时给出提示；让用户输入 q 后正常退出。',
        code: 'while True:\n    raw = input("整数（q 退出）：")\n    if raw == "q":\n        break\n    try:\n        print(int(raw) * 2)\n    except ValueError:\n        print("请输入整数")',
    };
    if (/函数/.test(title)) return {
        name: '函数设计',
        idea: '先明确函数的参数、返回值和副作用，把输入校验与核心计算拆开，便于测试和复用。',
        concepts: ['参数', '返回值', '单一职责'],
        task: '写一个函数接收列表，返回平均值；测试普通数据、单元素和空列表三种情况。',
        code: 'def average(values):\n    if not values:\n        return None\n    return sum(values) / len(values)\n\nprint(average([80, 90, 100]))',
    };
    if (/模块/.test(title)) return {
        name: '模块与复用',
        idea: '将可复用函数放进模块，在主程序中通过明确的导入名称调用，避免导入时执行完整业务流程。',
        concepts: ['import', '模块边界', '主程序入口'],
        task: '把温度转换函数放入一个模块，再由主程序读取输入并调用；说明模块和脚本的职责。',
        code: 'def celsius_to_fahrenheit(value):\n    return value * 9 / 5 + 32\n\nif __name__ == "__main__":\n    print(celsius_to_fahrenheit(20))',
    };
    if (/文件操作/.test(title)) return {
        name: '文件读写',
        idea: '用 with 管理文件资源，明确编码方式和读写模式，并检查文件不存在或内容格式异常的情况。',
        concepts: ['上下文管理器', 'UTF-8', '逐行读取'],
        task: '把多行成绩读入列表，计算平均分并写入新文件；输入文件每行一个分数。',
        code: 'with open("scores.txt", encoding="utf-8") as file:\n    scores = [int(line.strip()) for line in file if line.strip()]\n\naverage = sum(scores) / len(scores) if scores else 0\nwith open("result.txt", "w", encoding="utf-8") as file:\n    file.write(f"平均分：{average:.1f}\\n")',
    };
    if (/类与对象/.test(title)) return {
        name: '类与对象',
        idea: '把相关数据和操作组合为对象；用初始化方法设置不变式，通过实例方法操作当前对象。',
        concepts: ['类与实例', '属性', '实例方法'],
        task: '设计一个计数器类，支持增加、减少和读取当前值；阻止计数器变成负数。',
        code: 'class Counter:\n    def __init__(self):\n        self.value = 0\n\n    def add(self, amount=1):\n        self.value = max(0, self.value + amount)\n\ncounter = Counter()\ncounter.add(3)\nprint(counter.value)',
    };
    if (/递归/.test(title)) return {
        name: '递归函数',
        idea: '递归需要明确的出口，并保证每次调用都把问题规模变小；可用调用展开检查返回值。',
        concepts: ['递归出口', '问题规模', '调用栈'],
        task: '编写递归函数计算 1 到 n 的和；画出 n=3 的调用与返回过程，并比较循环实现。',
        code: 'def sum_to(n):\n    if n <= 0:\n        return 0\n    return n + sum_to(n - 1)\n\nprint(sum_to(3))',
    };
    if (/二分|查找|数据查找/.test(title)) return {
        name: '查找算法',
        idea: '在有序序列中使用二分查找，每次排除一半候选区间；循环边界要保证不会漏掉目标。',
        concepts: ['有序前提', '左右边界', '对数复杂度'],
        task: '实现二分查找，返回目标下标或 -1。测试目标位于首位、末位以及不存在的情况。',
        code: 'def binary_search(values, target):\n    left, right = 0, len(values) - 1\n    while left <= right:\n        middle = (left + right) // 2\n        if values[middle] == target:\n            return middle\n        if values[middle] < target:\n            left = middle + 1\n        else:\n            right = middle - 1\n    return -1\n\nprint(binary_search([2, 5, 8, 12], 8))',
    };
    if (/冒泡|插入排序|选择排序|排序/.test(title)) return {
        name: '排序算法',
        idea: '排序算法通过反复比较和移动元素建立顺序；除了最终结果，也观察每轮不变式和操作次数。',
        concepts: ['比较与交换', '循环不变式', '稳定性与复杂度'],
        task: '选择冒泡、选择或插入排序实现升序排列，统计比较次数；测试已有序和逆序输入。',
        code: 'def insertion_sort(values):\n    for i in range(1, len(values)):\n        current = values[i]\n        j = i - 1\n        while j >= 0 and values[j] > current:\n            values[j + 1] = values[j]\n            j -= 1\n        values[j + 1] = current\n    return values\n\nprint(insertion_sort([5, 2, 4, 2, 1]))',
    };
    if (/循环|for|while|约瑟夫|赛车/.test(title)) return {
        name: '循环与模拟',
        idea: '把重复过程写成循环，明确循环变量的初值、继续条件和每轮更新。',
        concepts: ['循环条件', '循环变量', '边界与终止'],
        task: `为“${title}”设计一个有限步骤的模拟。先列出每轮会变化的数据，再实现循环，并用最小输入和边界输入检查结果。`,
        code: 'total = 0\nfor value in range(1, 6):\n    total += value\nprint(total)',
    };
    if (/查找|搜索|密码|检索|宝典/.test(title)) return {
        name: '查找与字符串',
        idea: '将目标拆成可比较的字符或数据项，逐步缩小候选范围，并覆盖找不到目标的情况。',
        concepts: ['目标值', '候选范围', '匹配与未匹配'],
        task: `在给定文本或列表中查找一个目标。输出目标是否存在及其位置，并分别测试首项、末项和不存在的情况。`,
        code: 'items = [3, 8, 12, 21]\ntarget = 12\nprint(items.index(target) if target in items else -1)',
    };
    if (/递归|分治/.test(title)) return {
        name: '递归与分解',
        idea: '先确认问题规模会变小，再写清最小子问题的答案，最后把子问题结果合并。',
        concepts: ['递归出口', '规模缩小', '结果合并'],
        task: `选一个可以拆成更小同类问题的任务，写出递归出口和递推关系；用小规模输入手动展开调用过程。`,
        code: 'def sum_to(n):\n    if n <= 0:\n        return 0\n    return n + sum_to(n - 1)\n\nprint(sum_to(5))',
    };
    if (/函数|算法/.test(title)) return {
        name: '函数与算法',
        idea: '为任务确定输入、输出和步骤边界，再把重复逻辑封装成可复用的函数。',
        concepts: ['参数与返回值', '步骤分解', '测试样例'],
        task: `把“${title}”拆成至少两个小步骤，为每步设计函数；选择一组常规输入和一组边界输入验证返回值。`,
        code: 'def solve(values):\n    return sum(values)\n\nprint(solve([2, 3, 5]))',
    };
    if (/列表|元组|集合|字典|数据|统计/.test(title)) return {
        name: '数据整理',
        idea: '根据数据之间的关系选择容器，并用遍历、筛选或计数把原始数据转成答案。',
        concepts: ['容器选择', '遍历与筛选', '数据更新'],
        task: `为“${title}”准备一组小数据，选择合适的容器完成筛选或统计，并说明为什么这种容器适合当前访问方式。`,
        code: 'scores = [82, 95, 76, 95]\nbest = max(scores)\nprint(best, scores.count(best))',
    };
    if (/文件|硬盘|账号/.test(title)) return {
        name: '文件与信息',
        idea: '把输入信息整理成稳定格式，按行读取或写出，并处理空内容和格式错误。',
        concepts: ['文本文件', '逐行处理', '异常与数据校验'],
        task: `设计一份小型文本记录格式，读入多条记录后完成一次筛选或汇总；检查空文件、缺字段和重复记录。`,
        code: 'records = ["math,90", "python,96"]\nfor line in records:\n    name, score = line.split(",")\n    print(name, int(score))',
    };
    if (/图形|发明|坦克|飞机|篮球|城市|庄园|探险|魔法|气象|网络|项目|绘|历史|星座|故事|任务|助手|制作|旅程|障眼|挖宝|冒险/.test(title)) return {
        name: '项目设计',
        idea: '先把情境拆成输入、状态变化和输出，再用短迭代完成一个可运行的版本。',
        concepts: ['需求拆分', '状态变化', '迭代验证'],
        task: `围绕“${title}”画出流程：用户提供什么、程序保存哪些状态、最后如何反馈。完成最小版本后再增加一个可选功能。`,
        code: 'name = input("请输入名称：")\nchoice = input("请输入操作：")\nprint(f"{name} 选择了 {choice}")',
    };
    if (/变量|类型|字符串|输入|输出|Python|编程|数位|进制|日期|时间|数字|求和|判断|测试|奥秘|概率|借贷|金融|购买|发电机|无线电/.test(title)) return {
        name: '基本语法与计算',
        idea: '先确认输入的含义和数据类型，再按明确的计算顺序产生结果，并检查格式与范围。',
        concepts: ['变量与类型', '表达式', '输入输出'],
        task: `针对“${title}”设计一个输入—处理—输出的小程序。至少使用两组不同数据检查计算过程，并解释变量保存的含义。`,
        code: 'raw = input("请输入一个整数：")\nnumber = int(raw)\nprint(number * 2)',
    };
    return {
        name: '综合实践',
        idea: '把任务拆成小步骤，记录每一步依赖的数据，并通过样例反复验证结果。',
        concepts: ['问题拆解', '数据流', '测试与修正'],
        task: `围绕“${title}”写出解决步骤，先完成最小可行版本，再加入一个边界条件和一次结果验证。`,
        code: 'def main():\n    data = [1, 2, 3]\n    print(sum(data))\n\nmain()',
    };
}

function makeLesson(courseKey: string, nodeId: number, order: number, title: string): TrainingLesson {
    const topic = topicFor(title);
    const id = `${courseKey}-${String(order).padStart(3, '0')}`;
    return {
        id,
        nodeId,
        title,
        periods: 2,
        summary: `围绕“${title}”完成一个小作品，认识${topic.name}。先看老师演示，再一起分步编写和运行，最后自己改一处观察变化。`,
        objectives: [
            `能用自己的话说出${topic.name}在作品中负责做什么。`,
            '能改动一项文字、数字或图形设置，先预测再运行验证。',
        ],
        concepts: topic.concepts,
        activity: `${topic.idea}\n\n课堂节奏：展示作品目标 → 老师示范一个小步骤 → 一起预测并运行 → 学生改一处参数或内容 → 分享发现。`,
        workedExample: topic.workedExample || `老师先用一组小数据演示“${title}”，边运行边说出画面或变量怎样变化；再换一组数据，让学生先预测结果。`,
        exercise: topic.task,
        sampleCode: `# ${topic.name}示例：运行后逐步跟踪关键变量和输出。\n${topic.code}`,
        resources: [],
    };
}

export function buildPythonCurriculum() {
    return pythonCurriculum.map((course) => {
        const dag: TrainingNode[] = [];
        const lessons: TrainingLesson[] = [];
        let lessonOrder = 0;
        course.stages.forEach((stage, stageIndex) => {
            const nodeId = stageIndex + 1;
            dag.push({ _id: nodeId, title: stage.title, requireNids: [], pids: [] });
            stage.lessons.forEach((title) => {
                lessonOrder += 1;
                lessons.push(makeLesson(course.key, nodeId, lessonOrder, title));
            });
        });
        return {
            ...course,
            dag,
            lessons,
            notes: Object.fromEntries(course.stages.map((stage, index) => [String(index + 1), stage.focus])),
            lessonCount: lessons.length,
        };
    });
}
