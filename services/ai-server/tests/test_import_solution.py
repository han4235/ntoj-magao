import asyncio
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from app.hydro_import import make_zip
from app.import_solution import enrich_work_dirs_with_solutions
from app.skills.base import SkillContext


class _FakeLlm:
    def __init__(self, responses: list[str], model: str = 'gemini-flash'):
        self._responses = list(responses)
        self.model = model
        self.calls: list[list[dict]] = []

    def configured(self) -> bool:
        return True

    def chat(self, messages, model=None):
        self.calls.append(messages)
        if not self._responses:
            raise RuntimeError('no more fake responses')
        return self._responses.pop(0)


_VALID_CPP_SOLUTION = """# aip000001 示例题

## 题意提炼
给定正整数 $n$（$1 \\le n \\le 10^5$），求 $1 + 2 + \\dots + n$ 的总和。

## 解题思路
### 问题建模
把 $1$ 到 $n$ 累加起来，就像依次往篮子里放 $1$ 个、$2$ 个、…、$n$ 个苹果，数一数一共有多少个。

### 思路推导与样例演示
用 `s` 记录累计总数，从 $i = 1$ 循环加到 $n$ 即可：
```text
n = 3:
  i = 1: s = 0 + 1 = 1
  i = 2: s = 1 + 2 = 3
  i = 3: s = 3 + 3 = 6
```

### 算法步骤
1. 读入 $n$。
2. 循环累加求和并输出。

## 代码实现
```cpp
#include <bits/stdc++.h>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    long long n, s = 0;
    cin >> n;
    for (long long i = 1; i <= n; ++i) s += i;
    cout << s << "\\n";
    return 0;
}
```

## 复杂度与易错点
时间复杂度 $O(n)$，空间复杂度 $O(1)$；结果可能超过 `int`，要用 `long long`。
"""

_VALID_CPP_HEAVY_SOLUTION = """# aip000005 区间维护

## 题意提炼
对长度为 $n$ 的序列支持多次动态区间修改与区间查询。

## 算法分析
### 问题建模
把整排数字分成一段段区间来维护，修改和查询时只需更新少数几段代表即可。

### 算法演进
如果每次修改都逐个扫一遍会超时，改用线段树配合懒标记把每段操作记在代表节点上。

### 算法步骤
1. 递归建树维护区间信息。
2. 区间修改时下传懒标记，区间查询时合并左右子区间。

## 代码实现
```cpp
#include <bits/stdc++.h>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    return 0;
}
```

## 复杂度分析
### 时间复杂度
单次操作 $O(\\log n)$。

### 空间复杂度
$O(n)$。

## 边界情况与易错点
线段树数组需要开到 $4n$，懒标记下传前要判空。
"""

_VALID_PY_SOLUTION = """# aip000002 示例Python题

## 完整题解

### 问题建模
输入两个整数，输出它们的和。

### 解题思路
直接读取两个整数并相加。

### 算法步骤
1. 读取一行两个整数。
2. 输出和。

### Python 实现
```python
a, b = map(int, input().split())
print(a + b)
```

### 正确性与复杂度
时间复杂度 $O(1)$，空间复杂度 $O(1)$。
"""


class ImportSolutionTests(unittest.TestCase):
    def test_cpp_enrichment_generates_solution_refines_difficulty_and_keeps_zip_clean(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / 'work_aip000001_pdf'
            (work / 'testdata').mkdir(parents=True)
            (work / 'problem.yaml').write_text(
                'pid: aip000001\ntitle: "示例题"\ntag:\n  - "循环"\n  - "GESP一级"\ndifficulty: 2\n',
                encoding='utf-8',
            )
            (work / 'problem_zh.md').write_text('# 示例题\n求 1 到 n 的和\n', encoding='utf-8')
            (work / 'std.cpp').write_text(
                '#include <bits/stdc++.h>\nusing namespace std;\nint main(){return 0;}\n',
                encoding='utf-8',
            )
            (work / 'testdata/1.in').write_text('3\n', encoding='utf-8')
            (work / 'testdata/1.out').write_text('6\n', encoding='utf-8')

            # 调用顺序：1. C++ 题解初稿；2. C++ 润色稿；3. 基于题解的 GESP 等级与难度终评
            llm = _FakeLlm([
                _VALID_CPP_SOLUTION,
                _VALID_CPP_SOLUTION,
                json.dumps({
                    'gesp_level': 2,
                    'difficulty_reason': '基础循环累加，按思维深度校准为 GESP 二级，难度 1 对标 P1001/P1980',
                    'difficulty': 1,
                }, ensure_ascii=False),
            ])
            ctx = SkillContext('job-1', root, {}, llm)
            logs: list[str] = []
            warnings: list[str] = []
            solutions = asyncio.run(
                enrich_work_dirs_with_solutions(ctx, [work], 'cpp', '求 1 到 n 的和', logs, warnings),
            )

            self.assertEqual(warnings, [])
            self.assertIn('aip000001', solutions)
            self.assertEqual(solutions['aip000001']['difficulty'], 1)
            self.assertEqual(solutions['aip000001']['gespLevel'], 2)
            self.assertIn('## 解题思路', solutions['aip000001']['content'])
            # 难度与校准后的 GESP 等级标签均已回写到 problem.yaml
            yaml_after = (work / 'problem.yaml').read_text(encoding='utf-8')
            self.assertIn('difficulty: 1', yaml_after)
            self.assertIn('"GESP二级"', yaml_after)
            self.assertNotIn('"GESP一级"', yaml_after)
            # 题解绝不落盘到 work_*，也不进入 packs.zip
            work_files = {p.name for p in work.iterdir()}
            self.assertFalse(any('solution' in name for name in work_files))
            zpath = root / 'packs.zip'
            make_zip([work], zpath)
            with zipfile.ZipFile(zpath) as zf:
                names = zf.namelist()
                self.assertFalse(any('solution' in name for name in names))

    def test_python_enrichment_respects_official_difficulty_without_extra_refine_call(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / 'work_aip000002_python'
            work.mkdir(parents=True)
            (work / 'problem.yaml').write_text(
                'pid: aip000002\ntitle: "示例Python题"\ntag:\n  - "Python"\n  - "模拟"\ndifficulty: 1\n',
                encoding='utf-8',
            )
            (work / 'problem_zh.md').write_text('# 示例Python题\n求两数之和\n', encoding='utf-8')
            (work / 'std.py').write_text('a, b = map(int, input().split())\nprint(a + b)\n', encoding='utf-8')

            llm = _FakeLlm([_VALID_PY_SOLUTION])
            ctx = SkillContext('job-2', root, {}, llm)
            logs: list[str] = []
            warnings: list[str] = []
            solutions = asyncio.run(
                enrich_work_dirs_with_solutions(
                    ctx, [work], 'python', '【原站官方难度：1】\n求两数之和', logs, warnings,
                ),
            )
            self.assertEqual(warnings, [])
            self.assertEqual(len(llm.calls), 1)  # 已有原站官方难度，跳过难度终评调用
            self.assertEqual(solutions['aip000002']['difficulty'], 1)
            self.assertEqual(solutions['aip000002']['language'], 'python')
            self.assertIn('## 完整题解', solutions['aip000002']['content'])

    def test_solution_generation_failure_degrades_gracefully(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / 'work_aip000003_python'
            work.mkdir(parents=True)
            (work / 'problem.yaml').write_text(
                'pid: aip000003\ntitle: "失败降级题"\ntag:\n  - "Python"\ndifficulty: 2\n',
                encoding='utf-8',
            )
            (work / 'problem_zh.md').write_text('# 失败降级题\n题意\n', encoding='utf-8')
            (work / 'std.py').write_text('print(1)\n', encoding='utf-8')

            llm = _FakeLlm(['无效格式', '无效格式', '无效格式'])
            ctx = SkillContext('job-3', root, {}, llm)
            logs: list[str] = []
            warnings: list[str] = []
            solutions = asyncio.run(
                enrich_work_dirs_with_solutions(ctx, [work], 'python', '题意', logs, warnings),
            )
            self.assertEqual(solutions, {})
            self.assertTrue(warnings)
            # 初评难度保持不变
            self.assertIn('difficulty: 2', (work / 'problem.yaml').read_text(encoding='utf-8'))

    def test_add_pinned_solution_inserts_top_doc_and_skips_when_already_pinned(self):
        from app import hydro_problem

        inserted = []

        class _FakeColl:
            def __init__(self, existing_top: int):
                self._existing_top = existing_top

            def count_documents(self, query):
                return self._existing_top

            def insert_one(self, doc):
                inserted.append(doc)

        class _FakeClient:
            def __init__(self, existing_top: int):
                self._coll = _FakeColl(existing_top)

            def __getitem__(self, name):
                return {'document': self._coll}

            def close(self):
                pass

        with mock.patch.object(hydro_problem, '_client', return_value=_FakeClient(0)):
            psid, created = hydro_problem.add_pinned_solution('system', 1001, '# 题解正文', owner=3)
            self.assertTrue(created)
            self.assertTrue(psid)
            self.assertEqual(len(inserted), 1)
            doc = inserted[0]
            self.assertEqual(doc['docType'], 11)
            self.assertEqual(doc['parentType'], 10)
            self.assertEqual(doc['parentId'], 1001)
            self.assertEqual(doc['owner'], 3)
            self.assertTrue(doc['top'])
            self.assertEqual(doc['docId'], doc['_id'])

        with mock.patch.object(hydro_problem, '_client', return_value=_FakeClient(1)):
            psid, created = hydro_problem.add_pinned_solution('system', 1001, '# 题解正文', owner=3)
            self.assertFalse(created)
            self.assertIsNone(psid)

    def test_cpp_pass2_calibrates_fine_grained_tags_and_writes_back_yaml(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / 'work_aip000004_pdf'
            (work / 'testdata').mkdir(parents=True)
            (work / 'problem.yaml').write_text(
                'pid: aip000004\ntitle: "背包示例"\ntag:\n  - "模拟"\n  - "循环"\n  - "官方真题"\n  - "GESP四级"\ndifficulty: 2\n',
                encoding='utf-8',
            )
            (work / 'problem_zh.md').write_text('# 背包示例\n给定物品体积与价值求最大价值\n', encoding='utf-8')
            (work / 'std.cpp').write_text(
                '#include <bits/stdc++.h>\nusing namespace std;\nint main(){return 0;}\n',
                encoding='utf-8',
            )

            sol_md = _VALID_CPP_SOLUTION.replace('aip000001', 'aip000004')
            llm = _FakeLlm([
                sol_md,
                sol_md,
                json.dumps({
                    'primary_tag': '01背包',
                    'tags': ['01背包', '单层循环', '一维数组'],
                    'gesp_level': 6,
                    'difficulty_reason': '标准 01 背包模型，属 GESP 六级核心 DP，难度 3',
                    'difficulty': 3,
                }, ensure_ascii=False),
            ])
            ctx = SkillContext('job-4', root, {}, llm)
            logs: list[str] = []
            warnings: list[str] = []
            solutions = asyncio.run(
                enrich_work_dirs_with_solutions(ctx, [work], 'cpp', '背包题面', logs, warnings),
            )

            self.assertEqual(warnings, [])
            self.assertIn('aip000004', solutions)
            self.assertEqual(solutions['aip000004']['difficulty'], 3)
            self.assertEqual(solutions['aip000004']['gespLevel'], 6)
            self.assertEqual(solutions['aip000004']['tags'], ['01背包', '动态规划', '官方真题', 'GESP六级'])
            yaml_after = (work / 'problem.yaml').read_text(encoding='utf-8')
            self.assertIn('difficulty: 3', yaml_after)
            self.assertIn('"01背包"', yaml_after)
            self.assertIn('"动态规划"', yaml_after)
            self.assertIn('"官方真题"', yaml_after)
            self.assertIn('"GESP六级"', yaml_after)
            self.assertNotIn('"单层循环"', yaml_after)
            self.assertNotIn('"模拟"', yaml_after)
            self.assertNotIn('"GESP四级"', yaml_after)

    def test_cpp_pass2_retries_on_invalid_tag_and_clears_gesp_for_out_of_syllabus(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / 'work_aip000005_pdf'
            (work / 'testdata').mkdir(parents=True)
            (work / 'problem.yaml').write_text(
                'pid: aip000005\ntitle: "区间维护"\ntag:\n  - "图论"\n  - "GESP八级"\ndifficulty: 5\n',
                encoding='utf-8',
            )
            (work / 'problem_zh.md').write_text('# 区间维护\n动态区间修改与查询\n', encoding='utf-8')
            (work / 'std.cpp').write_text(
                '#include <bits/stdc++.h>\nusing namespace std;\nint main(){return 0;}\n',
                encoding='utf-8',
            )

            sol_md = _VALID_CPP_HEAVY_SOLUTION
            llm = _FakeLlm([
                sol_md,
                sol_md,
                json.dumps({
                    'primary_tag': '量子退火大法',
                    'tags': ['量子退火大法'],
                    'gesp_level': None,
                    'difficulty_reason': '自造非法标签应触发重试',
                    'difficulty': 6,
                }, ensure_ascii=False),
                json.dumps({
                    'primary_tag': '线段树基础',
                    'tags': ['线段树基础'],
                    'gesp_level': None,
                    'difficulty_reason': '懒标记线段树超出 GESP 八级大纲，难度 6',
                    'difficulty': 6,
                }, ensure_ascii=False),
            ])
            ctx = SkillContext('job-5', root, {}, llm)
            logs: list[str] = []
            warnings: list[str] = []
            solutions = asyncio.run(
                enrich_work_dirs_with_solutions(ctx, [work], 'cpp', '区间维护题面', logs, warnings),
            )

            self.assertEqual(warnings, [])
            self.assertEqual(len(llm.calls), 4)
            self.assertIsNone(solutions['aip000005']['gespLevel'])
            self.assertEqual(solutions['aip000005']['difficulty'], 6)
            self.assertEqual(solutions['aip000005']['tags'], ['线段树基础', '数据结构'])
            yaml_after = (work / 'problem.yaml').read_text(encoding='utf-8')
            self.assertIn('difficulty: 6', yaml_after)
            self.assertIn('"线段树基础"', yaml_after)
            self.assertIn('"数据结构"', yaml_after)
            self.assertNotIn('"GESP八级"', yaml_after)


if __name__ == '__main__':
    unittest.main()
