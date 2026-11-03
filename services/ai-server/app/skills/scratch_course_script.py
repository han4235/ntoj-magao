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
{"summary":"两三句课程说明","knowledge":["知识与技能"],"methods":["过程与方法"],"values":["情感态度价值观"],"keyPoints":["重点"],"difficulties":["难点"],"story":"三四句总故事","chapters":[{"title":"章节名","story":"这一章的小故事","lessonTitle":"课时标题","task":"学生要完成的作品","knowledge":["积木名"],"steps":["第1步","第2步","第3步"],"tweak":"只改一个数或一个动作"}]}

要求：
- 老师某项留空时由你补上；老师已经写了的内容保持原意，不要改写成另一件事。
- chapters 的数量必须正好等于要求的章节数，一章都不能少。如果故事里写的章数和章节数不一致，以章节数为准，把故事拆开或补全到正好这么多章。
- 每一章 steps 至少 3 步。章节里的 knowledge 只写 Scratch 积木，例如“当绿旗被点击”“移到 xy”。
- 用小学生课堂能懂的话，不要口号。
"""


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
        title = str(row.get('title') or '').strip()
        lesson = str(row.get('lessonTitle') or title).strip()
        story = str(row.get('story') or '').strip()
        task = str(row.get('task') or '').strip()
        tweak = str(row.get('tweak') or '').strip()
        if not title or not lesson or not story or not task or not tweak or len(steps) < 3 or not knowledge:
            raise ValueError(f'第 {index} 章缺少故事、任务、积木、三步或改一改')
        chapters.append({
            'title': title,
            'story': story,
            'lessonTitle': lesson,
            'task': task,
            'knowledge': knowledge[:8],
            'steps': steps[:8],
            'tweak': tweak,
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
            messages = [
                {'role': 'system', 'content': OUTLINE_SYSTEM},
                {'role': 'user', 'content': json.dumps({
                    'title': brief.get('title') or '',
                    'audience': brief.get('audience') or '',
                    'duration': brief.get('duration') or '',
                    'chapterCount': count,
                }, ensure_ascii=False)},
            ]
            try:
                raw = await asyncio.wait_for(asyncio.to_thread(ctx.llm.chat, messages, timeout=170), timeout=180)
                outline = _outline(_json_text(raw))
                if not story_matches(outline['story'], count):
                    fix = messages + [
                        {'role': 'assistant', 'content': raw},
                        {'role': 'user', 'content': f'故事章数不对。请只重写 JSON，story 必须正好 {count} 章，从第一章写到第{_CN[count - 1]}章，每章一句，不能停在更早的一章。'},
                    ]
                    raw = await asyncio.wait_for(asyncio.to_thread(ctx.llm.chat, fix, timeout=170), timeout=180)
                    outline = _outline(_json_text(raw))
                if not story_matches(outline['story'], count):
                    return SkillResult(errors=[f'故事没有按 {count} 章写完，请再点一次补充课程计划。'])
            except asyncio.TimeoutError:
                return SkillResult(errors=['模型超过 3 分钟没有返回，请换一个模型再试。'])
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
        }, ensure_ascii=False)
        messages = [
            {'role': 'system', 'content': SYSTEM},
            {'role': 'user', 'content': user},
        ]
        try:
            raw = await asyncio.wait_for(asyncio.to_thread(ctx.llm.chat, messages, timeout=170), timeout=180)
            data = _json_text(raw)
            chapters = _chapters(data, count)
            outline = _outline(data)
        except asyncio.TimeoutError:
            return SkillResult(errors=['模型超过 3 分钟没有返回，请换一个模型再试。'])
        except Exception as error:
            return SkillResult(errors=[str(error)])
        return SkillResult(payload={'chapters': chapters, 'outline': outline}, logs=[f'生成 {len(chapters)} 章'])
