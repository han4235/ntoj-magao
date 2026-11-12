"""把老师写的概要、目标和一段话，生成若干章 Scratch 剧本。不改老师原文。"""
import asyncio
import json
import re
from pathlib import Path

from app.skills.base import Skill, SkillContext, SkillResult

OUTLINE_SYSTEM = """你是小学 Scratch 图形化编程老师。根据课程标题、上课的孩子、课时时长和章节数，写出这门课的说明。

只输出一个 JSON 对象，不要 Markdown，不要解释。格式：
{"summary":"两三句课程说明","knowledge":["知识与技能"],"methods":["过程与方法"],"values":["情感态度价值观"],"keyPoints":["重点"],"difficulties":["难点"],"story":"按章节写的故事","lessons":[{"title":"课题","skill":"这一课要会的积木和动作","knowledge":"这一课顺带讲的生活或数学"}]}

要求：
- story 必须正好覆盖要求的章节数，从第一章写到最后一章，一章一句，不能少章也不能多章。
- lessons 的数量必须正好等于章节数，第 1 条对第 1 课。title 是这一课的名字。skill 只写这一课要会的积木和做完能看到的动作，积木必须来自老师列出的技能，不要另造滑行、特效、音量这类没写过的积木。knowledge 只写老师列出的生活或数学里的一件事，不要再写积木，也不要改成老师没写的物理原理。不要为新积木或新知识点另加一课。
- 老师在总说明里写了“重点”的，那些才是重点，例如“重点会用重复和判断”。没写重点就不要自己挑。课表不要整门课都排重点。大约前三分之一课练没标重点的技能，接着用一两课从这些技能过渡到重点，后面的课多排重点，重点课超过一半、不到全部。几项重点都要出现，不要只剩其中一项。同一项重点可以连上几课，由浅到深。
- 每一项至少一条。用小学生课堂能懂的话，不要口号。
"""

SYSTEM = """你是小学 Scratch 图形化编程老师。根据课程标题、上课的孩子、课时时长，以及老师已经写下的说明，生成课程说明和分章剧本。

只输出一个 JSON 对象，不要 Markdown，不要解释。字符串里的换行写成 \\n，不要直接回车。格式：
{"summary":"两三句课程说明","knowledge":["知识与技能"],"methods":["过程与方法"],"values":["情感态度价值观"],"keyPoints":["重点"],"difficulties":["难点"],"story":"三四句总故事","chapters":[{"title":"章节名","story":"这一章自己的小故事","lessonTitle":"课时标题","goalContent":"利用简单的编程知识帮助米乐熊成功过河","goalMinutes":"45分钟","goals":["初识编程","移动与切换造型","角色转动方向"],"goalHard":"米乐熊的初始化以及方向的改变","goalGear":"音响、A4纸、笔","task":"这一课做完要看到的效果","analysis":"程序先做什么、再做什么","flow":{"nodes":[{"id":"start","shape":"oval","text":"开始"},{"id":"move","shape":"rect","text":"向前移动"},{"id":"ask","shape":"diamond","text":"是否走到了桥边"},{"id":"turn","shape":"rect","text":"转弯"},{"id":"eat","shape":"rect","text":"继续行走，吃到蜂蜜"},{"id":"end","shape":"oval","text":"结束"}],"edges":[{"from":"start","to":"move"},{"from":"move","to":"ask"},{"from":"ask","to":"turn","label":"是"},{"from":"ask","to":"move","label":"否"},{"from":"turn","to":"eat"},{"from":"eat","to":"end"}]},"knowledge":["当绿旗被点击","移动10步"],"materials":["草地（舞台背景）","小猫（角色）","小鱼（道具）"],"plan":"先想清楚：这一课按哪几件事做完","steps":["尝试让米乐熊进行移动\n1. 在运动分区中找到移动指令，把它拖到脚本区，点击它。\n2. 移动指令里有个白色输入框，用鼠标点一下，里面的数字可以改，试着把数字改成30。\n3. 再试着在数字前加一个减号，又会发生什么呢？"],"practice":"学以致用，让学生改一处再做一次","upgrade":"再改一改：只把已经用过的步数或等待改大或改小","broaden":"生活里的这件事，扣住故事里的障碍，不另开编程点","wonder":"想一想：效果里出现过、课堂任务没要求做完的一个动作","checks":"做到哪一步算过关：每个课堂任务看哪一件事"}]}

要求：
- 老师某项留空时由你补上；老师已经写了的内容保持原意，不要改写成另一件事。
- 如果老师给了 lessons，每一章必须对上同一条：title 用课题，knowledge 按技能里的积木来写，broaden 按那一课的生活或数学知识来写，不要改成别的课题。技能或知识里用「」标出的，或写了“重点”的，是这一课想多练的；课程总说明里写了“重点”的技能，在对应课里同样算重点。没有这些标记就不要自己挑一个当重点。
- 有重点时，不要整章只写重点。课堂任务里先做这一课的其他积木和知识，再用一个任务从那些内容过渡到重点，后面多留几个任务练重点。重点任务大约占这一课任务的一半多一点，其余任务仍要出现。broaden 也先接其他知识，再落到重点那一件。
- chapters 的数量必须正好等于要求的章节数，一章都不能少。如果故事里写的章数和章节数不一致，以章节数为准，把故事拆开或补全到正好这么多章。
- 每一章的 story 是「我们今天的故事」，只讲这一章里的角色和情节，例如谁遇到了什么、做了什么、结果怎样。不要写老师、孩子、课堂、积木盒、屏幕、试错和知识点。上课怎么做放到 steps，学到什么放到 knowledge。story、task、practice 必须只写这一章，不能把课程总说明复制到每一章。
- 每一章都要有课程目标：goalContent 写这一课要完成的事，goalMinutes 写这一课分钟数，goals 写 3 条教学目标，goalHard 写教学难点，goalGear 写设备，没有特殊设备就写“音响、A4纸、笔”。
- analysis 是程序解析，用三四句说明程序的先后，不要在这里画箭头。流程图单独放在 flow。nodes 按从上到下的顺序写，第一项必须是 oval“开始”，最后一项必须是 oval“结束”。动作用 rect，需要判断才用 diamond。edges 把这些 id 连起来。判断成立用 label“是”连到下一步，不成立用 label“否”连回前面某一步。文字用这一课里学生能看到的动作，不要写积木参数。knowledge 仍只写这一课用到的 Scratch 积木名。
- 每一章 steps 是课堂任务，按这一课要教的内容决定个数，一般 4 到 8 个。页面会自己标成第几步，正文里不要再写“第几步”。每个任务先写任务名，换行后用一两句写出这一步的逻辑或重点，例如“用重复执行把重复的动作收起来，少写几遍同样的积木”。然后再换行，用 1. 2. 3. 写出积木怎么搭：去哪个分区，拖哪一块，白框里的数改成多少，点一下看到什么。不要在任务里描写故事画面。写得出就写细；某一处写不成 1. 2. 就保留前面的逻辑说明，再补一段能看懂的做法。
- 一门课里某块积木或某个生活、数学知识点第一次出现时，不要另开一课。只要这一课的分步里拖出了它，就算第一次遇到。单独占这一课的一个课堂任务，只写讲解，不要写 1. 2. 3.。先写任务名，换行后正好三句，一共 80 到 120 个字：第一句它是什么意思；第二句改哪个数、换哪个造型或做什么动作，舞台上会看到什么变化；第三句这一课为什么要用它、用在哪一步。再换行写一行“积木图：”，按从上到下的顺序只列这块新积木，写明分区、积木名和白框里的字，例如“积木图：控制分区的重复执行，里面套运动分区的移动 10 步”。这一步的配图只画这一行里的积木。紧接着的下一个任务再写 1. 2. 3.，把这块积木接到这一课的作品里。后面的课再用同一块，不要重写这三句，也不要再写“积木图：”行。steps 里一个任务是数组的一项，用 \\n 换行，不要把三句或 1. 2. 3. 拆成多项。
- plan 写这一课按哪两三件事做完，先说会看到的结果，不写积木参数。upgrade 只改一个分步里已经用过的数或等待时间。broaden 只讲故事里那个障碍在生活中是什么，不另开编程知识。wonder 只留一个效果里出现过、分步没有要求做完的动作。checks 按分步写出老师看哪一件事算这一步过关。
- 每一章 materials 只列课堂任务里真正用到的素材，一条一个。名字后面标明类型，例如“雪山（舞台背景）”“小红军（角色）”“红旗（道具）”。角色要换造型时，把造型写在同一条里，例如“白骨精（角色，造型：村姑、骷髅）”。至少 1 个舞台背景、1 个角色。素材名字必须原样出现在 steps 里，steps、plan、analysis 里出现的背景、角色、道具和造型也必须能在 materials 里找到同一个名字。不要多写任务用不到的，也不要在任务里另起一个名字。
- 用小学生课堂能懂的话，不要口号。
"""


def _limits(brief: dict) -> dict:
    raw = brief.get('charLimits') if isinstance(brief.get('charLimits'), dict) else {}
    defaults = {
        'summary': 200, 'knowledge': 80, 'methods': 80, 'values': 80,
        'keyPoints': 60, 'difficulties': 60, 'story': 200,
    }
    limits = {}
    for key, fallback in defaults.items():
        try:
            value = int(raw.get(key) or brief.get('minChars') or fallback)
        except (TypeError, ValueError):
            value = fallback
        limits[key] = min(800 if key in ('summary', 'story') else 400, max(20, value))
    return limits


def _length_rule(limits: dict, chapters: int) -> str:
    return (
        "老师留空的内容要写详细，不要只写一两句。"
        f"summary 不少于 {limits['summary']} 个汉字。"
        f"knowledge 至少 3 条，每条不少于 {limits['knowledge']} 个汉字。"
        f"methods 至少 3 条，每条不少于 {limits['methods']} 个汉字。"
        f"values 至少 3 条，每条不少于 {limits['values']} 个汉字。"
        f"keyPoints 至少 2 条，每条不少于 {limits['keyPoints']} 个汉字。"
        f"difficulties 至少 2 条，每条不少于 {limits['difficulties']} 个汉字。"
        f"story 必须正好 {chapters} 章，每一章不少于 {limits['story']} 个汉字。每一章只讲这一章里角色遇到的事，不能只写一句话。"
    )


def _relax_json(text: str) -> str:
    out = []
    in_string = False
    escaped = False
    for char in text:
        if in_string:
            if escaped:
                out.append(char)
                escaped = False
            elif char == '\\':
                out.append(char)
                escaped = True
            elif char == '"':
                out.append(char)
                in_string = False
            elif char == '\n':
                out.append('\\n')
            elif char == '\r':
                out.append('\\r')
            elif char == '\t':
                out.append('\\t')
            elif ord(char) < 32:
                out.append('\\u%04x' % ord(char))
            else:
                out.append(char)
        else:
            if char == '"':
                in_string = True
            out.append(char)
    return ''.join(out)


def _load_json(text: str):
    decoder = json.JSONDecoder()
    try:
        data, _ = decoder.raw_decode(text.lstrip())
        return data
    except json.JSONDecodeError:
        data, _ = decoder.raw_decode(_relax_json(text).lstrip())
        return data


def _json_text(raw: str) -> dict:
    text = raw.strip()
    fence = re.match(r'^```(?:json)?\s*([\s\S]*?)\s*```$', text)
    if fence:
        text = fence.group(1).strip()
    start = text.find('{')
    if start >= 0:
        text = text[start:]
    data = _load_json(text)
    if not isinstance(data, dict):
        raise ValueError('模型没有返回 JSON 对象')
    return data


def _items(value) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [line.strip() for line in str(value or '').splitlines() if line.strip()]


_CN = [
    '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '二十一', '二十二', '二十三', '二十四', '二十五', '二十六', '二十七', '二十八', '二十九', '三十',
    '三十一', '三十二',
]


def _material_names(items: list[str]) -> list[str]:
    names = []
    for item in items:
        name = re.split(r'[（(]', str(item), maxsplit=1)[0].strip()
        if name:
            names.append(name)
    return names


def _materials_fit(chapter: dict) -> bool:
    blob = '\n'.join([chapter.get('plan') or '', chapter.get('analysis') or '', *(chapter.get('steps') or [])])
    return all(name in blob for name in _material_names(chapter.get('materials') or []))


def _classroom_story(story: str) -> bool:
    return any(word in story for word in ('老师', '孩子们', '小朋友', '课堂', '积木盒', '屏幕'))


def story_matches(story: str, count: int) -> bool:
    for index in range(count):
        mark = f'第{_CN[index]}章'
        digit = f'第{index + 1}章'
        if mark not in story and digit not in story:
            return False
    if count < len(_CN):
        extra = f'第{_CN[count]}章'
        extra_digit = f'第{count + 1}章'
        if extra in story or extra_digit in story:
            return False
    return True


def _lesson_sheet(raw, count: int) -> list[dict]:
    rows = raw if isinstance(raw, list) else []
    if count < 1:
        return []
    if len(rows) != count:
        raise ValueError(f'需要 {count} 课的课题、技能和知识，模型返回了 {len(rows)} 课')
    lessons = []
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise ValueError(f'第 {index} 课不是对象')
        title = str(row.get('title') or '').strip()
        skill = str(row.get('skill') or '').strip()
        knowledge = str(row.get('knowledge') or '').strip()
        if not title or not skill or not knowledge:
            raise ValueError(f'第 {index} 课缺少课题、技能或知识')
        lessons.append({'title': title, 'skill': skill, 'knowledge': knowledge})
    return lessons


def _outline(data: dict, count: int = 0) -> dict:
    outline = {
        'summary': str(data.get('summary') or '').strip(),
        'knowledge': _items(data.get('knowledge')),
        'methods': _items(data.get('methods')),
        'values': _items(data.get('values')),
        'keyPoints': _items(data.get('keyPoints')),
        'difficulties': _items(data.get('difficulties')),
        'story': str(data.get('story') or '').strip(),
        'lessons': _lesson_sheet(data.get('lessons'), count),
    }
    if not outline['summary'] or not outline['story'] or any(not outline[key] for key in ('knowledge', 'methods', 'values', 'keyPoints', 'difficulties')):
        raise ValueError('概要、教学目标、重点、难点或故事没有写全')
    return outline


def _outline_from_brief(brief: dict) -> dict:
    objectives = brief.get('objectives') if isinstance(brief.get('objectives'), dict) else {}
    return {
        'summary': str(brief.get('summary') or '').strip(),
        'knowledge': _items(objectives.get('knowledge') or brief.get('knowledge')),
        'methods': _items(objectives.get('methods') or brief.get('methods')),
        'values': _items(objectives.get('values') or brief.get('values')),
        'keyPoints': _items(brief.get('keyPoints')),
        'difficulties': _items(brief.get('difficulties')),
        'story': str(brief.get('story') or '').strip(),
        'lessons': brief.get('lessons') if isinstance(brief.get('lessons'), list) else [],
    }


def _materials(raw, index: int) -> list[str]:
    rows = raw if isinstance(raw, list) else []
    alias = {
        '舞台背景': '舞台背景', '背景': '舞台背景', 'backdrop': '舞台背景',
        '角色': '角色', '人物': '角色', 'character': '角色',
        '道具': '道具', 'prop': '道具',
    }
    items = []
    for item in rows:
        kind = ''
        if isinstance(item, dict):
            name = str(item.get('name') or item.get('title') or '').strip()
            kind = alias.get(str(item.get('type') or '').strip().lower(), '') or alias.get(str(item.get('type') or '').strip(), '')
            text = f'{name}（{kind}）' if name and kind else name
        else:
            text = str(item).strip().replace('(', '（').replace(')', '）')
            match = re.search(r'（\s*(舞台背景|背景|角色|人物|道具)\s*）\s*$', text)
            if match:
                kind = alias[match.group(1)]
                name = re.sub(r'（\s*(舞台背景|背景|角色|人物|道具)\s*）\s*$', '', text).strip(' ：:，,')
                text = f'{name}（{kind}）' if name else ''
            else:
                for word in ('舞台背景', '背景', '道具', '角色', '人物'):
                    if word in text:
                        kind = alias[word]
                        break
                if kind and text and not text.endswith(f'（{kind}）'):
                    text = f'{text}（{kind}）'
        if text:
            items.append(text)
    if not items:
        raise ValueError(f'第 {index} 章没有写出舞台背景、角色或道具')
    return items[:12]


def _flow(raw, index: int) -> dict:
    if not isinstance(raw, dict):
        raise ValueError(f'第 {index} 章没有流程图')
    nodes = raw.get('nodes')
    edges = raw.get('edges')
    if not isinstance(nodes, list) or len(nodes) < 4 or not isinstance(edges, list) or not edges:
        raise ValueError(f'第 {index} 章的流程图至少要有开始、两个动作和结束')
    clean_nodes = []
    ids = set()
    for item in nodes:
        if not isinstance(item, dict):
            raise ValueError(f'第 {index} 章的流程图节点不对')
        node_id = str(item.get('id') or '').strip()
        shape = str(item.get('shape') or '').strip()
        text = str(item.get('text') or '').strip()
        if not node_id or node_id in ids or shape not in ('oval', 'rect', 'diamond') or not text:
            raise ValueError(f'第 {index} 章的流程图节点不对')
        ids.add(node_id)
        clean_nodes.append({'id': node_id, 'shape': shape, 'text': text[:24]})
    if clean_nodes[0]['shape'] != 'oval' or clean_nodes[-1]['shape'] != 'oval':
        raise ValueError(f'第 {index} 章的流程图要以开始和结束收住')
    clean_edges = []
    for item in edges:
        if not isinstance(item, dict):
            continue
        src = str(item.get('from') or '').strip()
        dst = str(item.get('to') or '').strip()
        if src not in ids or dst not in ids or src == dst:
            continue
        label = str(item.get('label') or '').strip()[:4]
        clean_edges.append({'from': src, 'to': dst, 'label': label})
    if len(clean_edges) < 3:
        raise ValueError(f'第 {index} 章的流程图没有把步骤连起来')
    return {'nodes': clean_nodes[:8], 'edges': clean_edges[:12]}


def _task(raw, chapter: int, order: int) -> str:
    return str(raw or '').strip()


def _chapters(data: dict, count: int) -> list[dict]:
    rows = data.get('chapters')
    if not isinstance(rows, list) or len(rows) != count:
        raise ValueError(f'需要 {count} 个章节，模型返回了 {0 if not isinstance(rows, list) else len(rows)} 个')
    chapters = []
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise ValueError(f'第 {index} 章不是对象')
        steps = [_task(item, index, order) for order, item in enumerate((row.get('steps') or []), start=1)]
        steps = [item for item in steps if item]
        knowledge = [str(item).strip() for item in (row.get('knowledge') or []) if str(item).strip()]
        materials = _materials(row.get('materials'), index)
        title = str(row.get('title') or '').strip()
        lesson = str(row.get('lessonTitle') or title).strip()
        story = str(row.get('story') or '').strip()
        task = str(row.get('task') or '').strip()
        practice = str(row.get('practice') or row.get('tweak') or '').strip()
        plan = str(row.get('plan') or '').strip()
        upgrade = str(row.get('upgrade') or '').strip()
        broaden = str(row.get('broaden') or '').strip()
        wonder = str(row.get('wonder') or '').strip()
        checks = str(row.get('checks') or '').strip()
        goals = [str(item).strip() for item in (row.get('goals') or []) if str(item).strip()]
        goal_content = str(row.get('goalContent') or '').strip()
        goal_minutes = str(row.get('goalMinutes') or '').strip()
        goal_hard = str(row.get('goalHard') or '').strip()
        goal_gear = str(row.get('goalGear') or '').strip()
        analysis = str(row.get('analysis') or '').strip()
        flow = _flow(row.get('flow'), index)
        if not title or not lesson or not story or not task or not practice or not plan or not upgrade or not broaden or not wonder or not checks or not knowledge or not materials or len(goals) < 3 or not goal_content or not goal_minutes or not goal_hard or not goal_gear or not analysis:
            raise ValueError(f'第 {index} 章缺少课程目标、程序解析、流程图、课堂任务或原来的课时栏目')
        chapters.append({
            'title': title,
            'story': story,
            'lessonTitle': lesson,
            'task': task,
            'knowledge': knowledge[:8],
            'materials': materials,
            'plan': plan,
            'steps': steps[:8],
            'practice': practice,
            'upgrade': upgrade,
            'broaden': broaden,
            'wonder': wonder,
            'checks': checks,
            'goalContent': goal_content,
            'goalMinutes': goal_minutes,
            'goals': goals[:6],
            'goalHard': goal_hard,
            'goalGear': goal_gear,
            'analysis': analysis,
            'flow': flow,
        })
    return chapters


class ScratchCourseScriptSkill(Skill):
    name = 'scratch_course_script'
    accepts = ['.txt', '.json']

    async def run(self, ctx: SkillContext, input_path: Path) -> SkillResult:
        try:
            brief = json.loads(input_path.read_text(encoding='utf-8'))
        except Exception as error:
            return SkillResult(errors=[f'课程说明不是 JSON：{error}'])
        if brief.get('mode') == 'outline':
            count = int(brief.get('chapterCount') or 0)
            if count < 1 or count > 32:
                return SkillResult(errors=['补充前先填写章节数，范围是 1 到 32。'])
            if not str(brief.get('title') or '').strip() or not str(brief.get('audience') or '').strip():
                return SkillResult(errors=['先写课程标题和最佳人群'])
            limits = _limits(brief)
            messages = [
                {'role': 'system', 'content': OUTLINE_SYSTEM + '\n' + _length_rule(limits, count)},
                {'role': 'user', 'content': json.dumps({
                    'title': brief.get('title') or '',
                    'audience': brief.get('audience') or '',
                    'duration': brief.get('duration') or '',
                    'chapterCount': count,
                    'charLimits': limits,
                    'summary': brief.get('summary') or '',
                    'story': brief.get('story') or '',
                    'knowledge': brief.get('knowledge') or '',
                    'keyPoints': brief.get('keyPoints') or [],
                    'lessons': f'正好 {count} 课，每课都要有 title、skill、knowledge。课序按老师材料里标了重点的技能来排。',
                }, ensure_ascii=False)},
            ]
            try:
                raw = await asyncio.to_thread(ctx.llm.chat, messages, timeout=0)
                outline = _outline(_json_text(raw), count)
                if not story_matches(outline['story'], count):
                    fix = messages + [
                        {'role': 'assistant', 'content': raw},
                        {'role': 'user', 'content': f'故事章数不对。请只重写 JSON，story 必须正好 {count} 章，从第一章写到第{_CN[count - 1]}章，每一章不少于 {limits["story"]} 个汉字，不能停在更早的一章。'},
                    ]
                    raw = await asyncio.to_thread(ctx.llm.chat, fix, timeout=0)
                    outline = _outline(_json_text(raw), count)
                if not story_matches(outline['story'], count):
                    return SkillResult(errors=[f'故事没有按 {count} 章写完，请再点一次补充课程计划。'])
            except Exception as error:
                return SkillResult(errors=[str(error)])
            return SkillResult(payload={'mode': 'outline', 'outline': outline}, logs=['已生成课程说明'])
        count = int(brief.get('chapterCount') or 0)
        if count < 1 or count > 32:
            return SkillResult(errors=['章节数要在 1 到 32 之间'])
        limits = _limits(brief)
        system = SYSTEM + '\n' + _length_rule(limits, count)
        system += f"\n每一章的 story 不少于 {limits['story']} 个汉字，只讲故事里的角色和情节，不要出现老师、孩子、课堂。task、practice、plan、upgrade、broaden、wonder、checks 各不少于 40 个汉字。steps 每个任务是数组里的一项。积木或知识点第一次出现时单独一项：三句说明共 80 到 120 个字，最后一行是积木图，不写 1. 2. 3.。下一项再写怎么搭。"
        if brief.get('scratchTask') == 'teach':
            system += '\n这是 Scratch 教学课。原有栏目保持不变：story 写入「我们今天的故事」，task 写入「我们最终的效果」，knowledge 写入「今天新用的积木」，materials 写入「这一课的素材」，steps 写入「分步做」，practice 写入「学以致用」。在这些栏目之外补上 plan「先想清楚」、upgrade「再改一改」、broaden「生活里的这件事」、wonder「想一想」、checks「做到哪一步算过关」。课程总说明只放在备课栏，不要复制进每一章的 story。'
        lessons = brief.get('lessons') or []
        user = json.dumps({
            'title': brief.get('title') or '',
            'audience': brief.get('audience') or '',
            'duration': brief.get('duration') or '',
            'chapterCount': count,
            'story': brief.get('story') or '',
            'summary': brief.get('summary') or '',
            'objectives': brief.get('objectives') or {},
            'keyPoints': brief.get('keyPoints') or [],
            'difficulties': brief.get('difficulties') or [],
            'lessons': lessons,
            'charLimits': limits,
        }, ensure_ascii=False)
        system += f'\n一次写完全部 {count} 章，chapters 长度必须正好是 {count}。'
        messages = [
            {'role': 'system', 'content': system},
            {'role': 'user', 'content': user},
        ]
        try:
            raw = await asyncio.to_thread(ctx.llm.chat, messages, timeout=0)
            data = _json_text(raw)
            try:
                chapters = _chapters(data, count)
            except ValueError:
                fix = messages + [
                    {'role': 'assistant', 'content': raw},
                    {'role': 'user', 'content': f'章节数量不对。请只重写 JSON，chapters 必须正好 {count} 章，一次写完，不要拆开。'},
                ]
                raw = await asyncio.to_thread(ctx.llm.chat, fix, timeout=0)
                data = _json_text(raw)
                chapters = _chapters(data, count)
            if any(not _materials_fit(chapter) for chapter in chapters):
                fix = messages + [
                    {'role': 'assistant', 'content': raw},
                    {'role': 'user', 'content': '有的章节素材和课堂任务对不上。请只重写 JSON。materials 里每一项的名字都要原样写进该章 steps。steps、plan、analysis 里用到的背景、角色、道具，必须用 materials 里的同一个名字。任务用不到的素材删掉。角色的造型写在该角色括号里，并在任务里用同一个造型名。'},
                ]
                try:
                    raw = await asyncio.to_thread(ctx.llm.chat, fix, timeout=0)
                    data = _json_text(raw)
                    chapters = _chapters(data, count)
                except Exception:
                    pass
            if any(_classroom_story(chapter['story']) for chapter in chapters):
                fix = messages + [
                    {'role': 'assistant', 'content': raw},
                    {'role': 'user', 'content': '有的章节 story 写成了老师带孩子上课。请只重写 JSON。每一章的 story 只保留角色自己的情节，删掉老师、孩子、课堂、积木和屏幕。'},
                ]
                try:
                    raw = await asyncio.to_thread(ctx.llm.chat, fix, timeout=0)
                    data = _json_text(raw)
                    chapters = _chapters(data, count)
                except Exception:
                    pass
            outline = _outline_from_brief(brief)
        except Exception as error:
            return SkillResult(errors=[str(error)])
        return SkillResult(payload={'chapters': chapters, 'outline': outline}, logs=[f'生成 {len(chapters)} 章'])
