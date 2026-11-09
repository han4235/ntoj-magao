"""内存队列。进程重启后任务丢失，阶段 A 够用。"""
import asyncio
import hashlib
import os
import time
import uuid
from pathlib import Path

from app.hydro_import import make_zip, post_zip
from app.hydro_session import mint_import_sid, revoke_import_sid
from app.llm import LlmClient
from app.ojimport_spec import bundle_missing
from app.skills.base import SkillContext
from app.skills.registry import get_skill
from app.solution_spec import bundle_missing as solution_bundle_missing
from app.training import classify

JOBS: dict[str, dict] = {}
ROOT = Path(os.environ.get('JOB_DATA_DIR', '/tmp/ai-jobs'))
QUEUE: asyncio.Queue | None = None


def list_jobs() -> list[dict]:
    return sorted(JOBS.values(), key=lambda j: j['createdAt'], reverse=True)


def get_job(job_id: str) -> dict | None:
    return JOBS.get(job_id)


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
    job = {
        'id': job_id,
        'skill': skill,
        'kind': kind,
        'model': model,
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
    await QUEUE.put(job_id)
    return job


async def _worker():
    while True:
        job_id = await QUEUE.get()
        job = JOBS.get(job_id)
        if not job:
            continue
        job['status'] = 'running'
        try:
            if job['skill'] == 'scratch_course_script':
                skill = get_skill(job['skill'])
                src = ROOT / job_id / job['filename']
                ctx = SkillContext(job_id, ROOT / job_id, {'kind': job['kind']}, LlmClient(job.get('model', '')))
                result = await skill.run(ctx, src)
                job['logs'].extend(result.logs)
                job['warnings'].extend(result.warnings)
                if result.errors or not result.payload:
                    job['status'] = 'failed'
                    job['errors'].extend(result.errors or ['没有生成剧本'])
                    continue
                job['payload'] = result.payload
                job['status'] = 'done'
                continue
            if job['skill'] == 'problem_sample_regen':
                miss = bundle_missing()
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
                ctx = SkillContext(job_id, ROOT / job_id, opts, LlmClient(job.get('model', '')))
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
                job['payload'] = result.payload
                job['status'] = 'done'
                continue
            if job['skill'] == 'problem_solution':
                meta = job.get('meta') or {}
                language = str(meta.get('language') or '').strip().lower()
                is_python = language == 'python'
                if is_python:
                    from app.solution_python_spec import bundle_missing as solution_python_bundle_missing

                    miss = solution_python_bundle_missing()
                else:
                    miss = solution_bundle_missing()
                if miss:
                    job['status'] = 'failed'
                    job['errors'].append(f'题解技能材料缺失: {", ".join(miss[:5])}')
                    continue
                if is_python:
                    from app.skills.python_problem_solution import PythonProblemSolutionSkill
                    skill = PythonProblemSolutionSkill()
                else:
                    skill = get_skill(job['skill'])
                src = ROOT / job_id / job['filename']
                opts = {
                    'kind': job['kind'],
                    'domain_id': meta.get('domainId', ''),
                    'doc_id': meta.get('docId', ''),
                }
                ctx = SkillContext(job_id, ROOT / job_id, opts, LlmClient(job.get('model', '')))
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
            }
            if opts['source'] == 'url' and not opts['url'] and src.is_file():
                opts['url'] = src.read_text(encoding='utf-8').strip()
            if opts['source'] == 'text' and not opts['text'] and src.is_file():
                opts['text'] = src.read_text(encoding='utf-8')
            ctx = SkillContext(job_id, ROOT / job_id, opts, LlmClient(job.get('model', '')))
            result = await skill.run(ctx, src)
            job['logs'].extend(result.logs)
            job['warnings'].extend(result.warnings)
            job['warnings'].extend(line.removeprefix('截图识别提示：') for line in result.logs if line.startswith('截图识别提示：'))
            if result.payload:
                job['payload'] = result.payload
                job['pidsByType'] = result.payload.get('pidsByType') or {}
            if job['skill'] in ('python_work_import', 'python_turtle_import', 'scratch_work_import'):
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
            zpath = ROOT / job_id / 'packs.zip'
            job['logs'].append('step08: 打包题包 zip')
            pids = make_zip(result.work_dirs, zpath)
            job['pids'] = pids
            base = os.environ.get('HYDRO_BASE_URL', '')
            sid = os.environ.get('HYDRO_IMPORT_TOKEN', '').strip()
            auto_sid = False
            if base and not sid and os.environ.get('HYDRO_AUTO_SID', '1') == '1':
                try:
                    sid = mint_import_sid()
                    auto_sid = True
                    job['logs'].append('已自动签发本机导入 sid（uid 3，6 小时）')
                except Exception as e:
                    job['errors'].append(f'自动 sid 失败: {e}')
            imported = False
            if base and sid:
                try:
                    code = post_zip(base, sid, zpath)
                    job['logs'].append(f'导入接口返回 {code}')
                    if code not in (200, 302):
                        job['status'] = 'failed'
                        job['errors'].append(f'导入失败 HTTP {code}')
                        continue
                    imported = True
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
                if (job.get('payload') or {}).get('kind') == 'mixed_exam':
                    pids_by_type = job.get('pidsByType') or {}
                    classify_pids = list(dict.fromkeys(
                        pids_by_type.get('theory', []) + pids_by_type.get('cpp_programming', [])
                    ))
                    if not classify_pids:
                        job['logs'].append('混合试卷中的 Python 编程题保留在题库，等待教师选择训练课程')
                    else:
                        job['logs'].append('step12: 归类理论卷与 C++ 编程题训练课程')
                        try:
                            for line in classify(classify_pids):
                                job['logs'].append(line)
                        except Exception as e:
                            job['errors'].append(f'step12 归类失败: {e}')
                    if pids_by_type.get('python_programming'):
                        job['logs'].append('Python 编程题已导入题库，等待教师选择 Python 编程训练课程')
                elif (job.get('meta') or {}).get('language') == 'python':
                    job['logs'].append('Python 题包已导入；跳过 C++ 搬题姬的训练课程自动归类')
                else:
                    job['logs'].append('step12: 归类训练课程')
                    try:
                        for line in classify(pids):
                            job['logs'].append(line)
                    except Exception as e:
                        job['errors'].append(f'step12 归类失败: {e}')
            job['status'] = 'done' if imported or not base else 'failed'
        except Exception as e:
            job['status'] = 'failed'
            job['errors'].append(str(e))


def digest_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
