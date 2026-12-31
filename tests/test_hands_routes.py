"""The live page's routes: the owner's login for everything a person uses, signatures for the PC's agent, and no way to send a click."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src import approval_gate as ag  # noqa: E402
from src.foundation import audit, gamepilot, hands, mission as ms  # noqa: E402

try:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    HAVE_FASTAPI = True
except Exception:                                         # the dev PC has no fastapi; CI and the app image do
    HAVE_FASTAPI = False

KEY = "7c" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"p" * 300
OWNER_PATHS = (("get", "/hands"), ("get", "/api/hands/state"), ("get", "/api/hands/frame.jpg"), ("post", "/api/hands/stop"))


class SourceTests(unittest.TestCase):
    """What can be held without a web server."""

    def test_only_the_agents_paths_skip_the_login(self):
        prefixes = re.search(r"AUTH_EXEMPT_PREFIXES = \[(.*?)\]", (ROOT / "app.py").read_text())[1]
        self.assertEqual([p for p in re.findall(r'"([^"]+)"', prefixes) if "hands" in p], ["/api/hands/agent/"])

    def test_the_page_puts_words_in_as_text(self):
        page = (ROOT / "static/hands.html").read_text()
        for bad in ("innerHTML", "insertAdjacentHTML", "document.write", "eval(", "http://", "https://"):
            self.assertNotIn(bad, page)

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_the_scripts_parse(self):
        for name in ("hands.html", "command.html"):
            for script in re.findall(r"<script[^>]*>(.*?)</script>", (ROOT / "static" / name).read_text(), re.S):
                with tempfile.NamedTemporaryFile("w", suffix=".js") as f:
                    f.write(script)
                    f.flush()
                    out = subprocess.run(["node", "--check", f.name], capture_output=True, text=True)
                    self.assertEqual(out.returncode, 0, name + out.stderr)


@unittest.skipUnless(HAVE_FASTAPI, "fastapi not installed")
class RouteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": self.tmp.name, "AURIX_HANDS": "1", "AURIX_HANDS_HMAC_KEY": KEY, "AUTH_ENABLED": "false"})
        self.env.start()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()
        from routes.hands_routes import setup_hands_routes
        app = FastAPI()
        self.router = setup_hands_routes()
        app.include_router(self.router)
        self.c = TestClient(app)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()

    def signed(self, path, body, key=KEY):
        ts = str(time.time())
        return self.c.post(path, content=body, headers={"X-Hands-Ts": ts, "X-Hands-Sig": gamepilot.request_signature(bytes.fromhex(key), ts, "POST", path, body)})

    def test_everything_a_person_uses_needs_the_owner(self):
        with mock.patch.dict(os.environ, {"AUTH_ENABLED": "true"}):
            hands.begin("m-1")
            for method, path in OWNER_PATHS:
                self.assertEqual(getattr(self.c, method)(path).status_code, 403, path)
            self.assertFalse(hands.stopped())

    def test_there_is_no_way_to_send_a_click(self):
        writes = {r.path for r in self.router.routes if "POST" in (getattr(r, "methods", None) or ())}
        self.assertEqual(writes, {"/api/hands/stop", "/api/hands/agent/poll", "/api/hands/agent/frame"})

    def test_page_and_state(self):
        r = self.c.get("/hands")
        self.assertEqual((r.status_code, r.headers["cache-control"]), (200, "no-store"))
        self.assertNotIn("{{CSP_NONCE}}", r.text)
        hands.begin("m-1", ["example.org"], "read a page")
        hands.note("<script>x</script>", "LOW")
        s = self.c.get("/api/hands/state").json()
        self.assertEqual((s["mission"], s["sites"]), ("m-1", ["example.org"]))
        self.assertIn("<script>x</script>", [t["text"] for t in s["timeline"]])   # data; the page adds it as text

    def test_the_agent_has_to_sign(self):
        path = "/api/hands/agent/poll"
        self.assertEqual(self.c.post(path, content=b"{}").status_code, 401)
        self.assertEqual(self.signed(path, b"{}", key="11" * 32).status_code, 401)
        r = self.signed(path, json.dumps({"nonce": "n1"}).encode())
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["sig"], gamepilot.reply_signature(bytes.fromhex(KEY), r.json()))
        self.assertEqual(self.signed(path, b"[broken").status_code, 400)
        self.assertEqual(self.c.post(path, content=b"x" * (hands.MAX_POLL_BYTES + 1)).status_code, 413)

    def test_a_frame_goes_in_and_comes_out(self):
        hands.begin("m-1")
        self.signed("/api/hands/agent/poll", json.dumps({"nonce": "n", "mission": "m-1", "vm": "on"}).encode())
        self.assertEqual(self.c.post("/api/hands/agent/frame", content=JPEG).status_code, 401)
        self.assertTrue(self.signed("/api/hands/agent/frame", JPEG).json()["ok"])
        r = self.c.get("/api/hands/frame.jpg")
        self.assertEqual((r.status_code, r.headers["content-type"], r.content), (200, "image/jpeg", JPEG))
        self.assertEqual(self.c.get("/api/hands/frame.jpg", params={"after": int(r.headers["x-hands-seq"])}).status_code, 204)

    def test_stop_latches_denies_and_ends_the_mission(self):
        store = ms.MissionStore()
        m = ms.MissionContract(id="m-1", objective="o", steps=[ms.Step(id="s1", title="t", description="d", executor="desktop")],
                               status=ms.MissionStatus.ACTIVE)
        store.save(m)
        hands.begin("m-1")
        self.assertEqual(self.c.post("/api/hands/stop").json(), {"ok": True, "stopped": "m-1"})
        self.assertTrue(hands.stopped() and ag.stop_engaged())
        self.assertNotEqual(store.load("m-1").status, ms.MissionStatus.ACTIVE)
        self.assertTrue(self.signed("/api/hands/agent/poll", json.dumps({"nonce": "z"}).encode()).json()["stop"])


if __name__ == "__main__":
    unittest.main()
