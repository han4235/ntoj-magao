"""Python 搬题姬规范加载器；与 C++ app.ojimport_spec 独立。"""
import sys
from functools import lru_cache
from pathlib import Path

from app.tag_taxonomy import compact_taxonomy_markdown

SPEC_ROOT = Path(__file__).resolve().parent.parent / 'ojimport_python'
REQUIRED_FILES = ['VERSION', 'FLOW.md', 'prompts/single_preamble.md']


def bundle_missing() -> list[str]:
    return [rel for rel in REQUIRED_FILES if not (SPEC_ROOT / rel).is_file()]


@lru_cache(maxsize=1)
def spec_version() -> str:
    path = SPEC_ROOT / 'VERSION'
    if not path.is_file():
        return 'unknown'
    return path.read_text(encoding='utf-8').strip().splitlines()[0].strip()


@lru_cache(maxsize=1)
def single_llm_system() -> str:
    path = SPEC_ROOT / 'prompts/single_preamble.md'
    if not path.is_file():
        raise FileNotFoundError(f'缺少 Python 搬题姬材料: {path}')
    base = path.read_text(encoding='utf-8').strip()
    return base + '\n\n## 标准细粒度标签词表（仅限从中选择）\n\n' + compact_taxonomy_markdown(include_python=True)


def main() -> int:
    missing = bundle_missing()
    if missing:
        print('Python 搬题姬材料缺失:', ', '.join(missing), file=sys.stderr)
        return 1
    print(f'ojimport-python {spec_version()} OK, single_prompt={len(single_llm_system())} chars')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
