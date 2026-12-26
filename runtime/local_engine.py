#!/usr/bin/env python3
"""Optional loopback-only local desktop execution engine for NEURA.

Security design:
- Binds STRICTLY to 127.0.0.1 (non-loopback hosts are rejected).
- Authenticates every request with a per-session random X-Neura-Token verified
  via hmac.compare_digest.
- Enforces per-token sliding-window rate limiting (HTTP 429).
- Executes ONLY an explicit allowlist of typed desktop actions and benign apps.
- Never executes shell commands (no shell=True, no os.system).
- Processes actions through a FIFO queue with timeouts, /cancel, and latched
  /emergency-stop cancellation.
"""

from __future__ import annotations

import argparse
import base64
import collections
import hmac
import io
import json
import platform
import secrets
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Deque, Dict, FrozenSet, List, Optional, Tuple

try:
    import pyautogui  # type: ignore[import-not-found]
except Exception:  # pragma: no cover - optional runtime dependency
    pyautogui = None

PYAUTOGUI_AVAILABLE: bool = pyautogui is not None

LOOPBACK_HOST = "127.0.0.1"
TOKEN_HEADER = "X-Neura-Token"

ALLOWED_ACTIONS: FrozenSet[str] = frozenset(
    {
        "move_mouse",
        "click",
        "double_click",
        "scroll",
        "type_text",
        "press_shortcut",
        "open_app",
        "capture_screenshot",
        "window_info",
    }
)

ALLOWED_APPS: FrozenSet[str] = frozenset(
    {
        "Calculator",
        "TextEdit",
        "Notes",
        "Notepad",
        "Brave Browser",
        "Google Chrome",
        "Safari",
        "Finder",
        "Visual Studio Code",
        "Spotify",
        "Calendar",
        "Preview",
    }
)

ALLOWED_BUTTONS: FrozenSet[str] = frozenset({"left", "right", "middle"})

ALLOWED_SHORTCUT_KEYS: FrozenSet[str] = frozenset(
    {
        *[chr(c) for c in range(ord("a"), ord("z") + 1)],
        *[str(d) for d in range(10)],
        "command",
        "cmd",
        "ctrl",
        "control",
        "alt",
        "option",
        "shift",
        "enter",
        "return",
        "tab",
        "esc",
        "escape",
        "space",
        "backspace",
        "delete",
        "up",
        "down",
        "left",
        "right",
        "home",
        "end",
        "pageup",
        "pagedown",
        *[f"f{n}" for n in range(1, 13)],
    }
)

MAX_BODY_BYTES = 64 * 1024
MAX_TEXT_LENGTH = 2000
MAX_COORD = 20000


class ValidationError(ValueError):
    """Raised when a client request payload violates the strict action schema."""


class SlidingWindowRateLimiter:
    """Thread-safe per-token sliding-window rate limiter."""

    def __init__(self, max_requests: int = 30, window_seconds: float = 10.0) -> None:
        if max_requests < 1:
            raise ValueError("max_requests must be >= 1")
        if window_seconds <= 0:
            raise ValueError("window_seconds must be > 0")
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = {}

    def allow(self, key: str) -> Tuple[bool, float]:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            bucket = self._buckets.setdefault(key, collections.deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                retry_after = max(0.01, self.window_seconds - (now - bucket[0]))
                return False, retry_after
            bucket.append(now)
            return True, 0.0


@dataclass
class QueuedAction:
    action_id: str
    action: str
    params: Dict[str, Any]
    timeout_seconds: float
    created_at: float = field(default_factory=time.monotonic)
    done_event: threading.Event = field(default_factory=threading.Event)
    cancelled: threading.Event = field(default_factory=threading.Event)
    cancel_reason: Optional[str] = None
    result: Optional[Dict[str, Any]] = None


def _require_number(
    params: Dict[str, Any],
    key: str,
    *,
    required: bool = True,
    min_value: float = 0.0,
    max_value: float = float(MAX_COORD),
) -> Optional[float]:
    if key not in params or params[key] is None:
        if required:
            raise ValidationError(f"Missing required numeric field '{key}'.")
        return None
    val = params[key]
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        raise ValidationError(f"Field '{key}' must be a number.")
    fval = float(val)
    if fval < min_value or fval > max_value:
        raise ValidationError(f"Field '{key}' must be between {min_value} and {max_value}.")
    return fval


def validate_action_payload(payload: Any) -> Tuple[str, Dict[str, Any], Optional[float]]:
    """Validate and normalize an incoming /action payload against the allowlist."""
    if not isinstance(payload, dict):
        raise ValidationError("Request body must be a JSON object.")

    action = payload.get("action")
    if not isinstance(action, str) or action not in ALLOWED_ACTIONS:
        raise ValidationError(f"Action '{action}' is not in the explicit allowlist.")

    raw_params = payload.get("params", {})
    if raw_params is None:
        raw_params = {}
    if not isinstance(raw_params, dict):
        raise ValidationError("'params' must be a JSON object.")

    timeout_val = _require_number(
        payload,
        "timeout_seconds",
        required=False,
        min_value=0.05,
        max_value=30.0,
    )

    normalized: Dict[str, Any] = {}

    if action == "move_mouse":
        normalized["x"] = int(round(_require_number(raw_params, "x", required=True) or 0))
        normalized["y"] = int(round(_require_number(raw_params, "y", required=True) or 0))
        duration = _require_number(
            raw_params, "duration", required=False, min_value=0.0, max_value=5.0
        )
        normalized["duration"] = duration if duration is not None else 0.0

    elif action in ("click", "double_click"):
        x = _require_number(raw_params, "x", required=False)
        y = _require_number(raw_params, "y", required=False)
        if (x is None) != (y is None):
            raise ValidationError("Provide both 'x' and 'y', or neither.")
        if x is not None and y is not None:
            normalized["x"] = int(round(x))
            normalized["y"] = int(round(y))
        button = raw_params.get("button", "left")
        if not isinstance(button, str) or button not in ALLOWED_BUTTONS:
            raise ValidationError("Field 'button' must be 'left', 'right', or 'middle'.")
        normalized["button"] = button

    elif action == "scroll":
        if "clicks" in raw_params and raw_params["clicks"] is not None:
            clicks = _require_number(
                raw_params, "clicks", required=True, min_value=-1000.0, max_value=1000.0
            )
            normalized["clicks"] = int(round(clicks or 0))
            normalized["direction"] = "up" if normalized["clicks"] >= 0 else "down"
        else:
            direction = raw_params.get("direction")
            if direction not in ("up", "down"):
                raise ValidationError("Scroll requires 'clicks' or 'direction' ('up'|'down').")
            amount = _require_number(
                raw_params, "amount", required=False, min_value=1.0, max_value=1000.0
            )
            magnitude = int(round(amount)) if amount is not None else 3
            normalized["direction"] = direction
            normalized["clicks"] = magnitude if direction == "up" else -magnitude

    elif action == "type_text":
        text = raw_params.get("text")
        if not isinstance(text, str) or len(text) == 0:
            raise ValidationError("Field 'text' must be a non-empty string.")
        if len(text) > MAX_TEXT_LENGTH:
            raise ValidationError(f"Field 'text' exceeds max length ({MAX_TEXT_LENGTH}).")
        interval = _require_number(
            raw_params, "interval", required=False, min_value=0.0, max_value=1.0
        )
        normalized["text"] = text
        normalized["interval"] = interval if interval is not None else 0.0

    elif action == "press_shortcut":
        keys = raw_params.get("keys")
        if not isinstance(keys, list) or not (1 <= len(keys) <= 4):
            raise ValidationError("Field 'keys' must be a list of 1 to 4 key names.")
        clean_keys: List[str] = []
        for k in keys:
            if not isinstance(k, str):
                raise ValidationError("Every shortcut key must be a string.")
            lowered = k.strip().lower()
            if lowered not in ALLOWED_SHORTCUT_KEYS:
                raise ValidationError(f"Key '{k}' is not in the allowlisted key set.")
            clean_keys.append(lowered)
        normalized["keys"] = clean_keys

    elif action == "open_app":
        app = raw_params.get("app")
        if not isinstance(app, str) or app not in ALLOWED_APPS:
            raise ValidationError(
                f"App '{app}' is not in the allowlisted benign apps: {sorted(ALLOWED_APPS)}."
            )
        normalized["app"] = app

    elif action == "capture_screenshot":
        region = raw_params.get("region")
        if region is not None:
            if not isinstance(region, list) or len(region) != 4:
                raise ValidationError("Field 'region' must be a 4-element list [x, y, w, h].")
            vals: List[int] = []
            for idx, item in enumerate(region):
                if isinstance(item, bool) or not isinstance(item, (int, float)):
                    raise ValidationError("Region values must be numbers.")
                iv = int(round(item))
                if idx < 2 and (iv < 0 or iv > MAX_COORD):
                    raise ValidationError("Region origin out of bounds.")
                if idx >= 2 and (iv <= 0 or iv > MAX_COORD):
                    raise ValidationError("Region dimensions must be positive.")
                vals.append(iv)
            normalized["region"] = vals

    elif action == "window_info":
        pass

    return action, normalized, timeout_val


class LocalDesktopEngine:
    """Loopback-only action runtime with FIFO queue, rate limiting, and emergency stop."""

    def __init__(
        self,
        *,
        host: str = LOOPBACK_HOST,
        port: int = 0,
        token: Optional[str] = None,
        dry_run: bool = True,
        rate_limit_max: int = 30,
        rate_limit_window: float = 10.0,
        default_timeout: float = 5.0,
        step_hook: Optional[Callable[[QueuedAction], None]] = None,
    ) -> None:
        if host != LOOPBACK_HOST:
            raise ValueError(f"Refusing to bind to non-loopback host '{host}'. Must be '{LOOPBACK_HOST}'.")

        self.host = host
        self.token = token if token is not None else secrets.token_hex(32)
        if not self.token:
            raise ValueError("Session token must be non-empty.")

        self.dry_run = dry_run
        self.default_timeout = default_timeout
        self.rate_limiter = SlidingWindowRateLimiter(
            max_requests=rate_limit_max,
            window_seconds=rate_limit_window,
        )
        self._step_hook = step_hook

        self._cond = threading.Condition()
        self._queue: Deque[QueuedAction] = collections.deque()
        self._active: Optional[QueuedAction] = None
        self._emergency_stop = False
        self._shutdown = False

        self._worker = threading.Thread(
            target=self._worker_loop,
            name="neura-local-engine-worker",
            daemon=True,
        )
        self._worker.start()

        self._server = self._create_server(port)
        self._server_thread: Optional[threading.Thread] = None

    @property
    def port(self) -> int:
        return int(self._server.server_address[1])

    @property
    def url(self) -> str:
        return f"http://{self.host}:{self.port}"

    @property
    def emergency_stop_active(self) -> bool:
        with self._cond:
            return self._emergency_stop

    @property
    def queue_depth(self) -> int:
        with self._cond:
            return len(self._queue) + (1 if self._active is not None else 0)

    def verify_token(self, presented: Optional[str]) -> bool:
        if not presented:
            return False
        return hmac.compare_digest(presented, self.token)

    def health_status(self) -> Dict[str, Any]:
        with self._cond:
            depth = len(self._queue) + (1 if self._active is not None else 0)
            stop_flag = self._emergency_stop
        return {
            "ok": True,
            "status": "stopped" if stop_flag else "healthy",
            "bind": self.host,
            "port": self.port,
            "loopback_only": self.host == LOOPBACK_HOST,
            "queue_depth": depth,
            "pyautogui_available": PYAUTOGUI_AVAILABLE,
            "dry_run": self.dry_run or not PYAUTOGUI_AVAILABLE,
            "emergency_stop": stop_flag,
            "allowed_actions": sorted(ALLOWED_ACTIONS),
            "allowed_apps": sorted(ALLOWED_APPS),
        }

    def enqueue_and_wait(
        self,
        action: str,
        params: Dict[str, Any],
        timeout_seconds: Optional[float] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        effective_timeout = timeout_seconds if timeout_seconds is not None else self.default_timeout
        job = QueuedAction(
            action_id=uuid.uuid4().hex,
            action=action,
            params=params,
            timeout_seconds=effective_timeout,
        )

        with self._cond:
            if self._shutdown:
                return HTTPStatus.SERVICE_UNAVAILABLE, {
                    "ok": False,
                    "status": "unavailable",
                    "error": "Engine is shutting down.",
                }
            if self._emergency_stop:
                return HTTPStatus.CONFLICT, {
                    "ok": False,
                    "status": "emergency_stop",
                    "error": "Emergency stop is active. Actions are blocked.",
                }
            self._queue.append(job)
            self._cond.notify()

        finished = job.done_event.wait(timeout=effective_timeout)
        if not finished:
            job.cancel_reason = "Action execution timed out."
            job.cancelled.set()
            with self._cond:
                try:
                    self._queue.remove(job)
                except ValueError:
                    pass
            return HTTPStatus.REQUEST_TIMEOUT, {
                "ok": False,
                "status": "timeout",
                "action_id": job.action_id,
                "action": job.action,
                "error": "Action execution timed out.",
            }

        result = job.result or {
            "ok": False,
            "status": "failed",
            "action_id": job.action_id,
            "action": job.action,
            "error": "No result produced.",
        }
        if result.get("status") == "cancelled":
            return HTTPStatus.CONFLICT, result
        if not result.get("ok"):
            return HTTPStatus.INTERNAL_SERVER_ERROR, result
        return HTTPStatus.OK, result

    def cancel(self, action_id: Optional[str] = None, reason: str = "Cancelled by request.") -> Dict[str, Any]:
        cancelled_ids: List[str] = []
        with self._cond:
            remaining: Deque[QueuedAction] = collections.deque()
            while self._queue:
                item = self._queue.popleft()
                if action_id is None or item.action_id == action_id:
                    item.cancel_reason = reason
                    item.cancelled.set()
                    item.result = {
                        "ok": False,
                        "status": "cancelled",
                        "cancelled": True,
                        "action_id": item.action_id,
                        "action": item.action,
                        "error": reason,
                    }
                    item.done_event.set()
                    cancelled_ids.append(item.action_id)
                else:
                    remaining.append(item)
            self._queue = remaining

            if self._active is not None and (action_id is None or self._active.action_id == action_id):
                self._active.cancel_reason = reason
                self._active.cancelled.set()
                cancelled_ids.append(self._active.action_id)

        return {
            "ok": True,
            "cancelled_count": len(cancelled_ids),
            "cancelled_ids": cancelled_ids,
        }

    def trigger_emergency_stop(self) -> Dict[str, Any]:
        with self._cond:
            self._emergency_stop = True
        cancelled = self.cancel(reason="Cancelled by emergency stop.")
        return {
            "ok": True,
            "emergency_stop": True,
            "cancelled_count": cancelled["cancelled_count"],
            "cancelled_ids": cancelled["cancelled_ids"],
        }

    def reset_emergency_stop(self) -> None:
        with self._cond:
            self._emergency_stop = False

    def _worker_loop(self) -> None:
        while True:
            with self._cond:
                while not self._queue and not self._shutdown:
                    self._cond.wait(timeout=0.5)
                if self._shutdown:
                    return
                job = self._queue.popleft()
                if job.cancelled.is_set() or self._emergency_stop:
                    reason = job.cancel_reason or "Cancelled by emergency stop."
                    job.result = {
                        "ok": False,
                        "status": "cancelled",
                        "cancelled": True,
                        "action_id": job.action_id,
                        "action": job.action,
                        "error": reason,
                    }
                    job.done_event.set()
                    continue
                self._active = job

            started = time.monotonic()
            try:
                if self._step_hook is not None:
                    self._step_hook(job)

                if job.cancelled.is_set() or self.emergency_stop_active:
                    reason = job.cancel_reason or "Cancelled by emergency stop."
                    job.result = {
                        "ok": False,
                        "status": "cancelled",
                        "cancelled": True,
                        "action_id": job.action_id,
                        "action": job.action,
                        "error": reason,
                    }
                else:
                    detail, used_dry_run = self._execute_action(job.action, job.params)
                    duration_ms = round((time.monotonic() - started) * 1000.0, 2)
                    job.result = {
                        "ok": True,
                        "status": "completed",
                        "action_id": job.action_id,
                        "action": job.action,
                        "dry_run": used_dry_run,
                        "duration_ms": duration_ms,
                        "detail": detail,
                    }
            except Exception as exc:
                job.result = {
                    "ok": False,
                    "status": "error",
                    "action_id": job.action_id,
                    "action": job.action,
                    "error": str(exc),
                }
            finally:
                with self._cond:
                    if self._active is job:
                        self._active = None
                job.done_event.set()

    def _execute_action(self, action: str, params: Dict[str, Any]) -> Tuple[Dict[str, Any], bool]:
        effective_dry_run = self.dry_run or not PYAUTOGUI_AVAILABLE

        if action == "open_app":
            app = params["app"]
            if self.dry_run:
                return {"app": app, "launched": False, "simulated": True}, True
            cmd = self._safe_app_launch_argv(app)
            # Explicit argv list with shell=False only — never a shell string.
            subprocess.Popen(
                cmd,
                shell=False,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return {"app": app, "launched": True, "simulated": False}, False

        if action == "window_info":
            if not effective_dry_run and pyautogui is not None:
                width, height = pyautogui.size()
                px, py = pyautogui.position()
                return {
                    "platform": platform.system(),
                    "screen": {"width": int(width), "height": int(height)},
                    "cursor": {"x": int(px), "y": int(py)},
                    "simulated": False,
                }, False
            return {
                "platform": platform.system(),
                "screen": {"width": 1440, "height": 900},
                "cursor": {"x": 0, "y": 0},
                "simulated": True,
            }, True

        if action == "capture_screenshot":
            region = params.get("region")
            if not effective_dry_run and pyautogui is not None:
                shot = pyautogui.screenshot(region=tuple(region) if region else None)
                buf = io.BytesIO()
                shot.save(buf, format="PNG")
                encoded = base64.b64encode(buf.getvalue()).decode("ascii")
                return {
                    "format": "png",
                    "region": region,
                    "image_base64": encoded,
                    "simulated": False,
                }, False
            return {
                "format": "png",
                "region": region,
                "image_base64": "",
                "simulated": True,
            }, True

        if effective_dry_run or pyautogui is None:
            return {"params": params, "simulated": True}, True

        if action == "move_mouse":
            pyautogui.moveTo(params["x"], params["y"], duration=params["duration"])
        elif action == "click":
            if "x" in params and "y" in params:
                pyautogui.click(x=params["x"], y=params["y"], button=params["button"])
            else:
                pyautogui.click(button=params["button"])
        elif action == "double_click":
            if "x" in params and "y" in params:
                pyautogui.doubleClick(x=params["x"], y=params["y"], button=params["button"])
            else:
                pyautogui.doubleClick(button=params["button"])
        elif action == "scroll":
            pyautogui.scroll(params["clicks"])
        elif action == "type_text":
            pyautogui.write(params["text"], interval=params["interval"])
        elif action == "press_shortcut":
            pyautogui.hotkey(*params["keys"])
        else:
            raise ValidationError(f"Unsupported action: {action}")

        return {"params": params, "simulated": False}, False

    @staticmethod
    def _safe_app_launch_argv(app: str) -> List[str]:
        if app not in ALLOWED_APPS:
            raise ValidationError(f"Disallowed app: {app}")
        system = platform.system()
        if system == "Darwin":
            mac_map = {
                "Calculator": ["/usr/bin/open", "-a", "Calculator"],
                "TextEdit": ["/usr/bin/open", "-a", "TextEdit"],
                "Notes": ["/usr/bin/open", "-a", "Notes"],
                "Notepad": ["/usr/bin/open", "-a", "TextEdit"],
                "Brave Browser": ["/usr/bin/open", "-a", "Brave Browser"],
                "Google Chrome": ["/usr/bin/open", "-a", "Google Chrome"],
                "Safari": ["/usr/bin/open", "-a", "Safari"],
                "Finder": ["/usr/bin/open", "-a", "Finder"],
                "Visual Studio Code": ["/usr/bin/open", "-a", "Visual Studio Code"],
                "Spotify": ["/usr/bin/open", "-a", "Spotify"],
                "Calendar": ["/usr/bin/open", "-a", "Calendar"],
                "Preview": ["/usr/bin/open", "-a", "Preview"],
            }
            return mac_map[app]
        if system == "Windows":
            win_map = {
                "Calculator": ["calc.exe"],
                "Notepad": ["notepad.exe"],
                "TextEdit": ["notepad.exe"],
                "Notes": ["notepad.exe"],
            }
            return win_map[app]
        raise RuntimeError(f"Live open_app is unsupported on platform '{system}'.")

    def _create_server(self, port: int) -> ThreadingHTTPServer:
        engine = self

        class RequestHandler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def _send_json(self, status: int, body: Dict[str, Any]) -> None:
                raw = json.dumps(body).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                self.wfile.write(raw)

            def _authenticate(self) -> Optional[str]:
                presented = self.headers.get(TOKEN_HEADER)
                if not engine.verify_token(presented):
                    self._send_json(
                        HTTPStatus.UNAUTHORIZED,
                        {"ok": False, "error": "Missing or invalid X-Neura-Token."},
                    )
                    return None
                return presented

            def _read_json_body(self, *, allow_empty: bool = False) -> Tuple[Optional[Dict[str, Any]], bool]:
                length_header = self.headers.get("Content-Length", "0")
                try:
                    length = int(length_header)
                except ValueError:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": "Invalid Content-Length header."},
                    )
                    return None, False
                if length < 0 or length > MAX_BODY_BYTES:
                    self._send_json(
                        HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                        {"ok": False, "error": "Request body too large."},
                    )
                    return None, False
                if length == 0:
                    if allow_empty:
                        return {}, True
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": "Request body is required."},
                    )
                    return None, False
                raw = self.rfile.read(length)
                try:
                    parsed = json.loads(raw.decode("utf-8"))
                except Exception:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": "Malformed JSON body."},
                    )
                    return None, False
                if not isinstance(parsed, dict):
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": "JSON body must be an object."},
                    )
                    return None, False
                return parsed, True

            def do_GET(self) -> None:  # noqa: N802
                if self._authenticate() is None:
                    return
                if self.path == "/health":
                    self._send_json(HTTPStatus.OK, engine.health_status())
                    return
                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})

            def do_POST(self) -> None:  # noqa: N802
                token = self._authenticate()
                if token is None:
                    return

                if self.path == "/emergency-stop":
                    result = engine.trigger_emergency_stop()
                    self._send_json(HTTPStatus.OK, result)
                    return

                if self.path == "/cancel":
                    body, ok = self._read_json_body(allow_empty=True)
                    if not ok or body is None:
                        return
                    action_id = body.get("action_id")
                    if action_id is not None and not isinstance(action_id, str):
                        self._send_json(
                            HTTPStatus.BAD_REQUEST,
                            {"ok": False, "error": "action_id must be a string."},
                        )
                        return
                    result = engine.cancel(action_id=action_id)
                    self._send_json(HTTPStatus.OK, result)
                    return

                if self.path == "/action":
                    allowed, retry_after = engine.rate_limiter.allow(token)
                    if not allowed:
                        self._send_json(
                            HTTPStatus.TOO_MANY_REQUESTS,
                            {
                                "ok": False,
                                "error": "Rate limit exceeded.",
                                "retry_after_seconds": round(retry_after, 3),
                            },
                        )
                        return

                    body, ok = self._read_json_body(allow_empty=False)
                    if not ok or body is None:
                        return

                    try:
                        action, params, timeout_val = validate_action_payload(body)
                    except ValidationError as exc:
                        self._send_json(
                            HTTPStatus.BAD_REQUEST,
                            {"ok": False, "error": str(exc)},
                        )
                        return

                    status, result = engine.enqueue_and_wait(
                        action=action,
                        params=params,
                        timeout_seconds=timeout_val,
                    )
                    self._send_json(status, result)
                    return

                self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found."})

        class LoopbackThreadingHTTPServer(ThreadingHTTPServer):
            allow_reuse_address = True
            daemon_threads = True

        return LoopbackThreadingHTTPServer((self.host, port), RequestHandler)

    def start_background(self) -> None:
        if self._server_thread is not None and self._server_thread.is_alive():
            return
        self._server_thread = threading.Thread(
            target=self._server.serve_forever,
            kwargs={"poll_interval": 0.1},
            name="neura-local-engine-http",
            daemon=True,
        )
        self._server_thread.start()

    def serve_forever(self) -> None:
        self._server.serve_forever(poll_interval=0.2)

    def stop(self) -> None:
        with self._cond:
            self._shutdown = True
            self._cond.notify_all()
        self.cancel(reason="Engine shutting down.")
        self._server.shutdown()
        self._server.server_close()
        if self._server_thread is not None:
            self._server_thread.join(timeout=2.0)
        self._worker.join(timeout=2.0)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="NEURA loopback local desktop runtime")
    parser.add_argument("--port", type=int, default=8765, help="Loopback port on 127.0.0.1 (0 for ephemeral)")
    parser.add_argument("--live", action="store_true", help="Enable live pyautogui actions when installed")
    parser.add_argument("--rate-limit", type=int, default=30, help="Max requests per window")
    parser.add_argument("--rate-window", type=float, default=10.0, help="Sliding window in seconds")
    args = parser.parse_args(argv)

    engine = LocalDesktopEngine(
        host=LOOPBACK_HOST,
        port=args.port,
        dry_run=not args.live,
        rate_limit_max=args.rate_limit,
        rate_limit_window=args.rate_window,
    )
    print(
        json.dumps(
            {
                "url": engine.url,
                "token": engine.token,
                "dry_run": engine.dry_run or not PYAUTOGUI_AVAILABLE,
                "pyautogui_available": PYAUTOGUI_AVAILABLE,
            }
        ),
        flush=True,
    )
    try:
        engine.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        engine.stop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
