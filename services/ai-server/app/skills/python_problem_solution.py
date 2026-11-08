"""独立的 Python 题解 skill；不导入或修改 C++ problem_solution 流程。"""
import asyncio
import re
from pathlib import Path

from app.hydro_problem import content_zh, load_problem
from app.skills.base import Skill, SkillContext, SkillResult
from app.solution_python_spec import solution_llm_system, spec_version

MAX_FIX_ROUNDS = 3
TEXT_LIMIT = 60000
EXPECTED_HEADINGS = [
    (2, '完整题解'),
    (3, '问题建模'),
    (3, '解题思路'),
    (3, '算法步骤'),
    (3, 'Python 实现'),
    (3, '正确性与复杂度'),
]
REPAIR_PROMPT = """你上一版 Python 题解没有通过结构检查，问题如下：

{issues}

请只输出修正后的完整题解 Markdown。首行是题号和题名，正文使用一个 `## 完整题解`，并严格按规范提供五个三级标题：问题建模、解题思路、算法步骤、Python 实现、正确性与复杂度。它们是一个解法的讲解分块，不是多阶段或多档方案。代码要贴合 Python 编辑器；简单题直接顶层读入、计算、输出，不要无必要地导入 sys、封装 main() 或增加入口保护。"""


def _strip_outer_fence(md: str) -> str:
    text = md.strip()
    match = re.match(r'^```[a-zA-Z]*\s*\n([\s\S]*?)\n```$', text)
    if not match:
        return text
    inner = match.group(1).strip()
    return inner if inner.startswith('# ') else text


def _python_code_blocks(md: str) -> list[str]:
    blocks: list[str] = []
    current: list[str] | None = None
    for line in md.splitlines():
        if current is None:
            if line.strip().lower() == '```python':
                current = []
            continue
        if line.strip() == '```':
            blocks.append('\n'.join(current))
            current = None
        else:
            current.append(line)
    if current is not None:
        blocks.append('\n'.join(current))
    return blocks


def _markdown_headings(md: str) -> list[tuple[int, str]]:
    headings: list[tuple[int, str]] = []
    fence_char = ''
    fence_size = 0
    for line in md.splitlines():
        fence = re.match(r'^\s*(`{3,}|~{3,})', line)
        if fence_char:
            if (
                fence and fence.group(1)[0] == fence_char
                and len(fence.group(1)) >= fence_size and not line[fence.end():].strip()
            ):
                fence_char = ''
                fence_size = 0
            continue
        if fence:
            fence_char = fence.group(1)[0]
            fence_size = len(fence.group(1))
            continue
        heading = re.match(r'^\s*(#{2,6})\s+(.+?)\s*#*\s*$', line)
        if heading:
            headings.append((len(heading.group(1)), heading.group(2).strip()))
    return headings


def issues_of_python(md: str, pid: str) -> list[str]:
    issues: list[str] = []
    lines = md.splitlines()
    if not lines or not lines[0].startswith('# '):
        issues.append('首行须是 `# 题目编号 题目名称`')
    elif pid and pid not in lines[0]:
        issues.append(f'首行须含本题题号 `{pid}`')
    headings = _markdown_headings(md)
    if headings != EXPECTED_HEADINGS:
        issues.append('题解须按顺序包含 `## 完整题解` 和五个三级分块：问题建模、解题思路、算法步骤、Python 实现、正确性与复杂度')
    blocks = _python_code_blocks(md)
    if len(blocks) != 1:
        issues.append(f'Python 3 完整代码须有且只有一个 ```python 代码块，当前为 {len(blocks)} 个')
    elif not blocks[0].strip():
        issues.append('Python 3 完整代码不能为空')
    if any(line.strip().lower().startswith('```cpp') for line in lines):
        issues.append('Python 题解不能包含 C++ 代码块')
    return issues


def _safe_name(pid: str, title: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\s]+', '_', title).strip('_')
    return f'{pid}_{name or "solution"}.md'


def _user_prompt(pid: str, title: str, statement: str) -> str:
    return (
        f'题目编号：{pid}\n'
        f'题目名称：{title}\n'
        '以下是本题题面，请按 Python 规范输出一个 `## 完整题解`，并按顺序分成 `### 问题建模`、`### 解题思路`、`### 算法步骤`、`### Python 实现`、`### 正确性与复杂度` 五块。这些是同一个解法的引导内容，不是分数阶段。简单题直接顶层写输入、计算和输出，不要无必要地导入 sys、封装 main() 或加入口保护；不要提供多种解法或多份代码：\n\n'
        f'{statement[:TEXT_LIMIT]}'
    )


async def _chat_until_valid(ctx: SkillContext, user_text: str, pid: str, logs: list[str]) -> tuple[str | None, str]:
    messages = [
        {'role': 'system', 'content': solution_llm_system()},
        {'role': 'user', 'content': user_text},
    ]
    issues: list[str] = []
    for attempt in range(1, MAX_FIX_ROUNDS + 1):
        raw = await asyncio.to_thread(ctx.llm.chat, messages)
        response_name = 'python_solution.md' if attempt == 1 else f'python_solution.{attempt}.md'
        (ctx.work_root / response_name).write_text(raw, encoding='utf-8')
        md = _strip_outer_fence(raw)
        issues = issues_of_python(md, pid)
        if not issues:
            if attempt > 1:
                logs.append(f'第 {attempt} 轮通过 Python 题解结构检查，采用 {response_name}')
            return md, ''
        logs.append(f'第 {attempt}/{MAX_FIX_ROUNDS} 轮 Python 题解校验未过: ' + '；'.join(issues))
        if attempt == MAX_FIX_ROUNDS:
            break
        messages.append({'role': 'assistant', 'content': raw})
        messages.append({
            'role': 'user',
            'content': REPAIR_PROMPT.format(issues='\n'.join(f'- {issue}' for issue in issues)),
        })
    return None, f'模型 {MAX_FIX_ROUNDS} 轮输出均不合格: ' + '；'.join(issues)


class PythonProblemSolutionSkill(Skill):
    name = 'problem_solution_python'
    accepts = ['text/plain', 'application/octet-stream', '']

    async def run(self, ctx: SkillContext, input_path: Path) -> SkillResult:
        logs: list[str] = []
        domain_id = str(ctx.options.get('domain_id') or '').strip()
        doc_id = int(ctx.options.get('doc_id') or 0)
        if not domain_id or not doc_id:
            return SkillResult(errors=['缺少 domain_id 或 doc_id'])
        try:
            pdoc = load_problem(domain_id, doc_id)
        except (ValueError, RuntimeError) as e:
            return SkillResult(errors=[str(e)])
        title = str(pdoc.get('title') or f'#{doc_id}')
        pid = str(pdoc.get('pid') or doc_id)
        statement = content_zh(pdoc).strip()
        if not statement:
            return SkillResult(errors=['题面为空，无法生成 Python 题解'])
        logs.append(f'step01: 已载入 Python 题目 {domain_id}/{doc_id}《{title}》（{pid}）')
        logs.append(f'规范 solution-python {spec_version()}')
        (ctx.work_root / f'{pid}_problem.md').write_text(statement, encoding='utf-8')
        if not ctx.llm or not ctx.llm.configured():
            return SkillResult(errors=['未配置 LLM，无法生成 Python 题解'], logs=logs)
        try:
            md, error = await _chat_until_valid(ctx, _user_prompt(pid, title, statement), pid, logs)
        except Exception as e:
            return SkillResult(errors=[f'模型调用失败: {e}'], logs=logs)
        if error or not md:
            return SkillResult(errors=[error or 'Python 题解初稿为空'], logs=logs)
        name = _safe_name(pid, title)
        (ctx.work_root / name).write_text(md.rstrip() + '\n', encoding='utf-8')
        logs.append(f'Python 简化题解 {len(md.splitlines())} 行、1 份完整解已写入 {name}，待后端入库')
        payload = {
            'domainId': domain_id,
            'docId': doc_id,
            'pid': pid,
            'title': title,
            'language': 'python',
            'content': md,
            'lines': len(md.splitlines()),
            'stages': 0,
            'chars': len(md),
        }
        return SkillResult(logs=logs, payload=payload, work_dirs=[ctx.work_root])
