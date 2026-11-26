import tempfile
import unittest
import zipfile
from pathlib import Path

from app.hydro_import import make_zip
from app.statement_cleanup import (
    clean_problem_statement,
    localize_statement_images,
    polish_work_dir_statement,
    polish_work_dirs,
)

PNG_BYTES = b'\x89PNG\r\n\x1a\n' + b'\x00' * 32
PNG_BYTES_ALT = b'\x89PNG\r\n\x1a\n' + b'\x01' * 32
WEBP_BYTES = b'RIFF\x20\x00\x00\x00WEBP' + b'\x00' * 16


class TestStatementCleanup(unittest.TestCase):
    def test_unescapes_math_and_preserves_code_and_double_backslash(self):
        raw = (
            '给定序列 $b\\_i = a\\_{i+1} - a\\_i$ 与区间 $\\[l, r\\]$ 和 $a\\[i\\]$。\n'
            '$$\n'
            'f\\_{i,j} = \\max(f\\_{i-1,j}, a\\[i\\]) \\\\\n'
            'g\\_k = 0\n'
            '$$\n'
            '行内代码 `$a\\_i$` 不动。\n'
            '```cpp\n'
            '// $a\\_i$ and \\[x\\]\n'
            '```\n'
        )
        cleaned = clean_problem_statement(raw)
        self.assertIn('$b_i = a_{i+1} - a_i$', cleaned)
        self.assertIn('$[l, r]$', cleaned)
        self.assertIn('$a[i]$', cleaned)
        self.assertIn('f_{i,j} = \\max(f_{i-1,j}, a[i]) \\\\', cleaned)
        self.assertIn('g_k = 0', cleaned)
        self.assertIn('`$a\\_i$`', cleaned)
        self.assertIn('// $a\\_i$ and \\[x\\]', cleaned)

    def test_strips_origin_links_and_preserves_images(self):
        raw = (
            '<div class="water">\n\n'
            '#### 题目描述\n'
            '见图 ![示意图](https://cdn.luogu.com.cn/upload/image_hosting/abc.png)\n\n'
            '#### 原题链接\n'
            '[洛谷原题](https://www.luogu.com.cn/problem/P1001)\n'
            '来源：https://www.luogu.com.cn/problem/P1001\n'
            '***\n'
            '</div>\n'
        )
        cleaned = clean_problem_statement(raw)
        self.assertIn('![示意图](https://cdn.luogu.com.cn/upload/image_hosting/abc.png)', cleaned)
        self.assertNotIn('洛谷原题', cleaned)
        self.assertNotIn('https://www.luogu.com.cn/problem/P1001', cleaned)
        self.assertNotIn('#### 原题链接', cleaned)
        self.assertIn('</div>', cleaned)

    def test_strips_knowledge_section_and_keeps_closing_div(self):
        raw = (
            '<div class="water">\n\n'
            '#### 题目描述\n求 $a\\_1 + a\\_2$。\n\n'
            '本题涉及的知识点从属于算法基础。\n\n'
            '#### 知识点与难度\n'
            '- 知识点：模拟\n'
            '- 难度：入门\n'
            '</div>\n'
        )
        cleaned = clean_problem_statement(raw)
        self.assertIn('求 $a_1 + a_2$。', cleaned)
        self.assertNotIn('知识点与难度', cleaned)
        self.assertNotIn('本题涉及的知识点从属于', cleaned)
        self.assertTrue(cleaned.rstrip().endswith('</div>'))

    def test_localizes_md_html_and_bare_luogu_images_and_packs_into_zip(self):
        url1 = 'https://cdn.luogu.com.cn/upload/image_hosting/sample1.png'
        url2 = 'https://img.atcoder.jp/abc100/fig.webp'
        url3 = 'https://cdn.luogu.com.cn/upload/image_hosting/no_bang'
        url_bad = 'https://example.com/404.png'

        def fake_fetcher(url: str, _timeout: int) -> tuple[bytes, str]:
            if url == url1:
                return PNG_BYTES, 'image/png'
            if url == url2:
                return WEBP_BYTES, 'image/webp'
            if url == url3:
                return PNG_BYTES_ALT, 'image/png'
            raise RuntimeError('HTTP 404')

        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / 'work_aip1_pdf'
            work.mkdir()
            (work / 'problem.yaml').write_text('pid: aip1\ntitle: 测试题\n', encoding='utf-8')
            (work / 'problem_zh.md').write_text(
                '<div class="water">\n\n'
                '#### 题目描述\n'
                f'图一 ![图1]({url1}) 和重复 ![图1b]({url1})\n'
                f'<img src="{url2}" alt="图2" width="300">\n'
                f'裸链接 [配图3]({url3})\n'
                f'失败图 ![坏图]({url_bad})\n'
                '```md\n'
                f'![代码块里的不改]({url1})\n'
                '```\n\n'
                '#### 知识点与难度\n模拟\n\n'
                '[原题与题面](https://www.luogu.com.cn/problem/P1000)\n'
                '</div>\n',
                encoding='utf-8',
            )

            logs: list[str] = []
            warnings: list[str] = []
            cleaned_packs, localized_images = polish_work_dirs(
                [work], logs, warnings, fetcher=fake_fetcher,
            )
            self.assertEqual(cleaned_packs, 1)
            self.assertEqual(localized_images, 3)
            self.assertEqual(len(warnings), 1)
            self.assertIn(url_bad, warnings[0])

            md = (work / 'problem_zh.md').read_text(encoding='utf-8')
            self.assertIn('![图1](file://sample1.png)', md)
            self.assertIn('![图1b](file://sample1.png)', md)
            self.assertIn('![图2](file://fig.webp)', md)
            self.assertIn('![配图3](file://no_bang.png)', md)
            self.assertIn(f'![坏图]({url_bad})', md)
            self.assertIn(f'![代码块里的不改]({url1})', md)
            self.assertNotIn('知识点与难度', md)
            self.assertNotIn('原题与题面', md)

            # 幂等性验证：重复调用不再下载或修改
            changed_again, w2, count2 = polish_work_dir_statement(work, fetcher=fake_fetcher)
            self.assertFalse(changed_again)
            self.assertEqual(count2, 0)
            self.assertEqual(len(w2), 1)

            # make_zip 必须把 attachments/ 里的本地化图片打进 Hydro 导入包
            zpath = Path(tmp) / 'packs.zip'
            pids = make_zip([work], zpath)
            self.assertEqual(pids, ['aip1'])
            with zipfile.ZipFile(zpath, 'r') as zf:
                names = set(zf.namelist())
            self.assertIn('aip1/attachments/sample1.png', names)
            self.assertIn('aip1/attachments/fig.webp', names)
            self.assertIn('aip1/attachments/no_bang.png', names)

    def test_duplicate_basename_different_content_gets_unique_name(self):
        u1 = 'https://a.example.com/dir1/fig.png'
        u2 = 'https://b.example.com/dir2/fig.png'

        def fake_fetcher(url: str, _timeout: int) -> tuple[bytes, str]:
            return (PNG_BYTES if url == u1 else PNG_BYTES_ALT), 'image/png'

        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            md, warnings, count = localize_statement_images(
                f'![a]({u1})\n![b]({u2})\n', work, fetcher=fake_fetcher,
            )
            self.assertEqual(warnings, [])
            self.assertEqual(count, 2)
            files = sorted(p.name for p in (work / 'attachments').iterdir())
            self.assertEqual(len(files), 2)
            self.assertIn('fig.png', files)
            for name in files:
                self.assertIn(f'(file://{name})', md)

    def test_rejects_html_error_page_masquerading_as_image(self):
        url = 'https://cdn.luogu.com.cn/upload/image_hosting/blocked.png'

        def fake_fetcher(_url: str, _timeout: int) -> tuple[bytes, str]:
            return b'<html><body>403 Forbidden</body></html>', 'text/html'

        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            raw = f'![图]({url})\n'
            md, warnings, count = localize_statement_images(raw, work, fetcher=fake_fetcher)
            self.assertEqual(md, raw)
            self.assertEqual(count, 0)
            self.assertEqual(len(warnings), 1)
            self.assertFalse((work / 'attachments').exists())


if __name__ == '__main__':
    unittest.main()
