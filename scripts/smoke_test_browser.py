#!/usr/bin/env python3
"""Browser smoke check for the interactive Python Turtle artwork editor."""
from __future__ import annotations

import argparse
import os
import sys
from http.cookies import SimpleCookie
from urllib.parse import urljoin, urlsplit


def add_session_cookie(context, base_url: str, raw_cookie: str) -> None:
    parsed = SimpleCookie()
    parsed.load(raw_cookie)
    if not parsed:
        raise ValueError("HYDRO_SMOKE_COOKIE 不是有效的 Cookie header")

    target = urlsplit(base_url)
    host = target.hostname
    if not host:
        raise ValueError("base URL 缺少主机名")
    cookies = []
    for name, morsel in parsed.items():
        cookie = {
            "name": name,
            "value": morsel.value,
            "domain": host,
            "path": morsel["path"] or "/",
            "secure": target.scheme == "https",
        }
        cookies.append(cookie)
    context.add_cookies(cookies)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--base-url",
        default=os.getenv("HYDRO_SMOKE_BASE_URL", "http://127.0.0.1:8888"),
        help="Hydro base URL (default: HYDRO_SMOKE_BASE_URL or local Hydro)",
    )
    parser.add_argument(
        "--turtle-path",
        default=os.getenv("HYDRO_SMOKE_TURTLE_PATH"),
        help="当前环境中可访问的 Turtle 作品题路径；也可用 HYDRO_SMOKE_TURTLE_PATH 设置",
    )
    parser.add_argument("--timeout", type=int, default=60000, help="页面加载超时毫秒数")
    parser.add_argument(
        "--run-timeout",
        type=int,
        default=70000,
        help="等待 Turtle 程序运行结束的超时毫秒数",
    )
    args = parser.parse_args()
    if not args.turtle_path:
        parser.error("Turtle 交互检查需要 --turtle-path 或 HYDRO_SMOKE_TURTLE_PATH")

    cookie = os.getenv("HYDRO_SMOKE_COOKIE", "").strip()
    if "\r" in cookie or "\n" in cookie:
        parser.error("HYDRO_SMOKE_COOKIE 不能包含换行符")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("缺少 Playwright Python 包；请在发布环境安装后重试。", file=sys.stderr)
        return 2

    target_url = urljoin(f"{args.base_url.rstrip('/')}/", args.turtle_path.lstrip("/"))
    expected_path = urlsplit(target_url).path.rstrip("/") or "/"
    page_errors: list[str] = []
    failures: list[str] = []

    print(f"Python Turtle 浏览器冒烟检查：{target_url}")
    if cookie:
        print("登录 Cookie 已配置（值已隐藏）")

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            try:
                context = browser.new_context(viewport={"width": 1440, "height": 1000})
                if cookie:
                    add_session_cookie(context, args.base_url, cookie)
                page = context.new_page()
                page.on("pageerror", lambda error: page_errors.append(str(error)[:240]))

                response = page.goto(target_url, wait_until="domcontentloaded", timeout=args.timeout)
                if response is None:
                    failures.append("题目页没有收到 HTTP 响应")
                elif response.status != 200:
                    failures.append(f"题目页 HTTP {response.status}")
                if (urlsplit(page.url).path.rstrip("/") or "/") != expected_path:
                    failures.append(f"题目页意外跳转到 {urlsplit(page.url).path}")

                try:
                    step_button = page.locator(".dtoj-turtle-run-step").first
                    step_button.wait_for(state="visible", timeout=args.timeout)
                    step_button.click(timeout=args.timeout)
                    page.locator("body.mode--scratchpad").wait_for(state="attached", timeout=args.timeout)
                    page.locator(".scratchpad__toolbar").wait_for(state="visible", timeout=args.timeout)
                    language = page.locator(".scratchpad__toolbar select.select")
                    page.wait_for_function(
                        "() => document.querySelector('.scratchpad__toolbar select.select')?.value === 'py.py3'",
                        timeout=args.timeout,
                    )
                    page.locator(".scratchpad__turtle-preview").wait_for(state="visible", timeout=args.timeout)
                    page.locator("#scratchpad-turtle-canvas").wait_for(state="attached", timeout=args.timeout)

                    page.wait_for_function(
                        """() => {
                          const status = window.store?.getState?.()?.ui?.turtlePreview?.lastRun?.status;
                          return ['completed', 'failed', 'timeout'].includes(status);
                        }""",
                        timeout=args.run_timeout,
                    )
                    run_status = page.evaluate(
                        "() => window.store?.getState?.()?.ui?.turtlePreview?.lastRun"
                    )
                    if not run_status or run_status.get("status") != "completed":
                        detail = (run_status or {}).get("error") or (run_status or {}).get("status") or "无运行结果"
                        failures.append(f"Turtle 作品运行未完成：{detail}")
                    else:
                        print("PASS 运行本步已打开 Python 编辑器并完成画布运行")
                    if language.input_value() != "py.py3":
                        failures.append("编辑器语言不是 Python 3")
                except Exception as error:
                    failures.append(f"Turtle 编辑器交互失败：{str(error).splitlines()[0][:240]}")

                if page_errors:
                    failures.append("浏览器 JavaScript 异常：" + " | ".join(page_errors))
            finally:
                if "context" in locals():
                    context.close()
                browser.close()
    except Exception as error:
        failures.append(f"浏览器检查无法启动或执行：{str(error).splitlines()[0][:240]}")

    if failures:
        print("\n冒烟检查失败：", file=sys.stderr)
        for failure in failures:
            print(f"- {failure}", file=sys.stderr)
        return 1

    print("Python Turtle 浏览器冒烟检查通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
