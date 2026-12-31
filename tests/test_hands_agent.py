"""The host agent next to AURIX's desktop: signed channel, STOP, silence, one machine only, NOCA's controls, the egress proxy, preflight."""
import base64
import http.server
import io
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "hands_agent")]

import agent as host  # noqa: E402
import egress  # noqa: E402
import noca  # noqa: E402
import preflight  # noqa: E402
from src import approval_gate as ag  # noqa: E402
from src.foundation import audit, gamepilot, hands  # noqa: E402

KEY_HEX = "7c" * 32
KEY = bytes.fromhex(KEY_HEX)
JPEG = b"\xff\xd8\xff\xe0" + b"p" * 300


class FakeControls:
    """NOCA's computer controller as its guide describes it: envelopes, state ids, refusals."""

    def __init__(self):
        self.calls, self.n, self.fail, self.focus = [], 0, None, "text"
        self.slow = 0.0

    def spec(self):
        paths = {}
        for path, (method, fields) in noca.ROUTES.items():
            op = {"parameters": [{"name": f, "in": "query"} for f in fields]} if method == "get" else {
                "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/B" + str(len(paths))}}}}}
            paths[path] = {method: op}
        return {"paths": paths, "components": {"schemas": {"B" + str(i): {"properties": {f: {} for f in f_}, "required": list(f_)}
                                                            for i, (_, f_) in enumerate(noca.ROUTES.values())}}}

    def __call__(self, method, url, body, headers, timeout):
        assert headers["Authorization"] == "Bearer tok"
        path = re.sub(r"\?.*", "", url.split(":8000", 1)[1])
        data = json.loads(body) if body else {}
        self.calls.append((path, data))
        if path == "/health/ready":
            return 200, b'{"ok": true, "data": {}}'
        if path == "/openapi.json":
            return 200, json.dumps(self.spec()).encode()
        if path == "/screenshot/capabilities":
            return self.ok({"displays": [{"display_id": "d0"}]})
        if path == "/accessibility/snapshot":
            self.n += 1
            return self.ok({"state": {"header": {"state_id": f"t{self.n}"}, "roots": [
                {"ref": "w1", "role": "frame", "name": {"status": "present", "value": "Notes - Mousepad"}, "bounds": {"x": 0, "y": 0, "width": 600, "height": 400}, "children": [
                    {"ref": "n1", "role": "push button", "name": "Save", "bounds": {"x": 10, "y": 10, "width": 50, "height": 20}},
                    {"ref": "n2", "role": "text", "name": "Text", "states": ["focused"] if self.focus == "text" else [], "bounds": [0, 50, 600, 300]}]},
                {"ref": "w2", "role": "frame", "name": "Trains - Chromium", "children": [{"role": "document web", "children": [
                    {"ref": "n3", "role": "password text", "name": "Password", "protected": True, "bounds": {"x": 700, "y": 60, "width": 90, "height": 20}},
                    {"ref": "n4", "role": "link", "name": {"status": "redacted"}, "bounds": {"x": 700, "y": 90, "width": 90, "height": 20}}]}]}]}})
        if path == "/screenshot/":
            return self.ok({"state": {"header": {"state_id": f"s{self.n}"}, "image": {"base64": base64.b64encode(JPEG).decode()}, "geometry": {"width": 1280, "height": 800}}})
        time.sleep(self.slow)
        if self.fail:
            return self.fail
        return self.ok({"results": [{"execution": "ok"}], "stop_reason": None})

    @staticmethod
    def ok(data):
        return 200, json.dumps({"ok": True, "request_id": "r", "data": data}).encode()

    def acted(self):
        return [c for c in self.calls if c[0] in ("/actions", "/keyboard/type", "/keyboard/hotkey", "/keyboard/keyPress", "/mouse/scroll")]


def controls():
    f = FakeControls()
    return f, noca.Noca("https://10.1.2.3:8000", "tok", f)


class NocaTests(unittest.TestCase):
    def test_a_look_gives_a_picture_and_the_controls_with_where_they_live(self):
        _, n = controls()
        o = n.look()
        self.assertEqual((o["screen"], o["size"], base64.b64decode(o["image"])), ("s1", [1280, 800], JPEG))
        by = {c["ref"]: c for c in o["controls"]}
        self.assertEqual((by["n1"]["name"], by["n1"]["website"], by["n1"]["browser"]), ("Save", False, False))
        self.assertTrue(by["n2"]["focused"])
        self.assertTrue(by["n3"]["secret"] and by["n3"]["website"] and by["n3"]["browser"])
        self.assertEqual(by["n4"]["name"], "")                                  # redacted is not a name

    def test_a_click_is_tied_to_the_screen_it_was_chosen_on(self):
        f, n = controls()
        n.look()
        n.act({"kind": "click", "ref": "n1", "screen": "s1", "id": "abc"})
        path, body = f.acted()[0]
        self.assertEqual((path, body["state_id"], body["idempotency_key"]), ("/actions", "s1", "abc"))
        self.assertEqual(body["actions"][0]["target"]["point"], {"space": "capture_px", "x": 35, "y": 20})
        with self.assertRaises(noca.Refused) as e:
            n.act({"kind": "click", "ref": "n1", "screen": "s0", "id": "x"})
        self.assertTrue(e.exception.stale)
        self.assertEqual(len(f.acted()), 1)

    def test_a_stale_state_is_told_apart_from_a_refusal_and_from_silence(self):
        f, n = controls()
        for fail, kind, stale in (((409, b'{"ok": false, "error": {"code": "state_expired"}}'), noca.Refused, True),
                                  ((403, b'{"ok": false, "error": {"code": "scope_denied"}}'), noca.Refused, False),
                                  ((200, b'{"ok": true, "data": {"stop_reason": "refused"}}'), noca.Refused, False),
                                  ((500, b"{}"), noca.Unsure, None), ((200, b"<html>"), noca.Unsure, None)):
            n.look()
            f.fail = fail
            with self.assertRaises(kind) as e:
                n.act({"kind": "click", "ref": "n1", "screen": n.shot["id"], "id": "a"})
            if stale is not None:
                self.assertEqual(e.exception.stale, stale, fail)

    def test_typing_checks_that_the_cursor_really_went_there(self):
        f, n = controls()
        f.focus = "elsewhere"
        n.look()
        with self.assertRaises(noca.Refused):
            n.act({"kind": "type", "ref": "n2", "text": "hi", "screen": "s1", "id": "a"})
        self.assertNotIn("/keyboard/type", [c[0] for c in f.calls])
        f.focus = "text"
        n.look()
        n.act({"kind": "type", "ref": "n2", "text": "hi", "screen": n.shot["id"], "id": "b"})
        self.assertEqual(f.acted()[-1][1]["text"], "hi")

    def test_a_controller_that_differs_is_named_field_by_field(self):
        f, n = controls()
        self.assertEqual(n.mismatches(), [])
        spec = f.spec()
        del spec["paths"]["/mouse/scroll"]
        name = spec["paths"]["/keyboard/type"]["post"]["requestBody"]["content"]["application/json"]["schema"]["$ref"].rsplit("/", 1)[1]
        spec["components"]["schemas"][name] = {"properties": {"state_id": {}, "target": {}, "value": {}}, "required": ["value"]}
        f.spec = lambda: spec
        self.assertEqual(n.mismatches(), ["/keyboard/type: it does not take 'text'", "/keyboard/type: it also needs 'value'", "POST /mouse/scroll is missing"])


class CertificateTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("openssl"), "openssl not installed")
    def test_only_our_own_certificate_is_accepted_whatever_the_address(self):
        with tempfile.TemporaryDirectory() as d:
            for n in ("ours", "other"):
                subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-noenc", "-days", "2", "-keyout", f"{d}/{n}.key", "-out", f"{d}/{n}.pem", "-subj", "/CN=aurix-hands",
                                "-addext", "subjectAltName=DNS:aurix-hands", "-addext", "basicConstraints=critical,CA:FALSE", "-addext", "extendedKeyUsage=serverAuth"], check=True, capture_output=True)

            class Hello(http.server.BaseHTTPRequestHandler):
                def do_GET(self):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b"hi")

                def log_message(self, *a):
                    pass
            server = http.server.HTTPServer(("127.0.0.1", 0), Hello)
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(f"{d}/ours.pem", f"{d}/ours.key")
            server.socket = ctx.wrap_socket(server.socket, server_side=True)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            url = f"https://127.0.0.1:{server.server_port}/"
            self.assertEqual(noca.https_transport(f"{d}/ours.pem")("GET", url, None, {}, 5), (200, b"hi"))
            with self.assertRaises(OSError):
                noca.https_transport(f"{d}/other.pem")("GET", url, None, {}, 5)


class FakeDesktop:
    def __init__(self):
        self.on, self.log, self.boot = False, [], 0.0

    def start_clean(self):
        self.log.append("start")
        time.sleep(self.boot)
        self.on = True

    def running(self):
        return self.on

    def address(self):
        return "10.1.2.3"

    def picture(self):
        return JPEG

    def open_url(self, url):
        self.log.append("open " + url)


class AgentTests(unittest.TestCase):
    """The real agent against the real relay (src/foundation/hands.py), with only the network and the machine pretended."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": self.tmp.name, "AURIX_HANDS": "1", "AURIX_HANDS_HMAC_KEY": KEY_HEX})
        self.env.start()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()
        self.cut, self.tamper = False, None
        self.desk, (self.controls, self.noca) = FakeDesktop(), controls()
        self.stops = []
        self.agent = host.Agent({}, host.Relay("http://aurix", KEY, self.wire), self.desk, lambda ip: self.noca, stop=self.pull_plug, busy=lambda: False)
        self.quit = False
        for p in (mock.patch.object(host, "SETTLE", 0.01), mock.patch.object(host, "POLL_BUSY", 0.02), mock.patch.object(host, "POLL_IDLE", 0.02)):
            p.start()
            self.addCleanup(p.stop)

    def tearDown(self):
        self.quit = True
        time.sleep(0.05)
        self.env.stop()
        self.tmp.cleanup()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()

    def wire(self, req, timeout=None):
        if self.cut:
            raise OSError("no route")
        path = "/" + req.full_url.split("/", 3)[3]
        why = hands.verify_agent("POST", path, req.data, req.headers["X-hands-ts"], req.headers["X-hands-sig"])
        if why:
            raise OSError(why)
        out = hands.agent_poll(json.loads(req.data)) if path.endswith("poll") else {"ok": True}
        if self.tamper:
            out = self.tamper(out)
        return io.BytesIO(json.dumps(out).encode())

    def pull_plug(self):
        self.stops.append(time.time())
        self.desk.on = False
        return True

    def go(self):
        def loop():
            while not self.quit:
                time.sleep(self.agent.step())
        threading.Thread(target=loop, daemon=True).start()

    def until(self, cond, seconds=5):
        end = time.time() + seconds
        while time.time() < end:
            if cond():
                return
            time.sleep(0.01)
        self.fail("timed out")

    def up(self, mission="m-1"):
        self.go()
        self.assertTrue(hands.begin(mission))
        self.assertEqual(hands.wait_ready(mission, 10), "")

    def test_both_sides_sign_alike(self):
        self.assertEqual(host.request_signature(KEY, "1", "post", "/x", b"b"), gamepilot.request_signature(KEY, "1", "post", "/x", b"b"))
        self.assertEqual(host.reply_signature(KEY, {"a": "é", "sig": "x"}), gamepilot.reply_signature(KEY, {"a": "é"}))

    def test_a_mission_starts_a_clean_desktop_acts_and_leaves_it_off(self):
        self.up()
        look = hands.submit({"kind": "look"})
        self.assertTrue(look["ok"], look)
        res = hands.submit({"kind": "click", "ref": "n1", "screen": look["observation"]["screen"]})
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["observation"]["screen"], "s2")                     # what it looks like afterwards comes back by itself
        self.assertEqual(len(self.controls.acted()), 1)
        hands.end("m-1")
        self.until(lambda: self.agent.vm == "off")
        self.assertFalse(self.desk.on)
        self.assertEqual(self.desk.log, ["start"])

    def test_stop_switches_it_off_within_two_seconds_even_mid_action(self):
        self.up()
        shot = hands.submit({"kind": "look"})["observation"]["screen"]
        self.controls.slow = 30
        threading.Thread(target=lambda: hands.submit({"kind": "click", "ref": "n1", "screen": shot}), daemon=True).start()
        self.until(lambda: self.controls.acted())
        t0 = time.time()
        hands.stop("owner STOP")
        self.until(lambda: self.agent.vm == "off", 2)
        self.assertLess(time.time() - t0, 2)
        self.assertFalse(self.desk.on)

    def test_silence_switches_it_off(self):
        self.agent.dog.limit = 0.3
        self.up()
        self.cut = True
        self.until(lambda: self.agent.vm == "off", 3)
        self.assertFalse(self.desk.on)

    def test_a_failed_switch_off_is_tried_again(self):
        self.up()
        fails = [False, False]
        self.agent.stop_vm = lambda: fails.pop() if fails else self.pull_plug()
        hands.stop("x")
        self.until(lambda: self.agent.vm == "off")
        self.assertEqual(fails, [])

    def test_stop_during_the_start_does_not_leave_it_running(self):
        self.desk.boot = 0.5
        self.go()
        hands.begin("m-1")
        self.until(lambda: "start" in self.desk.log)
        hands.stop("x")
        time.sleep(0.8)
        self.until(lambda: self.agent.vm == "off")
        self.assertFalse(self.desk.on)

    def test_replies_that_are_not_genuine_are_ignored(self):
        self.agent.dog.limit = 99
        for tamper in (lambda o: dict(o, run="m-evil"), lambda o: dict(o, sig=""), lambda o: [],
                       lambda o: (lambda d: dict(d, sig=host.reply_signature(KEY, d)))(dict(o, run="m-1", stop=False, nonce="old"))):
            self.tamper = tamper
            self.agent.step()
            self.assertEqual((self.agent.vm, self.desk.log), ("off", []))

    def test_an_action_runs_once_even_when_its_answer_is_lost(self):
        self.up()
        shot = hands.submit({"kind": "look"})["observation"]["screen"]
        self.quit = True
        time.sleep(0.1)
        threading.Thread(target=lambda: hands.submit({"kind": "click", "ref": "n1", "screen": shot}, timeout=2), daemon=True).start()
        self.until(lambda: hands._pending)
        for _ in range(5):
            self.agent.step()
            self.agent.result = None                                           # the answer never arrives
        time.sleep(0.2)
        self.assertEqual(len(self.controls.acted()), 1)

    def test_controls_that_differ_keep_the_desktop_off(self):
        self.noca.mismatches = lambda: ["/actions: it also needs 'x'"]
        self.go()
        hands.begin("m-1")
        self.until(lambda: self.stops)
        self.until(lambda: self.agent.vm == "off")
        self.assertIsNone(self.agent.noca)


class MachineTests(unittest.TestCase):
    def test_every_command_names_our_one_machine(self):
        seen = []

        def run(cmd, **kw):
            seen.append(cmd)
            return subprocess.CompletedProcess(cmd, 0, stdout=b'{"info": {"aurix-hands": {"state": "Running", "ipv4": ["10.1.2.3"]}}}')
        d = host.Desktop(run)
        d.start_clean(), d.address(), d.picture(), d.open_url("https://example.org/a;reboot"), d.prepare("page:tabs"), d.send_files("/srv/in")
        self.assertTrue(host.hard_stop(run))
        self.assertIn(["multipass", "stop", "--force", "aurix-hands"], seen)
        for cmd in seen:
            self.assertIsInstance(cmd, list)                                   # never a shell string
            self.assertTrue(any(re.match(r"aurix-hands(?:\.clean|:/home/ubuntu/inbox)?$", part) for part in cmd), cmd)

    def test_bad_addresses_and_tasks_never_reach_the_machine(self):
        d = host.Desktop(mock.Mock(side_effect=AssertionError("ran")))
        for url in ("file:///etc/passwd", "--help", "javascript:x", "https://a b", ""):
            with self.assertRaises(noca.Refused):
                d.open_url(url)
        for start in ("page:../x", "rm -rf", "page:a b", ""):
            with self.assertRaises(noca.Refused):
                d.prepare(start)

    def test_a_stop_that_fails_says_so_and_an_unknown_state_counts_as_running(self):
        broken = mock.Mock(side_effect=OSError("no multipass"))
        self.assertFalse(host.hard_stop(broken))
        self.assertTrue(host.Desktop(broken).running())

    def test_practice_answers_are_read_only_inside_the_home_folder(self):
        run = mock.Mock(return_value=subprocess.CompletedProcess([], 0, stdout=b"43\n"))
        a = host.Agent({}, None, host.Desktop(run), None)
        self.assertTrue(a._check({"file": "practice/answer.txt", "text": "43"}))
        self.assertFalse(a._check({"file": "practice/answer.txt", "text": "44"}))
        self.assertFalse(a._check({"file": "practice/answer.txt"}))
        run.reset_mock()
        for bad in ("/etc/passwd", "../x", "practice/../../x", ""):
            self.assertFalse(a._check({"file": bad, "text": "43"}))
        run.assert_not_called()


class ConfigTests(unittest.TestCase):
    def test_key_files_are_found_next_to_the_config(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "config.json"
            path.write_text(json.dumps({"aurix_url": "http://aurix", "key_file": "aurix.key", "controller_token_file": "/x/token", "controller_ca_file": "cert.pem"}))
            cfg = host.load_config(str(path))
            self.assertEqual((cfg["key_file"], cfg["controller_token_file"]), (str(Path(d).resolve() / "aurix.key"), "/x/token"))
            path.write_text("{}")
            with self.assertRaises(SystemExit):
                host.load_config(str(path))


class EgressTests(unittest.TestCase):
    PUBLIC = [(2, 1, 6, "", ("93.184.215.14", 443))]

    def setUp(self):
        self.site = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(self.site.close)
        self.asked = []
        self.answers = {"example.org": self.PUBLIC}

        def connect(addr, timeout):
            self.asked.append(addr)
            return socket.create_connection(self.site.getsockname(), timeout)
        self.e = egress.Egress("127.0.0.1", 0, lambda ip: ip == "127.0.0.1", resolve=lambda h, *a: self.answers.get(h, self.PUBLIC), connect=connect)
        self.addCleanup(self.e.close)

    def ask(self, head):
        s = socket.create_connection(("127.0.0.1", self.e.port), 3)
        self.addCleanup(s.close)
        s.settimeout(3)
        s.sendall(head)
        return s

    def test_only_a_listed_site_opens_and_by_the_address_that_was_checked(self):
        self.e.allow(["example.org"])
        s = self.ask(b"CONNECT example.org:443 HTTP/1.1\r\n\r\n")
        self.assertIn(b"200", s.recv(200))
        self.assertEqual(self.asked, [("93.184.215.14", 443)])
        up, _ = self.site.accept()
        s.sendall(b"hello")
        self.assertEqual(up.recv(10), b"hello")
        self.e.allow([])                                                       # the mission is over: what is open is cut
        up.settimeout(8)
        self.assertEqual(up.recv(10), b"")

    def test_everything_else_is_refused(self):
        self.e.allow(["example.org"])
        for head in (b"CONNECT evil.test:443", b"CONNECT example.org:22", b"CONNECT sub.example.org:443", b"CONNECT example.org.evil.test:443",
                     b"GET http://evil.test/", b"POST http://example.org/", b"GET file:///x", b"CONNECT a@example.org:443", b"nonsense"):
            self.assertIn(b"403", self.ask(head + b" HTTP/1.1\r\n\r\n").recv(200), head)
        self.assertEqual(self.asked, [])

    def test_a_listed_name_that_points_home_is_refused(self):
        self.e.allow(["example.org"])
        for ip in ("192.168.1.1", "10.0.0.5", "127.0.0.1", "169.254.169.254", "100.64.0.10", "::1", "::ffff:10.0.0.5", "fd00::1"):
            self.answers["example.org"] = self.PUBLIC + [(2, 1, 6, "", (ip, 443))]
            self.assertIn(b"403", self.ask(b"CONNECT example.org:443 HTTP/1.1\r\n\r\n").recv(200), ip)
        self.assertEqual(self.asked, [])

    def test_nobody_but_the_desktop_may_use_it(self):
        self.e.client_ok = lambda ip: False
        self.e.allow(["example.org"])
        self.assertIn(b"403", self.ask(b"CONNECT example.org:443 HTTP/1.1\r\n\r\n").recv(200))


class PreflightTests(unittest.TestCase):
    def test_it_can_only_read(self):
        for cmd in preflight.READS.values():
            self.assertNotRegex(" ".join(cmd), r"(?i)\b(?:set-|new-|remove-|install|start-|stop-|enable-|disable-|launch|delete|restore)\b")
        source = (ROOT / "hands_agent/preflight.py").read_text()
        self.assertNotRegex(source, r"write_text|open\(|unlink|mkdir|rmtree|os\.system|shell=True")

    def test_the_verdict(self):
        self.assertEqual(preflight.judge(12, 100, 16, True), (True, []))
        for args in ((6, 100, 16, True), (12, 10, 16, True), (12, 100, 4, True), (12, 100, 16, False), (12, 100, 16, None), (None, 100, 16, True)):
            ok, why = preflight.judge(*args)
            self.assertFalse(ok)
            self.assertEqual(len(why), 1)


class ScriptTests(unittest.TestCase):
    def test_shell_scripts_parse(self):
        for f in (ROOT / "hands_agent/vm").iterdir():
            if f.is_file() and f.read_bytes().startswith(b"#!/bin/bash"):
                self.assertEqual(subprocess.run(["bash", "-n", str(f)], capture_output=True).stderr, b"", f.name)

    def test_the_seal_drops_by_default(self):
        seal = (ROOT / "hands_agent/vm/seal.sh").read_text()
        self.assertEqual(seal.count("policy drop"), 3)


if __name__ == "__main__":
    unittest.main()
