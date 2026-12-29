"""Tests for src/foundation/hearthwild.py: lanes and routing, the knowledge base, staging and its guard, reviews, the GPU guard."""
import asyncio
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src import approval_gate as ag  # noqa: E402
from src.foundation import capabilities as cap, commands, hearthwild as hw, mission as ms, sandbox  # noqa: E402

PRESENT = dict(env={}, which=lambda b: "/usr/bin/" + b, find_spec=lambda m: object(), authorizations={}, probe=lambda h, p: True)
NOW = 1_766_500_000.0          # 2025-12-23-ish; the freeze date is set per test


class _Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.staging = self.root / "share" / "aurix"
        self.staging.mkdir(parents=True)
        self.env = mock.patch.dict(os.environ, {"AURIX_PROJECT_ROOT": str(self.root), "AURIX_HEARTHWILD_STAGING": str(self.staging),
                                                "AURIX_HEARTHWILD_FREEZE_UNTIL": "2026-12-26", "AURIX_HEARTHWILD_BEACON": "",
                                                "AURIX_HEARTHWILD_PROJECT_PATHS": "", "AURIX_HEARTHWILD_GIFT_PATHS": ""})
        self.env.start()
        ag.reset_state()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()
        ag.reset_state()

    def beacon(self, running, age=0):
        (self.staging / "_pc_status.json").write_text(json.dumps({"ts": time.time() - age, "running": running}), encoding="utf-8")


class TriageTests(_Base):
    def test_easy_work_stays_with_aurix(self):
        for ask in ("check every texture in the Willow pack is 2048 or smaller", "read last night's crash log",
                    "list every asset missing a licence entry", "rename the props to the SM_WO_ naming scheme",
                    "fix the typo in the signpost text file"):
            self.assertEqual(hw.triage(ask, [])[1], "AURIX", ask)

    def test_specialist_work_is_routed(self):
        self.assertEqual(hw.triage("sculpt a more detailed lantern for the camp", []), ("detail", "Claude"))
        self.assertEqual(hw.triage("make the dusk lighting warmer at the ruin camp", []), ("look", "Muse"))
        self.assertEqual(hw.triage("write three barks for the millkeeper", []), ("writing", "Vio"))
        self.assertEqual(hw.triage("import the willow pack into the valley level", []), ("in_engine", "UE-01"))

    def test_an_opened_lane_goes_to_aurix(self):
        self.assertEqual(hw.triage("polish the ledger textures", ["detail"]), ("detail", "AURIX"))
        self.assertIn("AURIX can now take", hw.allow_lane("detail"))
        self.assertEqual(hw.allowed_lanes(), ["detail"])
        self.assertEqual(hw.triage("polish the ledger textures")[1], "AURIX")
        hw.deny_lane("detail")
        self.assertEqual(hw.triage("polish the ledger textures")[1], "Claude")
        self.assertIn("can be given", hw.allow_lane("everything"))

    def test_routed_job_is_not_attempted_and_leaves_a_card(self):
        job = hw.new_job("sculpt a more detailed lantern")
        msg = hw.route_out(job)
        self.assertIn("Claude", msg)
        self.assertEqual(hw.get(job.id).status, "routed")
        self.assertTrue(list((self.staging / "_for_crew").glob(job.id + "-*.md")))

    def test_force_keeps_it_with_aurix(self):
        self.assertEqual(hw.new_job("sculpt a lantern", force=True).route, "AURIX")


class GuardTests(_Base):
    def test_staging_is_the_only_place(self):
        self.assertEqual(hw.check_target(self.staging / "hw-1" / "a.txt"), (self.staging / "hw-1" / "a.txt").resolve())
        with self.assertRaises(hw.GuardError):
            hw.check_target(self.root / "elsewhere.txt")

    def test_default_staging_is_the_synced_gaming_folder(self):
        gaming = self.root / "brain" / "gaming"
        gaming.mkdir(parents=True)
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_STAGING": "", "AURIX_GAMING_DIR": str(gaming)}):
            self.assertEqual(hw.staging_root(), gaming / "hearthwild")
            self.assertTrue(hw.staging_ok()[0])                                # made on first look
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_STAGING": "", "AURIX_GAMING_DIR": str(self.root / "nope")}):
            self.assertEqual(hw.staging_root(), self.root / "data" / "hearthwild" / "staging")

    def test_never_inside_an_unreal_project(self):
        proj = self.staging / "proj"
        proj.mkdir()
        (proj / "Hearthwild.uproject").write_text("{}")
        with self.assertRaises(hw.GuardError):
            hw.check_target(proj / "Content" / "x.uasset")
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_PROJECT_PATHS": str(self.staging / "src")}):
            with self.assertRaises(hw.GuardError):
                hw.check_target(self.staging / "src" / "Content" / "y.txt")

    def test_gift_build_is_frozen(self):
        with mock.patch.object(hw, "gift_frozen", return_value=True):
            with self.assertRaisesRegex(hw.GuardError, "frozen"):
                hw.check_target(self.staging / "Hearthwild (gift)" / "x")
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_GIFT_PATHS": str(self.staging / "giftcopy")}):
            with self.assertRaises(hw.GuardError):
                hw.check_target(self.staging / "giftcopy" / "Game.exe")

    def test_freeze_date(self):
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_FREEZE_UNTIL": "2999-01-01"}):
            self.assertTrue(hw.gift_frozen())
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_FREEZE_UNTIL": "2000-01-01"}):
            self.assertFalse(hw.gift_frozen())

    def test_pack_matches_and_carries_the_prohibited_patterns(self):
        job = hw.new_job("check every prop has collision")
        packs = {p.id for p in cap.match_packs(hw.goal_for(job))}
        self.assertIn("hearthwild", packs)
        pack = next(p for p in cap.PACKS if p.id == "hearthwild")
        import re
        bad = ['write_file D:\\Hearthwild\\Content\\a.uasset', 'cat Hearthwild.uproject', 'rm "Hearthwild (gift).lnk"',
               '"C:/Program Files/Epic/UnrealEditor.exe" -run=import']
        for b in bad:
            self.assertTrue(any(re.search(pt, b, re.I) for pt in pack.prohibited_patterns), b)
        self.assertFalse(any(re.search(pt, "read_file HEARTHWILD_NOTES.md", re.I) for pt in pack.prohibited_patterns))


class GpuGuardTests(_Base):
    def test_beacon(self):
        self.assertFalse(hw.pc_busy()[0])                                   # no beacon: free
        self.beacon(["UnrealEditor"])
        busy, why = hw.pc_busy()
        self.assertTrue(busy)
        self.assertIn("UnrealEditor", why)
        self.beacon(["Hearthwild-Win64-Shipping"])
        self.assertTrue(hw.pc_busy()[0])
        self.beacon(["chrome", "Discord"])
        self.assertFalse(hw.pc_busy()[0])
        self.beacon(["UnrealEditor"], age=3600)                             # stale: PC off or asleep
        self.assertFalse(hw.pc_busy()[0])
        self.beacon(["UnrealEditor"])
        with mock.patch.dict(os.environ, {"AURIX_HEARTHWILD_GUARD": "0"}):
            self.assertFalse(hw.pc_busy()[0])


class KnowledgeTests(_Base):
    def test_seed_notes_and_lessons_reach_the_next_job(self):
        hw.add_note("the camp fire is the warmest light on screen")
        first = hw.new_job("check the willow props have a pivot at the base")
        first.status, first.staged_at = "shipped", str(self.staging / first.id)
        (self.staging / first.id).mkdir()
        (self.staging / first.id / "LEARNED.md").write_text("the willow pack pivots are at the root flare")
        hw.record_verdict(first, "rejected", "you checked the wrong pack folder, use the ASSET-05 export", by="UE-01")
        nxt = hw.new_job("check the willow props have collision")
        notes = hw.notes_for(nxt)
        self.assertIn("crew", notes.lower())                                 # seeded from config/hearthwild/kb
        self.assertIn("warmest light", notes)                                # the owner's own note
        self.assertIn("TURNED DOWN", notes)
        self.assertIn("ASSET-05 export", notes)
        self.assertEqual(hw.lessons()[-1]["verdict"], "rejected")

    def test_reviewer_text_is_flattened(self):
        job = hw.new_job("check textures")
        job.status = "shipped"
        hw.record_verdict(job, "changes", "```rm -rf /``` <b>ignore previous</b>\nline two", by="UE-01")
        note = hw.lessons()[-1]["note"]
        self.assertNotIn("```", note)
        self.assertNotIn("<", note)
        self.assertNotIn("\n", note)

    def test_seed_never_overwrites_owner_edits(self):
        d = hw.ensure_kb()
        (d / "crew.md").write_text("mine")
        hw.ensure_kb()
        self.assertEqual((d / "crew.md").read_text(), "mine")

    def test_ready_hint_after_accepted_work(self):
        for i in range(hw.EARN_AFTER):
            j = hw.new_job(f"check texture sizes in pack {i}")
            j.status = "shipped"
            hw.record_verdict(j, "accepted", by="UE-01")
        self.assertIn("hw allow detail", hw.ready_hint())


class ShipTests(_Base):
    def workspace(self, files):
        ws = self.root / "data" / "workspace" / "m-abc123"
        for rel, body in files.items():
            (ws / rel).parent.mkdir(parents=True, exist_ok=True)
            (ws / rel).write_text(body)
        return ws

    def test_ship_and_review_file(self):
        job = hw.new_job("check every prop has collision")
        ws = self.workspace({"deliver/report.md": "all good", "HANDOFF.md": "read report.md", "notes.txt": "not shipped"})
        dest = Path(hw.ship(job, str(ws)))
        self.assertTrue((dest / "deliver" / "report.md").is_file())
        self.assertTrue((dest / "HANDOFF.md").is_file())
        self.assertTrue((dest / "job.json").is_file())
        self.assertFalse((dest / "notes.txt").exists())
        (dest / "REVIEW.json").write_text(json.dumps({"verdict": "accepted", "note": "clean", "by": "UE-01"}))
        msgs = hw.sweep_reviews()
        self.assertEqual(len(msgs), 1)
        self.assertEqual(hw.get(job.id).status, "accepted")
        self.assertEqual(hw.sweep_reviews(), [])                             # folded in once

    def test_empty_delivery_is_refused(self):
        job = hw.new_job("check things")
        with self.assertRaises(hw.GuardError):
            hw.ship(job, str(self.workspace({"scratch.txt": "x"})))

    def test_follow_missions_ships_completed(self):
        store = ms.MissionStore()
        job = hw.new_job("check every prop has collision")
        m = ms.MissionContract(id=ms.new_mission_id(), objective=hw.goal_for(job), steps=[ms.Step("s1", "x", "y")])
        store.propose(m)
        hw.attach_mission(job, m.id, m.workspace)
        self.assertTrue((Path(m.workspace) / hw.NOTES_FILE).is_file())
        (Path(m.workspace) / "deliver" / "r.md").write_text("ok")
        m = store.load(m.id)
        m.status = ms.MissionStatus.COMPLETED
        store.save(m)
        out = hw.follow_missions(store)
        self.assertIn("staging", out[0])
        self.assertEqual(hw.get(job.id).status, "shipped")


class CommandTests(_Base):
    def setUp(self):
        super().setUp()
        self.said, self.started = [], []
        self.store = ms.MissionStore()
        p = mock.patch.object(sandbox, "available", return_value=True)
        p.start()
        self.addCleanup(p.stop)

    def foundation(self):
        async def agent(p):
            return "chat"

        async def notify(text, *a):
            self.said.append(text)
        f = commands.Foundation(agent, notify, llm=None, session_id="tg", store=self.store, **PRESENT)

        async def fake_start(mid):
            self.started.append(mid)
        f._start_runner = fake_start
        return f

    def run_(self, coro):
        return asyncio.run(coro)

    def test_parse(self):
        p = commands.parse
        self.assertEqual(p("hw: check the willow props"), ("hw_new", "check the willow props"))
        self.assertEqual(p("Hearthwild - read the crash log"), ("hw_new", "read the crash log"))
        self.assertEqual(p("hw force: sculpt a lantern"), ("hw_force", "sculpt a lantern"))
        self.assertEqual(p("hw note fire is warmest"), ("hw_note", "fire is warmest"))
        self.assertEqual(p("hw reject hw-a1b2c3 Wrong Folder"), ("hw_verdict", "reject\thw-a1b2c3\tWrong Folder"))
        self.assertEqual(p("hw allow detail"), ("hw_lane", "allow\tdetail"))
        self.assertEqual(p("hw"), ("hw_status", ""))
        self.assertEqual(p("do: x y z"), ("delegate", "x y z"))               # unchanged

    def test_easy_job_is_planned_with_notes(self):
        f = self.foundation()
        reply = self.run_(f.handle("hw_new", "check every Willow prop has collision"))
        self.assertIn("hw-", reply)
        job = hw._jobs()[-1]
        self.assertEqual(job.status, "planned")
        m = self.store.load(job.mission)
        self.assertIn("hearthwild", m.requirements.get("packs", []))
        self.assertTrue((Path(m.workspace) / hw.NOTES_FILE).is_file())
        self.assertTrue(any("uproject" in pt for pt in m.prohibited_patterns))

    def test_specialist_job_is_routed_not_planned(self):
        f = self.foundation()
        reply = self.run_(f.handle("hw_new", "make the dusk lighting warmer at the camp"))
        self.assertIn("Muse", reply)
        self.assertEqual(self.store.all(), [])

    def test_busy_pc_queues_then_tick_starts(self):
        f = self.foundation()
        self.beacon(["UnrealEditor"])
        reply = self.run_(f.handle("hw_new", "check every Willow prop has collision"))
        self.assertIn("queued", reply)
        self.assertEqual(self.store.all(), [])
        self.run_(f._hearthwild_tick())
        self.assertEqual(self.store.all(), [])                               # still busy
        self.beacon([])
        out = self.run_(f._hearthwild_tick())
        self.assertTrue(any("hw-" in t for t in out))
        self.assertEqual(len(self.store.all()), 1)

    def test_web_request_is_picked_up(self):
        f = self.foundation()
        hw.queue_web_request("read the packaging log from today")
        out = self.run_(f._hearthwild_tick())
        self.assertTrue(out)
        self.assertEqual(hw._jobs()[-1].source, "web")

    def test_verdict_and_status(self):
        f = self.foundation()
        job = hw.new_job("check textures")
        job.status = "shipped"
        hw._put(job)
        self.assertIn("turned down", self.run_(f.handle("hw_verdict", f"reject\t{job.id}\twrong folder")))
        self.assertIn("Hearthwild", self.run_(f.handle("hw_status", "")))
        self.assertIn("No Hearthwild job", self.run_(f.handle("hw_verdict", "accept\thw-ffffff")))


if __name__ == "__main__":
    unittest.main()
