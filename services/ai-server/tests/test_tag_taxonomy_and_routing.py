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
    CPP_ONLY_SYNTAX_TAGS,
    GESP_OUT_OF_SYLLABUS_TAGS,
    META_SKIP_TAGS,
    PYTHON_CHAPTER_RENAME,
    PYTHON_COURSE_BY_TITLE,
    PYTHON_EXCLUDED_CHAPTERS,
    PYTHON_ONLY_TAGS,
    PYTHON_STAGE_COURSES,
    PYTHON_SYNC_MAX_GESP_LEVEL,
    PYTHON_TAG_META,
    SCRATCH_COURSE_BY_TITLE,
    SCRATCH_STAGE_COURSES,
    SCRATCH_TAG_ALIASES,
    SCRATCH_TAG_META,
    STAGE_COURSES,
    TAG_ALIASES,
    TAG_META,
    compact_taxonomy_markdown,
    has_out_of_gesp_tag,
    is_python_l14_sync_eligible,
    resolve_knowledge_tags,
    route_cpp_course,
    route_python_course,
    route_scratch_course,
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

    def test_python_stage_courses_taxonomy_and_renames(self):
        self.assertEqual(len(PYTHON_STAGE_COURSES), 19)
        self.assertEqual(len(PYTHON_COURSE_BY_TITLE), 19)
        # 与 C++ 19 门标准课在 Mongo 同库绝不撞名，且全部显式标注 language='python'
        self.assertEqual(set(COURSE_BY_TITLE.keys()) & set(PYTHON_COURSE_BY_TITLE.keys()), set())
        for c in PYTHON_STAGE_COURSES:
            self.assertEqual(c.language, 'python')
            self.assertTrue(c.title.startswith('Python '))

        py_chapters = [ch for c in PYTHON_STAGE_COURSES for ch in c.chapters]
        self.assertEqual(len(py_chapters), 162 - len(PYTHON_EXCLUDED_CHAPTERS))
        self.assertEqual(len(py_chapters), 160)
        self.assertEqual(len(set(py_chapters)), 160, 'Python 标准章节标签不得重复')
        self.assertEqual(set(PYTHON_TAG_META.keys()), set(py_chapters))

        # 纯 C++ 排除章节已剔除
        for excluded in ('指针与引用', '高精度运算'):
            self.assertIn(excluded, PYTHON_EXCLUDED_CHAPTERS)
            self.assertNotIn(excluded, PYTHON_TAG_META)

        # 6 个 Python 语法/容器适配命名全部生效
        expected_renames = {
            '格式化输入输出': '输入输出与格式化',
            '数组遍历与统计': '列表遍历与统计',
            '二维数组': '二维列表与矩阵',
            '结构体': '字典与自定义结构',
            '结构体排序': '自定义排序与key函数',
            'STL容器': 'Python常用容器',
        }
        self.assertEqual(PYTHON_CHAPTER_RENAME, expected_renames)
        for cpp_name, py_name in expected_renames.items():
            self.assertNotIn(cpp_name, PYTHON_TAG_META)
            self.assertIn(py_name, PYTHON_TAG_META)

    def test_route_python_course_maps_adapted_chapters_python_tags_and_aliases(self):
        cases = [
            # C++ 原名与 Python 适配名双键命中
            (['格式化输入输出'], 'Python 语法入门', '输入输出与格式化'),
            (['输入输出与格式化'], 'Python 语法入门', '输入输出与格式化'),
            (['数组遍历与统计'], 'Python 进阶语法与容器', '列表遍历与统计'),
            (['列表遍历与统计'], 'Python 进阶语法与容器', '列表遍历与统计'),
            (['二维数组'], 'Python 进阶语法与容器', '二维列表与矩阵'),
            (['二维列表与矩阵'], 'Python 进阶语法与容器', '二维列表与矩阵'),
            (['结构体'], 'Python 进阶语法与容器', '字典与自定义结构'),
            (['字典与自定义结构'], 'Python 进阶语法与容器', '字典与自定义结构'),
            (['结构体排序'], 'Python 排序、前缀和与双指针', '自定义排序与key函数'),
            (['自定义排序与key函数'], 'Python 排序、前缀和与双指针', '自定义排序与key函数'),
            (['自定义排序'], 'Python 排序、前缀和与双指针', '自定义排序与key函数'),
            (['STL容器'], 'Python 进阶语法与容器', 'Python常用容器'),
            (['Python常用容器'], 'Python 进阶语法与容器', 'Python常用容器'),
            # Python 专属标签映射
            (['Python', '列表', '基础语法'], 'Python 进阶语法与容器', '列表遍历与统计'),
            (['Python', '元组'], 'Python 进阶语法与容器', '列表遍历与统计'),
            (['Python', '字典与集合'], 'Python 进阶语法与容器', '字典与自定义结构'),
            (['Python', '推导式'], 'Python 进阶语法与容器', 'Python常用容器'),
            (['Python', '文件读写'], 'Python 进阶语法与容器', '文件操作'),
            # 算法别名与粗大类不遮蔽细粒度考点
            (['Python', 'dijkstra'], 'Python 图论基础', 'Dijkstra最短路'),
            (['Python', '动态规划', '01背包'], 'Python 动态规划基础', '01背包'),
            (['Python', '动态规划'], 'Python 动态规划基础', '一维线性DP'),
            # 排除章跳过后继续匹配后续有效标签
            (['Python', '指针与引用', '01背包'], 'Python 动态规划基础', '01背包'),
        ]
        for raw_tags, expected_course, expected_chapter in cases:
            with self.subTest(raw_tags=raw_tags):
                r = route_python_course(raw_tags)
                self.assertIsNotNone(r)
                self.assertEqual(r['course'], expected_course)
                self.assertEqual(r['chapter'], expected_chapter)
                self.assertEqual(r['language'], 'python')
                self.assertEqual(r['course_chapters'], list(PYTHON_COURSE_BY_TITLE[expected_course].chapters))

        # 纯 C++ 排除章节或纯元数据标签返回 None
        self.assertIsNone(route_python_course(['Python', '指针与引用']))
        self.assertIsNone(route_python_course(['Python', '高精度运算']))
        self.assertIsNone(route_python_course(['Python', '高精度']))
        self.assertIsNone(route_python_course(['CIE', 'Python三级', '2025年06月']))

    def test_scratch_stage_courses_taxonomy_and_aliases(self):
        self.assertEqual(len(SCRATCH_STAGE_COURSES), 8)
        self.assertEqual(len(SCRATCH_COURSE_BY_TITLE), 8)
        self.assertEqual({c.stage for c in SCRATCH_STAGE_COURSES}, {1, 2, 3, 4})

        expected_stage_dir = {
            1: '启蒙入门',
            2: '逻辑基础',
            3: '数据进阶',
            4: '算法与综合创作',
        }
        all_sc_chapters: list[str] = []
        for c in SCRATCH_STAGE_COURSES:
            self.assertTrue(c.title.startswith('Scratch '), f'Scratch 课程名必须带前缀防撞名：{c.title}')
            self.assertEqual(c.language, 'scratch')
            self.assertEqual(c.kind, '模块专题')
            self.assertEqual(c.direction, expected_stage_dir[c.stage])
            self.assertNotIn(c.title, COURSE_BY_TITLE)
            self.assertNotIn(c.title, PYTHON_COURSE_BY_TITLE)
            all_sc_chapters.extend(c.chapters)

        self.assertEqual(len(all_sc_chapters), 20)
        self.assertEqual(len(set(all_sc_chapters)), 20, 'Scratch 标准模块章节不得重复')
        self.assertEqual(set(SCRATCH_TAG_META.keys()), set(all_sc_chapters))
        for ch, meta in SCRATCH_TAG_META.items():
            self.assertEqual(meta['language'], 'scratch', f'章节 {ch} language 必须为 scratch')
            self.assertEqual(meta['chapter'], ch)

        # 别名表禁止与标准词碰撞，且全部指向 SCRATCH_TAG_META
        for alias, target in SCRATCH_TAG_ALIASES.items():
            self.assertNotIn(alias, SCRATCH_TAG_META, f'Scratch 别名 {alias} 不得与标准模块名重复')
            self.assertIn(target, SCRATCH_TAG_META, f'Scratch 别名 {alias} 指向的目标 {target} 不在 SCRATCH_TAG_META 中')

    def test_route_scratch_course_canonical_and_aliases(self):
        cases = [
            (['Scratch', '界面造型与背景'], 'Scratch 舞台、角色与运动', '界面造型与背景'),
            (['Scratch', 'Scratch界面、造型与背景'], 'Scratch 舞台、角色与运动', '界面造型与背景'),
            (['Scratch作品题', '运动、坐标与方向'], 'Scratch 舞台、角色与运动', '运动坐标与方向'),
            (['Scratch', '事件、侦测与控制'], 'Scratch 事件、声音与顺序交互', '事件触发与顺序'),
            (['Scratch', '声音与音量'], 'Scratch 事件、声音与顺序交互', '声音与外观特效'),
            (['Scratch', '循环与角色行为'], 'Scratch 循环、分支与侦测', '基础循环与嵌套'),
            (['Scratch', '条件分支与布尔逻辑'], 'Scratch 循环、分支与侦测', '条件分支与布尔逻辑'),
            (['Scratch', '碰撞侦测与交互'], 'Scratch 循环、分支与侦测', '碰撞侦测与交互'),
            (['Scratch', '消息广播与多角色'], 'Scratch 广播协作与画笔绘图', '消息广播与多角色'),
            (['Scratch', '画笔与图章'], 'Scratch 广播协作与画笔绘图', '画笔与图形绘制'),
            (['Scratch', '画笔与绘图'], 'Scratch 广播协作与画笔绘图', '画笔与图形绘制'),
            (['Scratch', '变量计分与状态'], 'Scratch 变量、运算与克隆', '变量计分与状态'),
            (['Scratch', '数学与随机运算'], 'Scratch 变量、运算与克隆', '数学与随机运算'),
            (['Scratch', '克隆机制'], 'Scratch 变量、运算与克隆', '克隆机制与分身'),
            (['Scratch', '事件与克隆'], 'Scratch 变量、运算与克隆', '克隆机制与分身'),
            (['Scratch', '字符串处理'], 'Scratch 字符串与列表基础', '字符串拼接与处理'),
            (['Scratch', '列表与数据处理'], 'Scratch 字符串与列表基础', '列表存储与遍历'),
            (['Scratch', '自制积木与程序跟踪'], 'Scratch 自制积木与算法思维', '自制积木与模块化'),
            (['Scratch', '递推与规律模拟'], 'Scratch 自制积木与算法思维', '递推与规律模拟'),
            (['Scratch', '枚举与综合算法'], 'Scratch 自制积木与算法思维', '枚举与查找思维'),
            (['Scratch', '排序算法'], 'Scratch 自制积木与算法思维', '列表排序与去重'),
            (['Scratch', '综合创意游戏'], 'Scratch 综合游戏与竞赛实战', '综合创意游戏'),
            (['Scratch', '竞赛压轴实操'], 'Scratch 综合游戏与竞赛实战', '竞赛压轴实操'),
            # 标准词优先于旧别名（即使旧别名排在前面）
            (['Scratch', '克隆机制', '列表存储与遍历'], 'Scratch 字符串与列表基础', '列表存储与遍历'),
        ]
        for raw_tags, expected_course, expected_chapter in cases:
            with self.subTest(raw_tags=raw_tags):
                r = route_scratch_course(raw_tags)
                self.assertIsNotNone(r)
                self.assertEqual(r['course'], expected_course)
                self.assertEqual(r['chapter'], expected_chapter)
                self.assertEqual(r['language'], 'scratch')
                self.assertEqual(r['course_chapters'], list(SCRATCH_COURSE_BY_TITLE[expected_course].chapters))

        # 纯元数据或非 Scratch 标签返回 None
        self.assertIsNone(route_scratch_course(['Scratch', 'Scratch作品题', 'GESP', 'Scratch一级', '2025年06月']))
        self.assertIsNone(route_scratch_course(['Scratch', '01背包']))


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
    def __init__(
        self,
        training_doc: dict | None,
        problem_diffs: dict[int, int | None],
        problem_meta: dict[int, dict] | None = None,
    ):
        self.training_doc = training_doc
        self.problem_diffs = dict(problem_diffs)
        self.problem_meta = dict(problem_meta or {})
        self.updates: list[tuple[dict, dict]] = []
        self.inserted: list[dict] = []

    def find_one(self, query, projection=None):
        if query.get('docType') == training.TRAINING_DOC_TYPE:
            return self.training_doc
        return None

    def find(self, query, projection=None):
        ids = (query.get('docId') or {}).get('$in') or []
        rows = []
        for pid in ids:
            if pid in self.problem_diffs or pid in self.problem_meta:
                meta = self.problem_meta.get(pid) or {}
                rows.append({
                    'docId': pid,
                    'difficulty': self.problem_diffs.get(pid),
                    'title': meta.get('title', ''),
                    'tag': list(meta.get('tag') or []),
                })
        return rows

    def insert_one(self, doc):
        self.inserted.append(doc)
        self.training_doc = doc

    def update_one(self, filt, update):
        self.updates.append((filt, update))
        if self.training_doc is not None and '$set' in update:
            self.training_doc.update(update['$set'])


class _FakeDomainColl:
    def __init__(self):
        self.doc = {'_id': training.DOMAIN, 'dtojTraining': {'order': []}}
        self.updates: list[tuple[dict, dict]] = []

    def find_one(self, query, projection=None):
        return self.doc

    def update_one(self, filt, update):
        self.updates.append((filt, update))
        if '$set' in update:
            self.doc.update(update['$set'])


class _FakeMongoClient:
    def __init__(self, coll: _FakeDocumentColl, domain_coll: _FakeDomainColl | None = None):
        self._db = {'document': coll, 'domain': domain_coll or _FakeDomainColl()}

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

        # 其他 Python 编程题 1:1 归入 Python 标准课程，绝不误入 C++ 19 门课程
        py_std = training.plan(['Python', '列表', '基础语法'], '普通Python题')
        self.assertEqual(len(py_std), 1)
        self.assertEqual(py_std[0]['course'], 'Python 进阶语法与容器')
        self.assertEqual(py_std[0]['chapter'], '列表遍历与统计')
        self.assertEqual(py_std[0]['language'], 'python')
        self.assertNotIn(py_std[0]['course'], COURSE_BY_TITLE)

    def test_plan_python_dual_routing_and_exclusions(self):
        # 1. 带 GESP/CIE + 年月的 Python 编程真题实现双路由：既进年月考级套卷，又进 Python 标准章节
        gesp_py_prog = training.plan(
            ['GESP', 'Python二级', '2025年06月', '官方真题', '编程题', '嵌套循环'],
            '数字三角形',
        )
        self.assertEqual(len(gesp_py_prog), 2)
        self.assertEqual(
            (gesp_py_prog[0]['course'], gesp_py_prog[0]['chapter'], gesp_py_prog[0]['language']),
            ('GESP Python 二级考试训练', '2025年06月', 'python'),
        )
        self.assertEqual(
            (gesp_py_prog[1]['course'], gesp_py_prog[1]['chapter'], gesp_py_prog[1]['language']),
            ('Python 语法入门', '嵌套循环', 'python'),
        )

        cie_py_prog = training.plan(
            ['CIE', 'Python四级', '2025年09月', '结构体排序'],
            '成绩排序',
        )
        self.assertEqual(len(cie_py_prog), 2)
        self.assertEqual((cie_py_prog[0]['course'], cie_py_prog[0]['chapter']), ('CIE Python 四级考试训练', '2025年09月'))
        self.assertEqual(
            (cie_py_prog[1]['course'], cie_py_prog[1]['chapter']),
            ('Python 排序、前缀和与双指针', '自定义排序与key函数'),
        )

        # 2. 客观题/理论题绝不混入 Python 标准编程章节（带年月则只进考级套卷，不带年月返回 []）
        for obj_tag in ('单选题', '判断题', '客观题', '理论', '理论专项'):
            with self.subTest(obj_tag=obj_tag):
                exam_obj = training.plan(['CIE', 'Python三级', '2025年06月', obj_tag, '列表'], 'CIE三级理论题')
                self.assertEqual(len(exam_obj), 1)
                self.assertEqual(exam_obj[0]['course'], 'CIE Python 三级考试训练')
                self.assertEqual(training.plan(['Python', obj_tag, '01背包'], 'Python客观题'), [])

        # 3. 海龟绘图与情境教学作品题不误入 Python 标准算法课程
        for non_algo_tags, title in (
            (['Python', '海龟绘图', '循环累加与最值'], '绘制五角星'),
            (['Python', 'turtle', '嵌套循环'], '彩色螺旋'),
            (['Python', '情境教学', '基础条件判断'], '斗转星移-第1课'),
            (['Python', '作品题', '列表'], '小海龟作品'),
            (['Python', '循环累加与最值'], '海龟画房子'),
        ):
            with self.subTest(non_algo_tags=non_algo_tags, title=title):
                self.assertEqual(training.plan(non_algo_tags, title), [])

        # 4. 纯 C++ 排除章节（指针与引用 / 高精度运算）在 Python 题中不路由
        self.assertEqual(training.plan(['Python', '指针与引用'], '指针测试'), [])
        self.assertEqual(training.plan(['Python', '高精度运算'], '大整数加法'), [])

    def test_plan_scratch_dual_routing_and_objective_isolation(self):
        # 1. 普通 Scratch 作品题/编程题 1:1 归入 8 门标准模块课，严禁误投 C++ 或 Python
        artwork = training.plan(['Scratch作品题', '画笔与图章'], '绘制正多边形')
        self.assertEqual(len(artwork), 1)
        self.assertEqual(artwork[0]['course'], 'Scratch 广播协作与画笔绘图')
        self.assertEqual(artwork[0]['chapter'], '画笔与图形绘制')
        self.assertEqual(artwork[0]['language'], 'scratch')
        self.assertEqual(artwork[0]['direction'], '逻辑基础')
        self.assertEqual(artwork[0]['kind'], '模块专题')
        self.assertNotIn(artwork[0]['course'], COURSE_BY_TITLE)
        self.assertNotIn(artwork[0]['course'], PYTHON_COURSE_BY_TITLE)

        # 2. GESP / CIE 考级实操真题实现双路由：既进年月考级套卷，又进 Scratch 标准模块章
        gesp_sc_prog = training.plan(
            ['GESP', 'Scratch二级', '2025年06月', '官方真题', 'Scratch编程题', '画笔与图形绘制'],
            '小猫画花朵',
        )
        self.assertEqual(len(gesp_sc_prog), 2)
        self.assertEqual(
            (gesp_sc_prog[0]['course'], gesp_sc_prog[0]['chapter'], gesp_sc_prog[0]['language']),
            ('GESP Scratch 二级考试训练', '2025年06月', 'scratch'),
        )
        self.assertEqual(
            (gesp_sc_prog[1]['course'], gesp_sc_prog[1]['chapter'], gesp_sc_prog[1]['language']),
            ('Scratch 广播协作与画笔绘图', '画笔与图形绘制', 'scratch'),
        )

        cie_sc_prog = training.plan(
            ['CIE', 'Scratch四级', '2025年09月', '排序算法'],
            '成绩排行榜',
        )
        self.assertEqual(len(cie_sc_prog), 2)
        self.assertEqual(
            (cie_sc_prog[0]['course'], cie_sc_prog[0]['chapter'], cie_sc_prog[0]['language']),
            ('CIE Scratch 四级考试训练', '2025年09月', 'scratch'),
        )
        self.assertEqual(
            (cie_sc_prog[1]['course'], cie_sc_prog[1]['chapter'], cie_sc_prog[1]['language']),
            ('Scratch 自制积木与算法思维', '列表排序与去重', 'scratch'),
        )

        # 3. 客观题/理论题严格隔离：绝不混入 8 门标准模块课（带年月仅进考级套卷，不带年月返回 []）
        for obj_tag in ('单选题', '判断题', '客观题', '理论', '理论专项', '专项试卷'):
            with self.subTest(obj_tag=obj_tag):
                exam_obj = training.plan(
                    ['GESP', 'Scratch一级', '2025年06月', obj_tag, '界面造型与背景'],
                    'GESP Scratch 一级理论真题',
                )
                self.assertEqual(len(exam_obj), 1)
                self.assertEqual(exam_obj[0]['course'], 'GESP Scratch 一级考试训练')
                self.assertEqual(exam_obj[0]['language'], 'scratch')
                self.assertEqual(
                    training.plan(['Scratch', obj_tag, '克隆机制与分身'], 'Scratch理论练习'),
                    [],
                )

        # 4. 即使带 C++/Python 常见算法标签，Scratch 题也绝不误投 C++ 或 Python 课程
        self.assertEqual(training.plan(['Scratch', '01背包'], 'Scratch未标模块题'), [])
        self.assertEqual(training.plan(['Scratch作品题'], '无模块标签作品'), [])
        self.assertEqual(training.plan(['Scratch三级', 'Dijkstra'], 'Scratch越界标签'), [])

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

    def test_python_l14_sync_eligibility_and_auto_dual_routing(self):
        self.assertEqual(PYTHON_SYNC_MAX_GESP_LEVEL, 4)
        self.assertEqual(CPP_ONLY_SYNTAX_TAGS, {'仅C++', '指针与引用', '文件操作'})
        self.assertIn('仅C++', META_SKIP_TAGS)
        tags_ok, issues_ok = resolve_knowledge_tags(['循环累加与最值', '仅C++'], language='cpp')
        self.assertEqual(issues_ok, [])
        self.assertEqual(tags_ok[0], '循环累加与最值')

        # 1. L1~L4 通用/C++ 编程题自动双路由进 C++ & Python 标准课
        l14_cases = [
            (['变量与算术运算', '基础语法', 'GESP一级'], '买文具', '语法入门', '变量与算术运算', 'Python 语法入门', '变量与算术运算'),
            (['图形输出', '基础语法', 'GESP二级'], '画三角形', '语法入门', '图形输出', 'Python 语法入门', '图形输出'),
            (['数组遍历与统计', '基础语法', 'GESP三级'], '统计偶数', '进阶语法与容器', '数组遍历与统计', 'Python 进阶语法与容器', '列表遍历与统计'),
            (['结构体排序', '排序', 'GESP四级'], '成绩排名', '排序、前缀和与双指针', '结构体排序', 'Python 排序、前缀和与双指针', '自定义排序与key函数'),
            (['一维前缀和', '前缀和', 'GESP四级'], '区间求和', '排序、前缀和与双指针', '一维前缀和', 'Python 排序、前缀和与双指针', '一维前缀和'),
            (['递推', '枚举', 'GESP四级'], '楼梯走法', '枚举、递推与分治', '递推', 'Python 枚举、递推与分治', '递推'),
        ]
        for raw_tags, title, cpp_c, cpp_ch, py_c, py_ch in l14_cases:
            with self.subTest(tags=raw_tags, title=title):
                elig = is_python_l14_sync_eligible(raw_tags, title)
                self.assertIsNotNone(elig)
                self.assertEqual(elig['course'], py_c)
                self.assertEqual(elig['chapter'], py_ch)
                self.assertEqual(elig['language'], 'python')
                self.assertEqual(elig['python_task'], 'program')
                self.assertTrue(elig['sync_from_cpp'])

                targets = training.plan(raw_tags, title)
                self.assertEqual(len(targets), 2)
                self.assertEqual((targets[0]['course'], targets[0]['chapter']), (cpp_c, cpp_ch))
                self.assertEqual((targets[1]['course'], targets[1]['chapter']), (py_c, py_ch))
                self.assertEqual(targets[1]['language'], 'python')
                self.assertEqual(targets[1]['python_task'], 'program')
                self.assertTrue(targets[1]['sync_from_cpp'])

        # 2. L5~L8 及超纲题不自动同步进 Python
        for high_tags, title in (
            (['二分答案', '二分', 'GESP五级'], '木材加工'),
            (['01背包', '动态规划', 'GESP六级'], '小杨的背包'),
            (['并查集', '数据结构', 'GESP七级'], '亲戚关系'),
            (['树上差分', '树', 'GESP八级'], '树上路径统计'),
            (['线段树基础', '数据结构'], '区间修改'),
        ):
            with self.subTest(high_tags=high_tags):
                self.assertIsNone(is_python_l14_sync_eligible(high_tags, title))
                targets = training.plan(high_tags, title)
                self.assertEqual(len(targets), 1)
                self.assertIn(targets[0]['course'], COURSE_BY_TITLE)

        # 3. 仅C++ / 指针与引用 / 文件操作 / printf/scanf/freopen/sizeof/指针/cin/cout 标题被拦截
        for blocked_tags, title in (
            (['循环累加与最值', '仅C++'], '循环求和'),
            (['指针与引用', '基础语法'], '交换两数'),
            (['文件操作', '基础语法'], '读取成绩单'),
            (['格式化输入输出', '基础语法'], '使用printf和scanf保留两位小数'),
            (['格式化输入输出', '基础语法'], 'freopen文件输入输出'),
            (['变量与算术运算', '基础语法'], 'sizeof查看类型字节数'),
            (['数组遍历与统计', '基础语法'], '指针遍历数组'),
            (['格式化输入输出', '基础语法'], 'cin与cout输入输出练习'),
        ):
            with self.subTest(blocked_tags=blocked_tags, title=title):
                self.assertIsNone(is_python_l14_sync_eligible(blocked_tags, title))
                targets = training.plan(blocked_tags, title)
                self.assertEqual(len(targets), 1)
                self.assertIn(targets[0]['course'], COURSE_BY_TITLE)

        # 4. 显式 Python 题只进 Python 不反投 C++，且 is_python_l14_sync_eligible 返回 None
        py_only = training.plan(['Python', '循环累加与最值'], 'Python求和')
        self.assertEqual(len(py_only), 1)
        self.assertEqual(py_only[0]['course'], 'Python 语法入门')
        self.assertEqual(py_only[0]['language'], 'python')
        self.assertEqual(py_only[0]['python_task'], 'program')
        self.assertIsNone(is_python_l14_sync_eligible(['Python', '循环累加与最值'], 'Python求和'))
        self.assertIsNone(is_python_l14_sync_eligible(['Scratch', '循环累加与最值'], 'Scratch循环'))
        self.assertIsNone(is_python_l14_sync_eligible(['单选题', '循环累加与最值'], '循环单选题'))

    def test_merge_pymongo_creates_python_course_with_python_task_and_dedups_by_title(self):
        # 1. 新建 Python 标准编程课必须写入 dtoj.language='python' 和 dtoj.pythonTask='program'
        coll_new = _FakeDocumentColl(None, {})
        domain_coll = _FakeDomainColl()
        fake_pymongo = mock.MagicMock()
        fake_pymongo.MongoClient.return_value = _FakeMongoClient(coll_new, domain_coll)
        fake_bson = mock.MagicMock()
        fake_bson.ObjectId.return_value = '690000000000000000000001'

        with mock.patch.dict('sys.modules', {'pymongo': fake_pymongo, 'bson': fake_bson}):
            res_new = training._merge_pymongo(
                {'docId': 201, 'title': '分月饼', 'tag': ['循环累加与最值', '2025年06月']},
                'Python 语法入门',
                'Python基础',
                '入门',
                '循环累加与最值',
                course_chapters=list(PYTHON_COURSE_BY_TITLE['Python 语法入门'].chapters),
                language='python',
                python_task='program',
            )
        self.assertEqual(res_new['action'], 'created')
        self.assertEqual(len(coll_new.inserted), 1)
        self.assertEqual(coll_new.inserted[0]['dtoj']['language'], 'python')
        self.assertEqual(coll_new.inserted[0]['dtoj']['pythonTask'], 'program')

        # 2. 同 Python 章节规范化题名/同考次查重护栏：不同 docId 重名直接跳过
        tdoc = {
            '_id': 'py_t1',
            'title': 'Python 语法入门',
            'dtoj': {'language': 'python', 'pythonTask': 'program', 'direction': '入门', 'kind': 'Python基础'},
            'dag': [
                {'_id': 1, 'title': '循环累加与最值', 'requireNids': [], 'pids': [3870]},
            ],
        }
        coll_dup = _FakeDocumentColl(
            tdoc,
            {3870: 1, 6741: 1, 9001: 2},
            problem_meta={
                3870: {'title': '分月饼', 'tag': ['GESP', 'Python一级', '2025年06月']},
                6741: {'title': '【GESP202506一级】分月饼', 'tag': ['GESP', 'GESP一级', '2025年06月']},
                9001: {'title': '不重名的新题', 'tag': ['GESP', 'GESP一级']},
            },
        )
        fake_pymongo2 = mock.MagicMock()
        fake_pymongo2.MongoClient.return_value = _FakeMongoClient(coll_dup)

        with mock.patch.dict('sys.modules', {'pymongo': fake_pymongo2}):
            r_dup = training._merge_pymongo(
                {'docId': 6741, 'title': '【GESP202506一级】分月饼', 'tag': ['GESP', 'GESP一级', '2025年06月']},
                'Python 语法入门',
                'Python基础',
                '入门',
                '循环累加与最值',
                language='python',
                python_task='program',
            )
            r_ok = training._merge_pymongo(
                {'docId': 9001, 'title': '不重名的新题', 'tag': ['GESP', 'GESP一级']},
                'Python 语法入门',
                'Python基础',
                '入门',
                '循环累加与最值',
                language='python',
                python_task='program',
            )

        self.assertEqual(r_dup['action'], 'skip_dup')
        self.assertEqual(r_dup['duplicate_doc_id'], 3870)
        self.assertIn('202506', r_dup['reason'])
        self.assertEqual(r_ok['action'], 'appended')
        self.assertEqual(tdoc['dag'][0]['pids'], [3870, 9001])


if __name__ == '__main__':
    unittest.main()
