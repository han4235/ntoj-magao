#!/usr/bin/env python3
"""Idempotent Python training course refactor, dual-routing, and difficulty/tag hygiene script.

Supports:
  - Offline simulation against `python_snapshot.json` (`--snapshot-json`)
  - Local `oj-mongo` (`--local`, dry-run or apply)
  - Remote judge `oj-mongo` (`--remote`, dry-run or apply)

Safety invariants enforced before any write:
  1. Never touches C++ or Scratch courses (`dtoj.language != 'python'`).
  2. Never alters course structure (`dag`) of protected Python courses:
     - 6 Turtle courses (`海龟绘图`)
     - 3 Situational teaching courses (`Python基础`: 斗转星移 / 数据极客 / 科技之光 2.0)
     - 4 Theory / Preliminary courses (`GESP理论专项`, `CIE 全国素养赛 Python 初赛训练`)
     - 7 Exam courses (`GESP等考`, `CIE等考`, `CIE 全国素养赛 Python 复赛训练`)
  3. Only merges the 4 legacy Python algorithm/syntax courses (`基础语法`, `进阶语法`,
     `GESP一级算法专项训练`, `GESP二级算法专项训练`) into on-demand `PYTHON_STAGE_COURSES`.
  4. Zero-drop invariant: 100% of unique `docId`s from the 4 legacy courses AND 100% of
     text-verifiable GESP/CIE 1~3 coding exam problems must appear in the new Python
     standard courses.
  5. Automatically writes a pre-apply JSON backup snapshot before any live write.
  6. Never touches `document.status` for `docType: 10` (only cleans orphaned `docType: 40`).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
from collections import Counter, defaultdict
from dataclasses import dataclass

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AI_SERVER_DIR = os.path.join(REPO_ROOT, 'services', 'ai-server')
if AI_SERVER_DIR not in sys.path:
    sys.path.insert(0, AI_SERVER_DIR)

from app.tag_taxonomy import (  # noqa: E402
    PYTHON_COURSE_BY_TITLE,
    PYTHON_STAGE_COURSES,
    route_python_course,
)

DOMAIN = 'system'
OWNER = 3

MERGEABLE_OLD_PYTHON_TITLES = {
    '基础语法',
    '进阶语法',
    'GESP一级算法专项训练',
    'GESP二级算法专项训练',
}

PROTECTED_TEACHING_TITLES = {
    'Python 基础编程：斗转星移',
    'Python 进阶应用：数据极客',
    'Python 项目实践：科技之光 2.0',
}

EXAM_DUAL_ROUTE_TITLES = {
    'GESP Python 一级考试训练',
    'GESP Python 二级考试训练',
    'GESP Python 三级考试训练',
    'CIE Python 一级考试训练',
    'CIE Python 二级考试训练',
    'CIE Python 三级考试训练',
    'CIE 全国素养赛 Python 复赛训练',
}

PYTHON_STANDARD_TITLES = {c.title for c in PYTHON_STAGE_COURSES}

# Deterministic fine-grained tag overrides for the 6 CIE 1~2 coding problems
# whose legacy descriptive tags (e.g. "整数运算", "日期计算") are not in standard taxonomy.
EXPLICIT_CODING_PRIMARY_TAG: dict[int, str] = {
    4660: '变量与算术运算',   # 时间转换 (整数运算, 整除与取余)
    4675: '基础条件判断',     # 买本子 (整数运算, 比较)
    4683: '变量与算术运算',   # 购买书籍 (整数除法, 取模运算)
    4689: '数位拆解',         # 三位整数各位数字之和与平均值 (整数运算, 取模与整除)
    4729: '变量与算术运算',   # 第四个五年计划的收官之年 (整数运算, 输出)
    4754: '日期与周期模拟',   # 日期计算器 (日期计算, 闰年)
}


def _diff_key(d) -> float | int:
    if isinstance(d, (int, float)) and not isinstance(d, bool) and math.isfinite(d) and d > 0:
        return d
    return 9999


def _new_object_id_hex() -> str:
    ts = int(time.time())
    return f'{ts:08x}' + secrets.token_hex(8)


def _course_doc_id(course: dict) -> str:
    did = course.get('docId')
    if did and str(did) != 'undefined':
        return str(did)
    return str(course['_id'])


def is_mergeable_python_course(course: dict) -> bool:
    if course.get('domainId') != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if dtoj.get('language') != 'python':
        return False
    if str(dtoj.get('kind') or '') != '算法训练':
        return False
    return str(course.get('title') or '') in MERGEABLE_OLD_PYTHON_TITLES


def is_python_standard_course(course: dict) -> bool:
    if course.get('domainId') != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if dtoj.get('language') != 'python':
        return False
    return str(course.get('title') or '') in PYTHON_STANDARD_TITLES


def is_protected_course(course: dict) -> bool:
    if is_mergeable_python_course(course) or is_python_standard_course(course):
        return False
    return True


def classify_problem_type(p: dict, course_kinds: set[str]) -> str:
    cfg = str(p.get('config') or '')
    tags = set(p.get('tag') or [])
    title = str(p.get('title') or '')
    if 'type: objective' in cfg or 'type:objective' in cfg:
        return 'objective'
    if any(t in tags for t in ('客观题', '理论', '理论专项', '单选题', '判断题', '理论试卷', '作业理论试卷')):
        return 'objective'
    if '海龟绘图' in course_kinds or 'turtle' in cfg.lower() or any('海龟' in t or 'turtle' in t.lower() for t in tags):
        return 'turtle'
    if 'Python基础' in course_kinds and any(t in PROTECTED_TEACHING_TITLES for t in (p.get('_courses') or [])):
        return 'teaching'
    if '理论' in title or '客观' in title or '选择题' in title or '初赛' in title:
        return 'objective'
    return 'coding'


def is_image_only_statement(p: dict) -> bool:
    summary = str(p.get('contentSummary') or '')
    return 'file://' in summary and len(summary) < 120


def suggest_difficulty(p: dict, ptype: str, course_titles: set[str]) -> int:
    tags = set(p.get('tag') or [])
    title = str(p.get('title') or '')
    joined = ' '.join(course_titles)

    if ptype == 'turtle':
        if '一级' in joined or '入门' in joined:
            return 1
        return 2
    if ptype == 'teaching':
        if '斗转星移' in joined:
            return 1
        if '数据极客' in joined:
            return 2
        return 3
    if ptype == 'objective':
        if '初赛' in joined or '素养赛' in joined:
            return 2
        if any(k in joined or k in title or k in tags for k in ('三级', '3级', 'Python三级')):
            return 2
        return 1
    if '复赛' in joined or '素养赛' in joined:
        m = re.search(r'(?:第\s*([1-6])\s*题|T([1-6])|编程题\s*([1-6]))', title)
        if m:
            idx = int(next(g for g in m.groups() if g))
            if idx <= 2:
                return 2
            if idx <= 4:
                return 3
            return 4
        return 3
    if any(k in joined or k in tags for k in ('三级', '3级', 'Python三级', 'GESP Python 3级')):
        return 2
    return 1


def classify_official_exam_key(tags: list[str]) -> str | None:
    """Match blueprint priority: GESP > CIE素养赛 > CIE等考 (only when 官方真题 is present)."""
    tag_set = set(tags or [])
    if '官方真题' not in tag_set:
        return None
    if any('GESP' in t.upper() for t in tag_set):
        return 'GESP'
    if any('素养赛' in t for t in tag_set):
        return 'CIE_CONTEST'
    if any('CIE' in t.upper() for t in tag_set):
        return 'CIE'
    return None


def _preserve_matching_notes(old_course: dict, new_dag: list[dict]) -> dict[str, str]:
    old_notes = ((old_course.get('dtoj') or {}).get('notes') or {})
    old_title_by_nid = {
        str(ch.get('_id')): str(ch.get('title') or '')
        for ch in (old_course.get('dag') or [])
    }
    note_by_title: dict[str, str] = {}
    for nid_str, note in old_notes.items():
        t = old_title_by_nid.get(str(nid_str))
        if t and isinstance(note, str) and note.strip():
            note_by_title[t] = note
    out: dict[str, str] = {}
    for ch in new_dag:
        t = ch['title']
        if t in note_by_title:
            out[str(ch['_id'])] = note_by_title[t]
    return out


@dataclass
class PythonRefactorPlan:
    problem_updates: list[dict]
    course_upserts: list[dict]
    course_deletes: list[dict]
    new_order: list[str]
    order_changed: bool
    orphaned_status_ids_to_clean: list[str]
    summary: dict


def build_python_refactor_plan(snapshot: dict) -> PythonRefactorPlan:
    trainings: list[dict] = snapshot['trainings']
    py_probs: dict[str, dict] = snapshot['pythonProblems']
    domain_dtoj: dict = snapshot.get('domainDtojTraining') or {}

    py_courses = [c for c in trainings if (c.get('dtoj') or {}).get('language') == 'python']
    mergeable_courses = [c for c in py_courses if is_mergeable_python_course(c)]
    existing_std_by_title = {
        str(c.get('title') or ''): c
        for c in py_courses
        if is_python_standard_course(c)
    }
    protected_courses = [c for c in trainings if is_protected_course(c)]
    protected_ids = {str(c['_id']) for c in protected_courses}

    pid_to_courses: dict[int, set[str]] = defaultdict(set)
    pid_to_kinds: dict[int, set[str]] = defaultdict(set)
    for c in py_courses:
        title = str(c.get('title') or '')
        kind = str((c.get('dtoj') or {}).get('kind') or '')
        for ch in (c.get('dag') or []):
            for raw_pid in (ch.get('pids') or []):
                pid = int(raw_pid)
                pid_to_courses[pid].add(title)
                pid_to_kinds[pid].add(kind)

    # 1. Collect legacy 4-course unique docIds AND existing Python standard course docIds (for idempotency)
    old_mergeable_pids: set[int] = set()
    for c in mergeable_courses:
        for ch in (c.get('dag') or []):
            for raw_pid in (ch.get('pids') or []):
                old_mergeable_pids.add(int(raw_pid))

    existing_std_pids: set[int] = set()
    for c in existing_std_by_title.values():
        for ch in (c.get('dag') or []):
            for raw_pid in (ch.get('pids') or []):
                existing_std_pids.add(int(raw_pid))

    # 2. Collect exam coding problems (for dual-routing + 官方真题 hygiene)
    exam_1to3_coding_pids: set[int] = set()
    exam_contest_coding_pids: set[int] = set()
    exam_mock_pids: set[int] = set()
    pending_ocr_pids: list[int] = []

    for c in py_courses:
        cname = str(c.get('title') or '')
        if cname not in EXAM_DUAL_ROUTE_TITLES:
            continue
        for ch in (c.get('dag') or []):
            ch_title = str(ch.get('title') or '')
            for raw_pid in (ch.get('pids') or []):
                did = int(raw_pid)
                p = py_probs.get(str(did))
                if not p:
                    continue
                p_view = {**p, '_courses': pid_to_courses.get(did, set())}
                ptype = classify_problem_type(p_view, pid_to_kinds.get(did, set()))
                if ptype != 'coding':
                    continue
                is_mock = ('模拟题' in str(p.get('title') or '') or '模拟卷' in str(p.get('title') or '') or '模拟题' in ch_title)
                if is_mock:
                    exam_mock_pids.add(did)
                if '素养赛' in cname:
                    exam_contest_coding_pids.add(did)
                else:
                    exam_1to3_coding_pids.add(did)

    # 3. Compute tag + difficulty updates for all Python problems
    problem_updates: list[dict] = []
    final_tags_by_id: dict[int, list[str]] = {}
    final_diff_by_id: dict[int, int] = {}
    diff_filled_count = 0
    official_added_count = 0
    primary_tag_added_count = 0

    for key, p in sorted(py_probs.items(), key=lambda kv: int(kv[0])):
        did = int(key)
        old_tags = list(p.get('tag') or [])
        new_tags = list(old_tags)
        old_diff = int(p.get('difficulty') or 0)
        new_diff = old_diff

        courses = pid_to_courses.get(did, set())
        kinds = pid_to_kinds.get(did, set())
        p_view = {**p, '_courses': courses}
        ptype = classify_problem_type(p_view, kinds)

        # 3a. Fill difficulty=0
        if old_diff == 0:
            new_diff = suggest_difficulty(p, ptype, courses)
            diff_filled_count += 1

        # 3b. Explicit primary tag fix for the 6 CIE 1~2 coding problems
        if did in EXPLICIT_CODING_PRIMARY_TAG:
            ptag = EXPLICIT_CODING_PRIMARY_TAG[did]
            if ptag not in new_tags:
                new_tags = [ptag] + new_tags
                primary_tag_added_count += 1

        # 3c. 官方真题 hygiene for exam coding problems
        if did in exam_1to3_coding_pids or (did in exam_contest_coding_pids and did not in exam_mock_pids):
            if '官方真题' not in new_tags:
                new_tags.append('官方真题')
                official_added_count += 1
        elif did in exam_mock_pids:
            if '官方真题' in new_tags:
                new_tags = [t for t in new_tags if t != '官方真题']

        final_tags_by_id[did] = new_tags
        final_diff_by_id[did] = new_diff

        if new_tags != old_tags or new_diff != old_diff:
            upd: dict = {'docId': did}
            if new_tags != old_tags:
                upd['tag'] = new_tags
            if new_diff != old_diff:
                upd['difficulty'] = new_diff
            problem_updates.append(upd)

    # 4. Route all eligible Python coding problems into PYTHON_STAGE_COURSES
    #    Eligible = old_mergeable_pids ∪ existing_std_pids ∪ exam_1to3_coding_pids ∪ (routable exam_contest_coding_pids)
    routed_buckets: dict[tuple[str, str], list[int]] = defaultdict(list)
    routed_pids_set: set[int] = set()
    unrouted_required: list[int] = []

    target_route_ids = sorted(old_mergeable_pids | existing_std_pids | exam_1to3_coding_pids | exam_contest_coding_pids)
    for did in target_route_ids:
        tags = final_tags_by_id.get(did) or []
        routed = route_python_course(tags)
        if not routed:
            p = py_probs.get(str(did)) or {}
            if did in exam_contest_coding_pids and is_image_only_statement(p):
                pending_ocr_pids.append(did)
                continue
            unrouted_required.append(did)
            continue
        course_title = routed['course']
        chapter_title = routed['chapter']
        if course_title not in PYTHON_COURSE_BY_TITLE or chapter_title not in PYTHON_COURSE_BY_TITLE[course_title].chapters:
            raise RuntimeError(f'Invalid Python route for docId={did}: ({course_title!r}, {chapter_title!r})')
        routed_buckets[(course_title, chapter_title)].append(did)
        routed_pids_set.add(did)

    if unrouted_required:
        raise RuntimeError(
            f'{len(unrouted_required)} required Python coding problems failed route_python_course: '
            f'{unrouted_required[:20]}'
        )

    # 5. Build on-demand Python standard courses (only non-empty chapters & courses)
    course_upserts: list[dict] = []
    stage_report: list[dict] = []
    std_course_ids_in_order: list[str] = []
    hotspot_totals = Counter()
    chapter_hotspots: list[dict] = []

    for spec in PYTHON_STAGE_COURSES:
        non_empty_chapters = []
        for ch_title in spec.chapters:
            pids = sorted(
                set(routed_buckets.get((spec.title, ch_title), [])),
                key=lambda d: (_diff_key(final_diff_by_id.get(d, 0)), d),
            )
            if not pids:
                continue
            non_empty_chapters.append((ch_title, pids))

        if not non_empty_chapters:
            continue

        existing = existing_std_by_title.get(spec.title)
        if existing:
            cid = str(existing['_id'])
            mode = 'update'
        else:
            cid = _new_object_id_hex()
            mode = 'insert'

        new_dag: list[dict] = []
        ch_report: list[dict] = []
        course_unique_pids: set[int] = set()
        for idx, (ch_title, pids) in enumerate(non_empty_chapters, 1):
            new_dag.append({
                '_id': idx,
                'title': ch_title,
                'requireNids': [],
                'pids': pids,
            })
            course_unique_pids.update(pids)
            hs = Counter()
            for pid in pids:
                ek = classify_official_exam_key(final_tags_by_id.get(pid, []))
                if ek:
                    hs[ek] += 1
                    hotspot_totals[ek] += 1
            if hs:
                chapter_hotspots.append({
                    'course': spec.title,
                    'chapter': ch_title,
                    'hotspots': dict(hs),
                })
            ch_report.append({
                'title': ch_title,
                'count': len(pids),
                'hotspots': dict(hs),
            })

        new_dtoj = {
            'language': 'python',
            'stage': spec.stage,
            'direction': spec.direction,
            'kind': spec.kind,
        }
        if existing:
            notes = _preserve_matching_notes(existing, new_dag)
            if notes:
                new_dtoj['notes'] = notes
            changed = (existing.get('dag') != new_dag) or (existing.get('dtoj') != new_dtoj)
        else:
            changed = True

        std_course_ids_in_order.append(cid)
        course_upserts.append({
            '_id': cid,
            'docId': cid,
            'domainId': DOMAIN,
            'owner': OWNER,
            'title': spec.title,
            'content': (existing or {}).get('content') or f'Python 阶段 {spec.stage} 标准训练：{spec.title}',
            'description': (existing or {}).get('description') or f'覆盖 {spec.title} 核心细粒度知识点（同章按难度升序）',
            'attend': int((existing or {}).get('attend') or 0),
            'pin': int((existing or {}).get('pin') or 0),
            'dag': new_dag,
            'dtoj': new_dtoj,
            'mode': mode,
            'changed': changed,
        })
        stage_report.append({
            'stage': spec.stage,
            'title': spec.title,
            'kind': spec.kind,
            'direction': spec.direction,
            'mode': mode,
            'problemCount': len(course_unique_pids),
            'chapterCount': len(ch_report),
            'chapters': ch_report,
        })

    # 6. Identify the 4 absorbed legacy courses to delete (triple-guarded)
    course_deletes: list[dict] = []
    for c in mergeable_courses:
        cid = str(c['_id'])
        if cid in protected_ids:
            raise RuntimeError(f'SAFETY VIOLATION: protected course {cid} queued for deletion!')
        dtoj = c.get('dtoj') or {}
        if dtoj.get('language') != 'python' or dtoj.get('kind') != '算法训练':
            raise RuntimeError(f'SAFETY VIOLATION: non-legacy-python course {cid} queued for deletion!')
        if str(c.get('title') or '') not in MERGEABLE_OLD_PYTHON_TITLES:
            raise RuntimeError(f'SAFETY VIOLATION: course title {c.get("title")!r} not in allowlist!')
        course_deletes.append({
            '_id': cid,
            'title': c.get('title'),
            'kind': dtoj.get('kind'),
        })

    delete_ids = {d['_id'] for d in course_deletes}
    if delete_ids & protected_ids:
        raise RuntimeError('SAFETY VIOLATION: intersection between delete_ids and protected_ids!')

    # 7. Zero-drop invariant checks
    new_std_pids: set[int] = set()
    for cu in course_upserts:
        for ch in cu['dag']:
            new_std_pids.update(int(p) for p in ch['pids'])

    dropped_legacy = sorted((old_mergeable_pids | existing_std_pids) - new_std_pids)
    dropped_exam_1to3 = sorted(exam_1to3_coding_pids - new_std_pids)
    if dropped_legacy:
        raise RuntimeError(f'ZERO-DROP FAILED (legacy 4 courses): {len(dropped_legacy)} missing: {dropped_legacy[:20]}')
    if dropped_exam_1to3:
        raise RuntimeError(f'ZERO-DROP FAILED (exam 1~3 coding): {len(dropped_exam_1to3)} missing: {dropped_exam_1to3[:20]}')

    # 8. Rebuild domain.dtojTraining.order cleanly (preserve C++/Scratch/protected order)
    existing_ids_after = (
        {_course_doc_id(c) for c in trainings if str(c['_id']) not in delete_ids}
        | set(std_course_ids_in_order)
    )
    old_order = list(domain_dtoj.get('order') or [])
    std_set = set(std_course_ids_in_order)
    preserved_order = [oid for oid in old_order if oid in existing_ids_after and oid not in std_set]
    # Append new Python standard courses cleanly after preserved order (or keep relative position if already present)
    new_order = preserved_order + std_course_ids_in_order
    order_changed = (new_order != old_order)

    # 9. Orphaned docType=40 status IDs to clean
    status_by_id = snapshot.get('statusRecordCountByCourseId') or {}
    orphaned_status_ids = sorted(cid for cid in status_by_id.keys() if cid not in existing_ids_after)

    summary = {
        'zeroDropVerified': True,
        'droppedLegacyCount': 0,
        'droppedExam1to3Count': 0,
        'oldMergeablePythonCourses': len(mergeable_courses),
        'oldMergeableUniquePids': len(old_mergeable_pids),
        'exam1to3CodingDualRouted': len(exam_1to3_coding_pids),
        'examContestCodingImageOnlyPendingOcr': len(pending_ocr_pids),
        'examMockExcludedFromOfficial': len(exam_mock_pids),
        'newStandardCoursesTotal': len(course_upserts),
        'newStandardCoursesCreated': sum(1 for c in course_upserts if c['mode'] == 'insert'),
        'newStandardCoursesReused': sum(1 for c in course_upserts if c['mode'] == 'update'),
        'newStandardUniquePids': len(new_std_pids),
        'absorbedOldCoursesToDelete': len(course_deletes),
        'protectedCoursesUntouched': len(protected_courses),
        'problemUpdatesTotal': len(problem_updates),
        'difficultyZeroFilled': diff_filled_count,
        'officialTagAdded': official_added_count,
        'primaryTagAdded': primary_tag_added_count,
        'hotspotTotals': dict(hotspot_totals),
        'hotspotChaptersCount': len(chapter_hotspots),
        'oldOrderCount': len(old_order),
        'newOrderCount': len(new_order),
        'orderChanged': order_changed,
        'orphanedStatusCourseIdsToClean': len(orphaned_status_ids),
        'stageReport': stage_report,
        'deletedCourses': course_deletes,
        'pendingOcrDocIds': pending_ocr_pids,
    }
    return PythonRefactorPlan(
        problem_updates=problem_updates,
        course_upserts=course_upserts,
        course_deletes=course_deletes,
        new_order=new_order,
        order_changed=order_changed,
        orphaned_status_ids_to_clean=orphaned_status_ids,
        summary=summary,
    )


FETCH_SNAPSHOT_JS = r"""
function asciiJson(o) {
  return JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
}
function summarizeContent(content) {
  if (!content) return '';
  let text = typeof content === 'string' ? content : (content.zh || content.en || JSON.stringify(content));
  return String(text).replace(/\s+/g, ' ').slice(0, 500);
}
const domainDoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1});
const trainings = db.document.find(
  {domainId: 'system', docType: 40},
  {_id: 1, docId: 1, domainId: 1, title: 1, content: 1, description: 1, owner: 1, attend: 1, pin: 1, dag: 1, dtoj: 1}
).toArray().map(c => Object.assign({}, c, {_id: String(c._id), docId: String(c.docId || c._id)}));

const pyCoursePids = new Set();
for (const c of trainings) {
  if ((c.dtoj && c.dtoj.language) !== 'python') continue;
  for (const ch of (c.dag || [])) {
    for (const p of (ch.pids || [])) pyCoursePids.add(Number(p));
  }
}

const pyTagRe = /python|海龟|turtle|pygame|tkinter/i;
const pythonProblems = {};
db.document.find(
  {domainId: 'system', docType: 10},
  {docId: 1, pid: 1, title: 1, tag: 1, difficulty: 1, config: 1, content: 1}
).forEach(p => {
  const did = Number(p.docId);
  const tags = Array.isArray(p.tag) ? p.tag.map(String) : [];
  const isInPy = pyCoursePids.has(did);
  if (isInPy || tags.some(t => pyTagRe.test(t))) {
    pythonProblems[String(did)] = {
      docId: did,
      pid: p.pid || null,
      title: p.title || '',
      tag: tags,
      difficulty: (p.difficulty !== undefined && p.difficulty !== null) ? p.difficulty : 0,
      config: typeof p.config === 'string' ? p.config.slice(0, 1200) : (p.config || ''),
      contentSummary: summarizeContent(p.content),
      inPyCourse: isInPy,
    };
  }
});

const statusAgg = db['document.status'].aggregate([
  {$match: {docType: 40}},
  {$group: {_id: '$docId', count: {$sum: 1}}}
]).toArray();
const statusById = {};
for (const r of statusAgg) statusById[String(r._id)] = r.count;

print('__PY_REFACTOR_SNAP__' + asciiJson({
  domainDtojTraining: domainDoc ? domainDoc.dtojTraining : {},
  trainings,
  pythonProblems,
  statusRecordCountByCourseId: statusById,
}));
"""

APPLY_PAYLOAD_JS = r"""
function asciiJson(o) {
  return JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
}
const payload = __PAYLOAD__;
let problemsUpdated = 0;
if (payload.problemUpdates.length) {
  const ops = payload.problemUpdates.map(u => {
    const setObj = {};
    if (u.tag !== undefined) setObj.tag = u.tag;
    if (u.difficulty !== undefined) setObj.difficulty = u.difficulty;
    return {
      updateOne: {
        filter: {domainId: 'system', docType: 10, docId: u.docId},
        update: {$set: setObj},
      }
    };
  });
  const res = db.document.bulkWrite(ops, {ordered: false});
  problemsUpdated = res.modifiedCount || 0;
}

let coursesUpdated = 0;
let coursesInserted = 0;
for (const c of payload.courseUpserts) {
  if (!c.changed) continue;
  const oid = new ObjectId(c._id);
  if (c.mode === 'update') {
    const r = db.document.updateOne(
      {_id: oid, docType: 40, 'dtoj.language': 'python'},
      {$set: {dag: c.dag, dtoj: c.dtoj}}
    );
    coursesUpdated += r.modifiedCount || 0;
  } else if (c.mode === 'insert') {
    db.document.insertOne({
      _id: oid,
      docId: oid,
      domainId: c.domainId,
      docType: 40,
      owner: c.owner,
      title: c.title,
      content: c.content,
      description: c.description,
      attend: c.attend,
      pin: c.pin,
      dag: c.dag,
      dtoj: c.dtoj,
    });
    coursesInserted += 1;
  }
}

let coursesDeleted = 0;
if (payload.deleteIds.length) {
  const oids = payload.deleteIds.map(id => new ObjectId(id));
  const r = db.document.deleteMany({
    _id: {$in: oids},
    domainId: 'system',
    docType: 40,
    'dtoj.language': 'python',
    'dtoj.kind': '算法训练',
    title: {$in: ['基础语法', '进阶语法', 'GESP一级算法专项训练', 'GESP二级算法专项训练']},
  });
  coursesDeleted = r.deletedCount || 0;
}

let statusCleaned = 0;
if (payload.orphanedStatusIds.length) {
  const oids = payload.orphanedStatusIds.map(id => new ObjectId(id));
  // CRITICAL: docType: 40 ONLY! Never touch docType: 10 student records.
  const r = db['document.status'].deleteMany({docType: 40, docId: {$in: oids}});
  statusCleaned = r.deletedCount || 0;
}

let orderUpdated = false;
if (payload.orderChanged) {
  const ddoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1}) || {};
  const saved = ddoc.dtojTraining || {};
  db.domain.updateOne(
    {_id: 'system'},
    {$set: {dtojTraining: Object.assign({}, saved, {order: payload.newOrder})}}
  );
  orderUpdated = true;
}

print('__PY_APPLY_RES__' + asciiJson({
  problemsUpdated,
  coursesUpdated,
  coursesInserted,
  coursesDeleted,
  statusCleaned,
  orderUpdated,
}));
"""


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


def _parse_env_block(env_path: str) -> tuple[str, str, str, str, str]:
    text = open(env_path, encoding='utf-8').read()
    blocks = [b.strip() for b in re.split(r'\n\s*\n', text.strip()) if b.strip()]
    lines = [l.strip() for l in blocks[0].splitlines() if l.strip()]
    host, port = lines[0], lines[1]
    user, user_pw = re.split(r'[:=\s]+', lines[2], maxsplit=1)
    _, root_pw = re.split(r'[:=\s]+', lines[3], maxsplit=1)
    return host, port, user, user_pw.strip(), root_pw.strip()


def _run_remote_mongosh(js: str, env_path: str) -> str:
    import pexpect  # noqa: PLC0415

    host, port, user, user_pw, root_pw = _parse_env_block(env_path)
    tag = secrets.token_hex(6)
    remote_js = f'/tmp/hydro_py_refactor_{tag}.js'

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
            raise RuntimeError('scp upload failed')
    finally:
        os.remove(local_js)

    cmd = f'ssh -o StrictHostKeyChecking=no -p {port} {user}@{host}'
    child = pexpect.spawn(cmd, encoding='utf-8', codec_errors='replace', timeout=600)
    idx = child.expect([r'[Pp]assword:', r'\$ ', r'# ', pexpect.EOF, pexpect.TIMEOUT])
    if idx == 0:
        child.sendline(user_pw)
        child.expect([r'\$ ', r'# '])
    elif idx not in (1, 2):
        raise RuntimeError('SSH login failed')
    child.sendline('su - root')
    idx = child.expect([r'[Pp]assword:', r'密码：', r'# '])
    if idx in (0, 1):
        child.sendline(root_pw)
        child.expect(r'# ')

    marker = '__END_PY_REFACTOR_55192__'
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


def _extract_marked_json(output: str, marker: str) -> dict:
    for line in output.splitlines():
        pos = line.find(marker)
        if pos >= 0:
            return json.loads(line[pos + len(marker):].strip())
    raise RuntimeError(f'Marker {marker} not found in mongosh output')


def print_summary(plan: PythonRefactorPlan) -> None:
    s = plan.summary
    print('=== Python M1 Course Refactor Plan Summary ===')
    print(f"Zero-drop check              : {'PASS' if s['zeroDropVerified'] else 'FAIL'} (droppedLegacy={s['droppedLegacyCount']}, droppedExam1to3={s['droppedExam1to3Count']})")
    print(f"Old mergeable courses        : {s['oldMergeablePythonCourses']} ({s['oldMergeableUniquePids']} unique pids) -> delete={s['absorbedOldCoursesToDelete']}")
    print(f"Exam 1~3 coding dual-routed  : {s['exam1to3CodingDualRouted']} | CIE contest img-only pending OCR: {s['examContestCodingImageOnlyPendingOcr']} (mock excluded: {s['examMockExcludedFromOfficial']})")
    print(f"New Python standard courses  : {s['newStandardCoursesTotal']} (created={s['newStandardCoursesCreated']}, reused={s['newStandardCoursesReused']}, uniquePids={s['newStandardUniquePids']})")
    print(f"Protected courses untouched  : {s['protectedCoursesUntouched']}")
    print(f"Problem updates              : {s['problemUpdatesTotal']} (diff0Filled={s['difficultyZeroFilled']}, officialAdded={s['officialTagAdded']}, primaryTagAdded={s['primaryTagAdded']})")
    print(f"Hotspot official counts      : {s['hotspotTotals']} across {s['hotspotChaptersCount']} chapters")
    print(f"dtojTraining.order           : {s['oldOrderCount']} -> {s['newOrderCount']} (changed={s['orderChanged']}) | orphanedStatus40={s['orphanedStatusCourseIdsToClean']}")
    print('--- On-Demand Python Standard Courses ---')
    for c in s['stageReport']:
        chs = ', '.join(f"{ch['title']}({ch['count']})" for ch in c['chapters'])
        print(f"  [S{c['stage']}] {c['title']} ({c['mode']}, {c['problemCount']}题, {c['chapterCount']}章): {chs}")


def main() -> int:
    parser = argparse.ArgumentParser(description='Refactor Python training courses & hygiene tags/difficulties.')
    parser.add_argument('--dry-run', action='store_true', help='Preview plan and verify invariants without writing')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--snapshot-json', default='', help='Offline simulation using python_snapshot.json')
    mode.add_argument('--local', action='store_true', help='Target local Docker oj-mongo')
    mode.add_argument('--remote', action='store_true', help='Target remote judge oj-mongo via --env-file')
    parser.add_argument('--container', default='oj-mongo', help='Local Mongo container name')
    parser.add_argument('--db', default='hydro', help='Mongo database name')
    parser.add_argument(
        '--env-file',
        default='/Users/hanshilin/Desktop/hanshilin/magao/NOI/base/yuque-exporter/env',
        help='Credentials file for --remote',
    )
    parser.add_argument('--report-json', default='', help='Optional path to write full summary JSON')
    parser.add_argument('--backup-out', default='', help='Optional path for pre-apply automatic JSON backup')
    args = parser.parse_args()

    if args.snapshot_json:
        with open(args.snapshot_json, encoding='utf-8') as f:
            snapshot = json.load(f)
        plan = build_python_refactor_plan(snapshot)
        print_summary(plan)
        if args.report_json:
            with open(args.report_json, 'w', encoding='utf-8') as f:
                json.dump(plan.summary, f, ensure_ascii=False, indent=2)
        print('[OFFLINE SIMULATION] Completed with zero database writes.')
        return 0

    def run_js(js: str) -> str:
        if args.remote:
            return _run_remote_mongosh(js, args.env_file)
        return _run_local_mongosh(js, container=args.container, db=args.db)

    snap_out = run_js(FETCH_SNAPSHOT_JS)
    snapshot = _extract_marked_json(snap_out, '__PY_REFACTOR_SNAP__')
    plan = build_python_refactor_plan(snapshot)
    print_summary(plan)

    if args.report_json:
        with open(args.report_json, 'w', encoding='utf-8') as f:
            json.dump(plan.summary, f, ensure_ascii=False, indent=2)

    if args.dry_run:
        print('[DRY-RUN] No database writes performed.')
        return 0

    # Automatic pre-apply backup before any live write
    ts = time.strftime('%Y%m%d_%H%M%S')
    backup_path = args.backup_out or os.path.join(
        tempfile.gettempdir(), f'hydro_python_refactor_backup_{ts}.json'
    )
    with open(backup_path, 'w', encoding='utf-8') as f:
        json.dump(snapshot, f, ensure_ascii=False, indent=2)
    print(f'[BACKUP] Pre-apply snapshot saved to {backup_path}')

    payload = {
        'problemUpdates': plan.problem_updates,
        'courseUpserts': plan.course_upserts,
        'deleteIds': [d['_id'] for d in plan.course_deletes],
        'orphanedStatusIds': plan.orphaned_status_ids_to_clean,
        'newOrder': plan.new_order,
        'orderChanged': plan.order_changed,
    }
    apply_js = APPLY_PAYLOAD_JS.replace('__PAYLOAD__', json.dumps(payload, ensure_ascii=False))
    apply_out = run_js(apply_js)
    res = _extract_marked_json(apply_out, '__PY_APPLY_RES__')
    print('=== Apply Result ===')
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
