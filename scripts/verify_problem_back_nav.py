#!/usr/bin/env python3
"""题目页左上那行「返回…」的路径验证。

覆盖四种走法：
  1. 课程 → 题目：显示「返回训练 · 返回课程」，两个链接各去各的
  2. 点「返回训练」→ /training
  3. 点「返回课程」→ 那门课程的练习页
  4. 课程逛回题库后再开一道普通题：不显示过期的「返回课程」，点「返回题库」也不该被拐去课程

    python3 scripts/verify_problem_back_nav.py
"""
from __future__ import annotations

import random
import string
import subprocess
import sys

from urllib.parse import unquote

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1'
# GESP一级真题训练：docId 与 _id 差一，这里用的是 docId
TID = '6acc9f8298d0aec93247bbf7'
COURSE = f'{BASE}/training/{TID}?part=练习'
COURSE_PATH = f'/training/{TID}?part=练习'
TEACHER = 68
# 学生 16 已参加这门，用来验学生的返回行
STUDENT = 16
STUDENT_TID = '6accaa8a7656f379e55a4b2e'


def sh(*args: str) -> str:
    return subprocess.run(args, capture_output=True, text=True, check=False).stdout.strip()


def mongo(js: str) -> str:
    return sh('docker', 'exec', 'oj-mongo', 'mongosh', 'hydro', '--quiet', '--eval', js)


def grant(uid: int, tag: str) -> str:
    sid = ''.join(random.choice(string.ascii_letters + string.digits) for _ in range(32))
    mongo(f'''
db.token.insertOne({{
  _id: '{sid}', viewLang: '', uid: {uid}, sudo: null, sudoUid: null, scope: '-1',
  oauthBind: null, save: true,
  updateIp: '127.0.0.1', updateUa: '', createIp: '127.0.0.1', createUa: '',
  createHost: '{tag}', tokenType: 0,
  createAt: new Date(), updateAt: new Date(), expireAt: new Date(Date.now() + 3600 * 1000)
}});
''')
    return sid


def main() -> int:
    failed = []

    def check(label, got, want):
        ok = got == want
        if not ok:
            failed.append(label)
        print(f'  [{"OK  " if ok else "FAIL"}] {label}: 期望 {want!r} / 实得 {got!r}')

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
            ctx.set_default_timeout(15000)
            ctx.add_cookies([{'name': 'sid', 'value': grant(TEACHER, 'verify-backnav'),
                              'domain': '127.0.0.1', 'path': '/'}])
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))

            print('== 课程 → 题目：两个链接各去各的 ==')
            page.goto(COURSE, wait_until='domcontentloaded')
            page.wait_for_selector('#chapter-1 tbody tr[data-pid] a.is-hang, #chapter-1 tbody tr[data-pid] a')
            link = page.locator('#chapter-1 tbody tr[data-pid] a').first
            entry = link.get_attribute('href')
            print('  课程里的题目链接:', entry)
            link.click()
            page.wait_for_selector('#dtoj-problem-back-links')
            print('  题面 URL:', page.url)
            back = page.locator('#dtoj-problem-back-links a')
            check('两个返回链接', back.count(), 2)
            check('第一个是返回训练', back.nth(0).inner_text().strip(), '返回训练')
            check('第一个指向 /training', back.nth(0).get_attribute('href'), '/training')
            check('第二个是返回课程', back.nth(1).inner_text().strip(), '返回课程')
            check('第二个指向课程练习', back.nth(1).get_attribute('href'), COURSE_PATH)
            check('页面无 JS 报错', errors, [])

            print('== 点「返回课程」→ 课程练习页 ==')
            back.nth(1).click()
            page.wait_for_url(f'**/training/{TID}?part=**')
            check('落回课程', unquote(page.url.replace(BASE, '')), COURSE_PATH)

            print('== 点「返回训练」→ /training，不是课程 ==')
            page.locator('#chapter-1 tbody tr[data-pid] a').first.click()
            page.wait_for_selector('#dtoj-problem-back-links')
            page.locator('#dtoj-problem-back-links a').nth(0).click()
            page.wait_for_url('**/training')
            check('落在训练列表', page.url.rstrip('/').replace(BASE, ''), '/training')
            check('不是课程页', '/training/' in page.url, False)

            print('== 课程逛回题库后开普通题：不显示过期的返回课程 ==')
            # 上一轮 sessionStorage 里还留着那门课程
            plain = page.evaluate('''() => Object.keys(sessionStorage)
                .filter(k => k.indexOf('dtoj-training-return') >= 0)''')
            check('sessionStorage 里确实还留着课程', len(plain), 1)
            page.goto(f'{BASE}/p/43', wait_until='domcontentloaded')
            page.wait_for_selector('#dtoj-problem-back-links')
            back = page.locator('#dtoj-problem-back-links a')
            check('只剩一个链接', back.count(), 1)
            check('是返回题库', back.nth(0).inner_text().strip(), '返回题库')
            check('箭头不显示过期的返回课程', page.locator('[data-dtoj-training-back]').count(), 0)
            page.screenshot(path='/tmp/backnav-plain.png', full_page=False)

            print('== 提交页的「返回题目」也不该被拐去课程 ==')
            page.goto(f'{BASE}/p/43/submit', wait_until='domcontentloaded')
            page.wait_for_selector('.dtoj-problem-back a')
            check('提交页有返回题目', page.locator('.dtoj-problem-back a').first.inner_text().strip(), '返回题目')
            title = page.locator('.dtoj-sub-lead a').first.inner_text().strip()
            page.locator('.dtoj-problem-back a').first.click()
            page.wait_for_selector('.dtoj-problem-head')
            check('回到的是同一道题', page.locator('.dtoj-problem-head h1').first.inner_text().strip(), title.split('·')[-1].strip())
            check('没有跳到课程', '/training/' in page.url, False)

            print('== 题库 → 题目 → 返回题库，回到题库 ==')
            page.goto(f'{BASE}/dtoj/p', wait_until='domcontentloaded')
            page.wait_for_selector('a[href^="/p/"]')
            page.locator('a[href^="/p/"]').first.click()
            page.wait_for_selector('#dtoj-problem-back-links a')
            check('这里只显示返回题库', page.locator('#dtoj-problem-back-links a').first.inner_text().strip(), '返回题库')
            page.locator('#dtoj-problem-back-links a').first.click()
            page.wait_for_url('**/dtoj/p')
            check('落在题库', page.url.replace(BASE, ''), '/dtoj/p')

            # 训练上下文里那行链接的样子
            page.goto(f'{BASE}/p/43?trid={TID}', wait_until='domcontentloaded')
            page.wait_for_selector('#dtoj-problem-back-links')
            page.screenshot(path='/tmp/backnav-training.png', clip={'x': 0, 'y': 60, 'width': 700, 'height': 120})
            ctx.close()

            print('== 学生（已参加）看到的也是「返回训练 · 返回课程」 ==')
            sctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
            sctx.set_default_timeout(15000)
            sctx.add_cookies([{'name': 'sid', 'value': grant(STUDENT, 'verify-backnav'),
                               'domain': '127.0.0.1', 'path': '/'}])
            spage = sctx.new_page()
            spage.goto(f'{BASE}/training/{STUDENT_TID}?part=练习', wait_until='domcontentloaded')
            spage.wait_for_selector('#chapter-1 tbody tr')
            check('学生没有管理列',
                  spage.locator('[data-grip]').count() + spage.locator('[data-drop-problem]').count(), 0)
            spage.locator('#chapter-1 tbody tr a').first.click()
            spage.wait_for_selector('#dtoj-problem-back-links')
            slinks = spage.locator('#dtoj-problem-back-links a')
            check('学生的返回行', [slinks.nth(i).inner_text().strip() for i in range(slinks.count())],
                  ['返回训练', '返回课程'])
            spage.screenshot(path='/tmp/backnav-student.png', clip={'x': 0, 'y': 60, 'width': 700, 'height': 120})
            sctx.close()

            browser.close()
    finally:
        mongo('db.token.deleteMany({createHost: /^verify-backnav/})')

    print()
    if failed:
        print(f'{len(failed)} 项没过：' + '，'.join(failed))
        return 1
    print('全部通过')
    return 0


if __name__ == '__main__':
    sys.exit(main())
