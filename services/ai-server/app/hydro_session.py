"""青石导入 sid：容器内连 oj-mongo；本机开发可走 docker exec。"""
import os
import secrets
import subprocess
from datetime import datetime, timedelta, timezone


def _mongo_uri() -> str:
    return (os.environ.get('HYDRO_MONGO_URI') or '').strip()


def _default_import_uid() -> int:
    raw = (os.environ.get('HYDRO_IMPORT_UID') or '3').strip()
    try:
        uid = int(raw)
        return uid if uid > 0 else 3
    except ValueError:
        return 3


def resolve_import_uid(uid: int | str | None = None) -> int:
    if uid is not None and not isinstance(uid, bool):
        try:
            parsed = int(str(uid).strip())
            if parsed > 0:
                return parsed
        except (TypeError, ValueError):
            pass
    return _default_import_uid()


def _mint_via_pymongo(uid: int | None = None) -> str:
    from pymongo import MongoClient

    uri = _mongo_uri()
    if not uri:
        raise RuntimeError('未配置 HYDRO_MONGO_URI')
    effective_uid = resolve_import_uid(uid)
    sid = 'v' + secrets.token_hex(8)
    now = datetime.now(timezone.utc)
    doc = {
        '_id': sid,
        'tokenType': 0,
        'uid': effective_uid,
        'scope': '-1',
        'createAt': now,
        'updateAt': now,
        'expireAt': now + timedelta(hours=6),
    }
    client = MongoClient(uri, serverSelectionTimeoutMS=8000)
    client['hydro']['token'].insert_one(doc)
    client.close()
    return sid


def _mongosh_docker(js: str) -> str:
    return subprocess.check_output(
        ['docker', 'exec', 'oj-mongo', 'mongosh', 'hydro', '--quiet', '--eval', js],
        text=True,
        stderr=subprocess.STDOUT,
    )


def mint_import_sid(uid: int | str | None = None) -> str:
    effective_uid = resolve_import_uid(uid)
    if _mongo_uri():
        return _mint_via_pymongo(effective_uid)
    out = _mongosh_docker(
        'const id="v"+Date.now().toString(36);'
        f'db.token.insertOne({{_id:id, tokenType:0, uid:{effective_uid}, scope:"-1",'
        'createAt:new Date(), updateAt:new Date(),'
        'expireAt:new Date(Date.now()+6*3600*1000)});'
        'print(id)'
    )
    sid = [line.strip() for line in out.splitlines() if line.strip()][-1]
    if not sid.startswith('v'):
        raise RuntimeError('无法创建导入 sid（oj-mongo 未就绪？）')
    return sid


def revoke_import_sid(sid: str) -> None:
    if not sid or not sid.startswith('v'):
        return
    if _mongo_uri():
        from pymongo import MongoClient

        client = MongoClient(_mongo_uri(), serverSelectionTimeoutMS=8000)
        client['hydro']['token'].delete_one({'_id': sid})
        client.close()
        return
    _mongosh_docker(f'db.token.deleteOne({{_id:"{sid}"}})')
