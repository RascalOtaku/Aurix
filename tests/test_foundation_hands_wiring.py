"""AURIX's hands inside missions: the desktop executor, STOP, Telegram words, the pack and the contract."""
import asyncio
import base64
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src import approval_gate as ag  # noqa: E402
from src.foundation import audit, autonomy, capabilities as cap, commands, fastlane, hands, mission as ms, planner, runner, vision  # noqa: E402

NOTHING = dict(env={}, which=lambda b: None, find_spec=lambda m: None, authorizations={}, probe=lambda h, p: False)
GOAL = "on your desktop, read example.org and write a note about it"
SHOT = {"image": base64.b64encode(b"\xff\xd8x").decode(), "size": [1280, 800], "in_browser": False, "title": "Editor",
        "controls": [{"ref": "r0", "role": "push button", "name": "Next", "box": [0, 0, 9, 9]}, {"ref": "r1", "role": "push button", "name": "Send", "box": [20, 0, 9, 9]}]}


def say(**kw):
    return json.dumps(kw)


class Base(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": self.tmp.name, "AURIX_HANDS": "1", "AURIX_HANDS_HMAC_KEY": "7c" * 32,
                                                "AURIX_HANDS_MODEL": "test-vl"})
        self.env.start()
        ag.reset_state()
        audit._heads.clear()
        hands.reset_memory()
        self.store, self.said, self.prompts = ms.MissionStore(), [], []
        self.quit = threading.Event()
        self.done = []

    def tearDown(self):
        self.quit.set()
        self.env.stop()
        self.tmp.cleanup()
        ag.reset_state()
        ag.set_notifier(None)
        audit._heads.clear()
        hands.reset_memory()

    async def notify(self, text, *a):
        self.said.append(text)
        return True

    async def agent(self, prompt):
        self.prompts.append(prompt)
        return "MISSION COMPLETE: verified"

    def desktop(self, hold=0.0):
        """A pretend host agent on its own thread, talking to the real relay."""
        def loop():
            result, n = None, 0
            while not self.quit.is_set():
                out = hands.agent_poll({"vm": "on", "ready": True, "mission": out_run[0], "result": result})
                out_run[0], result = out["run"], None
                a = out["action"]
                if a and a["id"] not in seen:
                    seen.add(a["id"])
                    self.done.append(a["kind"])
                    time.sleep(hold if a["kind"] != "look" else 0)
                    n += 1
                    result = {"id": a["id"], "ok": True, "observation": dict(SHOT, screen=f"s{n}")}
                time.sleep(0.01)
        out_run, seen = [""], set()
        threading.Thread(target=loop, daemon=True).start()

    def model(self, *answers):
        answers = list(answers)
        p = mock.patch.object(vision, "ask_raw", side_effect=lambda *a: answers.pop(0) if answers else say(done="seen"))
        p.start()
        self.addCleanup(p.stop)

    async def mission(self, goal=GOAL):
        m = await planner.propose_mission(goal, store=self.store, **NOTHING)
        self.store.activate(m.id)
        return self.store.load(m.id)

    def runner(self, m, cls=runner.MissionRunner, **kw):
        return cls(m.id, self.agent, self.notify, store=self.store, **NOTHING, **kw)


class PackTests(Base):
    async def test_the_plan_uses_the_desktop_and_says_so_before_approval(self):
        m = await planner.propose_mission(GOAL, store=self.store, **NOTHING)
        self.assertEqual([s.executor for s in m.steps], ["desktop"])
        self.assertIn("desktop", m.allowed_tools)
        text = ms.render_proposal(m)
        self.assertIn("Sites it may open: example.org", text)
        self.assertNotIn("desktop", (await planner.draft_mission("write a script that sorts files", **NOTHING)).allowed_tools)

    async def test_it_always_needs_an_approval_tap(self):
        m = await planner.propose_mission(GOAL, store=self.store, sandboxed=True, **NOTHING)
        self.assertFalse(fastlane.check(m)[0])
        self.assertFalse(next(p for p in cap.PACKS if p.id == "desktop_work").standing_ok)

    def test_ordinary_goals_do_not_match(self):
        for goal in ("clean up my desktop folder", "write a desktop app", "research desktop GPUs", "back up the desktop PC"):
            self.assertNotIn("desktop_work", [p.id for p in cap.match_packs(goal)], goal)

    def test_a_contract_with_a_desktop_step_is_signed_with_it(self):
        a = ms.MissionContract("m-1", "x", steps=[ms.Step("s1", "t")])
        b = ms.MissionContract("m-1", "x", steps=[ms.Step("s1", "t", executor="desktop")])
        self.assertNotEqual(a.compute_hash(), b.compute_hash())
        self.assertEqual(a.terms()["steps"], [["s1", "t", ""]])                 # older missions keep their hash


class RunnerTests(Base):
    async def test_a_desktop_step_runs_on_the_desktop(self):
        self.desktop()
        self.model(say(thought="next", action={"kind": "click", "on": "c0"}))
        m = await self.mission()
        self.assertEqual(await self.runner(m).run(), "completed")
        self.assertEqual(self.done, ["look", "click", "look"])
        self.assertEqual(len(self.prompts), 1)                                  # only the final check used the chat agent
        self.assertTrue(any("/hands" in s for s in self.said))
        self.assertEqual(hands.state()["mission"], "")                          # handed back afterwards
        self.assertTrue(audit.verify().ok)

    async def test_it_never_falls_back_to_the_chat_agent(self):
        for env in ({"AURIX_HANDS": "0"}, {"AURIX_HANDS_MODEL": "", "AURIX_VISION_MODEL": ""}):
            with mock.patch.dict(os.environ, env):
                m = await self.mission()
                self.assertEqual(await self.runner(m).run(), "blocked")
                self.store.stop_active()
        self.assertEqual(self.prompts, [])

    async def test_an_unreachable_desktop_blocks_with_the_reason(self):
        m = await self.mission()
        with mock.patch.object(hands, "wait_ready", return_value="the desktop's PC is not reachable"):
            self.assertEqual(await self.runner(m).run(), "blocked")
        self.assertIn("not reachable", self.store.load(m.id).steps[0].evidence)

    async def test_the_thinking_runner_does_not_retry_a_desktop_step(self):
        self.desktop()
        self.model(say(blocked="the editor crashed"))
        thought = []

        async def llm(*a):
            thought.append(a)
            return "APPROACH: click it again"
        m = await self.mission()
        self.assertEqual(await self.runner(m, autonomy.AutonomousRunner, llm=llm).run(), "blocked")
        self.assertEqual(thought, [])


class StopTests(Base):
    def foundation(self):
        return commands.Foundation(self.agent, self.notify, store=self.store, **NOTHING)

    async def until(self, cond):
        for _ in range(300):
            if cond():
                return
            await asyncio.sleep(0.01)
        self.fail("timed out")

    async def test_stop_halts_the_desktop_mid_action(self):
        self.desktop(hold=30)
        self.model(say(action={"kind": "click", "on": "c0"}))
        f, m = self.foundation(), await self.mission()
        f.runner_task = asyncio.create_task(self.runner(m).run())
        await self.until(lambda: "click" in self.done)
        t0 = time.time()
        reply = await f.handle("stop")
        self.assertLess(time.time() - t0, 1)
        self.assertIn("desktop is being switched off", reply)
        self.assertTrue(hands.stopped())
        await asyncio.wait([f.runner_task], timeout=3)
        self.assertTrue(f.runner_task.done())
        self.assertEqual(self.store.load(m.id).status, ms.MissionStatus.STOPPED)
        self.assertTrue(hands.agent_poll({"vm": "on"})["stop"])

    async def test_stop_while_an_approval_is_waiting_runs_nothing(self):
        self.desktop()
        ag.set_notifier(self.notify)
        self.model(say(action={"kind": "click", "on": "c1"}))
        f, m = self.foundation(), await self.mission()
        f.runner_task = asyncio.create_task(self.runner(m).run())
        await self.until(ag.pending_ids)
        await f.handle("stop")
        await asyncio.wait([f.runner_task], timeout=3)
        self.assertEqual((self.done, ag.pending_ids()), (["look"], []))

    async def test_stop_without_a_desktop_mission_says_nothing_about_it(self):
        self.assertNotIn("desktop", await self.foundation().handle("stop"))

    async def test_telegram_words(self):
        f = self.foundation()
        for words, kind in (("hands", "hands_status"), ("Hands off", "hands_off"), ("/hands on", "hands_on")):
            self.assertEqual(commands.parse(words)[0], kind)
        self.assertNotEqual((commands.parse("hands off the wheel") or ("",))[0], "hands_off")
        self.assertIn("Hands", await f.handle("hands_status"))
        self.assertIn("off", await f.handle("hands_off"))
        self.assertFalse(hands.enabled())
        self.assertIn("on", await f.handle("hands_on"))
        self.assertTrue(hands.enabled())


class ModelCallTests(Base):
    def test_an_outage_is_an_error_not_an_answer(self):
        with self.assertRaises(RuntimeError):
            vision.ask_raw(b"x", "s", "p", post=mock.Mock(side_effect=OSError("down")))
        post = mock.Mock(return_value={"message": {"content": '{"done": "x"}'}})
        self.assertEqual(vision.ask_raw(b"x", "s", "p", post=post), '{"done": "x"}')
        self.assertEqual(post.call_args.args[1]["model"], "test-vl")


if __name__ == "__main__":
    unittest.main()
