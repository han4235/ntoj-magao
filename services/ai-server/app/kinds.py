"""生成目标。空值不能进队列，也不能转给模型。"""

KINDS = {
    'python_work': 'Python 作品题',
    'python_turtle': 'Python 海龟题',
    'python_exam': 'Python 试卷自动分类',
    'scratch_work': 'Scratch 作品题',
    'single': '单题',
    'theory': '理论试卷',
    'sample_regen': 'AI 样例再生',
    'solution': 'AI 生成题解',
    'scratch_script': 'Scratch 课程剧本',
}


def require_kind(value: str) -> str:
    kind = (value or '').strip()
    if kind not in KINDS:
        raise ValueError('请求不合理：必须指定有效的任务类型')
    return kind
