"""Dec 23 screen-panel test: secrets in chat, placeholder paths, ssh after no-route, ping risk, dropped cases, step order."""
import asyncio
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src import approval_gate as ag  # noqa: E402
from src.foundation import hygiene as hy  # noqa: E402
from src.foundation import planner  # noqa: E402
from src.foundation.risk import RiskTier, assess_bash  # noqa: E402

TG = "tg-session-id"


class HygieneTests(unittest.TestCase):
    def test_secret_asks(self):
        self.assertTrue(hy.asks_for_secret("What is the password (or app-specific token) for jw@gmail.com?"))
        self.assertTrue(hy.asks_for_secret("Choices: I will provide the password / I will provide an app-specific token"))
        self.assertTrue(hy.asks_for_secret("Can you send me your API key?"))
        self.assertFalse(hy.asks_for_secret("Please don't send me your password?"))
        self.assertFalse(hy.asks_for_secret("Your password reset email from Google arrived."))
        self.assertFalse(hy.asks_for_secret("What is the IP of the Pi?"))

    def test_placeholders(self):
        self.assertEqual(hy.placeholder_in("ssh -i /path/to/private/key jw@10.0.0.75"), "/path/to/private/key")
        self.assertTrue(hy.placeholder_in("ssh <your-host>"))
        self.assertTrue(hy.placeholder_in("export OPENAI_KEY=YOUR_API_KEY"))
        self.assertIsNone(hy.placeholder_in("ssh jw@10.0.0.75 'dmesg; journalctl -b -e'"))
        self.assertIsNone(hy.placeholder_in("ls ~/.ssh && cat notes.txt"))

    def test_hosts(self):
        self.assertEqual(hy.remote_hosts("ssh -i ~/.ssh/id_ed25519 -p 22 jw@10.0.0.75 'dmesg'"), ["10.0.0.75"])
        self.assertEqual(hy.remote_hosts("scp a.txt pi@raspberrypi.local:/tmp/"), ["raspberrypi.local"])
        self.assertEqual(hy.probed_hosts("ping -c 4 10.0.0.75"), ["10.0.0.75"])
        self.assertEqual(hy.unreachable("ssh: connect to host 10.0.0.75 port 22: No route to host"), "No route to host")
        self.assertTrue(hy.reached("64 bytes from 10.0.0.75: icmp_seq=1 ttl=64"))

    def test_mask(self):
        self.assertEqual(hy.mask_email("sign into jacksonwcurry@gmail.com"), "sign into ja•••@gmail.com")
        self.assertEqual(hy.mask_email("a@b.com and me@x.org", only=["me@x.org"]), "a@b.com and me•••@x.org")
        self.assertEqual(hy.mask_email("me@x.org", only=[]), "me@x.org")

    def test_ping_is_low(self):
        self.assertEqual(assess_bash("ping -c 4 10.0.0.75").tier, RiskTier.LOW)
        self.assertEqual(assess_bash("traceroute 10.0.0.75").tier, RiskTier.LOW)
        self.assertEqual(assess_bash("nslookup aurix.local").tier, RiskTier.LOW)
        self.assertEqual(assess_bash("ping 10.0.0.75").tier, RiskTier.MEDIUM)      # never returns
        self.assertEqual(assess_bash("ping -f -c 9 10.0.0.75").tier, RiskTier.HIGH)  # flood
        self.assertEqual(assess_bash("ping -c 4 h; ssh h").tier, RiskTier.HIGH)

    def test_planner_screens_steps(self):
        s = planner.screen_step({"title": "ASK OWNER: What is the password (or app-specific token) for x@gmail.com?",
                                 "description": "", "capabilities": [], "success_check": ""})
        self.assertEqual(s["title"], "Hand the sign-in to the owner")
        s = planner.screen_step({"title": "Ask owner: details of mission m-c48064", "description": "",
                                 "capabilities": [], "success_check": ""})
        self.assertTrue(s["title"].startswith("Look up:"))
        s = planner.screen_step({"title": "Ask owner: which game should I start with", "description": "",
                                 "capabilities": [], "success_check": ""})
        self.assertTrue(s["title"].startswith("Ask owner"))

    def test_telegram_backstop(self):
        from services.telegram.service import TelegramService
        with mock.patch.dict(os.environ, {"OWNER_EMAILS": "jw@gmail.com"}):
            out = TelegramService.screen_outgoing("For c-1: What is the password for jw@gmail.com?")
            self.assertIn("held back", out)
            self.assertNotIn("What is the password", out)
            self.assertEqual(TelegramService.screen_outgoing("Plan for jw@gmail.com"), "Plan for jw•••@gmail.com")


class GateTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._env = mock.patch.dict(os.environ, {"TELEGRAM_AGENT_SESSION_ID": TG, "AURIX_PROJECT_ROOT": self._tmp.name,
                                                 "APPROVAL_GATE_MODE": "telegram"})
        self._env.start()
        ag.reset_state()
        self.sent = []

        async def notifier(text):
            self.sent.append(text)
            return True
        ag.set_notifier(notifier)

    def tearDown(self):
        ag.set_notifier(None)
        ag.reset_state()
        self._env.stop()
        self._tmp.cleanup()

    async def _wait_pending(self, n=1):
        for _ in range(200):
            if len(ag.pending_ids()) >= n:
                return
            await asyncio.sleep(0)

    async def test_ping_runs_without_asking(self):
        self.assertIsNone(await ag.enforce("bash", "ping -c 4 10.0.0.75", TG))
        self.assertEqual(self.sent, [])

    async def test_placeholder_refused_without_paging(self):
        r = await ag.enforce("bash", "ssh -i /path/to/private/key jw@10.0.0.75", TG)
        self.assertIn("placeholder", r)
        self.assertEqual(self.sent, [])

    async def test_no_more_ssh_after_no_route(self):
        ag.note_result("bash", "ssh jw@10.0.0.75", {"error": "ssh: connect to host 10.0.0.75 port 22: No route to host",
                                                    "exit_code": 255})
        r = await ag.enforce("bash", "ssh jw@10.0.0.75 'dmesg; journalctl -b -e'", TG)
        self.assertIn("did not answer", r)
        self.assertEqual(self.sent, [])
        ag.note_result("bash", "ping -c 4 10.0.0.75", {"output": "64 bytes from 10.0.0.75: icmp_seq=1", "exit_code": 0})
        self.assertIsNone(ag.unreachable_host("ssh jw@10.0.0.75"))

    async def test_failed_ping_blocks_ssh(self):
        ag.note_result("bash", "ping -c 4 10.0.0.75", {"output": "4 packets transmitted, 0 received, 100% packet loss",
                                                       "exit_code": 1})
        self.assertIn("did not answer", await ag.enforce("bash", "ssh jw@10.0.0.75", TG))

    async def test_later_step_waits_for_earlier(self):
        first = asyncio.create_task(ag.enforce("bash", "rm -rf /tmp/a", TG))
        await self._wait_pending()
        second = await ag.enforce("bash", "ssh jw@10.0.0.75", TG)
        self.assertIn("earlier step", second)
        self.assertEqual(len(self.sent), 1)
        ag.handle_command("deny", "all")
        await first

    async def test_drop_cancels_pending_and_refuses_new(self):
        with ag.approval_scope("case:c-4ef257"):
            t = asyncio.create_task(ag.enforce("bash", "ssh jw@10.0.0.75", TG))
        await self._wait_pending()
        ids = ag.cancel_scope("case:c-4ef257")
        self.assertEqual(len(ids), 1)
        self.assertIn("Denied", await t)
        with ag.approval_scope("case:c-4ef257"):
            r = await ag.enforce("bash", "ssh -p 2222 jw@10.0.0.75", TG)
        self.assertIn("dropped", r)
        self.assertEqual(len(self.sent), 1)

    async def test_mission_end_cancels_its_approvals(self):
        from src.foundation import mission as ms
        store = ms.MissionStore()
        m = ms.MissionContract(id="m-abc123", objective="x", session_id=TG)
        store.save(m)
        with ag.approval_scope("mission:m-abc123"):
            t = asyncio.create_task(ag.enforce("bash", "rm -rf /tmp/z", TG))
        await self._wait_pending()
        store.finish(m, ms.MissionStatus.STOPPED, "owner")
        self.assertIn("Denied", await t)


if __name__ == "__main__":
    unittest.main()
