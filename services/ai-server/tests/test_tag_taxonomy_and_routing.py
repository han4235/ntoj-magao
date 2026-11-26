import re
import unittest
from pathlib import Path
from unittest import mock

from app import training
from app.ojimport_spec import (
    normalize_gesp_level,
    normalize_tags,
    strip_official_difficulty_marker,
)
from app.python_problem_pack import normalize_python_item
from app.tag_taxonomy import (
    CHAPTER_GESP_LEVEL,
    CHAPTER_NOI_LEVEL,
    COURSE_BY_TITLE,
    GESP_OUT_OF_SYLLABUS_TAGS,
    PYTHON_ONLY_TAGS,
    STAGE_COURSES,
    TAG_ALIASES,
    TAG_META,
    compact_taxonomy_markdown,
    has_out_of_gesp_tag,
    resolve_knowledge_tags,
    route_cpp_course,
)
from app.webpage import problem_container


class TagTaxonomyTests(unittest.TestCase):
    def test_stage_courses_and_tag_counts(self):
        self.assertEqual(len(STAGE_COURSES), 19)
        self.assertEqual(len(COURSE_BY_TITLE), 19)

        cpp_chapters = [ch for c in STAGE_COURSES for ch in c.chapters]
        self.assertEqual(len(cpp_chapters), 162)
        self.assertEqual(len(set(cpp_chapters)), 162, '细粒度标准章节标签不得重复')
        self.assertEqual(set(CHAPTER_GESP_LEVEL.keys()), set(cpp_chapters))
        self.assertEqual(set(CHAPTER_NOI_LEVEL.keys()), set(cpp_chapters))
        self.assertEqual(len(PYTHON_ONLY_TAGS), 5)
        self.assertEqual(len(TAG_META), 162 + 5)

        self.assertEqual(
            GESP_OUT_OF_SYLLABUS_TAGS,
            {ch for ch, lv in CHAPTER_GESP_LEVEL.items() if lv == 'adv'},
        )
        self.assertEqual(len(GESP_OUT_OF_SYLLABUS_TAGS), 57)
        for tag in GESP_OUT_OF_SYLLABUS_TAGS:
            self.assertIn(tag, TAG_META, f'超纲标签 {tag} 必须在 TAG_META 中')

        # 2024-2026 GESP 实考校准回归校验
        self.assertEqual(CHAPTER_GESP_LEVEL['字符与ASCII'], '3')
        self.assertEqual(CHAPTER_GESP_LEVEL['树的存储与遍历'], '6')
        self.assertEqual(CHAPTER_GESP_LEVEL['并查集'], '7')
        self.assertEqual(CHAPTER_GESP_LEVEL['二分图判定与染色'], '7')
        self.assertEqual(CHAPTER_GESP_LEVEL['树上差分'], '8')
        self.assertEqual(CHAPTER_GESP_LEVEL['二分图匹配'], 'adv')
        self.assertEqual(CHAPTER_GESP_LEVEL['单调队列'], 'adv')

        # 别名表禁止与标准词碰撞，且值必须全部命中 TAG_META
        for alias, target in TAG_ALIASES.items():
            self.assertNotIn(alias, TAG_META, f'别名 {alias} 不得与标准词重复')
            self.assertIn(target, TAG_META, f'别名 {alias} 指向的目标 {target} 不在 TAG_META 中')

        md_cpp = compact_taxonomy_markdown(include_python=False)
        md_py = compact_taxonomy_markdown(include_python=True)
        self.assertIn('动态规划基础', md_cpp)
        self.assertNotIn('Python专属容器与IO', md_cpp)
        self.assertIn('Python专属容器与IO', md_py)
        self.assertIn('字典与集合', md_py)

    def test_frontend_data_ts_chapter_gesp_map_matches_backend_taxonomy(self):
        data_ts = Path(__file__).resolve().parents[3] / 'packages' / 'dtoj-training' / 'data.ts'
        text = data_ts.read_text(encoding='utf-8')
        m = re.search(r'export const chapterGespLevelMap:[^=]*=\s*\{(.*?)\n\};', text, re.S)
        self.assertIsNotNone(m, 'data.ts 缺少 chapterGespLevelMap')
        ts_map: dict[str, str] = {}
        for line in m.group(1).splitlines():
            pair = re.match(r"^\s*'?([^':/\s][^':]*?)'?\s*:\s*'([^']+)'\s*,", line)
            if pair:
                ts_map[pair.group(1)] = pair.group(2)

        for ch, expected_lv in CHAPTER_GESP_LEVEL.items():
            self.assertIn(ch, ts_map, f'data.ts chapterGespLevelMap 缺少章节：{ch}')
            self.assertEqual(ts_map[ch], expected_lv, f'data.ts 章节 {ch} GESP 级别不一致')

    def test_synonym_normalization_and_primary_tag_ordering(self):
        cases = [
            (['Dijkstra'], None, 'Dijkstra最短路', '图论'),
            (['dijkstra'], None, 'Dijkstra最短路', '图论'),
            (['SPFA'], None, 'SPFA与负环次短路', '图论'),
            (['二叉排序树'], None, '二叉搜索树', '树'),
            (['快速排序'], None, '快速排序与第k大', '排序'),
            (['折半搜索'], None, '折半搜索', '搜索'),
            (['乘法逆元'], None, '逆元与欧拉定理', '数论'),
            (['平面几何'], None, '基础平面几何', '数学'),
            (['凸包'], None, '计算几何', '数学'),
            (['DFS'], None, '迷宫与回溯', '搜索'),
            (['RMQ'], None, 'ST表', '数据结构'),
            (['BIT'], None, '树状数组', '数据结构'),
            (['LCA'], None, '树上倍增与LCA', '树'),
            (['Dinic'], None, '最大流与最小割', '图论'),
            (['0-1背包'], None, '01背包', '动态规划'),
            (['单源最短路', '优先队列'], '二分答案', '二分答案', '二分'),
            # 旧章节名兼容别名
            (['线性DP'], None, '一维线性DP', '动态规划'),
            (['字符与字符串'], None, '字符串处理与模拟', '字符串'),
            (['顺序与输入输出'], None, '变量与算术运算', '基础语法'),
        ]
        for raw_tags, primary, expected_first, expected_umbrella in cases:
            with self.subTest(raw_tags=raw_tags, primary=primary):
                tags, issues = resolve_knowledge_tags(raw_tags, primary_tag=primary, language='cpp')
                self.assertEqual(issues, [])
                self.assertEqual(tags[0], expected_first)
                self.assertIn(expected_umbrella, tags)

    def test_rejects_wild_invented_tags(self):
        tags, issues = resolve_knowledge_tags(['量子退火大法'], language='cpp')
        self.assertEqual(tags, [])
        self.assertTrue(issues)
        self.assertIn('量子退火大法', issues[0])

        with self.assertRaisesRegex(ValueError, '量子退火大法'):
            normalize_tags(['量子退火大法', 'GESP四级'], 4)

    def test_strict_fine_grained_rejects_standalone_coarse_umbrella(self):
        tags, issues = resolve_knowledge_tags(['动态规划'], language='cpp', strict_fine_grained=True)
        self.assertEqual(tags, [])
        self.assertTrue(any('粒度过粗' in msg for msg in issues))

        # 同大类已有细粒度标签时，粗大类被自动吸收而不报错
        tags2, issues2 = resolve_knowledge_tags(['动态规划', '01背包'], language='cpp', strict_fine_grained=True)
        self.assertEqual(issues2, [])
        self.assertEqual(tags2, ['01背包', '动态规划'])

    def test_basic_syntax_noise_stripping_vs_pure_syntax_problem(self):
        # 存在中高级算法时自动剥离底层语法噪音
        adv_tags, adv_issues = resolve_knowledge_tags(
            ['01背包', '单层循环', '一维数组'], language='cpp',
        )
        self.assertEqual(adv_issues, [])
        self.assertEqual(adv_tags, ['01背包', '动态规划'])

        # 纯语法题保留语法细粒度标签，并补齐「基础语法」大类
        syntax_tags, syntax_issues = resolve_knowledge_tags(
            ['基础条件判断', '循环累加与最值'], language='cpp',
        )
        self.assertEqual(syntax_issues, [])
        self.assertEqual(syntax_tags, ['基础条件判断', '循环累加与最值', '基础语法'])

    def test_out_of_syllabus_gesp_level_none_allowed_but_in_syllabus_rejected(self):
        for tag in ('线段树基础', '状压DP', '最大流与最小割', '单调栈', '单调队列', '离散化', '逆元与欧拉定理', '计算几何', '二分图匹配'):
            with self.subTest(tag=tag):
                self.assertTrue(has_out_of_gesp_tag([tag]))
                norm = normalize_tags([tag], gesp_level=None)
                self.assertEqual(norm[0], tag)
                self.assertFalse(any(t.startswith('GESP') for t in norm))

        # 显式 contest_type='超纲' 且 gesp_level=None 放行；传非空 gesp_level 报错
        self.assertIsNone(normalize_gesp_level(None, '超纲'))
        with self.assertRaisesRegex(ValueError, 'gesp_level 设为 null'):
            normalize_gesp_level(8, '超纲')

        # 考纲内题目 gesp_level=None 必须报错（含本次实考校准纳入纲内的 3 项）
        for in_tag in ('过程模拟', '并查集', '树上差分', '二分图判定与染色', '树的存储与遍历'):
            self.assertFalse(has_out_of_gesp_tag([in_tag]))
            with self.assertRaisesRegex(ValueError, 'gesp_level'):
                normalize_tags([in_tag], gesp_level=None)

    def test_route_cpp_course_maps_1_to_1_and_handles_aliases(self):
        r1 = route_cpp_course(['01背包', '动态规划', 'GESP六级'])
        self.assertIsNotNone(r1)
        self.assertEqual(r1['course'], '动态规划基础')
        self.assertEqual(r1['chapter'], '01背包')
        self.assertEqual(r1['primary_tag'], '01背包')

        r2 = route_cpp_course(['官方真题', 'Dijkstra', 'CSP-S'])
        self.assertIsNotNone(r2)
        self.assertEqual(r2['course'], '图论基础')
        self.assertEqual(r2['chapter'], 'Dijkstra最短路')

        r3 = route_cpp_course(['折半搜索'])
        self.assertIsNotNone(r3)
        self.assertEqual((r3['course'], r3['chapter']), ('深度优先搜索', '折半搜索'))

        r4 = route_cpp_course(['二叉排序树'])
        self.assertIsNotNone(r4)
        self.assertEqual((r4['course'], r4['chapter']), ('树论专题', '二叉搜索树'))

        r5 = route_cpp_course(['树的遍历'])
        self.assertIsNotNone(r5)
        self.assertEqual((r5['course'], r5['chapter']), ('树论专题', '树的存储与遍历'))

        r6 = route_cpp_course(['二分图染色与匹配'])
        self.assertIsNotNone(r6)
        self.assertEqual((r6['course'], r6['chapter']), ('图论基础', '二分图判定与染色'))

        r7 = route_cpp_course(['匈牙利算法'])
        self.assertIsNotNone(r7)
        self.assertEqual((r7['course'], r7['chapter']), ('图论进阶', '二分图匹配'))

        self.assertIsNone(route_cpp_course(['Python', '列表']))


class WebpageSourceTagsTests(unittest.TestCase):
    def test_problem_container_extracts_source_tags_filters_rating_and_marker_strips_cleanly(self):
        html = (
            '<html><body>'
            '<div class="sidebar">'
            '<span class="tag-box">dp</span>'
            '<span class="tag-box">greedy</span>'
            '<span class="tag-box">*1600</span>'
            '<span class="tag-box">2024</span>'
            '</div>'
            '<div class="problem-statement"><p>求最大得分。</p></div>'
            '</body></html>'
        )
        extracted = problem_container(html)
        self.assertIn('【原站参考标签：dp, greedy】', extracted)
        self.assertNotIn('*1600', extracted)
        self.assertNotIn('2024', extracted)

        dirty = '【原站官方难度：4】\n【原站参考标签：dp, greedy】\n\n求最大得分。'
        self.assertEqual(strip_official_difficulty_marker(dirty), '求最大得分。')


class PythonTagValidationTests(unittest.TestCase):
    def _base_python_item(self, tags: list[str], primary_tag: str | None = None) -> dict:
        item = {
            'yaml_title': 'Python 示例题',
            'heading': 'Python 示例题',
            'description': '【原站参考标签：dp】\n给定列表求结果。',
            'samples': [{'input': '1 2', 'output': '3'}],
            'tags': tags,
            'difficulty': 1,
            'difficulty_reason': '基础语法题，直接处理列表与字典',
            'std_python': 'a, b = map(int, input().split())\nprint(a + b)\n',
            'mkin_python': 'def gen_test(case: int) -> str:\n    return "1 2\\n"\n',
        }
        if primary_tag is not None:
            item['primary_tag'] = primary_tag
        return item

    def test_normalize_python_item_accepts_python_tags_and_converts_cpp_only_fallbacks(self):
        # Python 专属标签正常放行，且 description 中原站参考标签被清除
        norm_py, issues = normalize_python_item(self._base_python_item(['列表', '字典与集合']))
        self.assertEqual(issues, [])
        self.assertEqual(norm_py['description'], '给定列表求结果。')
        self.assertEqual(norm_py['tags'][0], '字典与集合')  # 列表属于底层语法噪音，字典与集合保留
        self.assertIn('基础语法', norm_py['tags'])

        # C++ 专属标签（结构体 / STL容器）在 Python 模式下自动映射为「字典与集合」
        norm_fb, issues_fb = normalize_python_item(self._base_python_item(['结构体', 'STL容器']))
        self.assertEqual(issues_fb, [])
        self.assertEqual(norm_fb['tags'], ['字典与集合', '基础语法'])

    def test_normalize_python_item_rejects_wild_tags(self):
        _, issues = normalize_python_item(self._base_python_item(['量子退火大法']))
        self.assertTrue(any('量子退火大法' in msg for msg in issues))


class _FakeDocumentColl:
    def __init__(self, training_doc: dict | None, problem_diffs: dict[int, int | None]):
        self.training_doc = training_doc
        self.problem_diffs = dict(problem_diffs)
        self.updates: list[tuple[dict, dict]] = []

    def find_one(self, query, projection=None):
        if query.get('docType') == training.TRAINING_DOC_TYPE:
            return self.training_doc
        return None

    def find(self, query, projection=None):
        ids = (query.get('docId') or {}).get('$in') or []
        return [
            {'docId': pid, 'difficulty': self.problem_diffs.get(pid)}
            for pid in ids
            if pid in self.problem_diffs
        ]

    def update_one(self, filt, update):
        self.updates.append((filt, update))
        if self.training_doc is not None and '$set' in update:
            self.training_doc.update(update['$set'])


class _FakeMongoClient:
    def __init__(self, coll: _FakeDocumentColl):
        self._db = {'document': coll}

    def __getitem__(self, name):
        return self._db

    def close(self):
        pass


class CourseRoutingAndMergeTests(unittest.TestCase):
    def test_plan_unified_19_courses_and_preserved_special_routes(self):
        # GESP 编程题直接归入 19 门标准课程
        gesp_plan = training.plan(['01背包', '动态规划', '官方真题', 'GESP六级'], '小杨的背包')
        self.assertEqual(len(gesp_plan), 1)
        self.assertEqual(gesp_plan[0]['course'], '动态规划基础')
        self.assertEqual(gesp_plan[0]['chapter'], '01背包')
        self.assertEqual(gesp_plan[0]['course_chapters'], list(COURSE_BY_TITLE['动态规划基础'].chapters))

        # 超纲题归入对应提高课程
        adv_plan = training.plan(['线段树基础', '数据结构'], '区间修改与查询')
        self.assertEqual(len(adv_plan), 1)
        self.assertEqual(adv_plan[0]['course'], '高级数据结构')
        self.assertEqual(adv_plan[0]['chapter'], '线段树基础')

        # 保留特殊路由：GESP 理论题
        theory_plan = training.plan(['GESP四级理论'], 'GESP202506四级客观题')
        self.assertEqual(len(theory_plan), 1)
        self.assertEqual(theory_plan[0]['course'], 'GESP四级理论训练')
        self.assertEqual(theory_plan[0]['chapter'], '2025年6月认证')

        # 保留特殊路由：CIE/GESP Python 考级综合训练
        py_exam = training.plan(['CIE', 'Python三级', '2025年06月'], 'Python 三级真题')
        self.assertEqual(len(py_exam), 1)
        self.assertEqual(py_exam[0]['course'], 'CIE Python 三级考试训练')
        self.assertEqual(py_exam[0]['chapter'], '2025年06月')

        # 其他 Python 题不误入 C++ 19 门课程
        self.assertEqual(training.plan(['Python', '列表', '基础语法'], '普通Python题'), [])

    def test_plan_csp_js_dual_routing_with_year(self):
        csp_j = training.plan(['二分答案', '二分', 'CSP-J', '官方真题'], '2024年 CSP-J 复赛 T2')
        self.assertEqual(len(csp_j), 2)
        self.assertEqual((csp_j[0]['course'], csp_j[0]['chapter']), ('二分与三分', '二分答案'))
        self.assertEqual((csp_j[1]['course'], csp_j[1]['chapter']), ('CSP-J复赛', '2024年 CSP-J复赛'))

        csp_s = training.plan(['强连通分量', '图论', 'CSP-S', '官方真题'], 'CSP-S 2023 复赛')
        self.assertEqual(len(csp_s), 2)
        self.assertEqual((csp_s[0]['course'], csp_s[0]['chapter']), ('图论进阶', '强连通分量'))
        self.assertEqual((csp_s[1]['course'], csp_s[1]['chapter']), ('CSP-S复赛', '2023年复赛'))

    def test_merge_pymongo_inserts_new_chapter_in_canonical_order(self):
        tdoc = {
            '_id': 't1',
            'title': '动态规划基础',
            'dag': [
                {'_id': 1, 'title': '一维线性DP', 'requireNids': [], 'pids': [10]},
                {'_id': 2, 'title': '区间DP', 'requireNids': [], 'pids': [20]},
            ],
        }
        coll = _FakeDocumentColl(tdoc, {10: 2, 20: 4, 30: 3})
        fake_pymongo = mock.MagicMock()
        fake_pymongo.MongoClient.return_value = _FakeMongoClient(coll)

        chapters = list(COURSE_BY_TITLE['动态规划基础'].chapters)
        with mock.patch.dict('sys.modules', {'pymongo': fake_pymongo}):
            res = training._merge_pymongo(
                {'docId': 30},
                '动态规划基础',
                '算法专题',
                'CSP-J',
                '01背包',
                course_chapters=chapters,
            )

        self.assertEqual(res['action'], 'chapter')
        self.assertEqual([n['title'] for n in tdoc['dag']], ['一维线性DP', '01背包', '区间DP'])
        self.assertEqual(tdoc['dag'][1]['pids'], [30])

    def test_merge_pymongo_inserts_pids_by_difficulty_ascending_and_skips_duplicates(self):
        tdoc = {
            '_id': 't2',
            'title': '动态规划基础',
            'dag': [
                {'_id': 1, 'title': '01背包', 'requireNids': [], 'pids': [101, 102, 103]},
            ],
        }
        diffs = {101: 2, 102: 4, 103: None, 104: 3, 105: 1, 106: None}
        coll = _FakeDocumentColl(tdoc, diffs)
        fake_pymongo = mock.MagicMock()
        fake_pymongo.MongoClient.return_value = _FakeMongoClient(coll)

        with mock.patch.dict('sys.modules', {'pymongo': fake_pymongo}):
            r1 = training._merge_pymongo({'docId': 104}, '动态规划基础', '算法专题', 'CSP-J', '01背包')
            r2 = training._merge_pymongo({'docId': 105}, '动态规划基础', '算法专题', 'CSP-J', '01背包')
            r3 = training._merge_pymongo({'docId': 106}, '动态规划基础', '算法专题', 'CSP-J', '01背包')
            r_dup = training._merge_pymongo({'docId': 104}, '动态规划基础', '算法专题', 'CSP-J', '01背包')

        self.assertEqual(r1['action'], 'appended')
        self.assertEqual(r2['action'], 'appended')
        self.assertEqual(r3['action'], 'appended')
        self.assertEqual(r_dup['action'], 'skip')
        self.assertEqual(tdoc['dag'][0]['pids'], [105, 101, 104, 102, 103, 106])


if __name__ == '__main__':
    unittest.main()
