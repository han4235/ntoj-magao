"""生成目标。空值不能进队列，也不能转给模型。"""

KINDS = {
    'single': '单题',
    'theory': '理论试卷',
    'sample_regen': 'AI 样例再生',
    'solution': 'AI 生成题解',
    'scratch_script': 'Scratch 课程剧本',
}


def require_kind(value: str) -> str:
    kind = (value or '').strip()
    if kind not in KINDS:
        raise ValueError('请求不合理：必须标明生成单题、理论试卷、样例再生、题解还是 Scratch 剧本')
    return kind
