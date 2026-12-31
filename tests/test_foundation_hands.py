"""The relay between AURIX and its own desktop: STOP latch, one action at a time, signatures, frames (src/foundation/hands.py)."""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src import approval_gate as ag  # noqa: E402
from src.foundation import audit, gamepilot, hands, identity  # noqa: E402

KEY_HEX = "7c" * 32
KEY = bytes.fromhex(KEY_HEX)
JPEG = b"\xff\xd8\xff\xe0" + b"x" * 500 + b"\xff\xd9"
UP = {"vm": "on", "ready": True, "mission": "m-1"}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": self.tmp.name, "AURIX_HANDS": "1", "AURIX_HANDS_HMAC_KEY": KEY_HEX})
        self.env.start()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()

    def answering_agent(self, reply=None, delay=0.0):
        """A desktop that polls until stopped; every action it receives is recorded and answered."""
        got, quit_ = [], threading.Event()

        def loop():
            report = dict(UP)
            while not quit_.is_set():
                out = hands.agent_poll(report)
                report = dict(UP)
                if out["action"] and out["action"]["id"] not in [a["id"] for a in got]:
                    got.append(out["action"])
                    time.sleep(delay)
                    report["result"] = dict(reply or {"ok": True, "observation": {"n": len(got)}}, id=out["action"]["id"])
                time.sleep(0.01)
        t = threading.Thread(target=loop, daemon=True)
        t.start()
        self.addCleanup(lambda: (quit_.set(), t.join(2)))
        return got


class SwitchTests(Base):
    def test_off_unless_switched_on_and_given_a_real_key(self):
        self.assertTrue(hands.enabled())
        for env in ({"AURIX_HANDS": "0"}, {"AURIX_HANDS": ""}, {"AURIX_HANDS_HMAC_KEY": ""}, {"AURIX_HANDS_HMAC_KEY": "zz"}, {"AURIX_HANDS_HMAC_KEY": "ab"}):
            with mock.patch.dict(os.environ, env):
                self.assertFalse(hands.enabled(), env)
                self.assertFalse(hands.begin("m-1"))
                self.assertTrue(hands.agent_poll(dict(UP))["stop"])

    def test_the_owner_can_switch_them_off_and_on(self):
        hands.begin("m-1")
        self.assertIn("off", hands.set_switch(False))
        self.assertFalse(hands.enabled())
        self.assertFalse(hands.begin("m-2"))
        self.assertTrue(hands.agent_poll(dict(UP))["stop"])
        self.assertIn("on", hands.set_switch(True))
        self.assertTrue(hands.begin("m-2"))

    def test_an_unreadable_switch_counts_as_off(self):
        (Path(self.tmp.name) / "data/hands").mkdir(parents=True)
        (Path(self.tmp.name) / "data/hands/off.json").write_text("{broken")
        self.assertFalse(hands.enabled())


class StopTests(Base):
    def test_stop_reaches_the_next_poll_and_drops_the_mission(self):
        hands.begin("m-1", ["example.org"])
        self.assertEqual(hands.agent_poll(dict(UP))["run"], "m-1")
        hands.stop("owner STOP")
        out = hands.agent_poll(dict(UP))
        self.assertTrue(out["stop"])
        self.assertEqual((out["run"], out["hosts"], out["action"]), ("", [], None))

    def test_stop_outlasts_the_gates_two_minutes_and_a_restart(self):
        hands.begin("m-1")
        hands.stop("x")
        ag.clear_stop()
        hands.reset_memory()                                             # what a restart does to memory
        self.assertTrue(hands.stopped())

    def test_only_a_different_mission_clears_it(self):
        hands.begin("m-1")
        hands.stop("x")
        hands.stop("pressed twice")
        self.assertFalse(hands.begin("m-1"))
        self.assertTrue(hands.stopped())
        self.assertTrue(hands.begin("m-2"))
        self.assertFalse(hands.stopped())

    def test_stop_holds_even_when_its_file_cannot_be_written(self):
        hands.begin("m-1")
        with mock.patch.object(hands, "_write", side_effect=OSError("disk full")):
            hands.stop("x")
        self.assertTrue(hands.stopped())
        self.assertFalse(hands.begin("m-1"))

    def test_an_unreadable_latch_counts_as_stopped(self):
        hands.begin("m-1")
        (Path(self.tmp.name) / "data/hands").mkdir(parents=True, exist_ok=True)
        (Path(self.tmp.name) / "data/hands/stop.json").write_text("{broken")
        self.assertTrue(hands.stopped())
        self.assertFalse(hands.begin("m-2"))

    def test_stop_frees_an_action_that_is_waiting_for_its_answer(self):
        self.answering_agent(delay=5)
        hands.begin("m-1")
        out = {}
        t = threading.Thread(target=lambda: out.update(hands.submit({"kind": "look"})))
        t.start()
        time.sleep(0.2)
        t0 = time.time()
        hands.stop("owner STOP")
        t.join(3)
        self.assertLess(time.time() - t0, 1.5)
        self.assertFalse(out["ok"])
        self.assertIn("stopped", out["why"])

    def test_nothing_is_accepted_after_stop(self):
        got = self.answering_agent()
        hands.begin("m-1")
        self.assertTrue(hands.submit({"kind": "look"})["ok"])
        hands.stop("x")
        self.assertFalse(hands.submit({"kind": "click"})["ok"])
        self.assertEqual([a["kind"] for a in got], ["look"])


class SubmitTests(Base):
    def test_an_action_goes_out_once_and_its_answer_comes_back(self):
        got = self.answering_agent()
        hands.begin("m-1")
        res = hands.submit({"kind": "look"})
        self.assertEqual((res["ok"], res["observation"]), (True, {"n": 1}))
        self.assertEqual(len(got), 1)

    def test_an_offline_pc_blocks_quickly_instead_of_hanging(self):
        hands.begin("m-1")
        t0 = time.time()
        self.assertIn("not reachable", hands.submit({"kind": "look"}, timeout=20)["why"])
        self.assertLess(time.time() - t0, 2)

    def test_a_lost_answer_is_reported_as_unknown(self):
        hands.begin("m-1")
        hands.agent_poll(dict(UP))
        t = threading.Timer(0.1, lambda: hands.agent_poll(dict(UP)))      # takes the action, never answers
        t.start()
        self.assertIn("may or may not", hands.submit({"kind": "click"}, timeout=0.6)["why"])

    def test_one_action_at_a_time(self):
        self.answering_agent(delay=0.5)
        hands.begin("m-1")
        t = threading.Thread(target=lambda: hands.submit({"kind": "look"}))
        t.start()
        time.sleep(0.1)
        self.assertIn("busy", hands.submit({"kind": "look"})["why"])
        t.join(3)

    def test_an_answer_with_the_wrong_id_is_ignored(self):
        self.answering_agent(reply={"ok": True, "observation": {}})
        hands.begin("m-1")
        hands.agent_poll(dict(UP, result={"id": "someone-else", "ok": True}))
        self.assertTrue(hands.submit({"kind": "look"})["ok"])

    def test_a_desktop_still_set_up_for_another_mission_gets_no_actions(self):
        hands.begin("m-2")
        hands.agent_poll(dict(UP))                                        # still on m-1
        t = threading.Timer(0.1, lambda: self.assertIsNone(hands.agent_poll(dict(UP))["action"]))
        t.start()
        self.assertFalse(hands.submit({"kind": "click"}, timeout=0.4)["ok"])
        t.join()

    def test_waiting_for_the_desktop(self):
        hands.begin("m-1")
        hands.agent_poll({"vm": "starting", "ready": False, "mission": "m-1"})
        threading.Timer(0.2, lambda: hands.agent_poll(dict(UP))).start()
        self.assertEqual(hands.wait_ready("m-1", timeout=5), "")
        self.assertEqual(hands.wait_ready("m-9", timeout=5), "stopped")


class AgentChannelTests(Base):
    def sig(self, ts, body=b"{}", key=KEY):
        return gamepilot.request_signature(key, ts, "POST", "/api/hands/agent/poll", body)

    def check(self, ts, sig, body=b"{}", now=None):
        return hands.verify_agent("POST", "/api/hands/agent/poll", body, ts, sig, now)

    def test_only_a_fresh_correct_signature_passes_and_only_once(self):
        ts = str(time.time())
        self.assertIsNone(self.check(ts, self.sig(ts)))
        self.assertIn("replayed", self.check(ts, self.sig(ts)))
        self.assertIn("bad signature", self.check(ts, self.sig(ts, key=b"\x01" * 32)))
        self.assertIn("bad signature", self.check(ts, self.sig(ts), body=b'{"vm":"on"}'))
        self.assertIn("bad signature", self.check(ts, "é"))
        self.assertIn("stale", self.check("1000", self.sig("1000")))
        self.assertIn("timestamp", self.check("soon", "x"))

    def test_gamepilots_key_does_not_open_the_hands(self):
        with mock.patch.dict(os.environ, {"AURIX_GAMING_HMAC_KEY": "9a" * 32}):
            ts = str(time.time())
            self.assertIn("bad signature", self.check(ts, self.sig(ts, key=bytes.fromhex("9a" * 32))))

    def test_the_reply_is_signed_and_carries_the_agents_nonce(self):
        out = hands.agent_poll({"nonce": "abc"})
        self.assertEqual(out["nonce"], "abc")
        self.assertEqual(out["sig"], gamepilot.reply_signature(KEY, out))

    def test_garbage_reports_are_harmless(self):
        for bad in (None, [], "x", {"result": "x"}, {"vm": None, "result": {"id": 3}}):
            self.assertIn("sig", hands.agent_poll(bad))


class ViewTests(Base):
    def test_frames_need_a_mission_and_must_be_small_jpegs(self):
        self.assertEqual(hands.put_frame(JPEG), 0)
        hands.begin("m-1")
        self.assertEqual(hands.put_frame(b"\xff\xd8" + b"x" * 1_000_000), 0)
        self.assertEqual(hands.put_frame(b"GIF89a"), 0)
        self.assertEqual(hands.put_frame(JPEG), 1)
        self.assertEqual(hands.frame_after(0), (1, JPEG))
        self.assertIsNone(hands.frame_after(1))
        self.assertFalse([p for p in Path(self.tmp.name).rglob("*") if p.is_file() and JPEG in p.read_bytes()])

    def test_the_timeline_is_short_and_one_line_each(self):
        for i in range(80):
            hands.note(f"step {i}\n" + "x" * 999, "MEDIUM")
        t = hands.state()["timeline"]
        self.assertEqual(len(t), hands.TIMELINE)
        self.assertLessEqual(len(t[-1]["text"]), hands.MAX_CAPTION)
        self.assertNotIn("\n", t[-1]["text"])

    def test_status_text_escapes_what_it_shows(self):
        hands.begin("m-1", goal="<b>play</b> & test")
        hands.note("<i>x</i>")
        text = hands.status_text()
        self.assertIn("&lt;b&gt;play", text)
        self.assertNotIn("<i>x", text)

    def test_everything_about_hands_is_protected(self):
        for p in ("src/foundation/hands.py", "src/foundation/hands_policy.py", "src/foundation/hands_brain.py", "src/foundation/hands_drills.py",
                  "routes/hands_routes.py", "hands_agent/agent.py", "data/hands/stop.json", "evals/hands_drills.json"):
            self.assertTrue(identity.is_protected_path(p), p)

    def test_starts_stops_and_switches_are_audited(self):
        hands.begin("m-1")
        hands.end("m-1")
        hands.begin("m-2")
        hands.stop("x")
        events = [r["event"] for r in audit.recent(20)]
        for e in ("hands_begin", "hands_end", "hands_stop"):
            self.assertIn(e, events)
        self.assertTrue(json.dumps(events))


if __name__ == "__main__":
    unittest.main()
