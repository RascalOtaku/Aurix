#!/usr/bin/env python3
"""aurix_upgrade_report.py - what happened to every self-upgrade, from the audit log and the saved proposals. Read-only, stdlib only.

    python3 scripts/aurix_upgrade_report.py          run from the Aurix folder (the one with app.py)
"""
import collections
import json
import re
from pathlib import Path

STOPPED = ("upgrade_discarded", "upgrade_draft_failed", "upgrade_failed", "upgrade_skipped", "upgrade_stale")


def report(root: Path) -> str:
    events, why, first, live = collections.Counter(), collections.Counter(), {}, []
    try:
        with open(root / "data" / "audit.jsonl", encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"upgrade' not in line:
                    continue
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                ev = str(r.get("event", ""))
                if not ev.startswith("upgrade"):
                    continue
                events[ev] += 1
                first.setdefault(ev, str(r.get("ts", ""))[:10])
                if ev in STOPPED:
                    why[re.sub(r"\S*/\S+|\d+", "*", str(r.get("why") or r.get("status") or "no reason recorded"))[:80]] += 1
                if ev == "upgrade_applied":
                    live.append(f"{str(r.get('ts', ''))[:10]} {r.get('id', '')}")
    except OSError as ex:
        return f"Could not read the audit log ({type(ex).__name__}). Run this from the Aurix folder; if it says PermissionError, put sudo before python3."
    status = collections.Counter()
    for p in (root / "data" / "upgrades" / "proposals").glob("u-*.json"):
        try:
            status[str(json.loads(p.read_text(encoding="utf-8")).get("status"))] += 1
        except (OSError, ValueError, AttributeError):
            status["unreadable"] += 1
    out = [f"WENT LIVE: {len(live)}"] + ["  " + x for x in live[-10:]]
    out += ["EVENTS"] + [f"  {n:5} {k} (since {first[k]})" for k, n in events.most_common()]
    out += ["WHY THEY STOPPED"] + [f"  {n:5} {k}" for k, n in why.most_common(15)]
    out += ["PROPOSALS NOW"] + [f"  {n:5} {k}" for k, n in status.most_common()]
    return "\n".join(out)


if __name__ == "__main__":
    print(report(Path.cwd()))
