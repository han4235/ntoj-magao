// Keep source wording and long source asset URLs intact for faithful curriculum import.
/* eslint-disable max-len */
export interface ScratchLessonSeed {
    sourceLessonId: number;
    title: string;
    sourceUrl?: string;
    sourceSummary?: string;
    task?: string;
    pendingSections?: string[];
    knowledge?: string[];
    outcomes?: string[];
    steps?: string[];
    tweak?: string;
    drills?: string[];
    extend?: string;
    objectives?: string[];
    methods?: string[];
    values?: string[];
    keyPoints?: string[];
    difficulties?: string[];
    materials?: { demo?: string, sourceProject?: string, create?: string, slides?: string, handout?: string };
}

export interface ScratchStageSeed {
    title: string;
    summary?: string;
    lessons: ScratchLessonSeed[];
}

export interface ScratchCourseSeed {
    key: string;
    title: string;
    packageId: number;
    grade: string;
    description: string;
    sourceUrl: string;
    sourceNote?: string;
    stages: ScratchStageSeed[];
}

const sourceLesson = (packageId: number, sourceLessonId: number) =>
    `https://s.5aqima.com/teach/course?id=${sourceLessonId}&pid=${packageId}`;

const pilotPackage = 4045;
const pilotLessonTitles: Record<number, string> = {
    40438: '拼图挑战', 40439: '海边拾贝', 40457: '海龟历险记', 40458: '勤劳的稻草人',
    40936: '松鼠觅食', 41323: '小动物回家', 41324: '播种果实', 41404: '蜜蜂乐园',
    41449: '投喂小鱼', 41977: '企鹅探险', 42110: '捕蝇草大作战', 42347: '落叶挑战',
};

const pilotCase = (lessonId: number, caseId: number, slides: string, handout: string) => ({
    demo: `https://scratch.5aqima.com/view/${caseId}`,
    sourceProject: `https://scratch.5aqima.com/scratch/case/${caseId}`,
    create: `https://scratch.5aqima.com/scratch/course?precedentId=${caseId}`,
    slides,
    handout: `https://resources.5aqima.com/resource/auxiliaryMaterials/${handout}?attname=${encodeURIComponent(`${pilotLessonTitles[lessonId]}-学生讲义word版.docx`)}`,
});

const pilotDetails: Record<number, Omit<ScratchLessonSeed, 'sourceLessonId' | 'title'>> = {
    40438: {
        sourceSummary: '欢迎来到《拼图挑战》的奇妙世界，我们化身为一位小小“拼图魔法师”，通过拖拽和拼接，唤醒沉睡的指令，让屏幕上的角色动起来！准备好开启这场指尖上的探险了吗？',
        task: '搭建积木完成挑战：1）让青海、西藏、新疆三个拼图碎片成功回到正确位置。',
        knowledge: ['当角色被点击', '滑行', '移到'],
        objectives: ['初识 Scratch 界面（舞台区、角色区、积木区、脚本区）。', '学会添加角色，掌握积木的拖拽与组合。', '认识“当角色被点击”“当绿旗被点击”事件积木。', '认识“在 1 秒内滑行到 xy”“移到 xy”运动积木。'],
        methods: ['将大问题拆成小步骤，逐个实现后再组装。', '通过试运行发现问题、修正程序并重新运行。'],
        values: ['感受编程解决生活问题的价值，激发学习兴趣。', '敢于面对代码错误，提升纠错能力与抗挫心态。', '学会分类思考，并迁移到日常学习生活。'],
        keyPoints: ['熟悉编程界面并学会添加角色。', '理解点击角色、点击绿旗事件积木。', '理解“滑行到”和“移到”的运行逻辑。'],
        difficulties: ['理解事件积木与点击事件的对应关系。', '理解滑行移动与瞬间移动的效果差异。'],
        materials: pilotCase(40438, 18317, 'c1125c0d2f4246f9be29ffd7f225223a/index.html', '29d5de99afc946a9bdfdc1d4076f7830.docx'),
    },
    40439: {
        sourceSummary: '小朋友们，你们去过海边吗？大海退潮后小螃蟹在沙滩上散步，五彩斑斓的贝壳在沙子中挖坑，海星在海边缓慢移动；一起来提起你的小桶赶海吧~',
        task: '搭建积木完成挑战：1）点击海星、贝壳收集到小桶里面；2）点击螃蟹逃跑到随机位置。',
        knowledge: ['当绿旗被点击', '移到', '大小', '在 1 秒内滑行到'],
        objectives: ['初识 Scratch 界面并学会添加角色、拖拽和组合积木。', '理解绿旗事件、角色点击事件和运动积木。'],
        methods: ['把收集贝壳任务拆成角色初始化、点击响应和移动。', '运行作品，比较固定位置与随机位置的效果。'],
        values: ['在海边拾贝情境中体验编程创作。', '通过反复尝试培养观察与调试习惯。'],
        keyPoints: ['在角色区调整大小，理解数值与角色大小的关系。', '使用“移到”记录角色位置。', '使用“滑行到随机位置”改变角色位置。'],
        difficulties: ['理解绿旗初始化与点击角色滑向小桶的程序逻辑。', '理解“随机位置”的含义。'],
        materials: pilotCase(40439, 18319, 'a36a4017fa07480694dc2d0041b8c873/index.html', '8192f14277924e01897f5c75b09ad3eb.docx'),
    },
    40457: {
        sourceSummary: '海浪边传来了微弱的呼救声，原来是一只迷路的小海龟，它正急着想要回到大海妈妈的怀抱；可是沙滩上有两只大螃蟹阻挡了回家的路，今天我们化身海洋护卫队帮小海龟完成这场回家之旅了，一起开始吧！',
        task: '点击绿旗让小海龟回到开始位置；点击小海龟后向前移动 10 步并切换下一个造型。',
        knowledge: ['当角色被点击', '移动 10 步', '下一个造型'],
        objectives: ['掌握移动积木，并知道修改数值会改变角色每次移动的距离。', '理解一个角色可以拥有多个造型。', '掌握下一个造型积木，并组合移动与造型切换表现爬行动作。'],
        methods: ['分解“小海龟回到大海”的移动任务。', '修改移动步数，比较移动距离。', '组合移动与造型切换并测试爬行动作。'],
        values: ['在帮助小海龟回家的情境中培养关爱海洋动物的意识。', '主动检查并耐心调试移动和造型问题。', '通过独立完成作品增强分析和解决问题的信心。'],
        keyPoints: ['通过修改数字改变每次移动距离。', '理解角色与造型的关系。', '组合移动与下一个造型表现爬行动作。'],
        difficulties: ['理解“移动”和“滑行到”的区别。', '区分角色与造型，理解多个造型连续切换会形成动态效果。'],
        materials: pilotCase(40457, 18335, 'b3d6bc2e69ff4e07a50b98a5b96ecf8a/index.html', '3594d675463248f79e6985cb8bbf53c0.docx'),
    },
    40458: {
        sourceSummary: '秋天到了金灿灿的稻田马上就要丰收了，可是有一些贪吃的小鸟正在偷偷啄食水稻！使用按键让稻草人动起来，挥动双臂把这些小鸟赶跑吧~',
        task: '点击上下左右方向键，控制稻草人驱赶小鸟。',
        knowledge: ['按下……键', '面向方向', '下一个造型', '移动'],
        objectives: ['复习移动积木、多个造型和下一个造型积木。', '添加并调整稻草人角色，认识舞台中心 x:0、y:0。', '理解按键事件和面向方向积木，使用方向键控制角色。'],
        methods: ['修改 x、y 数值，将稻草人定位到舞台中央。', '对应方向键与方向积木，分步测试。', '把上下方向程序迁移到左右方向。'],
        values: ['在保护稻田的情境中体会编程用途，增强爱惜粮食的意识。', '通过独立完成方向控制培养专注和坚持。', '通过观察交流增强分析和解决问题的信心。'],
        keyPoints: ['理解按键事件与键盘按键的关系。', '使用方向转盘控制角色朝向。', '掌握“按键事件→改变方向”的结构并迁移到四个方向。'],
        difficulties: ['理解事件积木只负责触发，还需要动作积木完成行为。', '正确设置方向并迁移完整控制程序。'],
        materials: pilotCase(40458, 18336, '47d25153e6c444d89583941fcd9b3a7b/4-%E5%8B%A4%E5%8A%B3%E7%9A%84%E7%A8%BB%E8%8D%89%E4%BA%BA%20(Published)/index.html', '34596fc4ba7347928880f42e9a7bf8fd.docx'),
    },
    40936: {
        sourceSummary: '绿油油的草地上出现了美味的红浆果和松果，住在树洞里的小松鼠肚子饿得咕咕叫了，不过森林里太大了它不知道怎么走，我们来帮它收集这些美味的食物吧！',
        task: '点击绿旗让松鼠出现在树洞口；按上下左右键，让松鼠移动到果实的位置。',
        knowledge: ['当按键按下', '切换造型', '面向方向', '移动', '旋转方式'],
        objectives: ['理解按键、切换造型、面向方向、移动和旋转方式积木。', '掌握四个方向值 0、180、-90、90。', '建立绿旗初始化脚本和四组方向键移动脚本。'],
        methods: ['观察造型、面向方向和旋转方式对角色的影响。', '提炼“按键—造型—方向—移动”方法，并迁移到四个方向。', '反复测试并修正程序。'],
        values: ['体验用编程帮助小松鼠觅食的乐趣。', '面对方向或造型错误主动检查、耐心调试。', '在双角色拓展活动中培养合作和规则意识。'],
        keyPoints: ['建立“按键—造型—面向—移动”结构。', '掌握四个方向值并匹配造型和移动方向。', '通过运行结果定位问题。'],
        difficulties: ['区分面向方向、旋转方式和切换造型控制的属性。', '迁移四向脚本，并把初始化信息集中到绿旗脚本。'],
        materials: pilotCase(40936, 18419, '127ee47cb92445a9ba628d8ee8d854e8/5-%E6%9D%BE%E9%BC%A0%E8%A7%85%E9%A3%9F%20(Published)/index.html', 'ae95a05f3e514ca0bdacf1b7929398ba.docx'),
    },
    41323: {
        sourceSummary: '有一群小动物们迷路了，它们不知道怎么回到自己的舒适小家，请小朋友们帮助这些小动物回到自己的家吧~',
        task: '添加时空漩涡特效，使用左右按键控制场景切换，帮助小动物回家。',
        knowledge: ['背景', '特效', '背景切换', '等待', '清除图形特效'],
        objectives: ['添加、查看背景并删除多余空白背景。', '理解背景切换、特效、清除和等待的作用。', '用左右方向键完成“时空隧道”程序。'],
        methods: ['观察特效、切换、等待和清除积木的执行顺序。', '调整等待位置和数值，比较传送门效果。', '将右键程序迁移到左键程序并测试。'],
        values: ['在帮助小动物回家的情境中关心动物生活环境。', '主动排查特效和背景问题，养成有序调试习惯。', '独立完善作品并体验创作成就感。'],
        keyPoints: ['管理本课背景，区分添加背景和添加角色。', '组合背景切换、图形特效与等待积木。'],
        difficulties: ['理解切换背景不会自动清除已有图形特效。', '理解等待要放在切换背景之后、清除特效之前。'],
        materials: pilotCase(41323, 18584, '9b774f98f01d46e2a4cbc39cb008604d/6-%E5%B0%8F%E5%8A%A8%E7%89%A9%E5%9B%9E%E5%AE%B6%20(Published)/index.html', 'ce05d992d0564375ade35d2a3e215f47.docx'),
    },
    41324: {
        sourceSummary: '小花园里面有一颗神奇的种子，这颗种子有什么奇妙之处呢？请你帮助花园中的小朋友收集营养水滴，让种子快快长大吧！',
        pendingSections: ['创作任务原文', '逐步课堂活动流程', '课堂练习原文', '教案原件', '教学演示视频', '本地化课件副本'],
        knowledge: ['当按下按键', '移动', '下一个造型', '旋转方式'],
        objectives: ['添加背景和角色并调整角色大小。', '使用绿旗、移到和左右翻转积木。', '用方向键控制左右行走并切换造型。'],
        methods: ['按“场景—初始化—移动”拆分任务。', '比较旋转方式，迁移脚本并测试。'],
        values: ['体验用编程解决问题的乐趣。', '养成观察现象、耐心调试的习惯。'],
        keyPoints: ['建立绿旗初始化和左右按键移动脚本。', '理解左右翻转适合角色横向移动。', '组合下一个造型与移动表现行走。'],
        difficulties: ['区分任意旋转、左右翻转和不可旋转。', '安排面向方向、下一个造型和移动的顺序。', '迁移左右脚本并保持按键与方向一致。'],
        materials: pilotCase(41324, 18588, '41d2aaef244647c3b4919c5c4dac1afe/index.html', 'a5160e6f7b4c43b5ac40aca6c3aae6d9.docx'),
    },
    41404: {
        sourceSummary: '小花园里面有一只勤劳的小蜜蜂在采集花粉，但是花园里的花朵太多了，它不知道哪些花粉在哪，请你帮助它采集一下吧~',
        task: '点击小蜜蜂，帮助它成功收集十份花粉。',
        knowledge: ['当角色被点击', '移到鼠标指针', '重复执行', '下一个造型', '循环播放声音'],
        objectives: ['添加花园背景和小蜜蜂角色并调整大小。', '理解绿旗、角色点击、移到鼠标指针和重复执行积木。', '用下一个造型制作飞行动画，并让舞台循环播放 BeeFly。'],
        methods: ['把作品拆分为起点设置、跟随鼠标、切换造型和背景音乐。', '通过运行、观察和倾听比较一次执行与重复执行。', '根据现象定位对象和积木并逐步调试。'],
        values: ['在采集花粉的情境中关注昆虫与花园环境。', '通过反复测试和修正培养耐心、细致的态度。'],
        keyPoints: ['配合角色点击与移到鼠标指针。', '将重复执行用于持续跟随和切换造型。', '在舞台脚本中循环播放背景音乐。'],
        difficulties: ['判断脚本应写在角色还是舞台。', '理解放入重复执行内部的积木会连续运行。', '区分一次播放和循环播放背景音乐。'],
        materials: pilotCase(41404, 18626, '642c842242e74b7e9288237c257f0d9d/index.html', '1f8b174cf7b54d45af2317d3a142bcb7.docx'),
    },
    41449: {
        sourceSummary: '海底世界有一些正在觅食的小鱼，请你想办法操作一个神奇的自动喂食器，喂饱这些小鱼吧~',
        task: '通过左右方向键控制喂食器转动，同时按下按键发射食物投喂游来游去的小鱼。',
        knowledge: ['碰到边缘就反弹', '造型', '旋转', '等待'],
        objectives: ['用碰到边缘就反弹让小鱼持续游动。', '用左右方向键和转动积木控制喂食器。', '将游动与摆尾分成两串绿旗程序。'],
        methods: ['按运行现象逐步补全持续游动、反弹、姿态和摆尾功能。', '把两件事拆成两串程序，比较步数、等待和转动角度。', '把左转方法迁移到右转并运行检查。'],
        values: ['在投喂小鱼的情境中体会珍惜食物。', '耐心观察运行问题，愿意尝试修改并分享发现。'],
        keyPoints: ['将移动和反弹放入循环。', '用两串绿旗程序分别控制游动和摆尾。', '理解左右转积木和转动角度。'],
        difficulties: ['理解等待会暂停同一串程序，并用程序分工消除游动停顿。', '区分从当前方向旋转与面向固定方向。'],
        materials: pilotCase(41449, 18651, 'eef59239008948d79e9019b4ea9b0cfa/index.html', '4eede332b68b491f9ae397f01c384df2.docx'),
    },
    41977: {
        sourceSummary: '小企鹅来到大海寻找食物，却遇到了浮冰。请你用←、→方向键控制企鹅躲开浮冰、捕捉小鱼，并在碰到浮冰时让它变晕结束本轮游戏吧~',
        task: '让企鹅持续游泳；碰到浮冰后变晕；持续检测碰撞并在变晕后停止全部脚本。',
        knowledge: ['造型切换', '条件判断', '碰到侦测', '循环', '停止全部脚本'],
        objectives: ['用指定造型切换让企鹅持续游泳。', '用条件判断和碰到侦测实现碰冰变晕。', '用循环持续检测，换晕后停止全部脚本。'],
        methods: ['按准备、躲冰和碰撞处理逐步搭建程序。', '比较运行效果，查找误切造型和漏检原因。', '每次修改一处并运行验证。'],
        values: ['在躲冰捕鱼中体会观察与避险的重要性。', '耐心调试并愿意分享修改理由。'],
        keyPoints: ['把碰到侦测放进条件槽。', '把如果那么放进重复执行持续检查碰撞。', '先切换晕倒造型，再停止全部脚本。'],
        difficulties: ['区分只判断一次与持续判断，理解循环和条件嵌套。', '理解并行游泳程序会继续切换造型，正确安排停止顺序。'],
        materials: pilotCase(41977, 18787, '23cbf24169eb402abd53338e083a20d0/index.html', 'b354ec845fd34feaa779375ec23acc63.docx'),
    },
    42110: {
        sourceSummary: '窗边的捕蝇草要吃掉飞来的小虫子，当小虫子碰到捕蝇草时，请你点击它完成捕食，帮助捕蝇草快快长大吧~',
        task: '用左右方向键控制小虫飞行；点击捕蝇草完成捕食，使其闭合、等待、长大再打开；每只加 1 分，满十分成功。',
        knowledge: ['点击事件', '条件判断', '将大小增加', '将大小设为', '计分变量'],
        objectives: ['用点击事件和条件判断完成闭合、等待和打开。', '用“将大小增加”实现捕食后长大。', '用“将大小设为”在绿旗启动时恢复大小。'],
        methods: ['按捕食、长大和复位分步搭建并测试。', '对比连续运行结果，区分增加量与固定大小。', '迁移第一棵捕蝇草的方法完成其他角色。'],
        values: ['观察捕虫时机，体验编程控制植物动作的乐趣。', '愿意反复尝试并交流修改方法。'],
        keyPoints: ['区分增加大小的增量和设定大小的固定值。', '捕食后增加大小，并在绿旗启动时复位位置和大小。'],
        difficulties: ['按点击时机判断，区分条件内捕食动作和条件外打开动作。', '迁移到新角色时使用对应造型和位置。'],
        materials: pilotCase(42110, 18874, '6f1dc218239542488301f35406b17f5a/index.html', 'a8e8936a403645a88474528231c3f97d.docx'),
    },
    42347: {
        sourceSummary: '秋天到啦，枫叶在森林里慢慢飘落。请你先让枫叶一直飘、碰到边缘就换个位置，再做到点击枫叶后藏起来、响一声、换个地方重新出现。60 秒内点中 20 分就成功，快来挑战吧~',
        task: '让枫叶持续飘落、碰到边缘就换位置；点击枫叶后隐藏、播放声音、换个位置再显示，60 秒内点中 20 分即成功。',
        knowledge: ['重复执行', '碰到边缘', '移到随机位置', '隐藏', '显示', '播放声音等待播完'],
        objectives: ['用隐藏和显示控制枫叶显隐。', '用循环和触边判断让枫叶持续飘落。', '按顺序实现声音提示、随机换位和显示。'],
        methods: ['先试运行，再根据现象定位并修改程序。', '走读移动与触边判断，理解循环执行。', '比较显示按钮与显示积木的作用。'],
        values: ['在观察和点击挑战中保持耐心、专注。', '主动测试并与同伴交流程序改进方法。'],
        keyPoints: ['使用隐藏、显示积木控制角色可见状态。', '点击后依次隐藏、播放声音、随机换位和显示。'],
        difficulties: ['把移动和触边判断放入循环，实现持续飘落。', '分清显隐与位置变化，并根据运行现象调整顺序。'],
        materials: pilotCase(42347, 18950, '71c8df8061ee46a1b5b3e6058e68bcc5/index.html', 'df6757f1f4034df38c117dbb9e3387c1.docx'),
    },
};

const adventureLesson: Omit<ScratchLessonSeed, 'sourceLessonId' | 'title'> = {
    sourceSummary: '把海洋背景和一条鱼放上舞台，点绿旗，鱼自己滑到一个新地方。',
    knowledge: ['当绿旗被点击', '在 1 秒内滑行到随机位置'],
    outcomes: [
        '舞台上有海洋背景，至少有一条鱼',
        '点绿旗后，这条鱼在 1 秒内滑到一个新位置',
    ],
    steps: [
        '选一张海洋背景',
        '选一条鱼，拖到舞台上',
        '把「当绿旗被点击」和「在 1 秒内滑行到随机位置」接在一起',
        '点绿旗，看鱼是不是自己滑走',
    ],
    tweak: '把 1 秒改成 3 秒，再点一次绿旗。鱼变快了，还是变慢了？',
    drills: [
        '再加一条鱼，点绿旗它也会滑走。',
        '把滑行时间改成 0.5 秒，说出和 1 秒有什么不一样。',
        '把绿旗积木拿掉，再点绿旗，鱼还动不动？',
    ],
    extend: '再加一只水母，点绿旗后水母也会自己滑走。角色可以换，积木结构不换。',
    objectives: ['学会添加背景和角色。', '知道点绿旗程序才会运行。', '会用滑行积木让角色动起来。'],
    methods: ['先看做完的样子，再按四步自己搭。', '只改一个数，让学生说出快慢。'],
    values: ['愿意点一次绿旗，看角色有没有动。'],
    keyPoints: ['背景和角色都要出现在舞台上。', '绿旗积木和滑行积木要接在一起。'],
    difficulties: ['两块积木没接上时，点绿旗鱼不会动。'],
};

function lessons(rows: Array<[number, string]>, detailed = false) {
    return rows.map(([sourceLessonId, title]) => ({
        sourceLessonId,
        title,
        ...(detailed ? pilotDetails[sourceLessonId] : {}),
    }));
}

export const scratchCourses: ScratchCourseSeed[] = [
    {
        key: 'blue-planet-2',
        title: '蓝色星球2.0',
        packageId: pilotPackage,
        grade: '小学1年级',
        description: '图形化编程启蒙课程，适合小学1年级零基础学员学习。课程案例丰富有趣，注重启发式引导，让学员发挥想象，爱上创作~',
        sourceUrl: 'https://s.5aqima.com/teach/package?id=4045',
        sourceNote: '源站课程列表标示“1阶段、5次课”，课包详情标示“2阶段、5次课”，课包目录实际列出2个阶段、12个课目。为保留逐课目录，按12个课目导入；课次统计差异待源站确认。',
        stages: [
            { title: '智慧小乐园', summary: '角色、背景、运动、造型、事件', lessons: lessons([[40438, '拼图挑战'], [40439, '海边拾贝'], [40457, '海龟历险记'], [40458, '勤劳的稻草人'], [40936, '松鼠觅食'], [41323, '小动物回家'], [41324, '播种果实']], true) },
            { title: '模块二', lessons: lessons([[41404, '蜜蜂乐园'], [41449, '投喂小鱼'], [41977, '企鹅探险'], [42110, '捕蝇草大作战'], [42347, '落叶挑战']], true) },
        ],
    },
    {
        key: 'blue-planet',
        title: '蓝色星球',
        packageId: 631,
        grade: '1年级及以上',
        description: '图形化编程入门课程，适合小学1-2年级零基础学员学习。课程案例丰富有趣，循序渐进，帮学员逐步掌握编程思维，并创作属于自己的作品~',
        sourceUrl: 'https://s.5aqima.com/teach/package?id=631',
        stages: [
            { title: '运动与外观', summary: '掌握背景、角色外观和运动', lessons: lessons([[5205, '探险之旅'], [5370, '海边拾贝'], [5382, '播种果实'], [5624, '海洋相册'], [5888, '风车花园'], [5929, '鲨鱼巡游'], [5979, '发光水母']]) },
            { title: '循环与分支', lessons: lessons([[6034, '小猫钓鱼'], [6112, '海星觅食'], [6550, '小兔回家'], [6585, '水母跳跳'], [6956, '海底跑酷'], [7123, '海洋泡泡'], [7124, '大鱼吃小鱼']]) },
            { title: '广播与声音', lessons: lessons([[7567, '生日贺卡（上）'], [7614, '生日贺卡（下）'], [7805, '动听音乐'], [7894, '音乐大师'], [8499, '幸运盲盒（上）'], [8544, '幸运盲盒（下）'], [8856, '学海拾遗']]) },
            { title: '画笔模块', lessons: lessons([[9566, '画笔连线'], [9698, '趣味填色画'], [10378, '沙漠变绿洲'], [11024, '糖饼印花'], [12076, '创意七巧板'], [12322, '颜色大挑战'], [12510, '宝石矿工']]) },
            { title: '克隆与变量', lessons: lessons([[14048, '光梦捕手传说'], [14847, '飞行大师'], [15515, '果蔬达人'], [16063, '动物消消乐'], [16630, '百步穿杨'], [17552, '豌豆保卫战（上）'], [17557, '豌豆保卫战（下）']]) },
            { title: '综合应用创作', lessons: lessons([[18210, '打地鼠'], [18352, '几何跑酷'], [18702, 'AR钢琴'], [19044, '四季变换'], [19171, '温故知新']]) },
        ],
    },
    {
        key: 'colorful-world-2',
        title: '多彩世界2.0',
        packageId: 1369,
        grade: '3年级及以上',
        description: '适用于零基础、具备一定数学和思维能力的学员（三年级及以上最佳）。课程涵盖图形化编程的基础知识，包括坐标、判断与循环、广播、克隆、列表等知识。通过动手进行案例创作，逐步培养编程思维，养成分析问题和解决问题的能力！',
        sourceUrl: 'https://s.5aqima.com/teach/package?id=1369',
        stages: [
            { title: '运动与造型', lessons: lessons([[212, '神秘森林'], [213, '花之精灵'], [217, '森林巡逻'], [216, '森林卫士'], [219, '采蘑菇'], [221, '萤火之夜'], [220, '捉迷藏']]) },
            { title: '判断与侦测', lessons: lessons([[13107, '森林音乐会'], [13108, '逃离大角星'], [13110, '躲避糖果雨'], [13194, '探索宇宙'], [13211, '突出重围'], [13225, '绝地反击'], [13234, '寻找目的地']]) },
            { title: '画笔与广播', lessons: lessons([[13581, '收集水果'], [13582, '画板涂鸦'], [14213, '装扮圣诞树'], [14240, '综合练习（一）'], [14346, '黄沙迷宫'], [14347, '摇摆飞行'], [14393, '石头守卫']]) },
            { title: '数学运算与克隆', lessons: lessons([[14412, '躲避捣蛋鬼'], [14447, '飞鼠游戏'], [14567, '宝石探秘'], [14667, '保护候鸟群'], [14740, '水中嬉戏'], [14806, '光源躲避'], [14818, '照亮海底']]) },
            { title: '克隆与变量高阶', lessons: lessons([[14912, '跃动石柱'], [15002, '火山之行'], [15296, '天降正义'], [15308, '水果狂欢'], [15427, '麦田之旅'], [15749, '拯救同伴'], [16147, '正方形排列']]) },
            { title: '列表与综合应用', lessons: lessons([[16565, '点餐助手'], [16566, '魔幻骰子'], [16686, '记忆挑战'], [16756, '地精挑战'], [16838, '综合练习（二）']]) },
        ],
    },
    {
        key: 'creative-park',
        title: '创想乐园',
        packageId: 61,
        grade: '进阶学年',
        description: '图形化编程的提升学年课程，适用于已完成基础学年课程的学员进行学习。掌握了图形化编程基础知识之后，一起来探索更多好玩有趣的内容。在制作案例的同时，不断加强解决问题能力和创新思维，让自己的编程能力更上一层楼。',
        sourceUrl: 'https://s.5aqima.com/teach/package?id=61',
        stages: [
            { title: '基础知识综合', lessons: lessons([[562, '赛前准备'], [563, '兵贵神速'], [564, '双人竞赛'], [565, '趣味道具'], [566, '龟兔的故事'], [567, '智斗商人（上）'], [568, '智斗商人（下）']]) },
            { title: '变量与列表进阶', lessons: lessons([[578, '水果分类'], [579, '装货能手（上）'], [580, '装货能手（下）'], [581, '大漠乐章（上）'], [582, '大漠乐章（中）'], [583, '大漠乐章（下）'], [584, '保卫货物']]) },
            { title: '自制积木进阶', lessons: lessons([[623, '森林迷宫'], [624, '森林之光'], [625, '拯救行动'], [626, '背水一战'], [627, '不速之客'], [628, '胜利逃亡'], [629, '反戈一击']]) },
            { title: '逻辑思维挑战', lessons: lessons([[660, '冰壶球竞赛'], [661, '最强大胃王'], [662, '汽车竞速赛'], [663, '图形大匹配'], [664, '眼力大比拼（上）'], [665, '眼力大比拼（下）'], [666, '双人坦克']]) },
            { title: '画笔与运动进阶', lessons: lessons([[669, '智能面板'], [670, '神笔马良'], [671, '记忆画笔'], [672, '蚂蚁小课堂（上）'], [673, '蚂蚁小课堂（下）'], [674, '守护神殿（上）'], [675, '守护神殿（下）']]) },
            { title: '嵌套与克隆进阶', lessons: lessons([[677, '排列糖果'], [678, '手动排序'], [679, '选择排序'], [680, '冒泡排序'], [681, '通关秘籍'], [682, '温故知新'], [683, '插入排序']]) },
        ],
    },
].map((course) => ({
    ...course,
    stages: course.stages.map((stage) => ({
        ...stage,
        lessons: stage.lessons.map((lesson) => {
            const sheet = course.packageId === 631 && lesson.sourceLessonId === 5205 ? adventureLesson : {};
            const outcomes = sheet.outcomes || lesson.outcomes || [];
            return {
                ...lesson,
                ...sheet,
                sourceSummary: sheet.sourceSummary || lesson.sourceSummary || '',
                outcomes,
                steps: sheet.steps || lesson.steps || [],
                tweak: sheet.tweak || lesson.tweak || '',
                drills: sheet.drills || lesson.drills || [],
                extend: sheet.extend || lesson.extend || '',
                task: outcomes.length ? outcomes.join('\n') : (lesson.task || ''),
                knowledge: sheet.knowledge || lesson.knowledge || [],
                sourceUrl: sourceLesson(course.packageId, lesson.sourceLessonId),
            };
        }),
    })),
}));

export function scratchLessonCount(course: ScratchCourseSeed) {
    return course.stages.reduce((sum, stage) => sum + stage.lessons.length, 0);
}
