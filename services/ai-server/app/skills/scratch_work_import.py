"""Scratch 作品题与编程题的独立导入流程。"""
import json
import re
from pathlib import Path

from app.skills.base import Skill, SkillContext, SkillResult
from app.skills.pdf_to_packs import _chat_until_valid, _to_markdown


WORK_PROMPT = """从材料中抽取 Scratch 作品题，每道作品题输出一条独立的题库草稿。
只输出 JSON 对象：{"problems":[{"title":"题目标题","statement":"原题完整题面"}]}。

只抽取以制作 Scratch 作品为目标的题目。跳过选择题、判断题和按输入输出自动评测的编程题。
按原材料顺序逐字摘录完整题干、作品要求及原有样例，不增删改写，不加入答案、教学步骤或相邻题目。
原题有插图时，在对应位置放置【原卷图片】。每次最多抽取 12 道，没有作品题时返回空 problems。
"""

PROGRAM_PROMPT = """从材料中抽取适合用 Scratch 编写程序、可以按输入输出判定的编程题。
只输出 JSON 对象：{"problems":[{"title":"题目标题","statement":"原题完整题面"}]}。

跳过作品创作题、积木知识题、选择题和判断题。题目需有明确的输入、输出及计算规则。
按材料顺序逐字摘录完整题意、输入格式、输出格式、数据范围及原有样例，保留样例的换行。
不得新增样例、评测数据、答案或教学步骤。若有插图，在对应位置放置【原卷图片】。
每次最多抽取 12 道，没有符合条件的编程题时返回空 problems。
"""

IMAGE_MARKER = '【原卷图片】'


def _normalized(value):
    return re.sub(r'\s+', ' ', value).strip()


def validate_payload(data, source_text):
    problems = data.get('problems') if isinstance(data, dict) else None
    if not isinstance(problems, list) or not 1 <= len(problems) <= 12:
        return ['材料中没有可靠识别出 1 至 12 道指定类型的 Scratch 题目']
    source = _normalized(source_text)
    issues = []
    for index, problem in enumerate(problems, 1):
        if not isinstance(problem, dict) or any(
            not isinstance(problem.get(key), str) or not problem[key].strip()
            for key in ('title', 'statement')
        ):
            issues.append(f'第 {index} 道题缺少标题或题面')
            continue
        statement = _normalized(problem['statement'].replace(IMAGE_MARKER, ''))
        if not statement or statement not in source:
            issues.append(f'第 {index} 道题的题面必须逐字来自材料')
    return issues


class ScratchProblemImport(Skill):
    accepts = ['.pdf', '.doc', '.docx', '.txt', '.md', '.markdown', '.png', '.jpg', '.jpeg', '.webp']

    async def run(self, ctx: SkillContext, input_path: Path) -> SkillResult:
        logs = [f'独立流程：{self.name}']
        if not ctx.llm or not ctx.llm.configured():
            return SkillResult(errors=['未配置可用模型'], logs=logs)
        source = str(ctx.options.get('source') or 'file').strip()
        try:
            text, extracted_logs = await _to_markdown(ctx, input_path, source)
        except (ValueError, FileNotFoundError, RuntimeError) as error:
            return SkillResult(errors=[str(error)], logs=logs)
        logs.extend(extracted_logs)
        return await self.generate_from_text(ctx, text, logs, input_path, source)

    async def generate_from_text(self, ctx, text, logs, input_path=None, source='text', *, mixed_pdf=False):
        if not text.strip():
            return SkillResult(errors=['材料没有可用正文，请换用清晰的 PDF、文本或截图。'], logs=logs)
        if len(text) > 100000:
            return SkillResult(errors=['材料超过 10 万字，请拆分后导入，避免漏题。'], logs=logs)
        (ctx.work_root / 'extracted.md').write_text(text, encoding='utf-8')
        data, error = await _chat_until_valid(
            ctx, self.prompt, text,
            lambda value: validate_payload(value, text), logs,
            repair_prompt='请修复以下校验问题，并重新输出完整 JSON。原题题面必须逐字复制材料，不得改写：\n{issues}',
        )
        if error:
            return SkillResult(errors=[error], logs=logs)

        problems = [{
            'title': item['title'].strip(),
            'statement': item['statement'].strip(),
            'importKind': self.kind,
            'attachmentNames': [],
        } for item in data['problems']]
        try:
            if input_path and source == 'file' and input_path.suffix.lower() == '.pdf':
                self._attach_pdf_images(ctx, problems, input_path, logs, use_titles=mixed_pdf)
            elif input_path and (source == 'screenshot' or input_path.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp')):
                self._attach_input_image(ctx, problems, input_path, logs)
        except (OSError, RuntimeError, ValueError) as error:
            return SkillResult(errors=[f'原材料图片附件处理失败：{error}'], logs=logs)
        if any(IMAGE_MARKER in problem['statement'] for problem in problems):
            logs.append('部分原图未能自动对应到题面，请在确认入库前核对。')
            for problem in problems:
                problem['statement'] = problem['statement'].replace(IMAGE_MARKER, '（原题插图待补）')

        payload = {'kind': self.name, 'problems': problems}
        (ctx.work_root / 'manifest.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
        logs.append(f'已生成 {len(problems)} 道 {self.label}草稿，任务页会自动导入题库。')
        return SkillResult(payload=payload, logs=logs)

    def _attach_pdf_images(self, ctx, problems, pdf_path, logs, *, use_titles=False):
        from app.pdf_assets import extract_pdf_images

        assets, asset_logs = extract_pdf_images(
            pdf_path, self.kind, question_titles=[problem['title'] for problem in problems] if use_titles else None,
            exclude_answer_images=True,
        )
        assets = [asset for asset in assets if asset.question_type == self.kind]
        logs.extend(asset_logs)
        if len(assets) > 40 or sum(len(asset.content) for asset in assets) > 32 * 1024 * 1024:
            raise ValueError('PDF 题目图片超过 40 张或 32MB，请按章节拆分 PDF 后重新导入。')
        assigned = set()
        marker = re.compile(re.escape(IMAGE_MARKER))
        for asset in assets:
            index = (asset.question_index or 1) - 1
            if len(problems) == 1:
                index = 0
            if not 0 <= index < len(problems):
                continue
            problem = problems[index]
            reference = f'![](file://{asset.filename})'
            source = problem['statement']
            if marker.search(source):
                source = marker.sub(reference, source, count=1)
            else:
                source = source.rstrip() + '\n\n' + reference
            problem['statement'] = source
            problem['attachmentNames'].append(asset.filename)
            assigned.add(asset.filename)
        unplaced = [asset for asset in assets if asset.filename not in assigned]
        if unplaced and problems:
            for asset in unplaced:
                problems[0]['statement'] += f'\n\n![](file://{asset.filename})'
                problems[0]['attachmentNames'].append(asset.filename)
        for asset in assets:
            target = ctx.work_root / 'attachments' / asset.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(asset.content)
        logs.append(f'PDF 原卷图片：已提取 {len(assets)} 张独立图片，整页扫描图未作为附件。')

    @staticmethod
    def _attach_input_image(ctx, problems, image_path, logs):
        if not problems:
            return
        suffix = image_path.suffix.lower()
        filename = f'source-screenshot{suffix if suffix in (".png", ".jpg", ".jpeg", ".webp") else ".png"}'
        target = ctx.work_root / 'attachments' / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(image_path.read_bytes())
        reference = f'![原始截图](file://{filename})'
        for problem in problems:
            statement = problem['statement']
            problem['statement'] = (
                statement.replace(IMAGE_MARKER, reference) if IMAGE_MARKER in statement
                else statement + f'\n\n{reference}'
            )
            problem['attachmentNames'].append(filename)
        logs.append('已把输入截图作为原题图片附件保存。')


class ScratchWorkImport(ScratchProblemImport):
    name = 'scratch_work_import'
    kind = 'scratch_work'
    label = 'Scratch 作品题'
    prompt = WORK_PROMPT


class ScratchProgramImport(ScratchProblemImport):
    name = 'scratch_program_import'
    kind = 'scratch_program'
    label = 'Scratch 编程题'
    prompt = PROGRAM_PROMPT
