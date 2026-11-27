"""搬题姬规范加载与单题落盘校验（与 services/ai-server/ojimport/ 同步）。"""
import re
import sys
from functools import lru_cache
from pathlib import Path

from app.tag_taxonomy import (
    compact_taxonomy_markdown,
    has_out_of_gesp_tag,
    resolve_knowledge_tags,
)

SPEC_ROOT = Path(__file__).resolve().parent.parent / 'ojimport'
# 站内既有等级标签为中文数字、无空格（GESP一级…GESP八级），此处按此归一
_GESP_CN = {1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八'}
GESP_TAG_RE = re.compile(r'^GESP\s*([1-8]|[一二三四五六七八])\s*级$')
GESP_LEVEL_OR_THEORY_TAG_RE = re.compile(r'^GESP\s*([1-8]|[一二三四五六七八])\s*级(?:理论)?$')
# 知识点标签上限：多级完整（大类 + 子类），再加等级标签合计 ≤5
KNOWLEDGE_TAG_MAX = 4


def gesp_tag(level: int) -> str:
    return f'GESP{_GESP_CN[level]}级'


def normalize_gesp_level(value: object, contest_type: str | None = None) -> int | None:
    """GESP 等级只对 GESP 考纲内题生效；CSP/NOIP/省选/NOI 官方题与超纲题须传 null。"""
    if contest_type in {'CSP-J', 'CSP-S', 'NOIP', '省选', 'NOI', '超纲'} and value is not None:
        raise ValueError(f'{contest_type} 题目须将 gesp_level 设为 null')
    if isinstance(value, str) and value.isdigit():
        value = int(value)
    if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 8:
        return None
    return value


# GESP 等级与 OJ 七级难度的合理上限（防止模型将 GESP 级别直接当 OJ 难度，如把 7~8 级模板题判成 6 省选）
GESP_MAX_DIFFICULTY = {
    1: 2,
    2: 2,
    3: 3,
    4: 3,
    5: 4,
    6: 4,
    7: 5,
    8: 5,
}
_OFFICIAL_DIFFICULTY_RE = re.compile(r'【原站官方难度[：:]\s*([1-7])\s*】')
_SOURCE_TAGS_MARKER_RE = re.compile(r'【原站参考标签[：:][^】]*】')


def extract_official_difficulty(text: str) -> int | None:
    """从题面提取原站（如洛谷）注入的官方难度 1~7。"""
    match = _OFFICIAL_DIFFICULTY_RE.search(text or '')
    return int(match.group(1)) if match else None


def strip_official_difficulty_marker(text: str) -> str:
    """清除模型可能误抄进题面正文的原站元数据标记（官方难度、原站参考标签）。"""
    cleaned = _OFFICIAL_DIFFICULTY_RE.sub('', text or '')
    cleaned = _SOURCE_TAGS_MARKER_RE.sub('', cleaned)
    return re.sub(r'\n{3,}', '\n\n', cleaned).strip()


def validate_programming_difficulty(
    raw_difficulty: object,
    gesp_level: int | None = None,
    tags: list[str] | None = None,
    *,
    difficulty_reason: object = None,
    official_difficulty: int | None = None,
) -> tuple[int, list[str]]:
    """校验编程题 OJ 难度（1~7 必填），并结合 GESP 等级做上限交叉校验。

    若存在原站官方难度（official_difficulty），直接采信并跳过 GESP 上限与理由校验。
    """
    if isinstance(official_difficulty, int) and not isinstance(official_difficulty, bool) \
            and 1 <= official_difficulty <= 7:
        return official_difficulty, []
    issues: list[str] = []
    if not isinstance(difficulty_reason, str) or not difficulty_reason.strip():
        issues.append('缺少 difficulty_reason：请先写完标准程序，再简述算法层级、思维转化与实现细节作为定难依据')
    val = raw_difficulty
    if isinstance(val, str) and val.strip().isdigit():
        val = int(val.strip())
    if isinstance(val, bool) or not isinstance(val, int) or not 1 <= val <= 7:
        issues.append('编程题 difficulty 必须是 1 到 7 的整数（1=入门 … 7=NOI/NOI+/CTSC），不得填 0 或省略')
        return 0, issues
    level = gesp_level
    if level is None and tags:
        for tag in tags:
            m = GESP_TAG_RE.match(str(tag).strip())
            if m:
                token = m.group(1)
                level = int(token) if token.isdigit() else ('一二三四五六七八'.index(token) + 1)
                break
    if level in GESP_MAX_DIFFICULTY:
        cap = GESP_MAX_DIFFICULTY[level]
        if val > cap:
            issues.append(
                f'GESP {level} 级题目的 OJ 难度上限为 {cap}（请区分 GESP 等级与 OJ 七级难度：'
                f'即使是 GESP 7~8 级模板题/常规题也应评为 3~4，最高不超过 {cap}），当前填了 {val}'
            )
    return val, issues

# 部署镜像须全部存在；缺失则 /health 报错、任务前可发现
_STEP_FILES = [
    'steps/00-detect-url.md',
    'steps/01-init.md',
    'steps/02-get-info.md',
    'steps/03-gesp.md',
    'steps/04-problem.md',
    'steps/05-config.md',
    'steps/06-std.md',
    'steps/07-testdata.md',
    'steps/08-package.md',
    'steps/09-from-file.md',
    'steps/10-from-text.md',
    'steps/11-testdata-only.md',
]

REQUIRED_FILES = [
    'VERSION',
    'FLOW.md',
    'SKILL_AVOID.md',
    'gesp/README.md',
    'prompts/single_preamble.md',
    'prompts/theory_preamble.md',
    'prompts/regen_data_preamble.md',
    *_STEP_FILES,
    'question/problem.yaml',
    'question/problem_zh.md',
    'question/std.cpp',
    'question/mkdata.cpp',
    'question/mkin.h',
    'question/testdata/config.sample-only.yaml',
    'question/testdata/config.full.yaml',
    'theory/README.md',
    'theory/SOURCE.md',
    'theory/FORMAT.md',
    'theory/template/problem.yaml',
    'theory/template/problem_zh.md',
    'theory/template/testdata/config.yaml',
    'theory/example_problem.yaml',
    'theory/example_problem_zh.md',
    'theory/example_testdata_config.yaml',
    'references/testdata-design.md',
]

# 完整课件同步后 training_materials 内应有大量 .md（见 import_gesp_wiki_to_md.py）
GESP_MD_MIN_COUNT = 50

SINGLE_APPEND = [
    *_STEP_FILES,
    'question/problem_zh.md',
    'references/testdata-design.md',
    'SKILL_AVOID.md',
]

GESP_TEXT_LIMIT = 80_000

THEORY_APPEND = [
    'theory/SOURCE.md',
    'theory/FORMAT.md',
    'theory/template/problem.yaml',
    'theory/template/problem_zh.md',
    'theory/template/testdata/config.yaml',
]

REGEN_DATA_APPEND = [
    'steps/11-testdata-only.md',
    'steps/06-std.md',
    'steps/07-testdata.md',
    'references/testdata-design.md',
    'SKILL_AVOID.md',
]


def bundle_missing() -> list[str]:
    missing = []
    for rel in REQUIRED_FILES:
        if not (SPEC_ROOT / rel).is_file():
            missing.append(rel)
    tm = SPEC_ROOT / 'gesp/training_materials'
    md_count = len(list(tm.glob('*.md')))
    if md_count < GESP_MD_MIN_COUNT:
        missing.append(
            f'gesp/training_materials/*.md（当前 {md_count}，完整同步须 ≥{GESP_MD_MIN_COUNT}，'
            '请运行 scripts/import_gesp_wiki_to_md.py）',
        )
    return missing


def _gesp_training_blob() -> str:
    tm = SPEC_ROOT / 'gesp/training_materials'
    chunks: list[str] = ['## gesp/training_materials（Step 03 课件摘录）']
    used = 0
    for path in sorted(tm.iterdir()):
        if path.suffix.lower() not in ('.md', '.cpp') or not path.is_file():
            continue
        text = path.read_text(encoding='utf-8', errors='replace').strip()
        if not text:
            continue
        block = f'### {path.name}\n\n{text}'
        if used + len(block) > GESP_TEXT_LIMIT:
            chunks.append(f'（其余课件见镜像内 gesp/training_materials/，已截断）')
            break
        chunks.append(block)
        used += len(block)
    return '\n\n'.join(chunks) if len(chunks) > 1 else ''


@lru_cache(maxsize=1)
def spec_version() -> str:
    path = SPEC_ROOT / 'VERSION'
    if not path.is_file():
        return 'unknown'
    return path.read_text(encoding='utf-8').strip().splitlines()[0].strip()


def _read(rel: str) -> str:
    path = SPEC_ROOT / rel
    if not path.is_file():
        raise FileNotFoundError(f'缺少搬题姬材料: {path}')
    return path.read_text(encoding='utf-8').strip()


def _join_prompt(parts: list[str]) -> str:
    return '\n\n---\n\n'.join(_read(p) for p in parts)


@lru_cache(maxsize=1)
def single_llm_system() -> str:
    # GESP 1~8 级知识点大纲与思维深度真题剖析已浓缩进 steps/03-gesp.md，
    # 不再把 80KB 原始一级课件全文塞进 system prompt，避免浪费 ~4 万 Token 且截断二～八级。
    return _join_prompt(['prompts/single_preamble.md'] + SINGLE_APPEND)


@lru_cache(maxsize=1)
def theory_llm_system() -> str:
    return _join_prompt(['prompts/theory_preamble.md'] + THEORY_APPEND)


@lru_cache(maxsize=1)
def regen_data_llm_system() -> str:
    return _join_prompt(['prompts/regen_data_preamble.md'] + REGEN_DATA_APPEND)


@lru_cache(maxsize=1)
def sample_testdata_config() -> str:
    return _read('question/testdata/config.sample-only.yaml') + '\n'


@lru_cache(maxsize=1)
def full_testdata_config() -> str:
    return _read('question/testdata/config.full.yaml') + '\n'


def normalize_tags(
    tags: list[str],
    gesp_level: int | None = None,
    contest_type: str | None = None,
    *,
    primary_tag: str | None = None,
) -> list[str]:
    cleaned = [str(t).strip() for t in tags if str(t).strip()]
    has_official = '官方真题' in cleaned

    if contest_type in {'CSP-J', 'CSP-S'}:
        if gesp_level is not None:
            raise ValueError(f'{contest_type} 题目不得设置 GESP 等级')
        if any(GESP_LEVEL_OR_THEORY_TAG_RE.match(t) for t in cleaned):
            raise ValueError(f'{contest_type} 题目不得包含 GESP 等级标签')
        if contest_type not in cleaned or not has_official:
            raise ValueError(f'{contest_type} 官方真题须同时包含「{contest_type}」和「官方真题」标签')
        knowledge, issues = resolve_knowledge_tags(
            cleaned, primary_tag=primary_tag, language='cpp', max_tags=KNOWLEDGE_TAG_MAX,
        )
        if issues:
            raise ValueError('；'.join(issues))
        return knowledge + [contest_type, '官方真题']

    if contest_type in {'NOIP', '省选', 'NOI'}:
        if gesp_level is not None or any(GESP_LEVEL_OR_THEORY_TAG_RE.match(t) for t in cleaned):
            raise ValueError(f'{contest_type} 题目不得设置 GESP 等级或包含 GESP 标签')
        knowledge, issues = resolve_knowledge_tags(
            cleaned, primary_tag=primary_tag, language='cpp', max_tags=KNOWLEDGE_TAG_MAX,
        )
        if issues:
            raise ValueError('；'.join(issues))
        extra = [contest_type] + (['官方真题'] if has_official else [])
        return knowledge + extra

    if contest_type not in (None, '', 'GESP', '超纲'):
        raise ValueError(f'不支持的竞赛类型「{contest_type}」')
    if contest_type == 'GESP' and {'CSP-J', 'CSP-S'} & set(cleaned):
        raise ValueError('GESP 题目不得包含 CSP 竞赛标签')

    knowledge, issues = resolve_knowledge_tags(
        cleaned, primary_tag=primary_tag, language='cpp', max_tags=KNOWLEDGE_TAG_MAX,
    )
    if issues:
        raise ValueError('；'.join(issues))

    extra_meta = ['官方真题'] if has_official else []
    if gesp_level in _GESP_CN:
        return knowledge + extra_meta + [gesp_tag(gesp_level)]

    # 未设置 gesp_level：仅当显式声明超纲或核心算法确属 GESP 八级考纲之外时放行
    if contest_type == '超纲' or has_out_of_gesp_tag(knowledge):
        if any(GESP_LEVEL_OR_THEORY_TAG_RE.match(t) for t in cleaned):
            raise ValueError('超纲高阶题 gesp_level 为 null 时不得混入 GESP 等级标签')
        return knowledge + extra_meta

    raise ValueError(
        'GESP 1~8 级考纲内题目须填写有效的 gesp_level（1~8）；'
        '仅当核心算法超出 GESP 八级考纲（如线段树、树链剖分、状压/数位DP、强连通分量、网络流、KMP/AC自动机等）时才可将 gesp_level 设为 null'
    )


TITLE_PREFIX_RE = re.compile(r'^GESP\s*(?:[1-8]|[一二三四五六七八])\s*级\s*[｜|]\s*')
_TEMPLATE_PREFIX_RE = re.compile(r'^(?:\[|【|「|『|〔)\s*模板\s*(?:\]|】|」|』|〕)\s*')
_LEADING_BRACKET_RE = re.compile(
    r'^(?:\[[^\[\]]+\]|【[^【】]+】|「[^「」]+」|『[^『』]+』|〔[^〔〕]+〕)\s*'
)
_LEADING_PID_RE = re.compile(
    r'^(?:'
    r'(?:lg)?[PBTU]\d{3,7}'
    r'|(?:CF|AT_?[a-z]{2,4})\d{2,5}[A-Za-z0-9_]*'
    r'|(?:ABC|ARC|AGC)\d{3,4}[A-Za-z0-9]?'
    r')\s*(?:[-—:：、|｜]\s*|\s+)(?=\S)',
    re.I,
)
_TRAILING_NOISE_RE = re.compile(
    r'\s*[\(（]\s*(?:民间数据|官方数据|洛谷自测|自测数据|暂无数据|弱化数据|原题数据|非官方数据|民间|官方)\s*[\)）]\s*$'
)


def normalize_problem_title(raw: str) -> str:
    """规范化编程题题名：剥离赛事方括号前缀、纯题号前缀与数据来源噪音后缀，保留【模板】与实质版本后缀。"""
    original = re.sub(r'\s+', ' ', str(raw or '')).strip()
    if not original:
        return ''
    text = original
    has_template = False
    for _ in range(8):
        if _TEMPLATE_PREFIX_RE.match(text):
            has_template = True
            text = _TEMPLATE_PREFIX_RE.sub('', text, count=1).strip()
            continue
        cleaned = TITLE_PREFIX_RE.sub('', text, count=1).strip()
        if cleaned != text:
            text = cleaned
            continue
        cleaned = _LEADING_BRACKET_RE.sub('', text, count=1).strip()
        if cleaned != text:
            text = cleaned
            continue
        cleaned = _LEADING_PID_RE.sub('', text, count=1).strip()
        if cleaned != text:
            text = cleaned
            continue
        break
    for _ in range(4):
        cleaned = _TRAILING_NOISE_RE.sub('', text).strip()
        if cleaned == text:
            break
        text = cleaned
    if not text:
        return original
    if has_template and not text.startswith('【模板】'):
        text = '【模板】' + text
    return re.sub(r'\s+', ' ', text).strip()


def pick_titles(item: dict) -> tuple[str, str]:
    yaml_title = str(item.get('yaml_title') or item.get('title') or '').strip()
    heading = str(item.get('heading') or '').strip()
    if not heading and yaml_title:
        heading = yaml_title.split('｜', 1)[-1].strip()
    if not yaml_title and heading:
        yaml_title = heading
    # 来源与级别由 tag 承载，标题只留纯净题名
    yaml_title = normalize_problem_title(yaml_title)
    heading = normalize_problem_title(heading)
    if not yaml_title or not heading:
        raise ValueError('标题为空')
    if len(yaml_title) > 120:
        raise ValueError('yaml_title 过长')
    return yaml_title, heading


def main() -> int:
    missing = bundle_missing()
    if missing:
        print('ojimport 材料缺失:', ', '.join(missing), file=sys.stderr)
        return 1
    print(f'ojimport {spec_version()} OK, single_prompt={len(single_llm_system())} chars')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
