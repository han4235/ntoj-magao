import tempfile
import unittest
from pathlib import Path

from app.skills.base import SkillContext
from app.skills.problem_solution import (
    _humanize_pass,
    _user_prompt,
    extract_samples,
    issues_of,
    select_solution_mode,
    verify_cpp_blocks,
)
from app.solution_spec import solution_llm_system


def _build_valid_light_solution(extra_analysis: str = '把数字想象成卡片，拿掉个位再加起来。') -> str:
    return '\n'.join([
        '# P4092 数位和',
        '## 题意提炼',
        '给出 $n$ 个正整数，求其中最大的十进制数位和。',
        '## 解题思路',
        '### 问题建模',
        extra_analysis,
        '### 思路推导与样例演示',
        '```text',
        '16: 16 % 10 = 6 --> sum = 6 --> 16 / 10 = 1',
        '```',
        '### 算法步骤',
        '1. 读入 $n$。',
        '2. 逐个拆位求和并打擂台更新最大值。',
        '## 代码实现',
        '```cpp',
        '#include <bits/stdc++.h>',
        'using namespace std;',
        'int main() {',
        '    ios::sync_with_stdio(false);',
        '    cin.tie(nullptr);',
        '    int n;',
        '    cin >> n;',
        '    int ans = 0;',
        '    for (int i = 0; i < n; ++i) {',
        '        long long x;',
        '        cin >> x;',
        '        int sum = 0;',
        '        while (x > 0) { sum += x % 10; x /= 10; }',
        '        ans = max(ans, sum);',
        '    }',
        '    cout << ans << "\\n";',
        '    return 0;',
        '}',
        '```',
        '## 复杂度与易错点',
        '- 时间复杂度 $O(n \\log_{10} V)$，空间复杂度 $O(1)$；要用 `long long`。',
    ])


def _build_valid_solution(extra_analysis: str = '把苹果放进盘子里，减 1 能变过去，加 1 能变回来。') -> str:
    body = [
        '# P1303 鸣人的影分身',
        '## 题意提炼',
        '把 $m$ 个苹果放进 $n$ 个盘子，允许有空盘，求有多少种不同分法。',
        '## 算法分析',
        '### 问题建模',
        extra_analysis,
        '### 算法演进',
        '#### 档位 1：搜索',
        '暴力枚举。',
        '#### 档位 2：动态规划',
        '表格递推。',
        '```text',
        'dp[1][1] = 1 --> dp[2][2] = 2',
        '```',
        '### 算法步骤',
        '1. 初始化边界并逐格递推。',
        '## 代码实现',
        '### 版本 1｜档位 1：搜索',
        '```cpp\n#include <bits/stdc++.h>\nint main() { return 0; }\n```',
        '### 版本 2｜档位 2：满分解',
        '```cpp\n#include <bits/stdc++.h>\nint main() { return 0; }\n```',
        '## 复杂度分析',
        '### 时间复杂度',
        '$O(n^2)$',
        '### 空间复杂度',
        '$O(n^2)$',
        '## 边界情况与易错点',
        '注意清零。',
    ]
    while len(body) < 205:
        body.append('补充说明行。')
    return '\n'.join(body)


class ProblemSolutionHumanizeTests(unittest.IsolatedAsyncioTestCase):
    def test_plan_a_prompts_include_kid_friendly_and_new_rules(self):
        solution_llm_system.cache_clear()
        sys_prompt = solution_llm_system()
        light_prompt = solution_llm_system('light')
        self.assertIn('小学五六年级和初中生', sys_prompt)
        self.assertIn('分苹果、放盘子', sys_prompt)
        self.assertIn('严禁复述原题面', sys_prompt)
        self.assertIn('当前模式锁定：**轻模板**', light_prompt)
        self.assertLess(len(light_prompt), len(sys_prompt))

        user_prompt = _user_prompt(
            'P4092', '数位和', '题面', mode='light', is_gesp_1_to_3=True, difficulty=1, tags=['GESP二级'],
        )
        self.assertIn('小学高年级和初中生', user_prompt)
        self.assertIn('轻模板', user_prompt)
        self.assertIn('不要使用 `void solve()`', user_prompt)

    def test_select_solution_mode_rules(self):
        self.assertEqual(select_solution_mode('对于 100% 的数据 $n \\le 10^5$', 1, ['GESP二级']), ('light', True))
        self.assertEqual(select_solution_mode('对于全部数据 $n \\le 100$', 2, ['GESP四级']), ('light', False))
        self.assertEqual(select_solution_mode('无特殊限制', 3, ['GESP五级']), ('heavy', False))
        self.assertEqual(select_solution_mode('Subtask 1: $n \\le 10$ (20 pts)', 2, ['GESP三级']), ('heavy', True))
        self.assertEqual(select_solution_mode('竞赛真题', None, ['CSP-J']), ('heavy', False))
        self.assertEqual(select_solution_mode('竞赛真题', 3, ['CSP-J']), ('heavy', False))
        self.assertEqual(select_solution_mode('对于 100% 的数据 $n \\le 10^5$', 1, ['CSP-J']), ('light', False))
        self.assertEqual(select_solution_mode('对于 100% 的数据 $n \\le 10^5$', 2, ['CSP-J组']), ('light', False))
        self.assertEqual(select_solution_mode('Subtask 1: $n \\le 10$', 1, ['CSP-J']), ('heavy', False))
        self.assertEqual(select_solution_mode('对于 100% 的数据 $n \\le 10^5$', 1, ['CSP-J', 'CSP-S']), ('heavy', False))

    def test_plan_b_issues_of_catches_jargon_and_cliches(self):
        clean_md = _build_valid_solution()
        self.assertEqual(issues_of(clean_md, 'P1303', mode='heavy'), [])

        jargon_md = _build_valid_solution('这两个集合构成双射，因此至关重要。')
        issues = issues_of(jargon_md, 'P1303', mode='heavy')
        self.assertEqual(len(issues), 1)
        self.assertIn('双射', issues[0])
        self.assertIn('至关重要', issues[0])

        cliche_md = _build_valid_solution('本题不涉及状态转移定义。')
        self.assertTrue(any('八股占位句' in x for x in issues_of(cliche_md, 'P1303', mode='heavy')))

    def test_issues_of_rejects_statement_restatement_cin_guard_and_low_level_solve(self):
        light_md = _build_valid_light_solution()
        self.assertEqual(issues_of(light_md, 'P4092', mode='light', is_gesp_1_to_3=True), [])

        with_statement = light_md.replace('## 题意提炼', '## 题目描述\n题面。\n## 题意提炼', 1)
        self.assertTrue(any('严禁复述原题面' in x for x in issues_of(with_statement, 'P4092', mode='light')))

        with_cin_guard = light_md.replace('cin >> n;', 'if (!(cin >> n)) return 0;', 1)
        self.assertTrue(any('多余判空' in x for x in issues_of(with_cin_guard, 'P4092', mode='light')))

        with_solve = light_md.replace('int main() {', 'void solve() {}\nint main() {', 1)
        self.assertTrue(any('solve()' in x for x in issues_of(with_solve, 'P4092', mode='light', is_gesp_1_to_3=True)))
        self.assertEqual(issues_of(with_solve, 'P4092', mode='light', is_gesp_1_to_3=False), [])

    def test_ungraded_heavy_and_graded_checks(self):
        draft = _build_valid_solution().split('补充说明行。', 1)[0]
        start = draft.index('#### 档位 1')
        end = draft.index('### 算法步骤', start)
        draft = draft[:start] + '逐个处理数据即可。\n' + draft[end:]
        start = draft.index('### 版本 1')
        end = draft.index('## 复杂度分析', start)
        program = '```cpp\n#include <bits/stdc++.h>\nint main() { return 0; }\n```\n'
        draft = draft[:start] + program + draft[end:]
        self.assertEqual(issues_of(draft, 'P1303', mode='heavy'), [])
        self.assertTrue(issues_of(draft.replace(program, program * 2), 'P1303', mode='heavy'))
        self.assertTrue(issues_of(draft.replace(program, ''), 'P1303', mode='heavy'))

        bad_stage = _build_valid_solution().replace('版本 2｜档位 2', '版本 2｜档位 1')
        self.assertTrue(any('一一对应' in issue for issue in issues_of(bad_stage, 'P1303', mode='heavy')))

        # 原题含特殊性质/分档时，直接跳到单版满分解必须被机检拦截
        self.assertTrue(any(
            '禁止直接跳过部分分' in issue
            for issue in issues_of(draft, 'P1303', mode='heavy', has_subtasks=True, special_props=['特殊性质 A', '特殊性质 B'])
        ))
        staged_ok = _build_valid_solution('先利用特殊性质 A 与特殊性质 B 简化，再放开限制推到满分解。')
        self.assertEqual(
            issues_of(staged_ok, 'P1303', mode='heavy', has_subtasks=True, special_props=['特殊性质 A', '特殊性质 B']),
            [],
        )
        missing_prop_issues = issues_of(
            staged_ok, 'P1303', mode='heavy', has_subtasks=True, special_props=['特殊性质 A', '特殊性质 B', '特殊性质 C'],
        )
        self.assertTrue(any('特殊性质 C' in issue for issue in missing_prop_issues))

    def test_extract_subtask_info_and_special_props_prompt(self):
        from app.skills.problem_solution import extract_subtask_info

        stmt = '部分测试数据有特殊性质：\n- 特殊性质 A：...\n- 特殊性质 B：...\n- 特殊性质 C：...'
        has_subtasks, props = extract_subtask_info(stmt)
        self.assertTrue(has_subtasks)
        self.assertEqual(props, ['特殊性质 A', '特殊性质 B', '特殊性质 C'])
        prompt = _user_prompt(
            'lgT752688', '生日邀请', stmt,
            mode='heavy', has_subtasks=has_subtasks, special_props=props,
        )
        self.assertIn('必须分档教学', prompt)
        self.assertIn('特殊性质 A、特殊性质 B、特殊性质 C', prompt)

    def test_extract_samples_and_verify_cpp_blocks(self):
        stmt = (
            '# 【GESP2412二级】数位和\n'
            '#### 样例输入 #1\n```text\n3\r\n16\r\n81\r\n10\n```\n'
            '#### 样例输出 #1\n```text\n9\n```\n'
        )
        samples, is_spj = extract_samples(stmt)
        self.assertFalse(is_spj)
        self.assertEqual(samples, [('3\n16\n81\n10\n', '9\n')])

        stmt_alt = '### 样例 1\n输入：\n```text\n2 3\n```\n输出：\n```text\n5\n```\n'
        samples_alt, _ = extract_samples(stmt_alt)
        self.assertEqual(samples_alt, [('2 3\n', '5\n')])

        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            ok_md = _build_valid_light_solution()
            self.assertEqual(verify_cpp_blocks(ok_md, stmt, work), [])

            wa_md = ok_md.replace('cout << ans', 'cout << (ans + 1)', 1)
            wa_issues = verify_cpp_blocks(wa_md, stmt, work)
            self.assertTrue(any('输出不一致' in x for x in wa_issues))

            ce_md = ok_md.replace('cin >> n;', 'cin >> undefined_var;', 1)
            ce_issues = verify_cpp_blocks(ce_md, stmt, work)
            self.assertTrue(any('g++ 编译失败' in x for x in ce_issues))

            spj_stmt = stmt + '\n本题使用 Special Judge，输出任意合法方案即可。\n'
            self.assertEqual(verify_cpp_blocks(wa_md, spj_stmt, work), [])

    async def test_plan_c_humanize_pass_adopts_valid_and_falls_back_on_broken(self):
        draft = _build_valid_solution('初稿说明。')
        polished = _build_valid_solution('润色后的五六年级课堂大白话。')

        class DummyLlm:
            def __init__(self, reply: str):
                self.reply = reply
                self.model = 'deepseek-v4-pro'
                self.models: list[str | None] = []

            def chat(self, _messages, model=None):
                self.models.append(model)
                return self.reply

        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext(job_id='t1', work_root=Path(tmp), llm=DummyLlm(polished), options={})
            logs: list[str] = []
            out = await _humanize_pass(ctx, draft, 'P1303', logs, mode='heavy')
            self.assertIn('润色后的五六年级课堂大白话', out)
            self.assertEqual(ctx.llm.models, ['gemini-flash-lite'])
            self.assertTrue(any('通过校验，采用润色稿' in x for x in logs))

        broken = _build_valid_solution('润色结果却冒出了双射这个词。')
        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext(job_id='t2', work_root=Path(tmp), llm=DummyLlm(broken), options={})
            logs = []
            out = await _humanize_pass(ctx, draft, 'P1303', logs, mode='heavy')
            self.assertEqual(out, draft)
            self.assertEqual(ctx.llm.models, ['gemini-flash-lite', 'deepseek-v4-pro'])
            self.assertTrue(any('保留已过检初稿' in x for x in logs))

        changed_text_box = draft.replace('dp[1][1] = 1', 'dp[1][1] = 99', 1)
        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext(job_id='t_box', work_root=Path(tmp), llm=DummyLlm(changed_text_box), options={})
            logs = []
            out = await _humanize_pass(ctx, draft, 'P1303', logs, mode='heavy')
            self.assertEqual(out, draft)
            self.assertTrue(any('改动了 text 演示框' in x for x in logs))

    async def test_lite_code_change_falls_back_to_selected_model(self):
        draft = _build_valid_solution('初稿说明。')
        changed_code = draft.replace('int main() { return 0; }', 'int main() { return 1; }', 1)
        fallback = _build_valid_solution('原选模型润色后的课堂大白话。')

        class DummyLlm:
            model = 'deepseek-v4-pro'

            def __init__(self):
                self.models: list[str | None] = []

            def chat(self, _messages, model=None):
                self.models.append(model)
                return changed_code if model == 'gemini-flash-lite' else fallback

        with tempfile.TemporaryDirectory() as tmp:
            llm = DummyLlm()
            ctx = SkillContext(job_id='t3', work_root=Path(tmp), llm=llm, options={})
            logs: list[str] = []
            out = await _humanize_pass(ctx, draft, 'P1303', logs, mode='heavy')

        self.assertEqual(llm.models, ['gemini-flash-lite', 'deepseek-v4-pro'])
        self.assertIn('原选模型润色后的课堂大白话', out)
        self.assertEqual(issues_of(out, 'P1303', mode='heavy'), [])

    async def test_code_change_from_both_polish_models_keeps_original_draft(self):
        draft = _build_valid_solution('初稿说明。')
        changed_code = draft.replace('int main() { return 0; }', 'int main() { return 1; }', 1)

        class DummyLlm:
            model = 'deepseek-v4-pro'

            def chat(self, _messages, model=None):
                return changed_code

        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext(job_id='t4', work_root=Path(tmp), llm=DummyLlm(), options={})
            logs: list[str] = []
            out = await _humanize_pass(ctx, draft, 'P1303', logs, mode='heavy')

        self.assertEqual(out, draft)
        self.assertTrue(any('改动了代码块' in x for x in logs))

    def test_extract_subtask_info_detects_markdown_testcase_table(self):
        from app.skills.problem_solution import extract_subtask_info

        stmt = '\n'.join([
            '#### 数据范围',
            '| 测试点编号 | $n\\le$ | $\\max a_i\\le$ |',
            '| :-: | :-: | :-: |',
            '| $1$ | $1$ | $5$ |',
            '| $2\\sim4$ | $2$ | $5$ |',
        ])
        has_subtasks, props = extract_subtask_info(stmt)
        self.assertTrue(has_subtasks)
        self.assertEqual(props, [])
        self.assertEqual(select_solution_mode(stmt, 2, ['CSP-J']), ('heavy', False))


if __name__ == '__main__':
    unittest.main()
