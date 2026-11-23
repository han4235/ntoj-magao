"""导题流水线联动题解生成与基于题解的难度终评。

职责：
1. 在标程通过测试数据验收后，复用 ai-server 既定题解规范（C++ solution / Python solution_python）
   结合已跑通的标程在内存中生成规范题解（绝不落盘到 work_* 题包目录，不进入导入 zip）。
2. 若原题无原站官方难度标记，基于【题面 + 已跑通标程 + 规范题解】对照 steps/03-gesp.md 七级标准
   重新终评 difficulty 与 difficulty_reason，并原地更新 work_*/problem.yaml 的 difficulty。
3. 返回 {pid: {content, language, difficulty, difficulty_reason}} 供 jobs.py 在题目写入 Hydro 后
   自动发布为该题的置顶题解，并作为后续难度复核的深度依据留存在任务 payload 中。
"""
import asyncio
import json
import re
from pathlib import Path

from app.ojimport_spec import (
    GESP_TAG_RE,
    SPEC_ROOT as OJIMPORT_SPEC_ROOT,
    extract_official_difficulty,
    gesp_tag,
    validate_programming_difficulty,
)
from app.skills.base import SkillContext

_DIFF_REFINE_JSON_HINT = """你是 Hydro-magao ai-server 的编程题 GESP 定级与 OJ 难度终评器。
你已拿到本题的完整题面、已跑通全部测试数据的标准程序，以及按既定规范写出的完整题解。
请严格对照下方 `steps/03-gesp.md` 的【第一步：定级（知识点大纲 + 思维深度双维定级）】与【第二步：定难（OJ 七级制）】标准，结合题解中的问题建模、思维转化步数、复杂度与标程实现细节，给出最终评定。

只输出一个合法 JSON 对象（字符串内反斜杠须正确转义，尽量少用 LaTeX 反斜杠），不要解释，不要 markdown 代码围栏：
{"gesp_level": 5, "difficulty_reason": "基于题解与标程的知识点+思维深度定级依据，以及知识+思考+实现三维定难依据及对标母题", "difficulty": 3}

说明：
- 若输入明确写着「非 GESP 题（不调整 GESP 等级）」，`gesp_level` 填 `null`。
- 若输入包含「初评 GESP 等级」，请重点核查是否只看表层语法而低估/高估了思维深度，按 1~8 级思维深度剖析卡校准 `gesp_level`（1~8 整数）。"""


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


def _update_yaml_meta(yaml_path: Path, difficulty: int, new_gesp_level: int | None = None) -> None:
    """原地更新 problem.yaml 的 difficulty 字段，并在需要时同步替换 GESPX级 标签。"""
    lines = yaml_path.read_text(encoding='utf-8').splitlines()
    updated_diff = False
    new_tag_str = json.dumps(gesp_tag(new_gesp_level), ensure_ascii=False) if new_gesp_level else None
    out: list[str] = []
    in_tag = False
    for line in lines:
        if line.startswith('tag:'):
            in_tag = True
            out.append(line)
            continue
        if in_tag and line.lstrip().startswith('- '):
            raw = line.lstrip()[2:].strip()
            try:
                val = str(json.loads(raw))
            except ValueError:
                val = raw.strip('"').strip("'")
            if new_tag_str and GESP_TAG_RE.match(val):
                indent = line[:len(line) - len(line.lstrip())]
                out.append(f'{indent}- {new_tag_str}')
            else:
                out.append(line)
            continue
        if line and not line[0].isspace():
            in_tag = False
        if line.startswith('difficulty:'):
            out.append(f'difficulty: {difficulty}')
            updated_diff = True
        else:
            out.append(line)
    if not updated_diff:
        out.append(f'difficulty: {difficulty}')
    yaml_path.write_text('\n'.join(out) + '\n', encoding='utf-8')


def _difficulty_refine_system() -> str:
    step03 = (OJIMPORT_SPEC_ROOT / 'steps/03-gesp.md').read_text(encoding='utf-8')
    marker = '## 第一步：定级'
    section = step03[step03.index(marker):] if marker in step03 else step03
    return f'{_DIFF_REFINE_JSON_HINT}\n\n---\n\n{section}'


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
    ctx: SkillContext, pid: str, title: str, statement: str, std_cpp: str, logs: list[str],
) -> tuple[str | None, str]:
    from app.skills.problem_solution import (
        MAX_FIX_ROUNDS,
        _REPAIR_PROMPT,
        _humanize_pass,
        _strip_outer_fence,
        _user_prompt,
        issues_of,
    )
    from app.solution_spec import bundle_missing as solution_bundle_missing, solution_llm_system

    missing = solution_bundle_missing()
    if missing:
        return None, f'C++ 题解规范材料缺失: {", ".join(missing[:3])}'

    user_text = (
        _user_prompt(pid, title, statement)
        + '\n\n以下是本题已通过全部测试数据验证的标准 C++ 参考程序，请确保你的讲解思路与代码实现与其保持一致（可在保留逻辑前提下补充清晰中文注释）：\n\n'
        + f'```cpp\n{std_cpp.strip()}\n```'
    )
    messages = [
        {'role': 'system', 'content': solution_llm_system()},
        {'role': 'user', 'content': user_text},
    ]
    issues: list[str] = []
    draft_md: str | None = None
    for attempt in range(1, MAX_FIX_ROUNDS + 1):
        raw = await asyncio.to_thread(ctx.llm.chat, messages)
        md = _strip_outer_fence(raw)
        issues = issues_of(md, pid)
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
    scratch_root = ctx.work_root / '_auto_solution_scratch'
    scratch_root.mkdir(parents=True, exist_ok=True)
    polish_ctx = SkillContext(ctx.job_id, scratch_root, ctx.options, ctx.llm)
    polished = await _humanize_pass(polish_ctx, draft_md, pid, logs)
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
) -> tuple[int, int | None, str, str]:
    """基于题面 + 已跑通标程 + 规范题解做 GESP 等级与 OJ 难度终评，返回 (difficulty, gesp_level, reason, error)。"""
    code_lang = 'python' if language == 'python' else 'cpp'
    gesp_hint = (
        f'初评 GESP 等级：{initial_gesp_level} 级（请结合题解中的思维深度校准 1~8 级）'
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
        {'role': 'system', 'content': _difficulty_refine_system()},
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
            refined_level = initial_gesp_level
            if initial_gesp_level is not None:
                raw_lv = data.get('gesp_level')
                if isinstance(raw_lv, str) and raw_lv.strip().isdigit():
                    raw_lv = int(raw_lv.strip())
                if isinstance(raw_lv, int) and not isinstance(raw_lv, bool) and 1 <= raw_lv <= 8:
                    refined_level = raw_lv
            diff, issues = validate_programming_difficulty(
                data.get('difficulty'),
                gesp_level=refined_level,
                tags=None if initial_gesp_level is not None else tags,
                difficulty_reason=reason,
            )
            if not issues:
                return diff, refined_level, reason, ''
        if attempt == 2:
            break
        messages.append({'role': 'assistant', 'content': raw})
        messages.append({
            'role': 'user',
            'content': '上一版终评未通过校验：\n' + '\n'.join(f'- {i}' for i in issues) + '\n请修正后只输出合法 JSON。',
        })
    return initial_difficulty, initial_gesp_level, '', '；'.join(issues)


async def enrich_work_dirs_with_solutions(
    ctx: SkillContext,
    work_dirs: list[Path],
    language: str,
    source_text: str,
    logs: list[str],
    warnings: list[str],
) -> dict[str, dict]:
    """为已通过标程验收的编程题工作目录生成规范题解并基于题解终评难度。

    - 不向 work_dir 写入任何题解文件（确保 packs.zip 不包含题解）。
    - 若原题无原站官方难度，用终评难度回写 work_dir/problem.yaml。
    - 返回 {pid: {'content': md, 'language': lang, 'difficulty': int, 'difficultyReason': str}}。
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
                sol_md, sol_err = await _generate_cpp_solution(ctx, pid, title, statement, std_code, logs)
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
        final_reason = ''
        if official_diff is not None:
            final_diff = official_diff
            final_reason = f'采信原站官方难度 {official_diff}（已附带规范题解留档）'
        else:
            try:
                refined_diff, refined_gesp, refined_reason, refine_err = await _refine_difficulty_from_solution(
                    ctx, pid, title, tags, statement, std_code, lang, sol_md, cur_diff, initial_gesp,
                )
            except Exception as exc:
                refined_diff, refined_gesp, refined_reason, refine_err = cur_diff, initial_gesp, '', str(exc)
            if refine_err:
                warnings.append(f'题目 {pid} 基于题解的终评未通过校验（保留初评难度 {cur_diff}）：{refine_err}')
            else:
                final_diff = refined_diff
                final_gesp = refined_gesp
                final_reason = refined_reason
                changed_diff = final_diff != cur_diff
                changed_gesp = initial_gesp is not None and final_gesp != initial_gesp
                if changed_diff or changed_gesp:
                    _update_yaml_meta(yaml_path, final_diff, final_gesp if changed_gesp else None)
                    changes = []
                    if changed_gesp:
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
            'difficultyReason': final_reason,
        }
        ctx.report_progress('生成规范题解并终评难度', index, len(work_dirs))

    return solutions
