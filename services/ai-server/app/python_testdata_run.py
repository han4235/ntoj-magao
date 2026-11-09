"""Python 搬题姬测试数据生成；不修改或调用 C++ mkdata/mkin 流程。"""
import json
import os
import subprocess
import sys
from pathlib import Path

from app.testdata_run import build_testdata_config, normalize_total_cases

MAX_SOURCE_BYTES = 512 * 1024
MAX_CASE_BYTES = 2 * 1024 * 1024
GENERATOR_TIMEOUT = 60
SOLUTION_TIMEOUT = 15

_GENERATE_CASES = r'''
import contextlib, io, json, runpy, sys
path, count = sys.argv[1], int(sys.argv[2])
with contextlib.redirect_stdout(io.StringIO()):
    namespace = runpy.run_path(path)
    generator = namespace.get("gen_test")
    if not callable(generator):
        raise TypeError("mkin.py 须定义 gen_test(case: int) -> str")
    cases = []
    for number in range(1, count + 1):
        value = generator(number)
        if not isinstance(value, str):
            raise TypeError(f"第 {number} 组输入不是字符串")
        cases.append(value)
sys.stdout.write(json.dumps(cases, ensure_ascii=False))
'''


def _environment() -> dict[str, str]:
    return {**os.environ, 'PYTHONIOENCODING': 'utf-8', 'PYTHONDONTWRITEBYTECODE': '1'}


def _normalize_sample_input(value: str) -> str:
    normalized = value.replace('\r\n', '\n').replace('\r', '\n')
    return normalized[:-1] if normalized.endswith('\n') else normalized


def _run(cmd: list[str], cwd: Path, timeout: int, label: str) -> subprocess.CompletedProcess:
    try:
        result = subprocess.run(
            cmd,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
            timeout=timeout,
            env=_environment(),
        )
    except subprocess.TimeoutExpired as e:
        raise RuntimeError(f'{label} 超过 {timeout} 秒') from e
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or '未知错误').strip()[:1500]
        raise RuntimeError(f'{label} 失败: {detail}')
    return result


def run_python_testdata_pipeline(
    work: Path,
    logs: list[str],
    total_cases: int,
    subtasks,
    samples: list[tuple[str, str, str]],
) -> None:
    """运行 mkin.py 生成输入，再运行 std.py 生成输出并核对题目样例。"""
    total_cases = normalize_total_cases(total_cases)
    if len(samples) > total_cases:
        raise ValueError('total_cases 不能少于题目样例数量')
    generator_path = work / 'mkin.py'
    solution_path = work / 'std.py'
    for path in (generator_path, solution_path):
        if not path.is_file() or path.stat().st_size > MAX_SOURCE_BYTES:
            raise ValueError(f'{path.name} 不存在或超过 {MAX_SOURCE_BYTES} 字节')
        try:
            compile(path.read_text(encoding='utf-8'), path.name, 'exec')
        except (SyntaxError, UnicodeDecodeError) as e:
            raise ValueError(f'{path.name} 语法错误: {e}') from e

    config = build_testdata_config(subtasks, total_cases)
    td = work / 'testdata'
    td.mkdir(parents=True, exist_ok=True)
    (td / 'config.yaml').write_text(config, encoding='utf-8')

    logs.append(f'step07: 运行 Python 测试生成器，生成 {total_cases} 组输入')
    generated = _run(
        [sys.executable, '-c', _GENERATE_CASES, str(generator_path), str(total_cases)],
        work,
        GENERATOR_TIMEOUT,
        '运行 mkin.py',
    )
    try:
        inputs = json.loads(generated.stdout)
    except json.JSONDecodeError as e:
        raise ValueError(f'mkin.py 没有返回有效测试数据: {e}') from e
    if not isinstance(inputs, list) or len(inputs) != total_cases or any(not isinstance(v, str) for v in inputs):
        raise ValueError(f'mkin.py 必须为每组数据返回一个字符串，共 {total_cases} 组')
    if any(len(value.encode('utf-8')) > MAX_CASE_BYTES for value in inputs):
        raise ValueError(f'单组测试输入超过 {MAX_CASE_BYTES} 字节')

    expected_samples = [_normalize_sample_input(sample[0]) for sample in samples]
    for index, expected in enumerate(expected_samples):
        if _normalize_sample_input(inputs[index]) != expected:
            raise ValueError(f'mkin.py 的第 {index + 1} 组输入没有与题面样例完全一致')

    for index, input_text in enumerate(inputs, 1):
        (td / f'{index}.in').write_text(input_text, encoding='utf-8')
        try:
            result = subprocess.run(
                [sys.executable, str(solution_path)],
                cwd=work,
                input=input_text,
                capture_output=True,
                text=True,
                encoding='utf-8',
                errors='replace',
                timeout=SOLUTION_TIMEOUT,
                env=_environment(),
            )
        except subprocess.TimeoutExpired as e:
            raise RuntimeError(f'std.py 计算第 {index} 组输出超过 {SOLUTION_TIMEOUT} 秒') from e
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or '未知错误').strip()[:1500]
            raise RuntimeError(f'std.py 计算第 {index} 组输出失败: {detail}')
        if len(result.stdout.encode('utf-8')) > MAX_CASE_BYTES:
            raise ValueError(f'std.py 第 {index} 组输出超过 {MAX_CASE_BYTES} 字节')
        (td / f'{index}.out').write_text(result.stdout, encoding='utf-8')
        if index <= len(samples):
            expected_output = samples[index - 1][1].strip()
            if result.stdout.strip() != expected_output:
                raise ValueError(f'std.py 在第 {index} 组样例上的输出与题面不一致')
    logs.append(f'step07: Python testdata {total_cases} 组齐全，样例输出已核对')
