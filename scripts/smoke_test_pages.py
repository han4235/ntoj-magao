#!/usr/bin/env python3
"""Check the public Hydro pages that are important to the release flow."""
from __future__ import annotations

import argparse
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen


DEFAULT_PATHS = ["/", "/user/3", "/record", "/contest", "/training", "/p/P1043"]
PAGE_MARKERS = {
    "/": 'data-page="dtoj_home"',
    "/user/3": 'data-page="user_detail"',
    "/record": 'data-page="dtoj_record"',
    "/contest": 'data-page="dtoj_contest"',
    "/training": 'data-page="dtoj_training"',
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


def read_page(url: str, timeout: float) -> tuple[int, str, str]:
    request = Request(url, headers={"User-Agent": "Hydro-release-smoke-check/1.0"})
    try:
        with urlopen(request, timeout=timeout) as response:
            body = response.read().decode("utf-8", errors="replace")
            return response.status, response.geturl(), body
    except HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        return error.code, error.geturl(), body
    except URLError as error:
        raise RuntimeError(str(error.reason)) from error


def check_page(base_url: str, path: str, timeout: float) -> list[str]:
    target = urljoin(f"{base_url.rstrip('/')}/", path.lstrip("/"))
    try:
        status, final_url, body = read_page(target, timeout)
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
        help="页面路径；可重复指定。默认检查首页、用户主页、评测记录、比赛、训练和示例题",
    )
    parser.add_argument("--timeout", type=float, default=15, help="每个页面的请求超时秒数")
    args = parser.parse_args()

    env_paths = [item for item in os.getenv("HYDRO_SMOKE_PATHS", "").split(",") if item.strip()]
    paths = args.path or env_paths or DEFAULT_PATHS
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

    if failures:
        print("\n冒烟检查失败：", file=sys.stderr)
        for failure in failures:
            print(f"- {failure}", file=sys.stderr)
        return 1
    print(f"全部 {len(paths)} 个页面通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
