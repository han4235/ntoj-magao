"""导题流水线联动题解生成与基于题解的标签/等级/难度终评。

职责：
1. 在标程通过测试数据验收后，复用 ai-server 既定题解规范（C++ solution / Python solution_python）
   结合已跑通的标程在内存中生成规范题解（绝不落盘到 work_* 题包目录，不进入导入 zip）。
2. 若原题无原站官方难度标记，基于【题面 + 已跑通标程 + 规范题解】对照 steps/03-gesp.md 与 5 阶段标准细粒度标签表，
   重新终评细粒度算法标签（primary_tag + tags）、gesp_level、difficulty 与 difficulty_reason，并原地回写 work_*/problem.yaml。
3. 若原题已有原站官方难度标记，跳过额外终评调用，原地归一化 problem.yaml 已有知识点标签。
4. 返回 {pid: {content, language, difficulty, gespLevel, tags, difficultyReason}} 供 jobs.py 在题目写入 Hydro 后
   自动发布为该题的置顶题解，并作为后续复核的深度依据留存在任务 payload 中。
"""
import asyncio
import json
import re
from pathlib import Path

from app.ojimport_spec import (
    GESP_TAG_RE,
    KNOWLEDGE_TAG_MAX,
    SPEC_ROOT as OJIMPORT_SPEC_ROOT,
    extract_official_difficulty,
    gesp_tag,
    validate_programming_difficulty,
)
from app.skills.base import SkillContext
from app.tag_taxonomy import (
    compact_taxonomy_markdown,
    has_out_of_gesp_tag,
    is_meta_tag,
    resolve_knowledge_tags,
)

_DIFF_REFINE_JSON_HINT = """你是 Hydro-magao ai-server 的编程题细粒度算法标签、GESP 定级与 OJ 难度终评器。
你已拿到本题的完整题面、已跑通全部测试数据的标准程序，以及按既定规范写出的完整题解。
请严格对照下方【5 阶段标准细粒度标签表】与 `steps/03-gesp.md` 的【第一步：定级（知识点大纲 + 思维深度双维定级）】和【第二步：定难（OJ 七级制）】标准，结合题解中的核心算法建模、思维转化步数、复杂度与标程实现细节，给出最终评定。

只输出一个合法 JSON 对象（字符串内反斜杠须正确转义，尽量少用 LaTeX 反斜杠），不要解释，不要 markdown 代码围栏：
{"primary_tag": "01背包", "tags": ["01背包", "动态规划"], "gesp_level": 6, "difficulty_reason": "基于题解与标程的核心算法、思维深度定级依据，以及知识+思考+实现三维定难依据及对标母题", "difficulty": 3}

说明：
- `primary_tag` 必填：必须从下方 5 阶段标准细粒度标签表中原样选取 1 个最核心的算法/数据结构考点（与已跑通标程和题解完全一致）。
- `tags` 必填：1~4 个知识点标签，首位为 `primary_tag`，其余为次要细粒度考点或所属大类；严禁自造词表外标签，高阶算法题不要混入「循环累加与最值/基础条件判断/数组遍历与统计」等底层语法噪音，不要把 `GESPX级` / `Python` / `CSP-J` / `官方真题` 等元数据写入 `tags`。
- 若输入明确写着「非 GESP 题（不调整 GESP 等级）」，`gesp_level` 填 `null`。
- 若输入包含「初评 GESP 等级」，请重点核查是否只看表层语法而低估/高估了思维深度，按 1~8 级思维深度剖析卡校准 `gesp_level`（1~8 整数）；若 C++ 题目的核心算法明确超出 GESP 八级大纲（如单调栈、单调队列、离散化、01BFS、折半搜索、拓扑排序与DAG、SPFA与负环次短路、线段树基础、权值线段树、扫描线、可持久化线段树、树状数组、ST表、笛卡尔树、平衡树、分块、莫队、树链剖分、基环树、分层图最短路、差分约束、强连通分量、2-SAT、割点与桥、二分图匹配、最大流与最小割、费用流、树上背包、换根DP、状压DP、数位DP、概率期望DP、单调队列优化DP、斜率优化DP、KMP、字符串哈希、字典树Trie、01Trie、马拉车、AC自动机、后缀结构、逆元与欧拉定理、卡特兰数与特殊计数、容斥原理、扩展欧几里得与CRT、矩阵快速幂、高斯消元、概率与期望、博弈论、计算几何、三分、反悔贪心等），可将 `gesp_level` 设为 `null`。"""


def _read_yaml_meta(yaml_path: Path) -> tuple[str, str, list[str], int]:
    """从 problem.yaml 读取 pid、title、tags 和当前 difficulty。"""
    text = yaml_path.read_text(encoding='utf-8')
    pid = ''
    title = ''
    tags: list[str] = []
    difficulty = 0
    in_tag = False
    for line in text.splitlines():
        if line.startswith('pid:'):
            in_tag = False
            pid = line.split(':', 1)[1].strip().strip('"').strip("'")
        elif line.startswith('title:'):
            in_tag = False
            raw = line.split(':', 1)[1].strip()
            try:
                title = str(json.loads(raw))
            except ValueError:
                title = raw.strip('"').strip("'")
        elif line.startswith('tag:'):
            in_tag = True
        elif line.startswith('difficulty:'):
            in_tag = False
            val = line.split(':', 1)[1].strip()
            if val.isdigit():
                difficulty = int(val)
        elif in_tag and line.lstrip().startswith('- '):
            raw = line.lstrip()[2:].strip()
            try:
                tags.append(str(json.loads(raw)))
            except ValueError:
                tags.append(raw.strip('"').strip("'"))
        elif line and not line[0].isspace():
            in_tag = False
    return pid, title, tags, difficulty


def _extract_gesp_level_from_tags(tags: list[str]) -> int | None:
    for tag in tags:
        m = GESP_TAG_RE.match(str(tag).strip())
        if m:
            token = m.group(1)
            return int(token) if token.isdigit() else ('一二三四五六七八'.index(token) + 1)
    return None


def _merge_yaml_tags(
    existing_tags: list[str],
    new_gesp_level: int | None = None,
    new_knowledge_tags: list[str] | None = None,
    clear_gesp_tag: bool = False,
) -> list[str]:
    """合并校准后的知识点标签、竞赛/语言元数据标签与 GESP 等级标签。"""
    cleaned_existing = [str(t).strip() for t in existing_tags if str(t).strip()]
    is_python = 'Python' in cleaned_existing
    existing_gesp = [t for t in cleaned_existing if GESP_TAG_RE.match(t)]
    other_meta = [t for t in cleaned_existing if is_meta_tag(t) and not GESP_TAG_RE.match(t)]
    existing_knowledge = [t for t in cleaned_existing if not is_meta_tag(t)]

    knowledge = [
        str(t).strip()
        for t in (new_knowledge_tags or [])
        if str(t).strip() and not is_meta_tag(str(t).strip())
    ]
    if not knowledge:
        knowledge = existing_knowledge

    if clear_gesp_tag:
        gesp_tags: list[str] = []
    elif new_gesp_level is not None:
        gesp_tags = [gesp_tag(new_gesp_level)]
    else:
        gesp_tags = existing_gesp

    if is_python:
        prefix = [t for t in ('Python', '编程题') if t in other_meta]
        suffix_meta = [t for t in other_meta if t not in ('Python', '编程题')]
        merged = prefix + knowledge + suffix_meta + gesp_tags
    else:
        merged = knowledge + other_meta + gesp_tags

    deduped: list[str] = []
    for t in merged:
        if t and t not in deduped:
            deduped.append(t)
    return deduped


def _update_yaml_meta(
    yaml_path: Path,
    difficulty: int,
    new_gesp_level: int | None = None,
    new_knowledge_tags: list[str] | None = None,
    clear_gesp_tag: bool = False,
) -> list[str]:
    """原地更新 problem.yaml 的 difficulty 与 tag 字段，返回回写后的最终标签列表。"""
    lines = yaml_path.read_text(encoding='utf-8').splitlines()
    existing_tags: list[str] = []
    tag_indent = '  '
    in_tag = False
    for line in lines:
        if line.startswith('tag:'):
            in_tag = True
            continue
        if in_tag and line.lstrip().startswith('- '):
            tag_indent = line[:len(line) - len(line.lstrip())] or '  '
            raw = line.lstrip()[2:].strip()
            try:
                existing_tags.append(str(json.loads(raw)))
            except ValueError:
                existing_tags.append(raw.strip('"').strip("'"))
            continue
        if line and not line[0].isspace():
            in_tag = False

    final_tags = _merge_yaml_tags(
        existing_tags,
        new_gesp_level=new_gesp_level,
        new_knowledge_tags=new_knowledge_tags,
        clear_gesp_tag=clear_gesp_tag,
    )

    updated_diff = False
    updated_tags = False
    out: list[str] = []
    in_tag = False
    for line in lines:
        if line.startswith('tag:'):
            in_tag = True
            updated_tags = True
            if final_tags:
                out.append('tag:')
                for t in final_tags:
                    out.append(f'{tag_indent}- {json.dumps(t, ensure_ascii=False)}')
            else:
                out.append('tag: []')
            continue
        if in_tag and line.lstrip().startswith('- '):
            continue
        if line and not line[0].isspace():
            in_tag = False
        if line.startswith('difficulty:'):
            out.append(f'difficulty: {difficulty}')
            updated_diff = True
        else:
            out.append(line)
    if not updated_tags and final_tags:
        out.append('tag:')
        for t in final_tags:
            out.append(f'{tag_indent}- {json.dumps(t, ensure_ascii=False)}')
    if not updated_diff:
        out.append(f'difficulty: {difficulty}')
    yaml_path.write_text('\n'.join(out) + '\n', encoding='utf-8')
    return final_tags


def _difficulty_refine_system(language: str = 'cpp') -> str:
    step03 = (OJIMPORT_SPEC_ROOT / 'steps/03-gesp.md').read_text(encoding='utf-8')
    marker = '## 第一步：定级'
    section = step03[step03.index(marker):] if marker in step03 else step03
    taxonomy_md = compact_taxonomy_markdown(include_python=(language == 'python'))
    return (
        f'{_DIFF_REFINE_JSON_HINT}\n\n---\n\n'
        f'## 5 阶段标准细粒度标签表（primary_tag 与 tags 必须严格从此表选取）\n\n'
        f'{taxonomy_md}\n\n---\n\n{section}'
    )


def _parse_json_loose(raw: str) -> dict:
    text = (raw or '').strip()
    if text.startswith('```'):
        text = re.sub(r'^```(?:json)?\s*', '', text)
        text = re.sub(r'\s*```$', '', text)
    start, end = text.find('{'), text.rfind('}')
    if start < 0 or end <= start:
        raise ValueError('难度终评未返回 JSON')
    blob = text[start:end + 1]
    try:
        data = json.loads(blob)
    except json.JSONDecodeError:
        fixed = re.sub(r'(?<!\\)\\(?![\\"/bfnrtu])', r'\\\\', blob)
        data = json.loads(fixed)
    if not isinstance(data, dict):
        raise ValueError('难度终评 JSON 根不是对象')
    return data


async def _generate_cpp_solution(
    ctx: SkillContext,
    pid: str,
    title: str,
    statement: str,
    std_cpp: str,
    logs: list[str],
    *,
    difficulty: int | None = None,
    tags: list[str] | None = None,
) -> tuple[str | None, str]:
    from app.skills.problem_solution import (
        MAX_FIX_ROUNDS,
        _REPAIR_PROMPT,
        _humanize_pass,
        _strip_outer_fence,
        _user_prompt,
        extract_subtask_info,
        issues_of,
        select_solution_mode,
        verify_cpp_blocks,
    )
    from app.solution_spec import bundle_missing as solution_bundle_missing, solution_llm_system

    missing = solution_bundle_missing()
    if missing:
        return None, f'C++ 题解规范材料缺失: {", ".join(missing[:3])}'

    mode, is_gesp_1_to_3 = select_solution_mode(statement, difficulty, tags)
    has_subtasks, special_props = extract_subtask_info(statement)
    scratch_root = ctx.work_root / '_auto_solution_scratch'
    scratch_root.mkdir(parents=True, exist_ok=True)
    user_text = (
        _user_prompt(
            pid,
            title,
            statement,
            mode=mode,
            is_gesp_1_to_3=is_gesp_1_to_3,
            difficulty=difficulty,
            tags=tags,
            has_subtasks=has_subtasks,
            special_props=special_props,
        )
        + '\n\n以下是本题已通过全部测试数据验证的标准 C++ 参考程序，请确保你的讲解思路与代码实现与其保持一致（保留完整 NOI 规范并补充清晰中文注释；单组输入直接写 `cin >> ...;`）：\n\n'
        + f'```cpp\n{std_cpp.strip()}\n```'
    )
    messages = [
        {'role': 'system', 'content': solution_llm_system(mode=mode)},
        {'role': 'user', 'content': user_text},
    ]
    issues: list[str] = []
    draft_md: str | None = None
    for attempt in range(1, MAX_FIX_ROUNDS + 1):
        raw = await asyncio.to_thread(ctx.llm.chat, messages)
        md = _strip_outer_fence(raw)
        issues = issues_of(
            md,
            pid,
            mode=mode,
            is_gesp_1_to_3=is_gesp_1_to_3,
            has_subtasks=has_subtasks,
            special_props=special_props,
        )
        if not issues:
            issues.extend(await asyncio.to_thread(verify_cpp_blocks, md, statement, scratch_root))
        if not issues:
            draft_md = md
            break
        if attempt == MAX_FIX_ROUNDS:
            break
        messages.append({'role': 'assistant', 'content': raw})
        messages.append({
            'role': 'user',
            'content': _REPAIR_PROMPT.format(issues='\n'.join(f'- {i}' for i in issues)),
        })
    if not draft_md:
        return None, 'C++ 规范题解未通过校验: ' + '；'.join(issues)

    # 在隔离临时目录跑润色，绝不向 work_* 题包目录写入任何题解文件
    polish_ctx = SkillContext(ctx.job_id, scratch_root, ctx.options, ctx.llm)
    polished = await _humanize_pass(
        polish_ctx,
        draft_md,
        pid,
        logs,
        mode=mode,
        is_gesp_1_to_3=is_gesp_1_to_3,
        has_subtasks=has_subtasks,
        special_props=special_props,
    )
    return polished, ''


async def _generate_python_solution(
    ctx: SkillContext, pid: str, title: str, statement: str, std_py: str,
) -> tuple[str | None, str]:
    from app.skills.python_problem_solution import (
        MAX_FIX_ROUNDS,
        REPAIR_PROMPT,
        _strip_outer_fence,
        _user_prompt,
        issues_of_python,
    )
    from app.solution_python_spec import bundle_missing as py_solution_bundle_missing, solution_llm_system

    missing = py_solution_bundle_missing()
    if missing:
        return None, f'Python 题解规范材料缺失: {", ".join(missing[:3])}'

    user_text = (
        _user_prompt(pid, title, statement)
        + '\n\n以下是本题已通过全部测试数据验证的标准 Python 3 参考程序，请确保你的讲解思路与代码实现与其保持一致：\n\n'
        + f'```python\n{std_py.strip()}\n```'
    )
    messages = [
        {'role': 'system', 'content': solution_llm_system()},
        {'role': 'user', 'content': user_text},
    ]
    issues: list[str] = []
    for attempt in range(1, MAX_FIX_ROUNDS + 1):
        raw = await asyncio.to_thread(ctx.llm.chat, messages)
        md = _strip_outer_fence(raw)
        issues = issues_of_python(md, pid)
        if not issues:
            return md, ''
        if attempt == MAX_FIX_ROUNDS:
            break
        messages.append({'role': 'assistant', 'content': raw})
        messages.append({
            'role': 'user',
            'content': REPAIR_PROMPT.format(issues='\n'.join(f'- {i}' for i in issues)),
        })
    return None, 'Python 规范题解未通过校验: ' + '；'.join(issues)


async def _refine_difficulty_from_solution(
    ctx: SkillContext,
    pid: str,
    title: str,
    tags: list[str],
    statement: str,
    std_code: str,
    language: str,
    solution_md: str,
    initial_difficulty: int,
    initial_gesp_level: int | None = None,
) -> tuple[int, int | None, list[str], str, str]:
    """基于题面 + 已跑通标程 + 规范题解做细粒度标签、GESP 等级与 OJ 难度终评。

    返回 (difficulty, gesp_level, refined_knowledge_tags, reason, error)。
    """
    code_lang = 'python' if language == 'python' else 'cpp'
    gesp_hint = (
        f'初评 GESP 等级：{initial_gesp_level} 级（请结合题解中的思维深度校准 1~8 级；若核心算法明确超出 GESP 八级大纲可填 null）'
        if initial_gesp_level is not None
        else '非 GESP 题（不调整 GESP 等级，gesp_level 请填 null）'
    )
    user_text = (
        f'题号：{pid}\n'
        f'标题：{title}\n'
        f'已有标签：{", ".join(tags)}\n'
        f'{gesp_hint}\n'
        f'初评 OJ 难度：{initial_difficulty}\n\n'
        f'## 题面\n{statement[:12000]}\n\n'
        f'## 已通过全部测试数据的标准程序\n```{code_lang}\n{std_code.strip()}\n```\n\n'
        f'## 规范题解（含建模、思路推导、复杂度与易错点）\n{solution_md[:18000]}'
    )
    messages = [
        {'role': 'system', 'content': _difficulty_refine_system(code_lang)},
        {'role': 'user', 'content': user_text},
    ]
    issues: list[str] = []
    for attempt in range(1, 3):
        raw = await asyncio.to_thread(ctx.llm.chat, messages)
        try:
            data = _parse_json_loose(raw)
        except ValueError as exc:
            issues = [str(exc)]
        else:
            reason = str(data.get('difficulty_reason') or '').strip()
            has_tag_fields = ('tags' in data) or ('primary_tag' in data)
            refined_tags: list[str] = []
            tag_issues: list[str] = []
            if has_tag_fields:
                raw_primary = str(data.get('primary_tag') or '').strip() or None
                raw_tags_val = data.get('tags')
                if raw_tags_val is None:
                    raw_tags_list: list[str] = []
                elif isinstance(raw_tags_val, list):
                    raw_tags_list = [str(x).strip() for x in raw_tags_val if str(x).strip()]
                else:
                    raw_tags_list = []
                    tag_issues.append('tags 必须是字符串数组，包含 1~4 个标准知识点标签')
                if not tag_issues:
                    refined_tags, tag_issues = resolve_knowledge_tags(
                        raw_tags_list,
                        primary_tag=raw_primary,
                        language=code_lang,
                        max_tags=KNOWLEDGE_TAG_MAX,
                    )
            else:
                # 兼容仅返回 gesp_level/difficulty_reason/difficulty 的历史 mock：平滑归一化已有标签
                fallback_tags, _ = resolve_knowledge_tags(
                    tags,
                    language=code_lang,
                    max_tags=KNOWLEDGE_TAG_MAX,
                )
                refined_tags = fallback_tags

            refined_level = initial_gesp_level
            if initial_gesp_level is not None:
                raw_lv = data.get('gesp_level')
                if raw_lv is None and has_out_of_gesp_tag(refined_tags):
                    refined_level = None
                else:
                    if isinstance(raw_lv, str) and raw_lv.strip().isdigit():
                        raw_lv = int(raw_lv.strip())
                    if isinstance(raw_lv, int) and not isinstance(raw_lv, bool) and 1 <= raw_lv <= 8:
                        refined_level = raw_lv

            diff, diff_issues = validate_programming_difficulty(
                data.get('difficulty'),
                gesp_level=refined_level,
                tags=None if initial_gesp_level is not None else tags,
                difficulty_reason=reason,
            )
            issues = [*tag_issues, *diff_issues]
            if not issues:
                return diff, refined_level, refined_tags, reason, ''
        if attempt == 2:
            break
        messages.append({'role': 'assistant', 'content': raw})
        messages.append({
            'role': 'user',
            'content': '上一版终评未通过校验：\n' + '\n'.join(f'- {i}' for i in issues) + '\n请修正后只输出合法 JSON。',
        })
    return initial_difficulty, initial_gesp_level, [], '', '；'.join(issues)


async def enrich_work_dirs_with_solutions(
    ctx: SkillContext,
    work_dirs: list[Path],
    language: str,
    source_text: str,
    logs: list[str],
    warnings: list[str],
) -> dict[str, dict]:
    """为已通过标程验收的编程题工作目录生成规范题解并基于题解终评标签、等级与难度。

    - 不向 work_dir 写入任何题解文件（确保 packs.zip 不包含题解）。
    - 若原题无原站官方难度，用终评细粒度标签、GESP 等级与难度回写 work_dir/problem.yaml。
    - 若原题已有原站官方难度，跳过额外 LLM 终评调用，原地归一化 problem.yaml 已有知识点标签。
    - 返回 {pid: {'content': md, 'language': lang, 'difficulty': int, 'gespLevel': int | None, 'tags': list[str], 'difficultyReason': str}}。
    """
    if not work_dirs or not ctx.llm or not ctx.llm.configured():
        return {}
    official_diff = extract_official_difficulty(source_text) if len(work_dirs) == 1 else None
    lang = 'python' if language == 'python' else 'cpp'
    solutions: dict[str, dict] = {}
    ctx.report_progress('生成规范题解并终评难度', 0, len(work_dirs))

    for index, work_dir in enumerate(work_dirs, 1):
        yaml_path = work_dir / 'problem.yaml'
        md_path = work_dir / 'problem_zh.md'
        std_path = work_dir / ('std.py' if lang == 'python' else 'std.cpp')
        if not (yaml_path.is_file() and md_path.is_file() and std_path.is_file()):
            ctx.report_progress('生成规范题解并终评难度', index, len(work_dirs))
            continue
        pid, title, tags, cur_diff = _read_yaml_meta(yaml_path)
        if not pid:
            ctx.report_progress('生成规范题解并终评难度', index, len(work_dirs))
            continue
        statement = md_path.read_text(encoding='utf-8', errors='replace').strip()
        std_code = std_path.read_text(encoding='utf-8', errors='replace').strip()

        try:
            if lang == 'python':
                sol_md, sol_err = await _generate_python_solution(ctx, pid, title, statement, std_code)
            else:
                sol_md, sol_err = await _generate_cpp_solution(
                    ctx, pid, title, statement, std_code, logs, difficulty=cur_diff, tags=tags,
                )
        except Exception as exc:
            sol_md, sol_err = None, str(exc)

        if sol_err or not sol_md:
            warnings.append(f'题目 {pid} 规范题解生成失败（保留初评难度 {cur_diff}，不影响入库）：{sol_err}')
            logs.append(f'auto_solution: {pid} 题解生成失败，降级保留初评难度 {cur_diff}')
            ctx.report_progress('生成规范题解并终评难度', index, len(work_dirs))
            continue

        logs.append(f'auto_solution: {pid} 已按既定规范生成 {lang.upper()} 题解（{len(sol_md.splitlines())} 行）')
        initial_gesp = _extract_gesp_level_from_tags(tags)
        final_diff = cur_diff
        final_gesp = initial_gesp
        final_tags = list(tags)
        final_reason = ''
        if official_diff is not None:
            final_diff = official_diff
            final_reason = f'采信原站官方难度 {official_diff}（已附带规范题解留档）'
            norm_tags, norm_issues = resolve_knowledge_tags(
                tags, language=lang, max_tags=KNOWLEDGE_TAG_MAX,
            )
            norm_knowledge = norm_tags if (not norm_issues and norm_tags) else None
            expected_tags = _merge_yaml_tags(tags, new_knowledge_tags=norm_knowledge)
            if final_diff != cur_diff or expected_tags != tags:
                final_tags = _update_yaml_meta(
                    yaml_path,
                    final_diff,
                    new_knowledge_tags=norm_knowledge,
                )
                if expected_tags != tags:
                    logs.append(
                        f'auto_solution: {pid} 采信官方难度 {final_diff}，并归一化标签：{" / ".join(final_tags)}'
                    )
        else:
            try:
                refined_diff, refined_gesp, refined_knowledge_tags, refined_reason, refine_err = (
                    await _refine_difficulty_from_solution(
                        ctx, pid, title, tags, statement, std_code, lang, sol_md, cur_diff, initial_gesp,
                    )
                )
            except Exception as exc:
                refined_diff, refined_gesp, refined_knowledge_tags, refined_reason, refine_err = (
                    cur_diff, initial_gesp, [], '', str(exc)
                )
            if refine_err:
                warnings.append(f'题目 {pid} 基于题解的终评未通过校验（保留初评难度 {cur_diff}）：{refine_err}')
            else:
                final_diff = refined_diff
                final_gesp = refined_gesp
                final_reason = refined_reason
                clear_gesp = initial_gesp is not None and final_gesp is None
                changed_diff = final_diff != cur_diff
                changed_gesp = initial_gesp is not None and final_gesp != initial_gesp
                expected_tags = _merge_yaml_tags(
                    tags,
                    new_gesp_level=final_gesp if changed_gesp else None,
                    new_knowledge_tags=refined_knowledge_tags or None,
                    clear_gesp_tag=clear_gesp,
                )
                changed_tags = expected_tags != tags
                if changed_diff or changed_gesp or changed_tags:
                    final_tags = _update_yaml_meta(
                        yaml_path,
                        final_diff,
                        new_gesp_level=final_gesp if changed_gesp else None,
                        new_knowledge_tags=refined_knowledge_tags or None,
                        clear_gesp_tag=clear_gesp,
                    )
                    changes = []
                    if changed_tags:
                        changes.append(f'标签→[{"/".join(final_tags)}]')
                    if changed_gesp:
                        if final_gesp is None:
                            changes.append(f'GESP {initial_gesp}级→超纲(清空)')
                        else:
                            changes.append(f'GESP {initial_gesp}级→{final_gesp}级')
                    if changed_diff:
                        changes.append(f'难度 {cur_diff}→{final_diff}')
                    logs.append(f'auto_solution: {pid} 基于题解终评校准{"、".join(changes)}（{final_reason[:80]}）')
                else:
                    logs.append(f'auto_solution: {pid} 基于题解终评确认难度 {final_diff}')

        solutions[pid] = {
            'content': sol_md,
            'language': lang,
            'difficulty': final_diff,
            'gespLevel': final_gesp,
            'tags': final_tags,
            'difficultyReason': final_reason,
        }
        ctx.report_progress('生成规范题解并终评难度', index, len(work_dirs))

    return solutions
