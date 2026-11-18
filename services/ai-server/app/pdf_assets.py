"""Extract individual embedded PDF images as problem attachment assets."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re


@dataclass(frozen=True)
class PdfImageAsset:
    page: int
    index: int
    filename: str
    content: bytes
    question_type: str | None = None
    question_index: int | None = None
    option_label: str | None = None


def _is_empty_frame(content: bytes, pymupdf) -> bool:
    """Recognize blank white rectangles with a dark border on all four sides."""
    try:
        pixmap = pymupdf.Pixmap(content)
        width, height = pixmap.width, pixmap.height
        if pixmap.alpha or min(width, height) < 30:
            return False
        if pixmap.colorspace != pymupdf.csGRAY:
            pixmap = pymupdf.Pixmap(pymupdf.csGRAY, pixmap)
    except (RuntimeError, ValueError, TypeError):
        return False

    pixels = pixmap.samples
    inset_x = max(2, width // 10)
    inset_y = max(2, height // 10)
    middle_rows = range(inset_y, height - inset_y)
    if any(
        min(pixels[y * width + inset_x:(y + 1) * width - inset_x]) < 245
        for y in middle_rows
    ):
        return False

    def horizontal_border(rows: range) -> bool:
        return any(
            sum(pixel < 180 for pixel in pixels[y * width + inset_x:(y + 1) * width - inset_x])
            >= 0.9 * (width - 2 * inset_x)
            for y in rows
        )

    def vertical_border(columns: range) -> bool:
        return any(
            sum(pixels[y * width + x] < 180 for y in middle_rows) >= 0.9 * len(middle_rows)
            for x in columns
        )

    return (
        horizontal_border(range(inset_y))
        and horizontal_border(range(height - inset_y, height))
        and vertical_border(range(inset_x))
        and vertical_border(range(width - inset_x, width))
    )


def _is_thin_rule(content: bytes, pymupdf) -> bool:
    """Recognize long, solid horizontal or vertical rules exported as tiny images."""
    try:
        pixmap = pymupdf.Pixmap(content)
        width, height = pixmap.width, pixmap.height
        short_side, long_side = sorted((width, height))
        if pixmap.alpha or short_side > 18 or long_side < 500 or long_side / short_side < 40:
            return False
        if pixmap.colorspace != pymupdf.csGRAY:
            pixmap = pymupdf.Pixmap(pymupdf.csGRAY, pixmap)
    except (RuntimeError, ValueError, TypeError):
        return False

    pixels = pixmap.samples
    if not pixels:
        return False
    # A real thin illustration or text strip is sparse. Divider/rule images are
    # nearly solid across their short axis and span almost the full long axis.
    def is_dark(value: int) -> bool:
        return value < 180

    if sum(is_dark(value) for value in pixels) / len(pixels) < 0.45:
        return False
    if width >= height:
        covered = sum(
            sum(is_dark(pixels[y * width + x]) for y in range(height)) >= height * 0.45
            for x in range(width)
        )
        return covered / width >= 0.9
    covered = sum(
        sum(is_dark(pixels[y * width + x]) for x in range(width)) >= width * 0.45
        for y in range(height)
    )
    return covered / height >= 0.9


def _question_number(value: str | None) -> int | None:
    if not value:
        return None
    if value.isdigit():
        return int(value)
    digits = {'零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
              '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
    units = {'十': 10, '百': 100}
    total = current = 0
    for char in value:
        if char in digits:
            current = digits[char]
        elif char in units:
            total += (current or 1) * units[char]
            current = 0
        else:
            return None
    return total + current


def extract_pdf_images(
    pdf_path: Path, default_type: str | None = None,
    question_sections: list[tuple[str, int]] | None = None,
    *, discarded_frames: set[str] | None = None, question_titles: list[str] | None = None,
    exclude_answer_images: bool = False,
) -> tuple[list[PdfImageAsset], list[str]]:
    """Extract visible embedded images, skipping page-sized scans."""
    try:
        import pymupdf
    except ImportError as exc:
        raise RuntimeError('缺少 PyMuPDF，无法提取 PDF 内嵌图片') from exc

    try:
        document = pymupdf.open(str(pdf_path))
    except Exception as exc:
        raise RuntimeError(f'无法读取 PDF 内嵌图片: {exc}') from exc

    assets: list[PdfImageAsset] = []
    skipped_frames = 0
    skipped_headers = 0
    skipped_answers = 0
    in_answer = False
    title_indexes = {
        re.sub(r'\s+', '', title).strip('：:'): index
        for index, title in enumerate(question_titles or [], 1)
    }
    question_counts = {
        'choice': 0,
        'judge': 0,
        'python_work': 0,
        'python_turtle': 0,
        'scratch_work': 0,
        'scratch_program': 0,
    }
    question_sections = [
        (kind, count) for kind, count in (question_sections or [])
        if kind in question_counts and count > 0
    ]
    section_index = 0
    section_question_count = 0
    last_question_number: int | None = None
    current_question_type: str | None = default_type if default_type in question_counts else None
    if title_indexes:
        current_question_type = None
    if question_sections:
        current_question_type = question_sections[0][0]
    current_question_index: int | None = None
    try:
        for page_index in range(document.page_count):
            page = document.load_page(page_index)
            page_area = float(page.rect.width) * float(page.rect.height)
            blocks = page.get_text('dict').get('blocks', [])
            image_blocks = [block for block in blocks if block.get('type') == 1]
            text_lines = [line for block in blocks if block.get('type') == 0
                          for line in block.get('lines', [])]
            page_images = page.get_image_info(xrefs=True)
            events = [(float(block.get('bbox', [0, 0, 0, 0])[1]), 'text', block)
                      for block in text_lines]
            events.extend((float(info.get('bbox', [0, 0, 0, 0])[1]), 'image', info)
                          for info in page_images if info.get('bbox'))
            events.sort(key=lambda event: event[0])
            page_options: list[tuple[tuple, str, str | None, int | None]] = []
            image_context: dict[tuple[float, float, float, float], tuple[str | None, int | None]] = {}
            answer_boxes: set[tuple[float, ...]] = set()
            for _, event_type, event in events:
                if event_type == 'text':
                    text = ''.join(str(span.get('text') or '') for span in event.get('spans', []))
                    compact = re.sub(r'\s+', '', text).lower()
                    heading = re.sub(r'^(?:[一二三四五六七八九十百零两\d]+[、.．])', '', compact)
                    title = re.sub(r'^(?:第\d+题|\d+[、.．])', '', re.sub(r'\s+', '', text)).strip('：:')
                    if title in title_indexes and (
                        current_question_type != default_type or title_indexes[title] > (current_question_index or 0)
                    ):
                        current_question_type = default_type
                        current_question_index = title_indexes[title]
                        in_answer = False
                        continue
                    if exclude_answer_images and current_question_type in ('scratch_work', 'scratch_program') and re.fullmatch(
                        r'(?:参考(?:程序|答案|解答|代码|实现)|答案|解答|答案解析)', compact.strip('【】[]：:'),
                    ):
                        in_answer = True
                        continue
                    if title_indexes:
                        continue
                    heading_type = None
                    if re.match(r'(?:单选题|单项选择题|选择题)', heading):
                        heading_type = 'choice'
                    elif re.match(r'判断题', heading):
                        heading_type = 'judge'
                    elif re.match(r'scratch.*(?:作品|编程|创作|实践)题', heading):
                        heading_type = ('scratch_program' if default_type in ('scratch_work', 'scratch_program')
                                        and '编程题' in heading else 'scratch_work')
                    elif re.match(r'(?:python)?(?:海龟|turtle)(?:绘图)?(?:作品)?题', heading):
                        heading_type = 'python_turtle'
                    elif re.match(r'python(?:作品|创作|实践)题', heading):
                        heading_type = 'python_work'
                    if question_sections and re.match(r'(?:编程题|程序设计题|(?:scratch)?(?:作品|实践|创作)题|python(?:作品|海龟)题)(?:$|[（(:：])', heading):
                        current_question_type = 'other'
                        current_question_index = None
                    if heading_type:
                        in_answer = False
                        current_question_index = None
                        if question_sections:
                            next_index = next((i for i in range(section_index, len(question_sections))
                                               if question_sections[i][0] == heading_type), None)
                            if next_index is not None:
                                if next_index != section_index:
                                    section_index = next_index
                                    section_question_count = 0
                                    last_question_number = None
                                current_question_type = heading_type
                        else:
                            current_question_type = heading_type
                    question_marker = re.search(
                        r'第\s*([一二三四五六七八九十百零两\d]+)\s*题|'
                        r'(?:任务|题目|作品|项目)\s*([一二三四五六七八九十百零两\d]+)',
                        text,
                    )
                    # PDF text lines retain numbered question starts even when
                    # plain text extraction uses another layout for the same page.
                    number_line = re.match(r'^\s*(\d{1,3})\s*(?:、|[．.](?!\d))\s*\S', text)
                    if number_line and current_question_type not in ('choice', 'judge', 'scratch_work', 'scratch_program'):
                        number_line = None
                    if (question_marker or number_line) and current_question_type != 'other':
                        number = int(number_line[1]) if number_line else _question_number(
                            question_marker.group(1) or question_marker.group(2),
                        )
                        if number_line and number != (current_question_index or 0) + 1:
                            continue
                        in_answer = False
                        if question_sections:
                            if section_index + 1 < len(question_sections) and (
                                section_question_count >= question_sections[section_index][1]
                                or (number is not None and last_question_number is not None
                                    and number <= last_question_number)
                            ):
                                section_index += 1
                                section_question_count = 0
                                last_question_number = None
                            if section_question_count < question_sections[section_index][1]:
                                current_question_type = question_sections[section_index][0]
                                section_question_count += 1
                                current_question_index = number or section_question_count
                                question_counts[current_question_type] = max(
                                    question_counts[current_question_type], current_question_index,
                                )
                                last_question_number = number
                            else:
                                current_question_type = None
                                current_question_index = None
                        elif current_question_type in question_counts:
                            question_counts[current_question_type] += 1
                            current_question_index = question_counts[current_question_type]
                    option = re.fullmatch(r'\s*([A-F])[.．、]?\s*', text)
                    if option and current_question_index is not None:
                        page_options.append((tuple(event['bbox']), option.group(1), current_question_type, current_question_index))
                else:
                    bbox = event.get('bbox')
                    image_box = tuple(float(value) for value in bbox)
                    image_context[image_box] = (current_question_type, current_question_index)
                    if in_answer:
                        answer_boxes.add(image_box)
            page_image_index = 0
            for info in page_images:
                bbox = info.get('bbox')
                if not bbox:
                    continue
                image_area = max(0.0, float(bbox[2]) - float(bbox[0])) * max(
                    0.0, float(bbox[3]) - float(bbox[1])
                )
                if page_area and image_area / page_area >= 0.9:
                    continue

                xref = int(info.get('xref') or 0)
                ext = 'png'
                content = b''
                if xref:
                    extracted = document.extract_image(xref)
                    ext = str(extracted.get('ext') or 'png').lower()
                    content = bytes(extracted.get('image') or b'')
                    smask = int(extracted.get('smask') or 0)
                    if smask:
                        pixmap = pymupdf.Pixmap(document, xref)
                        mask = pymupdf.Pixmap(document, smask)
                        content = pymupdf.Pixmap(pixmap, mask).tobytes('png')
                        ext = 'png'
                else:
                    # Inline PDF images have no xref; get_text exposes their original bytes.
                    block = next((
                        item for item in image_blocks
                        if all(abs(float(item.get('bbox', [0] * 4)[i]) - float(bbox[i])) < 1.5
                               for i in range(4))
                    ), None)
                    if block:
                        content = bytes(block.get('image') or b'')
                        ext = str(block.get('ext') or 'png').lower()
                if not content:
                    continue
                if ext not in ('png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'):
                    ext = 'png'
                    pixmap = pymupdf.Pixmap(content)
                    content = pixmap.tobytes('png')

                page_image_index += 1
                suffix = 'jpg' if ext == 'jpeg' else ext
                filename = f'exam-p{page_index + 1:03d}-img{page_image_index:02d}.{suffix}'
                if tuple(float(value) for value in bbox) in answer_boxes:
                    skipped_answers += 1
                    continue
                # Keep indices stable for existing Markdown and resumed jobs.
                # Filter empty frames and solid rule strips based on their pixels,
                # whether or not OCR text overlaps them.
                first_text_y = min((line['bbox'][1] for line in text_lines), default=0)
                width, height = bbox[2] - bbox[0], bbox[3] - bbox[1]
                if bbox[3] < first_text_y and bbox[1] < page.rect.height * 0.15 \
                        and width >= page.rect.width * 0.55 and width >= 5 * height:
                    skipped_headers += 1
                    if discarded_frames is not None:
                        discarded_frames.add(filename)
                    continue
                if _is_empty_frame(content, pymupdf) or _is_thin_rule(content, pymupdf):
                    skipped_frames += 1
                    if discarded_frames is not None:
                        discarded_frames.add(filename)
                    continue
                image_box = tuple(float(value) for value in bbox)
                question_type, question_index = image_context.get(
                    image_box, (current_question_type, current_question_index),
                )
                option_label = None
                matching_options = [
                    (abs((option_box[1] + option_box[3]) - (bbox[1] + bbox[3])), label)
                    for option_box, label, kind, index in page_options
                    if kind == question_type and index == question_index
                    and float(bbox[0]) >= option_box[2] - 3
                    and min(option_box[3], bbox[3]) >= max(option_box[1], bbox[1]) - 3
                ]
                if matching_options:
                    option_label = min(matching_options)[1]
                assets.append(PdfImageAsset(
                    page_index + 1, page_image_index, filename, content,
                    question_type, question_index, option_label,
                ))
    except Exception as exc:
        raise RuntimeError(f'提取 PDF 内嵌图片失败: {exc}') from exc
    finally:
        document.close()

    return assets, [
        f'PDF原卷图片提取：找到 {len(assets)} 张独立内嵌图片'
        f'（整页扫描图已跳过，过滤纯边框/分隔线 {skipped_frames} 张、页眉 {skipped_headers} 张、参考答案图 {skipped_answers} 张）',
    ]
