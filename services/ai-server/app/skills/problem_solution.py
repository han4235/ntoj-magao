"""按 md-playwright-solution 流程生成单题题解：读题面 → 模型写题解 → 结构与口吻自检 → 独立通俗化润色 → 交后端入库。"""
import asyncio
import re
from pathlib import Path

from app.gemini import LITE_MODEL_ALIAS as GEMINI_LITE_MODEL
from app.hydro_problem import content_zh, load_problem
from app.skills.base import Skill, SkillContext, SkillResult
from app.solution_spec import solution_llm_system, spec_version

# 模型输出不合规时回抛让它补齐的轮数上限（含首轮）
MAX_FIX_ROUNDS = 3
# 题面过长时截断，题解本身不截
TEXT_LIMIT = 60000
# step 07 对分档题解的最低行数
MIN_STAGED_LINES = 200

H2_REQUIRED = [
    '题目描述', '输入格式', '输出格式', '输入输出样例', '数据范围',
    '算法分析', '代码实现', '复杂度分析', '边界情况与易错点',
]
H3_REQUIRED = ['问题建模', '算法演进', '算法步骤', '时间复杂度', '空间复杂度']

# 方案 B：面向小学高年级 / 初中生，禁止在算法讲解中出现的大学黑话与典型 AI 套话
BANNED_JARGON = (
    '双射', '同构', '多重集', '不妨设', '正交', '完备性',
    '至关重要', '值得注意的是', '综上所述', '不言而喻', '完美展现', '令人惊叹',
)

_REPAIR_PROMPT = """你上一版题解没有通过结构或口吻校验，问题如下：

{issues}

请只输出修正后的完整题解 Markdown（首行 `# 题号 题名`），不要任何解释文字，也不要用代码围栏把整篇包起来。
以原题为准判断是否分档。无分档时给一份覆盖全部数据的完整程序，有分档时按原题对齐各档和代码版本。保留已经写对的部分，用五六年级和初中生能懂的话修正其余内容。"""

_HUMANIZE_SYSTEM = """你是信息学奥赛一线教练兼文字编辑，正在把一篇已经写好算法与代码的题解，润色成适合【小学高年级（五六年级）和初中生】阅读的课堂讲义。

严格遵守以下铁律：
1. 【绝对不能动的部分】：
   - 首行 `# 题号 题名`、所有 `## ` / `### ` / `#### ` 标题文字与层级（尤其是 `#### 档位 k` 和 `### 版本 k｜档位 k`）一个字都不许改！
   - 所有 Markdown 表格的行数、列数与数字不许改！
   - 所有 ```cpp 代码块的内容（代码、注释、空白和缩进）必须原样照抄，不得修改任何字符；所有 ```text 样例块也必须原样照抄！
   - 所有 LaTeX 公式 `$...$` 与 `$$...$$` 里的数学符号保持正确。有分档的题解至少 200 行，无分档的题解无需凑行数。
2. 【必须改写的部分（文字叙述段落）】：
   - 把生硬的书面语、大学教材腔、AI 味套话，全部改写成老师在黑板前给十二三岁学生面对面讲课的大白话。
   - 问题建模：先用日常场景打比方（如分苹果、放盘子、排队、走格子、凑零钱），让学生秒懂题目在干嘛，再引出式子。
   - 状态转移与正确性：用「分堆」「拿走一个」「一对一变过去又能变回来」讲清楚，拿题目里的小数字摆出来看，严禁出现「双射、同构、多重集、不妨设、正交、完备性、至关重要、值得注意的是、综上所述、不言而喻、完美展现、令人惊叹」等词。
   - 手算核对：干脆利落地顺着代码列出前几步结果或几条路径，删掉「等一下、我算错了、再换个角度」之类的内心戏。
   - 少用破折号「——」，拆掉「不仅…而且…更…」排比句，长短句自然穿插。

直接输出润色后的完整 Markdown 正文，前后不要加任何说明或外层代码围栏。"""


def _strip_outer_fence(md: str) -> str:
    """模型偶尔把整篇题解塞进一个围栏里，剥掉外层那层。"""
    text = md.strip()
    m = re.match(r'^```[a-zA-Z]*\s*\n([\s\S]*?)\n```$', text)
    if not m:
        return text
    inner = m.group(1).strip()
    return inner if inner.startswith('# ') else text


def _code_blocks(md: str) -> list[str]:
    blocks: list[str] = []
    cur: list[str] | None = None
    for line in md.splitlines():
        if cur is None:
            if line.strip().startswith('```cpp'):
                cur = []
            continue
        if line.strip() == '```':
            blocks.append('\n'.join(cur))
            cur = None
        else:
            cur.append(line)
    if cur is not None:  # 收尾漏了围栏，也算一段，交给自检报出来
        blocks.append('\n'.join(cur))
    return blocks


def _analysis_prose(md: str) -> str:
    """提取 `## 算法分析` 之后的非代码块文本，用于检测学术黑话与 AI 套话（避免题面原文误触发）。"""
    out: list[str] = []
    in_analysis = False
    in_fence = False
    for line in md.splitlines():
        stripped = line.strip()
        if stripped.startswith('## 算法分析'):
            in_analysis = True
        if not in_analysis:
            continue
        if stripped.startswith('```'):
            in_fence = not in_fence
            continue
        if not in_fence:
            out.append(line)
    return '\n'.join(out)


def issues_of(md: str, pid: str) -> list[str]:
    """step 07 + 方案 B 的机检部分：标题层级、版本/档位对齐、代码完整性、正文行数、禁用黑话/AI 套话。"""
    issues: list[str] = []
    lines = md.splitlines()
    if not lines or not lines[0].startswith('# '):
        issues.append('首行须是 `# 题目编号 题目名称`')
    elif pid and pid not in lines[0]:
        issues.append(f'首行须含本题题号 `{pid}`')

    h2 = [line[3:].strip() for line in lines if line.startswith('## ')]
    lost = [t for t in H2_REQUIRED if not any(x.startswith(t) for x in h2)]
    if lost:
        issues.append('缺少二级标题: ' + '、'.join(f'## {t}' for t in lost))

    h3 = [line[4:].strip() for line in lines if line.startswith('### ')]
    lost = [t for t in H3_REQUIRED if not any(x.startswith(t) for x in h3)]
    if lost:
        issues.append('缺少三级标题: ' + '、'.join(f'### {t}' for t in lost))

    blocks = _code_blocks(md)
    versions = [line for line in lines if line.startswith('### 版本 ')]
    stages = [line for line in lines if line.startswith('#### 档位 ')]
    if stages or versions:
        stage_ids = [re.match(r'#### 档位 (\d+)\b', line) for line in stages]
        version_ids = [re.match(r'### 版本 (\d+)｜档位 \1\b', line) for line in versions]
        expected = list(range(1, len(stages) + 1))
        if not expected or any(
            [int(match[1]) if match else 0 for match in matches] != expected
            for matches in (stage_ids, version_ids)
        ):
            issues.append('各级档位与代码版本须从 1 开始依次编号，并一一对应')
        if len(blocks) < len(stages):
            issues.append('每个原题档位都须给出对应的完整 cpp 程序')
    elif len(blocks) != 1 or '暴力参照版' in h3:
        issues.append('无官方分档时只给一份覆盖全部数据的完整 cpp 程序')
    for i, block in enumerate(blocks, 1):
        if '#include' not in block:
            issues.append(f'第 {i} 段 cpp 缺 #include，不是完整程序')
        if 'int main' not in block:
            issues.append(f'第 {i} 段 cpp 缺 int main()，不是完整程序')

    prose = _analysis_prose(md)
    hit_jargon = [w for w in BANNED_JARGON if w in prose]
    if hit_jargon:
        issues.append(
            '正文中含有不适合中小学生的学术黑话或 AI 套话（'
            + '、'.join(hit_jargon)
            + '），请改成五六年级和初中生能听懂的生活化大白话'
        )

    if stages and len(lines) < MIN_STAGED_LINES:
        issues.append(f'正文 {len(lines)} 行，少于规范的 {MIN_STAGED_LINES} 行')
    return issues


def _safe_name(pid: str, title: str) -> str:
    """step 09 的落盘命名：题目编号_题目名称.md（去掉文件系统不认的字符）。"""
    name = re.sub(r'[\\/:*?"<>|\s]+', '_', title).strip('_')
    return f'{pid}_{name or "solution"}.md'


def _user_prompt(pid: str, title: str, statement: str) -> str:
    return (
        f'题目编号：{pid}\n'
        f'题目名称：{title}\n'
        f'以下是本题题面（含输入输出格式、样例、数据范围），请据此写题解：\n\n'
        f'{statement[:TEXT_LIMIT]}\n\n'
        '只有原题明确给出分组的数据限制、子任务或部分分条件时才分档。'
        '全局约束、样例和全体数据共有的性质不构成档位。无分档时直接讲清一个完整解法，并只给一份可提交的 C++ 程序。\n\n'
        '【特别提醒】读者是 11~14 岁的小学高年级和初中生。讲解时先打生活比方（如分苹果、放盘子、排队、走格子）再给公式，'
        '用具体小数字演示为什么对；严禁出现「双射、同构、多重集、不妨设、至关重要、值得注意的是、综上所述」等学术词与 AI 套话。'
    )


async def _chat_until_valid(
    ctx: SkillContext,
    system: str,
    user_text: str,
    pid: str,
    logs: list[str],
) -> tuple[str | None, str]:
    """调模型 → 结构与口吻自检 → 没过就把问题回抛让它补齐，最多 MAX_FIX_ROUNDS 轮。

    返回 (markdown, error)；error 非空表示轮次用尽仍不合格（不降级、不截断交付）。
    """
    messages = [
        {'role': 'system', 'content': system},
        {'role': 'user', 'content': user_text},
    ]
    issues: list[str] = []
    for attempt in range(1, MAX_FIX_ROUNDS + 1):
        raw = await asyncio.to_thread(ctx.llm.chat, messages)
        name = 'llm_response.md' if attempt == 1 else f'llm_response.{attempt}.md'
        (ctx.work_root / name).write_text(raw, encoding='utf-8')
        md = _strip_outer_fence(raw)
        issues = issues_of(md, pid)
        if not issues:
            if attempt > 1:
                logs.append(f'第 {attempt} 轮通过结构与口吻自检，采用 {name}')
            return md, ''
        logs.append(f'第 {attempt}/{MAX_FIX_ROUNDS} 轮自检未过: ' + '；'.join(issues))
        if attempt == MAX_FIX_ROUNDS:
            break
        messages.append({'role': 'assistant', 'content': raw})
        messages.append({
            'role': 'user',
            'content': _REPAIR_PROMPT.format(issues='\n'.join(f'- {i}' for i in issues)),
        })
    return None, f'模型 {MAX_FIX_ROUNDS} 轮输出均不合格: ' + '；'.join(issues)


async def _humanize_pass(
    ctx: SkillContext,
    draft_md: str,
    pid: str,
    logs: list[str],
) -> str:
    """方案 C：独立通俗化润色 Pass。

    把已通过校验的初稿先交给 gemini-flash-lite 做去 AI 味润色；调用失败或结果未通过校验时，
    再尝试本任务原选模型。润色稿只有通过 issues_of 且代码块内容逐块与初稿完全一致时才采用，否则保留初稿。
    """
    current_model = getattr(ctx.llm, 'model', '') or ''
    polish_models = [GEMINI_LITE_MODEL]
    if current_model and current_model not in polish_models:
        polish_models.append(current_model)
    messages = [
        {'role': 'system', 'content': _HUMANIZE_SYSTEM},
        {
            'role': 'user',
            'content': (
                '请在不改变任何标题、表格、LaTeX 公式和 C++ 代码块的前提下，'
                '把下面这篇题解的文字叙述润色得更通俗易懂，适合小学五六年级和初中生阅读：\n\n'
                + draft_md
            ),
        },
    ]
    for model in polish_models:
        try:
            raw = await asyncio.to_thread(ctx.llm.chat, messages, model=model)
        except Exception as e:
            logs.append(f'step08: 润色模型 {model} 调用失败（{e}）')
            continue

        (ctx.work_root / 'llm_humanized.md').write_text(raw, encoding='utf-8')
        polished = _strip_outer_fence(raw)
        issues = issues_of(polished, pid)
        if issues:
            logs.append(f'step08: 润色模型 {model} 输出未过校验（' + '；'.join(issues) + '）')
            continue
        if _code_blocks(polished) != _code_blocks(draft_md):
            logs.append(f'step08: 润色模型 {model} 改动了代码块，拒绝该稿')
            continue
        heading_pattern = r'^#{1,4} .+$'
        if re.findall(heading_pattern, polished, re.M) != re.findall(heading_pattern, draft_md, re.M):
            logs.append(f'step08: 润色模型 {model} 改动了标题，拒绝该稿')
            continue
        logs.append(f'step08: 润色模型 {model} 通过校验，采用润色稿')
        return polished

    logs.append('step08: 润色候选模型均失败或未通过校验，保留已过检初稿')
    return draft_md


class ProblemSolutionSkill(Skill):
    name = 'problem_solution'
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
            return SkillResult(errors=[str(e)], logs=logs)
        title = str(pdoc.get('title') or f'#{doc_id}')
        pid = str(pdoc.get('pid') or doc_id)
        statement = content_zh(pdoc).strip()
        if not statement:
            return SkillResult(errors=['题面为空，无法生成题解'])

        logs.append(f'step01: 已载入题目 {domain_id}/{doc_id}《{title}》（{pid}）')
        logs.append(f'规范 solution {spec_version()}')
        (ctx.work_root / f'{pid}_problem.md').write_text(statement, encoding='utf-8')
        logs.append('step02: 题面已落盘，跳过网页抓取')

        llm = ctx.llm
        if not llm or not llm.configured():
            return SkillResult(errors=['未配置 LLM，无法按题解流程生成'], logs=logs)

        logs.append('step03~07: 按题面的数据范围与实际子任务写题解初稿')
        try:
            md, error = await _chat_until_valid(
                ctx, solution_llm_system(), _user_prompt(pid, title, statement), pid, logs,
            )
        except Exception as e:
            return SkillResult(errors=[f'模型调用失败: {e}'], logs=logs)
        if error or not md:
            return SkillResult(errors=[error or '题解初稿为空'], logs=logs)

        logs.append('step08: 执行独立通俗化与去 AI 味润色 Pass')
        md = await _humanize_pass(ctx, md, pid, logs)

        name = _safe_name(pid, title)
        (ctx.work_root / name).write_text(md.rstrip() + '\n', encoding='utf-8')
        lines = len(md.splitlines())
        stages = sum(1 for line in md.splitlines() if line.startswith('#### 档位 '))
        logs.append(f'step09: 题解 {lines} 行、{stages} 档已写入 {name}，待后端入库')
        payload = {
            'domainId': domain_id,
            'docId': doc_id,
            'pid': pid,
            'title': title,
            'content': md,
            'lines': lines,
            'stages': stages,
            'chars': len(md),
        }
        return SkillResult(logs=logs, payload=payload, work_dirs=[ctx.work_root])
