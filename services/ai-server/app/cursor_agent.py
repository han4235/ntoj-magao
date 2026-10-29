"""Cursor Cloud Agent adapter, separate from the plain-text LLM providers."""
import os


class CursorAgentDisabled(RuntimeError):
    pass


class CursorAgentError(RuntimeError):
    pass


def enabled() -> bool:
    return (
        os.environ.get('CURSOR_AGENT_ENABLED', '0').strip() == '1'
        and bool(os.environ.get('CURSOR_API_KEY', '').strip())
    )


def run_prompt(prompt: str) -> str:
    """Run one no-repository Cursor Cloud Agent task."""
    if not enabled():
        raise CursorAgentDisabled('Cursor Agent is disabled or not configured')
    try:
        from cursor_sdk import Agent, CloudAgentOptions
    except ImportError as e:
        raise CursorAgentError('cursor-sdk is not installed') from e

    options = {
        'api_key': os.environ['CURSOR_API_KEY'].strip(),
        'cloud': CloudAgentOptions(repos=[]),
    }
    model = os.environ.get('CURSOR_AGENT_MODEL', '').strip()
    if model:
        options['model'] = model

    try:
        with Agent.create(**options) as agent:
            result = agent.send(prompt).wait()
    except Exception as e:
        raise CursorAgentError('Cursor Cloud Agent request failed') from e

    text = getattr(result, 'result', '')
    if not isinstance(text, str) or not text.strip():
        raise CursorAgentError('Cursor Cloud Agent returned no text')
    return text.strip()
