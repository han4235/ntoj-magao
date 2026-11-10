"""识别等级考试来源，并把来源标签写入题包或教学草稿。"""
from __future__ import annotations

import re
from pathlib import Path


_GESP_RE = re.compile(r'(?<![A-Za-z])G\s*E\s*S\s*P(?![A-Za-z])', re.I)
_CIE_RE = re.compile(r'(?<![A-Za-z])C\s*I\s*E(?![A-Za-z])|(?:中国)?电子学会', re.I)
_EXAM_RE = re.compile(r'试卷|试题|等级考试|等级认证|考试|认证|真题')
_EXAM_CONTEXT_RE = re.compile(
    r'试卷|试题|等级考试|等级认证|考级|考试|认证|真题|G\s*E\s*S\s*P|C\s*I\s*E|电子学会|青少年软件编程',
    re.I,
)
_GESP_CERT_TITLE_RE = re.compile(
    r'认证\s*(?:python|c\s*\+\s*\+|scratch)?\s*[一二三四五六七八1-8]\s*级\s*(?:试题|试卷)',
    re.I,
)
_PERIOD_PATTERNS = (
    re.compile(r'(?<!\d)((?:19|20)\d{2})\s*年\s*(十一|十二|0?[1-9]|1[0-2]|十|[一二三四五六七八九])\s*月'),
    re.compile(r'(?<!\d)((?:19|20)\d{2})\s*[-_/.]\s*(0?[1-9]|1[0-2])(?!\d)'),
)
_COMPACT_PERIOD_RE = re.compile(r'(?<!\d)((?:19|20)\d{2})(0[1-9]|1[0-2])(?!\d)')
_CHINESE_MONTHS = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12}
_PERIOD_TAG_RE = re.compile(r'20\d{2}年(?:0[1-9]|1[0-2])月')
_PYTHON_LEVEL_RE = re.compile(r'Python\s*([一二三四五六七八1-8])\s*级', re.I)
_LEVEL_CN = {'1': '一', '2': '二', '3': '三', '4': '四', '5': '五', '6': '六', '7': '七', '8': '八'}


def _periods(text: str, *, compact: bool = False) -> set[str]:
    found: set[str] = set()
    for pattern in _PERIOD_PATTERNS:
        for match in pattern.finditer(text):
            month = _CHINESE_MONTHS.get(match[2], match[2])
            found.add(f'{match[1]}年{int(month):02d}月')
    if compact:
        for match in _COMPACT_PERIOD_RE.finditer(text):
            found.add(f'{match[1]}年{int(match[2]):02d}月')
    return found


def detect_exam_period_tag(filename: str, source_text: str) -> str | None:
    """从考试材料文件名或首页标题附近提取唯一的考级年月。"""
    name = Path(str(filename or '')).name
    header = str(source_text or '')[:6000]
    if not _EXAM_CONTEXT_RE.search(f'{name}\n{header}'):
        return None
    filename_periods = _periods(name, compact=True)
    if filename_periods:
        return next(iter(filename_periods)) if len(filename_periods) == 1 else None

    # 只读文档前部，并要求日期附近有考试语境，避免误取题目里的年份。
    candidates: set[str] = set()
    for pattern in _PERIOD_PATTERNS:
        for match in pattern.finditer(header):
            start, end = match.span()
            context = header[max(0, start - 100):min(len(header), end + 100)]
            if not _EXAM_CONTEXT_RE.search(context):
                continue
            month = _CHINESE_MONTHS.get(match[2], match[2])
            candidates.add(f'{match[1]}年{int(month):02d}月')
    return next(iter(candidates)) if len(candidates) == 1 else None


def detect_exam_source_tag(filename: str, source_text: str) -> str | None:
    """只根据文件名或原卷开头的来源线索打来源标签，不猜测不明来源。"""
    name = Path(str(filename or '')).name
    header = str(source_text or '')[:12000]
    exam_material = f'{name}\n{header}'

    if _CIE_RE.search(name):
        return 'CIE'
    if _GESP_RE.search(name) or _GESP_CERT_TITLE_RE.search(name):
        return 'GESP'

    if _CIE_RE.search(header):
        return 'CIE'
    if re.search(r'青少年软件编程', exam_material) and _EXAM_RE.search(exam_material):
        return 'CIE'
    if _GESP_RE.search(header) and _EXAM_RE.search(exam_material):
        return 'GESP'
    if _GESP_CERT_TITLE_RE.search(header):
        return 'GESP'
    return None


def detect_python_level_tag(filename: str, source_text: str, source_tag: str | None, language: str) -> str | None:
    """从 Python 等级考试文件名或首页标题提取级别，避免由题目内容猜级别。"""
    if source_tag not in ('CIE', 'GESP') or str(language or '').strip().lower() != 'python':
        return None
    name = Path(str(filename or '')).name
    header = str(source_text or '')[:6000]
    context = f'{name}\n{header}'
    if not _EXAM_CONTEXT_RE.search(context):
        return None
    levels = {
        _LEVEL_CN.get(match[1], match[1])
        for match in _PYTHON_LEVEL_RE.finditer(context)
    }
    return f'Python{next(iter(levels))}级' if len(levels) == 1 else None


def tag_problem_yaml(
    path: Path,
    source_tag: str | None = None,
    exam_period_tag: str | None = None,
    python_level_tag: str | None = None,
) -> bool:
    """把可识别的考试来源与年月加入生成题包的 tag 列表。"""
    tags = []
    if source_tag in ('CIE', 'GESP'):
        tags.append(source_tag)
    if exam_period_tag and _PERIOD_TAG_RE.fullmatch(exam_period_tag):
        tags.append(exam_period_tag)
    if python_level_tag and re.fullmatch(r'Python[一二三四五六七八]级', python_level_tag):
        tags.append(python_level_tag)
    if not tags or not path.is_file():
        return False
    lines = path.read_text(encoding='utf-8').splitlines()
    tag_line = next((index for index, line in enumerate(lines) if re.fullmatch(r'tag\s*:(?:\s*\[\s*\])?', line)), None)
    if tag_line is None:
        return False
    if lines[tag_line].rstrip().endswith('[]'):
        lines[tag_line] = 'tag:'
    insert_at = tag_line + 1
    existing: set[str] = set()
    while insert_at < len(lines) and re.match(r'^\s+-\s+', lines[insert_at]):
        item = re.fullmatch(r"\s+-\s+(['\"]?)(.*?)\1\s*", lines[insert_at])
        if item:
            existing.add(item[2])
        insert_at += 1
    additions = [tag for tag in tags if tag not in existing]
    if additions:
        lines[insert_at:insert_at] = [f"  - '{tag}'" for tag in additions]
        path.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return True


def tag_teaching_payload(
    payload: dict | None,
    source_tag: str | None = None,
    exam_period_tag: str | None = None,
    python_level_tag: str | None = None,
) -> None:
    """把来源与考级年月写入 Python 作品草稿或 Scratch 课程草稿。"""
    if not isinstance(payload, dict):
        return
    if source_tag not in ('CIE', 'GESP'):
        source_tag = None
    if exam_period_tag and not _PERIOD_TAG_RE.fullmatch(exam_period_tag):
        exam_period_tag = None
    if python_level_tag and not re.fullmatch(r'Python[一二三四五六七八]级', python_level_tag):
        python_level_tag = None
    if source_tag:
        payload['sourceTag'] = source_tag
    if exam_period_tag:
        payload['examPeriodTag'] = exam_period_tag
    if python_level_tag:
        payload['pythonLevelTag'] = python_level_tag
    brief = payload.get('brief')
    if isinstance(brief, dict):
        if source_tag:
            brief['sourceTag'] = source_tag
        if exam_period_tag:
            brief['examPeriodTag'] = exam_period_tag
        if python_level_tag:
            brief['pythonLevelTag'] = python_level_tag
    for key in ('problems', 'chapters'):
        items = payload.get(key)
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict):
                    if source_tag:
                        item['sourceTag'] = source_tag
                    if exam_period_tag:
                        item['examPeriodTag'] = exam_period_tag
                    if python_level_tag:
                        item['pythonLevelTag'] = python_level_tag
