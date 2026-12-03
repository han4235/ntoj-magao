#!/usr/bin/env python3
"""Idempotent Python Turtle 5-stage course & problem-bank refactor script.

Supports:
  - Offline simulation against a snapshot JSON (`--snapshot-json`)
  - Local `oj-mongo` (`--local`, dry-run or apply)
  - Remote judge `oj-mongo` + cloud `/opt/oj/file/hydro` (`--remote`, dry-run or apply)
  - In-memory second-pass idempotency verification (`--verify-idempotent`)

HydroOJ attachment storage rules (verified from packages/hydrooj/src/model/storage.ts,
packages/hydrooj/src/service/storage.ts, packages/hydrooj/src/model/problem.ts):
  1. Physical file path inside Hydro container: `/data/file/hydro/<3chars>/<21chars>.png`
     Mapped on cloud host (`119.91.85.100:54188`): `/opt/oj/file/hydro/<3chars>/<21chars>.png`
  2. `db.storage` collection record in `oj-mongo` (`60.191.137.194:54188`):
     - `_id`: `<3chars>/<21chars>.png`
     - `path`: `problem/system/<docId>/additional_file/preview.png`
     - `size`: file byte size
     - `etag`: base64(`/data/file/hydro/<_id>`)
     - `meta`: `{'Content-Type': 'image/png', 'Content-Length': size}`
     - `lastModified`: ISODate
     - `owner`: 3
  3. `db.document` (`docType: 10`, `docId: <docId>`) `additional_file` array entry:
     - `{_id: 'preview.png', name: 'preview.png', size, lastModified, etag}`

Safety invariants enforced before any write:
  1. Zero problem deletion: archived/failed legacy problems ONLY set `hidden: true`.
  2. Strict course isolation: NEVER touches C++, Scratch, CIE/GESP exam courses, theory
     specialization courses, 3 situational courses, or 11 Python standard algorithm courses.
  3. Only deletes the 6 legacy Turtle course shells (`OLD_TURTLE_COURSE_TITLES`) and cleans
     only their orphaned `document.status` (`docType: 40` ONLY — never `docType: 10`).
  4. 34 new problems deduplicated by stable `pid` (`TURTLE-L1-01`..`TURTLE-L5-04`);
     5 premium Turtle courses reused by fixed title; deterministic attachment `storage_id`
     from `sha256(id_key:png_sha256)` ensures strict second-pass idempotency (`changed=0`).
  5. Mandatory full pre-apply JSON backup before any `--local` / `--remote` live write.
"""
from __future__ import annotations

import argparse
import base64
import copy
import glob
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone

DOMAIN = 'system'
OWNER = 3
CONTAINER_STORAGE_DIR = '/data/file/hydro'
CLOUD_STORAGE_DIR = '/opt/oj/file/hydro'
DEFAULT_DATA_DIR = '/Users/hanshilin/.gemini/antigravity/brain/6514ae9f-b36a-4f9d-ac2b-1a47bbcea3b8/scratch/turtle_redesign'
DEFAULT_ENV_FILE = '/Users/hanshilin/Desktop/hanshilin/magao/NOI/base/yuque-exporter/env'

OLD_TURTLE_COURSE_TITLES: frozenset[str] = frozenset({
    'Python Turtle 入门：顺序结构图形',
    'Python Turtle 提升：多重结构图形',
    'Python Turtle 创作：函数结构图形',
    'Python Turtle 动画：动态效果图形',
    'Python Turtle 探索：递归结构图形',
    'Python Turtle 综合：复杂应用图形',
})


@dataclass(frozen=True)
class TurtleCourseSpec:
    level: int
    title: str
    direction: str
    description: str
    chapters: tuple[str, ...]


TURTLE_COURSE_SPECS: tuple[TurtleCourseSpec, ...] = (
    TurtleCourseSpec(
        level=1,
        title='Python 海龟启蒙：小画笔与基础图形',
        direction='入门',
        description='从第一条直线到彩色组合画，零基础掌握海龟前进转向、坐标定位、填色与圆弧绘制（含 CIE 一级官方海龟真题）。',
        chapters=(
            '认识小海龟：前进与转向',
            '抬笔落笔与坐标定位',
            '画笔颜色、粗细与填色',
            '圆形、弧线与简单组合画',
        ),
    ),
    TurtleCourseSpec(
        level=2,
        title='Python 海龟进阶：循环与多边形艺术',
        direction='基础',
        description='用循环与角度规律创作正多边形、旋转花瓣、多彩螺旋与棋盘网格（含 CIE 一级官方海龟真题）。',
        chapters=(
            '循环画正多边形与五角星',
            '旋转花瓣与几何风车',
            '多彩螺旋与万花筒花纹',
            '网格、棋盘与视觉节奏',
        ),
    ),
    TurtleCourseSpec(
        level=3,
        title='Python 海龟创作：函数与卡通拼装',
        direction='基础',
        description='学习用函数封装图形部件与参数复用，创作卡通角色、节日贺卡、国旗标志与创意风景画。',
        chapters=(
            '自定义图形组件与参数复用',
            '可爱动物与卡通角色',
            '标志、国旗与创意贺卡',
            '生活与节日风景画',
        ),
    ),
    TurtleCourseSpec(
        level=4,
        title='Python 海龟探索：递归分形与数学之美',
        direction='进阶',
        description='探索递归与数学规律，亲手绘制分形树、科赫雪花、谢尔宾斯基三角、L-System 与数论螺旋。',
        chapters=(
            '分形树与自然生长（樱花/圣诞树）',
            '科赫雪花与经典分形曲线',
            '谢尔宾斯基与 L-System 艺术',
            '数论螺旋与数学几何图',
        ),
    ),
    TurtleCourseSpec(
        level=5,
        title='Python 海龟综合：动态效果与趣味交互',
        direction='进阶',
        description='综合运用定时刷新、键盘鼠标事件与状态管理，完成动态表盘、交互画板与趣味海龟小游戏。',
        chapters=(
            '逐帧变化与动态表盘',
            '鼠标键盘事件与交互画板',
            '趣味小游戏与棋盘应用',
        ),
    ),
)

TURTLE_COURSE_BY_TITLE: dict[str, TurtleCourseSpec] = {c.title: c for c in TURTLE_COURSE_SPECS}
NEW_TURTLE_COURSE_TITLES: frozenset[str] = frozenset(TURTLE_COURSE_BY_TITLE.keys())

CHAPTER_ALIASES: dict[tuple[str, str], str] = {
    ('Python 海龟探索：递归分形与数学之美', '分形树与自然生长'): '分形树与自然生长（樱花/圣诞树）',
}

# Explicit stable pid table for the 34 newly authored / GitHub-curated problems.
NEW_PROBLEM_PID_BY_SLUG: dict[str, str] = {
    # L1 authored (14)
    'l1-01-first-track': 'TURTLE-L1-01',
    'l1-02-hui-maze': 'TURTLE-L1-02',
    'l1-03-colorful-square': 'TURTLE-L1-03',
    'l1-04-triangle-flag': 'TURTLE-L1-04',
    'l1-05-three-candies': 'TURTLE-L1-05',
    'l1-06-coordinate-treasure': 'TURTLE-L1-06',
    'l1-07-traffic-light': 'TURTLE-L1-07',
    'l1-08-rainbow-bridge': 'TURTLE-L1-08',
    'l1-09-balloon-lollipop': 'TURTLE-L1-09',
    'l1-10-olympic-rings': 'TURTLE-L1-10',
    'l1-11-ice-cream-cone': 'TURTLE-L1-11',
    'l1-12-geometric-house': 'TURTLE-L1-12',
    'l1-13-smiling-snowman': 'TURTLE-L1-13',
    'l1-14-pastoral-sailboat': 'TURTLE-L1-14',
    # L2 authored (6)
    'l2-01-polygon-factory': 'TURTLE-L2-01',
    'l2-02-golden-star': 'TURTLE-L2-02',
    'l2-03-spinning-windmill': 'TURTLE-L2-03',
    'l2-04-blooming-sunflower': 'TURTLE-L2-04',
    'l2-05-concentric-target': 'TURTLE-L2-05',
    'l2-06-chessboard': 'TURTLE-L2-06',
    # L3 GitHub curated (5)
    'l3_blinking_panda': 'TURTLE-L3-01',
    'l3_china_national_flag': 'TURTLE-L3-02',
    'l3_mid_autumn_lantern': 'TURTLE-L3-03',
    'l3_pixel_rainbow_heart': 'TURTLE-L3-04',
    'l3_spring_wreath_butterfly': 'TURTLE-L3-05',
    # L4 GitHub curated (5)
    'l4_colorful_mandala': 'TURTLE-L4-01',
    'l4_dragon_curve': 'TURTLE-L4-02',
    'l4_golden_archimedes_spiral': 'TURTLE-L4-03',
    'l4_koch_cantor_star': 'TURTLE-L4-04',
    'l4_pythagoras_tree': 'TURTLE-L4-05',
    # L5 GitHub curated (4)
    'l5_keyboard_sketchpad': 'TURTLE-L5-01',
    'l5_maze_treasure_hunt': 'TURTLE-L5-02',
    'l5_starry_meteor_canvas': 'TURTLE-L5-03',
    'l5_vintage_analog_clock': 'TURTLE-L5-04',
}


def _new_object_id_hex() -> str:
    ts = int(time.time())
    return f'{ts:08x}' + secrets.token_hex(8)


def _sortable_pid(pid: str) -> str:
    return re.sub(r'(\d+)', lambda m: m.group(1).zfill(6) if len(m.group(1)) < 6 else m.group(1), pid)


def _wrap_zh_content(markdown_text: str) -> str:
    raw = str(markdown_text or '')
    stripped = raw.lstrip()
    if stripped.startswith('{'):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and 'zh' in parsed:
                return json.dumps(parsed, ensure_ascii=False)
        except Exception:
            pass
    return json.dumps({'zh': raw}, ensure_ascii=False)


def _normalize_tags(raw_tags: list | None) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for t in (raw_tags or []):
        s = str(t or '').strip()
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return out


def _normalize_chapter(course: str, chapter: str) -> str:
    c = str(course or '').strip()
    ch = str(chapter or '').strip()
    ch = CHAPTER_ALIASES.get((c, ch), ch)
    spec = TURTLE_COURSE_BY_TITLE.get(c)
    if spec is None:
        raise ValueError(f'Unknown target Turtle course: {c!r}')
    if ch not in spec.chapters:
        raise ValueError(f'Unknown chapter {ch!r} for course {c!r}; valid={spec.chapters}')
    return ch


def compute_storage_id(id_key: str, png_sha256: str) -> str:
    """Deterministic HydroOJ StorageModel `_id`: `<3hex>/<21hex>.png`."""
    digest = hashlib.sha256(f'turtle-preview:{id_key}:{png_sha256}'.encode('utf-8')).hexdigest()
    return f'{digest[:3]}/{digest[3:24]}.png'


def compute_etag(storage_id: str) -> str:
    """HydroOJ LocalStorageService etag: base64('/data/file/hydro/' + storage_id)."""
    container_path = f'{CONTAINER_STORAGE_DIR}/{storage_id}'
    return base64.b64encode(container_path.encode('utf-8')).decode('ascii')


def _is_render_ok(status: str | None) -> bool:
    return str(status or '').strip().lower() in {'ok', 'pass', 'passed', 'success', 'rendered'}


def load_redesign_sources(data_dir: str, allow_missing_manifest: bool = False) -> dict:
    audit_dir = os.path.join(data_dir, 'audit')
    keep_raw = json.load(open(os.path.join(audit_dir, 'keep_refined.json'), encoding='utf-8'))
    archive_raw = json.load(open(os.path.join(audit_dir, 'archive_hidden.json'), encoding='utf-8'))
    cie_raw = json.load(open(os.path.join(audit_dir, 'cie_27_cleaned.json'), encoding='utf-8'))

    authored_files = sorted(glob.glob(os.path.join(data_dir, 'authored_l12', '*.json')))
    github_files = sorted(glob.glob(os.path.join(data_dir, 'github_l35', '*.json')))
    new_raw = [json.load(open(p, encoding='utf-8')) for p in authored_files + github_files]

    manifest_path = os.path.join(data_dir, 'rendered', 'render_manifest.json')
    manifest_by_doc_id: dict[int, dict] = {}
    manifest_by_slug: dict[str, dict] = {}
    failed_keep_doc_ids: set[int] = set()

    if os.path.exists(manifest_path):
        mdata = json.load(open(manifest_path, encoding='utf-8'))
        if isinstance(mdata, dict):
            for raw_id in (mdata.get('failed_keep_doc_ids') or mdata.get('failedKeepDocIds') or []):
                failed_keep_doc_ids.add(int(raw_id))
            entries = (
                mdata.get('items')
                or mdata.get('results')
                or mdata.get('records')
                or mdata.get('entries')
                or []
            )
            if isinstance(entries, dict):
                entries = list(entries.values())
        elif isinstance(mdata, list):
            entries = mdata
        else:
            raise ValueError(f'Unsupported render_manifest.json format: {type(mdata).__name__}')

        for item in entries:
            if not isinstance(item, dict):
                continue
            status = item.get('status')
            png_path = item.get('png_path') or item.get('pngPath') or item.get('path') or ''
            size_bytes = item.get('size_bytes')
            if size_bytes is None:
                size_bytes = item.get('size')
            sha256 = item.get('sha256') or ''
            if png_path and os.path.exists(png_path):
                if size_bytes is None:
                    size_bytes = os.path.getsize(png_path)
                if not sha256:
                    sha256 = hashlib.sha256(open(png_path, 'rb').read()).hexdigest()
            norm_entry = {
                'id_key': item.get('id_key') or item.get('idKey') or '',
                'docId': int(item['docId']) if item.get('docId') is not None else None,
                'slug': str(item.get('slug') or ''),
                'png_path': str(png_path),
                'size_bytes': int(size_bytes or 0),
                'sha256': str(sha256),
                'status': str(status or ''),
                'error': str(item.get('error') or ''),
            }
            if norm_entry['docId'] is not None:
                manifest_by_doc_id[norm_entry['docId']] = norm_entry
                if not _is_render_ok(norm_entry['status']) or not norm_entry['png_path']:
                    failed_keep_doc_ids.add(norm_entry['docId'])
            if norm_entry['slug']:
                manifest_by_slug[norm_entry['slug']] = norm_entry
            elif norm_entry['id_key'] and norm_entry['docId'] is None:
                manifest_by_slug[norm_entry['id_key']] = norm_entry
    elif not allow_missing_manifest:
        raise FileNotFoundError(
            f'render_manifest.json not found at {manifest_path}. '
            'Wait for @turtle-renderer or pass --allow-missing-manifest for structural preview.'
        )

    # Filter out failed_keep_doc_ids from keep_refined and merge them into archive_hidden.
    archive_by_doc_id: dict[int, dict] = {int(a['docId']): dict(a) for a in archive_raw}
    keep_valid: list[dict] = []
    demoted_keep: list[dict] = []
    for k in keep_raw:
        did = int(k['docId'])
        if did in failed_keep_doc_ids:
            err = (manifest_by_doc_id.get(did) or {}).get('error') or 'render_failed'
            demoted = {
                'docId': did,
                'pid': k.get('pid'),
                'title': k.get('old_title') or k.get('title') or '',
                'reason': f'render_failed:{err}',
            }
            demoted_keep.append(demoted)
            if did not in archive_by_doc_id:
                archive_by_doc_id[did] = demoted
            continue
        k_copy = dict(k)
        k_copy['chapter'] = _normalize_chapter(k_copy['course'], k_copy['chapter'])
        if did in manifest_by_doc_id:
            k_copy['_render'] = manifest_by_doc_id[did]
        elif not allow_missing_manifest:
            raise ValueError(f'Kept problem docId={did} missing from render_manifest.json')
        keep_valid.append(k_copy)

    cie_valid: list[dict] = []
    for c in cie_raw:
        c_copy = dict(c)
        c_copy['chapter'] = _normalize_chapter(c_copy['course'], c_copy['chapter'])
        cie_valid.append(c_copy)

    new_valid: list[dict] = []
    for n in new_raw:
        slug = str(n.get('slug') or '').strip()
        if slug not in NEW_PROBLEM_PID_BY_SLUG:
            raise ValueError(f'New problem slug {slug!r} not in NEW_PROBLEM_PID_BY_SLUG')
        n_copy = dict(n)
        n_copy['pid'] = NEW_PROBLEM_PID_BY_SLUG[slug]
        n_copy['chapter'] = _normalize_chapter(n_copy['course'], n_copy['chapter'])
        ren = manifest_by_slug.get(slug)
        if ren is not None:
            if not _is_render_ok(ren['status']) or not ren['png_path'] or ren['size_bytes'] <= 0:
                raise ValueError(
                    f'New problem {slug} ({n_copy["pid"]}) failed render check: {ren}'
                )
            n_copy['_render'] = ren
        elif not allow_missing_manifest:
            raise ValueError(f'New problem {slug} ({n_copy["pid"]}) missing from render_manifest.json')
        new_valid.append(n_copy)

    new_valid.sort(key=lambda item: item['pid'])
    archive_all = sorted(archive_by_doc_id.values(), key=lambda item: int(item['docId']))

    return {
        'keep': keep_valid,
        'demoted_keep': demoted_keep,
        'archive': archive_all,
        'cie': cie_valid,
        'new': new_valid,
        'manifest_present': os.path.exists(manifest_path),
        'failed_keep_doc_ids': sorted(failed_keep_doc_ids),
    }


def _normalize_snapshot(raw: dict) -> dict:
    """Accept both `audit/live_turtle_snapshot.json` and `FETCH_SNAPSHOT_JS` outputs."""
    if 'trainings' in raw and 'problemsByDocId' in raw:
        return copy.deepcopy(raw)

    # Adapt `audit/live_turtle_snapshot.json` shape into canonical snapshot shape.
    trainings: list[dict] = []
    seen_tr_ids: set[str] = set()
    for key in ('oldTurtleCourses', 'cieCourses'):
        for c in (raw.get(key) or []):
            cid = str(c.get('_id') or c.get('docId'))
            if cid in seen_tr_ids:
                continue
            seen_tr_ids.add(cid)
            tr = copy.deepcopy(c)
            tr['_id'] = cid
            tr['docId'] = str(tr.get('docId') or cid)
            tr.setdefault('domainId', DOMAIN)
            tr.setdefault('docType', 40)
            tr.setdefault('owner', OWNER)
            trainings.append(tr)

    problems_by_doc_id: dict[str, dict] = {}
    problems_by_pid: dict[str, int] = {}
    max_doc_id = 0
    for key in ('oldTurtleProblems', 'cieTurtleProblems', 'selfCheckProblems', 'otherCandidateProblems'):
        for p in (raw.get(key) or []):
            did = int(p['docId'])
            if did > max_doc_id:
                max_doc_id = did
            if str(did) not in problems_by_doc_id:
                p_copy = copy.deepcopy(p)
                p_copy['docId'] = did
                p_copy.setdefault('hidden', False)
                p_copy.setdefault('additional_file', [])
                problems_by_doc_id[str(did)] = p_copy
            pid_val = str(p.get('pid') or '').strip()
            if pid_val:
                problems_by_pid[pid_val] = did

    old_ids = [str(c.get('_id')) for c in (raw.get('oldTurtleCourses') or [])]
    cie_ids = [str(c.get('_id')) for c in (raw.get('cieCourses') or [])]
    domain_dtoj = copy.deepcopy(raw.get('domainDtojTraining') or {})
    if 'order' not in domain_dtoj:
        domain_dtoj['order'] = old_ids + cie_ids
    if 'pythonOrder' not in domain_dtoj:
        domain_dtoj['pythonOrder'] = old_ids + cie_ids

    return {
        'domainDtojTraining': domain_dtoj,
        'trainings': trainings,
        'problemsByDocId': problems_by_doc_id,
        'problemsByPid': problems_by_pid,
        'storageByPath': copy.deepcopy(raw.get('storageByPath') or {}),
        'maxDocId': int(raw.get('maxDocId') or max_doc_id or 5000),
        'statusCountByCourseId': copy.deepcopy(raw.get('statusCountByCourseId') or {}),
    }


def _course_id_str(course: dict) -> str:
    did = course.get('docId')
    if did and str(did) != 'undefined':
        return str(did)
    return str(course['_id'])


def _is_old_turtle_course(course: dict) -> bool:
    if course.get('domainId', DOMAIN) != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if dtoj.get('language') != 'python' or dtoj.get('kind') != '海龟绘图':
        return False
    return str(course.get('title') or '') in OLD_TURTLE_COURSE_TITLES


def _is_new_turtle_course(course: dict) -> bool:
    if course.get('domainId', DOMAIN) != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if dtoj.get('language') != 'python':
        return False
    return str(course.get('title') or '') in NEW_TURTLE_COURSE_TITLES


def _preview_entry_matches(existing_af: list[dict], target_etag: str, target_size: int) -> bool:
    for item in (existing_af or []):
        if item.get('_id') == 'preview.png' or item.get('name') == 'preview.png':
            return item.get('etag') == target_etag and int(item.get('size') or 0) == int(target_size)
    return False


def _merge_additional_file(existing_af: list[dict], preview_entry: dict) -> list[dict]:
    out = [
        copy.deepcopy(item)
        for item in (existing_af or [])
        if item.get('_id') != 'preview.png' and item.get('name') != 'preview.png'
    ]
    out.append(preview_entry)
    return out


def _sync_order_list(old_list: list[str], old_turtle_ids: set[str], new_turtle_ids: list[str]) -> tuple[list[str], bool]:
    cleaned = [str(x) for x in (old_list or []) if str(x)]
    # Find insertion index: position of first old turtle course (or first new turtle course if already placed)
    insert_at = None
    for idx, cid in enumerate(cleaned):
        if cid in old_turtle_ids or cid in new_turtle_ids:
            insert_at = idx
            break
    filtered = [cid for cid in cleaned if cid not in old_turtle_ids and cid not in new_turtle_ids]
    if insert_at is None or insert_at > len(filtered):
        next_list = filtered + list(new_turtle_ids)
    else:
        next_list = filtered[:insert_at] + list(new_turtle_ids) + filtered[insert_at:]
    return next_list, (next_list != cleaned)


@dataclass
class TurtleRefactorPlan:
    problem_inserts: list[dict] = field(default_factory=list)
    problem_updates: list[dict] = field(default_factory=list)
    problem_archives: list[dict] = field(default_factory=list)
    attachment_uploads: list[dict] = field(default_factory=list)
    storage_upserts: list[dict] = field(default_factory=list)
    course_inserts: list[dict] = field(default_factory=list)
    course_updates: list[dict] = field(default_factory=list)
    course_deletes: list[dict] = field(default_factory=list)
    orphaned_status_ids_to_clean: list[str] = field(default_factory=list)
    new_order: list[str] = field(default_factory=list)
    new_python_order: list[str] = field(default_factory=list)
    order_changed: bool = False
    python_order_changed: bool = False
    summary: dict = field(default_factory=dict)

    def total_changed(self) -> int:
        return (
            len(self.problem_inserts)
            + len(self.problem_updates)
            + len(self.problem_archives)
            + len(self.attachment_uploads)
            + len(self.storage_upserts)
            + len(self.course_inserts)
            + len(self.course_updates)
            + len(self.course_deletes)
            + len(self.orphaned_status_ids_to_clean)
            + (1 if self.order_changed else 0)
            + (1 if self.python_order_changed else 0)
        )


def build_refactor_plan(raw_snapshot: dict, sources: dict) -> TurtleRefactorPlan:
    snapshot = _normalize_snapshot(raw_snapshot)
    trainings: list[dict] = snapshot['trainings']
    probs_by_id: dict[str, dict] = snapshot['problemsByDocId']
    probs_by_pid: dict[str, int] = snapshot['problemsByPid']
    storage_by_path: dict[str, dict] = snapshot['storageByPath']
    domain_dtoj: dict = snapshot['domainDtojTraining']
    status_by_cid: dict[str, int] = snapshot['statusCountByCourseId']

    now_iso = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    next_doc_id = int(snapshot.get('maxDocId') or 0) + 1

    problem_inserts: list[dict] = []
    problem_updates: list[dict] = []
    problem_archives: list[dict] = []
    attachment_uploads: list[dict] = []
    storage_upserts: list[dict] = []

    # Track course -> chapter -> list of (priority, diff, sort_key, docId)
    chapter_mounts: dict[str, dict[str, list[tuple[int, int, str, int]]]] = defaultdict(lambda: defaultdict(list))

    def _plan_preview_attachment(doc_id: int, id_key: str, render_info: dict | None, existing_af: list[dict]) -> tuple[list[dict], bool]:
        if not render_info:
            return copy.deepcopy(existing_af or []), False
        png_path = render_info['png_path']
        size_bytes = int(render_info['size_bytes'])
        sha256 = render_info['sha256']
        storage_id = compute_storage_id(id_key, sha256)
        etag = compute_etag(storage_id)
        storage_path = f'problem/{DOMAIN}/{doc_id}/additional_file/preview.png'

        existing_storage = storage_by_path.get(storage_path)
        storage_matches = (
            isinstance(existing_storage, dict)
            and existing_storage.get('_id') == storage_id
            and int(existing_storage.get('size') or 0) == size_bytes
            and existing_storage.get('etag') == etag
            and existing_storage.get('autoDelete') is None
        )
        if not storage_matches:
            attachment_uploads.append({
                'docId': doc_id,
                'idKey': id_key,
                'localPath': png_path,
                'storageId': storage_id,
                'cloudPath': f'{CLOUD_STORAGE_DIR}/{storage_id}',
                'containerPath': f'{CONTAINER_STORAGE_DIR}/{storage_id}',
                'size': size_bytes,
                'sha256': sha256,
            })
            storage_upserts.append({
                '_id': storage_id,
                'path': storage_path,
                'size': size_bytes,
                'etag': etag,
                'lastModified': now_iso,
                'owner': OWNER,
                'meta': {
                    'Content-Type': 'image/png',
                    'Content-Length': size_bytes,
                },
            })

        if _preview_entry_matches(existing_af, etag, size_bytes):
            return copy.deepcopy(existing_af or []), False
        preview_entry = {
            '_id': 'preview.png',
            'name': 'preview.png',
            'size': size_bytes,
            'lastModified': now_iso,
            'etag': etag,
        }
        return _merge_additional_file(existing_af, preview_entry), True

    # 1. Plan 34 newly authored / GitHub-curated problems (dedup by stable pid)
    new_reused = 0
    new_created = 0
    for item in sources['new']:
        pid = item['pid']
        title = str(item['title']).strip()
        content_json = _wrap_zh_content(item['content'])
        tags = _normalize_tags(item.get('tags') or item.get('tag'))
        difficulty = int(item['difficulty'])
        render_info = item.get('_render')

        existing_doc_id = probs_by_pid.get(pid)
        if existing_doc_id is not None and str(existing_doc_id) in probs_by_id:
            doc_id = int(existing_doc_id)
            ex = probs_by_id[str(doc_id)]
            new_reused += 1
            new_af, af_changed = _plan_preview_attachment(doc_id, pid, render_info, ex.get('additional_file') or [])
            patch: dict = {}
            if str(ex.get('title') or '') != title:
                patch['title'] = title
            if str(ex.get('content') or '') != content_json:
                patch['content'] = content_json
            if _normalize_tags(ex.get('tag')) != tags:
                patch['tag'] = tags
            if int(ex.get('difficulty') or 0) != difficulty:
                patch['difficulty'] = difficulty
            if bool(ex.get('hidden', False)) is not False:
                patch['hidden'] = False
            if af_changed:
                patch['additional_file'] = new_af
            if patch:
                problem_updates.append({'docId': doc_id, 'pid': pid, 'source': 'new', 'set': patch})
        else:
            doc_id = next_doc_id
            next_doc_id += 1
            new_created += 1
            new_af, _ = _plan_preview_attachment(doc_id, pid, render_info, [])
            problem_inserts.append({
                'domainId': DOMAIN,
                'docType': 10,
                'docId': doc_id,
                'pid': pid,
                'owner': OWNER,
                'title': title,
                'content': content_json,
                'html': False,
                'nSubmit': 0,
                'nAccept': 0,
                'tag': tags,
                'data': [],
                'additional_file': new_af,
                'stats': {},
                'hidden': False,
                'config': '',
                'difficulty': difficulty,
                'sort': _sortable_pid(pid),
            })

        chapter_mounts[item['course']][item['chapter']].append((0, difficulty, pid, doc_id))

    # 2. Plan kept refined legacy problems (update title/content/tag/difficulty/hidden=false + preview.png)
    for item in sources['keep']:
        doc_id = int(item['docId'])
        ex = probs_by_id.get(str(doc_id)) or {}
        title = str(item['title']).strip()
        content_json = _wrap_zh_content(item['content'])
        tags = _normalize_tags(item.get('tag') or item.get('tags'))
        difficulty = int(item['difficulty'])
        render_info = item.get('_render')

        new_af, af_changed = _plan_preview_attachment(doc_id, f'doc-{doc_id}', render_info, ex.get('additional_file') or [])
        patch = {}
        if str(ex.get('title') or '') != title:
            patch['title'] = title
        if str(ex.get('content') or '') != content_json:
            patch['content'] = content_json
        if _normalize_tags(ex.get('tag')) != tags:
            patch['tag'] = tags
        if int(ex.get('difficulty') or 0) != difficulty:
            patch['difficulty'] = difficulty
        if bool(ex.get('hidden', False)) is not False:
            patch['hidden'] = False
        if af_changed:
            patch['additional_file'] = new_af
        if patch:
            problem_updates.append({'docId': doc_id, 'pid': ex.get('pid'), 'source': 'keep', 'set': patch})

        line_cnt = int(item.get('line_count') or 999)
        chapter_mounts[item['course']][item['chapter']].append((2, difficulty, f'{line_cnt:04d}-{doc_id:06d}', doc_id))

    # 3. Plan CIE 27 official exam problems (clean watermark + friendly title + 官方真题; KEEP original additional_file!)
    for item in sources['cie']:
        doc_id = int(item['docId'])
        ex = probs_by_id.get(str(doc_id)) or {}
        title = str(item['title']).strip()
        content_json = _wrap_zh_content(item['content'])
        tags = _normalize_tags(item.get('tag') or item.get('tags'))
        if '官方真题' not in tags:
            tags.append('官方真题')
        difficulty = int(item['difficulty'])

        patch = {}
        if str(ex.get('title') or '') != title:
            patch['title'] = title
        if str(ex.get('content') or '') != content_json:
            patch['content'] = content_json
        if _normalize_tags(ex.get('tag')) != tags:
            patch['tag'] = tags
        if int(ex.get('difficulty') or 0) != difficulty:
            patch['difficulty'] = difficulty
        if bool(ex.get('hidden', False)) is not False:
            patch['hidden'] = False
        if patch:
            problem_updates.append({'docId': doc_id, 'pid': ex.get('pid'), 'source': 'cie', 'set': patch})

        chapter_mounts[item['course']][item['chapter']].append((1, difficulty, f'{doc_id:06d}', doc_id))

    # 4. Plan archive_hidden (128 + demoted failed_keep_doc_ids): ONLY set hidden=true, NEVER delete!
    for item in sources['archive']:
        doc_id = int(item['docId'])
        ex = probs_by_id.get(str(doc_id))
        if ex is None or not bool(ex.get('hidden', False)):
            problem_archives.append({
                'docId': doc_id,
                'reason': str(item.get('reason') or 'archived'),
            })

    # 5. Plan 5 premium Turtle courses (reuse by fixed title if already present, else insert)
    existing_new_by_title: dict[str, dict] = {}
    old_turtle_courses: list[dict] = []
    protected_courses_count = 0

    for tr in trainings:
        if _is_old_turtle_course(tr):
            old_turtle_courses.append(tr)
        elif _is_new_turtle_course(tr):
            existing_new_by_title[str(tr['title'])] = tr
        else:
            protected_courses_count += 1

    course_inserts: list[dict] = []
    course_updates: list[dict] = []
    new_course_ids_in_order: list[str] = []
    course_report: list[dict] = []

    for spec in TURTLE_COURSE_SPECS:
        dag: list[dict] = []
        notes: dict[str, str] = {}
        ch_report: list[dict] = []
        total_course_pids: set[int] = set()

        for idx, ch_title in enumerate(spec.chapters, start=1):
            entries = sorted(chapter_mounts[spec.title].get(ch_title, []), key=lambda x: (x[0], x[1], x[2], x[3]))
            dedup_pids: list[int] = []
            seen_ch: set[int] = set()
            for _, _, _, did in entries:
                if did not in seen_ch:
                    seen_ch.add(did)
                    dedup_pids.append(did)
                    total_course_pids.add(did)
            dag.append({
                '_id': idx,
                'title': ch_title,
                'requireNids': [],
                'pids': dedup_pids,
            })
            notes[str(idx)] = f'本章共 {len(dedup_pids)} 道海龟绘图作品，支持分步运行与创意改造。'
            ch_report.append({'nid': idx, 'title': ch_title, 'count': len(dedup_pids)})

        target_dtoj = {
            'direction': spec.direction,
            'kind': '海龟绘图',
            'language': 'python',
            'pythonTask': 'turtle',
            'notes': notes,
        }
        target_content = f'Python 海龟绘图 L{spec.level} 精品课程 · {spec.title}'

        ex_course = existing_new_by_title.get(spec.title)
        if ex_course is None:
            cid = _new_object_id_hex()
            new_course_ids_in_order.append(cid)
            course_inserts.append({
                '_id': cid,
                'docId': cid,
                'domainId': DOMAIN,
                'docType': 40,
                'owner': OWNER,
                'title': spec.title,
                'content': target_content,
                'description': spec.description,
                'attend': 0,
                'pin': 0,
                'dag': dag,
                'dtoj': target_dtoj,
            })
            mode_str = 'insert'
        else:
            cid = _course_id_str(ex_course)
            new_course_ids_in_order.append(cid)
            changed = (
                (ex_course.get('dag') or []) != dag
                or (ex_course.get('dtoj') or {}) != target_dtoj
                or str(ex_course.get('description') or '') != spec.description
                or str(ex_course.get('content') or '') != target_content
            )
            if changed:
                course_updates.append({
                    '_id': cid,
                    'title': spec.title,
                    'content': target_content,
                    'description': spec.description,
                    'dag': dag,
                    'dtoj': target_dtoj,
                })
                mode_str = 'update'
            else:
                mode_str = 'unchanged'

        course_report.append({
            'level': spec.level,
            'title': spec.title,
            'direction': spec.direction,
            'kind': '海龟绘图',
            'pythonTask': 'turtle',
            'courseId': cid,
            'mode': mode_str,
            'chapterCount': len(dag),
            'problemCount': len(total_course_pids),
            'chapters': ch_report,
        })

    # 6. Plan deletion of 6 legacy Turtle course shells & orphaned docType:40 status cleanup
    course_deletes = [
        {'_id': _course_id_str(c), 'title': str(c.get('title') or '')}
        for c in old_turtle_courses
    ]
    old_turtle_ids = {d['_id'] for d in course_deletes}
    orphaned_status_ids = [
        cid for cid in sorted(old_turtle_ids)
        if status_by_cid.get(cid, 0) > 0 or not status_by_cid
    ]
    # In offline snapshot without statusCountByCourseId, only mark status cleanup when old courses are being deleted
    if not status_by_cid and not old_turtle_ids:
        orphaned_status_ids = []

    # 7. Sync domain.dtojTraining.order and domain.dtojTraining.pythonOrder
    new_order, order_changed = _sync_order_list(domain_dtoj.get('order') or [], old_turtle_ids, new_course_ids_in_order)
    new_python_order, python_order_changed = _sync_order_list(
        domain_dtoj.get('pythonOrder') or [], old_turtle_ids, new_course_ids_in_order
    )

    summary = {
        'manifestPresent': sources['manifest_present'],
        'newProblemsTotal': len(sources['new']),
        'newProblemsCreated': new_created,
        'newProblemsReused': new_reused,
        'keptLegacyProblems': len(sources['keep']),
        'demotedFailedKeepProblems': len(sources['demoted_keep']),
        'failedKeepDocIds': sources['failed_keep_doc_ids'],
        'cieCleanedProblems': len(sources['cie']),
        'archiveHiddenTotal': len(sources['archive']),
        'problemsToInsert': len(problem_inserts),
        'problemsToUpdate': len(problem_updates),
        'problemsToArchiveHidden': len(problem_archives),
        'attachmentsToUpload': len(attachment_uploads),
        'storageUpserts': len(storage_upserts),
        'coursesToInsert': len(course_inserts),
        'coursesToUpdate': len(course_updates),
        'coursesToDelete': len(course_deletes),
        'deletedOldCourses': [d['title'] for d in course_deletes],
        'orphanedStatus40CourseIdsToClean': len(orphaned_status_ids),
        'protectedCoursesUntouched': protected_courses_count,
        'orderChanged': order_changed,
        'pythonOrderChanged': python_order_changed,
        'totalMountedProblems': sum(c['problemCount'] for c in course_report),
        'courses': course_report,
    }

    plan = TurtleRefactorPlan(
        problem_inserts=problem_inserts,
        problem_updates=problem_updates,
        problem_archives=problem_archives,
        attachment_uploads=attachment_uploads,
        storage_upserts=storage_upserts,
        course_inserts=course_inserts,
        course_updates=course_updates,
        course_deletes=course_deletes,
        orphaned_status_ids_to_clean=orphaned_status_ids,
        new_order=new_order,
        new_python_order=new_python_order,
        order_changed=order_changed,
        python_order_changed=python_order_changed,
        summary=summary,
    )
    summary['totalChanged'] = plan.total_changed()
    return plan


def simulate_apply(raw_snapshot: dict, plan: TurtleRefactorPlan) -> dict:
    """Apply a TurtleRefactorPlan onto an in-memory copy of the snapshot for idempotency testing."""
    post = _normalize_snapshot(raw_snapshot)
    probs = post['problemsByDocId']
    by_pid = post['problemsByPid']
    storage_map = post['storageByPath']

    for ins in plan.problem_inserts:
        did = int(ins['docId'])
        probs[str(did)] = copy.deepcopy(ins)
        if ins.get('pid'):
            by_pid[str(ins['pid'])] = did
        if did > int(post.get('maxDocId') or 0):
            post['maxDocId'] = did

    for upd in plan.problem_updates:
        did = str(upd['docId'])
        doc = probs.setdefault(did, {'docId': int(did)})
        for k, v in upd['set'].items():
            doc[k] = copy.deepcopy(v)

    for arch in plan.problem_archives:
        did = str(arch['docId'])
        doc = probs.setdefault(did, {'docId': int(did)})
        doc['hidden'] = True

    for st in plan.storage_upserts:
        st_copy = copy.deepcopy(st)
        st_copy['autoDelete'] = None
        storage_map[st['path']] = st_copy

    delete_ids = {d['_id'] for d in plan.course_deletes}
    post['trainings'] = [t for t in post['trainings'] if _course_id_str(t) not in delete_ids]

    by_cid = {_course_id_str(t): t for t in post['trainings']}
    for ins in plan.course_inserts:
        post['trainings'].append(copy.deepcopy(ins))
        by_cid[ins['_id']] = post['trainings'][-1]

    for upd in plan.course_updates:
        target = by_cid.get(upd['_id'])
        if target is not None:
            target['content'] = upd['content']
            target['description'] = upd['description']
            target['dag'] = copy.deepcopy(upd['dag'])
            target['dtoj'] = copy.deepcopy(upd['dtoj'])

    for cid in plan.orphaned_status_ids_to_clean:
        post['statusCountByCourseId'].pop(cid, None)

    if plan.order_changed:
        post['domainDtojTraining']['order'] = list(plan.new_order)
    if plan.python_order_changed:
        post['domainDtojTraining']['pythonOrder'] = list(plan.new_python_order)

    return post


def verify_idempotent(raw_snapshot: dict, sources: dict, first_plan: TurtleRefactorPlan) -> dict:
    post_snapshot = simulate_apply(raw_snapshot, first_plan)
    second_plan = build_refactor_plan(post_snapshot, sources)
    changed = second_plan.total_changed()
    return {
        'passed': changed == 0,
        'changed': changed,
        'secondPassProblemsInserted': len(second_plan.problem_inserts),
        'secondPassProblemsUpdated': len(second_plan.problem_updates),
        'secondPassProblemsArchived': len(second_plan.problem_archives),
        'secondPassAttachmentsUploaded': len(second_plan.attachment_uploads),
        'secondPassStorageUpserts': len(second_plan.storage_upserts),
        'secondPassCoursesInserted': len(second_plan.course_inserts),
        'secondPassCoursesUpdated': len(second_plan.course_updates),
        'secondPassCoursesDeleted': len(second_plan.course_deletes),
        'secondPassOrphanedStatus': len(second_plan.orphaned_status_ids_to_clean),
        'secondPassOrderChanged': second_plan.order_changed,
        'secondPassPythonOrderChanged': second_plan.python_order_changed,
    }


FETCH_SNAPSHOT_JS = r"""
const asciiJson = obj => JSON.stringify(obj).replace(/[^\x00-\x7f]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
const domainDoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1}) || {};
const trainings = db.document.find(
  {domainId: 'system', docType: 40},
  {_id: 1, docId: 1, domainId: 1, title: 1, content: 1, description: 1, owner: 1, attend: 1, pin: 1, dag: 1, dtoj: 1}
).toArray().map(t => Object.assign({}, t, {_id: String(t._id), docId: String(t.docId || t._id)}));

const targetDocIds = new Set(__TARGET_DOC_IDS__);
const targetPids = new Set(__TARGET_PIDS__);

const maxDoc = db.document.find({domainId: 'system', docType: 10}, {docId: 1}).sort({docId: -1}).limit(1).toArray();
const maxDocId = maxDoc.length ? Number(maxDoc[0].docId) : 0;

const problemsByDocId = {};
const problemsByPid = {};
db.document.find(
  {
    domainId: 'system',
    docType: 10,
    $or: [
      {docId: {$in: Array.from(targetDocIds)}},
      {pid: {$in: Array.from(targetPids)}},
    ]
  },
  {docId: 1, pid: 1, title: 1, content: 1, tag: 1, difficulty: 1, hidden: 1, additional_file: 1, config: 1}
).forEach(p => {
  const did = Number(p.docId);
  problemsByDocId[String(did)] = {
    docId: did,
    pid: p.pid || null,
    title: p.title || '',
    content: p.content || '',
    tag: Array.isArray(p.tag) ? p.tag.map(String) : [],
    difficulty: (p.difficulty !== undefined && p.difficulty !== null) ? Number(p.difficulty) : 0,
    hidden: Boolean(p.hidden),
    additional_file: Array.isArray(p.additional_file) ? p.additional_file : [],
  };
  if (p.pid) problemsByPid[String(p.pid)] = did;
});

const storageByPath = {};
db.storage.find(
  {path: /^problem\/system\/\d+\/additional_file\/preview\.png$/, autoDelete: null},
  {_id: 1, path: 1, size: 1, etag: 1, autoDelete: 1}
).forEach(s => {
  storageByPath[s.path] = {
    _id: s._id,
    path: s.path,
    size: Number(s.size || 0),
    etag: s.etag || '',
    autoDelete: s.autoDelete || null,
  };
});

const statusAgg = db['document.status'].aggregate([
  {$match: {docType: 40}},
  {$group: {_id: '$docId', count: {$sum: 1}}}
]).toArray();
const statusCountByCourseId = {};
for (const r of statusAgg) statusCountByCourseId[String(r._id)] = r.count;

print('__TURTLE_SNAP__' + asciiJson({
  domainDtojTraining: domainDoc.dtojTraining || {},
  trainings,
  problemsByDocId,
  problemsByPid,
  storageByPath,
  maxDocId,
  statusCountByCourseId,
}));
"""


APPLY_PAYLOAD_JS = r"""
(function () {
const asciiJson = obj => JSON.stringify(obj).replace(/[^\x00-\x7f]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
const payload = __PAYLOAD__;
const allowedNewCourseTitles = new Set(payload.allowedNewCourseTitles || []);
const allowedDeleteCourseTitles = new Set(payload.allowedDeleteCourseTitles || []);

function hydrateAdditionalFiles(afList) {
  return (afList || []).map(item => Object.assign({}, item, {
    lastModified: item.lastModified ? new Date(item.lastModified) : new Date(),
  }));
}

// Allocate live non-colliding docIds right before insert (guards against concurrent problem imports)
const liveMaxArr = db.document.find({domainId: 'system', docType: 10}, {docId: 1}).sort({docId: -1}).limit(1).toArray();
let liveNextDocId = ((liveMaxArr[0] && Number(liveMaxArr[0].docId)) || 0) + 1;
const docIdRemap = {};

let problemsInserted = 0;
for (const ins of (payload.problemInserts || [])) {
  if (!ins.pid || !String(ins.pid).startsWith('TURTLE-L')) {
    throw new Error('Safety guard: refusing to insert problem without TURTLE-L* pid: ' + ins.pid);
  }
  const existing = db.document.findOne({domainId: 'system', docType: 10, pid: ins.pid});
  if (existing) {
    throw new Error('Problem pid already exists before insert: ' + ins.pid);
  }
  const plannedDocId = Number(ins.docId);
  let targetDocId = plannedDocId;
  if (targetDocId < liveNextDocId || db.document.findOne({domainId: 'system', docType: 10, docId: targetDocId})) {
    while (db.document.findOne({domainId: 'system', docType: 10, docId: liveNextDocId})) {
      liveNextDocId += 1;
    }
    targetDocId = liveNextDocId;
    liveNextDocId += 1;
  } else {
    liveNextDocId = Math.max(liveNextDocId, targetDocId + 1);
  }
  if (targetDocId !== plannedDocId) {
    docIdRemap[String(plannedDocId)] = targetDocId;
  }
  const doc = Object.assign({}, ins, {
    domainId: 'system',
    docType: 10,
    docId: targetDocId,
    additional_file: hydrateAdditionalFiles(ins.additional_file),
  });
  db.document.insertOne(doc);
  problemsInserted += 1;
}

function remapDag(dag) {
  return (dag || []).map(node => Object.assign({}, node, {
    pids: (node.pids || []).map(p => {
      const mapped = docIdRemap[String(p)];
      return mapped !== undefined ? mapped : Number(p);
    }),
  }));
}

let problemsUpdated = 0;
for (const upd of (payload.problemUpdates || [])) {
  const setObj = Object.assign({}, upd.set);
  if (setObj.additional_file) {
    setObj.additional_file = hydrateAdditionalFiles(setObj.additional_file);
  }
  const r = db.document.updateOne(
    {domainId: 'system', docType: 10, docId: Number(upd.docId)},
    {$set: setObj}
  );
  problemsUpdated += r.modifiedCount || 0;
}

let problemsArchived = 0;
if ((payload.problemArchives || []).length) {
  const ops = payload.problemArchives.map(a => ({
    updateOne: {
      filter: {domainId: 'system', docType: 10, docId: Number(a.docId)},
      update: {$set: {hidden: true}},
    }
  }));
  const r = db.document.bulkWrite(ops, {ordered: false});
  problemsArchived = r.modifiedCount || 0;
}

let storageUpserted = 0;
for (const st of (payload.storageUpserts || [])) {
  let stPath = String(st.path || '');
  const m = stPath.match(/^problem\/system\/(\d+)\/additional_file\/(.+)$/);
  if (m && docIdRemap[m[1]] !== undefined) {
    stPath = 'problem/system/' + docIdRemap[m[1]] + '/additional_file/' + m[2];
  }
  // Soft-expire any prior active storage record for the same path with a different _id
  const expireAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  db.storage.updateMany(
    {path: stPath, autoDelete: null, _id: {$ne: st._id}},
    {$set: {autoDelete: expireAt}}
  );
  db.storage.replaceOne(
    {_id: st._id},
    {
      _id: st._id,
      meta: st.meta,
      path: stPath,
      size: Number(st.size),
      etag: st.etag,
      lastModified: new Date(st.lastModified),
      owner: Number(st.owner || 3),
    },
    {upsert: true}
  );
  storageUpserted += 1;
}

let coursesInserted = 0;
for (const ins of (payload.courseInserts || [])) {
  if (!allowedNewCourseTitles.has(ins.title) || !ins.dtoj || ins.dtoj.language !== 'python' || ins.dtoj.pythonTask !== 'turtle') {
    throw new Error('Safety guard: refusing to insert non-Turtle course: ' + ins.title);
  }
  const oid = new ObjectId(ins._id);
  const doc = Object.assign({}, ins, {_id: oid, docId: oid, domainId: 'system', docType: 40, dag: remapDag(ins.dag)});
  db.document.insertOne(doc);
  coursesInserted += 1;
}

let coursesUpdated = 0;
for (const upd of (payload.courseUpdates || [])) {
  if (!allowedNewCourseTitles.has(upd.title) || !upd.dtoj || upd.dtoj.language !== 'python' || upd.dtoj.pythonTask !== 'turtle') {
    throw new Error('Safety guard: refusing to update non-Turtle course: ' + upd.title);
  }
  const oid = new ObjectId(upd._id);
  const r = db.document.updateOne(
    {_id: oid, domainId: 'system', docType: 40, 'dtoj.language': 'python', title: upd.title},
    {$set: {content: upd.content, description: upd.description, dag: remapDag(upd.dag), dtoj: upd.dtoj}}
  );
  coursesUpdated += r.modifiedCount || 0;
}

let coursesDeleted = 0;
if ((payload.courseDeletes || []).length) {
  const oids = payload.courseDeletes.map(d => new ObjectId(d._id));
  const r = db.document.deleteMany({
    _id: {$in: oids},
    domainId: 'system',
    docType: 40,
    'dtoj.language': 'python',
    'dtoj.kind': '海龟绘图',
    title: {$in: Array.from(allowedDeleteCourseTitles)},
  });
  coursesDeleted = r.deletedCount || 0;
}

let statusCleaned = 0;
if ((payload.orphanedStatusIds || []).length) {
  const oids = payload.orphanedStatusIds.map(id => new ObjectId(id));
  // CRITICAL: docType: 40 ONLY! Never touch docType: 10 student records.
  const r = db['document.status'].deleteMany({docType: 40, docId: {$in: oids}});
  statusCleaned = r.deletedCount || 0;
}

let orderUpdated = false;
if (payload.orderChanged || payload.pythonOrderChanged) {
  const ddoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1}) || {};
  const saved = Object.assign({}, ddoc.dtojTraining || {});
  if (payload.orderChanged) saved.order = payload.newOrder;
  if (payload.pythonOrderChanged) saved.pythonOrder = payload.newPythonOrder;
  db.domain.updateOne({_id: 'system'}, {$set: {dtojTraining: saved}});
  orderUpdated = true;
}

print('__TURTLE_APPLY__' + asciiJson({
  problemsInserted,
  problemsUpdated,
  problemsArchived,
  storageUpserted,
  coursesInserted,
  coursesUpdated,
  coursesDeleted,
  statusCleaned,
  orderUpdated,
  remappedCount: Object.keys(docIdRemap).length,
}));
})();
"""


def _parse_env_block(env_path: str, block_index: int) -> tuple[str, str, str, str, str]:
    text = open(env_path, encoding='utf-8').read()
    blocks = [b.strip() for b in re.split(r'\n\s*\n', text.strip()) if b.strip()]
    if block_index >= len(blocks):
        raise ValueError(f'Env file {env_path} has only {len(blocks)} blocks, requested block {block_index}')
    lines = [l.strip() for l in blocks[block_index].splitlines() if l.strip()]
    host, port = lines[0], lines[1]
    user, user_pw = re.split(r'[:=\s]+', lines[2], maxsplit=1)
    _, root_pw = re.split(r'[:=\s]+', lines[3], maxsplit=1)
    return host, port, user, user_pw.strip(), root_pw.strip()


def _run_local_mongosh(js: str, container: str = 'oj-mongo', db: str = 'hydro') -> str:
    env = os.environ.copy()
    env['PATH'] = '/opt/homebrew/bin:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin:' + env.get('PATH', '')
    proc = subprocess.run(
        ['docker', 'exec', '-i', container, 'mongosh', '--quiet', db],
        input=js, text=True, capture_output=True, env=env,
    )
    if proc.returncode != 0:
        raise RuntimeError(f'Local mongosh failed (rc={proc.returncode}):\n{proc.stderr or proc.stdout}')
    return proc.stdout


def _run_remote_mongosh(js: str, env_path: str) -> str:
    import pexpect  # noqa: PLC0415

    host, port, user, user_pw, root_pw = _parse_env_block(env_path, 0)
    tag = secrets.token_hex(6)
    remote_js = f'/tmp/hydro_turtle_refactor_{tag}.js'

    with tempfile.NamedTemporaryFile('w', suffix='.js', encoding='utf-8', delete=False) as tf:
        tf.write(js)
        local_js = tf.name
    try:
        scp = pexpect.spawn(
            f'scp -o StrictHostKeyChecking=no -P {port} {local_js} {user}@{host}:{remote_js}',
            encoding='utf-8', timeout=300,
        )
        idx = scp.expect([r'[Pp]assword:', pexpect.EOF, pexpect.TIMEOUT])
        if idx == 0:
            scp.sendline(user_pw)
            scp.expect(pexpect.EOF)
        scp.close()
        if scp.exitstatus != 0:
            raise RuntimeError('scp upload to judge host failed')
    finally:
        os.remove(local_js)

    child = pexpect.spawn(
        f'ssh -o StrictHostKeyChecking=no -p {port} {user}@{host}',
        encoding='utf-8', codec_errors='replace', timeout=600,
    )
    idx = child.expect([r'[Pp]assword:', r'\$ ', r'# ', pexpect.EOF, pexpect.TIMEOUT])
    if idx == 0:
        child.sendline(user_pw)
        child.expect([r'\$ ', r'# '])
    elif idx not in (1, 2):
        raise RuntimeError('SSH login to judge host failed')
    child.sendline('su - root')
    idx = child.expect([r'[Pp]assword:', r'密码：', r'# '])
    if idx in (0, 1):
        child.sendline(root_pw)
        child.expect(r'# ')

    marker = '__END_TURTLE_REFACTOR_88421__'
    child.sendline(
        'export DOCKER_HOST=unix:///data/oj-docker/docker.sock; '
        f'docker exec -i oj-mongo mongosh --quiet hydro < {remote_js}; rc=$?; rm -f {remote_js}; echo "{marker}:$rc"'
    )
    child.expect(rf'{marker}:(\d+)')
    rc = int(child.match.group(1))
    output = child.before
    child.sendline('exit')
    child.sendline('exit')
    child.close()
    if rc != 0:
        raise RuntimeError(f'Remote mongosh failed (rc={rc})')
    return output


def _upload_attachments_remote(uploads: list[dict], env_path: str) -> int:
    """Pack preview.png files into one tarball and extract to cloud host `/opt/oj/file/hydro/`."""
    if not uploads:
        return 0
    import pexpect  # noqa: PLC0415

    host, port, user, user_pw, root_pw = _parse_env_block(env_path, 1)
    tag = secrets.token_hex(6)
    remote_tar = f'/tmp/turtle_previews_{tag}.tar.gz'

    with tempfile.NamedTemporaryFile(suffix='.tar.gz', delete=False) as tf:
        local_tar = tf.name
    try:
        with tarfile.open(local_tar, 'w:gz') as tar:
            for item in uploads:
                src = item['localPath']
                if not os.path.exists(src):
                    raise FileNotFoundError(f'Attachment source PNG missing: {src}')
                tar.add(src, arcname=item['storageId'])

        scp = pexpect.spawn(
            f'scp -o StrictHostKeyChecking=no -P {port} {local_tar} {user}@{host}:{remote_tar}',
            encoding='utf-8', timeout=300,
        )
        idx = scp.expect([r'[Pp]assword:', pexpect.EOF, pexpect.TIMEOUT])
        if idx == 0:
            scp.sendline(user_pw)
            scp.expect(pexpect.EOF)
        scp.close()
        if scp.exitstatus != 0:
            raise RuntimeError('scp upload of preview tarball to cloud host failed')
    finally:
        if os.path.exists(local_tar):
            os.remove(local_tar)

    child = pexpect.spawn(
        f'ssh -o StrictHostKeyChecking=no -p {port} {user}@{host}',
        encoding='utf-8', codec_errors='replace', timeout=300,
    )
    idx = child.expect([r'[Pp]assword:', r'\$ ', r'# ', pexpect.EOF, pexpect.TIMEOUT])
    if idx == 0:
        child.sendline(user_pw)
        child.expect([r'\$ ', r'# '])
    elif idx not in (1, 2):
        raise RuntimeError('SSH login to cloud host failed')
    child.sendline('su - root')
    idx = child.expect([r'[Pp]assword:', r'密码：', r'# '])
    if idx in (0, 1):
        child.sendline(root_pw)
        child.expect(r'# ')

    marker = '__END_TURTLE_UPLOAD_66391__'
    child.sendline(
        f'mkdir -p {CLOUD_STORAGE_DIR} && '
        f'tar -xzf {remote_tar} -C {CLOUD_STORAGE_DIR} && '
        f'chmod -R a+rX {CLOUD_STORAGE_DIR} && '
        f'rm -f {remote_tar}; rc=$?; echo "{marker}:$rc"'
    )
    child.expect(rf'{marker}:(\d+)')
    rc = int(child.match.group(1))
    child.sendline('exit')
    child.sendline('exit')
    child.close()
    if rc != 0:
        raise RuntimeError(f'Remote cloud storage extract failed (rc={rc})')
    return len(uploads)


def _upload_attachments_local(uploads: list[dict], local_storage_dir: str) -> int:
    if not uploads or not local_storage_dir:
        return 0
    for item in uploads:
        dst = os.path.join(local_storage_dir, item['storageId'])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(item['localPath'], dst)
    return len(uploads)


def _extract_marked_json(output: str, marker: str) -> dict:
    for line in output.splitlines():
        pos = line.find(marker)
        if pos >= 0:
            return json.loads(line[pos + len(marker):].strip())
    raise RuntimeError(f'Marker {marker} not found in mongosh output')


def print_summary(plan: TurtleRefactorPlan) -> None:
    s = plan.summary
    print('=== Python Turtle 5-Stage Course Refactor Plan Summary ===')
    print(f"Render manifest loaded       : {s['manifestPresent']} (demoted failed keep={s['demotedFailedKeepProblems']})")
    print(f"Problems (new / keep / cie)  : new={s['newProblemsTotal']} (create={s['newProblemsCreated']}, reuse={s['newProblemsReused']}) | keep={s['keptLegacyProblems']} | cie={s['cieCleanedProblems']}")
    print(f"Problems (insert/upd/archive): insert={s['problemsToInsert']}, update={s['problemsToUpdate']}, archiveHidden={s['problemsToArchiveHidden']} (ZERO hard-deletes)")
    print(f"Attachments (preview.png)    : upload={s['attachmentsToUpload']} -> {CLOUD_STORAGE_DIR}/<3hex>/<21hex>.png | db.storage upserts={s['storageUpserts']}")
    print(f"Courses (5 new / 6 old del)  : insert={s['coursesToInsert']}, update={s['coursesToUpdate']}, delete={s['coursesToDelete']}, orphanedStatus40={s['orphanedStatus40CourseIdsToClean']}")
    print(f"Protected courses untouched  : {s['protectedCoursesUntouched']} | orderChanged={s['orderChanged']} | pythonOrderChanged={s['pythonOrderChanged']}")
    print(f"Total mounted problems       : {s['totalMountedProblems']} across 5 courses / 19 chapters | totalChanged={s['totalChanged']}")
    print('--- 5 Premium Turtle Courses ---')
    for c in s['courses']:
        chs = ', '.join(f"{ch['title']}({ch['count']})" for ch in c['chapters'])
        print(f"  [L{c['level']}|{c['direction']}] {c['title']} ({c['mode']}, {c['problemCount']}题, {c['chapterCount']}章): {chs}")
    if 'idempotentCheck' in s:
        ic = s['idempotentCheck']
        print(
            f"Idempotency verification     : {'PASS' if ic['passed'] else 'FAIL'} "
            f"(2nd pass changed={ic['changed']}, pIns={ic['secondPassProblemsInserted']}, "
            f"pUpd={ic['secondPassProblemsUpdated']}, pArch={ic['secondPassProblemsArchived']}, "
            f"att={ic['secondPassAttachmentsUploaded']}, st={ic['secondPassStorageUpserts']}, "
            f"cIns={ic['secondPassCoursesInserted']}, cUpd={ic['secondPassCoursesUpdated']}, "
            f"cDel={ic['secondPassCoursesDeleted']})"
        )


def main() -> int:
    parser = argparse.ArgumentParser(description='Idempotent Python Turtle 5-stage course & problem-bank refactor script.')
    parser.add_argument('--dry-run', action='store_true', help='Preview plan without writing to DB or storage')
    parser.add_argument('--verify-idempotent', action='store_true', help='Simulate post-apply state and assert 2nd pass changed=0')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--snapshot-json', default='', help='Offline simulation using snapshot JSON')
    mode.add_argument('--local', action='store_true', help='Target local Docker oj-mongo')
    mode.add_argument('--remote', action='store_true', help='Target remote judge oj-mongo + cloud storage')
    parser.add_argument('--data-dir', default=DEFAULT_DATA_DIR, help='Path to scratch/turtle_redesign data directory')
    parser.add_argument('--env-file', default=DEFAULT_ENV_FILE, help='Credentials file for --remote')
    parser.add_argument('--container', default='oj-mongo', help='Local Mongo container name')
    parser.add_argument('--db', default='hydro', help='Mongo database name')
    parser.add_argument('--local-storage-dir', default='', help='Optional local Hydro storage dir for --local apply')
    parser.add_argument('--backup-out', default='', help='Optional path for mandatory pre-apply full snapshot backup')
    parser.add_argument('--report-json', default='', help='Optional path to write plan summary JSON')
    parser.add_argument('--allow-missing-manifest', action='store_true', help='Allow running without render_manifest.json (preview only)')
    args = parser.parse_args()

    sources = load_redesign_sources(args.data_dir, allow_missing_manifest=args.allow_missing_manifest)

    if args.snapshot_json:
        with open(args.snapshot_json, encoding='utf-8') as f:
            raw_snapshot = json.load(f)
        plan = build_refactor_plan(raw_snapshot, sources)
        if args.verify_idempotent:
            ic = verify_idempotent(raw_snapshot, sources, plan)
            plan.summary['idempotentCheck'] = ic
            if not ic['passed']:
                print_summary(plan)
                raise RuntimeError(f'Idempotency verification FAILED: {ic}')
        print_summary(plan)
        if args.report_json:
            os.makedirs(os.path.dirname(os.path.abspath(args.report_json)), exist_ok=True)
            with open(args.report_json, 'w', encoding='utf-8') as f:
                json.dump(plan.summary, f, ensure_ascii=False, indent=2)
        print('[OFFLINE SIMULATION] Completed with zero database or file writes.')
        return 0

    target_doc_ids = sorted(
        {int(x['docId']) for x in sources['keep']}
        | {int(x['docId']) for x in sources['archive']}
        | {int(x['docId']) for x in sources['cie']}
    )
    target_pids = sorted(NEW_PROBLEM_PID_BY_SLUG.values())
    fetch_js = (
        FETCH_SNAPSHOT_JS
        .replace('__TARGET_DOC_IDS__', json.dumps(target_doc_ids))
        .replace('__TARGET_PIDS__', json.dumps(target_pids))
    )

    def run_js(js: str) -> str:
        if args.remote:
            return _run_remote_mongosh(js, args.env_file)
        return _run_local_mongosh(js, container=args.container, db=args.db)

    snap_out = run_js(fetch_js)
    snapshot = _extract_marked_json(snap_out, '__TURTLE_SNAP__')
    plan = build_refactor_plan(snapshot, sources)
    if args.verify_idempotent:
        ic = verify_idempotent(snapshot, sources, plan)
        plan.summary['idempotentCheck'] = ic
        if not ic['passed']:
            print_summary(plan)
            raise RuntimeError(f'Idempotency verification FAILED: {ic}')
    print_summary(plan)

    if args.report_json:
        os.makedirs(os.path.dirname(os.path.abspath(args.report_json)), exist_ok=True)
        with open(args.report_json, 'w', encoding='utf-8') as f:
            json.dump(plan.summary, f, ensure_ascii=False, indent=2)

    if args.dry_run:
        print('[DRY-RUN] No database or file writes performed.')
        return 0

    if not sources['manifest_present']:
        raise RuntimeError('Refusing live apply without rendered/render_manifest.json!')

    # Mandatory automatic pre-apply full snapshot backup before any live write
    ts = time.strftime('%Y%m%d_%H%M%S')
    backup_path = args.backup_out or os.path.join(
        tempfile.gettempdir(), f'hydro_turtle_refactor_backup_{ts}.json'
    )
    os.makedirs(os.path.dirname(os.path.abspath(backup_path)), exist_ok=True)
    with open(backup_path, 'w', encoding='utf-8') as f:
        json.dump(snapshot, f, ensure_ascii=False, indent=2)
    print(f'[BACKUP] Pre-apply full snapshot saved to {backup_path}')

    # Step 1: Upload preview.png attachments BEFORE updating MongoDB metadata
    if args.remote:
        uploaded = _upload_attachments_remote(plan.attachment_uploads, args.env_file)
        print(f'[UPLOAD] Uploaded {uploaded} preview.png files to cloud host {CLOUD_STORAGE_DIR}/')
    else:
        uploaded = _upload_attachments_local(plan.attachment_uploads, args.local_storage_dir)
        if uploaded:
            print(f'[UPLOAD] Copied {uploaded} preview.png files to {args.local_storage_dir}')

    # Step 2: Apply MongoDB updates on judge oj-mongo (or local oj-mongo)
    payload = {
        'allowedNewCourseTitles': sorted(NEW_TURTLE_COURSE_TITLES),
        'allowedDeleteCourseTitles': sorted(OLD_TURTLE_COURSE_TITLES),
        'problemInserts': plan.problem_inserts,
        'problemUpdates': plan.problem_updates,
        'problemArchives': plan.problem_archives,
        'storageUpserts': plan.storage_upserts,
        'courseInserts': plan.course_inserts,
        'courseUpdates': plan.course_updates,
        'courseDeletes': plan.course_deletes,
        'orphanedStatusIds': plan.orphaned_status_ids_to_clean,
        'newOrder': plan.new_order,
        'newPythonOrder': plan.new_python_order,
        'orderChanged': plan.order_changed,
        'pythonOrderChanged': plan.python_order_changed,
    }
    apply_js = APPLY_PAYLOAD_JS.replace('__PAYLOAD__', json.dumps(payload, ensure_ascii=False))
    apply_out = run_js(apply_js)
    res = _extract_marked_json(apply_out, '__TURTLE_APPLY__')
    print('=== Apply Result ===')
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
