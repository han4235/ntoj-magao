适用于青石练习场 Scratch 题目的题面、题解和分阶段解题引导。题目需带有 `Scratch` 标签，正文使用 Markdown 的 `scratchblocks` 代码围栏。下文的示例含围栏，可以直接复制到编辑器。

本文依据本站内置的 **Scratchblocks 3.7.0** 和简体中文词表。它把文本画成积木图，不运行脚本，也不检查角色名、变量名、素材或硬件是否存在。代码旁的预览由本站渲染器生成。文末有按类别排列的积木速查表。

## 1. 按展示目的决定怎么分组

- **介绍新积木：** 每块积木各用一对代码围栏，页面会分别渲染。当前渲染器会去掉围栏内部的空行，只在积木之间加空行仍可能把它们接成一串。
- **展示完整脚本：** 一段脚本用一个围栏，按实际执行顺序一行写一块。事件积木放在开头，循环和判断的内部缩进两个空格。
- **同一角色有多段独立脚本：** 每段脚本用一个围栏，并在围栏外写上小标题，例如「绿旗初始化」「按下上方向键」。

## 2. 按积木形状写参数

| 要写的内容 | 写法 | 示例 |
| --- | --- | --- |
| 数值输入 | 用半角圆括号 `( )`，负数用半角减号 | `将y坐标增加 (-5)` |
| 下拉选项 | 用半角方括号 `[选项 v]`，`v` 前留一个空格 | `停止 [全部 v]` |
| 普通文字输入 | 用半角方括号 `[文字]`，末尾不加 `v` | `说 [你好！]` |
| 真假判断 | 用半角尖括号 `<条件>` | `<按下 [空格 v] 键?>` |
| 运动、停止等指令 | 整行直接写，不加外层尖括号 | `移到 x: (131) y: (-40)` |

中文指令以项目的 [简体中文词表](/static/scratchblocks/zh-cn.json) 为准。词表中的 `%1`、`%2` 是参数占位符，正文要换成实际输入。例如 `将y坐标增加 %1` 写成 `将y坐标增加 (5)`。坐标、问号、冒号和括号按词表及示例使用半角字符。

### 形状、空槽和嵌套

| 语法 | 用途 | 例子 |
| --- | --- | --- |
| 一行普通指令 | 可上下连接的积木 | `移动 (10) 步` |
| 事件行 | 脚本顶部的帽形积木 | `当 @greenFlag 被点击` |
| 终止行 | 末尾没有连接凸口 | `停止 [全部 v]` |
| `(积木)` | 圆形取值积木，可放进另一个输入槽 | `将y坐标设为 ((y 坐标) + (5))` |
| `<积木>` | 尖角真假积木，可放进判断槽 | `等待 <按下 [空格 v] 键?>` |
| `[]`、`()`、`<>` | 空文字、空圆形输入和空条件 | `说 []`、`移动 () 步`、`等待 <>` |
| `(选项 v)` | 圆形菜单，如方向或音符 | `面向 (90 v) 方向` |
| `[#RRGGBB]` | 颜色槽 | `将笔的颜色设为[#0088ff]` |
| `@greenFlag`、`@turnLeft`、`@turnRight` | 图标 | `右转 @turnRight (15) 度` |
| `// 说明` | 注释，可附在积木末尾 | `移动 (10) 步 // 走一步` |
| `\]`、`\)`、`\>` | 把边界字符写成普通文字 | `说 [标签\]已关闭]` |

嵌套时每个输入只包自己的一层。例如 `((得分) + (1))` 表示一个加法取值块，里面是变量 `(得分)` 和数字槽 `(1)`。比较式用 `<(得分) > (9)>`，外层尖括号标记整个真假积木；比较符两侧留空格。左右方向用 x，上下方向用 y。

```scratchblocks
当 @greenFlag 被点击
将 [得分 v] 设为 (0)
将y坐标设为 ((y 坐标) + (5))
面向 (90 v) 方向
如果 <<(得分) > (9)> 或 <按下 [空格 v] 键?>> 那么
  说 [达标！]
否则
  说 (连接 [得分：] 和 (得分))
end
```

### 显式指定类别、形状和差异

有歧义的语句可用 `:: 类别` 指定外观，如 `<[得分记录 v] 包含 [10] ? :: list>`。说明图中的占位块也可同时指定形状，例如 `执行本步 :: grey stack`。常用类别名：`motion`、`looks`、`sound`、`events`、`control`、`sensing`、`operators`、`variables`、`list`、`custom`、`pen`、`grey`。可用形状名有 `hat`、`cap`、`stack`、`boolean`、`reporter`、`ring`、`cat`。用 `:: #RRGGBB` 可指定显示颜色。覆盖只改变图的外观，不能把自造名称变成 Scratch 中可拖入的真实积木。

行首 `+` 和 `-` 用于显示增删差异；写负数请放在圆括号内，如 `(-5)`。中文默认用本站词表，英文可用原版 Scratchblocks 写法。正文说明放到围栏外；用 `// 舞台` 或 `// 角色：小猫` 开头也可生成分区标题，但两段完整脚本仍建议分成两个围栏。

```scratchblocks
移动 (10) 步 // 先向前走
+ 将y坐标增加 (5)
- 将x坐标增加 (5)
执行本步 :: grey stack
教学标记 :: #476b9c stack
```

### 自制积木：定义、输入和调用

`定义` 后写积木名称；定义行中的 `[文字]`、`(数字)`、`<条件>` 表示三种输入。引用文字和数字参数时用圆形取值，引用真假参数时用尖括号。把定义和调用放在同一解析片段时，解析器才有机会根据定义自动识别调用；分别展示时可给调用行加 `:: custom`，给参数引用加 `:: custom-arg`。

```scratchblocks
定义 前进 (步数)
移动 (步数) 步
```

```scratchblocks
当 @greenFlag 被点击
前进 (20) :: custom
```

### 补充示例：列表与画笔

```scratchblocks
当 @greenFlag 被点击
删除 [得分记录 v] 的全部项目
将 (10) 加入 [得分记录 v]
说 ([得分记录 v] 的第 (1) 项)
全部擦除
将笔的颜色设为[#0088ff]
落笔
移动 (20) 步
抬笔
```

## 3. 示例：逐块介绍新积木

下面五块积木各自显示。这里用 `y` 演示上下移动；左右移动使用 `x`。

````markdown
### 新积木

```scratchblocks
<按下 [空格 v] 键?>
```

```scratchblocks
移到 x: (131) y: (-40)
```

```scratchblocks
将y坐标增加 (5)
```

```scratchblocks
将y坐标增加 (-5)
```

```scratchblocks
停止 [全部 v]
```
````

## 4. 示例：展示完整脚本

绿旗点击后把角色放回起点，然后检查空格键 20 次。每次按住空格就向上移动 5，每轮等待 0.1 秒。

````markdown
### 角色：小猫

```scratchblocks
当 @greenFlag 被点击
移到 x: (131) y: (-40)
重复执行 (20) 次
  如果 <按下 [空格 v] 键?> 那么
    将y坐标增加 (5)
  end
  等待 (0.1) 秒
end
```
````

第一个 `end` 结束「如果」，第二个结束「重复执行」。单块积木、事件、停止指令都不需要自己的 `end`。所有 C 形积木都明确写 `end`；`否则` 只换分支，整条条件只写一个 `end`。无限循环、条件循环和等待条件分别写成下面这样：

```scratchblocks
重复执行
  移动 (10) 步
  碰到边缘就反弹
end
```

```scratchblocks
等待 <按下 [空格 v] 键?>
重复执行直到 <碰到 [边缘 v] ?>
  移动 (10) 步
end
```

### 渲染对照：独立展示与串接

下列源码在不同围栏中，预览也分开。把两行放在**同一个**围栏中，就会形成一段可上下连接的积木图。

```scratchblocks
移到 x: (131) y: (-40)
```

```scratchblocks
将y坐标增加 (-5)
```

```scratchblocks
移到 x: (131) y: (-40)
将y坐标增加 (-5)
```

## 5. 常见错误

| 现象 | 检查和修正 |
| --- | --- |
| 出现红色尖角积木 | 通常是语句没匹配到词表。例如把 `<移到 x: (131) y: (-40)>` 改成 `移到 x: (131) y: (-40)`。 |
| 按键积木识别失败 | 把 `<按下空格键 ?>` 改成 `<按下 [空格 v] 键?>`，保留下拉选项和半角问号。 |
| 数字没有显示成输入槽 | 把 `将 y 坐标增加-5` 改成 `将y坐标增加 (-5)`。 |
| 几条指令连在一起 | 如果是独立展示，把它们拆到不同的 `scratchblocks` 围栏。 |
| 末尾多出橙色 `end` | 删除没有对应循环或判断的 `end`。 |
| 页面只显示原始代码 | 先确认题目有 `Scratch` 标签、围栏语言是 `scratchblocks`，并在实际发布位置查看渲染结果。 |

发布前检查：独立积木是否分开、完整脚本的嵌套是否正确、颜色和形状是否符合积木类别、坐标轴和数值是否与课件或参考项目一致。

## 6. 按类别查积木

每行列出解析器收录的一个积木及其源码示例。复制一行到 `scratchblocks` 围栏；遇到 C 形开头须补上内部指令和 `end`。示例里的「示例」是下拉项或文字占位，请换成实际的角色、变量、选项或素材。扩展积木可画出来，并不表示课程编辑器已安装该扩展。

带「英文写法」的条目使用英文回退；带「同名」或「未识别」的条目是当前解析器限制，不能保证画出对应的扩展积木。

分类：[运动](#%E8%BF%90%E5%8A%A8) · [外观](#%E5%A4%96%E8%A7%82) · [声音](#%E5%A3%B0%E9%9F%B3) · [事件](#%E4%BA%8B%E4%BB%B6) · [控制](#%E6%8E%A7%E5%88%B6) · [侦测](#%E4%BE%A6%E6%B5%8B) · [运算](#%E8%BF%90%E7%AE%97) · [变量](#%E5%8F%98%E9%87%8F) · [列表](#%E5%88%97%E8%A1%A8) · [画笔](#%E7%94%BB%E7%AC%94) · [音乐](#%E9%9F%B3%E4%B9%90) · [视频侦测](#%E8%A7%86%E9%A2%91%E4%BE%A6%E6%B5%8B) · [文字朗读](#%E6%96%87%E5%AD%97%E6%9C%97%E8%AF%BB) · [翻译](#%E7%BF%BB%E8%AF%91) · [Makey Makey](#makey-makey) · [micro:bit](#micro%3Abit) · [LEGO EV3](#lego-ev3) · [LEGO WeDo 2.0](#lego-wedo-2.0) · [LEGO BOOST](#lego-boost) · [Go Direct 力与加速度](#go-direct-%E5%8A%9B%E4%B8%8E%E5%8A%A0%E9%80%9F%E5%BA%A6) · [人脸侦测](#%E4%BA%BA%E8%84%B8%E4%BE%A6%E6%B5%8B) · [文档专用积木](#%E6%96%87%E6%A1%A3%E4%B8%93%E7%94%A8%E7%A7%AF%E6%9C%A8) · [旧版兼容积木](#%E6%97%A7%E7%89%88%E5%85%BC%E5%AE%B9%E7%A7%AF%E6%9C%A8)

### 运动

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `MOTION_MOVESTEPS` | `移动 (1) 步` | — |
| `MOTION_TURNRIGHT` | `右转 @turnRight (1) 度` | — |
| `MOTION_TURNLEFT` | `左转 @turnLeft (1) 度` | — |
| `MOTION_POINTINDIRECTION` | `面向 (1 v) 方向` | — |
| `MOTION_POINTTOWARDS` | `面向 [示例 v]` | — |
| `MOTION_GOTOXY` | `移到 x: (1) y: (2)` | — |
| `MOTION_GOTO` | `移到 [示例 v]` | — |
| `MOTION_GLIDESECSTOXY` | `在 (1) 秒内滑行到 x: (2) y: (3)` | — |
| `MOTION_GLIDETO` | `在 (1) 秒内滑行到 [示例 v]` | — |
| `MOTION_CHANGEXBY` | `将x坐标增加 (1)` | — |
| `MOTION_SETX` | `将x坐标设为 (1)` | — |
| `MOTION_CHANGEYBY` | `将y坐标增加 (1)` | — |
| `MOTION_SETY` | `将y坐标设为 (1)` | — |
| `MOTION_SETROTATIONSTYLE` | `将旋转方式设为 [示例 v]` | — |
| `MOTION_IFONEDGEBOUNCE` | `碰到边缘就反弹` | — |
| `SENSING_OF_XPOSITION` | `(x 坐标)` | — |
| `SENSING_OF_YPOSITION` | `(y 坐标)` | — |
| `SENSING_OF_DIRECTION` | `(方向)` | — |

### 外观

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `LOOKS_SAYFORSECS` | `说 [示例] (2) 秒` | — |
| `LOOKS_SAY` | `说 [示例]` | — |
| `LOOKS_THINKFORSECS` | `思考 [示例] (2) 秒` | — |
| `LOOKS_THINK` | `思考 [示例]` | — |
| `LOOKS_SHOW` | `显示` | — |
| `LOOKS_HIDE` | `隐藏` | — |
| `LOOKS_SWITCHCOSTUMETO` | `换成 [造型1 v] 造型` | — |
| `LOOKS_NEXTCOSTUME` | `下一个造型` | — |
| `LOOKS_NEXTBACKDROP_BLOCK` | `下一个背景` | — |
| `LOOKS_SWITCHBACKDROPTO` | `换成 [背景1 v] 背景` | — |
| `LOOKS_SWITCHBACKDROPTOANDWAIT` | `换成 [背景1 v] 背景并等待` | — |
| `LOOKS_CHANGEEFFECTBY` | `将 [颜色 v] 特效增加 (2)` | — |
| `LOOKS_SETEFFECTTO` | `将 [颜色 v] 特效设定为 (2)` | — |
| `LOOKS_CLEARGRAPHICEFFECTS` | `清除图形特效` | — |
| `LOOKS_CHANGESIZEBY` | `将大小增加 (1)` | — |
| `LOOKS_SETSIZETO` | `将大小设为 (1)` | — |
| `sb2:comeToFront` | `go to front` | 英文写法 |
| `LOOKS_GOTOFRONTBACK` | `移到最 [示例 v]` | — |
| `sb2:goBackByLayers:` | `go back (1) layers` | 英文写法 |
| `LOOKS_GOFORWARDBACKWARDLAYERS` | `[示例 v] (2) 层` | — |
| `SENSING_OF_COSTUMENUMBER` | `(造型编号)` | — |
| `LOOKS_COSTUMENUMBERNAME` | `(造型 [示例 v])` | — |
| `SENSING_OF_SIZE` | `(大小)` | — |
| `SENSING_OF_BACKDROPNAME` | `(背景名称)` | — |
| `LOOKS_BACKDROPNUMBERNAME` | `(背景 [示例 v])` | — |
| `SENSING_OF_BACKDROPNUMBER` | `(背景编号)` | — |

### 声音

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `SOUND_PLAY` | `播放声音 [喵 v]` | — |
| `SOUND_CHANGEEFFECTBY` | `将 [示例 v] 音效增加 (2)` | — |
| `SOUND_SETEFFECTO` | `将 [示例 v] 音效设为 (2)` | — |
| `SOUND_CLEAREFFECTS` | `清除音效` | — |
| `SOUND_PLAYUNTILDONE` | `播放声音 [喵 v] 等待播完` | — |
| `SOUND_STOPALLSOUNDS` | `停止所有声音` | — |
| `SOUND_CHANGEVOLUMEBY` | `将音量增加 (1)` | — |
| `SOUND_SETVOLUMETO` | `将音量设为 (1)%` | — |
| `sb2:setTempoTo:` | `set tempo to (1) bpm` | 英文写法 |
| `SOUND_VOLUME` | `(音量)` | — |

### 事件

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `EVENT_WHENFLAGCLICKED` | `当 @greenFlag 被点击` | — |
| `EVENT_WHENKEYPRESSED` | `当按下 [空格 v] 键` | — |
| `EVENT_WHENTHISSPRITECLICKED` | `当角色被点击` | — |
| `EVENT_WHENSTAGECLICKED` | `当舞台被点击` | — |
| `EVENT_WHENBACKDROPSWITCHESTO` | `当背景换成 [背景1 v]` | — |
| `EVENT_WHENGREATERTHAN` | `当 [示例 v] > (2)` | — |
| `EVENT_WHENBROADCASTRECEIVED` | `当接收到 [开始 v]` | — |
| `EVENT_BROADCAST` | `广播 [开始 v]` | — |
| `EVENT_BROADCASTANDWAIT` | `广播 [开始 v] 并等待` | — |

### 控制

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `CONTROL_WAIT` | `等待 (1) 秒` | — |
| `CONTROL_REPEAT` | `重复执行 (1) 次` | — |
| `CONTROL_FOREVER` | `重复执行` | — |
| `CONTROL_IF` | `如果 <按下鼠标?> 那么` | — |
| `CONTROL_WAITUNTIL` | `等待 <按下鼠标?>` | — |
| `CONTROL_REPEATUNTIL` | `重复执行直到 <按下鼠标?>` | — |
| `CONTROL_STOP` | `停止 [全部 v]` | — |
| `CONTROL_STARTASCLONE` | `当作为克隆体启动时` | — |
| `CONTROL_CREATECLONEOF` | `克隆 [示例 v]` | — |
| `CONTROL_DELETETHISCLONE` | `删除此克隆体` | — |
| `CONTROL_ELSE` | `否则` | 只能接在「如果」内部 |
| `scratchblocks:end` | `end` | 结束 C 形结构；不能单独当作指令 |

### 侦测

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `SENSING_ASKANDWAIT` | `询问 [示例] 并等待` | — |
| `SENSING_RESETTIMER` | `计时器归零` | — |
| `SENSING_TOUCHINGOBJECT` | `<碰到 [边缘 v] ?>` | — |
| `SENSING_TOUCHINGCOLOR` | `<碰到颜色 [#00aaff] ?>` | — |
| `SENSING_COLORISTOUCHINGCOLOR` | `<颜色 [#00aaff] 碰到 [#00aaff] ?>` | — |
| `SENSING_DISTANCETO` | `(到 [示例 v] 的距离)` | — |
| `SENSING_ANSWER` | `(回答)` | — |
| `SENSING_KEYPRESSED` | `<按下 [空格 v] 键?>` | — |
| `SENSING_MOUSEDOWN` | `<按下鼠标?>` | — |
| `SENSING_MOUSEX` | `(鼠标的x坐标)` | — |
| `SENSING_MOUSEY` | `(鼠标的y坐标)` | — |
| `SENSING_SETDRAGMODE` | `将拖动模式设为 [示例 v]` | — |
| `SENSING_LOUDNESS` | `(响度)` | — |
| `SENSING_TIMER` | `(计时器)` | — |
| `SENSING_OF` | `([示例 v] 的 [x 坐标 v])` | — |
| `SENSING_CURRENT` | `(当前时间的 [示例 v])` | — |
| `SENSING_DAYSSINCE2000` | `(2000年至今的天数)` | — |
| `SENSING_ONLINE` | `<is online?>` | — |
| `SENSING_USERNAME` | `(用户名)` | — |

### 运算

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `OPERATORS_ADD` | `((1) + (2))` | — |
| `OPERATORS_SUBTRACT` | `((1) - (2))` | — |
| `OPERATORS_MULTIPLY` | `((1) * (2))` | — |
| `OPERATORS_DIVIDE` | `((1) / (2))` | — |
| `OPERATORS_RANDOM` | `(在 (1) 和 (2) 之间取随机数)` | — |
| `OPERATORS_LT` | `<[示例] < [示例]>` | — |
| `OPERATORS_EQUALS` | `<[示例] = [示例]>` | — |
| `OPERATORS_GT` | `<[示例] > [示例]>` | — |
| `OPERATORS_AND` | `<<按下鼠标?> 与 <按下鼠标?>>` | — |
| `OPERATORS_OR` | `<<按下鼠标?> 或 <按下鼠标?>>` | — |
| `OPERATORS_NOT` | `<<按下鼠标?> 不成立>` | — |
| `OPERATORS_JOIN` | `(连接 [示例] 和 [示例])` | — |
| `OPERATORS_LETTEROF` | `([示例] 的第 (1) 个字符)` | — |
| `OPERATORS_LENGTH` | `([示例] 的字符数)` | — |
| `OPERATORS_MOD` | `((1) 除以 (2) 的余数)` | — |
| `OPERATORS_ROUND` | `(四舍五入 (1))` | — |
| `OPERATORS_MATHOP` | `([平方根 v] (2))` | — |
| `OPERATORS_CONTAINS` | `<[示例] 包含 [示例] ?>` | — |

### 变量

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `DATA_SETVARIABLETO` | `将 [得分 v] 设为 [示例]` | — |
| `DATA_CHANGEVARIABLEBY` | `将 [得分 v] 增加 (2)` | — |
| `DATA_SHOWVARIABLE` | `显示变量 [得分 v]` | — |
| `DATA_HIDEVARIABLE` | `隐藏变量 [得分 v]` | — |

### 列表

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `DATA_ADDTOLIST` | `将 [示例] 加入 [得分记录 v]` | — |
| `DATA_DELETEOFLIST` | `删除 [得分记录 v] 的第 (1 v) 项` | — |
| `DATA_DELETEALLOFLIST` | `删除 [得分记录 v] 的全部项目` | — |
| `DATA_INSERTATLIST` | `在 [得分记录 v] 的第 (2 v) 项前插入 [示例]` | — |
| `DATA_REPLACEITEMOFLIST` | `将 [得分记录 v] 的第 (1 v) 项替换为 [示例]` | — |
| `DATA_SHOWLIST` | `显示列表 [得分记录 v]` | — |
| `DATA_HIDELIST` | `隐藏列表 [得分记录 v]` | — |
| `DATA_ITEMOFLIST` | `([得分记录 v] 的第 (1 v) 项)` | — |
| `DATA_ITEMNUMOFLIST` | `([得分记录 v] 中第一个 [示例] 的编号)` | — |
| `DATA_LENGTHOFLIST` | `([得分记录 v] 的项目数)` | — |
| `DATA_LISTCONTAINSITEM` | `<[得分记录 v] 包含 [示例] ?>` | — |

### 画笔

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `pen.clear` | `全部擦除` | — |
| `pen.stamp` | `图章` | — |
| `pen.penDown` | `落笔` | — |
| `pen.penUp` | `抬笔` | — |
| `pen.setColor` | `将笔的颜色设为[#00aaff]` | — |
| `pen.changeHue` | `将笔的颜色增加(1)` | — |
| `pen.setColorParam` | `将笔的 [示例 v] 设为[#00aaff]` | — |
| `pen.changeColorParam` | `将笔的 [示例 v] 增加(2)` | — |
| `pen.setHue` | `将笔的颜色设为(1)` | — |
| `pen.changeShade` | `将笔的亮度增加(1)` | — |
| `pen.setShade` | `将笔的亮度设为(1)` | — |
| `pen.changeSize` | `将笔的粗细增加(1)` | — |
| `pen.setSize` | `将笔的粗细设为(1)` | — |

### 音乐

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `music.playDrumForBeats` | `击打 (1 v) (2) 拍` | — |
| `music.restForBeats` | `休止(1)拍` | — |
| `music.playNoteForBeats` | `演奏音符(1 v)(2)拍` | — |
| `music.setInstrument` | `将乐器设为 (1 v)` | — |
| `music.changeTempo` | `将演奏速度增加(1)` | — |
| `music.setTempo` | `将演奏速度设定为(1)` | — |
| `music.getTempo` | `(演奏速度)` | — |

### 视频侦测

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `videoSensing.videoToggle` | `[示例 v]摄像头` | — |
| `videoSensing.setVideoTransparency` | `将视频透明度设为(1)` | — |
| `videoSensing.whenMotionGreaterThan` | `当视频运动 > (1)` | — |
| `videoSensing.videoOn` | `(相对于[示例 v]的视频[示例 v])` | — |

### 文字朗读

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `text2speech.speakAndWaitBlock` | `朗读 [示例]` | — |
| `text2speech.setVoiceBlock` | `使用 [示例 v] 嗓音` | — |
| `text2speech.setLanguageBlock` | `将朗读语言设置为[示例 v]` | — |

### 翻译

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `translate.translateBlock` | `(将 [示例] 译为 [示例 v])` | — |
| `translate.viewerLanguage` | `(访客语言)` | — |

### Makey Makey

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `makeymakey.whenKeyPressed` | `当按下 [示例 v] 键` | 同名，识别为 `EVENT_WHENKEYPRESSED` |
| `makeymakey.whenKeysPressedInOrder` | `当依次按下[示例 v]键时` | — |

### micro:bit

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `microbit.whenButtonPressed` | `当按下[示例 v]按钮` | — |
| `microbit.isButtonPressed` | `<按下[示例 v]按钮？>` | — |
| `microbit.whenGesture` | `当被[示例 v]` | — |
| `microbit.displaySymbol` | `显示[示例 v]` | — |
| `microbit.displayText` | `显示文本[示例]` | — |
| `microbit.clearDisplay` | `清空屏幕` | — |
| `microbit.whenTilted` | `当向[示例 v]倾斜` | — |
| `microbit.isTilted` | `<向[示例 v]倾斜？>` | — |
| `microbit.tiltAngle` | `(向[示例 v]倾角)` | — |
| `microbit.whenPinConnected` | `当引脚[示例 v]接地` | — |

### LEGO EV3

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `ev3.motorTurnClockwise` | `马达[示例 v]正转(2)秒` | — |
| `ev3.motorTurnCounterClockwise` | `马达[示例 v]反转(2)秒` | — |
| `ev3.motorSetPower` | `马达[示例 v]功率设为(2)%` | — |
| `ev3.getMotorPosition` | `(马达[示例 v]的位置)` | — |
| `ev3.whenButtonPressed` | `当按下按钮[示例 v]` | — |
| `ev3.whenDistanceLessThan` | `当距离 < (1)` | 词表有此条，当前写法未识别 |
| `ev3.whenBrightnessLessThan` | `当亮度 < (1)` | 词表有此条，当前写法未识别 |
| `ev3.buttonPressed` | `<按下按钮[示例 v]？>` | — |
| `ev3.getDistance` | `(距离)` | — |
| `ev3.getBrightness` | `(亮度)` | — |
| `ev3.beepNote` | `鸣笛(1 v)(2)秒` | — |

### LEGO WeDo 2.0

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `wedo2.motorOn` | `开启[示例 v]` | — |
| `wedo2.motorOff` | `关闭[示例 v]` | — |
| `wedo2.startMotorPower` | `将[示例 v]功率设为(2)` | — |
| `wedo2.setMotorDirection` | `将[示例 v]转向设为[示例 v]` | — |
| `wedo2.whenDistance` | `当距离[示例 v](2)` | — |
| `wedo2.getDistance` | `(距离)` | 同名，识别为 `ev3.getDistance` |
| `wedo2.motorOnFor` | `开启[示例 v](2)秒` | — |
| `wedo2.setLightHue` | `将灯光颜色设为(1)` | — |
| `wedo2.playNoteFor` | `演奏音符(1)(2)秒` | — |
| `wedo2.whenTilted` | `当向[示例 v]倾斜` | 同名，识别为 `microbit.whenTilted` |
| `wedo2.isTilted` | `<向[示例 v]倾斜？>` | 同名，识别为 `microbit.isTilted` |
| `wedo2.getTiltAngle` | `(向[示例 v]倾角)` | 同名，识别为 `microbit.tiltAngle` |

### LEGO BOOST

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `boost.motorOnFor` | `使马达 [示例 v]转动 (2) 秒` | — |
| `boost.motorOnForRotation` | `使马达 [示例 v]转动 (2) 圈` | — |
| `boost.motorOn` | `开启马达 [示例 v]` | — |
| `boost.motorOff` | `关闭马达 [示例 v]` | — |
| `boost.setMotorPower` | `将马达 [示例 v] 速度设为 (2)%` | — |
| `boost.setMotorDirection` | `将马达[示例 v] 方向设为 [示例 v]` | — |
| `boost.getMotorPosition` | `(马达 [示例 v] 位置)` | — |
| `boost.whenColor` | `当看到[示例 v]积木` | — |
| `boost.seeingColor` | `<看到 [示例 v]积木 ?>` | — |
| `boost.whenTilted` | `当向[示例 v]倾斜` | 同名，识别为 `microbit.whenTilted` |
| `boost.getTiltAngle` | `(向[示例 v]倾角)` | 同名，识别为 `microbit.tiltAngle` |
| `boost.setLightHue` | `将灯光颜色设为(1)` | 同名，识别为 `wedo2.setLightHue` |

### Go Direct 力与加速度

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `gdxfor.whenGesture` | `当传感器[示例 v]` | — |
| `gdxfor.whenForcePushedOrPulled` | `当力传感器被[示例 v]` | — |
| `gdxfor.getForce` | `(受力)` | — |
| `gdxfor.whenTilted` | `当向[示例 v]倾斜` | 同名，识别为 `microbit.whenTilted` |
| `gdxfor.isTilted` | `<向[示例 v]倾斜？>` | 同名，识别为 `microbit.isTilted` |
| `gdxfor.getTilt` | `(向[示例 v]倾角)` | 同名，识别为 `microbit.tiltAngle` |
| `gdxfor.isFreeFalling` | `<自由落体？>` | — |
| `gdxfor.getSpin` | `(向[示例 v]的旋转速度)` | — |
| `gdxfor.getAcceleration` | `(向[示例 v]的加速度)` | — |

### 人脸侦测

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `faceSensing.goToPart` | `go to [示例 v]` | — |
| `faceSensing.pointInFaceTiltDirection` | `point in direction of face tilt` | — |
| `faceSensing.setSizeToFaceSize` | `set size to face size` | — |
| `faceSensing.whenTilted` | `when face tilts [示例 v]` | — |
| `faceSensing.whenSpriteTouchesPart` | `when this sprite touches a [示例 v]` | — |
| `faceSensing.whenFaceDetected` | `when a face is detected` | — |
| `faceSensing.faceDetected` | `<a face is detected?>` | — |
| `faceSensing.faceTilt` | `(face tilt)` | — |
| `faceSensing.faceSize` | `(face size)` | — |

### 文档专用积木

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `scratchblocks:ellipsis` | `. . .` | 英文写法 |
| `scratchblocks:addInput` | `(1) @addInput` | 英文写法 |

### 旧版兼容积木

| 积木标识 | 可复制的写法 | 备注 |
| --- | --- | --- |
| `SENSING_USERID` | `(用户id)` | — |
| `sb2:doIf` | `if <mouse down?>` | 英文写法 |
| `sb2:doForeverIf` | `forever if <mouse down?>` | 英文写法 |
| `sb2:doReturn` | `stop script` | 英文写法 |
| `sb2:stopAll` | `stop all` | 英文写法 |
| `sb2:lookLike:` | `switch to costume [造型1 v]` | 英文写法 |
| `sb2:nextScene` | `next background` | 英文写法 |
| `sb2:startScene` | `switch to background [背景1 v]` | 英文写法 |
| `sb2:backgroundIndex` | `(background #)` | 英文写法 |
| `SENSING_LOUD` | `<响声？>` | — |
