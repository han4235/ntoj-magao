import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type WikiArticle = {
    id: string;
    title: string;
    summary: string;
    source: string;
    content: string;
    scratchPreview?: boolean;
};

type WikiGroup = {
    id: string;
    title: string;
    badge?: string;
    cells: WikiArticle[];
};

const articleImage = (problemId: number, file: string, alt: string) =>
    `![${alt}](https://hydro.ac/d/magaont/p/${problemId}/file/${file})`;

function scratchGuide() {
    const source = readFileSync(join(__dirname, 'scratchblocks-writing-guide.md'), 'utf8');
    // Keep the examples copyable beside the SVG preview. Ignore fences inside Markdown examples.
    return source.replace(/^````markdown\n[\s\S]*?^````$|^```scratchblocks\n[\s\S]*?^```$/gm, (example) => (
        example.startsWith('````') ? example : ['````markdown', example, '````', '', example].join('\n')
    ));
}

function loadMarkdownDoc(filename: string) {
    const raw = readFileSync(join(__dirname, filename), 'utf8').trim();
    return raw.replace(/^#\s+[^\r\n]+\r?\n+/, '');
}

export const wikiGroups: WikiGroup[] = [
    {
        id: 'platform-rules',
        title: '规则与激励体系',
        badge: '规则文档',
        cells: [
            {
                id: 'rp-dual-track-design',
                title: '青石练习场 RP 双轨制设计文档（实力 RP + 月度活跃分）',
                summary: '详解实力 RP 降序指数加权、GESP 1~8 级与 CSP 估分对照，以及商城月度活跃分四车道规则。',
                source: '',
                content: loadMarkdownDoc('rp-dual-track-design.md'),
            },
            {
                id: 'rp-challenge-tier-design',
                title: '三科统一 RP 阶梯挑战涨分与同级破冰激励方案',
                summary: '详解 C++ / Python / Scratch 三科 d2+（≥10分）挑战部分分、作品三档审核、记录页阶梯尾款徽标与破冰紫钻机制。',
                source: '',
                content: loadMarkdownDoc('rp-challenge-tier-design.md'),
            },
            {
                id: 'diamond-reward-system-design',
                title: '紫钻激励与王者荣耀式段位晋升系统设计文档',
                summary: '完整说明紫钻双轨获取、七大段位与季度勋章、游乐场 6 款玩法规则、74 件藏品及神秘商店闪卡实物兑换机制。',
                source: '',
                content: loadMarkdownDoc('diamond-reward-system-design.md'),
            },
            {
                id: 'anti-ai-originality-verify-design',
                title: '防 AI 代写（截图/复制粘贴）与原创代码微验证设计方案',
                summary: '兼容本地 Dev-C++ / PyCharm 粘贴提交流程，详解四维异常画像、单题极速硬拦截、重点题灰区 40% 抽检、通过后 2 次普通题免检与 60 秒禁切屏微验证闭环。',
                source: '',
                content: loadMarkdownDoc('anti-ai-originality-verify-design.md'),
            },
            {
                id: 'syllabus-mastery-and-rewards-design',
                title: '考纲通关地图达标标准与紫钻激励体系设计文档',
                summary: '详解官方真题驱动四档分档 × GESP 级别三段达标梯度、已通关/快达标防倒退锁、四档紫钻三段领及 30%/60%/80% 阶梯里程碑限定称号规则。',
                source: '',
                content: loadMarkdownDoc('syllabus-mastery-and-rewards-design.md'),
            },
            {
                id: 'gesp-difficulty-rubric-design',
                title: 'GESP 三语言（C++ / Python / Scratch）等级与难度分级标准及题库体检规范',
                summary: '定义 C++ / Python 洛谷 7 级标尺与 Scratch 4 阶段 5 级标尺对照表、跨章归属与理论客观卷校验规则、以及章节由易到难自动排序与回滚机制。',
                source: '',
                content: loadMarkdownDoc('gesp-difficulty-rubric-design.md'),
            },
        ],
    },
    {
        id: 'programming-environment',
        title: '编程环境',
        badge: '操作指南',
        cells: [
            {
                id: 'scratchblocks-writing-guide',
                title: 'Scratch 积木渲染编写规范',
                summary: 'Scratchblocks 中文语法、可复制源码、渲染预览和按类别排列的积木速查表。',
                source: '',
                scratchPreview: true,
                content: scratchGuide(),
            },
            {
                id: 'noi-linux-install',
                title: 'NOI Linux 2.0 安装说明',
                summary: '使用 VirtualBox 安装 NOI Linux 2.0，了解虚拟硬盘路径、安装选项和首次启动。',
                source: 'https://hydro.ac/d/magaont/p/2036',
                content: [
                    '## 下载与准备',
                    '先准备虚拟机软件和 NOI Linux 2.0 安装镜像：',
                    '- [VirtualBox 7.2.20 Windows 安装包](https://download.virtualbox.org/virtualbox/7.2.20/VirtualBox-7.2.20-175154-Win.exe)',
                    '- [NOI Linux 2.0 下载页](https://www.noi.cn/gynoi/jsgz/2021-07-16/732450.shtml)',
                    '',
                    '## 1. 虚拟硬盘路径不要有中文',
                    '创建虚拟机或虚拟硬盘时，保存路径使用不含中文的目录。',
                    articleImage(2036, 'xWA0-7vQ47Ny34Ccj2Vhm.png', '选择虚拟硬盘路径'),
                    articleImage(2036, 'IW-PTJ2sS5eX0WAwJw8Ne.png', '设置虚拟机硬盘文件位置'),
                    articleImage(2036, 'H0z7mZP3EnLhU3p8hSEAA.png', '确认虚拟硬盘位置'),
                    '',
                    '## 2. 开机安装系统',
                    '启动虚拟机并按安装向导完成系统安装。原教程建议安装时断开网络，以免安装进度长时间停滞。',
                    '',
                    '## 3. 不要勾选“安装时下载更新”',
                    '安装选项中取消“安装时下载更新”，可以避免安装过程耗时过长。安装可能需要十分钟以上，请等待完成。',
                    articleImage(2036, 'h9e9j5srHewAY5Odxw81O.png', '选择系统安装选项'),
                    articleImage(2036, 'rZ0nCxuT9ceiZrgU0YOc6.png', '取消安装时下载更新'),
                    articleImage(2036, 'TWlLDwiwd5tKNyK6AjvCU.png', '确认安装选项'),
                    articleImage(2036, 'X8sOLcy99xL8iIxFJIApp.png', '开始安装系统'),
                    articleImage(2036, 'PKcBYfwpOMpdDz3aFJ-eA.png', '系统安装进度'),
                    articleImage(2036, '0NoBARmnCKaFzJNkedOOZ.png', '等待系统安装完成'),
                    articleImage(2036, 'CFEL1y0mzxlwLgXb-Utzr.png', '安装过程示意'),
                    articleImage(2036, 'ZSyuL8RVdLHW4mVisuIBM.png', '系统安装完成前的界面'),
                    articleImage(2036, 'ZT_pg7w2NqCrHLjmqGxfi.png', '安装耗时提示'),
                    '',
                    '## 4. 进入系统确认',
                    '安装完成后启动 NOI Linux，确认可以进入桌面。',
                    articleImage(2036, 'KFURks_8fSVwxDNor6r0u.png', '启动 NOI Linux'),
                    articleImage(2036, 'fk8sYGM_f4C45TxM4xKD-.png', '登录或首次启动界面'),
                    articleImage(2036, 'O80v56oDIAmBSyYuuiGs1.png', 'NOI Linux 桌面'),
                    articleImage(2036, 'MIaYe7NYFu76x-A1U-NVf.png', '系统桌面检查'),
                    articleImage(2036, 'xyo1_YzhZIDK-oTsaJ_mg.png', '完成首次启动'),
                ].join('\n\n'),
            },
            {
                id: 'noi-linux-usage',
                title: 'NOI Linux 2.0 操作说明',
                summary: '打开认证题目 PDF，在桌面按准考证号和题目要求整理工作目录。',
                source: 'https://hydro.ac/d/magaont/p/2038',
                content: [
                    '## 1. 进入 NOI Linux',
                    '启动虚拟机并进入 NOI Linux 桌面。',
                    articleImage(2038, 'TM1tPxGWWEwLPlH6kJkhL.png', '进入 NOI Linux 桌面'),
                    '',
                    '## 2. 打开第二轮认证题目 PDF',
                    'PDF 文件名可能因地区而不同，具体文件位置和名称以现场老师说明为准。',
                    '**1.** 在文件管理器中找到 PDF，点击鼠标右键。',
                    articleImage(2038, 'td6mxXFz-EC1KzNV0pljT.png', '右键打开题目 PDF'),
                    '**2.** 在菜单中选择 **Open**。',
                    articleImage(2038, '7HAYCGaKPv0jiFlxY3nL3.png', '选择 Open 打开文件'),
                    '**3.** 确认题目 PDF 已打开并能正常查看。',
                    articleImage(2038, 'rtKWMPbwuJOXOwfhEZ--M.png', '查看题目 PDF'),
                    '',
                    '## 3. 创建考试工作目录',
                    '浏览题目后，在桌面创建本次认证专用文件夹。通常使用认证准考证号命名；特殊情况按现场老师要求处理。',
                    '**1.** 先最小化题目 PDF 窗口，回到桌面。',
                    articleImage(2038, 'Z8fM3Duz1KtMX7_ilwTou.png', '最小化题目 PDF 窗口'),
                    '**2.** 在桌面空白处点击鼠标右键。',
                    articleImage(2038, 'YedvJ3g22NG8eTMN-cmfu.png', '在桌面空白处打开右键菜单'),
                    '**3.** 选择 **New Folder** 新建文件夹。',
                    articleImage(2038, 'tOTPcRNybiw7MGJKKZGMJ.png', '选择 New Folder'),
                    '**4.** 输入准考证号作为文件夹名称；如果现场有特别要求，则按老师说明命名。',
                    articleImage(2038, 'xSBaPuUQlBVF1QathOm6T.png', '输入考试目录名称'),
                    '**5.** 创建完成后，在准考证号文件夹内，为每道题再创建一个目录，目录名按题目要求设置。',
                    articleImage(2038, '5Q12Gj4v112kzaoSe0u1u.png', '完成准考证号目录创建'),
                    articleImage(2038, 'kYGRTKE9sxd2xermwDLFO.png', '在考号目录下创建题目目录'),
                    '**6.** 按题目要求创建四个题目文件夹。',
                    articleImage(2038, 'ZniaGpIUhHXRp53JahlpR.png', '创建题目文件夹'),
                ].join('\n\n'),
            },
            {
                id: 'codeblocks-usage',
                title: 'Code::Blocks 使用说明',
                summary: '在 NOI Linux 中创建 C++ 源文件，并用 freopen 进行文件输入输出和样例验证。',
                source: 'https://hydro.ac/d/magaont/p/2037',
                content: [
                    'NOI Linux 提供 Code::Blocks、Geany 和 Visual Studio Code 等编程工具，原教程推荐使用 Code::Blocks。',
                    '[Code::Blocks 25.03 MinGW 安装包](https://sourceforge.net/projects/codeblocks/files/Binaries/25.03/Windows/codeblocks-25.03mingw-setup.exe)',
                    '',
                    '## 新建 C++ 源文件',
                    '**1.** 点击桌面左下角的应用程序菜单，在列表中打开 Code::Blocks。',
                    articleImage(2037, 'fxYdlMgindF4Jho6RbPmI.png', '从应用程序菜单查找 Code::Blocks'),
                    '**2.** 首次启动时按提示确认，然后关闭 **Start Here** 页面。',
                    articleImage(2037, 'cy_iGUQxYgZaL8xtv8irR.png', '启动 Code::Blocks'),
                    articleImage(2037, 'U1O1FZBareqfvEAgE3Kp5.png', '确认首次启动提示'),
                    articleImage(2037, 'GmNnkMS3Ij3icu1Bi-PEB.png', '关闭 Start Here 页面'),
                    '**3.** 依次点击 **File → New → File**，选择 **C/C++ Source** 并点击 **Go**。',
                    articleImage(2037, 'CffgSXaXbk71Ch4BdH_J5.png', '从 File 菜单新建文件'),
                    articleImage(2037, '4-YPd4Ntyi5tyUme90IDm.png', '选择 C 或 C++ Source'),
                    '**4.** 按向导继续：选择 C++，再选择 **Next**。',
                    articleImage(2037, 'EgeuAIpM-0weZQPL6K6qi.png', '继续创建源文件'),
                    articleImage(2037, '-6-15a1caL23xArTqge9j.png', '选择 C++'),
                    '**5.** 将源文件保存到准考证号目录下对应的题目文件夹中。文件名按题目要求填写，并在末尾手动加上 `.cpp`。',
                    articleImage(2037, 'HSO8QwKYgGVfyzueq8zf_.png', '选择代码保存位置'),
                    articleImage(2037, 'wXjnPQgyntCwDOKLI8McE.png', '定位到准考证号目录'),
                    articleImage(2037, 'JWceaIz0GTazPq_YCUydA.png', '选择对应题目文件夹'),
                    articleImage(2037, 'A_GN0H4cimcNDeZz29jr.png', '输入程序文件名并添加 cpp 扩展名'),
                    '**6.** 点击 **Save**，再点击 **Finish** 完成源文件创建。之后可使用工具栏中的编译并运行按钮。',
                    articleImage(2037, '4BqFW5Y3qorTRBNJkrA0A.png', '保存源文件'),
                    articleImage(2037, 'vt9YT4-cC982F_Rl7c9PO.png', '完成源文件创建'),
                    articleImage(2037, 'L010DuVD2Wch4iv0VV38C.png', '编译并运行按钮'),
                    '',
                    '## 使用 freopen 进行文件读写',
                    '文件读写可以使用 `freopen` 或 `fstream`。原教程推荐用 `freopen`。它的声明在 `<cstdio>` 中；也可以使用环境提供的万能头文件。',
                    '下面以题目目录中的 `pow.in` 和 `pow.out` 为例：',
                    '```cpp\n#include <cstdio>\n\nint main() {\n    freopen("pow.in", "r", stdin);\n    freopen("pow.out", "w", stdout);\n\n    // 在这里读取输入并输出结果\n    return 0;\n}\n```',
                    '`r` 表示以读入方式打开文件，输入文件必须已经存在；`w` 表示创建或清空文件后写入输出。',
                    articleImage(2037, '1giTjBRnY5kJtk-sQuwNN.png', '包含 cstdio 的代码示例'),
                    articleImage(2037, '5F_Ls_PbCrcDYMYXEWciR.png', '使用万能头文件的代码示例'),
                    articleImage(2037, 'IBJGm07huyV6hWAatndhx.png', 'freopen 文件读写示例'),
                    '',
                    '## 创建输入文件并验证样例',
                    '**1.** 保存代码后，确认题目文件夹中有对应的 `.cpp` 文件。',
                    articleImage(2037, 'TtOUoHsECbC1NBLVgtEVu.png', '在题目目录中查看保存的 pow.cpp'),
                    '**2.** 在同一题目目录创建 `.in` 输入文件，将样例数据写入并保存。',
                    articleImage(2037, '_rDH3yuhSC5kPm3cQr1t1.png', '创建输入文件'),
                    articleImage(2037, '4tKdlZCyCYbd5fjid6aX4.png', '编辑输入文件'),
                    articleImage(2037, 'pw_fRSZG5X_zlQ-034XpT.png', '输入样例数据'),
                    articleImage(2037, '32FnqFWEt9tkobBqIqOcs.png', '保存样例输入'),
                    articleImage(2037, 'ucda9yVyy7auXh2_YkqBY.png', '确认输入文件内容'),
                    articleImage(2037, 'lfQes6Q0MvTs5wEugu27M.png', '完成输入数据保存'),
                    '**3.** 回到 Code::Blocks，点击编译并运行。',
                    articleImage(2037, 'rjq-Vw2ug909egU5zQ1eo.png', '编译并运行程序'),
                    '**4.** 运行结束后关闭终端窗口，回到题目文件夹并打开生成的 `.out` 文件。确认输出与样例一致。',
                    articleImage(2037, 'be0yrZNmYAnbiOZdV6FUY.png', '关闭运行窗口'),
                    articleImage(2037, '7qo799u6rRlZC6jsm4Lhz.png', '回到题目文件夹'),
                    articleImage(2037, 'BI6sYKiezn2zZU0-HD-2O.png', '查看生成的输出文件'),
                    '',
                    '> 提交或保存时保留题目要求的 `.cpp` 源文件。清理临时输入、输出文件时，先确认文件名，避免误删源代码。',
                ].join('\n\n'),
            },
        ],
    },
];
