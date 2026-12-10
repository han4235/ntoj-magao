"""Generate sample pairs for Hydro's Scratch variable-based judge."""
import json
import math
import re

from app.hydro_problem import content_zh, load_problem
from app.screenshot import with_statement_images
from app.skills.base import Skill, SkillResult
from app.skills.pdf_to_packs import _chat_until_valid


BEGIN = '<!-- scratch-judge-samples:begin -->'
END = '<!-- scratch-judge-samples:end -->'
SECTION = re.compile(re.escape(BEGIN) + r'.*?' + re.escape(END), re.S)
SYSTEM = """根据 Scratch 编程题的文字和题面附件生成 1 至 3 组评测样例。优先复用原卷输入输出样例。
只输出 JSON：{"outputVariables":["b","r"],"samples":[{"input":{"m":100},"output":{"b":"7","r":"9"}}]}。
按题面顺序列出所有需要检查的输出名称。输入输出名称必须保留原题拼写和大小写。列表原地更新时，同一名称同时出现在输入和输出。
input 的普通变量值用数字、字符串或布尔值，列表用同类值的一维数组。没有外部输入时使用空对象。
output 使用名称索引，普通变量值用 Scratch 实际存储值对应的单行字符串，列表用单行字符串数组。保留列表顺序。
各组样例保持输入输出名称及变量或列表类型一致。不要将变量结果改成对白，也不要把两个输出变量合并为一个。
如果题面无法辨认或不能确定输入输出，返回空 samples，禁止猜测。
"""


def valid_name(value):
    return (
        isinstance(value, str) and 0 < len(value) <= 128
        and value == value.strip() and not any(ord(c) < 32 for c in value)
        and '```' not in value
    )


def valid_input(value):
    return (
        type(value) in (str, bool)
        or (type(value) is float and math.isfinite(value))
        or (type(value) is int and abs(value) <= 2**53 - 1)
    )


def valid_output(value):
    return isinstance(value, str) and not any(c in value for c in ('\r', '\n', '```'))


def valid_value(value, check_scalar):
    return all(map(check_scalar, value)) if isinstance(value, list) else check_scalar(value)


def sample_issues(data):
    names = data.get('outputVariables') if isinstance(data, dict) else None
    if not isinstance(names, list) or not names or not all(map(valid_name, names)) or len(set(names)) != len(names):
        return ['需要声明名称唯一、顺序固定的输出变量或列表']
    samples = data.get('samples')
    if not isinstance(samples, list) or not 1 <= len(samples) <= 3:
        return ['需要 1 至 3 组可核实的样例']
    expected_types = None
    seen = set()
    for sample in samples:
        if not isinstance(sample, dict) or not isinstance(sample.get('input'), dict):
            return ['每组输入必须是 JSON 对象']
        values = sample['input']
        output = sample.get('output')
        if not all(valid_name(name) and valid_value(value, valid_input) for name, value in values.items()):
            return ['输入值须为普通变量或一维列表']
        if not isinstance(output, dict) or output.keys() != set(names):
            return ['每组必须给出所有指定输出，名称一致']
        if not all(valid_value(value, valid_output) for value in output.values()):
            return ['输出须为单行字符串或单行字符串列表']
        input_types = {name: isinstance(value, list) for name, value in values.items()}
        output_types = {name: isinstance(value, list) for name, value in output.items()}
        if any(input_types[name] != output_types[name] for name in input_types.keys() & output_types.keys()):
            return ['同名输入和输出必须都是普通变量或都是列表']
        types = (input_types, output_types)
        if expected_types is not None and expected_types != types:
            return ['所有样例须使用相同的输入输出名称和类型']
        expected_types = types
        identifier = json.dumps(values, sort_keys=True)
        if identifier in seen:
            return ['请提供不同的输入样例']
        seen.add(identifier)
        if len(identifier) > 8000 or len(json.dumps(output, ensure_ascii=False)) > 8000:
            return ['样例过长']
    return []


class ScratchSampleRegenSkill(Skill):
    name = 'scratch_sample_regen'
    accepts = ['.json', 'text/plain', 'application/octet-stream', '']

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
        try:
            material = with_statement_images(
                statement[:60000], statement, input_path, bundle='sample-images.json', action=' AI 样例再生',
            )
        except (OSError, ValueError) as error:
            return SkillResult(errors=[str(error)], logs=logs)
        data, error = await _chat_until_valid(ctx, SYSTEM, material, sample_issues, logs)
        if error:
            return SkillResult(errors=[error], logs=logs)
        names = data['outputVariables']
        first = data['samples'][0]
        structured = len(names) > 1 or any(
            isinstance(value, list) for value in (*first['input'].values(), *first['output'].values())
        )
        samples = []
        for sample in data['samples']:
            values = [sample['output'][name] for name in names]
            test_input = {'$scratch': {'input': sample['input'], 'output': names if structured else names[0]}}
            test_output = json.dumps(values, ensure_ascii=False, separators=(',', ':')) if structured else values[0]
            samples.append({
                'input': json.dumps(test_input, ensure_ascii=False, allow_nan=False) + '\n',
                'output': test_output + '\n',
            })
        return SkillResult(logs=logs, payload={
            'domainId': domain_id, 'docId': doc_id, 'sourceZh': original,
            'samples': samples, 'outputVariables': names,
        })
