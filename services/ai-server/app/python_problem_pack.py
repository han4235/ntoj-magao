"""Python 单题题包校验与写盘；不调用 C++ 搬题姬的题包或生成器。"""
import ast
import re
import secrets
from pathlib import Path

from app.ojimport_spec import (
    extract_official_difficulty,
    normalize_problem_title,
    strip_official_difficulty_marker,
    validate_programming_difficulty,
)
from app.tag_taxonomy import resolve_knowledge_tags
from app.python_testdata_run import run_python_testdata_pipeline
from app.testdata_run import build_testdata_config, normalize_total_cases
from app.skills.base import SkillResult

_PID_RE = re.compile(r'^aip[a-f0-9]{6}$')
_TESTPOINT_RE = re.compile(r'测试点')
_PINNED_CASES_RE = re.compile(r'(\d+)\s*个\s*测试点|测试点(?:总数|共)\s*(\d+)')


def _strip_fence(source: str) -> str:
    text = (source or '').strip()
    match = re.match(r'^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```$', text)
    return match.group(1).strip() if match else text


def _yaml(text: str) -> str:
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"').replace('\n', '\\n') + '"'


def _new_pid(used: set[str]) -> str:
    pid = 'aip' + secrets.token_hex(3)
    while pid in used or not _PID_RE.fullmatch(pid):
        pid = 'aip' + secrets.token_hex(3)
    used.add(pid)
    return pid


def normalize_python_item(item) -> tuple[dict, list[str]]:
    """验证 Python 题包字段，不执行模型代码。"""
    if not isinstance(item, dict):
        return {}, ['题目不是对象']
    issues: list[str] = []
    yaml_title = normalize_problem_title(str(item.get('yaml_title') or item.get('title') or ''))
    heading = normalize_problem_title(str(item.get('heading') or yaml_title))
    if not yaml_title or not heading:
        issues.append('yaml_title 和 heading 不能为空')
    if len(yaml_title) > 120:
        issues.append('yaml_title 超过 120 字')
    description = strip_official_difficulty_marker(str(item.get('description') or ''))
    if not description:
        issues.append('题目描述为空')

    samples: list[tuple[str, str, str]] = []
    raw_samples = item.get('samples')
    if not isinstance(raw_samples, list) or not raw_samples:
        issues.append('题目缺少样例')
    else:
        for index, sample in enumerate(raw_samples, 1):
            if not isinstance(sample, dict):
                issues.append(f'第 {index} 组样例格式不对')
                continue
            if 'input' not in sample or 'output' not in sample:
                issues.append(f'第 {index} 组样例缺少输入或输出字段')
                continue
            inp = str(sample.get('input') or '').replace('\r\n', '\n').replace('\r', '\n')
            out = str(sample.get('output') or '').replace('\r\n', '\n').replace('\r', '\n')
            if re.fullmatch(
                r'\s*[（(]?\s*(?:无输出|直接退出查询[，,、\s]*不显示任何数据)\s*[）)]?\s*[。.!！]?\s*',
                out,
            ):
                out = ''
            explanation = str(sample.get('explanation') or '').strip()
            samples.append((inp, out, explanation))

    raw_tags = item.get('tags') if isinstance(item.get('tags'), list) else []
    tags, tag_issues = resolve_knowledge_tags(
        raw_tags,
        primary_tag=str(item.get('primary_tag') or '').strip() or None,
        language='python',
        max_tags=4,
    )
    issues.extend(tag_issues)

    difficulty, diff_issues = validate_programming_difficulty(
        item.get('difficulty'),
        tags=tags,
        difficulty_reason=item.get('difficulty_reason'),
        official_difficulty=item.get('_official_difficulty'),
    )
    issues.extend(diff_issues)

    std_python = _strip_fence(str(item.get('std_python') or ''))
    if not std_python:
        issues.append('缺少完整 std_python')
    else:
        try:
            std_tree = ast.parse(std_python)
        except SyntaxError:
            std_tree = None
        if std_tree:
            for node in ast.walk(std_tree):
                if not (
                    isinstance(node, ast.Call)
                    and isinstance(node.func, ast.Name)
                    and node.func.id == 'input'
                    and node.args
                ):
                    continue
                try:
                    prompt = ast.literal_eval(node.args[0])
                except (ValueError, TypeError, SyntaxError):
                    prompt = None
                if isinstance(prompt, str) and not prompt.strip():
                    continue
                if isinstance(prompt, str) and any(prompt in sample[1] for sample in samples):
                    continue
                issues.append('std_python 的 input() 提示语会进入标准输出，但题目样例没有要求输出提示语；请改用 input() 读取')
                break
    mkin_python = _strip_fence(str(item.get('mkin_python') or ''))
    if not re.search(r'\bdef\s+gen_test\s*\(\s*case\b', mkin_python):
        issues.append('mkin_python 须定义 gen_test(case)')
    if item.get('std_cpp') or item.get('mkin_h'):
        issues.append('Python 题包不能包含 std_cpp 或 mkin_h 字段')

    try:
        total_cases = normalize_total_cases(item.get('total_cases'))
    except ValueError as e:
        issues.append(str(e))
        total_cases = 0
    if total_cases and len(samples) > total_cases:
        issues.append('total_cases 不能少于题目样例数量')
    if total_cases:
        try:
            build_testdata_config(item.get('subtasks'), total_cases)
        except ValueError as e:
            issues.append(str(e))

    if issues:
        return {}, issues
    return {
        'yaml_title': yaml_title,
        'heading': heading,
        'description': description,
        'input_format': str(item.get('input_format') or '').strip(),
        'output_format': str(item.get('output_format') or '').strip(),
        'samples': samples,
        'hint': str(item.get('hint') or '').strip(),
        'constraints': str(item.get('constraints') or '').strip(),
        'tags': tags,
        'difficulty': difficulty,
        'total_cases': total_cases,
        'subtasks': item.get('subtasks'),
        'std_python': std_python,
        'mkin_python': mkin_python,
    }, []


def python_single_issues(data: dict, text: str = '') -> list[str]:
    problems = data.get('problems')
    if not isinstance(problems, list) or not problems:
        return []
    official_diff = extract_official_difficulty(text) if len(problems) == 1 else None
    issues: list[str] = []
    for index, item in enumerate(problems, 1):
        if isinstance(item, dict) and official_diff is not None:
            item['difficulty'] = official_diff
            item['_official_difficulty'] = official_diff
        if isinstance(item, dict) and _TESTPOINT_RE.search(text or ''):
            match = _PINNED_CASES_RE.search(text or '')
            want = (match.group(1) or match.group(2)) if match else ''
            if item.get('total_cases') in (None, ''):
                issues.append(
                    f'第 {index} 题: 题面写有测试点划分'
                    + (f'（共 {want} 个）' if want else '')
                    + '，必须填写 total_cases',
                )
            if not item.get('subtasks'):
                issues.append(f'第 {index} 题: 题面写有测试点划分，必须填写 subtasks')
        _, item_issues = normalize_python_item(item)
        issues.extend(f'第 {index} 题: {issue}' for issue in item_issues)
    return issues


def _write_python_yaml(path: Path, pid: str, title: str, tags: list[str], difficulty: int) -> None:
    python_tags = list(dict.fromkeys(['Python', '编程题', *tags]))
    tag_yaml = ''.join(f'  - {_yaml(tag)}\n' for tag in python_tags)
    extra = f'difficulty: {difficulty}\n' if difficulty else ''
    path.write_text(f'pid: {pid}\ntitle: {_yaml(title)}\ntag:\n{tag_yaml}{extra}', encoding='utf-8')


def _write_python_problem(root: Path, item: dict, used: set[str], logs: list[str]) -> Path:
    norm, issues = normalize_python_item(item)
    if issues:
        raise ValueError('；'.join(issues))
    pid = _new_pid(used)
    work = root / f'work_{pid}_python'
    work.mkdir(parents=True)
    _write_python_yaml(work / 'problem.yaml', pid, norm['yaml_title'], norm['tags'], norm['difficulty'])

    blocks = ['<div class="water">', '', f"# {norm['heading']}", '', '#### 题目描述', norm['description'], '']
    for label, key in (('输入格式', 'input_format'), ('输出格式', 'output_format')):
        if norm[key]:
            blocks.extend([f'#### {label}', norm[key], ''])
    for number, (inp, out, explanation) in enumerate(norm['samples'], 1):
        blocks.extend([
            f'#### 样例输入 #{number}', '```', inp.rstrip('\n'), '```', '',
            f'#### 样例输出 #{number}', '```', out.rstrip('\n'), '```', '',
        ])
        if explanation:
            blocks.extend([f'#### 样例解释 #{number}', explanation, ''])
    if norm['hint']:
        blocks.extend(['#### 说明/提示', norm['hint'], ''])
    if norm['constraints']:
        blocks.extend(['#### 数据范围', norm['constraints'], ''])
    blocks.append('</div>')
    (work / 'problem_zh.md').write_text('\n'.join(blocks) + '\n', encoding='utf-8')
    (work / 'std.py').write_text(norm['std_python'].rstrip() + '\n', encoding='utf-8')
    (work / 'mkin.py').write_text(norm['mkin_python'].rstrip() + '\n', encoding='utf-8')
    logs.append('step03-06: 已写 Python problem.yaml / problem_zh.md / std.py / mkin.py')
    try:
        run_python_testdata_pipeline(
            work,
            logs,
            norm['total_cases'],
            norm['subtasks'],
            norm['samples'],
        )
    except (RuntimeError, ValueError) as e:
        raise ValueError(str(e)) from e
    logs.append('Python 题包已生成，待打包导入')
    return work


def python_single_packs(root: Path, data: dict, logs: list[str]) -> SkillResult:
    problems = data.get('problems')
    if not isinstance(problems, list) or not problems:
        raise ValueError(
            'Python 搬题姬没有抽出编程题；请先核对 extracted.md 中的题面是否完整。',
        )
    works = []
    errors = []
    used: set[str] = set()
    for index, item in enumerate(problems, 1):
        try:
            work = _write_python_problem(root, item, used, logs)
        except ValueError as e:
            errors.append(f'第 {index} 题: {e}')
            continue
        works.append(work)
        logs.append(f'已生成 Python 题包 {work.name}')
    if not works:
        errors.append('没有生成 Python 题包')
    return SkillResult(work_dirs=works, logs=logs, errors=errors)
