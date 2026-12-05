"""Generate sample pairs for Hydro's Scratch variable-based judge."""
import json
import math
import re

from app.hydro_problem import content_zh, load_problem
from app.skills.base import Skill, SkillResult
from app.skills.pdf_to_packs import _chat_until_valid


BEGIN = '<!-- scratch-judge-samples:begin -->'
END = '<!-- scratch-judge-samples:end -->'
SECTION = re.compile(re.escape(BEGIN) + r'.*?' + re.escape(END), re.S)
SYSTEM = """根据 Scratch 编程题题面生成 1 至 3 组评测样例。
只输出 JSON：{"outputVariable":"result","samples":[{"input":{"a":3,"b":5},"output":"8"}]}。
题面已定义输入变量时必须使用原名；否则为每项输入选择有意义的固定变量名。
每组 input 必须是 JSON 对象，键是 Scratch 中唯一的普通变量名，值只能是数字、字符串或布尔值。
若题面指定存放答案的普通变量，outputVariable 必须逐字使用该名称（例如 ans），否则使用 result。输出变量不能同时用作输入。不能使用数组、嵌套对象或 null；只有无需外部输入时才用空对象。
所有样例使用同一组输入变量。输出是 outputVariable 对应的唯一普通变量的文本值，不能输出 JSON 包装、解释或舞台对白。
按题意算出正确结果，覆盖典型输入和边界。无需生成标程、测试配置或完整测试数据。
"""


def sample_issues(data):
    output_variable = data.get('outputVariable')
    if (
        not isinstance(output_variable, str) or not output_variable.strip()
        or output_variable != output_variable.strip() or len(output_variable) > 128
        or any(ord(c) < 32 for c in output_variable) or '```' in output_variable
    ):
        return ['需要声明有效的输出变量名']
    samples = data.get('samples')
    if not isinstance(samples, list) or not 1 <= len(samples) <= 3:
        return ['需要 1 至 3 组样例']
    names = None
    seen = set()
    for sample in samples:
        if not isinstance(sample, dict) or not isinstance(sample.get('input'), dict):
            return ['每组输入必须是 JSON 对象']
        values = sample['input']
        if any(
            not key.strip() or key != key.strip() or key == output_variable
            or type(value) not in (str, bool, int, float)
            or (type(value) is float and not math.isfinite(value))
            or (type(value) is int and abs(value) > 2**53 - 1)
            for key, value in values.items()
        ):
            return ['输入变量名须有效且不能与输出变量重名；值须为字符串、布尔值或可表示的有限数字']
        if names is not None and names != values.keys():
            return ['所有样例须使用同一组输入变量']
        names = values.keys()
        identifier = json.dumps(values, sort_keys=True)
        if identifier in seen:
            return ['请提供不同的输入样例']
        seen.add(identifier)
        output = sample.get('output')
        if not isinstance(output, str) or not output.strip() or '\r' in output or '\n' in output or '```' in output:
            return ['输出须为指定变量的单行文本值']
        if '```' in identifier or len(identifier) > 8000 or len(output) > 8000:
            return ['样例过长或含有无效的 Markdown 围栏']
    return []


class ScratchSampleRegenSkill(Skill):
    name = 'scratch_sample_regen'
    accepts = ['text/plain', 'application/octet-stream', '']

    async def run(self, ctx, input_path):
        domain_id = str(ctx.options.get('domain_id') or '').strip()
        doc_id = int(ctx.options.get('doc_id') or 0)
        if not domain_id or not doc_id:
            return SkillResult(errors=['缺少题目编号或域'])
        pdoc = load_problem(domain_id, doc_id)
        tags = pdoc.get('tag') or []
        if 'Scratch' not in tags or 'Scratch作品题' in tags or pdoc.get('reference'):
            return SkillResult(errors=['仅支持本域的 Scratch 编程题'])
        original = content_zh(pdoc)
        statement = SECTION.sub('', original).rstrip()
        if not statement:
            return SkillResult(errors=['题面为空，无法生成样例'])
        if not ctx.llm or not ctx.llm.configured():
            return SkillResult(errors=['未配置可用模型'])
        logs = ['按 Scratch 评测器的变量读写规则生成样例']
        data, error = await _chat_until_valid(ctx, SYSTEM, statement[:60000], sample_issues, logs)
        if error:
            return SkillResult(errors=[error], logs=logs)
        samples = [{
            'input': json.dumps({
                '$scratch': {'input': sample['input'], 'output': data['outputVariable']},
            }, ensure_ascii=False, allow_nan=False) + '\n',
            'output': sample['output'] + '\n',
        } for sample in data['samples']]
        return SkillResult(logs=logs, payload={
            'domainId': domain_id, 'docId': doc_id, 'sourceZh': original,
            'samples': samples, 'outputVariable': data['outputVariable'],
        })
