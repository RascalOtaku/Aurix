"""Telegram delivery: 429s are waited out, blips retried, and messages that failed while offline are redelivered, not lost."""
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_foundation_qol import _load_service  # noqa: E402


class FakeBotApi:
    """Answers each sendMessage with the next scripted reply: 'ok', '429:<secs>', '500', '400'; then 'ok' forever."""

    def __init__(self, script=()):
        self.script, self.got = list(script), []
        api = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                api.got.append(body)
                step = api.script.pop(0) if api.script else "ok"
                if step == "ok":
                    code, out = 200, {"ok": True}
                elif step.startswith("429"):
                    code, out = 429, {"ok": False, "description": "Too Many Requests",
                                      "parameters": {"retry_after": int(step.split(":")[1])}}
                else:
                    code, out = int(step), {"ok": False, "description": "nope"}
                raw = json.dumps(out).encode()
                self.send_response(code)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


class DeliveryBase(unittest.TestCase):
    def service(self, script=()):
        api = FakeBotApi(script)
        self.addCleanup(api.close)
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        svc = _load_service()(bot_token="1:x", chat_id="42", fallback_dir=Path(d.name))
        svc.enabled = True
        svc.API_BASE = f"http://127.0.0.1:{api.srv.server_port}"
        self.waits = []
        svc._sleep = self.waits.append                       # never really sleep in a test
        return svc, api, Path(d.name)


class RetryTests(DeliveryBase):
    def test_429_waits_as_long_as_telegram_asks_capped(self):
        svc, api, d = self.service(["429:3", "429:999"])
        self.assertTrue(svc.send("hello").ok)
        self.assertEqual(self.waits, [3, 30])                # retry_after honoured, capped at 30 s
        self.assertEqual(len(api.got), 3)
        self.assertEqual(list(d.glob("*.txt")), [])

    def test_server_error_is_retried_a_bad_request_is_not(self):
        svc, api, _ = self.service(["500"])
        self.assertTrue(svc.send("hello").ok)
        self.assertEqual(self.waits, [2.0])
        svc2, api2, d2 = self.service(["400"])
        self.assertFalse(svc2.send("hello").ok)
        self.assertEqual(len(api2.got), 1)                   # retrying a rejected request would not help

    def test_giving_up_still_keeps_the_message(self):
        svc, api, d = self.service(["500", "500", "500"])
        r = svc.send("disk is full")
        self.assertFalse(r.ok)
        self.assertEqual(len(api.got), 3)
        self.assertIn("disk is full", next(d.glob("*.txt")).read_text(encoding="utf-8"))


class RedeliveryTests(DeliveryBase):
    def test_two_failures_in_one_second_are_both_kept(self):
        svc, _, d = self.service()
        svc._fallback("HTTP 400: one\nline two", "first")
        svc._fallback("down", "second")
        texts = [t for _, _, t in svc.unsent()]
        self.assertEqual(texts, ["first", "second"])         # used to overwrite each other within the same second
        self.assertEqual(svc.unsent()[0][1], "HTTP 400: one line two")

    def test_backlog_is_redelivered_oldest_first_and_marked(self):
        svc, api, d = self.service()
        svc._fallback("down", "🚨 disk full")
        svc._fallback("down", "daily report")
        self.assertTrue(svc.redeliverable())
        res = svc.redeliver()
        self.assertEqual(res, {"sent": 2, "held": 0, "left": 0})
        self.assertTrue(api.got[0]["text"].startswith("📭 <i>Delayed from"))
        self.assertIn("🚨 disk full", api.got[0]["text"])
        self.assertIn("daily report", api.got[1]["text"])
        self.assertFalse(svc.redeliverable())

    def test_quiet_hours_decide_and_held_messages_are_handed_over(self):
        svc, api, _ = self.service()
        svc._fallback("down", "🚨 disk full")
        svc._fallback("down", "draft ready")
        decided = []

        def decide(text):
            decided.append(text)
            return "send" if text.startswith("🚨") else "hold"
        self.assertEqual(svc.redeliver(decide=decide), {"sent": 1, "held": 1, "left": 0})
        self.assertEqual(decided, ["🚨 disk full", "draft ready"])
        self.assertEqual(len(api.got), 1)

    def test_still_offline_stops_and_writes_no_duplicates(self):
        svc, api, d = self.service(["400"])
        svc._fallback("down", "a")
        svc._fallback("down", "b")
        self.assertEqual(svc.redeliver(), {"sent": 0, "held": 0, "left": 2})
        self.assertEqual(len(list(d.glob("*.txt"))), 2)      # nothing new written, nothing lost
        self.assertEqual(svc.redeliver(), {"sent": 2, "held": 0, "left": 0})

    def test_not_redeliverable_without_a_token(self):
        svc, _, _ = self.service()
        svc._fallback("down", "x")
        svc.bot_token = ""
        self.assertFalse(svc.redeliverable())


class ListenerTests(unittest.IsolatedAsyncioTestCase):
    async def test_the_scheduler_pass_redelivers_through_the_outbox(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": tmp, "AURIX_QUIET_HOURS": "",
                                                                                "AURIX_PULSE_QUIET_HOURS": ""}):
            from services.telegram import listener as L
            lst = L.TelegramListener()
            svc = mock.Mock()
            svc.redeliverable.return_value = True
            svc.redeliver.return_value = {"sent": 1, "held": 0, "left": 0}
            lst._service = svc
            lst._foundation = mock.Mock(tick_standing=mock.AsyncMock(), startup_notice=mock.AsyncMock())
            with mock.patch.object(L.asyncio, "sleep", side_effect=[L.asyncio.CancelledError()]):
                with self.assertRaises(L.asyncio.CancelledError):
                    await lst._standing_loop()
            from src.foundation import outbox
            self.assertIs(svc.redeliver.call_args.kwargs["decide"], outbox.decide)


if __name__ == "__main__":
    unittest.main()
