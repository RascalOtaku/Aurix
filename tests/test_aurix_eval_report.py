"""Tests for scripts/aurix_eval_report.py: every miss is listed and grouped, repeats are told from noise, private strings are masked."""
import contextlib
import importlib.util
import io
import json
import os
import tempfile
import unittest
from pathlib import Path

ROOT = Path(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_spec = importlib.util.spec_from_file_location("aurix_eval_report", ROOT / "scripts" / "aurix_eval_report.py")
rep = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rep)


def item(i, ok, error="", tier="val"):
    return {"id": f"{tier}-{i}", "tier": tier, "passed": ok, "seconds": 1.5, "attempts": 1, "error": error}


class Causes(unittest.TestCase):
    def test_messages_the_runner_really_writes(self):
        for text, want in [
            ("the sandbox is down", "tool or sandbox was down"),
            ("the model is not connected", "tool or sandbox was down"),
            ("model call failed: ReadTimeout('')", "model call failed or timed out"),
            ("reply did not follow the required format", "reply was in the wrong format"),
            ("tests failed (1 failures, 0 errors):\nx", "its own tests failed"),
            ("expected ValueError, got result 3", "wrong kind of error on bad input"),
            ("TypeError: unsupported operand", "crashed on a valid input"),
            ('args={"n": 1} want=[2] got=[3]', "wrong answer"),
            ("no result from the sandbox", "reply was empty"),
            ("", "no reason was recorded"),
            ("something new", "other"),
        ]:
            self.assertEqual(rep.cause_of({"error": text}), want, text)

    def test_failed_checks_are_read_when_there_is_no_error(self):
        self.assertEqual(rep.cause_of({"checks": [{"ok": True, "detail": "timeout"}, {"ok": False, "detail": "want=1 got=2"}]}), "wrong answer")


class Report(unittest.TestCase):
    def run_main(self, files, *args, src=None):
        with tempfile.TemporaryDirectory() as d:
            ev = Path(d) / "data" / "evals"
            ev.mkdir(parents=True)
            (Path(d) / "src").mkdir()
            for name, text in (src or {}).items():
                (Path(d) / "src" / name).write_text(text, encoding="utf-8")
            for name, recs in files.items():
                (ev / name).write_text("\n".join(json.dumps(r) for r in recs) + "\n", encoding="utf-8")
            before = sorted((p.name, p.stat().st_mtime_ns) for p in ev.iterdir())
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = rep.main(["--root", d, *args])
            self.assertEqual(before, sorted((p.name, p.stat().st_mtime_ns) for p in ev.iterdir()))   # read-only
        return code, buf.getvalue()

    def test_all_28_misses_are_listed_and_repeats_split_from_noise(self):
        night1 = {"ts": "2026-01-01T03:15", "model": "m", "results": [item(i, i < 21, "want=1 got=2") for i in range(48)]}
        night2 = {"ts": "2026-01-02T03:15", "model": "m", "results": [item(i, i < 20, "want=1 got=2") for i in range(48)] + [item(0, False, tier="code")]}
        code, out = self.run_main({"history.jsonl": [night1, night2], "latest.json": [night2]}, src={"exam.py": "TIER = 'val'\n"})
        self.assertEqual(code, 0)
        self.assertIn("val: 20/48 passed (29%-56%)", out)
        self.assertEqual(sum(ln.startswith("- val-") for ln in out.splitlines()), 28)
        self.assertNotIn("code-0", out)
        self.assertIn("2 runs of this setup: 27 of these 28 missed every time, 1 passed at least once", out)
        self.assertIn("exam.py (1)", out)

    def test_a_different_model_or_lesson_set_is_not_compared(self):
        a = {"ts": "1", "model": "m", "results": [item(1, True)]}
        b = {"ts": "2", "model": "m", "guidance_sha": "abc", "results": [item(1, False, "boom")]}
        _, out = self.run_main({"history.jsonl": [a, b]})
        self.assertIn("only one run of this setup", out)

    def test_private_strings_are_masked(self):
        r = {"ts": "1", "results": [item(1, False, "got me@example.com at 192.0.2.7 with sk-" + "a" * 20)]}
        _, out = self.run_main({"history.jsonl": [r]})
        for secret in ("me@example.com", "192.0.2.7", "a" * 20):
            self.assertNotIn(secret, out)

    def test_unknown_layout_names_the_files_instead_of_failing(self):
        code, out = self.run_main({"val_state.json": [{"score": 20, "of": 48}]})
        self.assertEqual(code, 1)
        self.assertIn("val_state.json", out)
        self.assertIn("score, of", out)

    def split_run(self, ts, failed, split="val", **kw):
        return {"ts": ts, "split": split, "subject": "as used", "lock_sha": "abc123", "tiers": {"code": [1, 3]}, "scores": {"code": 0.3},
                "failed": failed, "provenance": {"model": "m"}, **kw}

    def test_split_history_in_each_layout_a_failed_field_can_have(self):
        for failed in (["a", "b"], {"code": ["a", "b"]}, {"code": {"a": "timeout", "b": "timeout"}}, [{"id": "a", "error": "x"}, {"id": "b"}]):
            code, out = self.run_main({"validation_history.jsonl": [self.split_run("1", ["a"]), self.split_run("2", failed)]})
            self.assertEqual(code, 0, failed)
            self.assertEqual(sorted(ln.split()[1] for ln in out.splitlines() if ln.startswith("- ")), ["a", "b"], failed)

    def test_split_history_counts_repeats_within_one_exam_version_only(self):
        rows = [self.split_run("1", ["a"], lock_sha="old"), self.split_run("2", ["a"]), self.split_run("3", ["a", "b"])]
        _, out = self.run_main({"validation_history.jsonl": rows})
        self.assertIn("- a (missed 2 of 2)", out)
        self.assertIn("- b (missed 1 of 2)", out)

    def test_another_split_is_never_printed(self):
        rows = [self.split_run("1", ["seen"]), self.split_run("2", ["SEALED-item"], split="test")]
        _, out = self.run_main({"validation_history.jsonl": rows})
        self.assertIn("- seen", out)
        self.assertNotIn("SEALED", out)

    def test_a_count_instead_of_names_prints_the_layout(self):
        _, out = self.run_main({"validation_history.jsonl": [self.split_run("1", 28)]})
        self.assertIn("failed: 28", out)

    def test_wrong_folder(self):
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(rep.main(["--root", d]), 2)


if __name__ == "__main__":
    unittest.main()
