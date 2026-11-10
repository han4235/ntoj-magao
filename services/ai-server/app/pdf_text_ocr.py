"""Locate tightly cropped PDF text gaps and recognize them with local Tesseract."""
from __future__ import annotations

import csv
import io
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path


class PdfTextOcrError(RuntimeError):
    pass


@dataclass(frozen=True)
class _Span:
    page: int
    x0: float
    y0: float
    x1: float
    y1: float
    text: str
    size: float

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2


@dataclass(frozen=True)
class _Line:
    page: int
    spans: tuple[_Span, ...]

    @property
    def y0(self) -> float:
        return min(span.y0 for span in self.spans)

    @property
    def y1(self) -> float:
        return max(span.y1 for span in self.spans)

    @property
    def x0(self) -> float:
        return min(span.x0 for span in self.spans)

    @property
    def x1(self) -> float:
        return max(span.x1 for span in self.spans)

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2

    @property
    def text(self) -> str:
        return ''.join(span.text for span in self.spans).strip()


@dataclass(frozen=True)
class _Candidate:
    page: int
    rect: tuple[float, float, float, float]
    description: str
    anchor: str


@dataclass(frozen=True)
class PdfTextGapRegion:
    region_id: str
    page: int
    description: str
    anchor: str
    image: bytes


_GAP_BEFORE_RE = re.compile(
    r'(?:有|共有|含有|包含|分别(?:出现)?(?:的)?(?:次数)?为|分别为|'
    r'(?:次数|频数|数量|个数|结点数|节点数|总数|长度|频率|结果|答案|数值|值)(?:分别)?为|'
    r'等于|为|是|[nN]\s*[=:＝])\s*[：:]?$'
)
_GAP_AFTER_RE = re.compile(r'^(?:个|种|次|位|项|结点|节点|字符|符号|不同|[，,、;；])')
_OPTION_LABEL_RE = re.compile(r'^([A-F])[.．、]?$', re.I)
_OCR_LANG = 'chi_sim+eng'
_OCR_MIN_AVG_CONFIDENCE = 48.0
_OCR_MIN_TOKEN_CONFIDENCE = 25.0
_MAX_OCR_REGIONS = 128
_FULL_PAGE_OCR_SCALE = 2.0


def pdf_page_count(pdf_path: Path) -> int:
    """Return the number of pages in a PDF for scan-OCR progress reporting."""
    try:
        import pymupdf
    except ImportError as exc:
        raise PdfTextOcrError('缺少 PyMuPDF，无法渲染扫描版 PDF') from exc
    try:
        document = pymupdf.open(str(pdf_path))
    except Exception as exc:
        raise PdfTextOcrError(f'无法读取 PDF 页面: {exc}') from exc
    try:
        return document.page_count
    finally:
        document.close()


def ocr_pdf_page(pdf_path: Path, page_index: int) -> str:
    """Render one scanned PDF page and OCR it locally with Chinese and English."""
    try:
        import pymupdf
    except ImportError as exc:
        raise PdfTextOcrError('缺少 PyMuPDF，无法渲染扫描版 PDF') from exc
    try:
        document = pymupdf.open(str(pdf_path))
    except Exception as exc:
        raise PdfTextOcrError(f'无法读取 PDF 页面: {exc}') from exc
    try:
        if page_index < 0 or page_index >= document.page_count:
            raise PdfTextOcrError(f'PDF 第 {page_index + 1} 页不存在')
        page = document.load_page(page_index)
        image = page.get_pixmap(
            matrix=pymupdf.Matrix(_FULL_PAGE_OCR_SCALE, _FULL_PAGE_OCR_SCALE),
            alpha=False,
        ).tobytes('png')
    except PdfTextOcrError:
        raise
    except Exception as exc:
        raise PdfTextOcrError(f'渲染 PDF 第 {page_index + 1} 页失败: {exc}') from exc
    finally:
        document.close()

    try:
        process = subprocess.run(
            [
                'tesseract', 'stdin', 'stdout', '--oem', '1', '--psm', '6',
                '-l', _OCR_LANG, '-c', 'preserve_interword_spaces=1',
            ],
            input=image,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=60,
            check=False,
        )
    except FileNotFoundError as exc:
        raise PdfTextOcrError('容器中未安装 Tesseract') from exc
    except subprocess.TimeoutExpired as exc:
        raise PdfTextOcrError(f'PDF 第 {page_index + 1} 页整页 OCR 超时') from exc
    except Exception as exc:
        raise PdfTextOcrError(f'无法执行 PDF 第 {page_index + 1} 页整页 OCR: {exc}') from exc
    if process.returncode != 0:
        detail = process.stderr.decode('utf-8', 'replace').strip()[:240]
        raise PdfTextOcrError(
            f'PDF 第 {page_index + 1} 页整页 OCR 失败: {detail or process.returncode}'
        )
    return process.stdout.decode('utf-8', 'replace').strip()


def locate_pdf_text_gaps(pdf_path: Path) -> tuple[list[PdfTextGapRegion], list[str]]:
    """Render only likely missing text coordinates; never render or upload whole pages."""
    try:
        import pymupdf
    except ImportError as exc:
        raise PdfTextOcrError('缺少 PyMuPDF，无法定位 PDF 文本空洞') from exc

    try:
        document = pymupdf.open(str(pdf_path))
    except Exception as exc:
        raise PdfTextOcrError(f'无法读取 PDF 进行局部 OCR: {exc}') from exc

    try:
        lines = _extract_lines(document)
        candidates = _find_gap_candidates(lines)
        candidates.extend(_find_empty_option_candidates(lines, document))
        candidates = _deduplicate(candidates)
        if not candidates:
            return [], ['PDF矢量缺字识别：未发现符合题干/选项上下文的文本空洞']
        if len(candidates) > _MAX_OCR_REGIONS:
            raise PdfTextOcrError(
                f'PDF 检测到 {len(candidates)} 个局部缺字区域，超过 {_MAX_OCR_REGIONS} 个；'
                '本次未能逐区检查，请在题包生成后人工核对原 PDF'
            )
        regions: list[PdfTextGapRegion] = []
        for index, candidate in enumerate(candidates, 1):
            page = document.load_page(candidate.page - 1)
            rect = pymupdf.Rect(candidate.rect)
            rect = rect & page.rect
            if rect.is_empty or rect.width < 2 or rect.height < 2:
                continue
            try:
                pixmap = page.get_pixmap(
                    matrix=pymupdf.Matrix(6, 6),
                    clip=rect,
                    colorspace=pymupdf.csGRAY,
                    alpha=False,
                )
                image = pixmap.tobytes('png')
            except Exception as exc:
                raise PdfTextOcrError(f'无法准备 PDF 第 {candidate.page} 页局部识别图像: {exc}') from exc
            regions.append(PdfTextGapRegion(
                f'p{candidate.page:03d}-g{index:03d}',
                candidate.page,
                candidate.description,
                candidate.anchor,
                image,
            ))
        return regions, [f'PDF矢量缺字识别：定位到 {len(regions)} 个局部区域']
    finally:
        document.close()


def _extract_lines(document) -> list[_Line]:
    spans: list[_Span] = []
    for page_index in range(document.page_count):
        page = document.load_page(page_index)
        for block in page.get_text('dict').get('blocks', []):
            if block.get('type') != 0:
                continue
            for line in block.get('lines', []):
                for span in line.get('spans', []):
                    text = str(span.get('text') or '')
                    bbox = span.get('bbox')
                    if not text.strip() or not bbox or len(bbox) != 4:
                        continue
                    spans.append(_Span(
                        page_index + 1,
                        *(float(value) for value in bbox),
                        text,
                        float(span.get('size') or 10),
                    ))

    spans.sort(key=lambda item: (item.page, item.cy, item.x0))
    grouped: list[list[_Span]] = []
    for span in spans:
        if (
            grouped
            and grouped[-1][0].page == span.page
            and abs(sum(item.cy for item in grouped[-1]) / len(grouped[-1]) - span.cy) <= 1.8
        ):
            grouped[-1].append(span)
        else:
            grouped.append([span])
    return [
        _Line(page=group[0].page, spans=tuple(sorted(group, key=lambda item: item.x0)))
        for group in grouped
    ]


def _compact(text: str) -> str:
    return re.sub(r'\s+', '', text or '')


def _gap_is_contextual(prefix: str, suffix: str) -> bool:
    left = _compact(prefix)[-48:]
    right = _compact(suffix)[:48]
    return bool(_GAP_BEFORE_RE.search(left) and _GAP_AFTER_RE.match(right))


def _find_gap_candidates(lines: list[_Line]) -> list[_Candidate]:
    candidates: list[_Candidate] = []
    for line in lines:
        spans = line.spans
        prefix_parts: list[str] = []
        for index, left in enumerate(spans[:-1]):
            prefix_parts.append(left.text)
            right = spans[index + 1]
            gap = right.x0 - left.x1
            threshold = max(4.0, min(left.size, right.size) * 0.5)
            if gap < threshold:
                continue
            prefix = ''.join(prefix_parts)
            suffix = ''.join(span.text for span in spans[index + 1:])
            if not _gap_is_contextual(prefix, suffix):
                continue
            description = f'「{_compact(prefix)[-24:]} [缺字] {_compact(suffix)[:28]}」之间的内容'
            candidates.append(_Candidate(
                page=line.page,
                rect=(left.x1 - 1.2, line.y0 - 1.8, right.x0 + 1.2, line.y1 + 1.8),
                description=description,
                anchor=description,
            ))
        if spans:
            prefix_parts.append(spans[-1].text)
    return candidates


def _find_empty_option_candidates(lines: list[_Line], document) -> list[_Candidate]:
    by_page: dict[int, list[tuple[_Line, str]]] = {}
    for line in lines:
        match = _OPTION_LABEL_RE.fullmatch(_compact(line.text))
        if match:
            by_page.setdefault(line.page, []).append((line, match.group(1).upper()))

    candidates: list[_Candidate] = []
    for page_number, rows in by_page.items():
        rows.sort(key=lambda row: row[0].cy)
        run: list[tuple[_Line, str]] = []
        runs: list[list[tuple[_Line, str]]] = []
        for row in rows:
            if run:
                previous_line, previous_label = run[-1]
                previous_index = ord(previous_label) - ord('A')
                label_index = ord(row[1]) - ord('A')
                aligned = abs(row[0].x0 - run[0][0].x0) <= 5
                spaced = 10 <= row[0].cy - previous_line.cy <= 36
                sequential = label_index == previous_index + 1
                if not (aligned and spaced and sequential):
                    runs.append(run)
                    run = []
            run.append(row)
        if run:
            runs.append(run)

        for option_run in runs:
            if len(option_run) < 3:
                continue
            page = document.load_page(page_number - 1)
            question_line = next((
                line for line in reversed(lines)
                if line.page == page_number
                and line.cy < option_run[0][0].cy
                and option_run[0][0].cy - line.cy <= 90
                and re.search(r'第\s*\d+\s*题', line.text)
            ), None)
            if question_line is None:
                # Do not run broad OCR on isolated A./B. labels without a nearby problem anchor.
                continue
            question_match = re.search(r'第\s*(\d+)\s*题', question_line.text)
            question_number = question_match.group(1) if question_match else '?'
            for line, label in option_run:
                candidates.append(_Candidate(
                    page=page_number,
                    rect=(
                        line.x1 + 1.2,
                        line.y0 - 1.5,
                        min(page.rect.x1 - 24, line.x0 + 420),
                        line.y1 + 1.5,
                    ),
                    description=f'第 {question_number} 题选项 {label}',
                    anchor=question_line.text[-80:],
                ))
    return candidates


def _deduplicate(candidates: list[_Candidate]) -> list[_Candidate]:
    unique: list[_Candidate] = []
    seen: set[tuple[int, str, tuple[int, int, int, int]]] = set()
    for item in candidates:
        key = (
            item.page,
            item.description,
            tuple(round(value * 2) for value in item.rect),
        )
        if key not in seen:
            seen.add(key)
            unique.append(item)
    return unique


def ocr_pdf_text_gap(image: bytes) -> tuple[str, float]:
    """Recognize a single already-cropped gap locally; return text and mean token confidence."""
    executable = shutil.which('tesseract')
    if not executable:
        raise PdfTextOcrError('容器中未安装 Tesseract')
    if not image:
        return '', 0.0
    best_text = ''
    best_confidence = 0.0
    for psm in (11, 7):
        try:
            process = subprocess.run(
                [executable, 'stdin', 'stdout', '--oem', '1', '--psm', str(psm), '-l', _OCR_LANG, 'tsv'],
                input=image,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=20,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise PdfTextOcrError('Tesseract 局部 OCR 超时') from exc
        except Exception as exc:
            raise PdfTextOcrError(f'无法执行 Tesseract 局部 OCR: {exc}') from exc
        if process.returncode != 0:
            detail = process.stderr.decode('utf-8', 'replace').strip()[:240]
            raise PdfTextOcrError(f'Tesseract 局部 OCR 失败: {detail or process.returncode}')

        tokens: list[str] = []
        confidences: list[float] = []
        reader = csv.DictReader(io.StringIO(process.stdout.decode('utf-8', 'replace')), delimiter='\t')
        for row in reader:
            token = str(row.get('text') or '').strip()
            if not token:
                continue
            try:
                confidence = float(row.get('conf') or -1)
            except (TypeError, ValueError):
                continue
            if confidence >= _OCR_MIN_TOKEN_CONFIDENCE:
                tokens.append(token)
                confidences.append(confidence)
        if not tokens:
            continue
        text = re.sub(r'\s+', ' ', ' '.join(tokens)).strip()
        text = re.sub(r'\s*([,，;；:：{}\[\]()])\s*', r'\1', text)
        confidence = sum(confidences) / len(confidences)
        if confidence > best_confidence:
            best_text, best_confidence = text, confidence
        if confidence >= _OCR_MIN_AVG_CONFIDENCE:
            return text, confidence
    return best_text, best_confidence
