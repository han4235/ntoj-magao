#!/usr/bin/env python3
"""Check the public Hydro pages that are important to the release flow."""
from __future__ import annotations

import argparse
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


DEFAULT_PATHS = [
    "/", "/user/3", "/record", "/contest", "/rank",
]
DEFAULT_GUEST_LOGIN_PATHS = [
    "/dtoj/p", "/training", "/training/python", "/p/P1043", "/homework",
]
DEFAULT_AUTH_PATHS = [
    "/dtoj/p", "/training", "/training/python", "/p/P1043", "/homework", "/home/messages",
]
PAGE_MARKERS = {
    "/": 'data-page="dtoj_home"',
    "/user/3": 'data-page="user_detail"',
    "/record": 'data-page="dtoj_record"',
    "/contest": 'data-page="dtoj_contest"',
    "/rank": 'data-page="dtoj_rank"',
    "/dtoj/p": 'data-page="dtoj_problems"',
    "/training": 'data-page="dtoj_training"',
    "/training/python": 'data-page="dtoj_training_python"',
    "/p/P1043": 'data-page="problem_detail"',
}
ERROR_MARKERS = (
    "Hydro System Error",
    "Template render error",
    "Internal Server Error",
)


def normalize_path(path: str) -> str:
    path = path.strip()
    if not path:
        raise ValueError("页面路径不能为空")
    return path if path.startswith("/") else f"/{path}"


class NoRedirectHandler(HTTPRedirectHandler):
    """Keep redirects visible to the check and prevent forwarding auth headers."""

    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def read_page(url: str, timeout: float, cookie: str | None = None) -> tuple[int, str, str]:
    headers = {"User-Agent": "Hydro-release-smoke-check/1.0"}
    if cookie:
        headers["Cookie"] = cookie
    request = Request(url, headers=headers)
    opener = build_opener(NoRedirectHandler())
    try:
        with opener.open(request, timeout=timeout) as response:
            body = response.read().decode("utf-8", errors="replace")
            return response.status, response.geturl(), body
    except HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        redirect = error.headers.get("Location") if 300 <= error.code < 400 else None
        final_url = urljoin(url, redirect) if redirect else error.geturl()
        return error.code, final_url, body
    except URLError as error:
        raise RuntimeError(str(error.reason)) from error


def check_page(base_url: str, path: str, timeout: float, cookie: str | None = None) -> list[str]:
    target = urljoin(f"{base_url.rstrip('/')}/", path.lstrip("/"))
    try:
        status, final_url, body = read_page(target, timeout, cookie)
    except (RuntimeError, TimeoutError, OSError) as error:
        return [f"{path}: 请求失败：{error}"]

    failures = []
    if status != 200:
        failures.append(f"{path}: HTTP {status}")

    expected_path = urlsplit(target).path.rstrip("/") or "/"
    final_path = urlsplit(final_url).path.rstrip("/") or "/"
    if final_path != expected_path:
        failures.append(f"{path}: 被重定向到 {final_path}")

    if "<html" not in body[:2000].lower():
        failures.append(f"{path}: 响应不像 HTML 页面")

    matched_error = next((marker for marker in ERROR_MARKERS if marker in body), None)
    if matched_error:
        failures.append(f"{path}: 页面包含服务端错误标记 {matched_error!r}")

    normalized = normalize_path(path)
    expected_marker = PAGE_MARKERS.get(normalized)
    if expected_marker and expected_marker not in body:
        failures.append(f"{path}: 页面缺少预期标记 {expected_marker!r}")

    return failures


def check_guest_login_redirect(base_url: str, path: str, timeout: float) -> list[str]:
    target = urljoin(f"{base_url.rstrip('/')}/", path.lstrip("/"))
    try:
        status, final_url, _ = read_page(target, timeout)
    except (RuntimeError, TimeoutError, OSError) as error:
        return [f"{path}: 请求失败：{error}"]

    final_path = urlsplit(final_url).path.rstrip("/") or "/"
    if status not in (301, 302, 303, 307, 308) or not final_path.endswith("/login"):
        return [f"{path}: 未登录应跳转到 /login，实际 HTTP {status} -> {final_path}"]
    return []


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--base-url",
        default=os.getenv("HYDRO_SMOKE_BASE_URL", "http://127.0.0.1:8888"),
        help="Hydro base URL (default: HYDRO_SMOKE_BASE_URL or local Hydro)",
    )
    parser.add_argument(
        "--path",
        action="append",
        help="公开页面路径；可重复指定",
    )
    parser.add_argument(
        "--auth-path",
        action="append",
        help="登录态页面路径；可重复指定。仅在设置 HYDRO_SMOKE_COOKIE 时运行",
    )
    parser.add_argument("--timeout", type=float, default=15, help="每个页面的请求超时秒数")
    args = parser.parse_args()

    env_paths = [item for item in os.getenv("HYDRO_SMOKE_PATHS", "").split(",") if item.strip()]
    custom_paths = bool(args.path or env_paths)
    paths = args.path or env_paths or DEFAULT_PATHS
    env_auth_paths = [item for item in os.getenv("HYDRO_SMOKE_AUTH_PATHS", "").split(",") if item.strip()]
    auth_paths = args.auth_path or env_auth_paths or DEFAULT_AUTH_PATHS
    cookie = os.getenv("HYDRO_SMOKE_COOKIE", "").strip() or None
    if cookie and ("\r" in cookie or "\n" in cookie):
        parser.error("HYDRO_SMOKE_COOKIE 不能包含换行符")

    failures = []
    print(f"Hydro 页面冒烟检查：{args.base_url}")
    for raw_path in paths:
        path = normalize_path(raw_path)
        page_failures = check_page(args.base_url, path, args.timeout)
        if page_failures:
            failures.extend(page_failures)
            print(f"FAIL {path}")
        else:
            print(f"PASS {path}")

    guest_redirect_paths = [] if custom_paths else DEFAULT_GUEST_LOGIN_PATHS
    for raw_path in guest_redirect_paths:
        path = normalize_path(raw_path)
        redirect_failures = check_guest_login_redirect(args.base_url, path, args.timeout)
        if redirect_failures:
            failures.extend(redirect_failures)
            print(f"FAIL {path} (guest->login)")
        else:
            print(f"PASS {path} (guest->login)")

    if cookie:
        print("登录态页面冒烟检查：Cookie 已配置（值已隐藏）")
        for raw_path in auth_paths:
            path = normalize_path(raw_path)
            page_failures = check_page(args.base_url, path, args.timeout, cookie)
            if page_failures:
                failures.extend(page_failures)
                print(f"FAIL {path}")
            else:
                print(f"PASS {path}")
    else:
        print(
            "SKIP 登录态页面：设置 HYDRO_SMOKE_COOKIE 后检查 "
            + ", ".join(normalize_path(path) for path in auth_paths)
        )

    if failures:
        print("\n冒烟检查失败：", file=sys.stderr)
        for failure in failures:
            print(f"- {failure}", file=sys.stderr)
        return 1
    checked = len(paths) + len(guest_redirect_paths) + (len(auth_paths) if cookie else 0)
    print(f"全部 {checked} 个页面通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
