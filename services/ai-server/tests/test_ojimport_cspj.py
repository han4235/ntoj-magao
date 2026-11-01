import unittest

from app.ojimport_spec import normalize_gesp_level, normalize_tags
from app.training import plan


class OjimportCspjTests(unittest.TestCase):
    def test_gesp_tag_normalization_remains_compatible(self):
        self.assertEqual(
            normalize_tags(['动态规划', '背包', '官方真题'], 4),
            ['动态规划', '背包', '官方真题', 'GESP四级'],
        )

    def test_cspj_tags_keep_contest_markers_and_knowledge_tags(self):
        self.assertEqual(
            normalize_tags(['CSP-J', '枚举', '模拟', '官方真题'], None, 'CSP-J'),
            ['枚举', '模拟', 'CSP-J', '官方真题'],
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

    def test_cspj_metadata_overrides_algorithm_major_direction(self):
        result = plan(['图论', '最短路', 'CSP-J', '官方真题'], '最短路题')
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]['course'], '图论')
        self.assertEqual(result[0]['direction'], 'CSP-J')
        self.assertEqual(result[0]['algo'], ['图论', '最短路'])

if __name__ == '__main__':
    unittest.main()
