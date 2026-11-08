"""Python 题解规范加载器；与 C++ app.solution_spec 独立。"""
import sys
from functools import lru_cache
from pathlib import Path

SPEC_ROOT = Path(__file__).resolve().parent.parent / 'solution_python'
REQUIRED_FILES = ['VERSION', 'FLOW.md', 'prompts/solution_preamble.md']


def bundle_missing() -> list[str]:
    return [rel for rel in REQUIRED_FILES if not (SPEC_ROOT / rel).is_file()]


@lru_cache(maxsize=1)
def spec_version() -> str:
    path = SPEC_ROOT / 'VERSION'
    if not path.is_file():
        return 'unknown'
    return path.read_text(encoding='utf-8').strip().splitlines()[0].strip()


@lru_cache(maxsize=1)
def solution_llm_system() -> str:
    path = SPEC_ROOT / 'prompts/solution_preamble.md'
    if not path.is_file():
        raise FileNotFoundError(f'缺少 Python 题解材料: {path}')
    return path.read_text(encoding='utf-8').strip()


def main() -> int:
    missing = bundle_missing()
    if missing:
        print('Python 题解材料缺失:', ', '.join(missing), file=sys.stderr)
        return 1
    print(f'solution-python {spec_version()} OK, prompt={len(solution_llm_system())} chars')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
