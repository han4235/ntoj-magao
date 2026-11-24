#!/usr/bin/env python3
"""Idempotent 5-stage 19-course C++ training refactor & problem tag writer.

Supports:
  - Offline simulation against `online_training_backup.json` (`--backup-json`)
  - Local `oj-mongo` (`--local`, dry-run or apply)
  - Remote judge `oj-mongo` (`--remote`, dry-run or apply)

Safety invariants enforced before any write:
  1. Never touches `python`, `scratch`, theory (`GESP理论训练`/`GESP理论专项`),
     `CSP-J/S初赛`, or `集训` courses.
  2. Preserves `CSP-J复赛` and `CSP-S复赛` (only syncs `官方真题`+`CSP-J`/`CSP-S`
     year chapters and sorts chapters by difficulty ascending).
  3. Zero-drop check: `(19 staged C++ courses ∪ CSP-J/S复赛)` must cover 100% of
     unique `docId`s previously covered by `(old mergeable C++ courses ∪ CSP-J/S复赛)`.
  4. Never touches `document.status` for `docType: 10` (only cleans orphaned
     `docType: 40` training enrollment records).
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import os
import re
import secrets
import subprocess
import sys
import time
from dataclasses import dataclass

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AI_SERVER_DIR = os.path.join(REPO_ROOT, 'services', 'ai-server')
if AI_SERVER_DIR not in sys.path:
    sys.path.insert(0, AI_SERVER_DIR)

from app.tag_taxonomy import COURSE_BY_TITLE, STAGE_COURSES, route_cpp_course  # noqa: E402

DOMAIN = 'system'
OWNER = 3
MERGEABLE_CPP_KINDS = {'GESP真题训练', 'GESP算法专项', '算法专题', '基础入门'}
PRESERVED_FUSAI_TITLES = {'CSP-J复赛', 'CSP-S复赛'}
STAGE_COURSE_TITLES = {c.title for c in STAGE_COURSES}
YEAR_RE = re.compile(r'(?<!\d)(20\d{2})(?!\d)')
CH_YEAR_RE = re.compile(r'^(20\d{2})年')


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


def _extract_year(tags: list[str], title: str) -> str | None:
    for t in tags:
        m = YEAR_RE.search(str(t))
        if m:
            return m.group(1)
    m = YEAR_RE.search(title or '')
    return m.group(1) if m else None


def is_mergeable_cpp_course(course: dict) -> bool:
    """Strictly match C++ courses eligible for merging into the 19 staged courses."""
    if course.get('domainId') != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    lang = dtoj.get('language') or 'cpp'
    if lang != 'cpp':
        return False
    kind = str(dtoj.get('kind') or '')
    if '理论' in kind or '初赛' in kind:
        return False
    title = str(course.get('title') or '')
    if title in PRESERVED_FUSAI_TITLES or kind in PRESERVED_FUSAI_TITLES:
        return False
    return kind in MERGEABLE_CPP_KINDS


def is_protected_course(course: dict) -> bool:
    """Explicit guard for Python, Scratch, theory/初赛, and CSP复赛 courses."""
    dtoj = course.get('dtoj') or {}
    lang = dtoj.get('language') or ''
    kind = str(dtoj.get('kind') or '')
    title = str(course.get('title') or '')
    if lang in ('python', 'scratch'):
        return True
    if '理论' in kind or '初赛' in kind or kind == '集训':
        return True
    if title in PRESERVED_FUSAI_TITLES or kind in PRESERVED_FUSAI_TITLES:
        return True
    return not is_mergeable_cpp_course(course)


def load_verified_problems(path: str) -> list[dict]:
    rows: list[dict] = []
    seen_ids: set[int] = set()
    with open(path, encoding='utf-8') as f:
        for lineno, line in enumerate(f, 1):
            s = line.strip()
            if not s:
                continue
            r = json.loads(s)
            doc_id = int(r['docId'])
            if doc_id in seen_ids:
                raise ValueError(f'Duplicate docId {doc_id} in {path} (line {lineno})')
            seen_ids.add(doc_id)

            final_tags = [str(t).strip() for t in (r.get('final_tags') or []) if str(t).strip()]
            primary_tag = str(r.get('primary_tag') or '').strip()
            routed = route_cpp_course(final_tags)
            if not routed:
                raise ValueError(f'docId {doc_id}: route_cpp_course returned None for final_tags={final_tags}')
            if primary_tag and routed['primary_tag'] != primary_tag:
                raise ValueError(
                    f'docId {doc_id}: primary_tag {primary_tag!r} != route_cpp_course {routed["primary_tag"]!r}'
                )
            course = str(r.get('course') or routed['course'])
            chapter = str(r.get('chapter') or routed['chapter'])
            if course not in COURSE_BY_TITLE or chapter not in COURSE_BY_TITLE[course].chapters:
                raise ValueError(f'docId {doc_id}: invalid (course, chapter)=({course!r}, {chapter!r})')

            rows.append({
                'docId': doc_id,
                'pid': r.get('pid'),
                'title': str(r.get('title') or ''),
                'final_tags': final_tags,
                'primary_tag': routed['primary_tag'],
                'course': course,
                'chapter': chapter,
                'difficulty': r.get('difficulty'),
            })
    return rows


def remap_verified_to_target(verified: list[dict], meta: dict[str, list]) -> tuple[list[dict], list[dict]]:
    """Map verified (online docId) rows onto the target DB's docIds by pid, then by unique title.

    Needed for local DBs whose docIds diverged from production. Returns (mapped, unmapped).
    """
    pid_idx: dict[str, int] = {}
    title_idx: dict[str, list[int]] = {}
    for k, (pid, title) in meta.items():
        did = int(k)
        if pid:
            pid_idx[str(pid)] = did
        elif title:
            title_idx.setdefault(str(title), []).append(did)
    mapped: list[dict] = []
    unmapped: list[dict] = []
    used: set[int] = set()
    for v in verified:
        target = None
        if v.get('pid') and str(v['pid']) in pid_idx:
            target = pid_idx[str(v['pid'])]
        elif not v.get('pid') and len(title_idx.get(v['title'], [])) == 1:
            target = title_idx[v['title']][0]
        if target is None or target in used:
            unmapped.append(v)
            continue
        used.add(target)
        mapped.append({**v, 'docId': target, 'onlineDocId': v['docId']})
    return mapped, unmapped


def check_ids_exist(verified: list[dict], meta: dict[str, list]) -> None:
    missing = [v['docId'] for v in verified if str(v['docId']) not in meta]
    if missing:
        raise RuntimeError(f'{len(missing)} verified docIds do not exist in target DB docType:10: {missing[:20]}')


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


def _sync_fusai_course(
    course: dict,
    extra_by_chapter: dict[str, list[int]],
    diff_lookup: dict[int, float | int],
) -> dict | None:
    """Ensure official CSP-J/S problems are in their year chapters and sorted by difficulty."""
    old_dag = list(course.get('dag') or [])
    new_dag: list[dict] = []
    seen_chapters: dict[str, dict] = {}
    for ch in old_dag:
        ch_copy = {
            '_id': ch.get('_id'),
            'title': str(ch.get('title') or ''),
            'requireNids': list(ch.get('requireNids') or []),
            'pids': list(dict.fromkeys(int(p) for p in (ch.get('pids') or []))),
        }
        new_dag.append(ch_copy)
        seen_chapters[ch_copy['title']] = ch_copy

    for ch_title, add_pids in sorted(extra_by_chapter.items()):
        if ch_title in seen_chapters:
            node = seen_chapters[ch_title]
            existing = set(node['pids'])
            for p in add_pids:
                if p not in existing:
                    node['pids'].append(p)
                    existing.add(p)
        else:
            max_nid = max([int(n.get('_id') or 0) for n in new_dag] + [0])
            node = {'_id': max_nid + 1, 'title': ch_title, 'requireNids': [], 'pids': list(dict.fromkeys(add_pids))}
            # Insert chronologically if year prefix exists
            m_new = CH_YEAR_RE.match(ch_title)
            inserted = False
            if m_new:
                new_y = int(m_new.group(1))
                for idx, ex in enumerate(new_dag):
                    m_ex = CH_YEAR_RE.match(ex['title'])
                    if m_ex and int(m_ex.group(1)) > new_y:
                        new_dag.insert(idx, node)
                        inserted = True
                        break
            if not inserted:
                new_dag.append(node)
            seen_chapters[ch_title] = node

    # Sort pids in each chapter stably by difficulty ascending
    for node in new_dag:
        indexed = [(diff_lookup.get(int(p), 9999), idx, int(p)) for idx, p in enumerate(node['pids'])]
        indexed.sort(key=lambda item: (item[0], item[1]))
        node['pids'] = [item[2] for item in indexed]

    # Check if dag actually changed
    if json.dumps(old_dag, sort_keys=True, ensure_ascii=False) == json.dumps(new_dag, sort_keys=True, ensure_ascii=False):
        return None
    return {'_id': course['_id'], 'title': course['title'], 'dag': new_dag}


@dataclass
class RefactorPlan:
    problem_tag_updates: list[dict]
    course_upserts: list[dict]
    fusai_updates: list[dict]
    course_deletes: list[dict]
    new_order: list[str]
    order_changed: bool
    orphaned_status_ids_to_clean: list[str]
    summary: dict


def build_refactor_plan(
    verified_problems: list[dict],
    snapshot: dict,
    allow_unmapped: bool = False,
) -> RefactorPlan:
    """Compute a deterministic, idempotent refactor plan and verify all invariants."""
    trainings: list[dict] = list(snapshot.get('trainings') or [])
    domain_dtoj: dict = dict(snapshot.get('domainDtojTraining') or {})
    existing_problem_tags: dict[int, list[str]] = {
        int(k): list(v or []) for k, v in (snapshot.get('problemTagsByDocId') or {}).items()
    }
    existing_problem_diffs: dict[int, float | int] = {
        int(k): _diff_key(v) for k, v in (snapshot.get('problemDiffByDocId') or {}).items()
    }

    diff_lookup: dict[int, float | int] = dict(existing_problem_diffs)
    for vp in verified_problems:
        diff_lookup[vp['docId']] = _diff_key(vp.get('difficulty'))

    # 1. Problem tag updates (only when tag actually differs)
    problem_tag_updates: list[dict] = []
    for vp in verified_problems:
        doc_id = vp['docId']
        if doc_id in existing_problem_tags:
            if existing_problem_tags[doc_id] == vp['final_tags']:
                continue
        problem_tag_updates.append({'docId': doc_id, 'tag': vp['final_tags']})

    # 2. Partition existing docType: 40 courses strictly with safety guard
    mergeable_courses: list[dict] = []
    protected_courses: list[dict] = []
    fusai_courses: dict[str, dict] = {}
    for c in trainings:
        if is_mergeable_cpp_course(c):
            mergeable_courses.append(c)
        else:
            assert is_protected_course(c)
            protected_courses.append(c)
            if c.get('domainId') == DOMAIN and c.get('title') in PRESERVED_FUSAI_TITLES:
                fusai_courses[c['title']] = c

    protected_ids = {str(c['_id']) for c in protected_courses}

    # Record old covered pids before merge (zero-drop baseline)
    old_mergeable_pids: set[int] = set()
    for c in mergeable_courses:
        for ch in (c.get('dag') or []):
            for p in (ch.get('pids') or []):
                old_mergeable_pids.add(int(p))
    old_fusai_pids: set[int] = set()
    for fc in fusai_courses.values():
        for ch in (fc.get('dag') or []):
            for p in (ch.get('pids') or []):
                old_fusai_pids.add(int(p))
    old_total_covered = old_mergeable_pids | old_fusai_pids

    # 3. Group verified problems by (course, chapter)
    grouped: dict[tuple[str, str], list[dict]] = {}
    cspj_extra: dict[str, list[int]] = {}
    csps_extra: dict[str, list[int]] = {}
    for vp in verified_problems:
        key = (vp['course'], vp['chapter'])
        grouped.setdefault(key, []).append(vp)
        tags = vp['final_tags']
        if '官方真题' in tags and ('CSP-J' in tags or 'CSP-S' in tags):
            yr = _extract_year(tags, vp['title'])
            if yr:
                if 'CSP-J' in tags:
                    cspj_extra.setdefault(f'{yr}年 CSP-J复赛', []).append(vp['docId'])
                if 'CSP-S' in tags:
                    csps_extra.setdefault(f'{yr}年复赛', []).append(vp['docId'])

    # 4. Build 19 staged courses
    mergeable_by_title: dict[str, dict] = {}
    for c in mergeable_courses:
        t = str(c.get('title') or '')
        if t in STAGE_COURSE_TITLES and t not in mergeable_by_title:
            mergeable_by_title[t] = c

    reused_ids: set[str] = set()
    staged_course_ids_in_order: list[str] = []
    course_upserts: list[dict] = []
    new_19_pids: set[int] = set()
    stage_report: list[dict] = []

    for spec in STAGE_COURSES:
        dag: list[dict] = []
        nid = 1
        course_unique_pids: set[int] = set()
        ch_report: list[dict] = []

        for ch_title in spec.chapters:
            items = grouped.get((spec.title, ch_title), [])
            if not items:
                continue
            # Deduplicate & sort stably by difficulty ascending, docId tiebreaker
            by_pid: dict[int, dict] = {}
            for item in items:
                by_pid[item['docId']] = item
            sorted_items = sorted(
                by_pid.values(),
                key=lambda item: (_diff_key(item.get('difficulty')), item['docId']),
            )
            pids = [item['docId'] for item in sorted_items]
            dag.append({'_id': nid, 'title': ch_title, 'requireNids': [], 'pids': pids})
            course_unique_pids.update(pids)
            ch_report.append({'nid': nid, 'title': ch_title, 'count': len(pids)})
            nid += 1

        new_19_pids.update(course_unique_pids)
        existing = mergeable_by_title.get(spec.title)
        if existing is not None:
            cid = str(existing['_id'])
            course_doc_id = _course_doc_id(existing)
            reused_ids.add(cid)
            notes = _preserve_matching_notes(existing, dag)
            old_dtoj = dict(existing.get('dtoj') or {})
            new_dtoj = {
                **old_dtoj,
                'language': 'cpp',
                'direction': spec.direction,
                'kind': spec.kind,
                'notes': notes,
            }
            changed = (
                json.dumps(existing.get('dag') or [], sort_keys=True, ensure_ascii=False)
                != json.dumps(dag, sort_keys=True, ensure_ascii=False)
                or json.dumps(existing.get('dtoj') or {}, sort_keys=True, ensure_ascii=False)
                != json.dumps(new_dtoj, sort_keys=True, ensure_ascii=False)
            )
            doc = {
                'mode': 'update',
                '_id': cid,
                'docId': course_doc_id,
                'title': spec.title,
                'dag': dag,
                'dtoj': new_dtoj,
                'changed': changed,
            }
        else:
            cid = _new_object_id_hex()
            course_doc_id = cid
            doc = {
                'mode': 'insert',
                '_id': cid,
                'docId': cid,
                'domainId': DOMAIN,
                'docType': 40,
                'owner': OWNER,
                'title': spec.title,
                'content': f'青石 C++ 体系课程 · {spec.title}',
                'description': f'{spec.title}（{spec.kind} · {spec.direction}）',
                'attend': 0,
                'pin': 0,
                'dag': dag,
                'dtoj': {
                    'language': 'cpp',
                    'direction': spec.direction,
                    'kind': spec.kind,
                    'notes': {},
                },
                'changed': True,
            }
        staged_course_ids_in_order.append(course_doc_id)
        course_upserts.append(doc)
        stage_report.append({
            'stage': spec.stage,
            'title': spec.title,
            'kind': spec.kind,
            'direction': spec.direction,
            'mode': doc['mode'],
            'courseId': course_doc_id,
            'problemCount': len(course_unique_pids),
            'chapters': ch_report,
        })

    # 5. Sync CSP-J复赛 / CSP-S复赛
    fusai_updates: list[dict] = []
    new_fusai_pids: set[int] = set(old_fusai_pids)
    for ftitle, extra_map in (('CSP-J复赛', cspj_extra), ('CSP-S复赛', csps_extra)):
        fc = fusai_courses.get(ftitle)
        if not fc:
            continue
        upd = _sync_fusai_course(fc, extra_map, diff_lookup)
        if upd:
            fusai_updates.append(upd)
            for ch in upd['dag']:
                new_fusai_pids.update(int(p) for p in ch['pids'])

    # 6. Identify absorbed old C++ courses to delete (double-guarded)
    course_deletes: list[dict] = []
    for c in mergeable_courses:
        cid = str(c['_id'])
        if cid in reused_ids:
            continue
        # Triple safety assertions
        if cid in protected_ids:
            raise RuntimeError(f'SAFETY VIOLATION: protected course {cid} ({c.get("title")}) queued for deletion!')
        dtoj = c.get('dtoj') or {}
        if dtoj.get('language') in ('python', 'scratch'):
            raise RuntimeError(f'SAFETY VIOLATION: non-cpp language course {cid} ({c.get("title")}) queued for deletion!')
        if str(c.get('title') or '') in PRESERVED_FUSAI_TITLES:
            raise RuntimeError(f'SAFETY VIOLATION: fusai course {cid} queued for deletion!')
        course_deletes.append({
            '_id': cid,
            'title': c.get('title'),
            'kind': dtoj.get('kind'),
            'enrolledCount': c.get('enrolledCount', 0),
        })

    delete_ids = {d['_id'] for d in course_deletes}
    if delete_ids & protected_ids:
        raise RuntimeError('SAFETY VIOLATION: intersection between delete_ids and protected_ids')

    # 7. Zero-drop invariant check
    new_total_covered = new_19_pids | new_fusai_pids
    dropped_pids = sorted(old_total_covered - new_total_covered)
    unmapped_old_pids: list[int] = []
    if dropped_pids and allow_unmapped:
        verified_ids = {vp['docId'] for vp in verified_problems}
        unmapped_old_pids = [p for p in dropped_pids if p not in verified_ids]
        dropped_pids = [p for p in dropped_pids if p in verified_ids]
    if dropped_pids:
        raise RuntimeError(
            f'ZERO-DROP INVARIANT FAILED: {len(dropped_pids)} problem docIds from old C++ courses '
            f'missing in new 19 courses ∪ CSP-J/S复赛: {dropped_pids[:20]}'
        )
    if len(staged_course_ids_in_order) != 19:
        raise RuntimeError(f'Expected 19 staged courses, got {len(staged_course_ids_in_order)}')

    # 8. Rebuild domain.dtojTraining.order cleanly and idempotently (keyed by docId)
    existing_ids_after = (
        {_course_doc_id(c) for c in trainings if str(c['_id']) not in delete_ids}
        | set(staged_course_ids_in_order)
    )
    old_order = list(domain_dtoj.get('order') or [])
    staged_set = set(staged_course_ids_in_order)
    preserved_order = [
        oid for oid in old_order
        if oid in existing_ids_after and oid not in staged_set
    ]
    new_order = staged_course_ids_in_order + preserved_order
    order_changed = (new_order != old_order)

    # 9. Orphaned document.status (docType: 40) course IDs to clean
    enrolled_by_id = snapshot.get('statusRecordCountByCourseId') or snapshot.get('enrolledCountByCourseId') or {}
    orphaned_status_ids = sorted(
        cid for cid in enrolled_by_id.keys()
        if cid not in existing_ids_after
    )

    summary = {
        'verifiedProblemsInput': len(verified_problems),
        'problemTagUpdates': len(problem_tag_updates),
        'oldMergeableCppCourses': len(mergeable_courses),
        'oldMergeableUniquePids': len(old_mergeable_pids),
        'new19CoursesTotal': len(course_upserts),
        'new19CoursesReused': sum(1 for c in course_upserts if c['mode'] == 'update'),
        'new19CoursesCreated': sum(1 for c in course_upserts if c['mode'] == 'insert'),
        'new19CoursesChanged': sum(1 for c in course_upserts if c['changed']),
        'new19CoursesUniquePids': len(new_19_pids),
        'fusaiCoursesUpdated': len(fusai_updates),
        'absorbedOldCppCoursesToDelete': len(course_deletes),
        'protectedCoursesUntouched': len(protected_courses) - len(fusai_updates),
        'zeroDropVerified': True,
        'droppedPidsCount': 0,
        'unmappedOldPids': unmapped_old_pids,
        'oldOrderCount': len(old_order),
        'newOrderCount': len(new_order),
        'orderChanged': order_changed,
        'staleOrderEntriesRemoved': sum(1 for oid in old_order if oid not in existing_ids_after),
        'orphanedStatusCourseIdsToClean': len(orphaned_status_ids),
        'stageReport': stage_report,
        'deletedCourses': course_deletes,
        'orphanedStatusIds': orphaned_status_ids,
    }
    return RefactorPlan(
        problem_tag_updates=problem_tag_updates,
        course_upserts=course_upserts,
        fusai_updates=fusai_updates,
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
const domainDoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1});
const trainings = db.document.find(
  {docType: 40},
  {_id: 1, docId: 1, domainId: 1, title: 1, content: 1, description: 1, owner: 1, attend: 1, pin: 1, dag: 1, dtoj: 1}
).toArray().map(c => Object.assign({}, c, {_id: String(c._id), docId: String(c.docId || c._id)}));

const probTags = {};
const probDiffs = {};
const probMeta = {};
db.document.find({domainId: 'system', docType: 10}, {docId: 1, pid: 1, title: 1, tag: 1, difficulty: 1}).forEach(p => {
  probTags[String(p.docId)] = p.tag || [];
  probMeta[String(p.docId)] = [p.pid || null, p.title || ''];
  if (p.difficulty !== undefined && p.difficulty !== null) probDiffs[String(p.docId)] = p.difficulty;
});

const statusAgg = db['document.status'].aggregate([
  {$match: {docType: 40}},
  {$group: {_id: '$docId', count: {$sum: 1}}}
]).toArray();
const statusById = {};
for (const r of statusAgg) statusById[String(r._id)] = r.count;

print('__SNAPSHOT_JSON__' + asciiJson({
  domainDtojTraining: domainDoc ? domainDoc.dtojTraining : {},
  trainings,
  problemTagsByDocId: probTags,
  problemDiffByDocId: probDiffs,
  problemMetaByDocId: probMeta,
  statusRecordCountByCourseId: statusById,
}));
"""

APPLY_PAYLOAD_JS = r"""
function asciiJson(o) {
  return JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
}
const payload = __PAYLOAD__;
let tagUpdated = 0;
if (payload.problemTagUpdates.length) {
  const ops = payload.problemTagUpdates.map(u => ({
    updateOne: {
      filter: {domainId: 'system', docType: 10, docId: u.docId},
      update: {$set: {tag: u.tag}}
    }
  }));
  const res = db.document.bulkWrite(ops, {ordered: false});
  tagUpdated = res.modifiedCount || 0;
}

let coursesUpdated = 0;
let coursesInserted = 0;
for (const c of payload.courseUpserts) {
  if (!c.changed) continue;
  const oid = new ObjectId(c._id);
  if (c.mode === 'update') {
    const r = db.document.updateOne(
      {_id: oid, docType: 40, 'dtoj.language': {$nin: ['python', 'scratch']}},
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

let fusaiUpdated = 0;
for (const f of payload.fusaiUpdates) {
  const r = db.document.updateOne(
    {_id: new ObjectId(f._id), docType: 40},
    {$set: {dag: f.dag}}
  );
  fusaiUpdated += r.modifiedCount || 0;
}

let coursesDeleted = 0;
if (payload.deleteIds.length) {
  const oids = payload.deleteIds.map(id => new ObjectId(id));
  const r = db.document.deleteMany({
    _id: {$in: oids},
    domainId: 'system',
    docType: 40,
    'dtoj.language': {$nin: ['python', 'scratch']},
    'dtoj.kind': {$in: ['GESP真题训练', 'GESP算法专项', '算法专题', '基础入门']},
  });
  coursesDeleted = r.deletedCount || 0;
}

let statusCleaned = 0;
if (payload.orphanedStatusIds.length) {
  const oids = payload.orphanedStatusIds.map(id => new ObjectId(id));
  // CRITICAL: docType: 40 ONLY! Never touch docType: 10 student problem records.
  const r = db['document.status'].deleteMany({
    docType: 40,
    docId: {$in: oids},
  });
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

print('__APPLY_RESULT__' + asciiJson({
  tagUpdated,
  coursesUpdated,
  coursesInserted,
  fusaiUpdated,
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
        input=js,
        text=True,
        capture_output=True,
        env=env,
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
    """Upload JS via scp, then run it inside the judge's oj-mongo as root. Output is ASCII-only."""
    import pexpect  # noqa: PLC0415
    import tempfile  # noqa: PLC0415

    host, port, user, user_pw, root_pw = _parse_env_block(env_path)
    tag = secrets.token_hex(6)
    remote_js = f'/tmp/hydro_merge_{tag}.js'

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
        raise RuntimeError(f'SSH login failed on {host}')
    child.sendline('su - root')
    idx = child.expect([r'[Pp]assword:', r'密码：', r'# '])
    if idx in (0, 1):
        child.sendline(root_pw)
        child.expect(r'# ')

    marker = '__END_MERGE_SCRIPT_77123__'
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
        raise RuntimeError(f'Remote mongosh failed on {host} (rc={rc}):\n{output[-1500:]}')
    return output


def _extract_marked_json(output: str, marker: str) -> dict:
    for line in output.splitlines():
        pos = line.find(marker)
        if pos >= 0:
            return json.loads(line[pos + len(marker):].strip())
    raise RuntimeError(f'Marker {marker} not found in mongosh output:\n{output[-1500:]}')


def print_stage_report(plan: RefactorPlan) -> None:
    s = plan.summary
    print('=== 5-Stage 19-Course C++ Refactor Plan Summary ===')
    print(f"Verified input problems       : {s['verifiedProblemsInput']}")
    print(f"Problem tag updates needed    : {s['problemTagUpdates']}")
    print(f"Old mergeable C++ courses     : {s['oldMergeableCppCourses']} ({s['oldMergeableUniquePids']} unique pids)")
    print(f"New 19 staged courses         : {s['new19CoursesTotal']} (reused={s['new19CoursesReused']}, created={s['new19CoursesCreated']}, changed={s['new19CoursesChanged']}, uniquePids={s['new19CoursesUniquePids']})")
    print(f"Absorbed old courses to delete: {s['absorbedOldCppCoursesToDelete']}")
    print(f"Protected courses untouched   : {s['protectedCoursesUntouched']} (CSP-J/S复赛 updated: {s['fusaiCoursesUpdated']})")
    print(f"Zero-drop check               : {s['zeroDropVerified']} (dropped={s['droppedPidsCount']}, unmappedOld={len(s['unmappedOldPids'])})")
    print(f"dtojTraining.order            : {s['oldOrderCount']} -> {s['newOrderCount']} (changed={s['orderChanged']}, staleRemoved={s['staleOrderEntriesRemoved']})")
    print(f"Orphaned docType=40 status IDs: {s['orphanedStatusCourseIdsToClean']}")
    print('\n--- 19 Courses & Chapters Distribution ---')
    for c in s['stageReport']:
        chs = ', '.join(f"{ch['title']}({ch['count']})" for ch in c['chapters'])
        print(f"[Stage {c['stage']}] {c['title']} ({c['mode']}, {c['problemCount']}题): {chs}")


def main() -> int:
    parser = argparse.ArgumentParser(description='Refactor C++ courses into 5 stages · 19 courses and update problem tags.')
    parser.add_argument('--verified-jsonl', required=True, help='Path to verified JSONL (1447 problems)')
    parser.add_argument('--dry-run', action='store_true', help='Preview plan and verify invariants without writing')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--backup-json', default='', help='Offline simulation using online_training_backup.json')
    mode.add_argument('--local', action='store_true', help='Target local Docker oj-mongo (default)')
    mode.add_argument('--remote', action='store_true', help='Target remote judge oj-mongo via env file')
    parser.add_argument('--container', default='oj-mongo', help='Local Mongo container name (default: oj-mongo)')
    parser.add_argument('--db', default='hydro', help='Mongo database name (default: hydro)')
    parser.add_argument(
        '--env-file',
        default='/Users/hanshilin/Desktop/hanshilin/magao/NOI/base/yuque-exporter/env',
        help='Credentials file for --remote',
    )
    parser.add_argument('--report-json', default='', help='Optional path to write full summary JSON')
    parser.add_argument('--map-by-pid', action='store_true',
                        help='Remap verified docIds to target docIds via pid/title (auto-on with --local); '
                             'target-only old problems are exempt from zero-drop')
    args = parser.parse_args()

    verified_problems = load_verified_problems(args.verified_jsonl)

    if args.backup_json:
        with open(args.backup_json, encoding='utf-8') as f:
            snapshot = json.load(f)
        plan = build_refactor_plan(verified_problems, snapshot)
        print_stage_report(plan)
        if args.report_json:
            with open(args.report_json, 'w', encoding='utf-8') as f:
                json.dump(plan.summary, f, ensure_ascii=False, indent=2)
        print('\n[OFFLINE SIMULATION] Completed with zero database writes.')
        return 0

    def run_js(js: str) -> str:
        if args.remote:
            return _run_remote_mongosh(js, args.env_file)
        return _run_local_mongosh(js, container=args.container, db=args.db)

    snap_out = run_js(FETCH_SNAPSHOT_JS)
    snapshot = _extract_marked_json(snap_out, '__SNAPSHOT_JSON__')
    meta = snapshot.get('problemMetaByDocId') or {}
    remap = args.map_by_pid or not args.remote
    if remap:
        verified_problems, unmapped = remap_verified_to_target(verified_problems, meta)
        print(f'[map-by-pid] mapped={len(verified_problems)} unmapped(skipped)={len(unmapped)}')
    else:
        check_ids_exist(verified_problems, meta)
    plan = build_refactor_plan(verified_problems, snapshot, allow_unmapped=remap)
    print_stage_report(plan)

    if args.report_json:
        with open(args.report_json, 'w', encoding='utf-8') as f:
            json.dump(plan.summary, f, ensure_ascii=False, indent=2)

    if args.dry_run:
        print('\n[DRY-RUN] No database writes performed.')
        return 0

    payload = {
        'problemTagUpdates': plan.problem_tag_updates,
        'courseUpserts': plan.course_upserts,
        'fusaiUpdates': plan.fusai_updates,
        'deleteIds': [d['_id'] for d in plan.course_deletes],
        'orphanedStatusIds': plan.orphaned_status_ids_to_clean,
        'newOrder': plan.new_order,
        'orderChanged': plan.order_changed,
    }
    apply_js = APPLY_PAYLOAD_JS.replace('__PAYLOAD__', json.dumps(payload, ensure_ascii=False))
    apply_out = run_js(apply_js)
    res = _extract_marked_json(apply_out, '__APPLY_RESULT__')
    print('\n=== Apply Result ===')
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
