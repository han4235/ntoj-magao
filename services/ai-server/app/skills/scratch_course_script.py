"""把老师写的概要、目标和一段话，生成若干章 Scratch 剧本。不改老师原文。"""
import asyncio
import json
import re
from pathlib import Path

from app.skills.base import Skill, SkillContext, SkillResult

OUTLINE_SYSTEM = """你是小学 Scratch 图形化编程老师。根据课程标题、上课的孩子、课时时长和章节数，写出这门课的说明。

只输出一个 JSON 对象，不要 Markdown，不要解释。格式：
{"summary":"两三句课程说明","knowledge":["知识与技能"],"methods":["过程与方法"],"values":["情感态度价值观"],"keyPoints":["重点"],"difficulties":["难点"],"story":"按章节写的故事"}

要求：
- story 必须正好覆盖要求的章节数，从第一章写到最后一章，一章一句，不能少章也不能多章。
- 每一项至少一条。用小学生课堂能懂的话，不要口号。
"""

SYSTEM = """你是小学 Scratch 图形化编程老师。根据课程标题、上课的孩子、课时时长，以及老师已经写下的说明，生成课程说明和分章剧本。

只输出一个 JSON 对象，不要 Markdown，不要解释。格式：
{"summary":"两三句课程说明","knowledge":["知识与技能"],"methods":["过程与方法"],"values":["情感态度价值观"],"keyPoints":["重点"],"difficulties":["难点"],"story":"三四句总故事","chapters":[{"title":"章节名","story":"这一章自己的小故事","lessonTitle":"课时标题","task":"这一课做完要看到的效果","knowledge":["积木名"],"materials":["草地（舞台背景）","小猫（角色）","小鱼（道具）"],"plan":"先想清楚：这一课按哪几件事做完","steps":["到运动区拖出移动，把步数改成30，点一下会走得更远"],"practice":"学以致用，让学生改一处再做一次","upgrade":"再改一改：只把已经用过的步数或等待改大或改小","broaden":"生活里的这件事，扣住故事里的障碍，不另开编程点","wonder":"想一想：效果里出现过、分步没要求做完的一个动作","checks":"做到哪一步算过关：每步老师看哪一件事"}]}

要求：
- 老师某项留空时由你补上；老师已经写了的内容保持原意，不要改写成另一件事。
- chapters 的数量必须正好等于要求的章节数，一章都不能少。如果故事里写的章数和章节数不一致，以章节数为准，把故事拆开或补全到正好这么多章。
- 每一章的 story、task、practice 必须只写这一章，不能把课程总说明复制到每一章。
- 每一章 steps 至少 3 步，不要写“第几步”，页面会自己编号。每步写清去哪个分区、拖哪一块、改哪个数、点一下会看到什么。若这一步会先露出毛病，下一步要写出学生会看到什么，以及所以要怎么改。章节里的 knowledge 只写 Scratch 积木，例如“当绿旗被点击”“移到 xy”。
- plan 写这一课按哪两三件事做完，先说会看到的结果，不写积木参数。upgrade 只改一个分步里已经用过的数或等待时间。broaden 只讲故事里那个障碍在生活中是什么，不另开编程知识。wonder 只留一个效果里出现过、分步没有要求做完的动作。checks 按分步写出老师看哪一件事算这一步过关。
- 每一章 materials 列出这一课舞台上要用到的全部素材，一条一个，名称后面标明类型，例如“雪山（舞台背景）”“小红军（角色）”“红旗（道具）”。至少 1 个舞台背景、1 个角色。步骤里出现的背景、角色、道具都要写上，名字和步骤里一致，不要漏，也不要多写用不到的。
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
        f"story 必须正好 {chapters} 章，每一章不少于 {limits['story']} 个汉字，写出课堂上发生的事，不能只写一句话。"
    )


def _json_text(raw: str) -> dict:
    text = raw.strip()
    fence = re.match(r'^```(?:json)?\s*([\s\S]*?)\s*```$', text)
    if fence:
        text = fence.group(1).strip()
    start = text.find('{')
    end = text.rfind('}')
    if start >= 0 and end > start:
        text = text[start:end + 1]
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError('模型没有返回 JSON 对象')
    return data


def _items(value) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [line.strip() for line in str(value or '').splitlines() if line.strip()]


_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']


def story_matches(story: str, count: int) -> bool:
    for index in range(count):
        mark = f'第{_CN[index]}章'
        digit = f'第{index + 1}章'
        if mark not in story and digit not in story:
            return False
    if count < 12:
        extra = f'第{_CN[count]}章'
        extra_digit = f'第{count + 1}章'
        if extra in story or extra_digit in story:
            return False
    return True


def _outline(data: dict) -> dict:
    outline = {
        'summary': str(data.get('summary') or '').strip(),
        'knowledge': _items(data.get('knowledge')),
        'methods': _items(data.get('methods')),
        'values': _items(data.get('values')),
        'keyPoints': _items(data.get('keyPoints')),
        'difficulties': _items(data.get('difficulties')),
        'story': str(data.get('story') or '').strip(),
    }
    if not outline['summary'] or not outline['story'] or any(not outline[key] for key in ('knowledge', 'methods', 'values', 'keyPoints', 'difficulties')):
        raise ValueError('概要、教学目标、重点、难点或故事没有写全')
    return outline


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


def _chapters(data: dict, count: int) -> list[dict]:
    rows = data.get('chapters')
    if not isinstance(rows, list) or len(rows) != count:
        raise ValueError(f'需要 {count} 个章节，模型返回了 {0 if not isinstance(rows, list) else len(rows)} 个')
    chapters = []
    for index, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise ValueError(f'第 {index} 章不是对象')
        steps = [str(item).strip() for item in (row.get('steps') or []) if str(item).strip()]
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
        if not title or not lesson or not story or not task or not practice or not plan or not upgrade or not broaden or not wonder or not checks or len(steps) < 3 or not knowledge or not materials:
            raise ValueError(f'第 {index} 章缺少故事、效果、先想清楚、积木、素材、三步、学以致用、再改一改、生活联系、想一想或检查点')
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
            if count < 1 or count > 12:
                return SkillResult(errors=['补充前先填写章节数，范围是 1 到 12。'])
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
                }, ensure_ascii=False)},
            ]
            try:
                raw = await asyncio.to_thread(ctx.llm.chat, messages, timeout=0)
                outline = _outline(_json_text(raw))
                if not story_matches(outline['story'], count):
                    fix = messages + [
                        {'role': 'assistant', 'content': raw},
                        {'role': 'user', 'content': f'故事章数不对。请只重写 JSON，story 必须正好 {count} 章，从第一章写到第{_CN[count - 1]}章，每一章不少于 {limits["story"]} 个汉字，不能停在更早的一章。'},
                    ]
                    raw = await asyncio.to_thread(ctx.llm.chat, fix, timeout=0)
                    outline = _outline(_json_text(raw))
                if not story_matches(outline['story'], count):
                    return SkillResult(errors=[f'故事没有按 {count} 章写完，请再点一次补充课程计划。'])
            except Exception as error:
                return SkillResult(errors=[str(error)])
            return SkillResult(payload={'mode': 'outline', 'outline': outline}, logs=['已生成课程说明'])
        count = int(brief.get('chapterCount') or 0)
        if count < 1 or count > 12:
            return SkillResult(errors=['章节数要在 1 到 12 之间'])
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
            'charLimits': _limits(brief),
        }, ensure_ascii=False)
        limits = _limits(brief)
        system = SYSTEM + '\n' + _length_rule(limits, count)
        system += f"\n每一章的 story 不少于 {limits['story']} 个汉字，task、practice、plan、upgrade、broaden、wonder、checks 各不少于 40 个汉字。steps 至少 4 步，每步写清分区、积木、要改的数和点一下会看到什么。"
        if brief.get('scratchTask') == 'teach':
            system += '\n这是 Scratch 教学课。原有栏目保持不变：story 写入「我们今天的故事」，task 写入「我们最终的效果」，knowledge 写入「今天新用的积木」，materials 写入「这一课的素材」，steps 写入「分步做」，practice 写入「学以致用」。在这些栏目之外补上 plan「先想清楚」、upgrade「再改一改」、broaden「生活里的这件事」、wonder「想一想」、checks「做到哪一步算过关」。课程总说明只放在备课栏，不要复制进每一章的 story。'
        messages = [
            {'role': 'system', 'content': system},
            {'role': 'user', 'content': user},
        ]
        try:
            raw = await asyncio.to_thread(ctx.llm.chat, messages, timeout=0)
            data = _json_text(raw)
            chapters = _chapters(data, count)
            outline = _outline(data)
        except Exception as error:
            return SkillResult(errors=[str(error)])
        return SkillResult(payload={'chapters': chapters, 'outline': outline}, logs=[f'生成 {len(chapters)} 章'])
