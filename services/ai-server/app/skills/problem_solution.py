"""按 md-playwright-solution v2.0 规范生成单题题解：读题面与难度标签 → 轻/重模板选择 → g++ 编译与样例实测 → 独立通俗化润色 → 交后端入库。"""
import asyncio
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from app.gemini import LITE_MODEL_ALIAS as GEMINI_LITE_MODEL
from app.hydro_problem import content_zh, load_problem
from app.skills.base import Skill, SkillContext, SkillResult
from app.solution_spec import solution_llm_system, spec_version

# 模型输出不合规时回抛让它补齐的轮数上限（含首轮）
MAX_FIX_ROUNDS = 3
# 题面过长时截断，题解本身不截
TEXT_LIMIT = 60000
# step 07 对有官方分档题解的最低行数
MIN_STAGED_LINES = 200
# g++ 编译与样例运行超时（秒）
COMPILE_TIMEOUT_SECONDS = 15
RUN_TIMEOUT_SECONDS = 3

FORBIDDEN_STATEMENT_H2 = ('题目描述', '输入格式', '输出格式', '输入输出样例', '数据范围')
H2_LIGHT_REQUIRED = ('题意提炼', '解题思路', '代码实现', '复杂度与易错点')
H3_LIGHT_REQUIRED = ('问题建模', '思路推导与样例演示', '算法步骤')
H2_HEAVY_REQUIRED = ('题意提炼', '算法分析', '代码实现', '复杂度分析', '边界情况与易错点')
H3_HEAVY_REQUIRED = ('问题建模', '算法演进', '算法步骤', '时间复杂度', '空间复杂度')

_GESP_1_TO_3_TAGS = frozenset({'GESP一级', 'GESP二级', 'GESP三级', 'GESP1', 'GESP2', 'GESP3'})
_GESP_4_TAGS = frozenset({'GESP四级', 'GESP4'})
_GESP_5_TO_8_TAGS = frozenset({
    'GESP五级', 'GESP六级', 'GESP七级', 'GESP八级',
    'GESP5', 'GESP6', 'GESP7', 'GESP8',
})
_ADVANCED_COMP_TAGS = frozenset({
    'CSP-S', 'CSP-S组', 'NOIP', '省选', 'NOI',
})
_CSP_J_TAGS = frozenset({'CSP-J', 'CSP-J组'})
_COMPETITION_TAGS = _ADVANCED_COMP_TAGS | _CSP_J_TAGS

_SUBTASK_RE = re.compile(
    r'Subtask\s*\d+|子任务|特殊性质|'
    r'对于\s*(?!100\s*%)(?:\d+\s*%|前\s*\d+\s*个|第\s*\d+\s*(?:[~～-]|\\sim)\s*\d+\s*个)|'
    r'测试点\s*\$?\s*\d+\s*(?:[~～-]|\\sim)\s*\d+|'
    r'\|\s*测试点(?:编号)?\s*\|',
    re.I,
)
_SPECIAL_PROP_LABEL_RE = re.compile(r'特殊性质\s*([A-Za-z0-9]+)')
_SPECIAL_PROP_ANY_RE = re.compile(r'特殊性质')
_SPJ_RE = re.compile(
    r'Special\s*Judge|\bSPJ\b|答案不唯一|任意一种|任一合法|任意一个满足|输出任意|误差不超过|绝对误差|相对误差',
    re.I,
)
_CIN_GUARD_RE = re.compile(r'if\s*\(\s*!\s*\(\s*cin\s*>>')
_SOLVE_FN_RE = re.compile(r'\bvoid\s+solve\s*\(')

# 面向小学高年级 / 初中生，禁止在算法讲解中出现的大学黑话与典型 AI 套话
BANNED_JARGON = (
    '双射', '同构', '多重集', '不妨设', '正交', '完备性',
    '至关重要', '值得注意的是', '综上所述', '不言而喻', '完美展现', '令人惊叹',
)
BANNED_CLICHES = (
    '本题不涉及状态转移定义',
    '题目没有分档',
)

_REPAIR_PROMPT = """你上一版题解没有通过结构、代码编译或口吻校验，问题如下：

{issues}

请只输出修正后的完整题解 Markdown（首行 `# 题号 题名`），不要任何解释文字，也不要用代码围栏把整篇包起来。
严禁复述题目描述/输入格式/输出格式/样例/数据范围，严禁写 `if (!(cin >> ...))`；若提示 GESP 1~3 级，直接把逻辑写在 `main()` 中不要拆 `solve()`。保留已经写对的部分，用五六年级和初中生能懂的话修正其余内容。"""

_HUMANIZE_SYSTEM = """你是信息学奥赛一线教练兼文字编辑，正在把一篇已经写好算法与代码的题解，润色成适合【小学高年级（五六年级）和初中生】阅读的课堂讲义。

严格遵守以下铁律：
1. 【绝对不能动的部分】：
   - 首行 `# 题号 题名`、所有 `## ` / `### ` / `#### ` 标题文字与层级（轻模板：题意提炼/解题思路/代码实现/复杂度与易错点；重模板：题意提炼/算法分析/代码实现/复杂度分析/边界情况与易错点，以及 `#### 档位 k`、`### 版本 k｜档位 k`）一个字都不许改！
   - 所有 Markdown 表格的行数、列数与数字不许改！
   - 所有 ```cpp 代码块的内容（代码、注释、空白和缩进）必须原样照抄，不得修改任何字符；所有 ```text 步进演示框内的算式与数字也必须原样照抄！
   - 所有 LaTeX 公式 `$...$` 与 `$$...$$` 里的数学符号保持正确。有分档的题解至少 200 行，无分档或轻模板题解无需凑行数。
2. 【必须改写的部分（文字叙述段落）】：
   - 把生硬的书面语、大学教材腔、AI 味套话，全部改写成老师在黑板前给十二三岁学生面对面讲课的大白话。
   - 问题建模：先用日常场景打比方（如数字卡片、分苹果、放盘子、排队、走格子、打擂台），让学生秒懂题目在干嘛，再引出式子。
   - 思路与正确性：用「分堆」「拿走一个」「一对一变过去又能变回来」讲清楚，严禁出现「双射、同构、多重集、不妨设、正交、完备性、至关重要、值得注意的是、综上所述、不言而喻、完美展现、令人惊叹、本题不涉及状态转移定义、题目没有分档」等词句。
   - 手算核对：干脆利落地保留 `text` 步进框或编号清单算式，删掉「等一下、我算错了、再换个角度」之类的内心戏。
   - 少用破折号「——」，拆掉「不仅…而且…更…」排比句，长短句自然穿插。

直接输出润色后的完整 Markdown 正文，前后不要加任何说明或外层代码围栏。"""


def extract_subtask_info(statement: str) -> tuple[bool, list[str]]:
    """识别题面是否含官方分档/特殊性质，并返回规范化后的特殊性质标签列表。"""
    text = statement or ''
    props: list[str] = []
    seen: set[str] = set()
    for m in _SPECIAL_PROP_LABEL_RE.finditer(text):
        raw = m.group(1)
        norm = raw.upper() if raw.isascii() and raw.isalpha() else raw
        label = f'特殊性质 {norm}'
        if label not in seen:
            seen.add(label)
            props.append(label)
    if not props and _SPECIAL_PROP_ANY_RE.search(text):
        props.append('特殊性质')
    has_subtasks = bool(_SUBTASK_RE.search(text)) or bool(props)
    return has_subtasks, props


def _special_prop_mentioned(text: str, prop: str) -> bool:
    if prop == '特殊性质':
        return '特殊性质' in text
    suffix = prop.removeprefix('特殊性质').strip()
    pattern = re.compile(rf'(?:特殊)?性质\s*{re.escape(suffix)}(?![A-Za-z0-9])', re.I)
    return bool(pattern.search(text))


def select_solution_mode(
    statement: str,
    difficulty: int | None = None,
    tags: list[str] | None = None,
) -> tuple[str, bool]:
    """判定题解模板档位（'light' | 'heavy'）及是否属于 GESP 1~3 级入门范围。"""
    tag_set = {str(t).strip() for t in (tags or []) if str(t).strip()}
    has_subtasks, _ = extract_subtask_info(statement or '')
    has_high_gesp = bool(tag_set & _GESP_5_TO_8_TAGS)
    has_mid_gesp = bool(tag_set & _GESP_4_TAGS)
    has_comp = bool(tag_set & _COMPETITION_TAGS)
    has_low_gesp = bool(tag_set & _GESP_1_TO_3_TAGS)

    if not (has_low_gesp or has_mid_gesp or has_high_gesp or has_comp):
        head = (statement or '')[:200]
        if re.search(r'GESP[^。\n]*(?:五|六|七|八|[5-8])级', head, re.I):
            has_high_gesp = True
        elif re.search(r'GESP[^。\n]*(?:四|4)级', head, re.I):
            has_mid_gesp = True
        elif re.search(r'GESP[^。\n]*(?:一|二|三|[1-3])级', head, re.I):
            has_low_gesp = True

    has_adv_comp = bool(tag_set & _ADVANCED_COMP_TAGS)
    has_csp_j = bool(tag_set & _CSP_J_TAGS)

    # CSP-J/CSP-J组 无分档且难度<=2（且无高级比赛/GESP高段标签）走 light
    if has_csp_j and not (has_subtasks or has_high_gesp or has_adv_comp):
        if difficulty is not None and difficulty <= 2:
            is_heavy = False
        else:
            is_heavy = True
    else:
        is_heavy = (
            has_subtasks
            or has_high_gesp
            or has_adv_comp
            or has_csp_j
            or (difficulty is not None and difficulty >= 3)
        )
    mode = 'heavy' if is_heavy else 'light'

    is_gesp_1_to_3 = False
    if not (has_mid_gesp or has_high_gesp or has_comp):
        if has_low_gesp or (difficulty == 1):
            is_gesp_1_to_3 = True
    return mode, is_gesp_1_to_3


def _strip_outer_fence(md: str) -> str:
    """模型偶尔把整篇题解塞进一个围栏里，剥掉外层那层。"""
    text = md.strip()
    m = re.match(r'^```[a-zA-Z]*\s*\n([\s\S]*?)\n```$', text)
    if not m:
        return text
    inner = m.group(1).strip()
    return inner if inner.startswith('# ') else text


def _fenced_blocks(md: str, target_lang: str | None = None) -> list[str]:
    """提取围栏代码块内容；target_lang 指定语言前缀（如 'cpp' / 'text'）或 None 表示全部。"""
    blocks: list[str] = []
    cur: list[str] | None = None
    cur_lang = ''
    for line in md.splitlines():
        stripped = line.strip()
        if cur is None:
            if stripped.startswith('```'):
                cur_lang = stripped[3:].strip().lower()
                if target_lang is None or cur_lang.startswith(target_lang):
                    cur = []
                else:
                    cur = None
                    # 非目标围栏也跳过其内部行
                    cur_lang = '__skip__'
            continue
        if stripped == '```':
            if cur_lang != '__skip__':
                blocks.append('\n'.join(cur))
            cur = None
            cur_lang = ''
        elif cur_lang != '__skip__':
            cur.append(line)
    if cur is not None and cur_lang != '__skip__':  # 收尾漏了围栏也交给自检报出
        blocks.append('\n'.join(cur))
    return blocks


def _code_blocks(md: str) -> list[str]:
    return _fenced_blocks(md, 'cpp')


def _text_blocks(md: str) -> list[str]:
    return _fenced_blocks(md, 'text')


def _non_fenced_lines(md: str) -> list[str]:
    out: list[str] = []
    in_fence = False
    for line in md.splitlines():
        if line.strip().startswith('```'):
            in_fence = not in_fence
            continue
        if not in_fence:
            out.append(line)
    return out


def _analysis_prose(md: str) -> str:
    """提取 `## 题意提炼`（或正文起首）之后的非代码块文本，用于检测学术黑话与 AI 套话。"""
    lines = _non_fenced_lines(md)
    started = False
    out: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith('## 题意提炼') or stripped.startswith('## 解题思路') or stripped.startswith('## 算法分析'):
            started = True
        if started:
            out.append(line)
    return '\n'.join(out if out else lines)


def extract_samples(statement: str) -> tuple[list[tuple[str, str]], bool]:
    """从题面 Markdown 提取 `(sample_in, sample_out)` 列表，并判断是否含 Special Judge 提示。"""
    text = statement or ''
    is_spj = bool(_SPJ_RE.search(text))
    fence_re = re.compile(r'```[^\n]*\n([\s\S]*?)```')
    matches = list(fence_re.finditer(text))
    if not matches:
        return [], is_spj

    seen_sample_section = False
    labeled: list[tuple[str, str]] = []
    prev_end = 0
    for m in matches:
        between = text[prev_end:m.start()]
        prev_end = m.end()
        if re.search(r'样例', between):
            seen_sample_section = True
        header_lines = [ln.strip() for ln in between.splitlines() if ln.strip()]
        tail = ' '.join(header_lines[-2:]) if header_lines else ''
        kind = ''
        if re.search(r'样例输入|输入样例|Sample\s*Input', tail, re.I):
            kind = 'in'
        elif re.search(r'样例输出|输出样例|Sample\s*Output', tail, re.I):
            kind = 'out'
        elif seen_sample_section and header_lines and re.match(r'^(?:#+\s*)?输入[：:]?$', header_lines[-1]):
            kind = 'in'
        elif seen_sample_section and header_lines and re.match(r'^(?:#+\s*)?输出[：:]?$', header_lines[-1]):
            kind = 'out'
        if kind:
            body = m.group(1).replace('\r\n', '\n').replace('\r', '\n')
            labeled.append((kind, body))

    pairs: list[tuple[str, str]] = []
    idx = 0
    while idx + 1 < len(labeled):
        if labeled[idx][0] == 'in' and labeled[idx + 1][0] == 'out':
            pairs.append((labeled[idx][1], labeled[idx + 1][1]))
            idx += 2
        else:
            idx += 1
    return pairs, is_spj


def _norm_output(text: str) -> str:
    lines = text.replace('\r\n', '\n').replace('\r', '\n').splitlines()
    return '\n'.join(line.rstrip() for line in lines).strip()


def verify_cpp_blocks(md: str, statement: str, work_root: Path | None = None) -> list[str]:
    """用 g++ -std=c++11 -O2 编译所有 C++ 代码块，并拿最后一段满分解跑题面样例实测。"""
    blocks = _code_blocks(md)
    if not blocks:
        return []
    gpp = shutil.which('g++')
    if not gpp:
        return []

    issues: list[str] = []
    parent_dir = work_root if (work_root and work_root.is_dir()) else None
    with tempfile.TemporaryDirectory(prefix='cpp_check_', dir=parent_dir) as tmpdir:
        tmp_path = Path(tmpdir)
        last_exe: Path | None = None
        for idx, code in enumerate(blocks, 1):
            src = tmp_path / f'v{idx}.cpp'
            exe = tmp_path / f'v{idx}'
            src.write_text(code, encoding='utf-8')
            try:
                comp = subprocess.run(
                    [gpp, '-std=c++11', '-O2', str(src), '-o', str(exe)],
                    capture_output=True,
                    text=True,
                    timeout=COMPILE_TIMEOUT_SECONDS,
                )
            except subprocess.TimeoutExpired:
                issues.append(f'第 {idx} 段 cpp 编译超时（>{COMPILE_TIMEOUT_SECONDS}s）')
                continue
            if comp.returncode != 0:
                err = (comp.stderr or comp.stdout or '').strip().splitlines()
                brief = ' | '.join(err[:5])[:360]
                issues.append(f'第 {idx} 段 cpp g++ 编译失败：{brief}')
            else:
                last_exe = exe

        if issues or last_exe is None:
            return issues

        samples, is_spj = extract_samples(statement)
        for s_idx, (s_in, s_out) in enumerate(samples, 1):
            try:
                proc = subprocess.run(
                    [str(last_exe)],
                    input=s_in,
                    capture_output=True,
                    text=True,
                    timeout=RUN_TIMEOUT_SECONDS,
                )
            except subprocess.TimeoutExpired:
                issues.append(f'样例 #{s_idx} 运行超时（>{RUN_TIMEOUT_SECONDS}s）')
                continue
            if proc.returncode != 0:
                issues.append(f'样例 #{s_idx} 运行出错（退出码 {proc.returncode}）')
                continue
            if not is_spj:
                got = _norm_output(proc.stdout)
                exp = _norm_output(s_out)
                if exp not in ('（无）', '(无)', '无') and got != exp:
                    issues.append(f'样例 #{s_idx} 输出不一致（期望 {exp[:120]!r}，实际 {got[:120]!r}）')
    return issues


def issues_of(
    md: str,
    pid: str,
    *,
    mode: str = 'auto',
    is_gesp_1_to_3: bool = False,
    has_subtasks: bool = False,
    special_props: list[str] | None = None,
) -> list[str]:
    """step 07 的机检部分：禁题面复述、轻/重模板结构对齐、NOI 代码细节、黑话与八股占位句。"""
    issues: list[str] = []
    raw_lines = md.splitlines()
    if not raw_lines or not raw_lines[0].startswith('# '):
        issues.append('首行须是 `# 题目编号 题目名称`')
    elif pid and pid not in raw_lines[0]:
        issues.append(f'首行须含本题题号 `{pid}`')

    lines = _non_fenced_lines(md)
    h2 = [line[3:].strip() for line in lines if line.startswith('## ')]
    h3 = [line[4:].strip() for line in lines if line.startswith('### ')]
    stages = [line for line in lines if line.startswith('#### 档位 ')]
    versions = [line for line in lines if line.startswith('### 版本 ')]

    forbidden_hit = [t for t in FORBIDDEN_STATEMENT_H2 if any(x.startswith(t) for x in h2)]
    if forbidden_hit:
        issues.append(
            '严禁复述原题面章节（发现：'
            + '、'.join(f'## {t}' for t in forbidden_hit)
            + '），请改用 `## 题意提炼` 开篇'
        )

    eff_mode = mode
    if eff_mode not in ('light', 'heavy'):
        if any(x.startswith('算法分析') for x in h2) or any(x.startswith('复杂度分析') for x in h2) or stages or versions:
            eff_mode = 'heavy'
        else:
            eff_mode = 'light'

    blocks = _code_blocks(md)
    if eff_mode == 'light':
        lost_h2 = [t for t in H2_LIGHT_REQUIRED if not any(x.startswith(t) for x in h2)]
        if lost_h2:
            issues.append('缺少二级标题: ' + '、'.join(f'## {t}' for t in lost_h2))
        lost_h3 = [t for t in H3_LIGHT_REQUIRED if not any(x.startswith(t) for x in h3)]
        if lost_h3:
            issues.append('缺少三级标题: ' + '、'.join(f'### {t}' for t in lost_h3))
        if stages or versions or '暴力参照版' in h3:
            issues.append('轻模板不得出现分档（#### 档位 / ### 版本 / ### 暴力参照版）')
        if len(blocks) != 1:
            issues.append('轻模板只允许给出一份覆盖全部数据的完整 cpp 程序')
    else:
        lost_h2 = [t for t in H2_HEAVY_REQUIRED if not any(x.startswith(t) for x in h2)]
        if lost_h2:
            issues.append('缺少二级标题: ' + '、'.join(f'## {t}' for t in lost_h2))
        lost_h3 = [t for t in H3_HEAVY_REQUIRED if not any(x.startswith(t) for x in h3)]
        if lost_h3:
            issues.append('缺少三级标题: ' + '、'.join(f'### {t}' for t in lost_h3))
        if stages or versions:
            stage_ids = [re.match(r'#### 档位 (\d+)\b', line) for line in stages]
            version_ids = [re.match(r'### 版本 (\d+)｜档位 \1\b', line) for line in versions]
            expected = list(range(1, len(stages) + 1))
            if not expected or any(
                [int(match[1]) if match else 0 for match in matches] != expected
                for matches in (stage_ids, version_ids)
            ):
                issues.append('各级档位与代码版本须从 1 开始依次编号，并一一对应')
            if has_subtasks and len(stages) < 2:
                issues.append('原题包含官方分档或特殊性质，至少拆分为 2 个教学递进档位（#### 档位 1 .. #### 档位 N），禁止只写单档')
            if len(blocks) < len(stages):
                issues.append('每个原题档位都须给出对应的完整 cpp 程序')
            if len(raw_lines) < MIN_STAGED_LINES:
                issues.append(f'分档题解正文 {len(raw_lines)} 行，少于规范的 {MIN_STAGED_LINES} 行')
        elif has_subtasks:
            issues.append(
                '原题包含官方分档或特殊性质，必须按从易到难的教学阶梯拆分为至少 2 个档位'
                '（`#### 档位 1` .. `#### 档位 N`）并给出对应的 `### 版本 1｜档位 1` .. `### 版本 N｜档位 N` 完整代码，'
                '禁止直接跳过部分分只给满分解'
            )
        elif len(blocks) != 1 or '暴力参照版' in h3:
            issues.append('无官方分档时只给一份覆盖全部数据的完整 cpp 程序')
        if special_props:
            missing_props = [p for p in special_props if not _special_prop_mentioned(md, p)]
            if missing_props:
                issues.append(
                    '原题包含 '
                    + '、'.join(special_props)
                    + '，正文未覆盖：'
                    + '、'.join(missing_props)
                    + '；请在题意提炼和算法演进档位中逐项讲清这些特殊性质如何降低难度并过渡到满分解'
                )

    for i, block in enumerate(blocks, 1):
        if '#include' not in block:
            issues.append(f'第 {i} 段 cpp 缺 #include，不是完整程序')
        if 'int main' not in block:
            issues.append(f'第 {i} 段 cpp 缺 int main()，不是完整程序')
        if _CIN_GUARD_RE.search(block):
            issues.append(f'第 {i} 段 cpp 含多余判空 `if (!(cin >> ...))`，单组数据请直接写 `cin >> ...;`')
        if is_gesp_1_to_3 and _SOLVE_FN_RE.search(block):
            issues.append(f'第 {i} 段 cpp 属 GESP 1~3 级 / 入门题，请直接把逻辑写在 `main()` 中，不要使用 `solve()` 封装')

    prose = _analysis_prose(md)
    hit_jargon = [w for w in BANNED_JARGON if w in prose]
    if hit_jargon:
        issues.append(
            '正文中含有不适合中小学生的学术黑话或 AI 套话（'
            + '、'.join(hit_jargon)
            + '），请改成五六年级和初中生能听懂的生活化大白话'
        )
    hit_cliches = [c for c in BANNED_CLICHES if c in prose]
    if hit_cliches:
        issues.append(
            '正文中含有禁止使用的八股占位句（'
            + '、'.join(hit_cliches)
            + '），不适用时直接省略即可'
        )
    return issues


def _user_prompt(
    pid: str,
    title: str,
    statement: str,
    *,
    mode: str = 'auto',
    is_gesp_1_to_3: bool = False,
    difficulty: int | None = None,
    tags: list[str] | None = None,
    has_subtasks: bool = False,
    special_props: list[str] | None = None,
) -> str:
    if mode == 'light':
        mode_hint = (
            '【本次模板：轻模板】严格使用 `# 题号 题名` → `## 题意提炼` → `## 解题思路`'
            '（`### 问题建模`、`### 思路推导与样例演示`、`### 算法步骤`）→ `## 代码实现` → `## 复杂度与易错点`。'
        )
    elif has_subtasks:
        props_text = '、'.join(special_props or [])
        if special_props:
            stage_rule = (
                f'【原题含官方分档 / 特殊性质（{props_text}），必须分档教学】严禁直接跳过特殊性质一步给出满分解！'
                f'请在 `## 题意提炼` 列出数据范围与特殊性质表；在 `### 算法演进` 把测试点与特殊性质合并为 2~4 个有教学递进意义的档位'
                f'（`#### 档位 1` .. `#### 档位 N`）：先从限制最多/最简单的特殊性质入手降低门槛，再逐步放开每条特殊性质'
                f'（讲清去掉该性质后原做法为何失效、需要怎样改造），最终自然过渡到无限制的满分解'
                f'（不必机械按测试点数写 10 份代码，但每条特殊性质 {props_text} 都必须在正文中明确分析到位）；'
                f'并在 `## 代码实现` 给出与档位一一对应的 `### 版本 1｜档位 1` .. `### 版本 N｜档位 N` 完整可编译 C++11 程序。'
            )
        else:
            stage_rule = (
                '【原题含官方 Subtask / 部分分档位，必须分档教学】严禁直接跳过部分分只给满分解！'
                '请在 `## 题意提炼` 列出数据范围与分档表，在 `### 算法演进` 按从易到难拆分为 2~4 个教学递进档位'
                '（`#### 档位 1` .. `#### 档位 N`），并在 `## 代码实现` 给出与档位一一对应的 '
                '`### 版本 1｜档位 1` .. `### 版本 N｜档位 N` 完整可编译 C++11 程序。'
            )
        mode_hint = (
            '【本次模板：重模板（官方分档）】严格使用 `# 题号 题名` → `## 题意提炼` → `## 算法分析`'
            '（`### 问题建模`、`### 算法演进`、`### 状态定义与转移`[仅适用时]、`### 算法步骤`）→ `## 代码实现` → '
            '`## 复杂度分析`（`### 时间复杂度`、`### 空间复杂度`）→ `## 边界情况与易错点`。' + stage_rule
        )
    else:
        mode_hint = (
            '【本次模板：重模板】严格使用 `# 题号 题名` → `## 题意提炼` → `## 算法分析`'
            '（`### 问题建模`、`### 算法演进`、`### 状态定义与转移`[仅适用时]、`### 算法步骤`）→ `## 代码实现` → '
            '`## 复杂度分析`（`### 时间复杂度`、`### 空间复杂度`）→ `## 边界情况与易错点`。'
            '原题无官方分档，直接推导覆盖全部数据的完整做法，只给 1 份完整 C++11 程序。'
        )
    meta_bits: list[str] = []
    if difficulty is not None:
        meta_bits.append(f'难度={difficulty}')
    if tags:
        meta_bits.append('标签=' + '/'.join(str(t) for t in tags))
    meta_line = f'题库元信息：{"，".join(meta_bits)}\n' if meta_bits else ''
    gesp_rule = (
        '- 本题属于 GESP 1~3 级 / 入门题：**不要使用 `void solve()` 或多余函数封装，直接把完整逻辑写进 `main()`**。\n'
        if is_gesp_1_to_3
        else ''
    )
    return (
        f'题目编号：{pid}\n'
        f'题目名称：{title}\n'
        f'{meta_line}'
        f'以下是本题原题面（仅供理解题意和校验样例，不要在题解里抄写题面五节）：\n\n'
        f'{statement[:TEXT_LIMIT]}\n\n'
        f'{mode_hint}\n'
        '【硬性要求】\n'
        '- 严禁出现 `## 题目描述`、`## 输入格式`、`## 输出格式`、`## 输入输出样例`、`## 数据范围`。\n'
        '- 手算样例演示用带完整算式和箭头的 `text` 步进框或编号清单，不要用可能出现相邻重复数字的 Markdown 表格。\n'
        '- 全难度保持完整 NOI 代码规范（`<bits/stdc++.h>`、关流同步、文件头注释、中文 `// Step1:` 注释）；单组输入直接写 `cin >> n;`，严禁写 `if (!(cin >> n)) return;`。\n'
        f'{gesp_rule}'
        '- 读者是 11~14 岁的小学高年级和初中生：先打生活比方（分苹果、放盘子、排队、打擂台、走格子），再列式子；严禁「双射、同构、多重集、不妨设、至关重要、值得注意的是、综上所述、本题不涉及状态转移定义、题目没有分档」。'
    )


async def _chat_until_valid(
    ctx: SkillContext,
    system: str,
    user_text: str,
    pid: str,
    logs: list[str],
    *,
    mode: str = 'auto',
    is_gesp_1_to_3: bool = False,
    has_subtasks: bool = False,
    special_props: list[str] | None = None,
    statement: str = '',
    verify_compile: bool = False,
) -> tuple[str | None, str]:
    """调模型 → 结构/口吻机检 +（可选）g++ 编译与样例实测 → 没过回抛补齐，最多 MAX_FIX_ROUNDS 轮。"""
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
        issues = issues_of(
            md,
            pid,
            mode=mode,
            is_gesp_1_to_3=is_gesp_1_to_3,
            has_subtasks=has_subtasks,
            special_props=special_props,
        )
        if not issues and verify_compile:
            compile_issues = await asyncio.to_thread(verify_cpp_blocks, md, statement, ctx.work_root)
            issues.extend(compile_issues)
        if not issues:
            if attempt > 1:
                logs.append(f'第 {attempt} 轮通过结构、编译与口吻校验，采用 {name}')
            return md, ''
        logs.append(f'第 {attempt}/{MAX_FIX_ROUNDS} 轮校验未过: ' + '；'.join(issues))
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
    *,
    mode: str = 'auto',
    is_gesp_1_to_3: bool = False,
    has_subtasks: bool = False,
    special_props: list[str] | None = None,
) -> str:
    """独立通俗化润色 Pass（锁定标题、表格、text 步进框与 cpp 代码块）。"""
    current_model = getattr(ctx.llm, 'model', '') or ''
    polish_models = [GEMINI_LITE_MODEL]
    if current_model and current_model not in polish_models:
        polish_models.append(current_model)
    messages = [
        {'role': 'system', 'content': _HUMANIZE_SYSTEM},
        {
            'role': 'user',
            'content': (
                '请在不改变任何标题、表格、text 步进演示框、LaTeX 公式和 C++ 代码块的前提下，'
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
        issues = issues_of(
            polished,
            pid,
            mode=mode,
            is_gesp_1_to_3=is_gesp_1_to_3,
            has_subtasks=has_subtasks,
            special_props=special_props,
        )
        if issues:
            logs.append(f'step08: 润色模型 {model} 输出未过校验（' + '；'.join(issues) + '）')
            continue
        if _code_blocks(polished) != _code_blocks(draft_md):
            logs.append(f'step08: 润色模型 {model} 改动了代码块，拒绝该稿')
            continue
        if _text_blocks(polished) != _text_blocks(draft_md):
            logs.append(f'step08: 润色模型 {model} 改动了 text 演示框，拒绝该稿')
            continue
        heading_pattern = r'^#{1,4} .+$'
        if re.findall(heading_pattern, polished, re.M) != re.findall(heading_pattern, draft_md, re.M):
            logs.append(f'step08: 润色模型 {model} 改动了标题，拒绝该稿')
            continue
        logs.append(f'step08: 润色模型 {model} 通过校验，采用润色稿')
        return polished

    logs.append('step08: 润色候选模型均失败或未通过校验，保留已过检初稿')
    return draft_md


def _safe_name(pid: str, title: str) -> str:
    """step 09 的落盘命名：题目编号_题目名称.md（去掉文件系统不认的字符）。"""
    name = re.sub(r'[\\/:*?"<>|\s]+', '_', title).strip('_')
    return f'{pid}_{name or "solution"}.md'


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

        raw_diff = pdoc.get('difficulty')
        difficulty = int(raw_diff) if isinstance(raw_diff, (int, float)) and not isinstance(raw_diff, bool) else None
        raw_tags = pdoc.get('tag')
        tags = [str(t).strip() for t in raw_tags if str(t).strip()] if isinstance(raw_tags, list) else []
        mode, is_gesp_1_to_3 = select_solution_mode(statement, difficulty, tags)
        has_subtasks, special_props = extract_subtask_info(statement)

        props_log = f'，special_props={special_props}' if special_props else ''
        logs.append(
            f'step01: 已载入题目 {domain_id}/{doc_id}《{title}》'
            f'（{pid}，mode={mode}，gesp1_3={is_gesp_1_to_3}，subtasks={has_subtasks}{props_log}）'
        )
        logs.append(f'规范 solution {spec_version()}')
        (ctx.work_root / f'{pid}_problem.md').write_text(statement, encoding='utf-8')
        logs.append('step02: 题面已落盘，跳过网页抓取')

        llm = ctx.llm
        if not llm or not llm.configured():
            return SkillResult(errors=['未配置 LLM，无法按题解流程生成'], logs=logs)

        logs.append('step03~07: 按新规范生成题解初稿并执行 g++ 编译与样例实测')
        try:
            md, error = await _chat_until_valid(
                ctx,
                solution_llm_system(mode=mode),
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
                ),
                pid,
                logs,
                mode=mode,
                is_gesp_1_to_3=is_gesp_1_to_3,
                has_subtasks=has_subtasks,
                special_props=special_props,
                statement=statement,
                verify_compile=True,
            )
        except Exception as e:
            return SkillResult(errors=[f'模型调用失败: {e}'], logs=logs)
        if error or not md:
            return SkillResult(errors=[error or '题解初稿为空'], logs=logs)

        logs.append('step08: 执行独立通俗化与去 AI 味润色 Pass')
        md = await _humanize_pass(
            ctx,
            md,
            pid,
            logs,
            mode=mode,
            is_gesp_1_to_3=is_gesp_1_to_3,
            has_subtasks=has_subtasks,
            special_props=special_props,
        )

        name = _safe_name(pid, title)
        (ctx.work_root / name).write_text(md.rstrip() + '\n', encoding='utf-8')
        lines = len(md.splitlines())
        stages = sum(1 for line in _non_fenced_lines(md) if line.startswith('#### 档位 '))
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
