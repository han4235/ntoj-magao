#!/usr/bin/env python3
"""课程「练习」列表上「移除这道题 / 拖动排序」的浏览器验证。

拿一门真实的课程跑一遍，跑之前把 dag 存下来，跑完原样写回去。

    python3 scripts/verify_training_problem_manage.py
"""
from __future__ import annotations

import json
import random
import string
import subprocess
import sys

from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1'
# 线段树：两章，题数 7+4。注意 tdoc 的 docId 和 _id 差一，URL 用的是 docId
TID = '6acde8237f8d4e7304000ee4'
ADMIN = 3
TEACHER = 68
STUDENT = 16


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
  createAt: new Date(), updateAt: new Date(),
  expireAt: new Date(Date.now() + 3600 * 1000)
}});
''')
    return sid


def dag() -> list:
    out = mongo(f'print(JSON.stringify(db.document.findOne({{docId: ObjectId("{TID}")}}).dag))')
    return json.loads(out)


def pids_of_node(index: int) -> list:
    return [int(p) for p in dag()[index - 1]['pids']]


def save_dag(rows: list) -> None:
    payload = json.dumps(rows, ensure_ascii=False)
    mongo(f'db.document.updateOne({{docId: ObjectId("{TID}")}}, {{$set: {{dag: {payload}}}}})')


def main() -> int:
    before = dag()
    failed = []

    def check(label, got, want):
        ok = got == want
        if not ok:
            failed.append(label)
        print(f'  [{"OK  " if ok else "FAIL"}] {label}: 期望 {want!r} / 实得 {got!r}')

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            url = f'{BASE}/training/{TID}?part=练习'

            def open_as(uid: int):
                tag = f'verify-training-{uid}'
                ctx = browser.new_context(viewport={'width': 1440, 'height': 1000}, device_scale_factor=2)
                ctx.set_default_timeout(15000)
                ctx.add_cookies([{'name': 'sid', 'value': grant(uid, tag), 'domain': '127.0.0.1', 'path': '/'}])
                page = ctx.new_page()
                page.goto(url, wait_until='domcontentloaded')
                page.wait_for_selector('.dtoj-practice')
                return ctx, page

            print('== 学生：不该看到这两个按钮 ==')
            ctx, page = open_as(STUDENT)
            check('没有手柄', page.locator('[data-grip]').count(), 0)
            check('没有红叉', page.locator('[data-drop-problem]').count(), 0)
            check('没有提示条', page.locator('.dtoj-manage-hint').count(), 0)
            # 学生看到的顺序是按难度排过的（老行为）
            check('学生页仍按难度排', page.evaluate('() => !!document.querySelector(".dtoj-practice-sort .up.is-on")'), True)
            ctx.close()

            print('== 教师：两个按钮都在，且看到的是库里存的顺序 ==')
            ctx, page = open_as(TEACHER)
            check('手柄数 = 题目数', page.locator('[data-grip]').count(), sum(len(r['pids']) for r in before))
            check('红叉数 = 题目数', page.locator('[data-drop-problem]').count(), sum(len(r['pids']) for r in before))
            check('有提示条', page.locator('.dtoj-manage-hint').count(), 1)
            check('难度箭头没有默认点亮', page.locator('.dtoj-practice-sort .is-on').count(), 0)
            shown = page.evaluate('''() => Array.from(document.querySelectorAll('#chapter-1 tbody tr'))
                .map(tr => Number(tr.getAttribute("data-pid")))''')
            check('第一章按库里的顺序渲染', shown, pids_of_node(1))
            page.screenshot(path='/tmp/training-manage-teacher.png', full_page=False)

            print('== 教师：拖动第一行到第四章下面 ==')
            rows = page.locator('#chapter-1 tbody tr[data-pid]')
            grip = rows.nth(0).locator('[data-grip]')
            box = grip.bounding_box()
            target = rows.nth(3).bounding_box()
            page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
            page.mouse.down()
            page.mouse.move(box['x'] + box['width'] / 2, target['y'] + target['height'] * 0.8, steps=12)
            page.mouse.up()
            page.wait_for_timeout(1200)
            moved = [int(x) for x in page.evaluate('''() => Array.from(document.querySelectorAll('#chapter-1 tbody tr'))
                .map(tr => tr.getAttribute("data-pid"))''')]
            print('  拖动后页面顺序:', moved)
            check('页面顺序变了', moved != shown, True)
            check('库里存了新顺序', pids_of_node(1), moved)
            check('提示已保存', page.locator('#chapter-1 [data-save-note]').inner_text().strip(), '顺序已保存')
            page.screenshot(path='/tmp/training-manage-dragged.png', full_page=False)

            print('== 教师：刷新后顺序还在 ==')
            page.reload(wait_until='domcontentloaded')
            page.wait_for_selector('.dtoj-practice')
            check('刷新后仍是新顺序', pids_of_node(1), moved)
            check('页面也是新顺序', page.evaluate('''() => Array.from(document.querySelectorAll('#chapter-1 tbody tr'))
                .map(tr => Number(tr.getAttribute("data-pid")))'''), moved)

            print('== 教师：红叉把题从本章移走 ==')
            victim = moved[2]
            row = page.locator(f'#chapter-1 tbody tr[data-pid="{victim}"]')
            title = row.locator('.dtoj-name').inner_text().strip()
            page.once('dialog', lambda d: d.accept())
            row.locator('[data-drop-problem]').click()
            page.wait_for_load_state('domcontentloaded')
            page.wait_for_selector('.dtoj-practice')
            check('库里少了这道题', victim in pids_of_node(1), False)
            check('总题数少一', sum(len(r['pids']) for r in dag()), sum(len(r['pids']) for r in before) - 1)
            check('页面上也没了', page.locator(f'#chapter-1 tbody tr[data-pid="{victim}"]').count(), 0)
            check('第二章没被牵连', pids_of_node(2), [int(x) for x in before[1]['pids']])
            page.screenshot(path='/tmp/training-manage-dropped.png', full_page=False)
            del title

            print('== 学生：直接发请求也应该被挡 ==')
            stu_sid = grant(STUDENT, 'verify-training-api')
            resp = subprocess.run([
                'curl', '-s', '-o', '/tmp/training-student.json', '-w', '%{http_code}',
                '-X', 'POST', f'{BASE}/training/{TID}',
                '-H', f'Cookie: sid={stu_sid}', '-H', 'Content-Type: application/json',
                '-d', json.dumps({'operation': 'dropProblem', 'nodeId': 1, 'pid': int(before[0]['pids'][0])}),
            ], capture_output=True, text=True).stdout.strip()
            print('  状态码:', resp)
            check('学生被挡下', resp not in ('200', '302'), True)
            check('题还在库里', int(before[0]['pids'][0]) in pids_of_node(1), True)
            ctx.close()

            print('== 管理员：也一样能看能改 ==')
            ctx, page = open_as(ADMIN)
            check('管理员有手柄', page.locator('[data-grip]').count() > 0, True)
            last = page.locator('#chapter-2 tbody tr[data-pid]').last
            pid = int(last.get_attribute('data-pid'))
            before2 = pids_of_node(2)
            page.once('dialog', lambda d: d.accept())
            last.locator('[data-drop-problem]').click()
            page.wait_for_load_state('domcontentloaded')
            page.wait_for_selector('.dtoj-practice')
            check('管理员删掉了', pid in pids_of_node(2), False)
            check('其余顺序没乱', pids_of_node(2), [p for p in before2 if p != pid])
            ctx.close()
            browser.close()

            print('== 越权请求：题号对不上要顶回去 ==')
            mongo(f'db.token.deleteMany({{createHost: /^verify-training/}})')
            tid_sid = grant(TEACHER, 'verify-training-api')
            resp = subprocess.run([
                'curl', '-s', '-o', '/tmp/training-api.json', '-w', '%{http_code}',
                '-X', 'POST', f'{BASE}/training/{TID}',
                '-H', f'Cookie: sid={tid_sid}', '-H', 'Content-Type: application/json',
                '-d', json.dumps({'operation': 'reorderProblems', 'nodeId': 1, 'pids': [1, 2, 3]}),
            ], capture_output=True, text=True).stdout.strip()
            check('乱传顺序 = 400', resp, '400')
            print('  返回:', open('/tmp/training-api.json', encoding='utf-8').read()[:80])
            mongo(f'db.token.deleteMany({{createHost: /^verify-training/}})')
    finally:
        # 不管中间挂在哪一步，课程数据都恢复原样
        save_dag(before)
        mongo('db.token.deleteMany({createHost: /^verify-training/})')

    print()
    print('dag 已还原:', [len(r['pids']) for r in dag()])
    if failed:
        print(f'{len(failed)} 项没过：' + '，'.join(failed))
        return 1
    print('全部通过')
    return 0


if __name__ == '__main__':
    sys.exit(main())
