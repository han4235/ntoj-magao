"""内存队列。进程重启后任务丢失，阶段 A 够用。"""
import asyncio
import hashlib
import json
import os
import re
import time
import uuid
from pathlib import Path

from app.cancel import CancelToken, JobCancelledError
from app.hydro_import import make_zip, post_scratch_samples, post_zip
from app.hydro_session import mint_import_sid, resolve_import_uid, revoke_import_sid
from app.llm import LlmClient
from app.ojimport_spec import bundle_missing
from app.skills.base import SkillContext
from app.skills.registry import get_skill
from app.solution_spec import bundle_missing as solution_bundle_missing
from app.training import classify, read_problems

JOBS: dict[str, dict] = {}
CANCEL_TOKENS: dict[str, CancelToken] = {}
ACTIVE_TASKS: dict[str, asyncio.Task] = {}
ROOT = Path(os.environ.get('JOB_DATA_DIR', '/tmp/ai-jobs'))
QUEUE: asyncio.Queue | None = None


def list_jobs() -> list[dict]:
    rows = sorted(JOBS.values(), key=lambda j: j['createdAt'], reverse=True)
    # 样例再生的 payload 能到几百 MB。列表页只用摘要，完整内容留在单条任务接口。
    return [{k: v for k, v in job.items() if k != 'payload'} | {'resumable': can_resume_job(job)} for job in rows]


def get_job(job_id: str) -> dict | None:
    return JOBS.get(job_id)


def _parse_owner_uid(value: object) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        uid = int(str(value).strip())
        return uid if uid > 0 else None
    except (TypeError, ValueError):
        return None


def _persist_job(job: dict) -> None:
    job_id = str(job.get('id') or '')
    if not re.fullmatch(r'[a-f0-9]{12}', job_id):
        return
    work_root = (ROOT / job_id).resolve()
    if not work_root.is_relative_to(ROOT.resolve()):
        return
    target = work_root / '.job.json'
    temporary = work_root / '.job.json.tmp'
    try:
        temporary.write_text(json.dumps(job, ensure_ascii=False), encoding='utf-8')
        temporary.replace(target)
    except (OSError, TypeError, ValueError):
        temporary.unlink(missing_ok=True)


def _restore_jobs() -> None:
    if not ROOT.is_dir():
        return
    for work_root in ROOT.iterdir():
        if not work_root.is_dir() or not re.fullmatch(r'[a-f0-9]{12}', work_root.name):
            continue
        manifest = work_root / '.job.json'
        try:
            job = json.loads(manifest.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            continue
        if not isinstance(job, dict) or job.get('id') != work_root.name:
            continue
        job.pop('resumeRequested', None)
        job.pop('resumeAttempt', None)
        job.pop('restartRequested', None)
        if job.get('status') in ('queued', 'running', 'importing'):
            job['status'] = 'failed'
            errors = job.get('errors')
            if not isinstance(errors, list):
                errors = []
                job['errors'] = errors
            errors.append('ai-server 重启时任务中断；可从已保存材料继续尝试')
        JOBS[work_root.name] = job
        _persist_job(job)


def can_resume_job(job: dict) -> bool:
    if job.get('skill') != 'pdf_to_problem_packs' or job.get('status') != 'failed':
        return False
    if job.get('pids') or job.get('resumeRequested') or job.get('resumeAttempt'):
        return False
    job_id = str(job.get('id') or '')
    if not re.fullmatch(r'[a-f0-9]{12}', job_id):
        return False
    work_root = (ROOT / job_id).resolve()
    if not work_root.is_relative_to(ROOT.resolve()):
        return False
    return (work_root / 'model_input.md').is_file()


def _cancel_token(job_id: str) -> CancelToken:
    token = CANCEL_TOKENS.get(job_id)
    if token is None:
        token = CancelToken()
        CANCEL_TOKENS[job_id] = token
    return token


def _job_llm(job: dict) -> LlmClient:
    def report_fallback(previous: str, following: str, reason: str) -> None:
        job['logs'].append(f'模型调用失败，降级尝试：{previous} → {following}（{reason}）')

    job_id = str(job.get('id') or '')
    token = _cancel_token(job_id) if job_id else None
    client = LlmClient(job.get('model', ''), on_fallback=report_fallback, cancel_token=token)
    job['primaryModel'] = client.primary_model()
    return client


async def resume_job(job_id: str, model: str = '__keep__') -> dict:
    global QUEUE
    job = get_job(job_id)
    if not job:
        raise LookupError('任务不存在或 ai-server 重启后任务记录已失效')
    if job.get('status') != 'failed':
        raise ValueError('只有失败任务可以继续尝试')
    if job.get('skill') == 'scratch_course_script':
        filename = str(job.get('filename') or '')
        source = (ROOT / job_id / filename).resolve()
        if not filename or not source.is_relative_to(ROOT.resolve()) or not source.is_file():
            raise ValueError('原始材料已不可用，请重新生成')
        if QUEUE is None:
            QUEUE = asyncio.Queue()
            asyncio.create_task(_worker())
        job.pop('cancel', None)
        CANCEL_TOKENS[job_id] = CancelToken()
        job['logs'].append('继续任务：沿用原来的材料，一次写完全部章节')
        job['errors'] = []
        job['status'] = 'queued'
        job['payload'] = None
        await QUEUE.put(job_id)
        _persist_job(job)
        return job
    if job.get('pids'):
        raise ValueError('任务已生成题号，继续导入可能造成重复；请先人工核对题库')
    if not can_resume_job(job):
        raise ValueError('没有找到可复用的解析材料，请使用“重新开始任务”')
    if QUEUE is None:
        QUEUE = asyncio.Queue()
        asyncio.create_task(_worker())

    previous_errors = [str(item) for item in job.get('errors') or [] if str(item).strip()]
    if model != '__keep__':
        job['model'] = model
        job['logs'].append(f'继续尝试：后续 AI 调用使用模型 {model or "系统默认"}')
    job['logs'].append('继续尝试：复用已保存的 model_input.md、模型回复和已完成题型题包')
    if previous_errors:
        job['logs'].append('上次失败原因：' + '；'.join(previous_errors))
    job.pop('cancel', None)
    CANCEL_TOKENS[job_id] = CancelToken()
    job['errors'] = []
    job['status'] = 'queued'
    job['primaryModel'] = LlmClient(job.get('model', '')).primary_model()
    job.pop('progress', None)
    job['resumeRequested'] = True
    job['resumeAttempt'] = True
    await QUEUE.put(job_id)
    _persist_job(job)
    return job


async def restart_job(job_id: str, model: str = '__keep__') -> dict:
    job = get_job(job_id)
    if not job:
        raise LookupError('任务不存在或 ai-server 重启后任务记录已失效')
    if job.get('status') != 'failed':
        raise ValueError('只有失败任务可以重新开始')
    if job.get('pids'):
        raise ValueError('任务已经生成或导入题包，为避免重复入库不能重启；请先人工核对')
    if job.get('restartRequested') or job.get('restartJobId'):
        raise ValueError('该任务已经重新开始，请在任务列表查看新任务')
    if not re.fullmatch(r'[a-f0-9]{12}', job_id):
        raise ValueError('任务编号无效')

    job_root = (ROOT / job_id).resolve()
    root = ROOT.resolve()
    if not job_root.is_relative_to(root):
        raise ValueError('任务材料路径无效')
    filename = Path(str(job.get('filename') or '')).name
    source_path = (job_root / filename).resolve()
    if not filename or not source_path.is_relative_to(job_root) or not source_path.is_file():
        raise FileNotFoundError('原始材料已不可用，请重新上传后开始任务')

    meta = job.get('meta') or {}
    cookie_path = job_root / '.fetch_cookie'
    fetch_cookie = cookie_path.read_text(encoding='utf-8').strip() if cookie_path.is_file() else ''
    job['restartRequested'] = True
    try:
        restarted = await enqueue(
            job['skill'],
            filename,
            source_path.read_bytes(),
            job['kind'],
            source=job.get('source', 'file'),
            url=job.get('url', ''),
            text=job.get('text', ''),
            fetch_cookie=fetch_cookie,
            domain_id=str(meta.get('domainId') or ''),
            doc_id=str(meta.get('docId') or ''),
            owner_uid=meta.get('ownerUid') or '',
            model=job.get('model', '') if model == '__keep__' else model,
            language=str(meta.get('language') or ''),
        )
    except Exception:
        job.pop('restartRequested', None)
        raise
    job['restartJobId'] = restarted['id']
    job.pop('restartRequested', None)
    restarted['retryOf'] = job_id
    _persist_job(job)
    _persist_job(restarted)
    return restarted


async def enqueue(
    skill: str,
    filename: str,
    data: bytes,
    kind: str,
    source: str = 'file',
    url: str = '',
    text: str = '',
    fetch_cookie: str = '',
    domain_id: str = '',
    doc_id: str = '',
    owner_uid: str | int | None = '',
    model: str = '',
    language: str = '',
) -> dict:
    global QUEUE
    if QUEUE is None:
        QUEUE = asyncio.Queue()
        asyncio.create_task(_worker())
    job_id = uuid.uuid4().hex[:12]
    work = ROOT / job_id
    work.mkdir(parents=True, exist_ok=True)
    src = work / (filename or 'input.bin')
    src.write_bytes(data)
    if source == 'url' and (fetch_cookie or '').strip():
        (work / '.fetch_cookie').write_text(fetch_cookie.strip(), encoding='utf-8')
    meta = {}
    if (domain_id or '').strip() and (doc_id or '').strip():
        meta = {'domainId': domain_id.strip(), 'docId': int(doc_id.strip())}
    if language:
        meta['language'] = language
    parsed_owner_uid = _parse_owner_uid(owner_uid)
    if parsed_owner_uid is not None:
        meta['ownerUid'] = parsed_owner_uid
    job = {
        'id': job_id,
        'skill': skill,
        'kind': kind,
        'model': model,
        'primaryModel': LlmClient(model).primary_model(),
        'source': source,
        'url': url if source == 'url' else '',
        'text': text if source == 'text' else '',
        'status': 'queued',
        'filename': src.name,
        'logs': [],
        'errors': [],
        'warnings': [],
        'pids': [],
        'pidsByType': {},
        'meta': meta,
        'payload': None,
        'createdAt': int(time.time()),
    }
    JOBS[job_id] = job
    _persist_job(job)
    await QUEUE.put(job_id)
    return job


def update_outline_lesson(job_id: str, index: int, lesson: dict) -> dict:
    job = get_job(job_id)
    if not job:
        raise LookupError('任务不存在或 ai-server 重启后任务记录已失效')
    if job.get('status') != 'done':
        raise ValueError('课题表还没生成完')
    payload = job.get('payload') if isinstance(job.get('payload'), dict) else {}
    outline = payload.get('outline') if isinstance(payload.get('outline'), dict) else {}
    lessons = outline.get('lessons') if isinstance(outline.get('lessons'), list) else []
    if index < 0 or index >= len(lessons) or not isinstance(lessons[index], dict):
        raise ValueError('没有这一课')
    current = lessons[index]
    current['title'] = str(lesson.get('title') or '').strip()
    current['skill'] = str(lesson.get('skill') or '').strip()
    current['knowledge'] = str(lesson.get('knowledge') or '').strip()
    current['skillCount'] = max(1, min(12, int(lesson.get('skillCount') or 3)))
    current['factChars'] = max(8, min(120, int(lesson.get('factChars') or 40)))
    current.pop('issue', None)
    outline['lessons'] = lessons
    payload['outline'] = outline
    job['payload'] = payload
    _persist_job(job)
    return job


def cancel_job(job_id: str) -> dict:
    job = get_job(job_id)
    if not job:
        raise LookupError('任务不存在或 ai-server 重启后任务记录已失效')
    if job.get('status') not in ('queued', 'running'):
        raise ValueError('只有排队或进行中的任务可以取消')
    job['cancel'] = True
    job['status'] = 'failed'
    job['errors'] = ['任务已取消']
    job['logs'].append('已取消：正在中止当前 AI 模型请求并停止任务')
    _persist_job(job)
    token = CANCEL_TOKENS.get(job_id)
    if token is not None:
        token.cancel()
    task = ACTIVE_TASKS.get(job_id)
    if task is not None and not task.done():
        task.cancel()
    return job


async def _worker():
    while True:
        job_id = await QUEUE.get()
        job = JOBS.get(job_id)
        if not job:
            continue
        if job.get('cancel'):
            job['status'] = 'failed'
            job['errors'] = ['任务已取消']
            _persist_job(job)
            continue
        job['status'] = 'running'
        resume = bool(job.pop('resumeAttempt', False))
        job.pop('resumeRequested', None)
        _persist_job(job)
        CANCEL_TOKENS[job_id] = CancelToken()
        task = asyncio.create_task(_execute_job(job_id, job, resume))
        ACTIVE_TASKS[job_id] = task
        try:
            await task
        except asyncio.CancelledError:
            if not task.cancelled() and not job.get('cancel'):
                task.cancel()
                raise
            job['status'] = 'failed'
            job['errors'] = ['任务已取消']
        except JobCancelledError:
            job['status'] = 'failed'
            job['errors'] = ['任务已取消']
        finally:
            ACTIVE_TASKS.pop(job_id, None)
            CANCEL_TOKENS.pop(job_id, None)
            if job.get('cancel'):
                job['status'] = 'failed'
                job['errors'] = ['任务已取消']
            _persist_job(job)


async def _execute_job(job_id: str, job: dict, resume: bool) -> None:
    for _ in (0,):
        try:
            if job['skill'] == 'scratch_course_script':
                skill = get_skill(job['skill'])
                src = ROOT / job_id / job['filename']
                ctx = SkillContext(job_id, ROOT / job_id, {'kind': job['kind']}, _job_llm(job))
                result = await skill.run(ctx, src)
                job['logs'].extend(result.logs)
                job['warnings'].extend(result.warnings)
                if result.payload:
                    job['payload'] = result.payload
                if result.errors or not result.payload or result.payload.get('partial'):
                    job['status'] = 'failed'
                    job['errors'].extend(result.errors or ['没有生成剧本'])
                    continue
                job['status'] = 'done'
                continue
            if job['skill'] in ('problem_sample_regen', 'scratch_sample_regen'):
                miss = bundle_missing() if job['skill'] == 'problem_sample_regen' else []
                if miss:
                    job['status'] = 'failed'
                    job['errors'].append(f'搬题姬材料缺失: {", ".join(miss[:5])}')
                    continue
                skill = get_skill(job['skill'])
                src = ROOT / job_id / job['filename']
                meta = job.get('meta') or {}
                opts = {
                    'kind': job['kind'],
                    'domain_id': meta.get('domainId', ''),
                    'doc_id': meta.get('docId', ''),
                }
                ctx = SkillContext(job_id, ROOT / job_id, opts, _job_llm(job))
                result = await skill.run(ctx, src)
                job['logs'].extend(result.logs)
                job['warnings'].extend(result.warnings)
                if result.errors:
                    job['status'] = 'failed'
                    job['errors'].extend(result.errors)
                    continue
                if not result.payload:
                    job['status'] = 'failed'
                    job['errors'].append('未生成样例 payload')
                    continue
                if job.get('cancel'):
                    continue
                job['payload'] = result.payload
                if job['skill'] == 'scratch_sample_regen':
                    job['status'] = 'importing'
                    job['logs'].append('正在上传 Scratch 样例并更新评测配置')
                    _persist_job(job)
                    base = os.environ.get('HYDRO_BASE_URL', '').strip()
                    if not base:
                        raise RuntimeError('未配置 HYDRO_BASE_URL，无法自动写入 Scratch 样例')
                    sid = os.environ.get('HYDRO_IMPORT_TOKEN', '').strip()
                    auto_sid = not sid and os.environ.get('HYDRO_AUTO_SID', '1') == '1'
                    if auto_sid:
                        owner_uid = _parse_owner_uid(meta.get('ownerUid'))
                        sid = await asyncio.to_thread(mint_import_sid, owner_uid)
                    if not sid:
                        raise RuntimeError('未配置 Hydro 导入登录凭据，无法自动写入 Scratch 样例')
                    try:
                        applied = await asyncio.to_thread(post_scratch_samples, base, sid, opts['domain_id'], job_id)
                    finally:
                        if auto_sid:
                            try:
                                await asyncio.to_thread(revoke_import_sid, sid)
                            except Exception:
                                job['warnings'].append('自动导入会话清理失败')
                    job['applied'] = True
                    job['appliedUrl'] = applied.get('url', '')
                    job['logs'].append('已更新 Scratch 评测样例和配置')
                job['status'] = 'done'
                continue
            if job['skill'] == 'problem_solution':
                meta = job.get('meta') or {}
                language = str(meta.get('language') or '').strip().lower()
                is_python = language == 'python'
                is_scratch = language == 'scratch'
                if is_python:
                    from app.solution_python_spec import bundle_missing as solution_python_bundle_missing

                    miss = solution_python_bundle_missing()
                elif is_scratch:
                    from app.solution_scratch_spec import bundle_missing as solution_scratch_bundle_missing

                    miss = solution_scratch_bundle_missing()
                else:
                    miss = solution_bundle_missing()
                if miss:
                    job['status'] = 'failed'
                    job['errors'].append(f'题解技能材料缺失: {", ".join(miss[:5])}')
                    continue
                if is_python:
                    from app.skills.python_problem_solution import PythonProblemSolutionSkill
                    skill = PythonProblemSolutionSkill()
                elif is_scratch:
                    from app.skills.scratch_problem_solution import ScratchProblemSolutionSkill
                    skill = ScratchProblemSolutionSkill()
                else:
                    skill = get_skill(job['skill'])
                src = ROOT / job_id / job['filename']
                opts = {
                    'kind': job['kind'],
                    'domain_id': meta.get('domainId', ''),
                    'doc_id': meta.get('docId', ''),
                }
                ctx = SkillContext(job_id, ROOT / job_id, opts, _job_llm(job))
                result = await skill.run(ctx, src)
                job['logs'].extend(result.logs)
                job['warnings'].extend(result.warnings)
                if result.errors:
                    job['status'] = 'failed'
                    job['errors'].extend(result.errors)
                    continue
                if not result.payload:
                    job['status'] = 'failed'
                    job['errors'].append('未生成题解 payload')
                    continue
                job['payload'] = result.payload
                job['status'] = 'done'
                continue
            if job['skill'] == 'pdf_to_problem_packs':
                meta = job.get('meta') or {}
                language = str(meta.get('language') or '').strip().lower()
                if language == 'python':
                    from app.ojimport_python_spec import bundle_missing as python_ojimport_bundle_missing

                    miss = python_ojimport_bundle_missing()
                else:
                    miss = bundle_missing()
                    if job['kind'] == 'theory':
                        from app.ojimport_python_spec import bundle_missing as python_ojimport_bundle_missing

                        miss.extend(python_ojimport_bundle_missing())
                if miss:
                    job['status'] = 'failed'
                    job['errors'].append(f'搬题姬材料缺失: {", ".join(miss)}')
                    continue
            skill = get_skill(job['skill'])
            src = ROOT / job_id / job['filename']
            cookie_file = ROOT / job_id / '.fetch_cookie'
            task_cookie = ''
            if cookie_file.is_file():
                task_cookie = cookie_file.read_text(encoding='utf-8').strip()
            opts = {
                'kind': job['kind'],
                'language': (job.get('meta') or {}).get('language', ''),
                'source': job.get('source', 'file'),
                'url': url if (url := job.get('url')) else '',
                'text': text if (text := job.get('text')) else '',
                'fetch_cookie': task_cookie,
                'model': job.get('model', ''),
                'resume': resume,
            }
            if opts['source'] == 'url' and not opts['url'] and src.is_file():
                opts['url'] = src.read_text(encoding='utf-8').strip()
            if opts['source'] == 'text' and not opts['text'] and src.is_file():
                opts['text'] = src.read_text(encoding='utf-8')
            def report_progress(stage: str, completed: int | None = None, total: int | None = None) -> None:
                progress = {'stage': stage}
                if completed is not None and total is not None:
                    progress.update(completed=completed, total=total)
                job['progress'] = progress
                _persist_job(job)

            ctx = SkillContext(job_id, ROOT / job_id, opts, _job_llm(job), report_progress)
            result = await skill.run(ctx, src)
            source_tag = exam_period_tag = python_level_tag = None
            if job['skill'] in ('pdf_to_problem_packs', 'python_work_import', 'python_turtle_import', 'scratch_work_import', 'scratch_program_import'):
                from app.exam_source import (
                    detect_exam_period_tag, detect_exam_source_tag, detect_python_level_tag,
                    tag_problem_yaml, tag_teaching_payload,
                )

                extracted_path = ROOT / job_id / 'extracted.md'
                source_text = extracted_path.read_text(encoding='utf-8', errors='replace') if extracted_path.is_file() else opts['text']
                source_tag = detect_exam_source_tag(src.name, source_text)
                exam_period_tag = detect_exam_period_tag(src.name, source_text)
                source_language = str(opts.get('language') or '').strip().lower()
                if not source_language and job['skill'] in ('python_work_import', 'python_turtle_import'):
                    source_language = 'python'
                if (not source_language and source_tag in ('CIE', 'GESP')
                        and re.search(r'python\s*[一二三四五六七八1-8]\s*级',
                                      f'{src.name}\n{source_text[:6000]}', re.I)):
                    source_language = 'python'
                python_level_tag = detect_python_level_tag(
                    src.name, source_text, source_tag, source_language,
                )
                if source_tag or exam_period_tag or python_level_tag:
                    tag_teaching_payload(result.payload, source_tag, exam_period_tag, python_level_tag)
                    untagged = [work_dir.name for work_dir in result.work_dirs
                                if not tag_problem_yaml(
                                    work_dir / 'problem.yaml', source_tag, exam_period_tag, python_level_tag,
                                )]
                    if untagged:
                        labels = '、'.join(item for item in (source_tag, exam_period_tag, python_level_tag) if item)
                        result.warnings.append(
                            f'试卷标签已识别为 {labels}，但这些题包未能写入标签：{", ".join(untagged)}',
                        )
                    labels = '、'.join(item for item in (source_tag, exam_period_tag, python_level_tag) if item)
                    result.logs.append(f'试卷标签识别：已添加 {labels} 标签')
            job['logs'].extend(result.logs)
            job['warnings'].extend(result.warnings)
            job['warnings'].extend(line.removeprefix('截图识别提示：') for line in result.logs if line.startswith('截图识别提示：'))
            if result.payload:
                job['payload'] = result.payload
                job['pidsByType'] = result.payload.get('pidsByType') or {}
            if job['skill'] in ('python_work_import', 'python_turtle_import', 'scratch_work_import', 'scratch_program_import'):
                job['payload'] = result.payload
                job['errors'].extend(result.errors)
                job['status'] = 'done' if result.payload and not result.errors else 'failed'
                continue
            if result.errors and not result.work_dirs:
                job['status'] = 'failed'
                job['errors'].extend(result.errors)
                continue
            job['errors'].extend(result.errors)
            if not result.work_dirs:
                if (job.get('payload') or {}).get('kind') == 'mixed_exam':
                    job['status'] = 'done'
                    continue
                job['status'] = 'failed'
                job['errors'].append('没有生成题包')
                continue
            job['status'] = 'importing'
            report_progress('清理题面与本地化配图')
            from app.statement_cleanup import polish_work_dirs

            await asyncio.to_thread(polish_work_dirs, result.work_dirs, job['logs'], job['warnings'])
            report_progress('打包题目')
            zpath = ROOT / job_id / 'packs.zip'
            job['logs'].append('step08: 打包题包 zip')
            pids = await asyncio.to_thread(make_zip, result.work_dirs, zpath)
            job['pids'] = pids
            _persist_job(job)
            base = os.environ.get('HYDRO_BASE_URL', '')
            sid = os.environ.get('HYDRO_IMPORT_TOKEN', '').strip()
            owner_uid = _parse_owner_uid((job.get('meta') or {}).get('ownerUid'))
            auto_sid = False
            if base and not sid and os.environ.get('HYDRO_AUTO_SID', '1') == '1':
                try:
                    effective_uid = resolve_import_uid(owner_uid)
                    sid = mint_import_sid(effective_uid)
                    auto_sid = True
                    job['logs'].append(f'已自动签发本机导入 sid（uid {effective_uid}，6 小时）')
                except Exception as e:
                    job['errors'].append(f'自动 sid 失败: {e}')
            imported = False
            if base and sid:
                try:
                    report_progress('写入题库')
                    code = await asyncio.to_thread(post_zip, base, sid, zpath)
                    job['logs'].append(f'导入接口返回 {code}')
                    if code not in (200, 302):
                        job['status'] = 'failed'
                        job['errors'].append(f'导入失败 HTTP {code}')
                        continue
                    expected_pids = list(dict.fromkeys(pids))
                    found_count = 0
                    for attempt in range(150):
                        imported_docs = await asyncio.to_thread(read_problems, expected_pids, [])
                        found_count = sum(f'pid:{pid}' in imported_docs for pid in expected_pids)
                        report_progress('等待题目写入题库', found_count, len(expected_pids))
                        if found_count == len(expected_pids):
                            break
                        if attempt < 149:
                            await asyncio.sleep(2)
                    if found_count != len(expected_pids):
                        missing_pids = [pid for pid in expected_pids if f'pid:{pid}' not in imported_docs]
                        job['status'] = 'failed'
                        job['errors'].append(
                            f'Hydro 已接受导入请求，但等待 5 分钟后仍有题目未写入题库：{", ".join(missing_pids)}',
                        )
                        continue
                    imported = True
                    auto_solutions = (job.get('payload') or {}).get('autoSolutions') or {}
                    if isinstance(auto_solutions, dict) and auto_solutions:
                        from app.hydro_problem import add_pinned_solution

                        domain_id = os.environ.get('HYDRO_IMPORT_DOMAIN', 'system').strip() or 'system'
                        report_progress('写入置顶题解')
                        written = 0
                        for pid, entry in auto_solutions.items():
                            if not isinstance(entry, dict):
                                continue
                            content = str(entry.get('content') or '').strip()
                            doc_info = imported_docs.get(f'pid:{pid}')
                            doc_id = doc_info.get('docId') if isinstance(doc_info, dict) else None
                            if not content or not doc_id:
                                continue
                            try:
                                psid, created = await asyncio.to_thread(
                                    add_pinned_solution, domain_id, int(doc_id), content, owner_uid,
                                )
                            except Exception as exc:
                                job['warnings'].append(f'题目 {pid} 置顶题解写入失败：{exc}')
                            else:
                                if created:
                                    written += 1
                                    job['logs'].append(f'已为 {pid} (#{doc_id}) 写入并置顶规范题解（{psid}）')
                                else:
                                    job['logs'].append(f'题目 {pid} (#{doc_id}) 已有置顶题解，跳过重复写入')
                        if written:
                            job['logs'].append(f'自动题解入库完成：共写入并置顶 {written} 篇')
                finally:
                    if auto_sid:
                        revoke_import_sid(sid)
            elif not base:
                job['logs'].append('未配置 HYDRO_BASE_URL，只生成了题包')
            elif not sid:
                job['logs'].append('未拿到导入 sid，只生成了题包（未写入题库）')
                job['status'] = 'failed'
                continue
            else:
                job['logs'].append('未配置 HYDRO_IMPORT_TOKEN 且自动 sid 未启用，只生成了题包')
            if imported and pids:
                report_progress('整理入库结果')
                exam_context = None
                if source_tag and python_level_tag and exam_period_tag:
                    exam_context = {
                        'source_tag': source_tag,
                        'python_level_tag': python_level_tag,
                        'exam_period_tag': exam_period_tag,
                    }
                if (job.get('payload') or {}).get('kind') == 'mixed_exam':
                    pids_by_type = job.get('pidsByType') or {}
                    python_exam_pids = list(dict.fromkeys(
                        pids_by_type.get('theory', []) + pids_by_type.get('python_programming', [])
                    ))
                    cpp_pids = pids_by_type.get('cpp_programming', [])
                    if not python_exam_pids and not cpp_pids:
                        job['logs'].append('混合试卷中的 Python 编程题保留在题库，等待教师选择训练课程')
                    else:
                        job['logs'].append('step12: 归类理论卷与编程题训练课程')
                        try:
                            if python_exam_pids:
                                for line in classify(python_exam_pids, exam_context=exam_context):
                                    job['logs'].append(line)
                            if cpp_pids:
                                for line in classify(cpp_pids):
                                    job['logs'].append(line)
                        except Exception as e:
                            job['errors'].append(f'step12 归类失败: {e}')
                    if pids_by_type.get('python_programming'):
                        job['logs'].append('Python 编程题已导入题库，按 CIE/GESP 与级别年月标签归入综合训练课程')
                elif (job.get('meta') or {}).get('language') == 'python':
                    job['logs'].append('step12: 按 CIE/GESP 与 Python 考级标签归入训练课程')
                    try:
                        for line in classify(pids, exam_context=exam_context):
                            job['logs'].append(line)
                    except Exception as e:
                        job['errors'].append(f'Python 训练课程归类失败: {e}')
                else:
                    job['logs'].append('step12: 归类训练课程')
                    try:
                        for line in classify(pids, exam_context=exam_context):
                            job['logs'].append(line)
                    except Exception as e:
                        job['errors'].append(f'step12 归类失败: {e}')
            job['status'] = 'done' if imported or not base else 'failed'
        except (asyncio.CancelledError, JobCancelledError):
            raise
        except Exception as e:
            if job.get('cancel'):
                raise JobCancelledError('任务已取消') from e
            job['status'] = 'failed'
            job['errors'].append(str(e))


_restore_jobs()


def digest_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
