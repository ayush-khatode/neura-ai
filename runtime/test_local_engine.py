"""Unit and HTTP integration tests for runtime/local_engine.py."""

from __future__ import annotations

import ast
import http.client
import json
import os
import threading
import time
import unittest
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from runtime.local_engine import (
    ALLOWED_ACTIONS,
    ALLOWED_APPS,
    LOOPBACK_HOST,
    TOKEN_HEADER,
    LocalDesktopEngine,
    QueuedAction,
)


def _request(
    port: int,
    method: str,
    path: str,
    *,
    token: Optional[str] = None,
    body: Optional[Dict[str, Any]] = None,
    timeout: float = 5.0,
) -> Tuple[int, Dict[str, Any]]:
    conn = http.client.HTTPConnection(LOOPBACK_HOST, port, timeout=timeout)
    headers: Dict[str, str] = {}
    if token is not None:
        headers[TOKEN_HEADER] = token
    encoded = b""
    if body is not None:
        encoded = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
        headers["Content-Length"] = str(len(encoded))
    try:
        conn.request(method, path, body=encoded if body is not None else None, headers=headers)
        resp = conn.getresponse()
        raw = resp.read().decode("utf-8")
        return resp.status, json.loads(raw)
    finally:
        conn.close()


class TestLocalDesktopEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = LocalDesktopEngine(
            host=LOOPBACK_HOST,
            port=0,
            dry_run=True,
            rate_limit_max=20,
            rate_limit_window=10.0,
            default_timeout=3.0,
        )
        self.engine.start_background()

    def tearDown(self) -> None:
        self.engine.stop()

    def test_loopback_binding_and_non_loopback_rejected(self) -> None:
        self.assertEqual(self.engine.host, "127.0.0.1")
        self.assertGreater(self.engine.port, 0)

        with self.assertRaises(ValueError):
            LocalDesktopEngine(host="0.0.0.0", port=0, dry_run=True)

        with self.assertRaises(ValueError):
            LocalDesktopEngine(host="192.168.1.5", port=0, dry_run=True)

        status, data = _request(self.engine.port, "GET", "/health", token=self.engine.token)
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["bind"], "127.0.0.1")
        self.assertTrue(data["loopback_only"])
        self.assertFalse(data["emergency_stop"])
        self.assertEqual(data["queue_depth"], 0)
        self.assertEqual(set(data["allowed_actions"]), ALLOWED_ACTIONS)
        self.assertEqual(set(data["allowed_apps"]), ALLOWED_APPS)

    def test_missing_or_wrong_token_returns_401(self) -> None:
        for path, method, body in [
            ("/health", "GET", None),
            ("/action", "POST", {"action": "window_info"}),
            ("/cancel", "POST", {}),
            ("/emergency-stop", "POST", {}),
        ]:
            status_missing, data_missing = _request(self.engine.port, method, path, body=body)
            self.assertEqual(status_missing, 401)
            self.assertFalse(data_missing["ok"])

            status_wrong, data_wrong = _request(
                self.engine.port, method, path, token="wrong-token-value", body=body
            )
            self.assertEqual(status_wrong, 401)
            self.assertFalse(data_wrong["ok"])

    def test_rate_limiting_returns_429(self) -> None:
        limited = LocalDesktopEngine(
            host=LOOPBACK_HOST,
            port=0,
            dry_run=True,
            rate_limit_max=3,
            rate_limit_window=10.0,
        )
        limited.start_background()
        try:
            for _ in range(3):
                status, data = _request(
                    limited.port,
                    "POST",
                    "/action",
                    token=limited.token,
                    body={"action": "window_info"},
                )
                self.assertEqual(status, 200)
                self.assertTrue(data["ok"])

            status, data = _request(
                limited.port,
                "POST",
                "/action",
                token=limited.token,
                body={"action": "window_info"},
            )
            self.assertEqual(status, 429)
            self.assertFalse(data["ok"])
            self.assertIn("retry_after_seconds", data)
        finally:
            limited.stop()

    def test_allowlisted_actions_succeed_in_dry_run(self) -> None:
        cases = [
            {"action": "open_app", "params": {"app": "Calculator"}},
            {"action": "type_text", "params": {"text": "123 + 456"}},
            {"action": "scroll", "params": {"direction": "down", "amount": 4}},
            {"action": "scroll", "params": {"clicks": 5}},
            {"action": "move_mouse", "params": {"x": 200, "y": 300}},
            {"action": "click", "params": {"x": 200, "y": 300, "button": "left"}},
            {"action": "double_click", "params": {"button": "left"}},
            {"action": "press_shortcut", "params": {"keys": ["command", "c"]}},
            {"action": "capture_screenshot", "params": {"region": [0, 0, 400, 300]}},
            {"action": "window_info", "params": {}},
        ]
        for payload in cases:
            with self.subTest(action=payload["action"]):
                status, data = _request(
                    self.engine.port,
                    "POST",
                    "/action",
                    token=self.engine.token,
                    body=payload,
                )
                self.assertEqual(status, 200, msg=data)
                self.assertTrue(data["ok"])
                self.assertEqual(data["status"], "completed")
                self.assertEqual(data["action"], payload["action"])
                self.assertTrue(data["dry_run"])

    def test_shell_commands_and_disallowed_apps_rejected_with_400(self) -> None:
        rejected_payloads = [
            {"action": "run_shell", "params": {"cmd": "ls -la"}},
            {"action": "exec", "params": {"command": "whoami"}},
            {"action": "bash", "params": {"script": "echo hi"}},
            {"action": "open_app", "params": {"app": "Terminal"}},
            {"action": "open_app", "params": {"app": "iTerm"}},
            {"action": "open_app", "params": {"app": "/bin/sh"}},
            {"action": "open_app", "params": {"app": "Calculator; rm -rf /"}},
            {"action": "move_mouse", "params": {"x": -10, "y": 20}},
            {"action": "type_text", "params": {"text": ""}},
            {"action": "press_shortcut", "params": {"keys": []}},
            {"action": "press_shortcut", "params": {"keys": ["command", ";rm"]}},
            {"action": "scroll", "params": {"direction": "sideways"}},
        ]
        for payload in rejected_payloads:
            with self.subTest(payload=payload):
                status, data = _request(
                    self.engine.port,
                    "POST",
                    "/action",
                    token=self.engine.token,
                    body=payload,
                )
                self.assertEqual(status, 400, msg=data)
                self.assertFalse(data["ok"])

        # Static AST safety check: engine never calls subprocess with shell=True or os.system
        source = Path(__file__).with_name("local_engine.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                for kw in node.keywords:
                    if kw.arg == "shell" and isinstance(kw.value, ast.Constant):
                        self.assertIsNot(kw.value.value, True)
                if (
                    isinstance(node.func, ast.Attribute)
                    and node.func.attr == "system"
                    and isinstance(node.func.value, ast.Name)
                    and node.func.value.id == "os"
                ):
                    self.fail("os.system call is forbidden in local_engine.py")

    def test_emergency_stop_cancels_inflight_and_blocks_future_actions(self) -> None:
        started_event = threading.Event()

        def slow_hook(job: QueuedAction) -> None:
            started_event.set()
            # Poll cancellation event cleanly during simulated execution
            job.cancelled.wait(timeout=2.0)

        slow_engine = LocalDesktopEngine(
            host=LOOPBACK_HOST,
            port=0,
            dry_run=True,
            default_timeout=4.0,
            step_hook=slow_hook,
        )
        slow_engine.start_background()
        try:
            results: Dict[str, Tuple[int, Dict[str, Any]]] = {}

            def send_action(key: str) -> None:
                results[key] = _request(
                    slow_engine.port,
                    "POST",
                    "/action",
                    token=slow_engine.token,
                    body={"action": "type_text", "params": {"text": "queued"}},
                )

            t1 = threading.Thread(target=send_action, args=("first",))
            t2 = threading.Thread(target=send_action, args=("second",))
            t1.start()
            self.assertTrue(started_event.wait(timeout=2.0))
            t2.start()
            # Give t2 a brief moment to enqueue behind t1
            time.sleep(0.1)

            stop_status, stop_data = _request(
                slow_engine.port,
                "POST",
                "/emergency-stop",
                token=slow_engine.token,
                body={},
            )
            self.assertEqual(stop_status, 200)
            self.assertTrue(stop_data["ok"])
            self.assertTrue(stop_data["emergency_stop"])
            self.assertGreaterEqual(stop_data["cancelled_count"], 1)

            t1.join(timeout=3.0)
            t2.join(timeout=3.0)

            self.assertEqual(results["first"][0], 409)
            self.assertEqual(results["first"][1]["status"], "cancelled")
            self.assertEqual(results["second"][0], 409)
            self.assertEqual(results["second"][1]["status"], "cancelled")

            # Health reports emergency_stop=True
            h_status, h_data = _request(
                slow_engine.port, "GET", "/health", token=slow_engine.token
            )
            self.assertEqual(h_status, 200)
            self.assertTrue(h_data["emergency_stop"])

            # Subsequent actions are rejected while emergency stop is active
            next_status, next_data = _request(
                slow_engine.port,
                "POST",
                "/action",
                token=slow_engine.token,
                body={"action": "window_info"},
            )
            self.assertEqual(next_status, 409)
            self.assertEqual(next_data["status"], "emergency_stop")
        finally:
            slow_engine.stop()

    def test_cancel_and_timeout(self) -> None:
        started = threading.Event()

        def blocking_hook(job: QueuedAction) -> None:
            started.set()
            job.cancelled.wait(timeout=2.0)

        engine = LocalDesktopEngine(
            host=LOOPBACK_HOST,
            port=0,
            dry_run=True,
            default_timeout=3.0,
            step_hook=blocking_hook,
        )
        engine.start_background()
        try:
            # 1) Verify /cancel cancels in-flight action without latching emergency stop
            holder: Dict[str, Tuple[int, Dict[str, Any]]] = {}

            def run_one() -> None:
                holder["res"] = _request(
                    engine.port,
                    "POST",
                    "/action",
                    token=engine.token,
                    body={"action": "window_info"},
                )

            t = threading.Thread(target=run_one)
            t.start()
            self.assertTrue(started.wait(timeout=2.0))

            c_status, c_data = _request(
                engine.port, "POST", "/cancel", token=engine.token, body={}
            )
            self.assertEqual(c_status, 200)
            self.assertTrue(c_data["ok"])
            self.assertGreaterEqual(c_data["cancelled_count"], 1)

            t.join(timeout=3.0)
            self.assertEqual(holder["res"][0], 409)
            self.assertEqual(holder["res"][1]["status"], "cancelled")
            self.assertFalse(engine.emergency_stop_active)

            # 2) Verify timeout returns 408
            started.clear()
            t_status, t_data = _request(
                engine.port,
                "POST",
                "/action",
                token=engine.token,
                body={"action": "window_info", "timeout_seconds": 0.1},
            )
            self.assertEqual(t_status, 408)
            self.assertEqual(t_data["status"], "timeout")
        finally:
            engine.stop()


if __name__ == "__main__":
    unittest.main()
