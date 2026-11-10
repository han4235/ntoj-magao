"""Python 作品题与海龟题的独立教学导入流程；只生成待确认草稿。"""
import ast
import json
import re
from pathlib import Path

from app.skills.base import Skill, SkillContext, SkillResult
from app.skills.pdf_to_packs import _chat_until_valid, _to_markdown

SPEC_ROOT = Path(__file__).resolve().parents[2]


def _normalize_source(text):
    if not isinstance(text, str):
        return ''
    return re.sub(r'\s+', ' ', text or '').strip()


def validate_payload(data, turtle=False, source_text=''):
    issues = []
    problems = data.get('problems') if isinstance(data, dict) else None
    if not isinstance(problems, list) or not 1 <= len(problems) <= 20:
        return ['problems 必须包含1至20道题']
    normalized_source = _normalize_source(source_text)
    source_statements = []
    if not normalized_source:
        issues.append('缺少原始材料，无法核对原题内容')
    for i, problem in enumerate(problems, 1):
        prefix = f'第{i}题'
        if not isinstance(problem, dict):
            issues.append(prefix + '必须是对象')
            continue
        for key in ('title', 'sourceTitle', 'sourceStatement', 'goal', 'explanation', 'practice', 'referenceCode', 'sourceNote'):
            if not isinstance(problem.get(key), str) or not problem[key].strip():
                if key == 'sourceTitle' and isinstance(problem.get(key), str):
                    continue
                issues.append(prefix + '缺少' + key)
        source_title = problem.get('sourceTitle', '')
        normalized_title = _normalize_source(source_title) if isinstance(source_title, str) else ''
        normalized_statement = _normalize_source(problem.get('sourceStatement', ''))
        if normalized_title and normalized_title not in normalized_source:
            issues.append(prefix + '原题标题必须逐字来自材料')
        if normalized_title and normalized_title not in normalized_statement:
            issues.append(prefix + '原题片段必须包含原题标题')
        if normalized_statement:
            if normalized_statement not in normalized_source:
                issues.append(prefix + '原题片段必须逐字来自材料，不能改写')
            else:
                source_statements.append(normalized_statement)
        knowledge = problem.get('knowledge')
        if not isinstance(knowledge, list) or not knowledge or any(not isinstance(k, str) or not k.strip() for k in knowledge):
            issues.append(prefix + '缺少知识点')
        steps = problem.get('steps')
        if not isinstance(steps, list) or not 1 <= len(steps) <= 12:
            issues.append(prefix + '必须包含1至12个步骤')
            continue
        codes = []
        for n, step in enumerate(steps, 1):
            if not isinstance(step, dict):
                issues.append(f'{prefix}第{n}步必须是对象')
                continue
            for key in ('title', 'explanation', 'code', 'observation'):
                if not isinstance(step.get(key), str) or not step[key].strip():
                    issues.append(f'{prefix}第{n}步缺少{key}')
            codes.append(str(step.get('code') or ''))
            code = '\n\n'.join(codes) if turtle else codes[-1]
            try:
                ast.parse(code)
            except SyntaxError as error:
                issues.append(f'{prefix}第{n}步语法错误：{error.msg}')
        reference = problem.get('referenceCode', '')
        if isinstance(reference, str):
            try:
                ast.parse(reference)
            except SyntaxError as error:
                issues.append(prefix + '参考代码语法错误：' + error.msg)
        if turtle and reference != '\n\n'.join(codes):
            issues.append(prefix + '完整源码必须等于全部步骤代码按两个换行连接')
    if normalized_source and source_statements and normalized_source not in ' '.join(source_statements):
        issues.append('原题片段必须完整覆盖材料，包含题面、输入输出要求和样例')
    return issues


def statement(problem, turtle=False):
    parts = ['## 原题题面', problem['sourceStatement'].strip(),
             '## ' + ('作品目标' if turtle else '任务目标'), problem['goal'],
             '## 课堂讲解', problem['explanation'], '## ' + ('分步绘制' if turtle else '分步示例')]
    for n, step in enumerate(problem['steps'], 1):
        parts.extend([f'### 第 {n} 步：{step["title"]}', step['explanation'],
                      '```python\n' + step['code'] + '\n```', '观察：' + step['observation']])
    parts.extend(['## ' + ('创作练习' if turtle else '动手练习'), problem['practice']])
    return '\n\n'.join(parts) + '\n'


class PythonWorkImport(Skill):
    name = 'python_work_import'
    turtle = False

    async def run(self, ctx: SkillContext, input_path: Path) -> SkillResult:
        logs = [f'独立流程：{self.name} 1.0.0']
        if not ctx.llm or not ctx.llm.configured():
            return SkillResult(errors=['未配置可用模型'], logs=logs)
        try:
            if input_path.suffix.lower() == '.py' and ctx.options.get('source', 'file') == 'file':
                text = input_path.read_text(encoding='utf-8-sig')
            else:
                text, extracted_logs = await _to_markdown(ctx, input_path, ctx.options.get('source', 'file'))
                logs.extend(extracted_logs)
            pdf_path = input_path if input_path.suffix.lower() == '.pdf' and ctx.options.get('source', 'file') == 'file' else None
            return await self.generate_from_text(ctx, text, logs, pdf_path)
        except (ValueError, OSError, RuntimeError) as error:
            return SkillResult(errors=[str(error)], logs=logs)

    async def generate_from_text(
        self, ctx: SkillContext, text: str, logs: list[str] | None = None,
        pdf_path: Path | None = None,
    ) -> SkillResult:
        logs = logs if logs is not None else []
        if not text.strip():
            return SkillResult(errors=['材料没有可用正文'], logs=logs)
        if len(text) > 100000:
            return SkillResult(errors=['材料超过10万字，请拆分后导入，避免遗漏题目'], logs=logs)
        (ctx.work_root / 'extracted.md').write_text(text, encoding='utf-8')
        prompt = (SPEC_ROOT / self.name / 'prompts/import.md').read_text(encoding='utf-8')
        def validate_generated(value):
            # A single already-segmented source block is authoritative. Let the
            # model produce teaching content, then restore the exact OCR source
            # before validation so a paraphrase cannot block importing the pack.
            problems = value.get('problems') if isinstance(value, dict) else None
            if isinstance(problems, list) and len(problems) == 1 and isinstance(problems[0], dict):
                problems[0]['sourceStatement'] = text
            return validate_payload(value, self.turtle, text)

        data, error = await _chat_until_valid(ctx, prompt, text,
            validate_generated, logs,
            repair_prompt='请修复以下问题，重新输出完整JSON。原题片段必须直接复制材料原文，不得总结、改写或遗漏输入输出要求和样例：\n{issues}')
        if error:
            return SkillResult(errors=[error], logs=logs)
        if len(data['problems']) == 1:
            data['problems'][0]['sourceStatement'] = text
        if pdf_path:
            self._attach_pdf_images(ctx, data['problems'], pdf_path, logs)
        for problem in data['problems']:
            if problem['sourceTitle'].strip():
                problem['title'] = problem['sourceTitle'].strip()
            problem['statement'] = statement(problem, self.turtle)
        payload = {'version': '1.0.0', 'kind': self.name, 'problems': data['problems']}
        (ctx.work_root / 'manifest.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
        logs.append('草稿生成完成，等待教师预览并确认入库；代码已做语法检查，尚未执行运行验收')
        return SkillResult(payload=payload, logs=logs)

    def _attach_pdf_images(self, ctx: SkillContext, problems: list[dict], pdf_path: Path, logs: list[str]) -> None:
        from app.pdf_assets import extract_pdf_images

        image_type = 'python_turtle' if self.turtle else 'python_work'
        assets, asset_logs = extract_pdf_images(pdf_path, image_type)
        assets = [asset for asset in assets if asset.question_type == image_type]
        logs.extend(asset_logs)
        if not assets:
            return

        marker_re = re.compile(r'`?【待人工核对：PDF图片】`?')
        assigned: set[str] = set()
        for asset in assets:
            index = (asset.question_index or 1) - 1
            if len(problems) == 1:
                index = 0
            if not 0 <= index < len(problems):
                continue
            problem = problems[index]
            reference = f'![原卷第 {asset.page} 页插图](file://{asset.filename})'
            source = str(problem.get('sourceStatement') or '')
            if asset.option_label:
                source = self._insert_option_image_reference(source, asset.option_label, reference)
                problem['sourceStatement'] = source
            else:
                problem['sourceStatement'] = self._insert_image_reference(source, reference, marker_re)
            problem.setdefault('attachmentNames', []).append(asset.filename)
            assigned.add(asset.filename)

        unplaced = [asset for asset in assets if asset.filename not in assigned]
        if unplaced and problems:
            problem = problems[0]
            appendix = ['## 原卷中未能定位到具体题目的图片']
            for asset in unplaced:
                appendix.append(f'![原卷第 {asset.page} 页插图](file://{asset.filename})')
                problem.setdefault('attachmentNames', []).append(asset.filename)
            problem['sourceStatement'] = str(problem.get('sourceStatement') or '').rstrip() + '\n\n' + '\n\n'.join(appendix)

        for asset in assets:
            target = ctx.work_root / 'attachments' / asset.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(asset.content)
        logs.append(f'PDF原卷图片对应：已关联 {len(assigned)} 张，未能定位到题目/选项 {len(assets) - len(assigned)} 张')

    @staticmethod
    def _insert_image_reference(value: str, reference: str, marker_re: re.Pattern) -> str:
        match = marker_re.search(value)
        if match:
            return value[:match.start()] + reference + value[match.end():]
        return value.rstrip() + '\n\n' + reference if value.strip() else reference

    @staticmethod
    def _insert_option_image_reference(value: str, label: str, reference: str) -> str:
        lines = value.splitlines()
        option_re = re.compile(r'^\s*([A-F])[.．、)]?(?:\s|$)')
        start = next((i for i, line in enumerate(lines) if (m := option_re.match(line)) and m.group(1) == label), None)
        if start is None:
            return value.rstrip() + '\n\n' + reference if value.strip() else reference
        end = len(lines)
        for i in range(start + 1, len(lines)):
            option = option_re.match(lines[i])
            if (option and option.group(1) != label) or re.match(r'^\s*(?:答案|解析|参考答案)\s*[:：]?', lines[i]):
                end = i
                break
        lines.insert(end, reference)
        return '\n'.join(lines)


class PythonTurtleImport(PythonWorkImport):
    name = 'python_turtle_import'
    turtle = True
