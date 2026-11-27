"""任务级取消令牌与可中断的 urllib HTTP 请求封装。"""
from __future__ import annotations

import http.client
import socket
import threading
import urllib.request
from collections.abc import Callable


class JobCancelledError(RuntimeError):
    """任务被用户主动取消时抛出，避免触发降级重试。"""


class CancelToken:
    """线程安全的任务取消令牌：支持立即中断阻塞中的底层 socket。"""

    def __init__(self) -> None:
        self._event = threading.Event()
        self._lock = threading.Lock()
        self._closers: list[Callable[[], None]] = []

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    def raise_if_cancelled(self) -> None:
        if self._event.is_set():
            raise JobCancelledError('任务已取消')

    def register_closer(self, closer: Callable[[], None]) -> Callable[[], None]:
        with self._lock:
            if self._event.is_set():
                should_call = True
            else:
                self._closers.append(closer)
                should_call = False
        if should_call:
            try:
                closer()
            except Exception:
                pass
            return lambda: None

        def unregister() -> None:
            with self._lock:
                try:
                    self._closers.remove(closer)
                except ValueError:
                    pass

        return unregister

    def cancel(self) -> None:
        with self._lock:
            self._event.set()
            closers = list(self._closers)
            self._closers.clear()
        for closer in closers:
            try:
                closer()
            except Exception:
                pass


def _abort_connection(conn: http.client.HTTPConnection) -> None:
    sock = getattr(conn, 'sock', None)
    if sock is not None:
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            sock.close()
        except OSError:
            pass
    try:
        conn.close()
    except Exception:
        pass


class _CancellableResponse:
    """包装 urllib 响应对象，确保流式读取时取消立即生效并清理注册句柄。"""

    def __init__(self, response, cancel_token: CancelToken, unregisters: list[Callable[[], None]]) -> None:
        self._response = response
        self._cancel_token = cancel_token
        self._unregisters = unregisters
        self._closed = False

    def _cleanup(self) -> None:
        if self._closed:
            return
        self._closed = True
        for unregister in self._unregisters:
            try:
                unregister()
            except Exception:
                pass
        self._unregisters.clear()

    def read(self, *args, **kwargs):
        self._cancel_token.raise_if_cancelled()
        try:
            data = self._response.read(*args, **kwargs)
        except Exception as exc:
            if self._cancel_token.cancelled:
                raise JobCancelledError('任务已取消') from exc
            raise
        self._cancel_token.raise_if_cancelled()
        return data

    def readline(self, *args, **kwargs):
        self._cancel_token.raise_if_cancelled()
        try:
            line = self._response.readline(*args, **kwargs)
        except Exception as exc:
            if self._cancel_token.cancelled:
                raise JobCancelledError('任务已取消') from exc
            raise
        self._cancel_token.raise_if_cancelled()
        return line

    def __iter__(self):
        while True:
            line = self.readline()
            if not line:
                break
            yield line

    def close(self) -> None:
        self._cleanup()
        try:
            self._response.close()
        except Exception:
            pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.close()
        return False

    def __getattr__(self, name: str):
        return getattr(self._response, name)


def open_cancellable(
    request: urllib.request.Request,
    timeout: int | float | None = None,
    cancel_token: CancelToken | None = None,
):
    """带取消支持的 urllib.request.urlopen。未传 cancel_token 时退化为标准 urlopen。"""
    if cancel_token is None:
        return urllib.request.urlopen(request, timeout=timeout)

    cancel_token.raise_if_cancelled()
    unregisters: list[Callable[[], None]] = []

    def _make_http_conn(*args, **kwargs):
        class _CancellableHTTPConnection(http.client.HTTPConnection):
            def connect(self):
                unregisters.append(cancel_token.register_closer(lambda: _abort_connection(self)))
                cancel_token.raise_if_cancelled()
                super().connect()
                if cancel_token.cancelled:
                    _abort_connection(self)
                    raise JobCancelledError('任务已取消')

        return _CancellableHTTPConnection(*args, **kwargs)

    def _make_https_conn(*args, **kwargs):
        class _CancellableHTTPSConnection(http.client.HTTPSConnection):
            def connect(self):
                unregisters.append(cancel_token.register_closer(lambda: _abort_connection(self)))
                cancel_token.raise_if_cancelled()
                super().connect()
                if cancel_token.cancelled:
                    _abort_connection(self)
                    raise JobCancelledError('任务已取消')

        return _CancellableHTTPSConnection(*args, **kwargs)

    class _CancellableHTTPHandler(urllib.request.HTTPHandler):
        def http_open(self, req):
            return self.do_open(_make_http_conn, req)

    class _CancellableHTTPSHandler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(
                _make_https_conn,
                req,
                context=self._context,
                check_hostname=self._check_hostname,
            )

    opener = urllib.request.build_opener(_CancellableHTTPHandler(), _CancellableHTTPSHandler())
    try:
        response = opener.open(request, timeout=timeout)
    except JobCancelledError:
        for unregister in unregisters:
            unregister()
        raise
    except Exception as exc:
        for unregister in unregisters:
            unregister()
        if cancel_token.cancelled:
            raise JobCancelledError('任务已取消') from exc
        raise

    if cancel_token.cancelled:
        try:
            response.close()
        except Exception:
            pass
        for unregister in unregisters:
            unregister()
        raise JobCancelledError('任务已取消')

    unregisters.append(cancel_token.register_closer(response.close))
    return _CancellableResponse(response, cancel_token, unregisters)
