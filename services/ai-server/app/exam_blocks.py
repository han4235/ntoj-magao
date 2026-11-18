"""Cut recognizable exam layouts at question headings before classification."""
import re
from dataclasses import dataclass

_CHOICE = r'单项选择题|多项选择题|单选题|多选题|选择题'
_PRACTICAL = r'编程题|程序设计题|海龟题|海龟绘图|作品题|实践题|综合创作题|问答题'
_SECTION = re.compile(
    rf'^(?:#{{1,6}}\s*)?(?:第?[一二三四五六七八九十\d]+(?:部分|[、.．) ]+)\s*)?'
    rf'(?:(?:Python|C\+\+)[\s:_-]*)?(?P<kind>{_CHOICE}|判断题|{_PRACTICAL})'
    r'(?=$|[（(:：\s])(?:\s*[（(:：].*)?$',
    re.I,
)
_QUESTION = re.compile(
    rf'^(?:#{{1,6}}\s*)?(?:第\s*(?P<number>\d+)\s*题(?=\D|$)(?P<label>.*)'
    rf'|(?:\d+(?:[.．]\d+)?\s+)?(?:{_PRACTICAL})\s*(?P<practical>\d+)\s*)$',
)
_DECLARED_COUNT = re.compile(r'(?:共(?:有|计)?|合计)\s*(\d+)\s*(?:道|小)?题')
_POINTS = re.compile(r'每(?:小)?题\s*(\d+)\s*分.*?共\s*(\d+)\s*分')
_ANSWER_NUMBERS = re.compile(r'^ *题 *号 *[:：]? *((?:\d+ +)*\d+) *$', re.M)


def declared_section_counts(body: str) -> list[int]:
    """Read explicit counts from recognized section headings, independent of question numbering."""
    headings = [line.strip() for line in body.splitlines() if _SECTION.fullmatch(line.strip())]
    counts = [_DECLARED_COUNT.search(heading) for heading in headings]
    return [int(match[1]) for match in counts] if counts and all(counts) else []


def _objective_kind(label: str) -> str:
    if re.match(_CHOICE, label.strip()):
        return 'choice'
    return 'judge' if label.strip().startswith('判断题') else ''


@dataclass(frozen=True)
class ExamBlock:
    title: str
    source: str
    location: str
    objective_kind: str


def split_exam_blocks(body: str) -> tuple[list[ExamBlock], list[str]]:
    """Return blocks in source order, plus conflicts that require source review."""
    lines = body.splitlines(keepends=True)
    if not lines:
        return [], []
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))
    page_breaks = '\f' in body

    def location(start: int, end: int) -> str:
        line_range = f'原文第 {start + 1}–{end} 行'
        if not page_breaks:
            return line_range
        first = body.count('\f', 0, offsets[start]) + 1
        last = body.count('\f', 0, offsets[end - 1]) + 1
        return f'原 PDF 第 {first}–{last} 页（{line_range}）'

    starts = [i for i, line in enumerate(lines) if _SECTION.fullmatch(line.strip())]
    if not starts or any(_QUESTION.fullmatch(line.strip()) for line in lines[:starts[0]]):
        starts.insert(0, 0)
    blocks: list[ExamBlock] = []
    issues: list[str] = []
    for start, end in zip(starts, starts[1:] + [len(lines)]):
        title = lines[start].strip()
        heading = _SECTION.fullmatch(title)
        objective = _objective_kind(heading['kind']) if heading else ''
        questions = [
            (i, match) for i in range(start, end)
            if (match := _QUESTION.fullmatch(lines[i].strip()))
        ]
        declared = _DECLARED_COUNT.search(title) if heading else None
        points = _POINTS.search(title) if heading else None
        expected = int(declared[1]) if declared else None
        if expected is None and points:
            per_question, total = map(int, points.groups())
            if per_question and total % per_question == 0:
                expected = total // per_question
        section_text = ''.join(lines[start:end])
        tables = _ANSWER_NUMBERS.findall(section_text.replace('\f', '\n')) if objective else []
        table_numbers = [int(number) for row in tables for number in row.split()]
        numbers = [int(match['number'] or match['practical']) for _, match in questions]
        where = location(start, end)
        if expected is not None and expected != len(questions):
            issues.append(f'{where}「{title}」应有 {expected} 题，只定位到 {len(questions)} 个题号')
        if table_numbers and table_numbers != numbers:
            issues.append(f'{where}「{title}」的正文题号与答案表不一致')
        if any(current != previous + 1 for previous, current in zip(numbers, numbers[1:])):
            issues.append(f'{where}「{title}」存在跳号、重号或题号顺序异常')
        if not questions:
            if heading and expected is None and not table_numbers:
                if objective or not ''.join(lines[start + 1:end]).strip():
                    issues.append(f'{where}「{title}」没有可确认的题目边界')
                else:
                    blocks.append(ExamBlock(title, section_text, where, ''))
            continue
        for index, (question_start, match) in enumerate(questions):
            block_start = start if index == 0 and heading else question_start
            block_end = questions[index + 1][0] if index + 1 < len(questions) else end
            kind = objective or _objective_kind(match['label'] or '')
            if not ''.join(lines[question_start + 1:block_end]).strip() and not (
                match['label'] and match['label'].strip() not in ('单选题', '选择题', '判断题', '问答题')
            ):
                issues.append(f'{location(question_start, block_end)}第 {numbers[index]} 题缺少题面')
            blocks.append(ExamBlock(
                title if objective else lines[question_start].strip()[:120],
                ''.join(lines[block_start:block_end]), location(block_start, block_end), kind,
            ))
    return blocks, issues
