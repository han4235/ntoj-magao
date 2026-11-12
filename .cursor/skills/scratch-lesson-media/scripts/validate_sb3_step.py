#!/usr/bin/env python3
"""Reject empty or opcode-incomplete Scratch step projects before upload."""

import argparse
import json
import sys
import zipfile
from collections import Counter
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="steps.step-N.sb3")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--expect", action="append", metavar="OPCODE[:COUNT]",
        help="required block opcode; repeat for each required opcode",
    )
    mode.add_argument(
        "--allow-empty", metavar="REASON",
        help="explicit reason this step is a non-code activity",
    )
    args = parser.parse_args()

    try:
        with zipfile.ZipFile(args.project) as archive:
            bad_file = archive.testzip()
            if bad_file:
                raise ValueError(f"ZIP 校验失败：{bad_file}")
            project = json.loads(archive.read("project.json"))
    except (OSError, zipfile.BadZipFile, KeyError, json.JSONDecodeError) as error:
        print(f"{args.project}: 无法读取有效的 SB3/project.json：{error}", file=sys.stderr)
        return 1
    except ValueError as error:
        print(f"{args.project}: {error}", file=sys.stderr)
        return 1

    targets = project.get("targets") if isinstance(project, dict) else None
    if not isinstance(targets, list):
        print(f"{args.project}: project.json 缺少 targets。", file=sys.stderr)
        return 1

    if any(
        not isinstance(target, dict) or not isinstance(target.get("blocks", {}), dict)
        for target in targets
    ):
        print(f"{args.project}: target/blocks 数据格式不正确。", file=sys.stderr)
        return 1
    blocks = [
        block
        for target in targets
        for block in target.get("blocks", {}).values()
        if isinstance(block, dict) and not block.get("shadow")
    ]
    actual = Counter(str(block.get("opcode") or "") for block in blocks)

    if args.allow_empty is not None:
        if not args.allow_empty.strip():
            parser.error("--allow-empty 必须写明本步为什么不需要积木。")
        if blocks:
            print(
                f"{args.project}: 标记为非代码步骤（{args.allow_empty}），"
                f"但项目中有 {len(blocks)} 个积木。",
                file=sys.stderr,
            )
            return 1
        print(f"{args.project}: 允许空项目（{args.allow_empty}）。")
        return 0

    required = Counter()
    try:
        for item in args.expect:
            opcode, separator, count = item.partition(":")
            required[opcode] += int(count) if separator else 1
            if not opcode or required[opcode] < 1:
                raise ValueError
    except ValueError:
        parser.error("--expect 格式为 OPCODE 或 OPCODE:COUNT，COUNT 必须是正整数。")

    missing = [f"{opcode} ×{count}" for opcode, count in required.items() if actual[opcode] < count]
    if missing:
        print(
            f"{args.project}: 缺少预期积木：{', '.join(missing)}；"
            f"当前积木共 {len(blocks)} 个。",
            file=sys.stderr,
        )
        return 1
    print(f"{args.project}: 积木校验通过（共 {len(blocks)} 个积木）。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
