#!/usr/bin/env python3
"""Idempotent C++ GESP L1~L4 -> Python L1~L4 standard course dual-mount sync script.

Supports:
  - Offline simulation against `python_snapshot.json` (`--snapshot-json`)
  - Local `oj-mongo` (`--local`, dry-run or apply)
  - Remote judge `oj-mongo` (`--remote`, dry-run or apply)
  - In-memory second-pass idempotency verification (`--verify-idempotent`)

Safety invariants enforced before any write:
  1. Never modifies any C++ course, Scratch course, or non-standard Python course.
  2. Never modifies any problem document (`docType: 10`) — never adds `Python` tags or edits solutions.
  3. Only inserts/updates `PYTHON_STAGE_COURSES` (`title in PYTHON_COURSE_BY_TITLE`), always setting
     `dtoj.language = 'python'` and `dtoj.pythonTask = 'program'`.
  4. Deduplicates by `docId` AND by normalized title / GESP exam period (`find_duplicate_in_chapter`)
     so the same problem is never double-mounted into a Python chapter.
  5. Inserts missing chapters in canonical `PYTHON_STAGE_COURSES` order and sorts chapter `pids`
     by `difficulty` ascending (unrated problems last).
  6. Automatically writes a full pre-apply JSON backup snapshot before any live write.
"""
from __future__ import annotations

import argparse
import copy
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
from dataclasses import dataclass, field

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AI_SERVER_DIR = os.path.join(REPO_ROOT, 'services', 'ai-server')
if AI_SERVER_DIR not in sys.path:
    sys.path.insert(0, AI_SERVER_DIR)

from app.tag_taxonomy import (  # noqa: E402
    CHAPTER_GESP_LEVEL,
    COURSE_BY_TITLE,
    CPP_ONLY_SYNTAX_TAGS,
    PYTHON_CHAPTER_RENAME,
    PYTHON_COURSE_BY_TITLE,
    PYTHON_EXCLUDED_CHAPTERS,
    PYTHON_STAGE_COURSES,
    PYTHON_SYNC_MAX_GESP_LEVEL,
    PYTHON_TAG_META,
    is_python_l14_sync_eligible,
    route_cpp_course,
)
from app.training import find_duplicate_in_chapter  # noqa: E402

DOMAIN = 'system'
OWNER = 3
PYTHON_STANDARD_TITLES = frozenset(PYTHON_COURSE_BY_TITLE.keys())
L4_PYTHON_CHAPTERS: tuple[str, ...] = tuple(
    PYTHON_CHAPTER_RENAME.get(ch, ch)
    for c in PYTHON_STAGE_COURSES
    for ch in c.chapters
    if PYTHON_TAG_META[ch]['gesp_level'] == '4'
)


def _diff_key(d) -> float | int:
    if isinstance(d, (int, float)) and not isinstance(d, bool) and math.isfinite(d) and d > 0:
        return d
    return 9999


def _new_object_id_hex() -> str:
    ts = int(time.time())
    return f'{ts:08x}' + secrets.token_hex(8)


def _course_id_str(course: dict) -> str:
    did = course.get('docId')
    if did and str(did) != 'undefined':
        return str(did)
    return str(course['_id'])


def _extract_problem_title(meta_by_id: dict, doc_id: int) -> str:
    raw = meta_by_id.get(str(doc_id))
    if isinstance(raw, list):
        return str(raw[1]) if len(raw) > 1 else ''
    if isinstance(raw, dict):
        return str(raw.get('title') or '')
    return ''


def _extract_problem_pid(meta_by_id: dict, doc_id: int) -> str:
    raw = meta_by_id.get(str(doc_id))
    if isinstance(raw, list):
        return str(raw[0]) if raw else ''
    if isinstance(raw, dict):
        return str(raw.get('pid') or '')
    return ''


def _classify_ineligible_reason(tags: list[str], title: str) -> str:
    cleaned = [str(raw or '').strip() for raw in (tags or []) if str(raw or '').strip()]
    title_str = str(title or '')
    if any(k in title_str for k in ('客观题', '单选题', '判断题', '理论专项', '专项试卷')) or any(
        t in {'单选题', '判断题', '客观题', '理论', '理论专项', '专项试卷', '选择题', '填空题'}
        or '理论' in t or '客观题' in t or '专项试卷' in t
        for t in cleaned
    ):
        return 'objective_or_theory'
    if any(
        t == 'Python' or t.startswith('Python') or t.lower() == 'python'
        or t.startswith('GESP Python') or t.startswith('CIE Python')
        or t.lower() == 'scratch' or t.lower().startswith('scratch')
        or t.startswith('GESP Scratch') or t.startswith('CIE Scratch')
        for t in cleaned
    ):
        return 'explicit_python_or_scratch'
    if any(t in CPP_ONLY_SYNTAX_TAGS for t in cleaned):
        return 'cpp_only_syntax'
    r = route_cpp_course(cleaned)
    if not r:
        return 'no_cpp_route'
    primary = r['primary_tag']
    if primary in PYTHON_EXCLUDED_CHAPTERS or primary in CPP_ONLY_SYNTAX_TAGS:
        return 'cpp_only_syntax'
    lv = str(CHAPTER_GESP_LEVEL.get(primary) or '')
    if not (lv.isdigit() and 1 <= int(lv) <= PYTHON_SYNC_MAX_GESP_LEVEL):
        return 'l5_plus_or_adv'
    return 'cpp_only_syntax'


def _insert_chapter_canonical(dag: list[dict], node: dict, canonical_chapters: list[str]) -> None:
    chapter = node.get('title')
    if chapter in canonical_chapters:
        target_idx = canonical_chapters.index(chapter)
        order_map = {ch: idx for idx, ch in enumerate(canonical_chapters)}
        for i, existing in enumerate(dag):
            ex_idx = order_map.get(existing.get('title'))
            if ex_idx is not None and ex_idx > target_idx:
                dag.insert(i, node)
                return
    dag.append(node)


@dataclass
class SyncPlan:
    course_inserts: list[dict] = field(default_factory=list)
    course_updates: list[dict] = field(default_factory=list)
    new_order: list[str] = field(default_factory=list)
    order_changed: bool = False
    summary: dict = field(default_factory=dict)


def build_sync_plan(snapshot: dict) -> SyncPlan:
    trainings: list[dict] = list(snapshot.get('trainings') or [])
    meta_by_id: dict = snapshot.get('problemMetaByDocId') or {}
    tags_by_id: dict = snapshot.get('problemTagsByDocId') or {}
    diff_by_id: dict = snapshot.get('problemDiffByDocId') or {}
    domain_cfg: dict = snapshot.get('domainDtojTraining') or {}

    # 1. Scan all C++ standard courses (strictly read-only)
    cpp_doc_ids: list[int] = []
    seen_cpp: set[int] = set()
    cpp_course_count = 0
    for tr in trainings:
        if tr.get('domainId', DOMAIN) != DOMAIN:
            continue
        dtoj = tr.get('dtoj') or {}
        if dtoj.get('language') in {'python', 'scratch'}:
            continue
        title = str(tr.get('title') or '')
        if title not in COURSE_BY_TITLE:
            continue
        cpp_course_count += 1
        for node in (tr.get('dag') or []):
            for raw_pid in (node.get('pids') or []):
                pid = int(raw_pid)
                if pid not in seen_cpp:
                    seen_cpp.add(pid)
                    cpp_doc_ids.append(pid)

    # 2. Index existing Python standard courses
    existing_py_courses: dict[str, dict] = {}
    for tr in trainings:
        if tr.get('domainId', DOMAIN) != DOMAIN:
            continue
        title = str(tr.get('title') or '')
        dtoj = tr.get('dtoj') or {}
        if title in PYTHON_STANDARD_TITLES and dtoj.get('language') == 'python':
            existing_py_courses[title] = copy.deepcopy(tr)

    # Snapshot L4 chapter counts BEFORE sync
    l4_before_counts: dict[str, int] = {ch: 0 for ch in L4_PYTHON_CHAPTERS}
    for c_title, tr in existing_py_courses.items():
        for node in (tr.get('dag') or []):
            ch_title = str(node.get('title') or '')
            if ch_title in l4_before_counts:
                l4_before_counts[ch_title] = len(node.get('pids') or [])

    # 3. Filter C++ candidates via is_python_l14_sync_eligible
    filtered_reasons: Counter[str] = Counter()
    eligible_candidates: list[dict] = []
    for doc_id in cpp_doc_ids:
        tags = list(tags_by_id.get(str(doc_id)) or [])
        title = _extract_problem_title(meta_by_id, doc_id)
        route = is_python_l14_sync_eligible(tags, title)
        if route is None:
            filtered_reasons[_classify_ineligible_reason(tags, title)] += 1
            continue
        eligible_candidates.append({
            'docId': doc_id,
            'pid': _extract_problem_pid(meta_by_id, doc_id),
            'title': title,
            'tag': tags,
            'difficulty': diff_by_id.get(str(doc_id)),
            'route': route,
        })

    # Deterministic order: difficulty ascending, then docId ascending
    eligible_candidates.sort(key=lambda item: (_diff_key(item['difficulty']), item['docId']))

    # Group eligible candidates by target Python course -> chapter
    grouped: dict[str, dict[str, list[dict]]] = defaultdict(lambda: defaultdict(list))
    for item in eligible_candidates:
        r = item['route']
        grouped[r['course']][r['chapter']].append(item)

    # 4. Merge into existing/new Python standard courses with dedup guardrail
    course_inserts: list[dict] = []
    course_updates: list[dict] = []
    added_mounts: list[dict] = []
    skipped_already_present: list[dict] = []
    skipped_duplicates: list[dict] = []
    l4_added_counts: Counter[str] = Counter()
    l4_dup_counts: Counter[str] = Counter()
    chapters_created: list[dict] = []
    python_task_backfilled: list[str] = []

    target_course_titles = [
        c.title for c in PYTHON_STAGE_COURSES
        if c.title in grouped or c.title in existing_py_courses
    ]

    final_course_docs: dict[str, dict] = {}
    for c_title in target_course_titles:
        spec = PYTHON_COURSE_BY_TITLE[c_title]
        canonical_chapters = list(spec.chapters)
        ex_doc = existing_py_courses.get(c_title)
        is_new_course = ex_doc is None

        if is_new_course:
            tid_hex = _new_object_id_hex()
            cur_doc = {
                '_id': tid_hex,
                'docId': tid_hex,
                'domainId': DOMAIN,
                'owner': OWNER,
                'docType': 40,
                'title': c_title,
                'content': f'题库自动归档 · {c_title}',
                'description': f'{c_title} 训练（C++ GESP 1~4级语言无关题目同步）',
                'attend': 0,
                'pin': 0,
                'dag': [],
                'dtoj': {
                    'direction': spec.direction,
                    'kind': spec.kind,
                    'language': 'python',
                    'pythonTask': 'program',
                    'notes': {},
                },
            }
        else:
            cur_doc = copy.deepcopy(ex_doc)

        dag: list[dict] = list(cur_doc.get('dag') or [])
        dag_changed = False
        dtoj = dict(cur_doc.get('dtoj') or {})
        dtoj_changed = False
        if dtoj.get('language') != 'python':
            dtoj['language'] = 'python'
            dtoj_changed = True
        if dtoj.get('pythonTask') != 'program':
            dtoj['pythonTask'] = 'program'
            dtoj_changed = True
            if not is_new_course:
                python_task_backfilled.append(c_title)

        chapter_map = grouped.get(c_title) or {}
        for ch_title in canonical_chapters:
            cands = chapter_map.get(ch_title)
            if not cands:
                continue
            node = next((n for n in dag if n.get('title') == ch_title), None)
            if node is None:
                nid = max([int(n.get('_id') or 0) for n in dag] + [0]) + 1
                node = {'_id': nid, 'title': ch_title, 'requireNids': [], 'pids': []}
                _insert_chapter_canonical(dag, node, canonical_chapters)
                dag_changed = True
                chapters_created.append({'course': c_title, 'chapter': ch_title, 'nid': nid})

            existing_pids: list[int] = [int(x) for x in (node.get('pids') or [])]
            existing_pid_set = set(existing_pids)
            # Build existing chapter docs for normalized-title/period dedup
            chapter_docs: list[dict] = [
                {
                    'docId': pid,
                    'title': _extract_problem_title(meta_by_id, pid),
                    'tag': list(tags_by_id.get(str(pid)) or []),
                }
                for pid in existing_pids
            ]

            newly_added_pids: list[int] = []
            for cand in cands:
                cid = int(cand['docId'])
                if cid in existing_pid_set:
                    skipped_already_present.append({
                        'docId': cid,
                        'title': cand['title'],
                        'course': c_title,
                        'chapter': ch_title,
                    })
                    continue
                dup = find_duplicate_in_chapter(cand, chapter_docs)
                if dup is not None:
                    dup_doc, reason = dup
                    skipped_duplicates.append({
                        'docId': cid,
                        'title': cand['title'],
                        'course': c_title,
                        'chapter': ch_title,
                        'duplicateDocId': dup_doc.get('docId'),
                        'duplicateTitle': dup_doc.get('title') or '',
                        'reason': reason,
                    })
                    if ch_title in l4_before_counts:
                        l4_dup_counts[ch_title] += 1
                    continue
                existing_pid_set.add(cid)
                newly_added_pids.append(cid)
                chapter_docs.append({
                    'docId': cid,
                    'title': cand['title'],
                    'tag': cand['tag'],
                })
                added_mounts.append({
                    'docId': cid,
                    'pid': cand['pid'],
                    'title': cand['title'],
                    'course': c_title,
                    'chapter': ch_title,
                    'gespLevel': PYTHON_TAG_META[ch_title]['gesp_level'],
                })
                if ch_title in l4_before_counts:
                    l4_added_counts[ch_title] += 1

            if newly_added_pids:
                combined = existing_pids + newly_added_pids
                orig_idx = {pid: idx for idx, pid in enumerate(combined)}
                combined.sort(key=lambda pid: (_diff_key(diff_by_id.get(str(pid))), orig_idx[pid]))
                node['pids'] = combined
                dag_changed = True

        cur_doc['dag'] = dag
        cur_doc['dtoj'] = dtoj
        final_course_docs[c_title] = cur_doc

        if is_new_course:
            if dag:
                course_inserts.append(cur_doc)
        elif dag_changed or dtoj_changed:
            course_updates.append({
                '_id': str(cur_doc['_id']),
                'title': c_title,
                'dag': dag,
                'dtoj': dtoj,
                'dagChanged': dag_changed,
                'dtojChanged': dtoj_changed,
            })

    # 5. Update domain.dtojTraining.order for any newly created Python standard courses
    old_order = [str(x) for x in (domain_cfg.get('order') or [])]
    new_order = list(old_order)
    for ins in course_inserts:
        cid_str = _course_id_str(ins)
        if cid_str not in new_order:
            new_order.append(cid_str)
    order_changed = new_order != old_order

    # 6. Build L4 before/after comparison & stage report
    l4_after_counts: dict[str, int] = {ch: 0 for ch in L4_PYTHON_CHAPTERS}
    stage_report: list[dict] = []
    for c_title in target_course_titles:
        cur_doc = final_course_docs[c_title]
        if not cur_doc.get('dag'):
            continue
        spec = PYTHON_COURSE_BY_TITLE[c_title]
        ch_rows = []
        total_pids = 0
        for node in (cur_doc.get('dag') or []):
            ch_t = str(node.get('title') or '')
            cnt = len(node.get('pids') or [])
            total_pids += cnt
            if ch_t in l4_after_counts:
                l4_after_counts[ch_t] = cnt
            ch_rows.append({
                'title': ch_t,
                'gespLevel': (PYTHON_TAG_META.get(ch_t) or {}).get('gesp_level', ''),
                'count': cnt,
            })
        stage_report.append({
            'stage': spec.stage,
            'title': c_title,
            'mode': 'create' if c_title not in existing_py_courses else 'update_or_keep',
            'pythonTask': (cur_doc.get('dtoj') or {}).get('pythonTask'),
            'chapterCount': len(ch_rows),
            'problemCount': total_pids,
            'chapters': ch_rows,
        })

    l4_before_after = [
        {
            'course': PYTHON_TAG_META[ch]['course'],
            'chapter': ch,
            'beforeCount': l4_before_counts[ch],
            'afterCount': l4_after_counts[ch],
            'addedCount': l4_added_counts[ch],
            'skippedDupCount': l4_dup_counts[ch],
        }
        for ch in L4_PYTHON_CHAPTERS
    ]

    level_added_counts = Counter(m['gespLevel'] for m in added_mounts)
    summary = {
        'cppCoursesScanned': cpp_course_count,
        'cppUniqueProblemsScanned': len(cpp_doc_ids),
        'eligibleCandidates': len(eligible_candidates),
        'filteredOutTotal': sum(filtered_reasons.values()),
        'filteredOutBreakdown': dict(filtered_reasons),
        'addedMountsTotal': len(added_mounts),
        'addedMountsByLevel': {f'L{lv}': level_added_counts.get(str(lv), 0) for lv in range(1, 5)},
        'skippedAlreadyPresent': len(skipped_already_present),
        'skippedDuplicatesTotal': len(skipped_duplicates),
        'skippedDuplicatesSample': skipped_duplicates[:30],
        'coursesInserted': len(course_inserts),
        'coursesUpdated': len(course_updates),
        'chaptersCreatedTotal': len(chapters_created),
        'chaptersCreated': chapters_created,
        'pythonTaskBackfilledCourses': python_task_backfilled,
        'orderChanged': order_changed,
        'oldOrderCount': len(old_order),
        'newOrderCount': len(new_order),
        'l4TotalBefore': sum(l4_before_counts.values()),
        'l4TotalAfter': sum(l4_after_counts.values()),
        'l4BeforeAfter': l4_before_after,
        'stageReport': stage_report,
    }
    return SyncPlan(
        course_inserts=course_inserts,
        course_updates=course_updates,
        new_order=new_order,
        order_changed=order_changed,
        summary=summary,
    )


def simulate_apply_on_snapshot(snapshot: dict, plan: SyncPlan) -> dict:
    """Apply SyncPlan in memory to a deep copy of snapshot for `--verify-idempotent`."""
    sim = copy.deepcopy(snapshot)
    trainings: list[dict] = list(sim.get('trainings') or [])
    by_id = {str(t.get('_id')): t for t in trainings}
    for upd in plan.course_updates:
        target = by_id.get(str(upd['_id']))
        if target is None:
            raise RuntimeError(f"Simulated update target missing: {upd['_id']}")
        target['dag'] = copy.deepcopy(upd['dag'])
        target['dtoj'] = copy.deepcopy(upd['dtoj'])
    for ins in plan.course_inserts:
        trainings.append(copy.deepcopy(ins))
    sim['trainings'] = trainings
    if plan.order_changed:
        cfg = dict(sim.get('domainDtojTraining') or {})
        cfg['order'] = list(plan.new_order)
        sim['domainDtojTraining'] = cfg
    return sim


def verify_idempotent(snapshot: dict, plan: SyncPlan) -> dict:
    sim_after = simulate_apply_on_snapshot(snapshot, plan)
    second_plan = build_sync_plan(sim_after)
    ok = (
        second_plan.summary['addedMountsTotal'] == 0
        and len(second_plan.course_inserts) == 0
        and len(second_plan.course_updates) == 0
        and not second_plan.order_changed
    )
    return {
        'passed': ok,
        'secondPassAddedMounts': second_plan.summary['addedMountsTotal'],
        'secondPassCoursesInserted': len(second_plan.course_inserts),
        'secondPassCoursesUpdated': len(second_plan.course_updates),
        'secondPassOrderChanged': second_plan.order_changed,
        'secondPassSkippedAlreadyPresent': second_plan.summary['skippedAlreadyPresent'],
        'secondPassSkippedDuplicates': second_plan.summary['skippedDuplicatesTotal'],
    }


FETCH_SNAPSHOT_JS = r"""
const asciiJson = obj => JSON.stringify(obj).replace(/[^\x00-\x7f]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
const domainDoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1}) || {};
const trainings = db.document.find({domainId: 'system', docType: 40}).toArray().map(t => ({
  _id: String(t._id),
  docId: String(t.docId || t._id),
  domainId: t.domainId,
  owner: t.owner,
  docType: t.docType,
  title: t.title || '',
  content: t.content || '',
  description: t.description || '',
  attend: t.attend || 0,
  pin: t.pin || 0,
  dag: (t.dag || []).map(n => ({
    _id: n._id,
    title: n.title || '',
    requireNids: n.requireNids || [],
    pids: (n.pids || []).map(Number),
  })),
  dtoj: t.dtoj || {},
}));
const problemMetaByDocId = {};
const problemTagsByDocId = {};
const problemDiffByDocId = {};
db.document.find(
  {domainId: 'system', docType: 10},
  {docId: 1, pid: 1, title: 1, tag: 1, difficulty: 1}
).forEach(p => {
  const k = String(p.docId);
  problemMetaByDocId[k] = [p.pid || '', p.title || ''];
  problemTagsByDocId[k] = p.tag || [];
  problemDiffByDocId[k] = p.difficulty;
});
print('__PY_SYNC_SNAP__' + asciiJson({
  domainDtojTraining: domainDoc.dtojTraining || {},
  trainings,
  problemMetaByDocId,
  problemTagsByDocId,
  problemDiffByDocId,
}));
"""


APPLY_PAYLOAD_JS = r"""
const asciiJson = obj => JSON.stringify(obj).replace(/[^\x00-\x7f]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
const payload = __PAYLOAD__;
const allowedTitles = new Set(payload.allowedPythonStandardTitles || []);

let coursesInserted = 0;
let coursesUpdated = 0;

for (const ins of (payload.courseInserts || [])) {
  if (!allowedTitles.has(ins.title) || !ins.dtoj || ins.dtoj.language !== 'python') {
    throw new Error('Refusing to insert non-Python-standard course: ' + ins.title);
  }
  const existing = db.document.findOne({domainId: 'system', docType: 40, title: ins.title});
  if (existing) {
    throw new Error('Course already exists before insert: ' + ins.title);
  }
  const oid = new ObjectId(ins._id);
  const doc = Object.assign({}, ins, {_id: oid, docId: oid, docType: 40, domainId: 'system'});
  db.document.insertOne(doc);
  coursesInserted += 1;
}

for (const upd of (payload.courseUpdates || [])) {
  if (!allowedTitles.has(upd.title) || !upd.dtoj || upd.dtoj.language !== 'python') {
    throw new Error('Refusing to update non-Python-standard course: ' + upd.title);
  }
  const oid = new ObjectId(upd._id);
  const target = db.document.findOne({_id: oid, domainId: 'system', docType: 40});
  if (!target || !target.dtoj || target.dtoj.language !== 'python' || !allowedTitles.has(target.title)) {
    throw new Error('Safety guard blocked update on course: ' + upd._id);
  }
  db.document.updateOne(
    {_id: oid, domainId: 'system', docType: 40},
    {$set: {dag: upd.dag, dtoj: upd.dtoj}}
  );
  coursesUpdated += 1;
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

print('__PY_SYNC_APPLY__' + asciiJson({
  coursesInserted,
  coursesUpdated,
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
    remote_js = f'/tmp/hydro_py_sync_{tag}.js'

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

    marker = '__END_PY_SYNC_77319__'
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


def print_summary(plan: SyncPlan) -> None:
    s = plan.summary
    print('=== C++ GESP L1~L4 -> Python L1~L4 Sync Plan Summary ===')
    print(f"C++ courses scanned          : {s['cppCoursesScanned']} ({s['cppUniqueProblemsScanned']} unique problems)")
    print(f"Eligible L1~L4 candidates    : {s['eligibleCandidates']} | Filtered out: {s['filteredOutTotal']} {s['filteredOutBreakdown']}")
    print(f"New mounts to add            : {s['addedMountsTotal']} {s['addedMountsByLevel']}")
    print(f"Skipped (already / dup title): {s['skippedAlreadyPresent']} already in chapter | {s['skippedDuplicatesTotal']} duplicate title/period")
    print(f"Python courses affected      : insert={s['coursesInserted']}, update={s['coursesUpdated']}, chaptersCreated={s['chaptersCreatedTotal']}, pythonTaskBackfilled={len(s['pythonTaskBackfilledCourses'])}")
    print(f"GESP L4 total before -> after: {s['l4TotalBefore']} -> {s['l4TotalAfter']}")
    for row in s['l4BeforeAfter']:
        print(f"  [L4] {row['course']} / {row['chapter']}: {row['beforeCount']} -> {row['afterCount']} (+{row['addedCount']}, dupSkipped={row['skippedDupCount']})")
    if 'idempotentCheck' in s:
        ic = s['idempotentCheck']
        print(f"Idempotency verification     : {'PASS' if ic['passed'] else 'FAIL'} (2nd pass added={ic['secondPassAddedMounts']}, inserts={ic['secondPassCoursesInserted']}, updates={ic['secondPassCoursesUpdated']})")


def main() -> int:
    parser = argparse.ArgumentParser(description='Sync language-agnostic C++ GESP L1~L4 problems into Python L1~L4 standard courses.')
    parser.add_argument('--dry-run', action='store_true', help='Preview sync plan without modifying the database')
    parser.add_argument('--verify-idempotent', action='store_true', help='Simulate post-apply state and verify a second pass is a strict no-op')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--snapshot-json', default='', help='Offline simulation using a snapshot JSON file')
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
    parser.add_argument('--backup-out', default='', help='Optional path for pre-apply automatic full snapshot backup')
    args = parser.parse_args()

    if args.snapshot_json:
        with open(args.snapshot_json, encoding='utf-8') as f:
            snapshot = json.load(f)
        plan = build_sync_plan(snapshot)
        if args.verify_idempotent:
            ic = verify_idempotent(snapshot, plan)
            plan.summary['idempotentCheck'] = ic
            if not ic['passed']:
                print_summary(plan)
                raise RuntimeError(f'Idempotency verification FAILED: {ic}')
        print_summary(plan)
        if args.report_json:
            os.makedirs(os.path.dirname(os.path.abspath(args.report_json)), exist_ok=True)
            with open(args.report_json, 'w', encoding='utf-8') as f:
                json.dump(plan.summary, f, ensure_ascii=False, indent=2)
        print('[OFFLINE SIMULATION] Completed with zero database writes.')
        return 0

    def run_js(js: str) -> str:
        if args.remote:
            return _run_remote_mongosh(js, args.env_file)
        return _run_local_mongosh(js, container=args.container, db=args.db)

    snap_out = run_js(FETCH_SNAPSHOT_JS)
    snapshot = _extract_marked_json(snap_out, '__PY_SYNC_SNAP__')
    plan = build_sync_plan(snapshot)
    if args.verify_idempotent:
        ic = verify_idempotent(snapshot, plan)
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
        print('[DRY-RUN] No database writes performed.')
        return 0

    # Mandatory automatic full snapshot backup before any live write
    ts = time.strftime('%Y%m%d_%H%M%S')
    backup_path = args.backup_out or os.path.join(
        tempfile.gettempdir(), f'hydro_sync_cpp_l14_to_python_backup_{ts}.json'
    )
    os.makedirs(os.path.dirname(os.path.abspath(backup_path)), exist_ok=True)
    with open(backup_path, 'w', encoding='utf-8') as f:
        json.dump(snapshot, f, ensure_ascii=False, indent=2)
    print(f'[BACKUP] Pre-apply full snapshot saved to {backup_path}')

    payload = {
        'allowedPythonStandardTitles': sorted(PYTHON_STANDARD_TITLES),
        'courseInserts': plan.course_inserts,
        'courseUpdates': plan.course_updates,
        'newOrder': plan.new_order,
        'orderChanged': plan.order_changed,
    }
    apply_js = APPLY_PAYLOAD_JS.replace('__PAYLOAD__', json.dumps(payload, ensure_ascii=False))
    apply_out = run_js(apply_js)
    res = _extract_marked_json(apply_out, '__PY_SYNC_APPLY__')
    print('=== Apply Result ===')
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
