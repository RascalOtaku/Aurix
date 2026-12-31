"""What used to stall or silently drop upgrades in the upgrade lane, one test per cause: an idea that never works, a module that can never be sent,
a taken test-file name, a file that moved under a waiting proposal, an approval nobody picks up, a deploy that was cut off, and a local model that
only saw the end of the file. Also: every stop leaves a stage and a reason the owner can read. The safety rules themselves are asserted unchanged."""
import importlib.util
import json
import sys
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import test_foundation_upgrades as base  # noqa: E402
from src.foundation import audit, identity, teacher, upgrades, workers  # noqa: E402

GOOD, NEW_TEST, TOY = base.GOOD, base.NEW_TEST, base.TOY
fake_post, sandbox_ok, agent, KEY = base.fake_post, base.sandbox_ok, base.agent, base.KEY
NOT_ALLOWED = {"title": "x", "why": "y", "files": [{"path": "scripts/evil.py", "content": "x = 1\n"}]}
TOY_ITEM = {"kind": "review", "id": "src/foundation/toy.py", "paths": ["src/foundation/toy.py"], "text": "Review toy.py"}


class IdeaTests(base._Base):
    def setUp(self):
        super().setUp()
        self.on(12)

    def test_an_idea_that_keeps_failing_is_set_aside_and_the_line_moves_on(self):
        upgrades.add_idea("make toy.py shout")
        bid = upgrades.backlog()[0]["id"]
        for _ in range(upgrades.IDEA_MAX_TRIES):
            self.assertEqual(upgrades.next_item()["id"], bid)
            upgrades.run_once(fake_post(NOT_ALLOWED), sandbox_ok())
        self.assertEqual(upgrades.next_item()["kind"], "review")                              # before: this idea came up for ever
        [b] = upgrades.backlog()
        self.assertEqual(b["status"], "parked")
        self.assertIn("not a path I may create", b["why"])
        last = upgrades.tick(background=False)[-1]
        self.assertIn("set it aside", last)
        self.assertIn("set aside", upgrades.status_text())

    def test_a_fresh_idea_goes_before_one_that_already_failed(self):
        upgrades.add_idea("make toy.py shout")
        upgrades.run_once(fake_post(NOT_ALLOWED), sandbox_ok())
        upgrades.add_idea("make other.py count higher")
        self.assertIn("other.py", upgrades.next_item()["text"])

    def test_an_outage_never_uses_up_an_ideas_tries(self):
        upgrades.add_idea("make toy.py shout")
        for _ in range(upgrades.IDEA_MAX_TRIES + 1):
            upgrades.run_once(lambda *a: (500, {}), sandbox_ok())                              # the model is down
            upgrades.run_once(fake_post(GOOD), lambda *a: {"error": "sandbox unreachable"})   # the sandbox is down
        [b] = upgrades.backlog()
        self.assertEqual((b["status"], b.get("tries", 0)), ("open", 0))

    def test_a_file_too_long_for_the_local_model_does_count(self):
        upgrades.add_idea("make toy.py shout")
        with mock.patch.object(upgrades, "_call_engineer", return_value=(None, "x: the file is too long for the local model (needs about 60000 tokens, limit 16384)")):
            for _ in range(upgrades.IDEA_MAX_TRIES):
                upgrades.run_once(fake_post(GOOD), sandbox_ok())
        self.assertEqual(upgrades.backlog()[0]["status"], "parked")

    def test_an_idea_that_crashes_the_draft_does_not_block_the_line_either(self):
        upgrades.add_idea("make toy.py shout")
        with mock.patch.object(upgrades, "_context", side_effect=RuntimeError("boom")):
            for _ in range(upgrades.IDEA_MAX_TRIES):
                self.assertIn("crashed", upgrades.run_once(fake_post(GOOD), sandbox_ok()))
        self.assertEqual(upgrades.backlog()[0]["status"], "parked")


class PrivateFileTests(base._Base):
    def setUp(self):
        super().setUp()
        self.on(12)

    def test_a_module_that_may_not_be_sent_is_never_picked_so_it_wastes_no_turn(self):
        (self.app / "src/foundation/other.py").write_text("X = 1  # set in .env\n")
        self.assertEqual({upgrades.next_item()["id"] for _ in range(3)}, {"src/foundation/toy.py"})
        self.assertEqual(upgrades.private_files(), ["src/foundation/other.py"])
        self.assertIn("1 module", upgrades.status_text())

    def test_only_the_private_test_file_is_left_out_not_the_whole_module(self):
        t = self.app / "tests/test_foundation_toy.py"
        t.write_text(t.read_text() + "# writes a fake .env\nMARK = 1\n")
        text, refused = upgrades._context(TOY_ITEM)
        self.assertIsNone(refused)
        self.assertIn("def double(x)", text)
        self.assertNotIn("MARK = 1", text)                                                    # the rule still holds: that text never leaves
        self.assertNotIn("fake .env", text)

    def test_an_idea_about_a_private_module_is_still_refused_with_the_reason_kept(self):
        (self.app / "src/foundation/toy.py").write_text(TOY + "# reads .env\n")
        upgrades.add_idea("make toy.py shout")
        post = mock.Mock()
        upgrades.run_once(post, sandbox_ok())
        post.assert_not_called()
        [b] = upgrades.backlog()
        self.assertEqual(b["status"], "parked")                                               # trying again cannot help
        self.assertEqual(upgrades.attempts()[-1]["stage"], "choosing")
        self.assertIn(".env", upgrades.attempts()[-1]["why"])


class NameTakenTests(base._Base):
    def test_a_taken_test_name_is_said_plainly_and_repaired_without_overwriting_it(self):
        self.on()
        taken = self.app / "tests/test_upgrade_toy.py"
        taken.write_text("KEEP = 1\n")
        changes, why = upgrades.build_changes(GOOD, self.app)
        self.assertIsNone(changes)
        self.assertIn("already taken", why)
        self.assertIn("different name", upgrades.repair_hint(why))
        fixed = json.loads(json.dumps(GOOD))
        fixed["files"][1]["path"] = "tests/test_upgrade_toy_plural.py"
        p, why = upgrades.draft(TOY_ITEM, fake_post(GOOD, fixed), sandbox_ok())
        self.assertIsNotNone(p, why)
        self.assertEqual(taken.read_text(), "KEEP = 1\n")


class ReasonTests(base._Base):
    def setUp(self):
        super().setUp()
        self.on(12)

    def last(self):
        a = upgrades.attempts()[-1]
        return a["stage"], a["why"]

    def test_every_way_to_stop_leaves_a_stage_and_a_reason(self):
        upgrades.draft(TOY_ITEM, lambda *a: (500, {}), sandbox_ok())
        self.assertEqual(self.last()[0], "drafting")
        upgrades.draft(TOY_ITEM, fake_post({"files": []}), sandbox_ok())
        self.assertEqual(self.last(), ("drafting", "nothing worth changing"))
        upgrades.draft(TOY_ITEM, fake_post(NOT_ALLOWED), sandbox_ok())
        self.assertEqual(self.last()[0], "checks")
        upgrades.draft(TOY_ITEM, fake_post("not json"), sandbox_ok())
        self.assertEqual(self.last()[0], "checks")
        upgrades.draft(TOY_ITEM, fake_post(GOOD), sandbox_ok(after_failed=["test_x (t.T)"]))
        self.assertEqual(self.last()[0], "testing")
        self.assertIn("test_x", self.last()[1])
        p, _ = upgrades.draft(TOY_ITEM, fake_post(GOOD), sandbox_ok())
        n = len(upgrades.attempts())
        self.assertEqual(n, 5)                                                                 # a success is not a stop
        upgrades.decline(p["id"])
        self.assertEqual(self.last(), ("your answer", "you said no"))
        text = upgrades.status_text()
        self.assertIn("Where upgrades stopped", text)
        self.assertIn("checks 2", text)
        self.assertEqual(upgrades.panel()["stops"][0]["stage"], "your answer")
        self.assertTrue(all(r.get("why") for r in audit.recent(60) if r["event"] in ("upgrade_discarded", "upgrade_draft_failed", "upgrade_skipped")))

    def test_the_status_says_why_nothing_is_being_drafted(self):
        self.assertIn("Next draft: due now", upgrades.status_text())
        for name in ("a", "b"):
            g = json.loads(json.dumps(GOOD))
            g["files"][1]["path"] = f"tests/test_upgrade_toy_{name}{name}{name}.py"
            upgrades.draft(TOY_ITEM, fake_post(g), sandbox_ok())
        self.assertIn("on hold until you answer", upgrades.status_text())
        with mock.patch.object(upgrades.threading, "Thread") as th:
            upgrades.tick(background=True)
            th.assert_not_called()                                                             # the limit on waiting proposals is unchanged

    def test_the_reason_list_stays_short(self):
        for _ in range(upgrades.MAX_ATTEMPTS + 20):
            upgrades._stop(TOY_ITEM, "checks", "x")
        self.assertEqual(len(upgrades.attempts()), upgrades.MAX_ATTEMPTS)


class WaitingTests(base._Base):
    def setUp(self):
        super().setUp()
        self.on(12)
        self.p, why = upgrades.draft(TOY_ITEM, fake_post(GOOD), sandbox_ok())
        self.assertIsNotNone(self.p, why)

    def test_a_proposal_whose_file_moved_is_retired_so_it_stops_holding_a_place(self):
        self.assertEqual(upgrades.tick(background=False), [])
        (self.app / "src/foundation/toy.py").write_text(TOY + "# moved on\n")
        [msg] = upgrades.tick(background=False)
        self.assertIn("out of date", msg)
        self.assertEqual(upgrades.load(self.p["id"])["status"], "stale")
        self.assertIn("toy.py", upgrades.attempts()[-1]["why"])
        self.assertEqual(upgrades.tick(background=False), [])
        self.assertIn("nothing to approve", upgrades.approve(self.p["id"]))

    def test_a_retired_idea_goes_back_in_the_line(self):
        upgrades.add_idea("make toy.py shout")
        g = json.loads(json.dumps(GOOD))
        g["files"][1]["path"] = "tests/test_upgrade_toy_shout.py"
        upgrades.run_once(fake_post(g), sandbox_ok())
        self.assertEqual(upgrades.backlog()[0]["status"], "done")
        (self.app / "src/foundation/toy.py").write_text(TOY + "# moved on\n")
        upgrades.tick(background=False)
        self.assertEqual(upgrades.backlog()[0]["status"], "open")

    def test_approving_a_moved_proposal_says_so_at_once_and_signs_nothing(self):
        (self.app / "src/foundation/toy.py").write_text(TOY + "# moved on\n")
        self.assertIn("out of date", upgrades.approve(self.p["id"]))
        self.assertFalse((self.up / "approved").exists())

    def test_an_approval_nobody_picks_up_is_said_once_then_closed(self):
        t0 = time.time()
        upgrades.approve(self.p["id"], now=t0)
        self.assertEqual(upgrades.tick(now=t0 + 600, background=False), [])
        [msg] = upgrades.tick(now=t0 + 3600, background=False)
        self.assertIn("has not picked it up", msg)
        self.assertEqual(upgrades.tick(now=t0 + 7200, background=False), [])
        self.assertEqual(upgrades.load(self.p["id"])["status"], "approved")
        [msg] = upgrades.tick(now=t0 + 26 * 3600, background=False)                            # the signed approval ran out at 24 h
        self.assertIn("not applied", msg)
        self.assertEqual(upgrades.load(self.p["id"])["status"], "failed")
        self.assertEqual(upgrades.attempts()[-1]["stage"], "applying")

    def test_a_result_that_arrives_late_still_wins_over_the_timeout(self):
        t0 = time.time()
        upgrades.approve(self.p["id"], now=t0)
        (self.up / "results").mkdir(parents=True, exist_ok=True)
        (self.up / "results" / f"{self.p['id']}.json").write_text(json.dumps({"id": self.p["id"], "status": "applied", "detail": "ok"}))
        [msg] = upgrades.tick(now=t0 + 26 * 3600, background=False)
        self.assertIn("Upgrade live", msg)


class InterruptedDeployTests(base._Base):
    """The server lost power or restarted between writing the new files and the end of the deploy."""
    approved = base.HostAgentTests.approved

    def setUp(self):
        super().setUp()
        self.src = Path(self.tmp.name) / "src_host"
        base.make_tree(self.src)
        patcher = mock.patch.object(agent, "deploy", return_value={"ok": True, "out": "DEPLOY OK: the new build is healthy."})
        self.deploy = patcher.start()
        self.addCleanup(patcher.stop)

    def cut_off(self):
        self.deploy.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            agent.process_approved(KEY)
        self.deploy.side_effect = None
        self.assertIn("items %d", (self.src / "src/foundation/toy.py").read_text())

    def test_it_starts_over_from_the_original_files(self):
        self.approved()
        self.cut_off()
        [res] = agent.process_approved(KEY)
        self.assertEqual(res["status"], "applied", res)
        self.assertEqual((self.up / "backups/u-00a1b2/src/foundation/toy.py").read_text(), TOY)   # the backup is still the real original

    def test_an_expired_one_is_refused_and_the_old_code_is_back(self):
        item = self.approved()
        self.cut_off()
        item["expires"] = (datetime.now().astimezone() - timedelta(hours=1)).isoformat(timespec="seconds")
        item["sig"] = agent.sign(KEY, item)
        (self.up / "approved/u-00a1b2.json").write_text(json.dumps(item))
        [res] = agent.process_approved(KEY)
        self.assertEqual(res["status"], "refused")
        self.assertEqual((self.src / "src/foundation/toy.py").read_text(), TOY)
        self.assertFalse((self.src / "tests/test_upgrade_toy.py").exists())

    def test_an_owner_edit_made_meanwhile_is_kept(self):
        self.approved()
        self.cut_off()
        (self.src / "src/foundation/toy.py").write_text("# edited by the owner\n")
        [res] = agent.process_approved(KEY)
        self.assertEqual(res["status"], "failed")
        self.assertEqual((self.src / "src/foundation/toy.py").read_text(), "# edited by the owner\n")

    def test_a_forged_approval_cannot_trigger_the_restore(self):
        item = self.approved()
        self.cut_off()
        item["sig"] = "0" * 64
        (self.up / "approved/u-00a1b2.json").write_text(json.dumps(item))
        [res] = agent.process_approved(KEY)
        self.assertEqual(res["status"], "refused")
        self.assertIn("items %d", (self.src / "src/foundation/toy.py").read_text())


class LocalModelWindowTests(base._Base):
    """Ollama cuts a prompt longer than its context window without an error, so the model edited a file it could not see."""

    def ask(self, prompt, purpose="code_edit"):
        w = workers.Worker(id="ollama:x", backend="ollama", title="x", model="qwen2.5-coder:7b", base_url="http://127.0.0.1:11434", locality="local", coder=True, params_b=7.0)
        seen = []

        def post(url, body, timeout):
            seen.append(body)
            return 200, {"message": {"content": "{}"}}
        with mock.patch.object(workers, "route", return_value=[w]):
            text, info = workers.ask(purpose, "SYS", prompt, max_tokens=12000, workers=[w], post=post)
        return text, info, seen

    def test_a_long_file_gets_a_window_that_holds_it(self):
        _, _, [body] = self.ask("x" * 28000)
        self.assertGreaterEqual(body["options"]["num_ctx"], 28000 // 4 + 2000)
        self.assertLessEqual(body["options"]["num_ctx"], workers.CODE_CTX_MAX)

    def test_short_prompts_and_other_work_are_left_as_they_were(self):
        self.assertNotIn("num_ctx", self.ask("x" * 400)[2][0]["options"])
        self.assertNotIn("num_ctx", self.ask("x" * 28000, purpose="general")[2][0]["options"])

    def test_a_file_too_long_for_the_window_is_refused_with_the_reason(self):
        text, info, seen = self.ask("x" * 200000)
        self.assertIsNone(text)
        self.assertEqual(seen, [])
        self.assertIn("too long for the local model", info["reason"])


class ReportTests(base._Base):
    def test_the_history_report_counts_what_went_live_and_why_the_rest_stopped(self):
        spec = importlib.util.spec_from_file_location("aurix_upgrade_report", base.HERE / "scripts" / "aurix_upgrade_report.py")
        rep = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(rep)
        root = Path(self.tmp.name) / "proj"
        self.assertIn("Could not read", rep.report(root / "nowhere"))
        self.on()
        audit.append("upgrade_applied", id="u-00a1b2")
        upgrades.draft(TOY_ITEM, fake_post(NOT_ALLOWED), sandbox_ok())
        upgrades.draft(TOY_ITEM, fake_post(GOOD), sandbox_ok())
        text = rep.report(root)
        self.assertIn("WENT LIVE: 1", text)
        self.assertIn("u-00a1b2", text)
        self.assertIn("is not a path I may create", text)
        self.assertIn("1 review", text)


class GateTests(base._Base):
    def test_the_safety_rules_are_exactly_as_before(self):
        self.assertEqual((upgrades.MAX_PENDING, upgrades.MAX_FILES, upgrades.MAX_CHANGED_LINES, upgrades.APPROVAL_TTL_HOURS), (2, 4, 320, 24))
        for path in ("src/foundation/upgrades.py", "src/foundation/audit.py", "src/foundation/commands.py", "scripts/aurix_upgrade_agent.py"):
            self.assertTrue(identity.is_protected_path(path), path)
        self.assertFalse(upgrades.is_repairable("src/x.py: new code uses `subprocess`, which I do not allow in an automatic upgrade"))
        self.assertFalse(upgrades.is_repairable("src/foundation/audit.py is a protected component"))
        self.assertIsNotNone(teacher.refuse_reason("reads .env"))


if __name__ == "__main__":
    unittest.main()
