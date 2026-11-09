"""从材料识别 Scratch 作品题，生成可预览确认的 Scratch 作品课草稿。"""
import json
import re
from pathlib import Path

from app.skills.base import Skill, SkillContext, SkillResult
from app.skills.pdf_to_packs import _chat_until_valid, _to_markdown


SYSTEM = """你是 Scratch 教学设计老师。请从材料中抽取 Scratch 作品题，并整理为教师可以预览修改的作品课时。

只输出一个 JSON 对象，不要 Markdown 或解释。格式：
{"title":"课程标题","audience":"适用学段或人群","summary":"课程简介","knowledge":["Scratch知识点"],"methods":["教学方法"],"values":["学习目标"],"keyPoints":["重点"],"difficulties":["难点"],"chapters":[{"title":"章节名","lessonTitle":"课时标题","sourceTitle":"原题标题，没有标题则为空字符串","sourceStatement":"原题完整题面，逐字摘录材料，包括要求、输入输出说明和样例","story":"简短课堂情境引入","explanation":"面向学生的作品思路讲解","knowledge":["相关积木或知识点"],"materials":["角色、背景和道具"],"steps":["可照着操作的步骤"],"practice":"拓展练习"}]}

要求：
- 只抽取 Scratch 作品、创作或实践题，不能把选择题、判断题、Scratch 编程知识题改成作品课。
- 每道作品题对应一章，最多 12 章；原题题面必须逐字保留在 sourceStatement，不能改写、压缩或补写。
- sourceStatement 要包含材料中该题完整的题干、作品要求、样例和输入输出要求（如有）。不要把解析、答案或相邻题目混进来。
- 如果原题附近有图片，在 sourceStatement 的相应位置插入占位符【原卷图片】；不要描述或猜测图片内容。
- explanation、steps、practice 是 AI 教学补充，不能修改或覆盖原题。steps 至少 3 步，按 Scratch 实际操作顺序写清动作。
- materials 列出制作作品需要的舞台背景、角色、道具；只写题面或步骤确实需要的素材。
- 课程标题简短清楚；适用人群无法从材料判断时写“适合 Scratch 初学者（请教师核对）”。
- 如果材料没有 Scratch 作品题，返回空 chapters。
"""

IMAGE_MARKER = '【原卷图片】'


def _normalized(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip()


def _items(value):
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if isinstance(value, str):
        return [line.strip() for line in value.splitlines() if line.strip()]
    return []


def validate_payload(data, source_text):
    issues = []
    chapters = data.get('chapters') if isinstance(data, dict) else None
    if not isinstance(chapters, list) or not 1 <= len(chapters) <= 12:
        return ['材料中没有可靠识别出 1 至 12 道 Scratch 作品题']
    source = _normalized(source_text)
    for index, chapter in enumerate(chapters, 1):
        label = f'第{index}道作品题'
        if not isinstance(chapter, dict):
            issues.append(label + '必须是对象')
            continue
        for key in ('title', 'lessonTitle', 'sourceStatement', 'story', 'explanation', 'practice'):
            if not isinstance(chapter.get(key), str) or not chapter[key].strip():
                issues.append(label + '缺少' + key)
        statement = str(chapter.get('sourceStatement') or '').replace(IMAGE_MARKER, '')
        if _normalized(statement) and _normalized(statement) not in source:
            issues.append(label + '原题题面必须逐字来自材料，不能改写')
        for key in ('knowledge', 'materials'):
            values = chapter.get(key)
            if not isinstance(values, list) or not values or any(not isinstance(item, str) or not item.strip() for item in values):
                issues.append(label + '缺少有效的' + key)
        steps = chapter.get('steps')
        if not isinstance(steps, list) or len(steps) < 3 or any(not isinstance(item, str) or not item.strip() for item in steps):
            issues.append(label + '至少需要 3 条完整制作步骤')
    for key in ('title', 'summary'):
        if not isinstance(data.get(key), str) or not data[key].strip():
            issues.append('缺少课程' + key)
    return issues


class ScratchWorkImport(Skill):
    name = 'scratch_work_import'
    accepts = ['.pdf', '.doc', '.docx', '.txt', '.md', '.markdown', '.png', '.jpg', '.jpeg', '.webp']

    async def run(self, ctx: SkillContext, input_path: Path) -> SkillResult:
        logs = ['独立流程：scratch_work_import 1.0.0']
        if not ctx.llm or not ctx.llm.configured():
            return SkillResult(errors=['未配置可用模型'], logs=logs)
        source = str(ctx.options.get('source') or 'file').strip()
        try:
            text, extracted_logs = await _to_markdown(ctx, input_path, source)
        except (ValueError, FileNotFoundError, RuntimeError) as error:
            return SkillResult(errors=[str(error)], logs=logs)
        logs.extend(extracted_logs)
        if not text.strip():
            return SkillResult(errors=['材料没有可用正文，请换用清晰的 PDF、文本或截图。'], logs=logs)
        if len(text) > 100000:
            return SkillResult(errors=['材料超过 10 万字，请拆分后导入，避免漏题。'], logs=logs)
        (ctx.work_root / 'extracted.md').write_text(text, encoding='utf-8')
        data, error = await _chat_until_valid(
            ctx, SYSTEM, text,
            lambda value: validate_payload(value, text), logs,
            repair_prompt='请修复以下校验问题，并重新输出完整 JSON。原题题面必须逐字复制材料，不得改写：\n{issues}',
        )
        if error:
            return SkillResult(errors=[error], logs=logs)

        chapters = []
        for index, item in enumerate(data['chapters'], 1):
            source_statement = item['sourceStatement'].strip()
            chapter = {
                'title': item['title'].strip(),
                'lessonTitle': item['lessonTitle'].strip(),
                'story': item['story'].strip(),
                'task': source_statement,
                'explanation': item['explanation'].strip(),
                'knowledge': [value.strip() for value in item['knowledge'] if value.strip()],
                'materials': [value.strip() for value in item['materials'] if value.strip()],
                'steps': [value.strip() for value in item['steps'] if value.strip()],
                'practice': item['practice'].strip(),
                'attachmentNames': [],
            }
            chapters.append(chapter)

        try:
            if source == 'file' and input_path.suffix.lower() == '.pdf':
                self._attach_pdf_images(ctx, chapters, input_path, logs)
            elif source == 'screenshot' or input_path.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp'):
                self._attach_input_image(ctx, chapters, input_path, logs)
        except (OSError, RuntimeError, ValueError) as error:
            return SkillResult(errors=[f'原材料图片附件处理失败：{error}'], logs=logs)

        model = str(ctx.options.get('model') or 'gemini-flash')
        brief = {
            'scratchTask': 'work',
            'sourceImport': True,
            'title': data['title'].strip(),
            'audience': str(data.get('audience') or '适合 Scratch 初学者（请教师核对）').strip(),
            'duration': str(data.get('duration') or '45').strip(),
            'summary': data['summary'].strip(),
            'story': '',
            'chapterCount': len(chapters),
            'model': model,
            'objectives': {
                'knowledge': _items(data.get('knowledge')) or ['理解 Scratch 作品的角色、背景与程序结构。'],
                'methods': _items(data.get('methods')) or ['通过示范、分步搭建和自主创作完成作品。'],
                'values': _items(data.get('values')) or ['培养观察、表达与耐心调试的习惯。'],
            },
            'keyPoints': _items(data.get('keyPoints')) or ['按作品要求组织角色、背景和积木。'],
            'difficulties': _items(data.get('difficulties')) or ['理解事件、动作和舞台效果之间的关系。'],
        }
        payload = {'kind': self.name, 'brief': brief, 'chapters': chapters}
        (ctx.work_root / 'manifest.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
        logs.append(f'已生成 {len(chapters)} 个 Scratch 作品课时草稿，等待教师预览并确认入库。')
        return SkillResult(payload=payload, logs=logs)

    @staticmethod
    def _attach_pdf_images(ctx, chapters, pdf_path, logs):
        from app.pdf_assets import extract_pdf_images

        assets, asset_logs = extract_pdf_images(pdf_path, 'scratch_work')
        assets = [asset for asset in assets if asset.question_type == 'scratch_work']
        logs.extend(asset_logs)
        if len(assets) > 40 or sum(len(asset.content) for asset in assets) > 32 * 1024 * 1024:
            raise ValueError('PDF 作品题图片超过 40 张或 32MB，请按章节拆分 PDF 后重新导入。')
        assigned = set()
        marker = re.compile(re.escape(IMAGE_MARKER))
        for asset in assets:
            index = (asset.question_index or 1) - 1
            if len(chapters) == 1:
                index = 0
            if not 0 <= index < len(chapters):
                continue
            chapter = chapters[index]
            reference = f'![原卷第 {asset.page} 页插图](file://{asset.filename})'
            source = chapter['task']
            if marker.search(source):
                source = marker.sub(reference, source, count=1)
            else:
                source = source.rstrip() + '\n\n' + reference
            chapter['task'] = source
            chapter['attachmentNames'].append(asset.filename)
            assigned.add(asset.filename)
        unplaced = [asset for asset in assets if asset.filename not in assigned]
        if unplaced and chapters:
            for asset in unplaced:
                chapters[0]['task'] += f'\n\n![原卷第 {asset.page} 页插图](file://{asset.filename})'
                chapters[0]['attachmentNames'].append(asset.filename)
        for asset in assets:
            target = ctx.work_root / 'attachments' / asset.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(asset.content)
        logs.append(f'PDF 原卷图片：已提取 {len(assets)} 张独立图片，整页扫描图未作为附件。')

    @staticmethod
    def _attach_input_image(ctx, chapters, image_path, logs):
        if not chapters:
            return
        suffix = image_path.suffix.lower()
        filename = f'source-screenshot{suffix if suffix in (".png", ".jpg", ".jpeg", ".webp") else ".png"}'
        target = ctx.work_root / 'attachments' / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(image_path.read_bytes())
        chapters[0]['task'] += f'\n\n![原始截图](file://{filename})'
        chapters[0]['attachmentNames'].append(filename)
        logs.append('已把输入截图作为原题图片附件保存。')
