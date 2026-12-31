"""src/foundation/hands.py - the relay between AURIX and its own desktop (docs/COMPUTER_HANDS_PLAN.md).

    live page  <-- frames, captions --  this module, in the app  <-- polls, frames, results --  host agent (hands_agent/agent.py)
               --- Stop button ------>                            --- approved actions, stop -->  next to the virtual desktop

Same shape as GamePilot: nothing connects INTO the PC. Its agent calls out, signs every request (HMAC, a key of its own), and checks
the signature on every reply. One action is in flight at a time, each has an id the agent runs at most once, and it only gets here after
approval_gate.enforce allowed it (hands_brain.py). This module decides nothing about risk.

STOP is a latch, not a message. `stop()` refuses every later action, tells the agent on its next poll (twice a second during a mission)
to switch the desktop off, and survives an app restart. Only a different, newly approved mission clears it. If the agent hears nothing
from here for ten seconds it switches the desktop off by itself.

Frames live in memory only (the latest one), never on disk. Off unless AURIX_HANDS=1 and AURIX_HANDS_HMAC_KEY is set.

Protected component (approval_gate). Stdlib only.
"""
from __future__ import annotations

import hmac
import html
import json
import os
import secrets
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple

from src.foundation import audit
from src.foundation.gamepilot import reply_signature, request_signature

ONLINE_SECONDS = 10
SKEW_SECONDS = 90
MAX_FRAME_BYTES = 900_000
MAX_POLL_BYTES = 4_000_000                 # a result carries one screenshot and the list of controls
TIMELINE = 50
MAX_CAPTION = 240
VIEWER_SECONDS = 8

_lock = threading.RLock()
_wake = threading.Condition(_lock)
_frame: Dict[str, Any] = {"seq": 0, "jpeg": b"", "at": 0.0}
_agent: Dict[str, Any] = {}
_seen: Dict[str, float] = {}
_timeline: Deque[dict] = deque(maxlen=TIMELINE)
_run: Dict[str, Any] = {"mission": "", "hosts": [], "goal": ""}
_pending: Dict[str, Any] = {}
_viewer_at = 0.0
_halt: Dict[str, Any] = {}                  # the STOP latch in memory, in case its file could not be written


# ---------------------------------------------------------------------------------------------------------------------------------
# switches and stored state
# ---------------------------------------------------------------------------------------------------------------------------------

def _data() -> Path:
    return Path(os.getenv("AURIX_PROJECT_ROOT", "/app")) / "data" / "hands"


def _write(name: str, obj: Any) -> None:
    path = _data() / name
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj), encoding="utf-8")
    os.replace(tmp, path)


def _read(name: str) -> Optional[dict]:
    """The stored flag, {} when there is none, None when it exists but cannot be read (callers fail closed)."""
    try:
        d = json.loads((_data() / name).read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else None
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        return None


def _key() -> Optional[bytes]:
    try:
        key = bytes.fromhex(os.environ.get("AURIX_HANDS_HMAC_KEY", "").strip())
    except ValueError:
        return None
    return key if len(key) >= 32 else None


def switched_off() -> bool:
    """`hands off` from the owner. An unreadable flag counts as off."""
    flag = _read("off.json")
    return flag is None or bool(flag)


def enabled() -> bool:
    return os.environ.get("AURIX_HANDS", "0").strip() == "1" and _key() is not None and not switched_off()


def set_switch(on: bool) -> str:
    if on:
        (_data() / "off.json").unlink(missing_ok=True)
        audit.append("hands_switch", on=True)
        return "🖐 Hands are on. They still only work inside a mission you approve." if enabled() else \
            "🖐 The switch is on, but hands are not set up yet: AURIX_HANDS=1 and AURIX_HANDS_HMAC_KEY are missing."
    _write("off.json", {"at": time.time()})
    stop("hands off")
    audit.append("hands_switch", on=False)
    return "🖐 Hands are off and the desktop is being switched off. <code>hands on</code> brings them back."


def reset_memory() -> None:                                                   # tests
    global _viewer_at
    with _wake:
        _frame.update(seq=0, jpeg=b"", at=0.0)
        _agent.clear()
        _agent.update(seen=0.0, vm="off", ready=False, mission="", gpu_busy=False)
        _seen.clear()
        _timeline.clear()
        _run.update(mission="", hosts=[], goal="")
        _pending.clear()
        _halt.clear()
        _viewer_at = 0.0
        _wake.notify_all()


reset_memory()


# ---------------------------------------------------------------------------------------------------------------------------------
# STOP and mission lifecycle
# ---------------------------------------------------------------------------------------------------------------------------------

def _latch() -> Optional[dict]:
    """{} when nothing is stopped, the latch when something is, None when the file cannot be read (counts as stopped)."""
    return dict(_halt) or _read("stop.json")


def stopped() -> bool:
    latch = _latch()
    return latch is None or bool(latch)


def stop(reason: str) -> None:
    """Latch STOP. Never raises: the latch holds in memory even when its file cannot be written."""
    with _wake:
        mission = _run["mission"] or str((_latch() or {}).get("mission", ""))      # a second STOP keeps the first one's mission
        _halt.update(at=time.time(), mission=mission, reason=str(reason)[:200])
        _run.update(mission="", hosts=[], goal="")
        _drop("stopped: " + reason)
        _frame.update(jpeg=b"", at=0.0)
        try:
            _write("stop.json", _halt)
        except OSError:
            pass
        _wake.notify_all()
    note("Stopped: " + str(reason), "stop")
    audit.append("hands_stop", mission=mission or None, reason=str(reason)[:200])


def begin(mission_id: str, hosts: Optional[List[str]] = None, goal: str = "") -> bool:
    """Give the desktop to a mission. False when hands are off or STOP was given to this very mission."""
    with _wake:
        if not mission_id or not enabled():
            return False
        latch = _latch()
        if latch is None or (latch and latch.get("mission") == mission_id):
            return False
        if latch:
            _halt.clear()
            (_data() / "stop.json").unlink(missing_ok=True)
        if _run["mission"] != mission_id:
            _drop("another mission took over the desktop")
            _frame.update(jpeg=b"", at=0.0)
            _timeline.clear()
        _run.update(mission=mission_id, hosts=list(hosts or []), goal=str(goal)[:300])
        _wake.notify_all()
    audit.append("hands_begin", mission=mission_id, hosts=list(hosts or []))
    return True


def end(mission_id: str) -> None:
    with _wake:
        if _run["mission"] != mission_id:
            return
        _run.update(mission="", hosts=[], goal="")
        _drop("the mission ended")
        _frame.update(jpeg=b"", at=0.0)
        _wake.notify_all()
    audit.append("hands_end", mission=mission_id)


def _drop(why: str) -> None:
    if _pending and "result" not in _pending:
        _pending["result"] = {"ok": False, "why": why, "observation": {}}


def online(now: Optional[float] = None) -> bool:
    return (now or time.time()) - _agent["seen"] < ONLINE_SECONDS


def _wait(ready, timeout: float) -> bool:
    """Wait (lock held) until `ready()`; wakes on every change and at least twice a second."""
    end_at = time.monotonic() + timeout
    while not ready():
        left = end_at - time.monotonic()
        if left <= 0:
            return False
        _wake.wait(min(left, 0.5))
    return True


def wait_ready(mission_id: str, timeout: float = 300) -> str:
    """'' once the desktop is up for this mission, else why not. Starting from a clean snapshot takes a minute or two."""
    with _wake:
        give_up_at = time.monotonic() + 15
        ok = _wait(lambda: _run["mission"] != mission_id or (online() and _agent["ready"] and _agent["mission"] == mission_id)
                   or (not online() and time.monotonic() > give_up_at), timeout)
        if _run["mission"] != mission_id:
            return "stopped"
        if not online():
            return "the desktop's PC is not reachable (is its agent running?)"
        return "" if ok and _agent["ready"] else "the desktop did not start in time"


def pc_busy() -> bool:
    """A game or a render is using the graphics card on the desktop's PC, as far as its agent can tell."""
    return online() and bool(_agent["gpu_busy"])


def submit(action: dict, timeout: float = 45) -> dict:
    """Hand one APPROVED action to the desktop and wait for what happened. Never retried here: when no answer comes back the action may
    still have happened, and `why` says so."""
    with _wake:
        mission = _run["mission"]
        if not mission or stopped():
            return {"ok": False, "why": "stopped", "observation": {}}
        if _pending:
            return {"ok": False, "why": "busy with another action", "observation": {}}
        aid = secrets.token_hex(8)
        _pending.update(id=aid, action=dict(action, id=aid), sent=False)
        _wake.notify_all()
        try:
            _wait(lambda: "result" in _pending or not (online() or _pending.get("sent")), timeout)
            if "result" in _pending:
                return _pending["result"]
            return {"ok": False, "observation": {}, "why": "no answer from the desktop; the last action may or may not have happened"
                    if _pending.get("sent") else "the desktop's PC is not reachable"}
        finally:
            _pending.clear()


# ---------------------------------------------------------------------------------------------------------------------------------
# the host agent's side
# ---------------------------------------------------------------------------------------------------------------------------------

def verify_agent(method: str, path: str, body: bytes, ts: str, sig: str, now: Optional[float] = None) -> Optional[str]:
    """None if the request really comes from the host agent, else why not. A signature works once."""
    now = now or time.time()
    key = _key()
    if key is None:
        return "no signing key on the server"
    try:
        fresh = abs(now - float(ts)) <= SKEW_SECONDS
    except (TypeError, ValueError):
        return "bad timestamp"
    if not fresh:
        return "stale request"
    if not hmac.compare_digest(str(sig or "").encode(), request_signature(key, ts, method, path, body).encode()):
        return "bad signature"
    with _lock:
        for k in [k for k, v in _seen.items() if now - v > 2 * SKEW_SECONDS]:
            del _seen[k]
        if sig in _seen:
            return "replayed request"
        _seen[sig] = now
    return None


def agent_poll(report: dict, now: Optional[float] = None) -> Dict[str, Any]:
    """One poll. `nonce` is echoed back under the signature, so an old reply can never be played to the agent again."""
    now = now or time.time()
    report = report if isinstance(report, dict) else {}
    with _wake:
        if _agent["vm"] != report.get("vm"):
            audit.append("hands_desktop", state=str(report.get("vm", ""))[:20])
        _agent.update(seen=now, vm=str(report.get("vm", "off"))[:20], ready=bool(report.get("ready")),
                      mission=str(report.get("mission", ""))[:40], gpu_busy=bool(report.get("gpu_busy")))
        res = report.get("result")
        if isinstance(res, dict) and _pending and "result" not in _pending and res.get("id") == _pending["id"]:
            obs = res.get("observation")
            _pending["result"] = {"ok": bool(res.get("ok")), "why": str(res.get("why", ""))[:300], "observation": obs if isinstance(obs, dict) else {}}
        halt = stopped() or not enabled()
        out: Dict[str, Any] = {"run": "" if halt else _run["mission"], "stop": halt, "hosts": [] if halt else list(_run["hosts"]),
                               "watching": now - _viewer_at < VIEWER_SECONDS, "action": None, "nonce": str(report.get("nonce", ""))[:64], "ts": now}
        if not halt and _pending and "result" not in _pending and _agent["ready"] and _agent["mission"] == _run["mission"]:
            _pending["sent"] = True
            out["action"] = _pending["action"]
        _wake.notify_all()
    key = _key()
    out["sig"] = reply_signature(key, out) if key else ""
    return out


def put_frame(jpeg: bytes, now: Optional[float] = None) -> int:
    if not jpeg or len(jpeg) > MAX_FRAME_BYTES or not jpeg.startswith(b"\xff\xd8"):
        return 0
    with _lock:
        if not _run["mission"] or stopped():
            return 0
        _frame.update(seq=_frame["seq"] + 1, jpeg=bytes(jpeg), at=now or time.time())
        return _frame["seq"]


# ---------------------------------------------------------------------------------------------------------------------------------
# what the owner sees
# ---------------------------------------------------------------------------------------------------------------------------------

def frame_after(seq: int) -> Optional[Tuple[int, bytes]]:
    with _lock:
        return (_frame["seq"], _frame["jpeg"]) if _frame["jpeg"] and _frame["seq"] != seq else None


def note_viewer(now: Optional[float] = None) -> None:
    global _viewer_at
    _viewer_at = now or time.time()


def note(caption: str, tier: str = "") -> None:
    with _lock:
        _timeline.append({"at": time.time(), "text": " ".join(str(caption).split())[:MAX_CAPTION], "tier": str(tier)[:10]})


def state(now: Optional[float] = None) -> Dict[str, Any]:
    now = now or time.time()
    with _lock:
        up = online(now)
        return {"enabled": enabled(), "switched_off": switched_off(), "online": up, "desktop": _agent["vm"] if up else "unknown",
                "mission": _run["mission"], "goal": _run["goal"], "stopped": stopped(), "sites": list(_run["hosts"]), "frame_seq": _frame["seq"],
                "frame_age": round(now - _frame["at"], 1) if _frame["at"] else None, "timeline": list(_timeline)}


def panel() -> Dict[str, Any]:
    s = state()
    s["timeline"] = s["timeline"][-3:]
    s["url"] = "/hands"
    return s


def status_text() -> str:
    s = state()
    if not s["enabled"]:
        why = "you switched them off (<code>hands on</code>)" if s["switched_off"] else "not set up (AURIX_HANDS, AURIX_HANDS_HMAC_KEY)"
        return f"🖐 <b>Hands</b>: off, {why}."
    doing = f"working on [{s['mission']}]: {html.escape(s['goal'])}" if s["mission"] else "stopped" if s["stopped"] else "idle"
    last = f"\nLast: {html.escape(s['timeline'][-1]['text'])}" if s["timeline"] else ""
    return (f"🖐 <b>Hands</b>: {doing}\nDesktop: {html.escape(s['desktop'] if s['online'] else 'its PC is not connected')}{last}\n"
            "Watch at <code>/hands</code> · <code>stop</code> halts everything · <code>hands off</code>")
