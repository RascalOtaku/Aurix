#!/usr/bin/env python3
"""aurix_eval_report.py - list EVERY miss of one eval tier, grouped by cause. Read-only: opens files under data/evals and src, writes nothing.

`evals last` shows at most 8 misses, so a tier with 28 of them cannot be diagnosed from Telegram. This prints them all, says which
items miss in every recorded run (a real gap) and which come and go (noise), and names the source files that define the tier.

    cd <the Aurix folder> && python3 scripts/aurix_eval_report.py            # the `val` tier
    python3 scripts/aurix_eval_report.py --tier code --runs 10

Stdlib only and independent of src/, so it also runs on a server whose code is newer or older than this file.
Emails, IP addresses and token-like strings are masked in the output. The text of an error can quote a test's expected answer:
use it to find causes, never copy it into a prompt or a lesson.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from math import sqrt
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

MASKS = [
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[email]"),
    (re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b"), "[ip]"),
    (re.compile(r"\b(?:sk-|gh[pousr]_|xox[baprs]-|AIza|AKIA)[A-Za-z0-9_-]{12,}"), "[key]"),
    (re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{30,}"), "[key]"),
    (re.compile(r"\b[A-Za-z0-9+/_-]{40,}={0,2}"), "[blob]"),
]

# First match wins, so the plumbing causes (nothing the model could do) come before the answer-quality ones.
CAUSES: List[Tuple[str, re.Pattern]] = [
    ("tool or sandbox was down", re.compile(r"sandbox (?:is down|unavailable)|not connected|connection (?:refused|error|reset)|no route to host", re.I)),
    ("model call failed or timed out", re.compile(r"model call failed|time[d ]*-?out|TimeoutError|HTTP ?(?:429|5\d\d)|out of memory", re.I)),
    ("reply was empty", re.compile(r"empty reply|no reply|no answer|no usable draft|no result", re.I)),
    ("reply was in the wrong format", re.compile(r"required format|not[_ ]json|JSONDecodeError|could not parse|unparse?able|did not parse", re.I)),
    ("its own tests failed", re.compile(r"tests? failed|\d+ failures?", re.I)),
    ("wrong kind of error on bad input", re.compile(r"expected \w*Error", re.I)),
    ("crashed on a valid input", re.compile(r"\b[A-Z]\w*(?:Error|Exception)\b")),
    ("wrong answer", re.compile(r"\bwant(?:ed)?\b|\bexpected\b|\bgot\b|wrong|mismatch|incorrect", re.I)),
]


def mask(text: str) -> str:
    for rx, sub in MASKS:
        text = rx.sub(sub, text)
    return text


def cause_of(item: Dict[str, Any]) -> str:
    text = " ".join(str(item.get(k) or "") for k in ("error", "failure_class", "detail", "reason", "why"))
    text += " " + " ".join(str(c.get("detail") or c.get("name") or "") for c in item.get("checks") or [] if isinstance(c, dict) and not c.get("ok"))
    if not text.strip():
        return "no reason was recorded"
    return next((name for name, rx in CAUSES if rx.search(text)), "other")


def passed(item: Dict[str, Any]) -> Optional[bool]:
    for k in ("passed", "ok", "correct"):
        if isinstance(item.get(k), bool):
            return item[k]
    return None


def _records(path: Path) -> Iterator[Any]:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError as e:
        print(f"! cannot read {path.name}: {e.strerror}", file=sys.stderr)
        return
    if path.suffix == ".jsonl":
        for line in text.splitlines():
            try:
                yield json.loads(line)
            except ValueError:
                continue
    else:
        try:
            yield json.loads(text)
        except ValueError:
            return


def runs_of(evals: Path, tier: str) -> List[Dict[str, Any]]:
    """Every recorded run that holds per-item results for `tier`, oldest first, each run once (latest.json repeats history.jsonl)."""
    seen: Dict[str, Dict[str, Any]] = {}
    for path in sorted(p for p in evals.rglob("*") if p.suffix in (".json", ".jsonl") and p.is_file()):
        for rec in _records(path):
            if not isinstance(rec, dict):
                continue
            for key in ("results", "items", "tasks"):
                rows = rec.get(key)
                if not isinstance(rows, list):
                    continue
                items = [r for r in rows if isinstance(r, dict) and passed(r) is not None
                         and str(r.get("tier") or rec.get("tier") or path.stem) == tier]
                if items:
                    run = {"ts": str(rec.get("ts") or rec.get("created") or ""), "model": str(rec.get("model") or "unknown"),
                           "guidance": str(rec.get("guidance_sha") or ""), "file": path.name, "items": items}
                    seen.setdefault(run["ts"] + run["guidance"] or str(path), run)
    return sorted(seen.values(), key=lambda r: r["ts"])


def _named_misses(failed: Any, group: str = "") -> Iterator[Tuple[str, str, str]]:
    """(group, id, reason) for every miss in a `failed` field, whether it is a list of ids, a list of items or a dict of either."""
    if isinstance(failed, dict):
        iid = failed.get("id") or failed.get("name") or failed.get("task")
        if iid is not None and not isinstance(iid, (dict, list)):
            why = " ".join(str(failed[k]) for k in ("error", "failure_class", "detail", "reason", "why") if failed.get(k))
            yield str(failed.get("tier") or group), str(iid), why
            return
        for k, v in failed.items():
            if isinstance(v, (dict, list)):
                yield from _named_misses(v, str(k))
            else:                                                       # {id: reason}
                yield group, str(k), "" if v in (None, True, False) else str(v)
    elif isinstance(failed, list):
        for v in failed:
            if isinstance(v, (dict, list)):
                yield from _named_misses(v, group)
            elif v is not None:
                yield group, str(v), ""


def split_rows(evals: Path, split: str) -> List[Dict[str, Any]]:
    """Rows of data/evals/*.jsonl that score one named split (validation_history.jsonl), oldest first. Other splits are never returned."""
    rows = [r for p in sorted(evals.glob("*.jsonl")) for r in _records(p) if isinstance(r, dict) and r.get("split") == split and "failed" in r]
    return sorted(rows, key=lambda r: str(r.get("ts") or ""))


def shape(v: Any, depth: int = 3) -> str:
    """What a value looks like: names, types and sizes, with no text from inside it."""
    if isinstance(v, dict):
        if depth == 0:
            return "{...}"
        return "{" + ", ".join(f"{k}: {shape(x, depth - 1)}" for k, x in list(v.items())[:12]) + (", ..." if len(v) > 12 else "") + "}"
    if isinstance(v, list):
        return f"list of {len(v)}" + (f" {shape(v[0], depth - 1)}" if v and depth else "")
    return str(v) if isinstance(v, (bool, int, float)) else type(v).__name__


def split_report(rows: List[Dict[str, Any]], split: str) -> str:
    last = rows[-1]
    setup = ("subject", "lock_sha")                                     # another subject or another exam version is another test
    same = [r for r in rows if all(r.get(k) == last.get(k) for k in setup)]
    misses = [{(g, i): why for g, i, why in _named_misses(r.get("failed"))} for r in same]
    out = [f"{split}: {len(rows)} runs recorded, {len(same)} with the newest setup · newest {str(last.get('ts'))[:16]}",
           f"subject {json.dumps(last.get('subject'))[:120]} · exam version {str(last.get('lock_sha'))[:12]}",
           f"tiers {json.dumps(last.get('tiers'))[:400]}", f"scores {json.dumps(last.get('scores'))[:400]}",
           f"ran with {json.dumps(last.get('provenance'))[:600]}", "misses per run, oldest first: " + ", ".join(str(len(m)) for m in misses[-20:])]
    others = Counter(json.dumps(r.get("subject"))[:60] for r in rows)
    out.append("runs per subject: " + ", ".join(f"{k} {n}" for k, n in others.most_common(8)))
    if not misses[-1]:
        return mask("\n".join(out + ["`failed` names no item. Row layout: " + shape(last)]))
    groups: Dict[str, List[str]] = defaultdict(list)
    for (g, i), why in sorted(misses[-1].items()):
        cause = cause_of({"error": why}) if why else "no reason was recorded"
        groups[f"{g or 'ungrouped'}, {cause}"].append(f"- {i} (missed {sum((g, i) in m for m in misses)} of {len(same)})" + (f": {why[:200]}" if why else ""))
    for name, lines in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        out += [f"\n## {name}: {len(lines)}", *lines]
    return "\n".join(mask(x.replace("\n", " ") if x.startswith("- ") else x) for x in out)


def wilson(k: int, n: int, z: float = 1.96) -> Tuple[float, float]:
    if not n:
        return 0.0, 1.0
    p, d = k / n, 1 + z * z / n
    mid, half = p + z * z / (2 * n), z * sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return (mid - half) / d, (mid + half) / d


def report(runs: List[Dict[str, Any]], tier: str) -> str:
    last = runs[-1]
    n, bad = len(last["items"]), [i for i in last["items"] if not passed(i)]
    lo, hi = wilson(n - len(bad), n)
    out = [f"{tier}: {n - len(bad)}/{n} passed ({lo:.0%}-{hi:.0%}) · {last['ts'][:16]} · model {last['model']}"
           + (f" · lessons {last['guidance']}" if last["guidance"] else " · no lessons") + f" · {last['file']}"]
    # only runs of the same setup are comparable: a different model or lesson set is a different test-taker
    same = [r for r in runs if (r["model"], r["guidance"]) == (last["model"], last["guidance"])]
    history: Dict[str, List[bool]] = defaultdict(list)
    for r in same:
        for i in r["items"]:
            history[str(i.get("id"))].append(bool(passed(i)))
    if len(same) > 1:
        always = sum(1 for i in bad if not any(history[str(i.get("id"))]))
        out.append(f"{len(same)} runs of this setup: {always} of these {len(bad)} missed every time, {len(bad) - always} passed at least once")
    else:
        out.append("only one run of this setup is recorded, so a miss may still be chance")
    groups: Dict[str, List[dict]] = defaultdict(list)
    for i in bad:
        groups[cause_of(i)].append(i)
    for name, items in sorted(groups.items(), key=lambda kv: -len(kv[1])):
        out.append(f"\n## {name}: {len(items)}")
        for i in items:
            h = history[str(i.get("id"))]
            extra = [f"{sum(h)}/{len(h)} runs passed"] if len(h) > 1 else []
            extra += [f"{i['seconds']}s"] if i.get("seconds") else []
            extra += [f"{i['attempts']} tries"] if i.get("attempts") else []
            out.append(mask(f"- {i.get('id')} ({', '.join(extra) or 'no timing'}): {str(i.get('error') or i.get('detail') or '')[:200]}".replace("\n", " ")))
    return "\n".join(out)


def where_defined(root: Path, tier: str) -> List[str]:
    rx = re.compile(rf"""["']{re.escape(tier)}["']""")
    hits: Counter = Counter()
    for folder in ("src", "evals", "scripts"):
        for p in (root / folder).rglob("*"):
            if p.suffix in (".py", ".json") and p.is_file() and p.name != Path(__file__ if "__file__" in globals() else "").name:
                try:
                    c = len(rx.findall(p.read_text(encoding="utf-8", errors="replace")))
                except OSError:
                    continue
                if c:
                    hits[str(p.relative_to(root))] = c
    return [f"{f} ({c})" for f, c in hits.most_common(12)]


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="List every miss of one eval tier, grouped by cause. Read-only.")
    ap.add_argument("--tier", default="val")
    ap.add_argument("--runs", type=int, default=20, help="how many recent runs to compare")
    ap.add_argument("--root", default=".", help="the Aurix folder")
    a = ap.parse_args(argv)
    root = Path(a.root)
    evals = root / "data" / "evals"
    if not evals.is_dir():
        print(f"No {evals}: run this from the Aurix folder on the server.")
        return 2
    runs = runs_of(evals, a.tier)[-max(1, a.runs):]
    print("Defined in: " + (", ".join(where_defined(root, a.tier)) or f"no file under src/ or evals/ names '{a.tier}'"))
    rows = split_rows(evals, a.tier)
    if rows:
        print(split_report(rows[-max(1, a.runs) * 10:], a.tier))
        return 0
    if not runs:
        print(f"No per-item results for '{a.tier}'. Files in data/evals:")
        for p in sorted(evals.rglob("*")):
            if p.is_file():
                rec = next(_records(p), None) if p.suffix in (".json", ".jsonl") else None
                print(f"- {p.relative_to(evals)} ({p.stat().st_size} bytes)" + (f" keys: {', '.join(list(rec)[:12])}" if isinstance(rec, dict) else ""))
        return 1
    print(report(runs, a.tier))
    return 0


if __name__ == "__main__":
    sys.exit(main())
