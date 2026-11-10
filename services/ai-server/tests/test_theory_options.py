import tempfile
import unittest
from pathlib import Path

from app.skills.pdf_to_packs import _theory_option_lines, _theory_pack


class TheoryOptionTests(unittest.TestCase):
    def test_multiline_numeric_output_remains_a_single_option(self):
        self.assertEqual(_theory_option_lines('3\n4'), ['+  ```', '   3', '   4', '   ```'])

    def test_fenced_and_unfenced_multiline_code_stays_in_one_list_item(self):
        fenced = '```cpp\nres = f1 + f2;\nf1 = f2;\nf2 = res;\n```'
        raw = 'struct Person {\n    int age;\n};'
        self.assertEqual(_theory_option_lines(fenced), [
            '+  ```cpp', '   res = f1 + f2;', '   f1 = f2;', '   f2 = res;', '   ```'])
        self.assertEqual(_theory_option_lines(raw), [
            '+  ```', '   struct Person {', '       int age;', '   };', '   ```'])

    def test_single_line_backticks_cannot_break_option(self):
        self.assertEqual(_theory_option_lines('普通选项'), ['+  `普通选项`'])
        self.assertEqual(_theory_option_lines('使用 `int` 类型'), ['+  ``使用 `int` 类型``'])
        self.assertEqual(_theory_option_lines('`int`'), ['+  `` `int` ``'])

    def test_empty_non_string_and_unclosed_fence_rejected(self):
        for option in ('', None, {'text': 'x'}, '```cpp\nint x = 1;'):
            with self.subTest(option=option), self.assertRaises(ValueError):
                _theory_option_lines(option)

    def test_generated_paper_keeps_all_options_and_answer(self):
        data = {'title': '测试卷\n2026 年 6 月', 'tags': ['GESP一级理论'], 'sections': [
            {'type': 'choice', 'questions': [{'stem': '选择代码', 'options': [
                '```cpp\nres = f1 + f2;\nf1 = f2;\nf2 = res;\n```',
                'res = f1 + f2;\nf2 = res;\nf1 = f2;',
                '普通选项', '使用 `int` 类型'], 'answer': 'B'}]},
            {'type': 'judge', 'questions': [{'stem': '判断题', 'answer': 'A'}]},
        ]}
        with tempfile.TemporaryDirectory() as temp:
            result = _theory_pack(Path(temp), data, [], data['title'])
            work = result.work_dirs[0]
            self.assertIn('title: "测试卷\\n2026 年 6 月"', (work / 'problem.yaml').read_text(encoding='utf-8'))
            text = (work / 'problem_zh.md').read_text(encoding='utf-8')
            config = (work / 'testdata/config.yaml').read_text(encoding='utf-8')
            self.assertIn('+  ```cpp\n   res = f1 + f2;\n   f1 = f2;\n   f2 = res;\n   ```', text)
            self.assertIn('+  `普通选项`\n+  ``使用 `int` 类型``', text)
            self.assertEqual(text.count('{{ select('), 2)
            self.assertIn("'1':\n    - B", config)
            self.assertIn("'2':\n    - A", config)


if __name__ == '__main__':
    unittest.main()
