"""题目评分基准：模型按题面、难度档与通过率给出三个维度的星级。

星级是 1~5 的小数。思维/代码受难度档与通过率封顶，题目质量不封顶；
这里再 clamp 一次，避免模型无视提示给出超限结果。
"""

import json
import re
from typing import Any

SYSTEM = (
    '你是信息学竞赛的资深教练。根据题面、难度档和通过率，为题目给出三个 1~5 星的评分：'
    'thinking（读懂题意、想出解法的难度）、coding（写出能过数据的代码的难度）、'
    'quality（题意清晰度、数据强度与教学价值）。难度档 1~7 依次是红、橙、黄、绿、蓝、紫、黑。'
    '硬性规则：thinking 和 coding 不得超过 2.5 + 0.5 × 难度档（红题 3、橙题 3.5、黄题 4、绿题 4.5、蓝及以上 5）；'
    '通过率不低于 70% 时上限再降 0.5。quality 不设上限。'
    '只返回 JSON：{"thinking": 数字, "coding": 数字, "quality": 数字, "reason": "不超过 40 字的依据"}，'
    '不要解释、不要代码块、不要额外字段。'
)

MAX_PAYLOAD_BYTES = 12 * 1024


def ceiling(difficulty: int, pass_rate: float) -> float:
    base = 5.0 if difficulty <= 0 else 2.5 + 0.5 * difficulty
    if pass_rate >= 0.7:
        base -= 0.5
    return min(5.0, max(1.0, round(base, 1)))


def _stars(value: Any, limit: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as e:
        raise ValueError('模型返回的星级不是数字') from e
    return round(min(limit, max(1.0, number)), 1)


def rating_baseline(client, payload: dict, model: str = '', timeout: int | None = None) -> dict:
    text = client.chat([
        {'role': 'system', 'content': SYSTEM},
        {'role': 'user', 'content': json.dumps(payload, ensure_ascii=False)},
    ], model=model or None, timeout=timeout).strip()
    match = re.search(r'\{[\s\S]*\}', text)
    if not match:
        raise ValueError('模型没有返回 JSON')
    data = json.loads(match.group(0))
    difficulty = int(payload.get('difficulty') or 0)
    pass_rate = payload.get('passRate')
    limit = ceiling(difficulty, -1.0 if pass_rate is None else float(pass_rate))
    return {
        'thinking': _stars(data.get('thinking'), limit),
        'coding': _stars(data.get('coding'), limit),
        'quality': _stars(data.get('quality'), 5.0),
        'reason': str(data.get('reason') or '')[:80],
        'ceiling': limit,
    }
