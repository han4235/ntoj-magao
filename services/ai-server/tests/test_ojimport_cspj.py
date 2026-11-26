import unittest

from app.luogu import _normalize_luogu_difficulty, problem_markdown
from app.ojimport_spec import (
    extract_official_difficulty,
    normalize_gesp_level,
    normalize_tags,
    strip_official_difficulty_marker,
    validate_programming_difficulty,
)
from app.python_problem_pack import normalize_python_item, python_single_issues
from app.skills.pdf_to_packs import _single_issues
from app.training import plan


class OjimportCspjTests(unittest.TestCase):
    def test_gesp_tag_normalization_remains_compatible(self):
        self.assertEqual(
            normalize_tags(['动态规划', '背包', '官方真题'], 4),
            ['一维线性DP', '动态规划', '官方真题', 'GESP四级'],
        )
        self.assertEqual(
            normalize_tags(['01背包', '动态规划', '官方真题'], 6),
            ['01背包', '动态规划', '官方真题', 'GESP六级'],
        )

    def test_cspj_tags_keep_contest_markers_and_knowledge_tags(self):
        self.assertEqual(
            normalize_tags(['CSP-J', '枚举', '模拟', '官方真题'], None, 'CSP-J'),
            ['单重与多重枚举', '过程模拟', '枚举', '模拟', 'CSP-J', '官方真题'],
        )

    def test_cspj_level_must_be_null_and_gesp_level_stays_normalized(self):
        self.assertIsNone(normalize_gesp_level(None, 'CSP-J'))
        self.assertEqual(normalize_gesp_level('4', 'GESP'), 4)
        with self.assertRaisesRegex(ValueError, 'gesp_level 设为 null'):
            normalize_gesp_level(0, 'CSP-J')

    def test_cspj_rejects_missing_markers_gesp_tags_and_wrong_level(self):
        cases = [
            (['枚举', '模拟', 'CSP-J'], None, 'CSP-J'),
            (['枚举', '模拟', 'CSP-J', '官方真题', 'GESP三级'], None, 'CSP-J'),
            (['枚举', '模拟', 'CSP-J', '官方真题'], 3, 'CSP-J'),
            (['枚举', '模拟', 'GESP三级'], None, 'CSP-J'),
        ]
        for tags, level, contest_type in cases:
            with self.subTest(tags=tags, level=level), self.assertRaises(ValueError):
                normalize_tags(tags, level, contest_type)

    def test_cspj_routes_to_canonical_19_courses_and_dual_routes_with_year(self):
        result = plan(['Dijkstra最短路', '图论', 'CSP-J', '官方真题'], '最短路题')
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]['course'], '图论基础')
        self.assertEqual(result[0]['chapter'], 'Dijkstra最短路')
        self.assertEqual(result[0]['direction'], 'CSP-S')
        self.assertEqual(result[0]['algo'], ['Dijkstra最短路'])

        dual = plan(['Dijkstra最短路', '图论', 'CSP-J', '官方真题'], 'CSP-J 2024 最短路题')
        self.assertEqual(len(dual), 2)
        self.assertEqual(dual[0]['course'], '图论基础')
        self.assertEqual(dual[1]['course'], 'CSP-J复赛')
        self.assertEqual(dual[1]['chapter'], '2024年 CSP-J复赛')
        self.assertEqual(dual[1]['direction'], 'CSP-J')

    def test_validate_programming_difficulty_enforces_range_reason_and_gesp_caps(self):
        reason = '一维数组模拟，直接循环计数，对标 P1980'
        self.assertEqual(validate_programming_difficulty(1, gesp_level=1, difficulty_reason=reason), (1, []))
        self.assertEqual(validate_programming_difficulty(3, gesp_level=4, difficulty_reason=reason), (3, []))
        self.assertEqual(validate_programming_difficulty(4, gesp_level=8, difficulty_reason=reason), (4, []))
        self.assertEqual(validate_programming_difficulty(5, gesp_level=8, difficulty_reason=reason), (5, []))
        # 缺少 difficulty_reason 时拦截
        _, issues = validate_programming_difficulty(2, gesp_level=3, difficulty_reason='')
        self.assertTrue(any('difficulty_reason' in msg for msg in issues))
        # 0 / 缺省 / 越界 均报错拦截
        for invalid in (0, None, '', 8, -1, True):
            _, issues = validate_programming_difficulty(invalid, gesp_level=3, difficulty_reason=reason)
            self.assertTrue(issues, f'Expected issues for {invalid!r}')
        # GESP 等级难度上限拦截（如把 GESP 1 级判 3，把 GESP 4 级判 4，把 GESP 8 级判 6）
        for level, too_high in ((1, 3), (2, 3), (3, 4), (4, 4), (5, 5), (6, 5), (7, 6), (8, 6)):
            _, issues = validate_programming_difficulty(too_high, gesp_level=level, difficulty_reason=reason)
            self.assertTrue(issues, f'Expected cap error for GESP {level} with difficulty {too_high}')
        # 原站官方难度直接采信，不受 GESP 上限误杀且不要求 difficulty_reason
        self.assertEqual(
            validate_programming_difficulty(2, gesp_level=4, official_difficulty=4),
            (4, []),
        )

    def test_luogu_official_difficulty_extracted_adopted_and_stripped_from_description(self):
        html = (
            '<html><body><script>{"instance":"lg","data":{"problem":{'
            '"name":"A+B Problem","difficulty":4,'
            '"contenu":{"description":"求两数之和","formatI":"两个整数","formatO":"一个整数"},'
            '"samples":[["1 2","3"]]}}}</script></body></html>'
        )
        md = problem_markdown(html)
        self.assertIn('【原站官方难度：4】', md)
        self.assertEqual(extract_official_difficulty(md), 4)
        self.assertEqual(strip_official_difficulty_marker('【原站官方难度：4】\n\n求两数之和'), '求两数之和')
        py_data = {
            'problems': [{
                'yaml_title': 'A+B',
                'heading': 'A+B',
                'description': '【原站官方难度：4】\n求两数之和',
                'samples': [{'input': '1 2', 'output': '3'}],
                'tags': ['模拟', 'GESP四级'],
                'difficulty': 1,
                'std_python': 'a, b = map(int, input().split())\nprint(a + b)\n',
                'mkin_python': 'def gen_test(case: int) -> str:\n    return "1 2\\n"\n',
            }],
        }
        self.assertEqual(python_single_issues(py_data, text=md), [])
        self.assertEqual(py_data['problems'][0]['difficulty'], 4)
        norm_py, py_issues = normalize_python_item(py_data['problems'][0])
        self.assertEqual(py_issues, [])
        self.assertEqual(norm_py['description'], '求两数之和')

        cpp_data = {
            'problems': [{
                'yaml_title': 'A+B',
                'heading': 'A+B',
                'contest_type': 'GESP',
                'gesp_level': 4,
                'description': '【原站官方难度：4】\n求两数之和',
                'samples': [{'input': '1 2', 'output': '3'}],
                'tags': ['模拟', '数组', 'GESP四级'],
                'difficulty': 2,
                'std_cpp': '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}\n',
                'mkin_h': 'void test(int i, ofstream& fout) { fout << "1 2\\n"; }\n',
            }],
        }
        # 官方难度 4 高于 GESP 4 级上限 3，不应被误杀
        self.assertEqual(_single_issues(cpp_data, text=md), [])
        self.assertEqual(cpp_data['problems'][0]['difficulty'], 4)

    def test_luogu_eight_tier_difficulty_maps_to_seven_tier(self):
        expected = {0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 5, 7: 6, 8: 7, 9: 0}
        for raw, mapped in expected.items():
            self.assertEqual(_normalize_luogu_difficulty(raw), mapped)

    def test_single_llm_system_stays_compact_and_covers_all_eight_gesp_levels(self):
        from app.ojimport_spec import single_llm_system

        prompt = single_llm_system()
        # 去除 80KB 原始一级课件硬拼后，prompt 从 ~115k 瘦身至 ~36k 且完整覆盖 1~8 级思维画像
        self.assertLess(len(prompt), 45000)
        for lv in '一二三四五六七八':
            self.assertIn(f'#### GESP {lv}级', prompt)


if __name__ == '__main__':
    unittest.main()
