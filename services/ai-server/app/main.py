import base64
import json
import re
from pathlib import Path

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile

from app.auth import check
from app.cursor_agent import (
    CursorAgentDisabled,
    CursorAgentError,
    enabled as cursor_agent_enabled,
    run_prompt as run_cursor_prompt,
)
from app.jobs import ROOT, can_resume_job, cancel_job, digest_of, enqueue, get_job, list_jobs, restart_job, resume_job, update_outline_lesson
from app.kinds import require_kind
from app.llm import LlmClient
from app.polish import polish_text
from app.problem_rating import MAX_PAYLOAD_BYTES as MAX_PROBLEM_RATING_BYTES
from app.problem_rating import rating_baseline
from app.gemini import GEMINI_MODELS, HOMEWORK_MODEL_ALIAS, is_gemini_model
from app.siwc import CHATGPT_PLAN_MODELS, MODEL_ALIAS, SIWCError, is_chatgpt_model
from app.ojimport_spec import bundle_missing, spec_version
from app.skills.registry import SKILLS
from app.solution_spec import bundle_missing as solution_bundle_missing
from app.solution_spec import spec_version as solution_spec_version

app = FastAPI(title='ai-server')
MAX_CURSOR_PROMPT_BYTES = 64 * 1024
MAX_HOMEWORK_REVIEW_BYTES = 60 * 1024
MAX_IMAGE_PROMPT_BYTES = 8 * 1024
MAX_HOMEWORK_REVIEW_FEEDBACK_CHARS = 20_000
ALLOWED_MODELS = (
    frozenset({'deepseek-flash', 'deepseek-v4-pro', MODEL_ALIAS})
    | CHATGPT_PLAN_MODELS
    | GEMINI_MODELS
)


@app.get('/health')
def health():
    missing = bundle_missing()
    solution_missing = solution_bundle_missing()
    bundle_ok = len(missing) == 0
    solution_ok = len(solution_missing) == 0
    try:
        from app.ojimport_python_spec import bundle_missing as python_ojimport_bundle_missing
        from app.ojimport_python_spec import spec_version as python_ojimport_version

        python_ojimport = {
            'version': python_ojimport_version(),
            'bundle_ok': not python_ojimport_bundle_missing(),
            'missing': python_ojimport_bundle_missing(),
        }
    except Exception as e:
        python_ojimport = {'version': 'unknown', 'bundle_ok': False, 'missing': [f'加载失败 ({type(e).__name__})']}
    try:
        from app.solution_python_spec import bundle_missing as solution_python_bundle_missing
        from app.solution_python_spec import spec_version as solution_python_spec_version

        python_solution = {
            'version': solution_python_spec_version(),
            'bundle_ok': not solution_python_bundle_missing(),
            'missing': solution_python_bundle_missing(),
        }
    except Exception as e:
        python_solution = {'version': 'unknown', 'bundle_ok': False, 'missing': [f'加载失败 ({type(e).__name__})']}
    try:
        from app.solution_scratch_spec import bundle_missing as solution_scratch_bundle_missing
        from app.solution_scratch_spec import spec_version as solution_scratch_spec_version

        scratch_solution = {
            'version': solution_scratch_spec_version(),
            'bundle_ok': not solution_scratch_bundle_missing(),
            'missing': solution_scratch_bundle_missing(),
        }
    except Exception as e:
        scratch_solution = {'version': 'unknown', 'bundle_ok': False, 'missing': [f'加载失败 ({type(e).__name__})']}
    return {
        # Existing monitor fields retain their original meaning: C++-default bundles.
        'ok': bundle_ok and solution_ok,
        'skills': list(SKILLS),
        'llm': LlmClient().status(),
        'homeworkPrimaryModel': LlmClient(HOMEWORK_MODEL_ALIAS).primary_model(),
        'ojimport': {
            'version': spec_version(),
            'bundle_ok': bundle_ok,
            'missing': missing,
        },
        'ojimport_python': python_ojimport,
        'solution': {
            'version': solution_spec_version(),
            'bundle_ok': solution_ok,
            'missing': solution_missing,
        },
        'solution_python': python_solution,
        'solution_scratch': scratch_solution,
    }


@app.get('/internal/jobs')
def jobs(x_ai_timestamp: str = Header(''), x_ai_signature: str = Header('')):
    try:
        check(x_ai_timestamp, 'list', 'list', x_ai_signature)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    return {'jobs': list_jobs()}


@app.get('/internal/jobs/{job_id}')
def job(job_id: str, x_ai_timestamp: str = Header(''), x_ai_signature: str = Header('')):
    try:
        check(x_ai_timestamp, 'get', job_id, x_ai_signature)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    found = get_job(job_id)
    if not found:
        raise HTTPException(404, '任务不存在')
    return {**found, 'resumable': can_resume_job(found)}


@app.post('/internal/jobs/{job_id}/resume')
async def resume(
    job_id: str,
    model: str = Query('__keep__'),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    try:
        check(x_ai_timestamp, 'resume', job_id, x_ai_signature, model=model)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    if model not in ('__keep__', '') and model not in ALLOWED_MODELS:
        raise HTTPException(422, '不支持的 AI 模型')
    try:
        resumed = await resume_job(job_id, model)
        return {**resumed, 'resumable': can_resume_job(resumed)}
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@app.post('/internal/jobs/{job_id}/lesson')
async def save_outline_lesson(
    job_id: str,
    row: str = Form(''),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    try:
        check(x_ai_timestamp, 'outline-lesson', job_id, x_ai_signature)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    try:
        lesson = json.loads(row or '{}')
    except json.JSONDecodeError as e:
        raise HTTPException(400, '这一课的内容读不出来') from e
    if not isinstance(lesson, dict):
        raise HTTPException(400, '这一课的内容读不出来')
    try:
        update_outline_lesson(job_id, int(lesson.get('index', -1)), lesson)
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except (ValueError, TypeError) as e:
        raise HTTPException(409, str(e)) from e
    return {'ok': True}


@app.post('/internal/jobs/{job_id}/cancel')
async def cancel(
    job_id: str,
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    try:
        check(x_ai_timestamp, 'cancel', job_id, x_ai_signature)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    try:
        return cancel_job(job_id)
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e


@app.post('/internal/jobs/{job_id}/restart')
async def restart(
    job_id: str,
    model: str = Query('__keep__'),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    try:
        check(x_ai_timestamp, 'restart', job_id, x_ai_signature, model=model)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    if model not in ('__keep__', '') and model not in ALLOWED_MODELS:
        raise HTTPException(422, '不支持的 AI 模型')
    try:
        return await restart_job(job_id, model)
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    except FileNotFoundError as e:
        raise HTTPException(410, str(e)) from e


@app.get('/internal/jobs/{job_id}/attachments')
def job_attachments(
    job_id: str,
    names: str = Query(''),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    try:
        check(x_ai_timestamp, 'get', job_id, x_ai_signature)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    if not get_job(job_id):
        raise HTTPException(404, '任务不存在')
    requested = [name for name in names.split(',') if name]
    if len(requested) > 40 or any(
        name in ('.', '..') or not re.fullmatch(r'[A-Za-z0-9_.-]{1,128}', name)
        for name in requested
    ):
        raise HTTPException(400, '附件名称无效')
    root = (ROOT / job_id).resolve()
    available: dict[str, Path] = {}
    for folder in root.rglob('attachments'):
        if folder.is_dir():
            for path in folder.iterdir():
                if path.is_file() and path.name not in available:
                    available[path.name] = path
    files = []
    total_size = 0
    for name in requested:
        path = available.get(name)
        if not path or not path.resolve().is_relative_to(root):
            raise HTTPException(404, f'附件不存在：{name}')
        content = path.read_bytes()
        total_size += len(content)
        if total_size > 32 * 1024 * 1024:
            raise HTTPException(413, '附件总大小超过32MB')
        files.append({'name': name, 'data': base64.b64encode(content).decode('ascii')})
    return {'files': files}


@app.post('/internal/homework-review')
def homework_review(
    prompt: str = Form(...),
    model: str = Form(''),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    prompt_bytes = prompt.encode('utf-8')
    if not prompt.strip():
        raise HTTPException(400, 'prompt 不能为空')
    if len(prompt_bytes) > MAX_HOMEWORK_REVIEW_BYTES:
        raise HTTPException(413, '批改材料超过 60KB')
    model = (model or '').strip()
    if model and model not in ALLOWED_MODELS:
        raise HTTPException(400, '不支持的 AI 模型')
    try:
        check(x_ai_timestamp, 'homework_code_review', digest_of(prompt_bytes), x_ai_signature, model=model)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    client = LlmClient(model or HOMEWORK_MODEL_ALIAS)
    if not client.configured():
        raise HTTPException(503, 'AI 服务尚未配置可用模型')
    try:
        text = client.chat([
            {
                'role': 'system',
                'content': (
                    '你是作业批改助手。严格按照用户消息中的评审要求，使用简体中文，给出可核对的批改建议；'
                    '客观题按要求详细分题分析，编程题结合代码片段注释定位问题，并在算法或题意理解错误时给出算法分析。'
                    '表达保持自然、平实、直接，删掉套话、空泛鼓励与机械连接词；'
                    '不称呼阅读者，不使用「学生」「同学」「学员」等身份称谓，直接陈述作答结果或代码问题。'
                ),
            },
            {'role': 'user', 'content': prompt},
        ], model=model or None).strip()
    except Exception as e:
        raise HTTPException(502, 'AI 批改请求失败，请稍后重试') from e
    if not text:
        raise HTTPException(502, 'AI 没有返回批改建议')
    if len(text) > MAX_HOMEWORK_REVIEW_FEEDBACK_CHARS:
        marker = '\n\n【分析内容过长，后续部分未显示；请分批分析剩余错题。】'
        text = text[:MAX_HOMEWORK_REVIEW_FEEDBACK_CHARS - len(marker)].rstrip() + marker
    return {'text': text}


@app.post('/internal/polish')
def polish(
    prompt: str = Form(...),
    model: str = Form(''),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    prompt_bytes = prompt.encode('utf-8')
    if not prompt.strip():
        raise HTTPException(400, '润色内容不能为空')
    if len(prompt_bytes) > 20 * 1024:
        raise HTTPException(413, '润色内容超过 20KB')
    model = (model or 'gemini-flash-lite').strip()
    if model not in ALLOWED_MODELS:
        raise HTTPException(400, '不支持的 AI 模型')
    try:
        check(x_ai_timestamp, 'polish', digest_of(prompt_bytes), x_ai_signature, model=model)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    client = LlmClient(model)
    if not client.configured():
        raise HTTPException(503, '所选模型尚未配置')
    try:
        text = polish_text(client, prompt, model)
    except Exception as e:
        reason = str(e).strip().replace('\n', ' ')[:180] or '润色请求失败，请稍后重试'
        raise HTTPException(502, reason) from e
    if not text:
        raise HTTPException(502, '模型没有返回润色结果')
    return {'text': text}


@app.post('/internal/problem-rating')
def problem_rating(
    payload: str = Form(...),
    model: str = Form(''),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    data = payload.encode('utf-8')
    if len(data) > MAX_PROBLEM_RATING_BYTES:
        raise HTTPException(413, '题目信息超过 12KB')
    model = (model or 'deepseek-flash').strip()
    if model not in ALLOWED_MODELS:
        raise HTTPException(400, '不支持的 AI 模型')
    try:
        check(x_ai_timestamp, 'problem_rating', digest_of(data), x_ai_signature, model=model)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    try:
        parsed = json.loads(payload)
    except json.JSONDecodeError as e:
        raise HTTPException(400, '题目信息格式不对') from e
    client = LlmClient(model)
    if not client.configured():
        raise HTTPException(503, '所选模型尚未配置')
    try:
        return rating_baseline(client, parsed, model)
    except Exception as e:
        reason = str(e).strip().replace('\n', ' ')[:180] or 'AI 评分失败，请稍后重试'
        raise HTTPException(502, reason) from e


@app.post('/internal/images')
def images(
    prompt: str = Form(...),
    model: str = Form(''),
    image_model: str = Form(''),
    background: str = Form('auto'),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    prompt_bytes = prompt.encode('utf-8')
    if not prompt.strip():
        raise HTTPException(400, '配图提示不能为空')
    if len(prompt_bytes) > MAX_IMAGE_PROMPT_BYTES:
        raise HTTPException(413, '配图提示超过 8KB')
    model = (model or 'gemini-flash').strip()
    background = (background or 'auto').strip()
    if not is_gemini_model(model):
        raise HTTPException(400, '配图使用 Gemini')
    if background not in ('auto', 'transparent', 'opaque'):
        raise HTTPException(400, '不支持的图片背景')
    try:
        check(x_ai_timestamp, 'image', digest_of(prompt_bytes), x_ai_signature, model=model)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    client = LlmClient(model)
    if not client.configured():
        raise HTTPException(503, 'Gemini 尚未配置 GEMINI_API_KEY')
    try:
        raw = client.image(prompt, model, background=background)
    except RuntimeError as e:
        raise HTTPException(502, str(e)[:300]) from e
    return {'mime': 'image/png', 'image_base64': base64.b64encode(raw).decode('ascii')}


@app.post('/internal/cursor/agent')
def cursor_agent(
    prompt: str = Form(...),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    prompt_bytes = prompt.encode('utf-8')
    if not prompt.strip():
        raise HTTPException(400, 'prompt 不能为空')
    if len(prompt_bytes) > MAX_CURSOR_PROMPT_BYTES:
        raise HTTPException(413, 'prompt 超过 64KB')
    try:
        check(x_ai_timestamp, 'cursor_agent', digest_of(prompt_bytes), x_ai_signature)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    if not cursor_agent_enabled():
        raise HTTPException(503, 'Cursor Agent 尚未启用或未配置 API Key')
    try:
        return {'text': run_cursor_prompt(prompt)}
    except CursorAgentDisabled as e:
        raise HTTPException(503, 'Cursor Agent 尚未启用或未配置 API Key') from e
    except CursorAgentError as e:
        raise HTTPException(502, str(e)) from e


def _pick_source(
    file: UploadFile | None,
    file_data: bytes,
    url: str,
    text: str,
) -> tuple[str, bytes, str, str, str]:
    """返回 source, data, filename, url, text。"""
    url = (url or '').strip()
    text = (text or '').strip()
    name = (file.filename or '').strip() if file else ''
    if file_data:
        if len(file_data) > 32 * 1024 * 1024:
            raise HTTPException(413, '文件超过 32MB')
        from app.screenshot import IMAGE_SUFFIXES
        if Path(name).suffix.lower() in IMAGE_SUFFIXES:
            if len(file_data) > 10 * 1024 * 1024:
                raise HTTPException(413, '截图不能超过10MB')
            return 'screenshot', file_data, name, '', ''
        return 'file', file_data, name or 'upload.bin', '', ''
    if url:
        if len(url) > 4096:
            raise HTTPException(400, '链接过长')
        raw = url.encode('utf-8')
        return 'url', raw, 'source.url', url, ''
    if text:
        if len(text) > 512 * 1024:
            raise HTTPException(400, '文本超过 512KB')
        raw = text.encode('utf-8')
        return 'text', raw, 'source.txt', '', text
    raise HTTPException(400, '请提供文件、链接或文本之一')


@app.post('/internal/jobs')
async def create(
    skill: str = Form(...),
    kind: str = Form(''),
    file: UploadFile | None = File(None),
    url: str = Form(''),
    text: str = Form(''),
    fetch_cookie: str = Form(''),
    domain_id: str = Form(''),
    doc_id: str = Form(''),
    owner_uid: str = Form(''),
    model: str = Form(''),
    language: str = Form(''),
    x_ai_timestamp: str = Header(''),
    x_ai_signature: str = Header(''),
):
    try:
        kind = require_kind(kind)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    file_data = b''
    if file and file.filename:
        file_data = await file.read()
    try:
        source, data, filename, url, text = _pick_source(file, file_data, url, text)
    except HTTPException:
        raise
    if skill not in SKILLS:
        raise HTTPException(400, '未知 skill')
    language = (language or '').strip().lower()
    supported_languages = {'python'} if skill == 'pdf_to_problem_packs' else (
        {'cpp', 'python', 'scratch'} if skill == 'problem_solution' else set()
    )
    if language and language not in supported_languages:
        raise HTTPException(400, '不支持的语言分支')
    if language == 'python' and skill == 'pdf_to_problem_packs' and kind not in ('single', 'python_exam'):
        raise HTTPException(400, 'Python 搬题姬只支持单题或 Python 试卷分类任务')
    teaching_kinds = {
        'python_work_import': 'python_work',
        'python_turtle_import': 'python_turtle',
        'scratch_work_import': 'scratch_work',
        'scratch_program_import': 'scratch_program',
    }
    if skill in teaching_kinds and kind != teaching_kinds[skill]:
        raise HTTPException(400, '教学导入流程与题型不匹配')
    if kind in teaching_kinds.values() and skill not in teaching_kinds:
        raise HTTPException(400, '教学题必须使用独立导入流程')
    if skill == 'pdf_to_problem_packs':
        if language == 'python' or kind == 'python_exam':
            from app.ojimport_python_spec import bundle_missing as python_ojimport_bundle_missing

            missing = python_ojimport_bundle_missing()
        else:
            missing = bundle_missing()
        if missing:
            raise HTTPException(
                503,
                f'搬题姬材料未就绪: {", ".join(missing[:5])}'
                + ('…' if len(missing) > 5 else ''),
            )
    if skill == 'problem_solution':
        if language == 'python':
            from app.solution_python_spec import bundle_missing as solution_python_bundle_missing

            missing = solution_python_bundle_missing()
        elif language == 'scratch':
            from app.solution_scratch_spec import bundle_missing as solution_scratch_bundle_missing

            missing = solution_scratch_bundle_missing()
        else:
            missing = solution_bundle_missing()
        if missing:
            raise HTTPException(
                503,
                f'题解技能材料未就绪: {", ".join(missing[:5])}'
                + ('…' if len(missing) > 5 else ''),
            )
    model = (model or '').strip()
    if model and model not in ALLOWED_MODELS:
        raise HTTPException(400, '不支持的 AI 模型')
    if is_chatgpt_model(model) and not LlmClient(model).configured():
        raise HTTPException(503, 'ChatGPT 订阅模型尚未配置授权凭证或可用模型')
    if is_gemini_model(model) and not LlmClient(model).configured():
        raise HTTPException(503, 'Gemini 尚未配置 GEMINI_API_KEY')
    try:
        check(x_ai_timestamp, skill, digest_of(data), x_ai_signature, kind, model, language)
    except PermissionError as e:
        raise HTTPException(401, str(e)) from e
    cookie = (fetch_cookie or '').strip()
    if cookie and len(cookie) > 8192:
        raise HTTPException(400, 'Cookie 过长')
    if cookie and source != 'url':
        cookie = ''
    return await enqueue(
        skill,
        filename,
        data,
        kind,
        source=source,
        url=url,
        text=text,
        fetch_cookie=cookie,
        domain_id=domain_id,
        doc_id=doc_id,
        owner_uid=owner_uid,
        model=model,
        language=language,
    )
