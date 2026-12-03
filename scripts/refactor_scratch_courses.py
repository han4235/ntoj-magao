#!/usr/bin/env python3
"""Idempotent Scratch M2 course refactor, dual-routing, and difficulty/tag hygiene script.

Supports:
  - Offline simulation against `scratch_snapshot.json` (`--snapshot-json`)
  - Local `oj-mongo` (`--local`, dry-run or apply)
  - Remote judge `oj-mongo` (`--remote`, dry-run or apply)

Safety invariants enforced before any write:
  1. Never touches C++ or Python courses (`dtoj.language != 'scratch'`).
  2. Never alters course structure (`dag`) of the 14 protected Scratch courses:
     - 4 GESP Scratch 1~4级考试训练 (`GESP等考`)
     - 4 CIE Scratch 1~4级考试训练 (`CIE等考`)
     - 1 CIE 全国素养赛 Scratch 复赛训练 (`CIE全国素养赛`)
     - 4 GESP Scratch 1~4级理论专项 (`GESP理论专项`)
     - 1 CIE 全国素养赛 Scratch 初赛训练 (`CIE全国素养赛`)
  3. Only merges the 10 legacy overlapping project courses (`S1-1~3`, `S1-2~5`,
     `补充作品1`, `蓝色星球`, `多彩世界`) into on-demand `SCRATCH_STAGE_COURSES`
     (4 stages · 8 standard module courses · 20 standard chapters).
  4. Zero-drop invariant: 100% of unique `docId`s from the 10 legacy project courses
     AND 100% of practical exam/fusai problems from the 9 exam/fusai courses must
     appear in the 8 Scratch standard module courses.
  5. Automatically writes a pre-apply JSON backup snapshot before any live write.
  6. Never touches `document.status` for `docType: 10` (only cleans orphaned `docType: 40`).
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
from dataclasses import dataclass

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AI_SERVER_DIR = os.path.join(REPO_ROOT, 'services', 'ai-server')
if AI_SERVER_DIR not in sys.path:
    sys.path.insert(0, AI_SERVER_DIR)

from app.tag_taxonomy import (  # noqa: E402
    SCRATCH_COURSE_BY_TITLE,
    SCRATCH_STAGE_COURSES,
    SCRATCH_TAG_META,
    route_scratch_course,
)

DOMAIN = 'system'
OWNER = 3

MERGEABLE_OLD_SCRATCH_TITLES = {
    'S1-1 Scratch入门篇',
    'S1-2 Scratch基础篇',
    'S1-3 Scratch进阶篇',
    'S1-2运动与外观',
    'S1-3循环与分支',
    'S1-4广播与音乐',
    'S1-5运算',
    '补充作品1',
    '蓝色星球',
    '多彩世界',
}

EXAM_DUAL_ROUTE_TITLES = {
    'GESP Scratch 一级考试训练',
    'GESP Scratch 二级考试训练',
    'GESP Scratch 三级考试训练',
    'GESP Scratch 四级考试训练',
    'CIE Scratch 一级考试训练',
    'CIE Scratch 二级考试训练',
    'CIE Scratch 三级考试训练',
    'CIE Scratch 四级考试训练',
    'CIE 全国素养赛 Scratch 复赛训练',
}

THEORY_PROTECTED_TITLES = {
    'GESP Scratch 一级理论专项',
    'GESP Scratch 二级理论专项',
    'GESP Scratch 三级理论专项',
    'GESP Scratch 四级理论专项',
    'CIE 全国素养赛 Scratch 初赛训练',
}

SCRATCH_STANDARD_TITLES = {c.title for c in SCRATCH_STAGE_COURSES}

# Ordered keyword rules (specific -> general) for deterministic primary module tag assignment
# when a Scratch practical/project problem does not yet carry a standard SCRATCH_TAG_META tag.
KEYWORD_CHAPTER_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    # Stage 4: 算法与综合创作
    ('列表排序与去重', ('排序', '去重', '词频', '排名', '冒泡', '选择排序', '从小到大', '从大到小')),
    ('自制积木与模块化', ('自制积木', '我的积木', '新建积木', '定义积木', '自定义积木', '模块化', '递归', '函数', '子程序', '封装')),
    ('枚举与查找思维', (
        '枚举', '查找', '素数', '质数', '水仙花', '约数', '因数', '倍数', '三角形判断',
        '缺失的编号', '数三角形', '优美的数字', '组合', '方案数', '公倍数', '公约数',
    )),
    ('递推与规律模拟', (
        '递推', '斐波那契', '数列', '规律', '模拟', '时间跨越', '数字变换', '数组清零',
        '跳绳', '分糖果', '金字塔', '进制', '值日', '假期阅读', '图书馆里的老鼠', '跳水比赛',
    )),
    ('综合创意游戏', (
        '坦克', '打砖块', '跑酷', '大战', '保卫', '射击', '贪吃蛇', '闯关', '寻宝',
        '迷宫', '忍者', '竞速', '机器人', '挑战', '探秘', '地精', '天降正义', '大战僵尸',
        '接苹果', '足球', '射门', '大鱼吃小鱼', '海底冒险',
    )),
    # Stage 3: 数据进阶
    ('列表存储与遍历', ('列表', '清单', '数组', '成绩单', '统计表', '遍历', '队列', '单词本')),
    ('字符串拼接与处理', ('字符串', '字符', '小写转大写', '大小写', '密码', '回文', '字母', '英语', '单词', '连接')),
    ('克隆机制与分身', ('克隆', '分身', '陨石', '雨滴', '子弹', '雪花', '金币', '泡泡', '候鸟', '病毒', '流星')),
    ('数学与随机运算', (
        'BMI', '计算器', '算术', '速算', '猜数字', '折扣', '随机', '运算', '数学计算',
        '平均值', '面积', '周长', '加减', '乘除', '方程', '口算',
    )),
    ('变量计分与状态', ('变量', '计分', '得分', '计时', '倒计时', '血量', '生命值', '计数器', '开关')),
    # Stage 2: 逻辑基础
    ('画笔与图形绘制', (
        '画笔', '绘画', '绘制', '画图', '五环', '风车', '变色笔', '帽子花', '图章',
        '连线', '图形', '多边形', '正方形', '正三角形', '落笔', '抬笔', '画圆', '思维图形',
    )),
    ('消息广播与多角色', ('广播', '消息', '联欢会', '派对', '对话', '问答', '剧场', '过生日', '乌鸦喝水', '猜猜我是谁', '熊熊吃什么')),
    ('碰撞侦测与交互', ('侦测', '碰撞', '碰到', '躲避', '吃蜂蜜', '过马路', '穿越', '光源', '磁极', '磁铁', '按键', '鼠标')),
    ('条件分支与布尔逻辑', ('条件', '分支', '布尔', '如果', '判断', '逻辑', '比较')),
    ('基础循环与嵌套', ('循环', '重复执行', '嵌套', '旋转', '巡逻', '逆流而上')),
    # Stage 1: 启蒙入门
    ('声音与外观特效', ('声音', '音乐', '钢琴', '鼓手', '演奏', '音效', '特效', '闪亮', '唱歌')),
    ('事件触发与顺序', ('事件', '绿旗', '顺序', '触发', '时空', '播种', '心想事成')),
    ('运动坐标与方向', ('运动', '坐标', '方向', '移动', '滑行', '飞向', '走路', '角色运动')),
    ('界面造型与背景', ('造型', '背景', '舞台', '相册', '外观', '换装', '角色')),
)


def _diff_key(d) -> int:
    if isinstance(d, (int, float)) and not isinstance(d, bool) and math.isfinite(d) and d > 0:
        return int(d)
    return 9999


def _new_object_id_hex() -> str:
    ts = int(time.time())
    return f'{ts:08x}' + secrets.token_hex(8)


def _course_doc_id(course: dict) -> str:
    did = course.get('docId')
    if did and str(did) != 'undefined':
        return str(did)
    return str(course['_id'])


def is_objective_problem(problem: dict) -> bool:
    """Detect Hydro objective problem (supports dict, JSON string, and YAML string config)."""
    cfg = problem.get('config')
    if isinstance(cfg, dict):
        return str(cfg.get('type') or '').strip().lower() == 'objective'
    if isinstance(cfg, str):
        s = cfg.strip()
        if not s:
            return False
        if s.startswith('{'):
            try:
                obj = json.loads(s)
                if isinstance(obj, dict):
                    return str(obj.get('type') or '').strip().lower() == 'objective'
            except Exception:
                pass
        if re.search(r'(?m)^type\s*:\s*[\'"]?objective[\'"]?\b', s, flags=re.I):
            return True
    return False


def is_mock_problem(problem: dict) -> bool:
    title = str(problem.get('title') or '')
    tags = [str(t) for t in (problem.get('tag') or [])]
    return '模拟' in title or any('模拟' in t for t in tags)


def is_mergeable_scratch_course(course: dict) -> bool:
    if course.get('domainId') != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if str(dtoj.get('language') or '').lower() != 'scratch':
        return False
    return str(course.get('title') or '') in MERGEABLE_OLD_SCRATCH_TITLES


def is_scratch_standard_course(course: dict) -> bool:
    if course.get('domainId') != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if str(dtoj.get('language') or '').lower() != 'scratch':
        return False
    return str(course.get('title') or '') in SCRATCH_STANDARD_TITLES


def is_exam_dual_route_course(course: dict) -> bool:
    if course.get('domainId') != DOMAIN:
        return False
    dtoj = course.get('dtoj') or {}
    if str(dtoj.get('language') or '').lower() != 'scratch':
        return False
    return str(course.get('title') or '') in EXAM_DUAL_ROUTE_TITLES


def _content_snippet(problem: dict) -> str:
    cs = problem.get('contentSummary')
    if isinstance(cs, dict):
        return str(cs.get('snippet') or '')
    c = problem.get('content')
    if isinstance(c, str):
        return c[:600]
    return ''


def infer_scratch_primary_tag(problem: dict, source_courses: list[str]) -> str:
    """Deterministically assign one of the 20 standard SCRATCH_TAG_META module chapters."""
    tags = [str(t).strip() for t in (problem.get('tag') or []) if str(t).strip()]
    # 1. Existing standard or alias tag wins (guarantees round-2 idempotency!)
    routed = route_scratch_course(tags)
    if routed and routed.get('primary_tag') in SCRATCH_TAG_META:
        return routed['primary_tag']

    title = str(problem.get('title') or '')
    snippet = _content_snippet(problem)
    courses_str = ' '.join(source_courses)

    # 2. Special handling for CIE 素养赛复赛 generic numbered titles ("实操第N题")
    if 'CIE 全国素养赛 Scratch 复赛训练' in source_courses:
        # Check title + content snippet for specific algorithm/module signals first
        search_text = f'{title} {snippet}'
        for ch, kws in KEYWORD_CHAPTER_RULES:
            if any(kw in search_text for kw in kws):
                return ch
        m_num = re.search(r'实操第(\d+)题', title)
        if m_num:
            num = int(m_num.group(1))
            if '小低组' in title:
                if num <= 2:
                    return '基础循环与嵌套'
                if num <= 4:
                    return '画笔与图形绘制'
                return '变量计分与状态'
            # 小高组
            if num <= 2:
                return '变量计分与状态'
            if num <= 4:
                return '递推与规律模拟'
            return '竞赛压轴实操'
        return '竞赛压轴实操'

    # 3. Title + tag match first (higher signal-to-noise than full content)
    title_tags_text = f'{title} ' + ' '.join(tags)
    for ch, kws in KEYWORD_CHAPTER_RULES:
        if any(kw in title_tags_text for kw in kws):
            return ch

    # 4. Content snippet match
    if snippet:
        for ch, kws in KEYWORD_CHAPTER_RULES:
            if any(kw in snippet for kw in kws):
                return ch

    # 5. Source course fallback (deterministic stage-aligned default)
    if 'S1-2运动与外观' in courses_str or '一级考试训练' in courses_str:
        return '运动坐标与方向'
    if 'S1-1 Scratch入门篇' in courses_str:
        return '事件触发与顺序'
    if 'S1-3循环与分支' in courses_str or '二级考试训练' in courses_str:
        return '基础循环与嵌套'
    if 'S1-4广播与音乐' in courses_str:
        return '消息广播与多角色'
    if 'S1-5运算' in courses_str:
        return '数学与随机运算'
    if '三级考试训练' in courses_str:
        return '变量计分与状态'
    if '四级考试训练' in courses_str:
        return '递推与规律模拟'
    if 'S1-3 Scratch进阶篇' in courses_str:
        return '综合创意游戏'
    if '多彩世界' in courses_str:
        return '碰撞侦测与交互'
    if 'S1-2 Scratch基础篇' in courses_str:
        return '条件分支与布尔逻辑'
    if '蓝色星球' in courses_str or '补充作品1' in courses_str:
        return '事件触发与顺序'
    return '事件触发与顺序'


def infer_scratch_difficulty(
    problem: dict,
    primary_tag: str | None,
    source_courses: list[str],
    is_obj: bool,
) -> int:
    """Assign 1~5 Scratch difficulty (1启蒙/2入门/3基础/4进阶/5挑战)."""
    existing = problem.get('difficulty')
    if isinstance(existing, (int, float)) and not isinstance(existing, bool) and 1 <= int(existing) <= 5:
        return int(existing)

    tags = [str(t) for t in (problem.get('tag') or [])]
    title = str(problem.get('title') or '')
    text = f"{title} {' '.join(tags)} {' '.join(source_courses)}"

    # 1. Contest / Exam grade signals (strongest anchor)
    if '素养赛' in text or '复赛' in text:
        if '初赛' in text or is_obj:
            return 4
        if '小低组' in text:
            return 4
        return 5
    if any(k in text for k in ('四级', '4级', 'GESP Scratch 四级', 'Scratch四级')):
        return 4
    if any(k in text for k in ('三级', '3级', 'GESP Scratch 三级', 'Scratch三级')):
        return 3
    if any(k in text for k in ('二级', '2级', 'GESP Scratch 二级', 'Scratch二级')):
        return 2
    if any(k in text for k in ('一级', '1级', 'GESP Scratch 一级', 'Scratch一级')):
        return 1

    # 2. Primary standard module stage anchor (for project problems)
    if primary_tag and primary_tag in SCRATCH_TAG_META:
        stage = int(SCRATCH_TAG_META[primary_tag]['stage'])
        if stage == 4 and primary_tag in ('竞赛压轴实操', '列表排序与去重', '枚举与查找思维'):
            return 5
        return max(1, min(5, stage))

    # 3. Course-based fallback
    ct = ' '.join(source_courses)
    if 'S1-1' in ct or 'S1-2运动与外观' in ct:
        return 1
    if 'S1-2 Scratch基础' in ct or 'S1-3循环与分支' in ct or '蓝色星球' in ct:
        return 2
    if 'S1-4广播与音乐' in ct or 'S1-5运算' in ct or '多彩世界' in ct:
        return 3
    if 'S1-3 Scratch进阶' in ct:
        return 4
    return 2


def classify_official_exam_key(tags: list[str]) -> str:
    """Mirror packages/dtoj-training/data.ts classifyOfficialExamKey for Scratch."""
    clean = [str(t or '').strip() for t in tags if str(t or '').strip()]
    if not clean:
        return ''
    if any(t == 'GESP' or 'GESP' in t for t in clean):
        return 'GESP'
    has_cie = any(re.search(r'(?:^|[^A-Za-z])CIE(?:[^A-Za-z]|$)', t, flags=re.I) for t in clean)
    if has_cie:
        if any('CIE全国素养赛' in t or re.search(r'素养赛|初赛|复赛', t) for t in clean):
            return 'CIE_CONTEST'
        return 'CIE'
    return ''


def _preserve_matching_notes(old_course: dict | None, new_dag: list[dict]) -> dict[str, str]:
    if not old_course:
        return {}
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
class ScratchRefactorPlan:
    problem_updates: list[dict]
    course_upserts: list[dict]
    course_deletes: list[dict]
    new_order: list[str]
    order_changed: bool
    orphaned_status_ids_to_clean: list[str]
    summary: dict


def build_scratch_refactor_plan(snapshot: dict) -> ScratchRefactorPlan:
    trainings: list[dict] = snapshot.get('trainings') or []
    domain_dtoj: dict = snapshot.get('domainDtojTraining') or {}
    scratch_problems: list[dict] = snapshot.get('scratchProblems') or []
    probs_by_id: dict[int, dict] = {int(p['docId']): p for p in scratch_problems}

    mergeable_courses: list[dict] = []
    existing_standard_by_title: dict[str, dict] = {}
    exam_courses: list[dict] = []
    protected_courses: list[dict] = []

    for c in trainings:
        if is_mergeable_scratch_course(c):
            mergeable_courses.append(c)
        elif is_scratch_standard_course(c):
            existing_standard_by_title[str(c['title'])] = c
        else:
            protected_courses.append(c)
            if is_exam_dual_route_course(c):
                exam_courses.append(c)

    # 1. Collect source course memberships for every Scratch docId
    prob_source_courses: dict[int, list[str]] = defaultdict(list)
    legacy_unique_pids: set[int] = set()
    for c in mergeable_courses:
        ct = str(c.get('title') or '')
        for ch in (c.get('dag') or []):
            for pid in (ch.get('pids') or []):
                did = int(pid)
                legacy_unique_pids.add(did)
                if ct not in prob_source_courses[did]:
                    prob_source_courses[did].append(ct)

    existing_std_pids: set[int] = set()
    for ct, c in existing_standard_by_title.items():
        for ch in (c.get('dag') or []):
            for pid in (ch.get('pids') or []):
                did = int(pid)
                existing_std_pids.add(did)
                if ct not in prob_source_courses[did]:
                    prob_source_courses[did].append(ct)

    exam_practical_pids: set[int] = set()
    exam_official_practical_pids: set[int] = set()
    exam_mock_practical_pids: set[int] = set()
    exam_objective_pids: set[int] = set()
    exam_course_by_pid: dict[int, str] = {}

    for c in exam_courses:
        ct = str(c.get('title') or '')
        for ch in (c.get('dag') or []):
            for pid in (ch.get('pids') or []):
                did = int(pid)
                p = probs_by_id.get(did)
                if not p:
                    continue
                if ct not in prob_source_courses[did]:
                    prob_source_courses[did].append(ct)
                if is_objective_problem(p):
                    exam_objective_pids.add(did)
                else:
                    exam_practical_pids.add(did)
                    exam_course_by_pid[did] = ct
                    if is_mock_problem(p):
                        exam_mock_practical_pids.add(did)
                    else:
                        exam_official_practical_pids.add(did)

    # Also record theory/prelim course titles for difficulty inference
    for c in protected_courses:
        if str((c.get('dtoj') or {}).get('language') or '').lower() != 'scratch':
            continue
        ct = str(c.get('title') or '')
        if ct in EXAM_DUAL_ROUTE_TITLES:
            continue
        for ch in (c.get('dag') or []):
            for pid in (ch.get('pids') or []):
                did = int(pid)
                if ct not in prob_source_courses[did]:
                    prob_source_courses[did].append(ct)

    # All problems to route into the 8 Scratch standard courses
    routable_pids: set[int] = legacy_unique_pids | existing_std_pids | exam_practical_pids

    # 2. Compute problem tag & difficulty updates across ALL Scratch problems
    problem_updates: list[dict] = []
    final_tags_by_pid: dict[int, list[str]] = {}
    final_diff_by_pid: dict[int, int] = {}
    routed_course_ch_by_pid: dict[int, tuple[str, str]] = {}

    diff_zero_filled = 0
    official_tag_added = 0
    primary_tag_added = 0
    diff_dist_after = Counter()

    for p in scratch_problems:
        did = int(p['docId'])
        old_tags = [str(t).strip() for t in (p.get('tag') or []) if str(t).strip()]
        new_tags = list(dict.fromkeys(old_tags))
        is_obj = is_objective_problem(p)
        src_courses = prob_source_courses.get(did, [])

        primary_tag: str | None = None
        if did in routable_pids:
            primary_tag = infer_scratch_primary_tag(p, src_courses)
            # Ensure primary_tag is present and route_scratch_course hits it
            cur_route = route_scratch_course(new_tags)
            if not cur_route or cur_route.get('primary_tag') != primary_tag:
                if primary_tag in new_tags:
                    new_tags.remove(primary_tag)
                new_tags.insert(0, primary_tag)
                primary_tag_added += 1
            verified_route = route_scratch_course(new_tags)
            if not verified_route or verified_route['course'] not in SCRATCH_COURSE_BY_TITLE:
                raise RuntimeError(f'Failed to route Scratch docId={did} tags={new_tags}')
            routed_course_ch_by_pid[did] = (verified_route['course'], verified_route['chapter'])

            # Official exam tag hygiene for true official practical exam/fusai problems
            if did in exam_official_practical_pids:
                if '官方真题' not in new_tags:
                    new_tags.append('官方真题')
                    official_tag_added += 1
                ec = exam_course_by_pid.get(did, '')
                if ec.startswith('GESP') and 'GESP' not in new_tags:
                    new_tags.append('GESP')
                elif '素养赛' in ec:
                    if 'CIE' not in new_tags:
                        new_tags.append('CIE')
                    if '复赛' not in new_tags and 'CIE全国素养赛' not in new_tags:
                        new_tags.append('复赛')
                elif ec.startswith('CIE') and 'CIE' not in new_tags:
                    new_tags.append('CIE')

        # Difficulty 1~5 for ALL Scratch problems
        old_diff = p.get('difficulty')
        new_diff = infer_scratch_difficulty(p, primary_tag, src_courses, is_obj)
        if not (isinstance(old_diff, (int, float)) and not isinstance(old_diff, bool) and 1 <= int(old_diff) <= 5):
            diff_zero_filled += 1

        final_tags_by_pid[did] = new_tags
        final_diff_by_pid[did] = new_diff
        diff_dist_after[new_diff] += 1

        tag_changed = (new_tags != old_tags)
        diff_changed = (old_diff != new_diff)
        if tag_changed or diff_changed:
            upd: dict = {'docId': did}
            if tag_changed:
                upd['tag'] = new_tags
            if diff_changed:
                upd['difficulty'] = new_diff
            problem_updates.append(upd)

    # 3. Bucket routed problems into on-demand SCRATCH_STAGE_COURSES
    by_course_ch: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for did, (course_title, ch_title) in routed_course_ch_by_pid.items():
        by_course_ch[course_title][ch_title].append(did)

    # Sort pids within each chapter by (difficulty ascending, docId ascending)
    for c_title, ch_map in by_course_ch.items():
        for ch_title, pids in ch_map.items():
            pids.sort(key=lambda d: (_diff_key(final_diff_by_pid.get(d)), d))

    # 4. Build on-demand course upserts (preserving existing _id for idempotency)
    course_upserts: list[dict] = []
    stage_report: list[dict] = []
    staged_course_ids_in_order: list[str] = []
    new_standard_pids: set[int] = set()
    hotspot_totals = Counter()
    hotspot_chapters = 0

    for spec in SCRATCH_STAGE_COURSES:
        ch_map = by_course_ch.get(spec.title) or {}
        existing = existing_standard_by_title.get(spec.title)
        new_dag: list[dict] = []
        nid = 1
        ch_report: list[dict] = []
        for ch_title in spec.chapters:
            pids = list(dict.fromkeys(ch_map.get(ch_title) or []))
            if not pids:
                continue  # On-demand chapters only
            new_standard_pids.update(pids)
            new_dag.append({
                '_id': nid,
                'title': ch_title,
                'requireNids': [],
                'pids': pids,
            })
            # Compute official practical hotspots per chapter
            ch_hot = Counter()
            for d in pids:
                tlist = final_tags_by_pid.get(d) or []
                if '官方真题' in tlist:
                    ek = classify_official_exam_key(tlist)
                    if ek:
                        ch_hot[ek] += 1
                        hotspot_totals[ek] += 1
            if ch_hot:
                hotspot_chapters += 1
            ch_report.append({
                'title': ch_title,
                'count': len(pids),
                'hotspots': dict(ch_hot),
            })
            nid += 1

        if not new_dag:
            continue  # On-demand courses only

        notes = _preserve_matching_notes(existing, new_dag)
        new_dtoj = {
            'language': 'scratch',
            'kind': spec.kind,
            'stage': spec.stage,
            'direction': spec.direction,
            'umbrella': spec.umbrella,
        }
        if notes:
            new_dtoj['notes'] = notes

        if existing:
            cid = str(existing['_id'])
            cdoc_id = _course_doc_id(existing)
            changed = (
                (existing.get('dag') or []) != new_dag
                or (existing.get('dtoj') or {}) != new_dtoj
            )
            mode = 'update'
        else:
            cid = _new_object_id_hex()
            cdoc_id = cid
            changed = True
            mode = 'insert'

        staged_course_ids_in_order.append(cdoc_id)
        course_upserts.append({
            '_id': cid,
            'docId': cdoc_id,
            'domainId': DOMAIN,
            'owner': OWNER,
            'title': spec.title,
            'content': (existing.get('content') if existing else f'Scratch 第{spec.stage}阶段 · {spec.direction}核心模块专题训练。'),
            'description': (existing.get('description') if existing else f'{spec.direction} · {spec.title}'),
            'attend': int(existing.get('attend') or 0) if existing else 0,
            'pin': int(existing.get('pin') or 0) if existing else 0,
            'dag': new_dag,
            'dtoj': new_dtoj,
            'mode': mode,
            'changed': changed,
        })
        stage_report.append({
            'stage': spec.stage,
            'direction': spec.direction,
            'title': spec.title,
            'mode': mode,
            'changed': changed,
            'chapterCount': len(new_dag),
            'problemCount': sum(len(ch['pids']) for ch in new_dag),
            'chapters': ch_report,
        })

    # 5. Strict zero-drop verification
    dropped_legacy = sorted(legacy_unique_pids - new_standard_pids)
    dropped_exam = sorted(exam_practical_pids - new_standard_pids)
    if dropped_legacy or dropped_exam:
        raise RuntimeError(
            f'ZERO-DROP CHECK FAILED: dropped_legacy={dropped_legacy[:10]} ({len(dropped_legacy)}), '
            f'dropped_exam={dropped_exam[:10]} ({len(dropped_exam)})'
        )

    # 6. Legacy 10 overlapping project courses to delete (only after zero-drop verified)
    course_deletes = [
        {
            '_id': str(c['_id']),
            'docId': _course_doc_id(c),
            'title': str(c.get('title') or ''),
            'kind': str((c.get('dtoj') or {}).get('kind') or ''),
        }
        for c in mergeable_courses
    ]
    delete_ids = {d['_id'] for d in course_deletes}
    delete_doc_ids = {d['docId'] for d in course_deletes}

    # 7. Rebuild domain.dtojTraining.order idempotently (never disturbs C++/Python/protected order)
    existing_doc_ids_after = (
        {_course_doc_id(c) for c in trainings if str(c['_id']) not in delete_ids}
        | set(staged_course_ids_in_order)
    )
    old_order = [str(x) for x in (domain_dtoj.get('order') or [])]
    staged_set = set(staged_course_ids_in_order)
    # Keep non-deleted, non-staged order entries in their exact relative order,
    # and insert Scratch standard courses cleanly right before the first protected Scratch course (or at end).
    preserved_order = [
        oid for oid in old_order
        if oid in existing_doc_ids_after and oid not in staged_set and oid not in delete_doc_ids
    ]
    protected_scratch_doc_ids = {
        _course_doc_id(c) for c in protected_courses
        if str((c.get('dtoj') or {}).get('language') or '').lower() == 'scratch'
    }
    insert_at = len(preserved_order)
    for idx, oid in enumerate(preserved_order):
        if oid in protected_scratch_doc_ids:
            insert_at = idx
            break
    new_order = preserved_order[:insert_at] + staged_course_ids_in_order + preserved_order[insert_at:]
    order_changed = (new_order != old_order)

    # 8. Orphaned document.status (docType: 40 ONLY) for deleted legacy Scratch courses
    enrolled_by_id = snapshot.get('statusRecordCountByCourseId') or {}
    orphaned_status_ids = sorted(
        cid for cid in enrolled_by_id.keys()
        if cid in delete_doc_ids or cid in delete_ids
    )

    summary = {
        'zeroDropVerified': True,
        'droppedLegacyCount': len(dropped_legacy),
        'droppedExamPracticalCount': len(dropped_exam),
        'totalScratchProblems': len(scratch_problems),
        'difficultyZeroRemaining': sum(1 for d in final_diff_by_pid.values() if not (1 <= d <= 5)),
        'difficultyDistributionAfter': {str(k): diff_dist_after[k] for k in range(1, 6)},
        'oldMergeableScratchCourses': len(mergeable_courses),
        'oldMergeableUniquePids': len(legacy_unique_pids),
        'absorbedOldCoursesToDelete': len(course_deletes),
        'examPracticalDualRouted': len(exam_practical_pids),
        'examOfficialPracticalCount': len(exam_official_practical_pids),
        'examMockExcludedFromOfficial': len(exam_mock_practical_pids),
        'examObjectivePreservedUntouched': len(exam_objective_pids),
        'newStandardCoursesTotal': len(course_upserts),
        'newStandardCoursesCreated': sum(1 for c in course_upserts if c['mode'] == 'insert'),
        'newStandardCoursesReused': sum(1 for c in course_upserts if c['mode'] == 'update'),
        'newStandardCoursesChanged': sum(1 for c in course_upserts if c['changed']),
        'newStandardUniquePids': len(new_standard_pids),
        'protectedCoursesUntouched': len(protected_courses),
        'problemUpdatesTotal': len(problem_updates),
        'difficultyZeroFilled': diff_zero_filled,
        'officialTagAdded': official_tag_added,
        'primaryTagAdded': primary_tag_added,
        'hotspotTotals': dict(hotspot_totals),
        'hotspotChaptersCount': hotspot_chapters,
        'oldOrderCount': len(old_order),
        'newOrderCount': len(new_order),
        'orderChanged': order_changed,
        'orphanedStatusCourseIdsToClean': len(orphaned_status_ids),
        'stageReport': stage_report,
        'deletedCourses': course_deletes,
        'orphanedStatusIds': orphaned_status_ids,
    }
    return ScratchRefactorPlan(
        problem_updates=problem_updates,
        course_upserts=course_upserts,
        course_deletes=course_deletes,
        new_order=new_order,
        order_changed=order_changed,
        orphaned_status_ids_to_clean=orphaned_status_ids,
        summary=summary,
    )


def simulate_apply_in_memory(snapshot: dict, plan: ScratchRefactorPlan) -> dict:
    """Apply a ScratchRefactorPlan to an in-memory snapshot to verify round-2 idempotency."""
    post = copy.deepcopy(snapshot)
    upd_by_id = {u['docId']: u for u in plan.problem_updates}
    for p in post.get('scratchProblems') or []:
        u = upd_by_id.get(int(p['docId']))
        if u:
            if 'tag' in u:
                p['tag'] = list(u['tag'])
            if 'difficulty' in u:
                p['difficulty'] = u['difficulty']

    delete_ids = {d['_id'] for d in plan.course_deletes}
    trainings = [c for c in (post.get('trainings') or []) if str(c['_id']) not in delete_ids]
    by_id = {str(c['_id']): c for c in trainings}
    for cu in plan.course_upserts:
        if cu['mode'] == 'update' and cu['_id'] in by_id:
            by_id[cu['_id']]['dag'] = copy.deepcopy(cu['dag'])
            by_id[cu['_id']]['dtoj'] = copy.deepcopy(cu['dtoj'])
        elif cu['mode'] == 'insert':
            trainings.append({
                '_id': cu['_id'],
                'docId': cu['docId'],
                'domainId': cu['domainId'],
                'owner': cu['owner'],
                'title': cu['title'],
                'content': cu['content'],
                'description': cu['description'],
                'attend': cu['attend'],
                'pin': cu['pin'],
                'dag': copy.deepcopy(cu['dag']),
                'dtoj': copy.deepcopy(cu['dtoj']),
            })
    post['trainings'] = trainings
    post.setdefault('domainDtojTraining', {})['order'] = list(plan.new_order)
    status_map = post.get('statusRecordCountByCourseId') or {}
    for oid in plan.orphaned_status_ids_to_clean:
        status_map.pop(oid, None)
    return post


FETCH_SNAPSHOT_JS = r"""
function asciiJson(o) {
  return JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
}
const domainDoc = db.domain.findOne({_id: 'system'}, {dtojTraining: 1});
const trainings = db.document.find(
  {docType: 40},
  {_id: 1, docId: 1, domainId: 1, title: 1, content: 1, description: 1, owner: 1, attend: 1, pin: 1, dag: 1, dtoj: 1}
).toArray().map(c => Object.assign({}, c, {_id: String(c._id), docId: String(c.docId || c._id)}));

const scratchCoursePids = new Set();
for (const c of trainings) {
  if (((c.dtoj || {}).language || '').toLowerCase() === 'scratch') {
    for (const ch of (c.dag || [])) {
      for (const pid of (ch.pids || [])) scratchCoursePids.add(Number(pid));
    }
  }
}

const scratchProblems = [];
const seen = new Set();
db.document.find(
  {domainId: 'system', docType: 10},
  {docId: 1, pid: 1, title: 1, tag: 1, difficulty: 1, config: 1, content: 1, dtoj: 1}
).forEach(p => {
  const did = Number(p.docId);
  const tags = Array.isArray(p.tag) ? p.tag : [];
  const isSc = scratchCoursePids.has(did)
    || ((p.dtoj || {}).language === 'scratch')
    || tags.some(t => /scratch|图形化/i.test(String(t)));
  if (!isSc || seen.has(did)) return;
  seen.add(did);
  const contentStr = typeof p.content === 'string' ? p.content.slice(0, 600) : '';
  scratchProblems.push({
    docId: did,
    pid: p.pid || null,
    title: p.title || '',
    tag: tags,
    difficulty: p.difficulty === undefined ? null : p.difficulty,
    config: p.config === undefined ? null : p.config,
    contentSummary: {snippet: contentStr},
  });
});

const statusAgg = db['document.status'].aggregate([
  {$match: {docType: 40}},
  {$group: {_id: '$docId', count: {$sum: 1}}}
]).toArray();
const statusById = {};
for (const r of statusAgg) statusById[String(r._id)] = r.count;

print('__SC_REFACTOR_SNAP__' + asciiJson({
  domainDtojTraining: domainDoc ? domainDoc.dtojTraining : {},
  trainings,
  scratchProblems,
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
    const $set = {};
    if (u.tag !== undefined) $set.tag = u.tag;
    if (u.difficulty !== undefined) $set.difficulty = u.difficulty;
    return {
      updateOne: {
        filter: {domainId: 'system', docType: 10, docId: u.docId},
        update: {$set}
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
      {_id: oid, docType: 40, 'dtoj.language': 'scratch'},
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
    'dtoj.language': 'scratch',
    title: {$in: payload.allowedDeleteTitles},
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

print('__SC_APPLY_RES__' + asciiJson({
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
    remote_js = f'/tmp/hydro_sc_refactor_{tag}.js'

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

    marker = '__END_SC_REFACTOR_88341__'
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


def print_summary(plan: ScratchRefactorPlan) -> None:
    s = plan.summary
    print('=== Scratch M2 Course Refactor Plan Summary ===')
    print(f"Zero-drop check              : {'PASS' if s['zeroDropVerified'] else 'FAIL'} (droppedLegacy={s['droppedLegacyCount']}, droppedExam={s['droppedExamPracticalCount']})")
    print(f"Scratch problems total       : {s['totalScratchProblems']} | diff0Remaining={s['difficultyZeroRemaining']} | diff1~5={s['difficultyDistributionAfter']}")
    print(f"Old mergeable courses        : {s['oldMergeableScratchCourses']} ({s['oldMergeableUniquePids']} unique pids) -> delete={s['absorbedOldCoursesToDelete']}")
    print(f"Exam practical dual-routed   : {s['examPracticalDualRouted']} (official={s['examOfficialPracticalCount']}, mockExcluded={s['examMockExcludedFromOfficial']}, objPreserved={s['examObjectivePreservedUntouched']})")
    print(f"New Scratch standard courses : {s['newStandardCoursesTotal']} (created={s['newStandardCoursesCreated']}, reused={s['newStandardCoursesReused']}, changed={s['newStandardCoursesChanged']}, uniquePids={s['newStandardUniquePids']})")
    print(f"Protected courses untouched  : {s['protectedCoursesUntouched']}")
    print(f"Problem updates              : {s['problemUpdatesTotal']} (diff0Filled={s['difficultyZeroFilled']}, officialAdded={s['officialTagAdded']}, primaryTagAdded={s['primaryTagAdded']})")
    print(f"Hotspot official counts      : {s['hotspotTotals']} across {s['hotspotChaptersCount']} chapters")
    print(f"dtojTraining.order           : {s['oldOrderCount']} -> {s['newOrderCount']} (changed={s['orderChanged']}) | orphanedStatus40={s['orphanedStatusCourseIdsToClean']}")
    print('--- Scratch 4-Stage 8-Course Standard Modules ---')
    for c in s['stageReport']:
        chs = ', '.join(f"{ch['title']}({ch['count']})" for ch in c['chapters'])
        print(f"  [S{c['stage']}] {c['title']} ({c['mode']}, {c['problemCount']}题, {c['chapterCount']}章): {chs}")


def main() -> int:
    parser = argparse.ArgumentParser(description='Refactor Scratch training courses & hygiene tags/difficulties.')
    parser.add_argument('--dry-run', action='store_true', help='Preview plan and verify invariants without writing')
    parser.add_argument('--verify-idempotent', action='store_true', help='In offline mode, simulate apply + re-run and assert changed=0')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--snapshot-json', default='', help='Offline simulation using scratch_snapshot.json')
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
        plan = build_scratch_refactor_plan(snapshot)
        print_summary(plan)
        if args.verify_idempotent:
            post_snap = simulate_apply_in_memory(snapshot, plan)
            plan2 = build_scratch_refactor_plan(post_snap)
            s2 = plan2.summary
            changed2 = (
                s2['problemUpdatesTotal']
                + s2['newStandardCoursesCreated']
                + s2['newStandardCoursesChanged']
                + s2['absorbedOldCoursesToDelete']
                + (1 if s2['orderChanged'] else 0)
                + s2['orphanedStatusCourseIdsToClean']
            )
            print(f"[IDEMPOTENCY CHECK] Round-2 changed={changed2} (probUpd={s2['problemUpdatesTotal']}, courseChanged={s2['newStandardCoursesChanged']}, del={s2['absorbedOldCoursesToDelete']}, orderChanged={s2['orderChanged']})")
            if changed2 != 0:
                raise RuntimeError(f'Idempotency check FAILED: round-2 changed={changed2}')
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
    snapshot = _extract_marked_json(snap_out, '__SC_REFACTOR_SNAP__')
    plan = build_scratch_refactor_plan(snapshot)
    print_summary(plan)

    if args.report_json:
        with open(args.report_json, 'w', encoding='utf-8') as f:
            json.dump(plan.summary, f, ensure_ascii=False, indent=2)

    if args.dry_run:
        print('[DRY-RUN] No database writes performed.')
        return 0

    ts = time.strftime('%Y%m%d_%H%M%S')
    backup_path = args.backup_out or os.path.join(
        tempfile.gettempdir(), f'hydro_scratch_refactor_backup_{ts}.json'
    )
    with open(backup_path, 'w', encoding='utf-8') as f:
        json.dump(snapshot, f, ensure_ascii=False, indent=2)
    print(f'[BACKUP] Pre-apply snapshot saved to {backup_path}')

    payload = {
        'problemUpdates': plan.problem_updates,
        'courseUpserts': plan.course_upserts,
        'deleteIds': [d['_id'] for d in plan.course_deletes],
        'allowedDeleteTitles': sorted(MERGEABLE_OLD_SCRATCH_TITLES),
        'orphanedStatusIds': plan.orphaned_status_ids_to_clean,
        'newOrder': plan.new_order,
        'orderChanged': plan.order_changed,
    }
    apply_js = APPLY_PAYLOAD_JS.replace('__PAYLOAD__', json.dumps(payload, ensure_ascii=False))
    apply_out = run_js(apply_js)
    res = _extract_marked_json(apply_out, '__SC_APPLY_RES__')
    print('=== Apply Result ===')
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
