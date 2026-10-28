"""Operator commands for checking the ChatGPT-plan model catalog."""
import argparse
import json

from app.siwc import ChatGPTPlanClient, SIWCError


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['models'])
    args = parser.parse_args()
    try:
        if args.command == 'models':
            print(json.dumps(ChatGPTPlanClient().list_models(), ensure_ascii=False, indent=2))
    except SIWCError as exc:
        parser.exit(1, f'ChatGPT 订阅模型查询失败：{exc}\n')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
