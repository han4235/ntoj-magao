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


def extract_pdf_images(
    pdf_path: Path, default_type: str | None = None,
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
    question_counts = {
        'choice': 0,
        'judge': 0,
        'python_work': 0,
        'python_turtle': 0,
        'scratch_work': 0,
    }
    current_question_type: str | None = default_type if default_type in question_counts else None
    current_question_index: int | None = None
    try:
        for page_index in range(document.page_count):
            page = document.load_page(page_index)
            page_area = float(page.rect.width) * float(page.rect.height)
            blocks = page.get_text('dict').get('blocks', [])
            image_blocks = [block for block in blocks if block.get('type') == 1]
            text_blocks = [block for block in blocks if block.get('type') == 0]
            page_images = page.get_image_info(xrefs=True)
            events = [(float(block.get('bbox', [0, 0, 0, 0])[1]), 'text', block)
                      for block in text_blocks]
            events.extend((float(info.get('bbox', [0, 0, 0, 0])[1]), 'image', info)
                          for info in page_images if info.get('bbox'))
            events.sort(key=lambda event: event[0])
            page_options: list[tuple[float, str]] = []
            image_context: dict[tuple[float, float, float, float], tuple[str | None, int | None]] = {}
            for _, event_type, event in events:
                if event_type == 'text':
                    text = '\n'.join(''.join(str(span.get('text') or '') for span in line.get('spans', []))
                                     for line in event.get('lines', []))
                    compact = re.sub(r'\s+', '', text).lower()
                    if re.search(r'判断题', compact):
                        current_question_type = 'judge'
                    elif re.search(r'(?:单选题|选择题)', compact):
                        current_question_type = 'choice'
                    elif 'scratch' in compact and re.search(r'(?:作品|编程|创作|实践)题?', compact):
                        current_question_type = 'scratch_work'
                    elif re.search(r'(?:python)?(?:海龟|turtle)(?:绘图)?(?:作品)?题?', compact):
                        current_question_type = 'python_turtle'
                    elif 'python' in compact and re.search(r'(?:作品|创作|实践)题?', compact):
                        current_question_type = 'python_work'
                    question_marker = re.search(
                        r'(?:第\s*[一二三四五六七八九十百零两\d]+\s*题|'
                        r'(?:任务|题目|作品|项目)\s*[一二三四五六七八九十百零两\d]+)',
                        text,
                    )
                    if question_marker:
                        if current_question_type in question_counts:
                            question_counts[current_question_type] += 1
                            current_question_index = question_counts[current_question_type]
                    option = re.fullmatch(r'\s*([A-F])[.．、]?\s*', text)
                    if option:
                        page_options.append((float(event.get('bbox', [0, 0])[1]), option.group(1)))
                else:
                    bbox = event.get('bbox')
                    image_context[tuple(float(value) for value in bbox)] = (
                        current_question_type, current_question_index,
                    )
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
                        if all(abs(float(item.get('bbox', [0] * 4)[i]) - float(bbox[i])) < 0.5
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
                image_box = tuple(float(value) for value in bbox)
                question_type, question_index = image_context.get(
                    image_box, (current_question_type, current_question_index),
                )
                option_label = None
                matching_options = [
                    (abs(option_y - float(bbox[1])), label)
                    for option_y, label in page_options
                    if abs(option_y - float(bbox[1])) <= 24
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

    return assets, [f'PDF原卷图片提取：找到 {len(assets)} 张独立内嵌图片（整页扫描图已跳过）']
