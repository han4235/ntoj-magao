import tempfile
import unittest
from pathlib import Path

from app.skills.base import SkillContext
from app.skills.problem_solution import (
    _humanize_pass,
    _user_prompt,
    issues_of,
)
from app.solution_spec import solution_llm_system


def _build_valid_solution(extra_analysis: str = '把苹果放进盘子里，减 1 能变过去，加 1 能变回来。') -> str:
    body = [
        '# P1303 鸣人的影分身',
        '## 题目描述',
        '题面含有双射这个词也不应该误伤，因为只在算法分析之后查黑话。',
        '## 输入格式',
        '输入两数。',
        '## 输出格式',
        '输出答案。',
        '## 输入输出样例',
        '```text\n1\n```',
        '## 数据范围',
        '1 <= N <= 10',
        '## 算法分析',
        '### 问题建模',
        extra_analysis,
        '### 算法演进',
        '#### 档位 1：搜索',
        '暴力枚举。',
        '#### 档位 2：动态规划',
        '表格递推。',
        '### 算法步骤',
        '一步步算。',
        '## 代码实现',
        '### 版本 1｜档位 1：搜索',
        '```cpp\n#include <bits/stdc++.h>\nint main() { return 0; }\n```',
        '### 版本 2｜档位 2：满分解',
        '```cpp\n#include <bits/stdc++.h>\nint main() { return 0; }\n```',
        '## 复杂度分析',
        '### 时间复杂度',
        'O(N^2)',
        '### 空间复杂度',
        'O(N^2)',
        '## 边界情况与易错点',
        '注意清零。',
    ]
    while len(body) < 205:
        body.append('补充说明行。')
    return '\n'.join(body)


class ProblemSolutionHumanizeTests(unittest.IsolatedAsyncioTestCase):
    def test_plan_a_prompts_include_kid_friendly_rules(self):
        solution_llm_system.cache_clear()
        sys_prompt = solution_llm_system()
        self.assertIn('小学五六年级和初中生', sys_prompt)
        self.assertIn('分苹果、放盘子', sys_prompt)
        user_prompt = _user_prompt('P1303', '鸣人的影分身', '题面')
        self.assertIn('小学高年级和初中生', user_prompt)

    def test_plan_b_issues_of_catches_jargon_in_analysis_only(self):
        clean_md = _build_valid_solution()
        self.assertEqual(issues_of(clean_md, 'P1303'), [])

        jargon_md = _build_valid_solution('这两个集合构成双射，因此至关重要。')
        issues = issues_of(jargon_md, 'P1303')
        self.assertEqual(len(issues), 1)
        self.assertIn('双射', issues[0])
        self.assertIn('至关重要', issues[0])

    def test_ungraded_solution_accepts_one_short_complete_program(self):
        draft = _build_valid_solution().split('补充说明行。', 1)[0]
        start = draft.index('#### 档位 1')
        end = draft.index('### 算法步骤', start)
        draft = draft[:start] + '逐个处理数据即可。\n' + draft[end:]
        start = draft.index('### 版本 1')
        end = draft.index('## 复杂度分析', start)
        program = '```cpp\n#include <bits/stdc++.h>\nint main() { return 0; }\n```\n'
        draft = draft[:start] + program + draft[end:]
        self.assertEqual(issues_of(draft, 'P1303'), [])
        self.assertTrue(issues_of(draft.replace(program, program * 2), 'P1303'))
        self.assertTrue(issues_of(draft.replace(program, ''), 'P1303'))

    def test_graded_solution_checks_stage_numbers(self):
        draft = _build_valid_solution().replace('版本 2｜档位 2', '版本 2｜档位 1')
        self.assertTrue(any('一一对应' in issue for issue in issues_of(draft, 'P1303')))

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
            out = await _humanize_pass(ctx, draft, 'P1303', logs)
            self.assertIn('润色后的五六年级课堂大白话', out)
            self.assertEqual(ctx.llm.models, ['gemini-flash-lite'])
            self.assertTrue(any('通过校验，采用润色稿' in x for x in logs))

        broken = _build_valid_solution('润色结果却冒出了双射这个词。')
        with tempfile.TemporaryDirectory() as tmp:
            ctx = SkillContext(job_id='t2', work_root=Path(tmp), llm=DummyLlm(broken), options={})
            logs = []
            out = await _humanize_pass(ctx, draft, 'P1303', logs)
            self.assertEqual(out, draft)
            self.assertEqual(ctx.llm.models, ['gemini-flash-lite', 'deepseek-v4-pro'])
            self.assertTrue(any('保留已过检初稿' in x for x in logs))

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
            out = await _humanize_pass(ctx, draft, 'P1303', logs)

        self.assertEqual(llm.models, ['gemini-flash-lite', 'deepseek-v4-pro'])
        self.assertIn('原选模型润色后的课堂大白话', out)
        self.assertEqual(issues_of(out, 'P1303'), [])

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
            out = await _humanize_pass(ctx, draft, 'P1303', logs)

        self.assertEqual(out, draft)
        self.assertTrue(any('改动了代码块' in x for x in logs))


if __name__ == '__main__':
    unittest.main()
