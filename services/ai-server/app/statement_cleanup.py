"""题面后处理：清理公式误转义、原题外链、知识点段落，并本地化外链配图。"""
from __future__ import annotations

import hashlib
import re
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable

MAX_IMAGE_BYTES = 15 * 1024 * 1024
DEFAULT_TIMEOUT = 15
USER_AGENT = (
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
    'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
)

_CODE_SPLIT_RE = re.compile(r'(```[\s\S]*?```|`[^`\n]+`)')
_FENCE_SPLIT_RE = re.compile(r'(```[\s\S]*?```)')
_MATH_RE = re.compile(r'(\$\$(?:\\.|[\s\S])*?\$\$|\$(?:\\.|[^\$\n])+?\$)')
_MATH_UNESCAPE_RE = re.compile(r'(\\\\)|\\([_\[\]])')

_KNOWLEDGE_SECTION_RE = re.compile(
    r'#{1,6}\s*知识点与难度.*?(?=\n#{1,6}\s|\n</div>|\Z)',
    re.DOTALL,
)
_KNOWLEDGE_LINE_RE = re.compile(r'^[^\n]*本题涉及的知识点从属于[^\n]*\n?', re.MULTILINE)

_ORIGIN_LINK_RE = re.compile(
    r'(?<!\!)\[(?:洛谷原题|原题与题面|原题链接|题目链接|原题地址|查看原题)\]\(([^\)]+)\)'
    r'|(?:原题链接|题目来源|来源)\s*[:：]\s*(https?://\S+)',
    re.I,
)
_EMPTY_ORIGIN_HEADING_RE = re.compile(
    r'(?m)^#{1,6}\s*(?:原题链接|原题与题面|题目链接|原题地址|查看原题|题目来源|来源)[ \t]*\n+(?=(?:#{1,6}\s|</div>|\Z))'
)

_IMAGE_EXT_RE = re.compile(r'\.(png|jpe?g|gif|webp|svg)(?:$|[?#])', re.I)
_LUOGU_IMG_RE = re.compile(r'cdn\.luogu\.com\.cn/upload/image_hosting/', re.I)

_MD_IMG_RE = re.compile(r'!\[([^\]]*)\]\((https?://[^\s)]+)(?:\s+"[^"]*")?\)')
_HTML_IMG_RE = re.compile(r'<img\b[^>]*\bsrc=["\'](https?://[^"\']+)["\'][^>]*>', re.I)
_HTML_ALT_RE = re.compile(r'\balt=["\']([^"\']*)["\']', re.I)
_BARE_LINK_RE = re.compile(r'(?<!\!)\[([^\]]*)\]\((https?://[^\s)]+)\)')


def _is_image_url(url: str) -> bool:
    return bool(_LUOGU_IMG_RE.search(url) or _IMAGE_EXT_RE.search(url))


def _detect_image_ext(data: bytes, content_type: str = '') -> str | None:
    if len(data) < 8:
        return None
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return '.png'
    if data.startswith(b'\xff\xd8\xff'):
        return '.jpg'
    if data.startswith((b'GIF87a', b'GIF89a')):
        return '.gif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return '.webp'
    head = data[:512].lstrip().lower()
    if head.startswith(b'<svg') or (head.startswith(b'<?xml') and b'<svg' in head):
        return '.svg'
    if 'image/svg+xml' in content_type.lower() and b'<svg' in data[:1024].lower():
        return '.svg'
    return None


def _default_fetch_image(url: str, timeout: int = DEFAULT_TIMEOUT) -> tuple[bytes, str]:
    parsed = urllib.parse.urlsplit(url)
    headers = {'User-Agent': USER_AGENT}
    host = (parsed.hostname or '').lower()
    if host == 'luogu.com.cn' or host.endswith('.luogu.com.cn'):
        headers['Referer'] = 'https://www.luogu.com.cn/'
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        content_type = resp.headers.get('Content-Type', '') or ''
        data = resp.read(MAX_IMAGE_BYTES + 1)
        if len(data) > MAX_IMAGE_BYTES:
            raise ValueError(f'图片体积超过 {MAX_IMAGE_BYTES // (1024 * 1024)}MB 限制')
        return data, content_type


def _safe_filename(url: str, ext: str, data: bytes, attachments_dir: Path) -> str:
    digest = hashlib.sha256(data).hexdigest()[:8]
    raw_name = Path(urllib.parse.urlsplit(url).path).name
    stem = re.sub(r'[^A-Za-z0-9._-]+', '_', Path(raw_name).stem).strip('._-') if raw_name else ''
    if not stem or len(stem) > 48:
        stem = f'img_{digest}'
    candidate = f'{stem}{ext}'
    target = attachments_dir / candidate
    if target.exists():
        try:
            if target.read_bytes() == data:
                return candidate
        except OSError:
            pass
        candidate = f'{stem}_{digest}{ext}'
    return candidate


def clean_problem_statement(md: str) -> str:
    """清理题面中的公式误转义、原题外链和末尾知识点段落。"""
    if not md:
        return md

    # 1. 非代码块内的 $...$ / $$...$$：还原 \_ \[ \]，保留 \\ 换行
    parts = _CODE_SPLIT_RE.split(md)
    for i in range(0, len(parts), 2):
        parts[i] = _MATH_RE.sub(
            lambda m: _MATH_UNESCAPE_RE.sub(
                lambda m2: m2.group(1) if m2.group(1) else m2.group(2),
                m.group(0),
            ),
            parts[i],
        )
    text = ''.join(parts)

    # 2. 去掉「知识点与难度」段落及「本题涉及的知识点从属于...」行
    if '知识点与难度' in text or '本题涉及的知识点从属于' in text:
        text = _KNOWLEDGE_SECTION_RE.sub('', text)
        text = _KNOWLEDGE_LINE_RE.sub('', text)

    # 3. 去掉末尾/独立原题外链，严格保护图片与图片 URL
    stripped_origin = False

    def _replace_origin(m: re.Match) -> str:
        nonlocal stripped_origin
        url = (m.group(1) or m.group(2) or '').strip()
        if _is_image_url(url):
            return m.group(0)
        stripped_origin = True
        return ''

    text = _ORIGIN_LINK_RE.sub(_replace_origin, text)
    if stripped_origin:
        text = re.sub(r'\n+\*{3,}\s*(?=\n*</div>|\Z)', '\n', text)
        text = _EMPTY_ORIGIN_HEADING_RE.sub('', text)

    text = re.sub(r'\n{3,}', '\n\n', text).strip()
    return (text + '\n') if text else ''


def localize_statement_images(
    md: str,
    work_dir: Path,
    *,
    fetcher: Callable[[str, int], tuple[bytes, str]] | None = None,
    timeout: int = DEFAULT_TIMEOUT,
) -> tuple[str, list[str], int]:
    """下载题面外链图片到 work_dir/attachments/，并改写为 file:// 引用。"""
    if not md:
        return md, [], 0

    fetch = fetcher or _default_fetch_image
    attachments_dir = work_dir / 'attachments'
    warnings: list[str] = []
    cache: dict[str, str | None] = {}
    localized_count = 0

    def _localize_url(url: str) -> str | None:
        nonlocal localized_count
        if url in cache:
            return cache[url]
        try:
            data, content_type = fetch(url, timeout)
            ext = _detect_image_ext(data, content_type)
            if not ext:
                raise ValueError(f'非受支持图片格式（Content-Type: {content_type or "unknown"}）')
            attachments_dir.mkdir(parents=True, exist_ok=True)
            filename = _safe_filename(url, ext, data, attachments_dir)
            target = attachments_dir / filename
            if not target.exists():
                target.write_bytes(data)
            cache[url] = filename
            localized_count += 1
            return filename
        except Exception as exc:
            cache[url] = None
            warnings.append(f'题面外链图片本地化失败（已保留原链接）：{url} ({exc})')
            return None

    parts = _FENCE_SPLIT_RE.split(md)
    for i in range(0, len(parts), 2):
        seg = parts[i]

        def _sub_md_img(m: re.Match) -> str:
            alt, url = m.group(1), m.group(2)
            filename = _localize_url(url)
            return f'![{alt}](file://{filename})' if filename else m.group(0)

        def _sub_html_img(m: re.Match) -> str:
            tag, url = m.group(0), m.group(1)
            alt_m = _HTML_ALT_RE.search(tag)
            alt = alt_m.group(1) if alt_m else ''
            filename = _localize_url(url)
            return f'![{alt}](file://{filename})' if filename else tag

        def _sub_bare_img(m: re.Match) -> str:
            alt, url = m.group(1), m.group(2)
            if not _is_image_url(url):
                return m.group(0)
            filename = _localize_url(url)
            return f'![{alt}](file://{filename})' if filename else m.group(0)

        seg = _MD_IMG_RE.sub(_sub_md_img, seg)
        seg = _HTML_IMG_RE.sub(_sub_html_img, seg)
        seg = _BARE_LINK_RE.sub(_sub_bare_img, seg)
        parts[i] = seg

    return ''.join(parts), warnings, localized_count


def polish_work_dir_statement(
    work_dir: Path,
    *,
    fetcher: Callable[[str, int], tuple[bytes, str]] | None = None,
    timeout: int = DEFAULT_TIMEOUT,
) -> tuple[bool, list[str], int]:
    """对单个题包的 problem_zh.md / problem.md 执行图片本地化与题面清理。"""
    changed = False
    warnings: list[str] = []
    localized_total = 0
    for name in ('problem_zh.md', 'problem.md'):
        md_path = work_dir / name
        if not md_path.is_file():
            continue
        raw = md_path.read_text(encoding='utf-8')
        updated, img_warnings, localized = localize_statement_images(
            raw, work_dir, fetcher=fetcher, timeout=timeout,
        )
        warnings.extend(img_warnings)
        localized_total += localized
        updated = clean_problem_statement(updated)
        if updated != raw:
            md_path.write_text(updated, encoding='utf-8')
            changed = True
    return changed, warnings, localized_total


def polish_work_dirs(
    work_dirs: list[Path],
    logs: list[str] | None = None,
    warnings: list[str] | None = None,
    *,
    fetcher: Callable[[str, int], tuple[bytes, str]] | None = None,
    timeout: int = DEFAULT_TIMEOUT,
) -> tuple[int, int]:
    """批量清理并本地化一组题包的题面。返回 (更新题包数, 本地化图片数)。"""
    cleaned_packs = 0
    localized_images = 0
    for work_dir in work_dirs:
        changed, w, count = polish_work_dir_statement(
            work_dir, fetcher=fetcher, timeout=timeout,
        )
        if changed:
            cleaned_packs += 1
        localized_images += count
        if warnings is not None and w:
            warnings.extend(w)
    if logs is not None and (cleaned_packs or localized_images):
        logs.append(
            f'题面清理：已规范化 {cleaned_packs} 个题包，本地化外链配图 {localized_images} 张'
        )
    return cleaned_packs, localized_images
