"""Extract PDF image/math regions and ask a vision model only about those regions."""
import asyncio
import base64
import json
import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path


VISION_MODEL = os.environ.get('LLM_VISION_MODEL', 'deepseek-flash').strip() or 'deepseek-flash'
VISION_BATCH_SIZE = 6
VISION_MAX_CONCURRENT_BATCHES = 3
MAX_REGIONS_PER_PDF = 96
MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024
MAX_BATCH_IMAGE_BYTES = 12 * 1024 * 1024

_FORMULA_CUES = re.compile(
    r'公式|关系式|递推|复杂度|表达式|方程|算式|求值|求和|不等式|等式|代数式|'
    r'函数值|数学模型|平方根|根式|对数|阶乘|概率|面积|周长|坐标|函数图像|'
    r'图中|如下图|下图|上图|示意图|流程图'
)
_MATH_SYMBOLS = re.compile(r'[=<>≤≥≠≈√∑∏∫π∞±×÷^_\\]')
_MATH_OPERAND = re.compile(r'[A-Za-zΑ-Ωα-ω0-9][^\n]{0,30}[=<>≤≥≠≈√∑∏∫π∞±×÷^_\\][^\n]{0,30}[A-Za-zΑ-Ωα-ω0-9]')
_SOURCE_CODE = re.compile(
    r'#\s*include\b|\bstd::|\b(?:cout|cin|return|for|while|switch)\b|'
    r'\bif\s*\(|\b(?:int|long|double|float|char|bool|string|vector)\s+\w+|'
    r'[;{}]|(?:\+\+|--|->|==|!=|<<|>>|\+=|-=|\*=|/=)'
)
_DIAGRAM_CUES = re.compile(r'图中|如下图|下图|上图|示意图|流程图|函数图像|坐标图|电路图|结构图')


class PdfVisualRecognitionError(RuntimeError):
    pass


@dataclass(frozen=True)
class PdfVisualRegion:
    region_id: str
    page: int
    kind: str
    anchor: str
    mime_type: str
    image: bytes


def _span_gap_is_suspicious(spans: list[dict]) -> bool:
    if len(spans) < 2:
        return False
    ordered = sorted(spans, key=lambda span: (span.get('bbox') or (0,))[0])
    for left, right in zip(ordered, ordered[1:]):
        lb = left.get('bbox')
        rb = right.get('bbox')
        if not lb or not rb:
            continue
        size = max(float(left.get('size') or 0), float(right.get('size') or 0))
        gap = float(rb[0]) - float(lb[2])
        if gap > max(12.0, size * 1.8):
            return True
    return False


def _looks_like_source_code(text: str) -> bool:
    return bool(_SOURCE_CODE.search(text or ''))


def _png_crop(page, pymupdf, bbox, *, pad_y: float = 5.0) -> bytes:
    x0, y0, x1, y1 = (float(value) for value in bbox)
    page_rect = page.rect
    clip = pymupdf.Rect(
        max(float(page_rect.x0), x0),
        max(float(page_rect.y0), y0 - pad_y),
        min(float(page_rect.x1), x1),
        min(float(page_rect.y1), y1 + pad_y),
    )
    if clip.width <= 0 or clip.height <= 0:
        return b''
    for scale in (2.0, 1.0, 0.5):
        pixmap = page.get_pixmap(
            matrix=pymupdf.Matrix(scale, scale), clip=clip, alpha=False,
        )
        image = pixmap.tobytes('png')
        if len(image) <= MAX_INLINE_IMAGE_BYTES or scale == 0.5:
            return image
    return b''


def extract_pdf_visual_regions(pdf_path: Path) -> list[PdfVisualRegion]:
    """Collect embedded images and narrow crops around formula/diagram text lines."""
    try:
        import pymupdf
    except ImportError as exc:
        raise PdfVisualRecognitionError('缺少 PyMuPDF，无法提取 PDF 图片区域') from exc

    try:
        document = pymupdf.open(str(pdf_path))
    except Exception as exc:
        raise PdfVisualRecognitionError(f'无法读取 PDF 页面: {exc}') from exc

    regions: list[PdfVisualRegion] = []
    try:
        for page_index in range(document.page_count):
            page = document.load_page(page_index)
            blocks = page.get_text('dict').get('blocks', [])
            seen_lines: set[tuple[int, int, int]] = set()
            for block in blocks:
                bbox = block.get('bbox')
                if not bbox:
                    continue
                if block.get('type') == 1:
                    # A page-sized image is usually a scanned page. Don't send full pages;
                    # formula/text candidates below can still produce tightly clipped regions.
                    page_area = float(page.rect.width) * float(page.rect.height)
                    image_area = max(0.0, float(bbox[2]) - float(bbox[0])) * max(
                        0.0, float(bbox[3]) - float(bbox[1])
                    )
                    if page_area and image_area / page_area >= 0.9:
                        continue
                    if float(bbox[3]) - float(bbox[1]) < 8:
                        continue
                    anchor = page.get_text(
                        'text',
                        clip=pymupdf.Rect(
                            max(page.rect.x0, bbox[0] - 18),
                            max(page.rect.y0, bbox[1] - 18),
                            min(page.rect.x1, bbox[2] + 18),
                            min(page.rect.y1, bbox[3] + 18),
                        ),
                    ).strip()
                    if _looks_like_source_code(anchor):
                        continue
                    image_width = float(bbox[2]) - float(bbox[0])
                    image_height = float(bbox[3]) - float(bbox[1])
                    aspect_ratio = image_width / image_height if image_height else 0
                    has_visual_context = bool(_FORMULA_CUES.search(anchor) or _DIAGRAM_CUES.search(anchor))
                    if aspect_ratio > 8 and not has_visual_context:
                        continue
                    # Embedded PDF bitmaps may only provide a white background or frame;
                    # text and vector diagrams can be painted over them as separate PDF
                    # objects. Send the rendered page crop so recognition sees the full
                    # visible region, while still keeping the crop local to this image.
                    image = _png_crop(page, pymupdf, bbox, pad_y=2.0)
                    mime = 'image/png'
                    if image:
                        regions.append(PdfVisualRegion(
                            f'p{page_index + 1:03d}-r{len(regions) + 1:03d}',
                            page_index + 1, 'embedded_image', anchor[:800], mime, bytes(image),
                        ))
                        if len(regions) > MAX_REGIONS_PER_PDF:
                            raise PdfVisualRecognitionError(
                                f'PDF 需要核对的图像区域超过 {MAX_REGIONS_PER_PDF} 个；'
                                '未核对区域将留待人工检查，题包仍会继续生成'
                            )
                    continue

                if block.get('type') != 0:
                    continue
                for line in block.get('lines', []):
                    spans = line.get('spans', [])
                    line_text = ''.join(str(span.get('text') or '') for span in spans).strip()
                    source_code = _looks_like_source_code(line_text)
                    cue = bool(_FORMULA_CUES.search(line_text) or _DIAGRAM_CUES.search(line_text))
                    math_notation = bool(
                        not source_code
                        and _MATH_SYMBOLS.search(line_text)
                        and _MATH_OPERAND.search(line_text)
                    )
                    span_gap = not source_code and _span_gap_is_suspicious(spans)
                    if not cue and not math_notation and not span_gap:
                        continue
                    line_bbox = line.get('bbox') or bbox
                    y0, y1 = float(line_bbox[1]), float(line_bbox[3])
                    key = (page_index, round(y0 / 3), round(y1 / 3))
                    if key in seen_lines:
                        continue
                    seen_lines.add(key)
                    font_size = max((float(span.get('size') or 0) for span in spans), default=0)
                    image = _png_crop(
                        page, pymupdf,
                        (page.rect.x0, y0, page.rect.x1, y1),
                        pad_y=max(5.0, min(14.0, font_size * 1.1)),
                    )
                    if image:
                        regions.append(PdfVisualRegion(
                            f'p{page_index + 1:03d}-r{len(regions) + 1:03d}',
                            page_index + 1, 'formula_context', line_text[:800], 'image/png', image,
                        ))
                    if len(regions) > MAX_REGIONS_PER_PDF:
                        raise PdfVisualRecognitionError(
                            f'PDF 需要核对的图像区域超过 {MAX_REGIONS_PER_PDF} 个；'
                            '未核对区域将留待人工检查，题包仍会继续生成'
                        )
    except PdfVisualRecognitionError:
        raise
    except Exception as exc:
        raise PdfVisualRecognitionError(f'提取 PDF 局部图像失败: {exc}') from exc
    finally:
        document.close()
    return regions


def _parse_json_object(raw: str) -> dict:
    body = (raw or '').strip()
    if body.startswith('```'):
        body = re.sub(r'^```(?:json)?\s*', '', body)
        body = re.sub(r'\s*```$', '', body)
    start, end = body.find('{'), body.rfind('}')
    if start < 0 or end <= start:
        raise PdfVisualRecognitionError('视觉模型没有返回 JSON')
    try:
        value = json.loads(body[start:end + 1])
    except json.JSONDecodeError as exc:
        raise PdfVisualRecognitionError(f'视觉模型 JSON 无法解析: {exc}') from exc
    if not isinstance(value, dict):
        raise PdfVisualRecognitionError('视觉模型结果不是 JSON 对象')
    return value


async def recognize_pdf_visual_regions(
    pdf_path: Path, llm, on_progress: Callable[[int, int], None] | None = None,
) -> tuple[list[dict], dict[str, PdfVisualRegion], list[str]]:
    regions = await asyncio.to_thread(extract_pdf_visual_regions, pdf_path)
    logs: list[str] = []
    if not regions:
        return [], {}, ['PDF视觉核对：没有检测到嵌入图片或公式/图表候选区域']

    by_id = {region.region_id: region for region in regions}
    image_count = sum(region.kind == 'embedded_image' for region in regions)
    text_crop_count = len(regions) - image_count
    logs.append(
        f'PDF视觉核对：模型 {VISION_MODEL}，局部区域 {len(regions)} 个'
        f'（有效图片 {image_count} 个，公式/图示文字裁剪 {text_crop_count} 个）'
    )
    batches: list[list[PdfVisualRegion]] = []
    batch: list[PdfVisualRegion] = []
    batch_bytes = 0
    for region in regions:
        if batch and (
            len(batch) >= VISION_BATCH_SIZE
            or batch_bytes + len(region.image) > MAX_BATCH_IMAGE_BYTES
        ):
            batches.append(batch)
            batch, batch_bytes = [], 0
        batch.append(region)
        batch_bytes += len(region.image)
    if batch:
        batches.append(batch)

    async def recognize_batch(batch: list[PdfVisualRegion]) -> list[dict]:
        corrections: list[dict] = []
        content = [{
            'type': 'text',
            'text': (
                '逐一核对下面的 PDF 局部图像和文字提取结果。只返回图像中确实可见、'
                '但文字提取结果缺失或损坏的数学公式、变量、运算符或图中标签；'
                '不要补充常识推测，不要重抄已完整的文字。公式用可直接阅读的 LaTeX，'
                '行内公式写成 $...$。若区域里没有漏项，返回空数组。无法准确辨认时把区域 ID 放进 uncertain_regions。\n'
                '对每个区域都必须给出检查结果，不能漏掉。只输出 JSON：'
                '{"checked_regions":["..."],"corrections":[{"region_id":"...",'
                '"content":"...","confidence":0.98}],"uncertain_regions":[]}。\n'
            ),
        }]
        for region in batch:
            content.append({
                'type': 'text',
                'text': (
                    f'区域 ID：{region.region_id}；PDF第{region.page}页；类型 {region.kind}；'
                    f'文字提取结果：{region.anchor or "（无邻近文字）"}。下面紧接着是该区域图像。'
                ),
            })
            encoded = base64.b64encode(region.image).decode('ascii')
            content.append({
                'type': 'image_url',
                'image_url': {
                    'url': f'data:{region.mime_type};base64,{encoded}',
                    'detail': 'high',
                },
            })
        messages = [
            {'role': 'system', 'content': '你是严谨的 PDF 公式与图示校对模型。只依据给定局部图像作答。'},
            {'role': 'user', 'content': content},
        ]
        try:
            raw = await asyncio.to_thread(llm.chat, messages, model=VISION_MODEL)
        except Exception as exc:
            raise PdfVisualRecognitionError(f'视觉模型 {VISION_MODEL} 调用失败: {exc}') from exc
        result = _parse_json_object(raw)
        rows = result.get('corrections')
        if not isinstance(rows, list):
            raise PdfVisualRecognitionError('视觉模型结果缺少 corrections 数组')
        checked = result.get('checked_regions')
        expected_ids = {region.region_id for region in batch}
        if not isinstance(checked, list) or set(map(str, checked)) != expected_ids:
            raise PdfVisualRecognitionError('视觉模型没有逐一核对所有局部图像')
        uncertain = result.get('uncertain_regions', [])
        if not isinstance(uncertain, list):
            raise PdfVisualRecognitionError('视觉模型 uncertain_regions 格式不正确')
        if uncertain:
            ids = ', '.join(str(item) for item in uncertain[:10])
            raise PdfVisualRecognitionError(f'局部图像无法可靠辨认（{ids}）')
        for row in rows:
            if not isinstance(row, dict):
                raise PdfVisualRecognitionError('视觉模型 corrections 中有无效条目')
            region_id = str(row.get('region_id') or '')
            content_text = str(row.get('content') or '').strip()
            if region_id not in expected_ids or not content_text:
                raise PdfVisualRecognitionError('视觉模型返回了无效区域或空补充内容')
            try:
                confidence = float(row.get('confidence', 0))
            except (TypeError, ValueError) as exc:
                raise PdfVisualRecognitionError(f'{region_id} 的置信度格式不正确') from exc
            if confidence < 0.8:
                raise PdfVisualRecognitionError(f'{region_id} 的公式识别置信度低于 0.8')
            corrections.append({
                'region_id': region_id,
                'content': content_text[:1200],
                'confidence': confidence,
            })
        return corrections

    limit = asyncio.Semaphore(VISION_MAX_CONCURRENT_BATCHES)
    completed = 0
    if on_progress:
        on_progress(completed, len(batches))

    async def run_batch(batch: list[PdfVisualRegion]) -> list[dict]:
        nonlocal completed
        async with limit:
            rows = await recognize_batch(batch)
            completed += 1
            if on_progress:
                on_progress(completed, len(batches))
            return rows

    # Wait for in-flight calls to finish before leaving this stage. Keep source order.
    results = await asyncio.gather(*(run_batch(batch) for batch in batches), return_exceptions=True)
    corrections = []
    for result in results:
        if isinstance(result, BaseException):
            raise result
        corrections.extend(result)

    unique: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for row in corrections:
        key = (row['region_id'], re.sub(r'\s+', '', row['content']))
        if key not in seen:
            seen.add(key)
            unique.append(row)
    logs.append(f'PDF视觉核对：识别到缺失内容 {len(unique)} 条')
    return unique, by_id, logs


def format_pdf_visual_supplement(corrections: list[dict], regions: dict[str, PdfVisualRegion]) -> str:
    if not corrections:
        return ''
    lines = [
        '## PDF视觉核对补充（以下是从原 PDF 局部图像识别出的缺失内容，不是新增题目）',
        '请按页码和定位文字把这些内容补回对应题干或选项；不要重复增加题目。',
    ]
    for item in corrections:
        region = regions[item['region_id']]
        anchor = re.sub(r'\s+', ' ', region.anchor).strip()[:180] or '该页图像区域'
        lines.append(
            f'- 第{region.page}页，定位文字“{anchor}”：原图中缺失的内容为 {item["content"]}'
        )
    return '\n'.join(lines)
