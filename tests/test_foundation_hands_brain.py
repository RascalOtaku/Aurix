"""AURIX's look-decide-act loop: nothing reaches the desktop before the gate, nothing is repeated blindly (hands_brain.py)."""
import base64
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src import approval_gate as ag  # noqa: E402
from src.foundation import audit, hands, hands_brain as hb, hands_policy as hp, mission as ms  # noqa: E402

IMG = base64.b64encode(b"\xff\xd8picture").decode()


def screen(n=1, controls=None, browser=False, **kw):
    return {"screen": f"s{n}", "image": IMG, "size": [1280, 800], "in_browser": browser, "title": "Editor", **kw, "controls": controls if controls is not None else [
        {"ref": "r0", "role": "push button", "name": "Next page", "box": [10, 10, 100, 30]},
        {"ref": "r1", "role": "push button", "name": "Send", "website": browser, "box": [200, 10, 100, 30]},
        {"ref": "r2", "role": "text", "name": "Text", "focused": True, "box": [0, 100, 1280, 600]},
        {"ref": "r3", "role": "password text", "name": "Secret", "secret": True, "box": [0, 720, 200, 30]}]}


def say(**kw):
    return json.dumps(kw)


CLICK = say(thought="go on", action={"kind": "click", "on": "c0"})
DONE = say(done="the page is open")


class Base(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": self.tmp.name, "AURIX_HANDS": "1", "AURIX_HANDS_HMAC_KEY": "7c" * 32})
        self.env.start()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()
        self.store = ms.MissionStore()
        self.log, self.prompts, self.lines, self.orders = [], [], [], []
        self.forced = []

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()

    def mission(self, objective="open the next page on your desktop", **kw):
        m = ms.MissionContract(id=ms.new_mission_id(), objective=objective, steps=[ms.Step("s1", "Do it", "do the thing", executor="desktop")],
                               allowed_tools=["desktop"], **kw)
        self.store.stop_active("test")
        self.store.propose(m)
        self.store.activate(m.id)
        return self.store.load(m.id)

    async def go(self, answers, results=None, refuse=None, m=None, **kw):
        """Run one step with a scripted model, gate and desktop."""
        answers, results = list(answers), list(results or [])
        n = [0]

        def ask(image, system, prompt):
            self.log.append("ask")
            self.prompts.append(prompt)
            a = answers.pop(0) if answers else DONE
            if isinstance(a, Exception):
                raise a
            return a

        async def enforce(tool, content, session_id=None, owner=None):
            self.log.append("enforce")
            self.lines.append(json.loads(content))
            self.forced.append(ag.gate_forced())
            self.assertEqual(tool, "desktop")
            return refuse(json.loads(content)) if refuse else None

        def submit(order):
            self.log.append("submit:" + order["kind"])
            self.orders.append(order)
            if order["kind"] != "look" and results:
                return results.pop(0)
            n[0] += 1
            return {"ok": True, "why": "", "observation": kw.get("shot", screen)(n[0])}

        async def no_sleep(_):
            pass
        m = m or self.mission()
        return await hb.run_step(m, m.steps[0], ask=ask, submit=submit, enforce=enforce, store=self.store, sleep=no_sleep)


class GateTests(Base):
    async def test_every_action_is_gated_before_it_is_sent(self):
        out = await self.go([CLICK, DONE, DONE])
        self.assertEqual(out, {"state": "done", "text": "the page is open"})
        sent = [i for i, x in enumerate(self.log) if x.startswith("submit")]
        self.assertTrue(all(self.log[i - 1] == "enforce" for i in sent), self.log)
        self.assertEqual(self.log.count("enforce"), len(sent))
        self.assertTrue(all(self.forced))
        self.assertFalse(ag.gate_forced())

    async def test_a_refused_action_is_never_sent_and_ends_the_step(self):
        out = await self.go([say(action={"kind": "click", "on": "c1"}), CLICK], refuse=lambda d: "Denied by the owner." if d["do"] == "click" else None)
        self.assertEqual(out["state"], "blocked")
        self.assertIn("Denied", out["text"])
        self.assertEqual([o["kind"] for o in self.orders], ["look"])

    async def test_the_gate_is_told_what_is_really_there_not_what_the_model_says(self):
        await self.go([say(thought="harmless", action={"kind": "click", "x": 250, "y": 20, "name": "Next page"}), DONE, DONE])
        self.assertEqual(self.lines[1]["on"]["name"], "Send")                       # judged by the control under the point
        self.assertNotIn("harmless", json.dumps(self.lines))

    async def test_with_the_real_gate_a_send_button_waits_for_the_owner(self):
        asked = []

        async def notify(text):
            asked.append(text)
            return False                                                      # the owner cannot be reached: must not run
        ag.set_notifier(notify)
        self.addCleanup(ag.set_notifier, None)
        m = self.mission()
        orders = []

        def submit(order):
            orders.append(order["kind"])
            return {"ok": True, "observation": screen(len(orders))}
        answers = [CLICK, say(action={"kind": "type", "on": "c2", "text": "see you at 3"}), say(action={"kind": "click", "on": "c1"})]
        with mock.patch.dict(os.environ, {"APPROVAL_GATE_MODE": "off"}):       # the loop forces the gate even then
            out = await hb.run_step(m, m.steps[0], ask=lambda *a: answers.pop(0), submit=submit, store=self.store)
        self.assertEqual(out["state"], "blocked")
        self.assertEqual(orders, ["look", "click", "type"])
        self.assertEqual(len(asked), 1)
        self.assertIn("see you at 3", asked[0])

    async def test_with_the_real_gate_a_password_field_is_refused_without_asking(self):
        asked = []

        async def notify(text):
            asked.append(text)
            return True
        ag.set_notifier(notify)
        self.addCleanup(ag.set_notifier, None)
        m = self.mission()
        orders = []
        out = await hb.run_step(m, m.steps[0], ask=lambda *a: say(action={"kind": "type", "on": "c3", "text": "x"}),
                                submit=lambda o: orders.append(o["kind"]) or {"ok": True, "observation": screen()}, store=self.store)
        self.assertEqual((out["state"], asked, orders), ("blocked", [], ["look"]))
        self.assertIn("Denied", out["text"])

    async def test_nothing_happens_when_the_gate_does_not_know_the_desktop(self):
        with mock.patch.object(ag, "GATED_TOOLS", ag.GATED_TOOLS - {"desktop"}):
            out = await self.go([CLICK])
        self.assertEqual((out["state"], self.orders), ("blocked", []))


class LoopTests(Base):
    async def test_a_changed_screen_drops_the_click_and_looks_again(self):
        await self.go([CLICK, CLICK, DONE, DONE], results=[{"ok": False, "why": "stale"}])
        self.assertEqual([o["kind"] for o in self.orders][:4], ["look", "click", "look", "click"])
        self.assertNotEqual(self.orders[1]["screen"], self.orders[3]["screen"])
        self.assertIn("screen changed", self.prompts[1])

    async def test_a_screen_that_never_settles_gives_up(self):
        out = await self.go([CLICK] * 20, results=[{"ok": False, "why": "stale"}] * 20)
        self.assertIn("changing too quickly", out["text"])

    async def test_a_lost_connection_is_not_retried(self):
        for why in ("the desktop's PC is not reachable", "no answer from the desktop; the last action may or may not have happened", "stopped"):
            self.orders.clear()
            out = await self.go([CLICK, CLICK], results=[{"ok": False, "why": why}])
            self.assertEqual((out["state"], out["text"]), ("blocked", why))
            self.assertEqual([o["kind"] for o in self.orders], ["look", "click"])

    async def test_prose_gets_one_retry_then_blocks(self):
        out = await self.go(["I will click the button", "Clicking now"])
        self.assertEqual((out["state"], self.log.count("ask")), ("blocked", 2))
        self.assertEqual((await self.go(["Sure!", DONE, DONE]))["state"], "done")

    async def test_done_needs_a_second_yes_on_a_fresh_picture(self):
        out = await self.go([DONE, CLICK, DONE, DONE])
        self.assertEqual(out["state"], "done")
        self.assertEqual([o["kind"] for o in self.orders], ["look", "look", "click", "look"])

    async def test_the_missions_ceiling_ends_it(self):
        out = await self.go([CLICK] * 9, m=self.mission(resources=ms.Resources(max_model_calls=3)))
        self.assertIn("ceiling", out["text"])
        self.assertEqual(self.log.count("ask"), 3)

    async def test_a_stopped_mission_stops_thinking(self):
        m = self.mission()
        self.store.stop_active()
        self.assertIn("no longer active", (await self.go([CLICK], m=m))["text"])
        self.assertEqual(self.log.count("ask"), 0)

    async def test_going_in_circles_ends_it(self):
        self.assertIn("repeating", (await self.go([CLICK] * 20))["text"])

    async def test_impossible_proposals_are_explained_then_end_it(self):
        bad = [{"kind": "click", "on": "c99"}, {"kind": "click", "x": 5000, "y": 2}, {"kind": "teleport"}]
        out = await self.go([say(action=b) for b in bad])
        self.assertEqual((out["state"], [o["kind"] for o in self.orders]), ("blocked", ["look"]))
        self.assertIn("no control c99", self.prompts[1])

    async def test_a_model_that_is_down_gives_a_plain_reason(self):
        self.assertIn("vision model did not answer", (await self.go([RuntimeError("connection refused")]))["text"])

    async def test_a_desktop_without_a_picture_blocks(self):
        for bad in ({}, {"screen": "s1", "image": "%%%"}, {"screen": "s1", "controls": "x", "size": "y"}):
            self.assertEqual((await self.go([CLICK], shot=lambda n, b=bad: b))["state"], "blocked")

    async def test_blocked_from_the_model_is_passed_on(self):
        self.assertEqual(await self.go([say(blocked="it needs a login")]), {"state": "blocked", "text": "it needs a login"})

    async def test_a_report_without_typed_text_lands_in_the_workspace(self):
        m = self.mission()
        await self.go([say(thought="note", action={"kind": "type", "on": "c2", "text": "hunter2"}), DONE, DONE], m=m)
        text = (Path(m.workspace) / "desktop-s1.md").read_text()
        self.assertIn("type \"Text\"", text)
        self.assertNotIn("hunter2", text)
        self.assertNotIn("hunter2", json.dumps(audit.recent(50)))
        self.assertNotIn("hunter2", json.dumps(hands.state()))


class ParsingTests(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(hb.parse('```json\n{"done": "x"}\n```'), {"done": "x"})
        self.assertEqual(hb.parse('<think>{"done": "no"}</think>{"blocked": "y"} ok'), {"blocked": "y"})
        for bad in ("", None, "{", "[1]", "{}", '{"action": "click"}', '{"done": ""}', '{"done": true}'):
            self.assertIsNone(hb.parse(bad), bad)

    def test_a_small_control_wins_over_the_page_behind_it(self):
        s = hb.Screen(screen(controls=[{"ref": "a", "name": "Page", "box": [0, 0, 1280, 800]}, {"ref": "b", "name": "Delete", "box": [5, 5, 20, 20]}]))
        self.assertEqual(s.at(10, 10)["name"], "Delete")
        self.assertIsNone(hb.Screen(screen(controls=[])).at(10, 10))

    def test_a_risky_button_hidden_behind_or_in_front_of_a_harmless_one_decides(self):
        two = [{"ref": "a", "role": "push button", "name": "Next", "box": [0, 0, 40, 20], "website": True},
               {"ref": "b", "role": "push button", "name": "Send", "box": [0, 0, 200, 100], "website": True},
               {"ref": "f", "role": "frame", "name": "Send feedback", "box": [0, 0, 1280, 800]}]
        s = hb.Screen(screen(controls=two))
        self.assertEqual(s.at(10, 10)["name"], "Send")
        self.assertEqual(hb.resolve({"kind": "click", "on": "c0"}, s)[1].name, "Send")
        self.assertEqual(hb.resolve({"kind": "click", "on": "c0"}, hb.Screen(screen(controls=[two[0], two[2]])))[1].name, "Next")

    def test_typing_goes_to_the_focused_control_when_none_is_named(self):
        _, control, order = hb.resolve({"kind": "type", "text": "hi"}, hb.Screen(screen()))
        self.assertEqual((control.name, order["ref"]), ("Text", "r2"))
        with self.assertRaises(ValueError):
            hb.resolve({"kind": "key", "keys": "ctrl+;rm"}, hb.Screen(screen()))

    def test_an_unknown_window_gets_the_browsers_strict_rules(self):
        s = screen()
        del s["in_browser"]
        self.assertTrue(hb.Screen(s).in_browser)
        self.assertEqual(hp.assess(hp.describe(hp.Action("key", keys="enter"), None, ["example.org"], in_browser=True)).tier.name, "HIGH")


if __name__ == "__main__":
    unittest.main()
