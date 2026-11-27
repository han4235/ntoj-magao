"""编程题题名清洗规范单测（C++ 与 Python 录题共享）。"""
from __future__ import annotations

import unittest

from app.ojimport_spec import normalize_problem_title, pick_titles
from app.python_problem_pack import normalize_python_item


class TitleNormalizationTests(unittest.TestCase):
    def test_strip_contest_and_pid_prefixes(self) -> None:
        cases = [
            ('[语言月赛 202604] 差不多就得了', '差不多就得了'),
            ('[语言月赛 202604] 生日邀请', '生日邀请'),
            ('[语言月赛 202604] 生日邀请 (Hard Version)', '生日邀请 (Hard Version)'),
            ('[语言月赛 202604] 礼堂预约 II', '礼堂预约 II'),
            ('[CSP-J 2024] [Div.2] 地图探险（民间数据）', '地图探险'),
            ('【GESP202509三级】分糖果', '分糖果'),
            ('GESP 6级｜移除前导o(Trimo)', '移除前导o(Trimo)'),
            ('P1001 A+B Problem', 'A+B Problem'),
            ('ABC350A - Past ABCs', 'Past ABCs'),
            ('lgT752688 [语言月赛 202604] 生日邀请（官方数据）', '生日邀请'),
            ('【模板】树状数组 1', '【模板】树状数组 1'),
            ('[模板] 单源最短路径（标准版）', '【模板】单源最短路径（标准版）'),
            ('[语言月赛 202604] [模板] 前缀和', '【模板】前缀和'),
            ('[仅括号标题]', '[仅括号标题]'),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(normalize_problem_title(raw), expected)

    def test_pick_titles_normalizes_both_yaml_and_heading(self) -> None:
        yaml_title, heading = pick_titles({
            'yaml_title': '[语言月赛 202605] 转录',
            'heading': '[语言月赛 202605] 转录（民间数据）',
        })
        self.assertEqual(yaml_title, '转录')
        self.assertEqual(heading, '转录')

    def test_python_pack_normalizes_titles(self) -> None:
        norm, issues = normalize_python_item({
            'yaml_title': '[语言月赛 202604] 生日邀请 (Hard Version)',
            'heading': 'P16321 [语言月赛 202604] 生日邀请 (Hard Version)',
            'description': '给定输入求输出。',
            'samples': [{'input': '1\n', 'output': '1\n'}],
            'std_python': 'print(input())\n',
            'mkin_python': 'def gen_test(case):\n    return "1\\n"\n',
            'primary_tag': '顺序结构',
            'tags': ['顺序结构'],
            'difficulty': 1,
            'difficulty_reason': '基础输入输出',
        })
        self.assertEqual(issues, [])
        self.assertEqual(norm['yaml_title'], '生日邀请 (Hard Version)')
        self.assertEqual(norm['heading'], '生日邀请 (Hard Version)')


if __name__ == '__main__':
    unittest.main()
