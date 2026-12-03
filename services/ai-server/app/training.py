"""入库后按标签归入青石训练课程（steps/12-training.md 的落地实现）。

路由：
- `CIE/GESP` + `Python{n}级` + 考试年月 → `{来源} Python {n}级考试训练`（章节=年月）；
- 非客观题且非海龟/作品教学题的 Python 编程题 → 经 `route_python_course` 1:1 归入同源
  5 阶段 Python 标准课程（带 CIE/GESP + 年月的 Python 编程真题实现双路由：既进考级套卷，
  又进 Python 标准知识点章节），且严禁误投 C++ 课程；
- `GESP{n}级理论` → `GESP{n}级理论训练`（章节=认证场次或模拟卷）；
- 所有 C++ 编程题（含 GESP 真题/练习、CSP-J/S、NOIP 及超纲题）统一经 `route_cpp_course`
  1:1 归入「5 阶段 · 19 门标准 C++ 课程」对应标准章节，缺课程/缺章节自动按标准章节顺序建立，
  同章内题目按 `difficulty` 升序插入（未标难度排末尾）；
- 带 `官方真题` + `CSP-J`/`CSP-S` 且可提取年份的题，额外双路由进 `CSP-J复赛` / `CSP-S复赛`。

容器内走 `HYDRO_MONGO_URI` + pymongo；本机无该变量时回落 `docker exec oj-mongo mongosh`。
路由规则（`plan`）不含任何数据库依赖，本机 `scripts/classify_training.py` 直接复用这一份。
"""
from __future__ import annotations

import json
import math
import os
import re
import subprocess

from app.tag_taxonomy import (
    COURSE_BY_TITLE,
    PYTHON_COURSE_BY_TITLE,
    SCRATCH_COURSE_BY_TITLE,
    is_python_l14_sync_eligible,
    route_cpp_course,
    route_python_course,
    route_scratch_course,
)

DOMAIN = 'system'
OWNER = 3
PROBLEM_DOC_TYPE = 10
TRAINING_DOC_TYPE = 40

THEORY_TAG_RE = re.compile(r'^GESP([一二三四五六七八])级理论$')
LEVEL_TAG_RE = re.compile(r'^GESP([一二三四五六七八])级$')
THEORY_TITLE_RE = re.compile(r'^GESP(20\d{2})(\d{2})([一二三四五六七八])级客观题(模拟题)?')
PYTHON_LEVEL_RE = re.compile(r'^Python([一二三四五六七八])级$')
SCRATCH_LEVEL_RE = re.compile(r'^(?:(?:GESP|CIE)\s*)?Scratch\s*([1-4一二三四])级$', re.IGNORECASE)
_SCRATCH_NUMERAL = {'1': '一', '2': '二', '3': '三', '4': '四', '一': '一', '二': '二', '三': '三', '四': '四'}
EXAM_PERIOD_RE = re.compile(r'^((?:19|20)\d{2})年(0?[1-9]|1[0-2])月$')
YEAR_RE = re.compile(r'(?<!\d)(20\d{2})(?!\d)')
SKIP_TAGS = {'官方真题', '其他', '理论', 'CSP-J', 'CSP-S', 'CIE', 'GESP'}

# 子类标签 → 大类标签；表外的标签本身即大类
SUBCLASS_MAJOR = {
    '背包': '动态规划', '区间DP': '动态规划', '树形DP': '动态规划', '状压DP': '动态规划',
    '最短路': '图论', '最小生成树': '图论', '拓扑排序': '图论', 'LCA': '图论', '连通性': '图论',
    '并查集': '数据结构', '树状数组': '数据结构', '线段树': '数据结构', '平衡树': '数据结构',
    'ST表': '倍增', 'RMQ': '倍增', '二分': '分治', '差分': '前缀和',
    '质数': '数论', '约数': '数论', '筛法': '数论', '快速幂': '数论', '逆元': '数论',
}

# 新建算法课程时的方向启发；站内已有课程一律沿用其 dtoj.direction
CSP_S_MAJORS = {
    '图论', '数据结构', '线段树', '树状数组', '倍增', '网络流', '分块', '莫队',
    '树链剖分', '主席树', '平衡树',
}

ACTION_LABEL = {
    'created': '新建课程+章节',
    'chapter': '新建章节',
    'appended': '追加',
    'skip': '已在章节内',
    'skip_dup': '跳过同题重名',
}

_TITLE_PREFIX_RE = re.compile(
    r'^(?:[A-Za-z]\d{3,6}\s+)?(?:[\[【（\(][^\]】）\)]*[\]】）\)]\s*)+'
)
_TITLE_NOISE_RE = re.compile(r'[\s\-—–_·:：,，.。!！?？\'\"“”‘’()（）\[\]【】/\\|]+')
_GESP_TITLE_PERIOD_RE = re.compile(r'GESP\s*(20)?(\d{2})(0[1-9]|1[0-2])', re.IGNORECASE)


def normalize_problem_title(title: str) -> str:
    """规范化题名：去除前缀题号/方括号场次标记、标点符号与空白并转小写。"""
    s = str(title or '').strip()
    if not s:
        return ''
    s = _TITLE_PREFIX_RE.sub('', s)
    s = _TITLE_NOISE_RE.sub('', s)
    return s.lower()


def extract_exam_period(tags: list[str] | None, title: str = '') -> str | None:
    """从标签或标题中提取规范化考次年月 YYYYMM（如 '202506'）。"""
    for raw in tags or []:
        t = str(raw or '').strip()
        m = EXAM_PERIOD_RE.match(t)
        if m:
            return f'{m.group(1)}{int(m.group(2)):02d}'
        m2 = re.match(r'^((?:19|20)\d{2})年(0?[1-9]|1[0-2])月认证$', t)
        if m2:
            return f'{m2.group(1)}{int(m2.group(2)):02d}'
    mt = _GESP_TITLE_PERIOD_RE.search(str(title or ''))
    if mt:
        century = mt.group(1) or '20'
        return f'{century}{mt.group(2)}{mt.group(3)}'
    return None


def find_duplicate_in_chapter(new_doc: dict, existing_docs: list[dict]) -> tuple[dict, str] | None:
    """检查新题是否与目标 Python 章节已有题目规范化重名（或同考次同题名）。"""
    new_norm = normalize_problem_title(str(new_doc.get('title') or ''))
    if not new_norm:
        return None
    new_id = new_doc.get('docId')
    new_period = extract_exam_period(new_doc.get('tag') or [], str(new_doc.get('title') or ''))
    for ex in existing_docs:
        if new_id is not None and ex.get('docId') is not None and int(ex['docId']) == int(new_id):
            continue
        ex_norm = normalize_problem_title(str(ex.get('title') or ''))
        if not ex_norm or ex_norm != new_norm:
            continue
        ex_period = extract_exam_period(ex.get('tag') or [], str(ex.get('title') or ''))
        if new_period and ex_period and new_period == ex_period:
            return ex, f'同考次({new_period})同题名重题：已有 docId={ex.get("docId")}「{ex.get("title") or ""}」'
        return ex, f'规范化题名重题：已有 docId={ex.get("docId")}「{ex.get("title") or ""}」'
    return None

# 章节是教材小节名的课程类型：只往既有章节里放，不新建
EDU_KINDS = {'算法专题', '基础入门'}


# Python 客观题/理论题排除标签（不得混入 Python 标准编程知识点章节）
PYTHON_OBJECTIVE_TAGS = frozenset({'单选题', '判断题', '客观题', '理论', '理论专项', '选择题', '填空题'})
_PYTHON_OBJECTIVE_TITLE_KEYS = ('客观题', '单选题', '判断题', '理论专项')

# Scratch 客观题/理论题排除标签（不得混入 Scratch 8 门标准模块课）
SCRATCH_OBJECTIVE_TAGS = frozenset({
    '单选题', '判断题', '客观题', '理论', '理论专项', '专项试卷', '选择题', '填空题',
})
_SCRATCH_OBJECTIVE_TITLE_KEYS = ('客观题', '单选题', '判断题', '理论专项', '专项试卷')

# Python 海龟绘图/情境教学作品题排除特征（保留在独立特色分区，不混入标准算法章节）
_PYTHON_TURTLE_OR_ARTWORK_TAG_KEYS = (
    '海龟', 'turtle', '作品题', '教学作品', '情境教学', '综合创作', 'python作品',
)
_PYTHON_TURTLE_OR_ARTWORK_EXACT_TAGS = frozenset({'作品', '教学'})
_PYTHON_TURTLE_OR_ARTWORK_TITLE_KEYS = ('海龟', 'turtle', '作品题', '教学作品', '情境教学')


def _is_scratch_problem(clean_tags: list[str], scratch_level: re.Match | None) -> bool:
    if scratch_level is not None:
        return True
    for t in clean_tags:
        low = t.lower()
        if low == 'scratch' or low.startswith('scratch'):
            return True
        if t.startswith('GESP Scratch') or t.startswith('CIE Scratch'):
            return True
    return False


def _is_scratch_objective(clean_tags: list[str], title: str) -> bool:
    for t in clean_tags:
        if t in SCRATCH_OBJECTIVE_TAGS or '理论' in t or '客观题' in t or '专项试卷' in t:
            return True
    title_str = title or ''
    return any(k in title_str for k in _SCRATCH_OBJECTIVE_TITLE_KEYS)


def _is_python_problem(clean_tags: list[str], python_level: re.Match | None) -> bool:
    if python_level is not None:
        return True
    for t in clean_tags:
        low = t.lower()
        if t == 'Python' or t.startswith('Python') or low == 'python':
            return True
        if t.startswith('GESP Python') or t.startswith('CIE Python'):
            return True
    return False


def _is_python_objective(clean_tags: list[str], title: str) -> bool:
    for t in clean_tags:
        if t in PYTHON_OBJECTIVE_TAGS or '理论' in t or '客观题' in t:
            return True
    title_str = title or ''
    return any(k in title_str for k in _PYTHON_OBJECTIVE_TITLE_KEYS)


def _is_python_turtle_or_artwork(clean_tags: list[str], title: str) -> bool:
    for t in clean_tags:
        if t in _PYTHON_TURTLE_OR_ARTWORK_EXACT_TAGS:
            return True
        low = t.lower()
        if any(k in low for k in _PYTHON_TURTLE_OR_ARTWORK_TAG_KEYS):
            return True
    title_low = (title or '').lower()
    return any(k in title_low for k in _PYTHON_TURTLE_OR_ARTWORK_TITLE_KEYS)


def _extract_year(clean_tags: list[str], title: str) -> str | None:
    """从标签或标题中提取 4 位年份（20xx）。"""
    for t in clean_tags:
        m = YEAR_RE.search(t)
        if m:
            return m.group(1)
    m = YEAR_RE.search(title or '')
    return m.group(1) if m else None


def plan(tags: list[str], title: str) -> list[dict]:
    """标签 → [{course, kind, direction, chapter, ...}]。

    - CIE/GESP + Python{n}级 + 考试年月 → `{来源} Python {n}级考试训练`；
    - 非客观题且非海龟/作品教学题的 Python 编程题 → 经 `route_python_course` 1:1 归入同源
      5 阶段 Python 标准课程（带 CIE/GESP + 年月的 Python 编程真题双路由进套卷 + 标准章）；
    - 所有 Python 题绝不误投 C++ 课程；
    - `GESP{n}级理论` → `GESP{n}级理论训练`；
    - 所有 C++ 编程题经 `route_cpp_course` 1:1 归入 5 阶段 19 门标准课程；
    - `官方真题` + `CSP-J`/`CSP-S` 且带年份的题额外双路由进 `CSP-J复赛` / `CSP-S复赛`。
    """
    clean_tags = [str(t).strip() for t in tags]
    period = next((m for t in clean_tags if (m := EXAM_PERIOD_RE.match(t))), None)
    scratch_level = next((m for t in clean_tags if (m := SCRATCH_LEVEL_RE.match(t))), None)
    if _is_scratch_problem(clean_tags, scratch_level):
        sc_targets: list[dict] = []
        scratch_exam_source = next((t for t in clean_tags if t in {'CIE', 'GESP'}), None)
        if not scratch_exam_source and scratch_level is not None:
            raw_lv = scratch_level.group(0).upper()
            if raw_lv.startswith('GESP'):
                scratch_exam_source = 'GESP'
            elif raw_lv.startswith('CIE'):
                scratch_exam_source = 'CIE'
        if scratch_exam_source and scratch_level and period:
            month = f'{period.group(1)}年{int(period.group(2)):02d}月'
            level = _SCRATCH_NUMERAL[scratch_level.group(1)]
            sc_targets.append({
                'course': f'{scratch_exam_source} Scratch {level}级考试训练',
                'kind': f'{scratch_exam_source}等考',
                'direction': f'{scratch_exam_source}等考',
                'language': 'scratch',
                'chapter': month,
                'major': '',
                'algo': [],
            })
        if not _is_scratch_objective(clean_tags, title):
            r_sc = route_scratch_course(clean_tags)
            if r_sc:
                sc_targets.append({
                    'course': r_sc['course'],
                    'kind': r_sc['kind'],
                    'direction': r_sc['direction'],
                    'language': 'scratch',
                    'chapter': r_sc['chapter'],
                    'chapter_idx': r_sc['chapter_idx'],
                    'course_chapters': r_sc['course_chapters'],
                    'major': r_sc['umbrella'],
                    'algo': [r_sc['primary_tag']],
                })
        return sc_targets

    python_level = next((m for t in clean_tags if (m := PYTHON_LEVEL_RE.match(t))), None)
    python_exam_source = next((t for t in clean_tags if t in {'CIE', 'GESP'}), None)
    if _is_python_problem(clean_tags, python_level):
        py_targets: list[dict] = []
        if python_exam_source and python_level and period:
            month = f'{period.group(1)}年{int(period.group(2)):02d}月'
            level = python_level.group(1)
            py_targets.append({
                'course': f'{python_exam_source} Python {level}级考试训练',
                'kind': 'Python考级综合训练',
                'direction': f'{python_exam_source}等考',
                'language': 'python',
                'chapter': month,
                'major': '',
                'algo': [],
            })
        if not _is_python_objective(clean_tags, title) and not _is_python_turtle_or_artwork(clean_tags, title):
            r_py = route_python_course(clean_tags)
            if r_py:
                py_targets.append({
                    'course': r_py['course'],
                    'kind': r_py['kind'],
                    'direction': r_py['direction'],
                    'language': 'python',
                    'python_task': 'program',
                    'chapter': r_py['chapter'],
                    'chapter_idx': r_py['chapter_idx'],
                    'course_chapters': r_py['course_chapters'],
                    'major': r_py['umbrella'],
                    'algo': [r_py['primary_tag']],
                })
        return py_targets

    theory = next((m for t in clean_tags if (m := THEORY_TAG_RE.match(t))), None)
    if theory:
        course = f'GESP{theory.group(1)}级理论训练'
        chapter = '模拟卷'
        mt = THEORY_TITLE_RE.match(title or '')
        if mt and not mt.group(4):
            chapter = f'{mt.group(1)}年{int(mt.group(2))}月认证'
        return [{'course': course, 'kind': 'GESP理论训练', 'direction': 'GESP',
                 'chapter': chapter, 'major': '', 'algo': []}]

    targets: list[dict] = []
    r = route_cpp_course(clean_tags)
    if r:
        targets.append({
            'course': r['course'],
            'kind': r['kind'],
            'direction': r['direction'],
            'chapter': r['chapter'],
            'chapter_idx': r['chapter_idx'],
            'course_chapters': r['course_chapters'],
            'major': r['umbrella'],
            'algo': [r['primary_tag']],
        })
        # 单向自动同步：通用/C++ GESP 1~4 级语言无关编程题同时双挂进对应 Python 标准课章节
        r_py_sync = is_python_l14_sync_eligible(clean_tags, title)
        if r_py_sync:
            targets.append({
                'course': r_py_sync['course'],
                'kind': r_py_sync['kind'],
                'direction': r_py_sync['direction'],
                'language': 'python',
                'python_task': r_py_sync.get('python_task', 'program'),
                'sync_from_cpp': True,
                'chapter': r_py_sync['chapter'],
                'chapter_idx': r_py_sync['chapter_idx'],
                'course_chapters': r_py_sync['course_chapters'],
                'major': r_py_sync['umbrella'],
                'algo': [r_py_sync['primary_tag']],
            })

    if '官方真题' in clean_tags and ('CSP-J' in clean_tags or 'CSP-S' in clean_tags):
        year = _extract_year(clean_tags, title)
        if year:
            if 'CSP-J' in clean_tags:
                targets.append({
                    'course': 'CSP-J复赛',
                    'kind': '真题训练',
                    'direction': 'CSP-J',
                    'chapter': f'{year}年 CSP-J复赛',
                    'major': '',
                    'algo': [],
                })
            if 'CSP-S' in clean_tags:
                targets.append({
                    'course': 'CSP-S复赛',
                    'kind': '真题训练',
                    'direction': 'CSP-S',
                    'chapter': f'{year}年复赛',
                    'major': '',
                    'algo': [],
                })

    return targets


def python_exam_target(source_tag: str, python_level_tag: str, exam_period_tag: str) -> dict | None:
    """由已核对的原卷元数据生成 CIE/GESP Python 综合考级课程目标。"""
    level = PYTHON_LEVEL_RE.fullmatch(str(python_level_tag or '').strip())
    period = EXAM_PERIOD_RE.fullmatch(str(exam_period_tag or '').strip())
    if source_tag not in {'CIE', 'GESP'} or not level or not period:
        return None
    month = f'{period.group(1)}年{int(period.group(2)):02d}月'
    numeral = level.group(1)
    return {
        'course': f'{source_tag} Python {numeral}级考试训练',
        'kind': 'Python考级综合训练', 'direction': f'{source_tag}等考',
        'chapter': month, 'major': '', 'algo': [],
    }


def resolve_chapter(chapters: list[str], target: dict) -> tuple[str | None, str]:
    """教材类课程：按子类标签优先、大类兜底，在既有章节标题里做字面匹配。

    返回 (章节名, 原因)；章节名为 None 表示不归类，原因供日志与人工接管。
    匹配到多章视为有歧义——教材编排是人工决定的，不猜。
    """
    candidates = [t for t in target['algo'] if SUBCLASS_MAJOR.get(t) == target['major']]
    candidates.append(target['major'])
    ambiguous: list[str] = []
    for tag in dict.fromkeys(candidates):
        hits = [c for c in chapters if tag in c]
        if len(hits) == 1:
            return hits[0], f'按标签「{tag}」匹配到教材章节'
        if len(hits) > 1:
            ambiguous.append(f'「{tag}」命中 {len(hits)} 章（{"、".join(hits)}）')
    if ambiguous:
        return None, '教材章节有歧义，待人工指定：' + '；'.join(ambiguous)
    return None, f'教材章节无匹配（候选标签 {"、".join(dict.fromkeys(candidates))}），待人工放入'


def _mongo_uri() -> str:
    return (os.environ.get('HYDRO_MONGO_URI') or '').strip()


def _mongosh(js: str) -> str:
    out = subprocess.check_output(
        ['docker', 'exec', 'oj-mongo', 'mongosh', 'hydro', '--quiet', '--eval', js],
        text=True,
        stderr=subprocess.STDOUT,
    )
    return out.strip()


def load_problems(pids: list[str], doc_ids: list[int]) -> dict[str, dict]:
    """按平台题号或 docId 取题目；返回键为命令行给的原样标识。"""
    js = f"""
const or = [];
if ({json.dumps(pids)}.length) or.push({{ pid: {{ $in: {json.dumps(pids)} }} }});
if ({json.dumps(doc_ids)}.length) or.push({{ docId: {{ $in: {json.dumps(doc_ids)} }} }});
const m = {{}};
db.document.find({{ domainId: {json.dumps(DOMAIN)}, docType: {PROBLEM_DOC_TYPE}, $or: or }}).forEach(d => {{
  m['pid:' + d.pid] = {{ key: 'pid:' + d.pid, pid: d.pid || '', docId: d.docId, title: d.title, tag: d.tag || [] }};
  m['doc:' + d.docId] = {{ key: 'doc:' + d.docId, pid: d.pid || '', docId: d.docId, title: d.title, tag: d.tag || [] }};
}});
print(JSON.stringify(m));
"""
    return json.loads(_mongosh(js).splitlines()[-1])


def _load_problems_pymongo(pids: list[str], doc_ids: list[int]) -> dict[str, dict]:
    if not pids and not doc_ids:
        return {}
    from pymongo import MongoClient

    query: dict = {'domainId': DOMAIN, 'docType': PROBLEM_DOC_TYPE, '$or': []}
    if pids:
        query['$or'].append({'pid': {'$in': pids}})
    if doc_ids:
        query['$or'].append({'docId': {'$in': doc_ids}})
    out: dict[str, dict] = {}
    client = MongoClient(_mongo_uri(), serverSelectionTimeoutMS=8000)
    try:
        for d in client['hydro']['document'].find(query):
            row = {
                'key': '', 'pid': d.get('pid') or '', 'docId': d.get('docId'),
                'title': d.get('title'), 'tag': list(d.get('tag') or []),
            }
            out[f"pid:{row['pid']}"] = {**row, 'key': f"pid:{row['pid']}"}
            out[f"doc:{row['docId']}"] = {**row, 'key': f"doc:{row['docId']}"}
    finally:
        client.close()
    return out


def read_problems(pids: list[str], doc_ids: list[int]) -> dict[str, dict]:
    return _load_problems_pymongo(pids, doc_ids) if _mongo_uri() else load_problems(pids, doc_ids)


def merge_problem_tags(doc: dict, tags: list[str]) -> bool:
    """为由原卷元数据确认的题目补齐来源、级别与考试年月标签。"""
    tags = list(dict.fromkeys(str(tag).strip() for tag in tags if str(tag).strip()))
    if not tags:
        return False
    query = {'domainId': DOMAIN, 'docType': PROBLEM_DOC_TYPE, 'docId': doc['docId']}
    if _mongo_uri():
        from pymongo import MongoClient

        client = MongoClient(_mongo_uri(), serverSelectionTimeoutMS=8000)
        try:
            result = client['hydro']['document'].update_one(query, {'$addToSet': {'tag': {'$each': tags}}})
            return bool(result.modified_count)
        finally:
            client.close()
    js = f"""
const result = db.document.updateOne(
  {{ domainId: {json.dumps(DOMAIN)}, docType: {PROBLEM_DOC_TYPE}, docId: {json.dumps(doc['docId'])} }},
  {{ $addToSet: {{ tag: {{ $each: {json.dumps(tags, ensure_ascii=False)} }} }} }}
);
print(JSON.stringify({{ modified: result.modifiedCount }}));
"""
    return bool(json.loads(_mongosh(js).splitlines()[-1]).get('modified'))


def _course_chapters_mongosh(course: str) -> list[str] | None:
    js = f"""
const t = db.document.findOne({{ domainId: {json.dumps(DOMAIN)}, docType: {TRAINING_DOC_TYPE},
  title: {json.dumps(course, ensure_ascii=False)} }}, {{ dag: 1 }});
print(JSON.stringify(t ? (t.dag || []).map(n => n.title) : null));
"""
    return json.loads(_mongosh(js).splitlines()[-1])


def _course_chapters_pymongo(course: str) -> list[str] | None:
    from pymongo import MongoClient

    client = MongoClient(_mongo_uri(), serverSelectionTimeoutMS=8000)
    try:
        t = client['hydro']['document'].find_one(
            {'domainId': DOMAIN, 'docType': TRAINING_DOC_TYPE, 'title': course},
            {'dag': 1},
        )
        return None if t is None else [n.get('title') for n in (t.get('dag') or [])]
    finally:
        client.close()


def read_course_chapters(course: str) -> list[str] | None:
    """课程既有章节标题；课程不存在返回 None。"""
    if _mongo_uri():
        return _course_chapters_pymongo(course)
    return _course_chapters_mongosh(course)


def _diff_key(d) -> float | int:
    if isinstance(d, (int, float)) and not isinstance(d, bool) and math.isfinite(d) and d > 0:
        return d
    return 9999


def _insert_chapter_node(dag: list[dict], node: dict, course_chapters: list[str] | None) -> None:
    chapter = node.get('title')
    if course_chapters and chapter in course_chapters:
        target_idx = course_chapters.index(chapter)
        order_map = {ch: idx for idx, ch in enumerate(course_chapters)}
        for i, existing in enumerate(dag):
            ex_idx = order_map.get(existing.get('title'))
            if ex_idx is not None and ex_idx > target_idx:
                dag.insert(i, node)
                return
    dag.append(node)


def _merge_pymongo(
    doc: dict,
    course: str,
    kind: str,
    direction: str,
    chapter: str,
    course_chapters: list[str] | None = None,
    language: str | None = None,
    python_task: str | None = None,
) -> dict:
    from pymongo import MongoClient

    doc_id = doc['docId']
    client = MongoClient(_mongo_uri(), serverSelectionTimeoutMS=8000)
    try:
        coll = client['hydro']['document']
        t = coll.find_one({'domainId': DOMAIN, 'docType': TRAINING_DOC_TYPE, 'title': course})
        # 课程不存在 → 新建
        if t is None:
            from bson import ObjectId

            tdoc_id = ObjectId()
            dtoj_meta: dict = {'direction': direction, 'kind': kind, 'notes': {}}
            if language:
                dtoj_meta['language'] = language
            if python_task:
                dtoj_meta['pythonTask'] = python_task
            coll.insert_one({
                '_id': tdoc_id,
                'content': f'题库自动归档 · {course}',
                'owner': OWNER, 'domainId': DOMAIN, 'docType': TRAINING_DOC_TYPE, 'docId': tdoc_id,
                'dag': [{'_id': 1, 'title': chapter, 'requireNids': [], 'pids': [doc_id]}],
                'title': course, 'description': f'{course} 训练（按题目标签自动建立）',
                'attend': 0, 'pin': 0,
                'dtoj': dtoj_meta,
            })
            domain = client['hydro']['domain'].find_one({'_id': DOMAIN}) or {}
            saved = domain.get('dtojTraining') or {}
            order = list(saved.get('order') or [])
            if str(tdoc_id) not in order:
                order.append(str(tdoc_id))
            client['hydro']['domain'].update_one(
                {'_id': DOMAIN},
                {'$set': {'dtojTraining': {**saved, 'order': order}}},
            )
            return {'action': 'created', 'nid': 1, 'course': course, 'chapter': chapter}

        extra_set: dict = {}
        if python_task and (t.get('dtoj') or {}).get('pythonTask') != python_task:
            extra_set['dtoj.pythonTask'] = python_task

        dag = list(t.get('dag') or [])
        node = next((n for n in dag if n.get('title') == chapter), None)
        if node is None:
            nid = max([int(n.get('_id') or 0) for n in dag] + [0]) + 1
            new_node = {'_id': nid, 'title': chapter, 'requireNids': [], 'pids': [doc_id]}
            _insert_chapter_node(dag, new_node, course_chapters)
            coll.update_one({'_id': t['_id']}, {'$set': {'dag': dag, **extra_set}})
            return {'action': 'chapter', 'nid': nid, 'course': course, 'chapter': chapter}

        nid = node.get('_id')
        pids = list(node.get('pids') or [])
        if int(doc_id) in [int(x) for x in pids]:
            if extra_set:
                coll.update_one({'_id': t['_id']}, {'$set': extra_set})
            return {'action': 'skip', 'nid': nid, 'course': course, 'chapter': chapter}

        ids = list(dict.fromkeys([int(x) for x in pids] + [int(doc_id)]))
        diff_map: dict[int, float | int] = {}
        fetched_docs: dict[int, dict] = {}
        for p in coll.find(
            {'domainId': DOMAIN, 'docType': PROBLEM_DOC_TYPE, 'docId': {'$in': ids}},
            {'docId': 1, 'difficulty': 1, 'title': 1, 'tag': 1},
        ):
            pid_int = int(p['docId'])
            diff_map[pid_int] = _diff_key(p.get('difficulty'))
            fetched_docs[pid_int] = p

        # Python 章节写入前同题查重护栏：防同场真题/同名题双份挂载
        is_python_target = language == 'python' or (t.get('dtoj') or {}).get('language') == 'python'
        if is_python_target and pids:
            existing_docs = [fetched_docs[int(pid)] for pid in pids if int(pid) in fetched_docs]
            new_problem_doc = {
                'docId': int(doc_id),
                'title': doc.get('title') or (fetched_docs.get(int(doc_id)) or {}).get('title') or '',
                'tag': doc.get('tag') or (fetched_docs.get(int(doc_id)) or {}).get('tag') or [],
            }
            dup = find_duplicate_in_chapter(new_problem_doc, existing_docs)
            if dup is not None:
                dup_doc, dup_reason = dup
                if extra_set:
                    coll.update_one({'_id': t['_id']}, {'$set': extra_set})
                return {
                    'action': 'skip_dup',
                    'nid': nid,
                    'course': course,
                    'chapter': chapter,
                    'reason': dup_reason,
                    'duplicate_doc_id': dup_doc.get('docId'),
                }

        new_diff = diff_map.get(int(doc_id), 9999)
        pos = next((i for i, pid in enumerate(pids) if diff_map.get(int(pid), 9999) > new_diff), -1)
        if pos < 0:
            pids.append(doc_id)
        else:
            pids.insert(pos, doc_id)
        node['pids'] = pids
        coll.update_one({'_id': t['_id']}, {'$set': {'dag': dag, **extra_set}})
        return {'action': 'appended', 'nid': nid, 'course': course, 'chapter': chapter}
    finally:
        client.close()


def merge_course(
    doc: dict,
    course: str,
    kind: str,
    direction: str,
    chapter: str,
    course_chapters: list[str] | None = None,
    language: str | None = None,
    python_task: str | None = None,
) -> dict:
    """查/建课程与章节，按标准章节顺序与难度升序写入 docId，返回动作描述。"""
    if _mongo_uri():
        return _merge_pymongo(
            doc, course, kind, direction, chapter,
            course_chapters=course_chapters, language=language, python_task=python_task,
        )
    return _merge_mongosh(
        doc, course, kind, direction, chapter,
        course_chapters=course_chapters, language=language, python_task=python_task,
    )


def _merge_mongosh(
    doc: dict,
    course: str,
    kind: str,
    direction: str,
    chapter: str,
    course_chapters: list[str] | None = None,
    language: str | None = None,
    python_task: str | None = None,
) -> dict:
    js = f"""
const domainId = {json.dumps(DOMAIN)};
const course = {json.dumps(course, ensure_ascii=False)};
const chapter = {json.dumps(chapter, ensure_ascii=False)};
const courseChapters = {json.dumps(list(course_chapters or []), ensure_ascii=False)};
const docId = {json.dumps(doc['docId'])};
const docTitle = {json.dumps(str(doc.get('title') or ''), ensure_ascii=False)};
const docTags = {json.dumps(list(doc.get('tag') or []), ensure_ascii=False)};
const kind = {json.dumps(kind, ensure_ascii=False)};
const direction = {json.dumps(direction, ensure_ascii=False)};
const language = {json.dumps(language or '', ensure_ascii=False)};
const pythonTask = {json.dumps(python_task or '', ensure_ascii=False)};
const normTitle = s => String(s || '').trim()
  .replace(/^(?:[A-Za-z]\\d{{3,6}}\\s+)?(?:[\\[【（\\(][^\\]】）\\)]*[\\]】）\\)]\\s*)+/, '')
  .replace(/[\\s\\-—–_·:：,，.。!！?？'"“”‘’()（）\\[\\]【】\\/\\\\|]+/g, '')
  .toLowerCase();
const extractPeriod = (tags, title) => {{
  for (const raw of (tags || [])) {{
    const s = String(raw || '').trim();
    const m = s.match(/^((?:19|20)\\d{{2}})年(0?[1-9]|1[0-2])月(?:认证)?$/);
    if (m) return m[1] + String(Number(m[2])).padStart(2, '0');
  }}
  const mt = String(title || '').match(/GESP\\s*(20)?(\\d{{2}})(0[1-9]|1[0-2])/i);
  if (mt) return (mt[1] || '20') + mt[2] + mt[3];
  return null;
}};
let t = db.document.findOne({{ domainId, docType: {TRAINING_DOC_TYPE}, title: course }});
let action = 'appended';
let nid = 0;
let reason = '';
let duplicateDocId = null;
if (!t) {{
  const tid = new ObjectId();
  const dtoj = {{ direction, kind, notes: {{}} }};
  if (language) dtoj.language = language;
  if (pythonTask) dtoj.pythonTask = pythonTask;
  db.document.insertOne({{
    content: '题库自动归档 · ' + course,
    owner: {OWNER}, domainId, docType: {TRAINING_DOC_TYPE}, docId: tid,
    dag: [{{ _id: 1, title: chapter, requireNids: [], pids: [docId] }}],
    title: course, description: course + ' 训练（按题目标签自动建立）',
    attend: 0, pin: 0,
    dtoj,
  }});
  const ddoc = db.domain.findOne({{ _id: domainId }}) || {{}};
  const saved = ddoc.dtojTraining || {{}};
  const order = (saved.order || []).slice();
  if (!order.includes(tid.toHexString())) order.push(tid.toHexString());
  db.domain.updateOne({{ _id: domainId }}, {{ $set: {{ dtojTraining: Object.assign({{}}, saved, {{ order }}) }} }});
  print(JSON.stringify({{ action: 'created', nid: 1, course, chapter, docId }}));
}} else {{
  const extraSet = {{}};
  if (pythonTask && (!t.dtoj || t.dtoj.pythonTask !== pythonTask)) extraSet['dtoj.pythonTask'] = pythonTask;
  const dag = t.dag || [];
  let node = dag.find(n => n.title === chapter);
  if (!node) {{
    nid = dag.reduce((m, n) => Math.max(m, Number(n._id) || 0), 0) + 1;
    node = {{ _id: nid, title: chapter, requireNids: [], pids: [docId] }};
    const targetIdx = courseChapters.indexOf(chapter);
    if (targetIdx >= 0) {{
      const pos = dag.findIndex(n => {{
        const exIdx = courseChapters.indexOf(n.title);
        return exIdx >= 0 && exIdx > targetIdx;
      }});
      if (pos < 0) dag.push(node);
      else dag.splice(pos, 0, node);
    }} else {{
      dag.push(node);
    }}
    action = 'chapter';
  }} else {{
    nid = node._id;
    if (node.pids.map(Number).includes(Number(docId))) action = 'skip';
    else {{
      const diffKey = d => (typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : 9999);
      const ids = Array.from(new Set(node.pids.map(Number).concat([Number(docId)])));
      const diffMap = new Map();
      const docMap = new Map();
      db.document.find({{ domainId, docType: 10, docId: {{ $in: ids }} }}, {{ docId: 1, difficulty: 1, title: 1, tag: 1 }}).forEach(p => {{
        diffMap.set(Number(p.docId), diffKey(p.difficulty));
        docMap.set(Number(p.docId), p);
      }});
      const isPythonTarget = language === 'python' || (t.dtoj && t.dtoj.language === 'python');
      if (isPythonTarget && node.pids.length) {{
        const curDoc = docMap.get(Number(docId)) || {{}};
        const newT = docTitle || curDoc.title || '';
        const newNorm = normTitle(newT);
        const newPeriod = extractPeriod(docTags.length ? docTags : (curDoc.tag || []), newT);
        if (newNorm) {{
          for (const exId of node.pids) {{
            const exDoc = docMap.get(Number(exId));
            if (!exDoc) continue;
            const exNorm = normTitle(exDoc.title || '');
            if (exNorm && exNorm === newNorm) {{
              const exPeriod = extractPeriod(exDoc.tag || [], exDoc.title || '');
              action = 'skip_dup';
              duplicateDocId = exDoc.docId;
              reason = (newPeriod && exPeriod && newPeriod === exPeriod)
                ? ('同考次(' + newPeriod + ')同题名重题：已有 docId=' + exDoc.docId + '「' + (exDoc.title || '') + '」')
                : ('规范化题名重题：已有 docId=' + exDoc.docId + '「' + (exDoc.title || '') + '」');
              break;
            }}
          }}
        }}
      }}
      if (action !== 'skip_dup') {{
        const newDiff = diffMap.has(Number(docId)) ? diffMap.get(Number(docId)) : 9999;
        const pos = node.pids.findIndex(id => (diffMap.has(Number(id)) ? diffMap.get(Number(id)) : 9999) > newDiff);
        if (pos < 0) node.pids.push(docId);
        else node.pids.splice(pos, 0, docId);
      }}
    }}
  }}
  if (action !== 'skip' && action !== 'skip_dup') {{
    db.document.updateOne({{ _id: t._id }}, {{ $set: Object.assign({{ dag }}, extraSet) }});
  }} else if (Object.keys(extraSet).length) {{
    db.document.updateOne({{ _id: t._id }}, {{ $set: extraSet }});
  }}
  const res = {{ action, nid, course, chapter, docId }};
  if (reason) res.reason = reason;
  if (duplicateDocId !== null) res.duplicate_doc_id = duplicateDocId;
  print(JSON.stringify(res));
}}
"""
    return json.loads(_mongosh(js).splitlines()[-1])


def classify(
    pids: list[str],
    doc_ids: list[int] | None = None,
    dry_run: bool = False,
    exam_context: dict | None = None,
) -> list[str]:
    """归类一批题号，返回可读的结果行；未入库的标识跳过。"""
    doc_ids = doc_ids or []
    keys = [f'pid:{p}' for p in pids] + [f'doc:{d}' for d in doc_ids]
    problems = read_problems(pids, doc_ids)
    cache: dict[str, list[str] | None] = {}
    lines: list[str] = []

    def chapters_of(course: str) -> list[str] | None:
        if course not in cache:
            cache[course] = read_course_chapters(course)
        return cache[course]

    for key in keys:
        doc = problems.get(key)
        if not doc:
            lines.append(f'{key} 未入库，已跳过')
            continue
        context_target = python_exam_target(
            str((exam_context or {}).get('source_tag') or ''),
            str((exam_context or {}).get('python_level_tag') or ''),
            str((exam_context or {}).get('exam_period_tag') or ''),
        )
        if context_target and not dry_run:
            exam_tags = [
                str((exam_context or {}).get(key) or '')
                for key in ('source_tag', 'python_level_tag', 'exam_period_tag')
            ]
            merge_problem_tags(doc, exam_tags)
        targets = [context_target] if context_target else plan([str(t) for t in doc['tag']], str(doc['title'] or ''))
        if not targets:
            lines.append(f'{key} 无可用算法标签，未归类')
            continue
        for target in targets:
            course = target['course']
            if target['kind'] == 'Python考级综合训练' and chapters_of(course) is None:
                lines.append(f'{key} ⊘ 未归类：Python 考级综合训练「{course}」不存在，请先建立对应课程')
                continue
            if (
                target['kind'] in EDU_KINDS
                and not target.get('course_chapters')
                and course not in COURSE_BY_TITLE
                and course not in PYTHON_COURSE_BY_TITLE
                and course not in SCRATCH_COURSE_BY_TITLE
            ):
                chapters = chapters_of(course)
                if chapters is None:
                    lines.append(f'{key} ⊘ 未归类：教材类课程「{course}」不存在，不自动新建')
                    continue
                chapter, reason = resolve_chapter(chapters, target)
                if chapter is None:
                    lines.append(f'{key} ⊘ 未归类：{reason}')
                    continue
                if dry_run:
                    lines.append(f"[dry-run] {key} → {course} / {chapter}（{reason}）")
                    continue
                r = merge_course(
                    doc, course, target['kind'], target['direction'], chapter,
                    language=target.get('language'),
                    python_task=target.get('python_task'),
                )
                reason_suffix = f"（{r['reason']}）" if r.get('reason') else ''
                lines.append(f"{key} → {r['course']} / {r['chapter']}｜{ACTION_LABEL[r['action']]}{reason_suffix}")
                continue
            if dry_run:
                lines.append(f"[dry-run] {key} → {course} / {target['chapter']}"
                             f"（{target['kind']} / {target['direction']}）")
                continue
            r = merge_course(
                doc,
                course,
                target['kind'],
                target['direction'],
                target['chapter'],
                course_chapters=target.get('course_chapters'),
                language=target.get('language'),
                python_task=target.get('python_task'),
            )
            reason_suffix = f"（{r['reason']}）" if r.get('reason') else ''
            lines.append(f"{key} → {r['course']} / {r['chapter']}｜{ACTION_LABEL[r['action']]}{reason_suffix}")
    return lines


def _main() -> int:
    import argparse
    import sys

    ap = argparse.ArgumentParser(description='题目入库后按标签归入训练课程')
    ap.add_argument('--pid', action='append', default=[], help='平台题号，可重复（如 aip3f2a1b）')
    ap.add_argument('--doc-id', action='append', type=int, default=[], help='题目 docId，可重复')
    ap.add_argument('--source-tag', default='', help='原卷来源标签，例如 CIE')
    ap.add_argument('--python-level-tag', default='', help='Python 考级标签，例如 Python一级')
    ap.add_argument('--exam-period-tag', default='', help='考级年月，例如 2025年06月')
    ap.add_argument('--dry-run', action='store_true', help='只打印归类结果，不写库')
    args = ap.parse_args()
    if not args.pid and not args.doc_id:
        ap.error('至少给一个 --pid 或 --doc-id')
    exam_context = {
        'source_tag': args.source_tag,
        'python_level_tag': args.python_level_tag,
        'exam_period_tag': args.exam_period_tag,
    }
    for line in classify(args.pid, args.doc_id, args.dry_run, exam_context):
        print(line, file=sys.stderr if '未归类' in line else sys.stdout)
    return 0


if __name__ == '__main__':
    raise SystemExit(_main())
