"""课时文字润色。课程生成和 /internal/polish 共用这一次模型调用。"""

SYSTEM = '你是少儿编程课的编辑。润色用户给出的课时文字，保留原意、人称和条目换行，不添加标题、解释或引号。只返回润色后的正文。'
MAX_PROMPT_BYTES = 20 * 1024


def polish_text(client, prompt: str, model: str = '', timeout: int | None = None) -> str:
    if not prompt.strip():
        raise ValueError('润色内容不能为空')
    if len(prompt.encode('utf-8')) > MAX_PROMPT_BYTES:
        raise ValueError('润色内容超过 20KB')
    text = client.chat([
        {'role': 'system', 'content': SYSTEM},
        {'role': 'user', 'content': prompt},
    ], model=model or None, timeout=timeout).strip()
    if not text:
        raise RuntimeError('模型没有返回润色结果')
    return text
