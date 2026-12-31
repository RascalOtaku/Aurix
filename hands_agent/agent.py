#!/usr/bin/env python3
"""hands_agent/agent.py - runs on the PC that hosts AURIX's virtual desktop. See hands_agent/README.md.

    python agent.py check  config.json     compare the desktop's controls with what this code sends; changes nothing
    python agent.py proxy  config.json     only the way out, opening nothing: for vm/verify_isolation.sh during setup
    python agent.py run    config.json     connect to AURIX and work (Ctrl+C stops it and switches the desktop off)

It calls OUT to AURIX and nothing connects in. Every request is signed, every reply must be signed for exactly that request. It can only
start, reset and stop ONE virtual machine, `aurix-hands`, and only talk to that machine's controls.

Three things switch the desktop off at once (`multipass stop --force`): AURIX says stop, AURIX has not been heard from for ten seconds
while the desktop is up, or this program ends. If switching off fails it is tried again every second until it works.

Stdlib only, nothing to install.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from egress import Egress  # noqa: E402
from noca import Noca, Refused, Unsure, https_transport  # noqa: E402

VM, SNAPSHOT, DESKTOP_USER = "aurix-hands", "clean", "hands"
SILENCE = 10.0
POLL_BUSY, POLL_IDLE = 0.5, 2.0
SETTLE = 0.6
Run = Callable[..., subprocess.CompletedProcess]


# -- signing (the same two functions as src/foundation/gamepilot.py; tests hold them together) --------------------------------------
def request_signature(key: bytes, ts: str, method: str, path: str, body: bytes) -> str:
    return hmac.new(key, f"{ts}.{method.upper()}.{path}.{hashlib.sha256(body or b'').hexdigest()}".encode(), hashlib.sha256).hexdigest()


def reply_signature(key: bytes, payload: dict) -> str:
    body = {k: v for k, v in payload.items() if k != "sig"}
    return hmac.new(key, json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode(), hashlib.sha256).hexdigest()


class Watchdog:
    """Has AURIX been silent for too long?"""

    def __init__(self, limit: float = SILENCE):
        self.limit, self.last = limit, None

    def beat(self, now: float) -> None:
        self.last = now

    def expired(self, now: float) -> bool:
        return self.last is None or now - self.last > self.limit


class Relay:
    """The signed channel to AURIX."""

    def __init__(self, url: str, key: bytes, opener: Optional[Callable] = None):
        if urlsplit(url).scheme not in ("http", "https"):
            raise ValueError("aurix_url must start with http:// or https://")
        self.url, self.key = url.rstrip("/"), key
        self.open = opener or urllib.request.build_opener(urllib.request.ProxyHandler({})).open

    def _post(self, path: str, body: bytes, kind: str, timeout: float) -> bytes:
        ts = repr(time.time())
        req = urllib.request.Request(self.url + path, data=body, method="POST", headers={
            "Content-Type": kind, "X-Hands-Ts": ts, "X-Hands-Sig": request_signature(self.key, ts, "POST", path, body)})
        with self.open(req, timeout=timeout) as r:
            return r.read(1_000_000)

    def poll(self, report: dict) -> Optional[dict]:
        """AURIX's reply, or None when there is none that can be trusted."""
        nonce = secrets.token_hex(16)
        try:
            out = json.loads(self._post("/api/hands/agent/poll", json.dumps(dict(report, nonce=nonce)).encode(), "application/json", 6))
        except (OSError, ValueError):
            return None
        if not isinstance(out, dict) or not hmac.compare_digest(str(out.get("sig", "")).encode(), reply_signature(self.key, out).encode()):
            return None
        return out if out.get("nonce") == nonce else None

    def frame(self, jpeg: bytes) -> None:
        try:
            self._post("/api/hands/agent/frame", jpeg, "image/jpeg", 6)
        except OSError:
            pass


class Desktop:
    """The one virtual machine, through the `multipass` command. No shell, no other machine name, ever."""

    def __init__(self, run: Run = subprocess.run):
        self.run = run

    def _mp(self, *args: str, timeout: float = 60, **kw: Any) -> subprocess.CompletedProcess:
        return self.run(["multipass", *args], capture_output=True, timeout=timeout, check=True, **kw)

    def info(self) -> dict:
        d = json.loads(self._mp("info", VM, "--format", "json", timeout=20).stdout)
        return d["info"][VM]

    def running(self) -> bool:
        """Unknown counts as running, so a stop is still tried."""
        try:
            return str(self.info().get("state", "")).lower() not in ("stopped", "deleted")
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            return True

    def address(self) -> str:
        for ip in self.info().get("ipv4") or []:
            if ipaddress.ip_address(ip).is_private:                            # the host-only network it lives on
                return ip
        raise RuntimeError("the virtual desktop has no address")

    def start_clean(self) -> None:
        self._mp("restore", f"{VM}.{SNAPSHOT}", "--destructive", timeout=180)
        self._mp("start", VM, timeout=240)

    def as_user(self, *args: str, timeout: float = 20) -> bytes:
        return self._mp("exec", VM, "--", "sudo", "-u", DESKTOP_USER, "env", "DISPLAY=:1", f"HOME=/home/{DESKTOP_USER}", *args, timeout=timeout).stdout

    def send_files(self, folder: str) -> None:
        self._mp("transfer", "--recursive", folder, f"{VM}:/home/ubuntu/inbox", timeout=300)
        self._mp("exec", VM, "--", "sudo", "cp", "-r", "--no-preserve=ownership", "/home/ubuntu/inbox", f"/home/{DESKTOP_USER}/", timeout=120)
        self._mp("exec", VM, "--", "sudo", "chown", "-R", f"{DESKTOP_USER}:{DESKTOP_USER}", f"/home/{DESKTOP_USER}/inbox", timeout=60)

    def picture(self) -> bytes:
        return self.as_user("import", "-window", "root", "-resize", "1280x", "-quality", "65", "jpg:-", timeout=10)

    def open_url(self, url: str) -> None:
        u = urlsplit(url)
        if u.scheme not in ("http", "https") or not u.hostname or any(c.isspace() for c in url):
            raise Refused("that is not a web address")
        self.as_user("/usr/local/bin/hands-open", url)

    def prepare(self, start: str) -> None:
        """Set out one practice task (vm/hands-start). Practice only: AURIX's model has no action for this."""
        if not re.fullmatch(r"(?:editor|files|blender|page:[a-z0-9-]{1,40})", start):
            raise Refused("unknown practice task")
        self.as_user("/usr/local/bin/hands-start", start, timeout=60)


def hard_stop(run: Run = subprocess.run) -> bool:
    """Pull the plug. True once Multipass confirms it."""
    try:
        run(["multipass", "stop", "--force", VM], capture_output=True, timeout=30, check=True)
        return True
    except (OSError, subprocess.SubprocessError):
        return False


def gpu_busy(run: Run = subprocess.run) -> bool:
    """Is a game or a render using the graphics card right now? (Used only to postpone scheduled work.)"""
    if not shutil.which("nvidia-smi"):
        return False
    try:
        out = run(["nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"], capture_output=True, timeout=5, check=True).stdout
        return max(int(x) for x in out.split()) >= 40
    except (OSError, subprocess.SubprocessError, ValueError):
        return False


class Agent:
    def __init__(self, cfg: dict, relay: Relay, desktop: Desktop, connect: Callable[[str], Noca], egress: Optional[Any] = None,
                 stop: Callable[[], bool] = hard_stop, clock: Callable[[], float] = time.monotonic, busy: Callable[[], bool] = gpu_busy):
        self.cfg, self.relay, self.desktop, self.connect, self.egress = cfg, relay, desktop, connect, egress
        self.stop_vm, self.clock, self.busy = stop, clock, busy
        self.dog = Watchdog()
        self.lock = threading.Lock()
        self.starting = threading.Lock()                                       # held while the machine is being brought up
        self.epoch = 0                                                         # goes up at every stop; older work is thrown away
        self.vm, self.mission, self.noca = "off", "", None                     # vm: off | starting | on | stopping
        self.result: Optional[dict] = None
        self.done: Dict[str, bool] = {}
        self.watching = False
        self.address = ""
        self._busy_at, self._busy = -1e9, False

    # -- power -----------------------------------------------------------------------------------------------------------------
    def power_off(self) -> None:
        """Always safe to call. Everything in flight becomes worthless first, then the machine goes off."""
        with self.lock:
            self.epoch += 1
            self.mission, self.noca, self.result, self.address = "", None, None, ""
            if self.vm != "off":
                self.vm = "stopping"
        if self.egress:
            self.egress.allow([])
        if self.vm == "stopping" and self.stop_vm() and not self.starting.locked() and not self.desktop.running():
            self.vm = "off"                                                    # not while a start is under way: it could still come up

    def _start(self, epoch: int) -> None:
        with self.starting:
            self._bring_up(epoch)

    def _bring_up(self, epoch: int) -> None:
        try:
            self.desktop.start_clean()
            if epoch != self.epoch:                                            # stopped meanwhile: the machine must not stay on
                self.stop_vm()
                return
            ip = self.desktop.address()
            if self.cfg.get("inbox"):
                self.desktop.send_files(self.cfg["inbox"])
            noca = self.connect(ip)
            for _ in range(90):
                if epoch != self.epoch:
                    return
                if noca.ready():
                    break
                time.sleep(1)
            else:
                raise RuntimeError("the desktop's controls did not come up")
            wrong = noca.mismatches()
            if wrong:
                raise RuntimeError("the desktop's controls differ from what this agent sends: " + "; ".join(wrong[:5]))
            with self.lock:
                if epoch == self.epoch:
                    self.noca, self.vm, self.address = noca, "on", ip
        except Exception as e:                                                 # noqa: BLE001 - whatever went wrong, the desktop goes off
            print("could not start the desktop:", e, flush=True)
            if epoch == self.epoch:
                self.power_off()
                self._retry_at = self.clock() + 60

    # -- one action ------------------------------------------------------------------------------------------------------------
    def _work(self, action: dict, noca: Noca, epoch: int) -> None:
        aid, res = str(action["id"]), {"ok": True, "why": "", "observation": {}}
        try:
            kind = action.get("kind")
            if kind == "look":
                res["observation"] = noca.look()
            elif kind == "prepare":
                self.desktop.prepare(str(action.get("start", "")))
                time.sleep(3 * SETTLE)
            elif kind == "check":
                res["observation"] = {"passed": self._check(action.get("check") or {})}
            else:
                self.desktop.open_url(str(action.get("url", ""))) if kind == "open_url" else noca.act(action)
                time.sleep(SETTLE if kind != "open_url" else 3 * SETTLE)
                try:
                    res["observation"] = noca.look()
                except (Refused, Unsure):
                    pass                                                       # it was done; AURIX looks again by itself
        except Refused as e:
            res = {"ok": False, "why": "stale" if e.stale else str(e), "observation": {}}
        except Unsure as e:
            res = {"ok": False, "why": str(e), "observation": {}}
        except Exception as e:                                                 # noqa: BLE001
            res = {"ok": False, "why": f"the desktop failed ({type(e).__name__}); the action may or may not have happened", "observation": {}}
        with self.lock:
            if epoch == self.epoch:
                self.result = dict(res, id=aid)

    def _check(self, c: dict) -> bool:
        """Did a practice task work? Looks at a file in the desktop user's home. AURIX's model cannot ask for this (hands_brain.py)."""
        path = str(c.get("file", ""))
        if not path or path.startswith("/") or ".." in path.split("/"):
            return False
        full = f"/home/{DESKTOP_USER}/{path}"
        try:
            if "min_bytes" in c:
                return int(self.desktop.as_user("stat", "-c", "%s", full).split()[0]) >= int(c["min_bytes"])
            text = self.desktop.as_user("cat", full).decode("utf-8", "replace")
        except (OSError, subprocess.SubprocessError, ValueError, IndexError):
            return bool(c.get("absent"))
        if c.get("absent"):
            return False
        return text.strip() == str(c["text"]).strip() if "text" in c else str(c.get("contains", "\0")).lower() in text.lower()

    # -- the loop --------------------------------------------------------------------------------------------------------------
    def step(self) -> float:
        """One poll and what follows from it. Returns how long to wait before the next."""
        if self.clock() - self._busy_at > 30:
            self._busy_at, self._busy = self.clock(), self.busy()
        with self.lock:
            sent = self.result
            report = {"vm": self.vm, "ready": self.noca is not None, "mission": self.mission, "gpu_busy": self._busy, "result": sent}
        out = self.relay.poll(report)
        now = self.clock()
        if out is None:
            if self.vm != "off" and self.dog.expired(now):
                print("AURIX has gone silent; switching the desktop off", flush=True)
                self.power_off()
            return POLL_BUSY if self.vm != "off" else POLL_IDLE
        self.dog.beat(now)
        with self.lock:
            if self.result is sent:
                self.result = None                                             # delivered
        self.watching = bool(out.get("watching"))
        want = "" if out.get("stop") else str(out.get("run") or "")
        if want != self.mission or self.vm == "stopping":
            if self.vm != "off":
                self.power_off()
            if want and self.vm == "off" and now >= getattr(self, "_retry_at", 0):
                with self.lock:
                    self.mission, self.vm, epoch = want, "starting", self.epoch
                print("starting a clean desktop for", want, flush=True)
                if self.egress:
                    self.egress.allow([str(h) for h in out.get("hosts") or []])
                threading.Thread(target=self._start, args=(epoch,), daemon=True).start()
            return POLL_BUSY
        action = out.get("action")
        if want and self.noca and isinstance(action, dict) and action.get("id") and str(action["id"]) not in self.done:
            self.done = dict(list(self.done.items())[-200:])
            self.done[str(action["id"])] = True                                # at most once, whatever happens to the answer
            threading.Thread(target=self._work, args=(action, self.noca, self.epoch), daemon=True).start()
            return 0.1
        return POLL_BUSY if want else POLL_IDLE

    def frames(self) -> None:
        while True:
            t0 = time.monotonic()
            if self.vm == "on":
                try:
                    self.relay.frame(self.desktop.picture())
                except (OSError, subprocess.SubprocessError):
                    pass
            time.sleep(max(0.2, (0.5 if self.watching else 10) - (time.monotonic() - t0)))

    def forever(self) -> None:
        self.vm = "stopping"                                                   # whatever was left running from last time goes off first
        self.power_off()
        threading.Thread(target=self.frames, daemon=True).start()
        try:
            while True:
                time.sleep(self.step())
        finally:
            for _ in range(10):
                self.vm = "stopping"
                self.power_off()
                if self.vm == "off":
                    break
                time.sleep(1)


def load_config(path: str) -> dict:
    cfg = json.loads(Path(path).read_text(encoding="utf-8"))
    for need in ("aurix_url", "key_file", "controller_token_file", "controller_ca_file"):
        if not cfg.get(need):
            raise SystemExit(f"{need} is missing in {path}")
    for name in ("key_file", "controller_token_file", "controller_ca_file"):   # a bare name means: next to the config file
        cfg[name] = str(Path(path).resolve().parent / Path(cfg[name]).expanduser())
    return cfg


def _secret(path: str) -> str:
    return Path(path).read_text(encoding="utf-8").split()[0]


def connector(cfg: dict) -> Callable[[str], Noca]:
    """Controls are only ever looked for at the virtual machine's own address, never at one from a file or a message."""
    return lambda ip: Noca(f"https://{ip}:8000", _secret(cfg["controller_token_file"]), https_transport(cfg["controller_ca_file"]))


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="AURIX hands: host agent")
    ap.add_argument("command", choices=("check", "proxy", "run"))
    ap.add_argument("config")
    args = ap.parse_args(argv)
    cfg, desktop = load_config(args.config), Desktop()
    if args.command == "check":
        noca = connector(cfg)(desktop.address())
        wrong = noca.mismatches() if noca.ready() else ["the controls do not answer (is the desktop on?)"]
        print("\n".join("NO-GO  " + w for w in wrong) if wrong else "GO  the desktop's controls match this agent")
        return 1 if wrong else 0
    bind, port = str(cfg.get("proxy_bind", "0.0.0.0")), int(cfg.get("proxy_port", 3128))
    if args.command == "proxy":
        ip = desktop.address()
        Egress(bind, port, lambda client: client == ip)
        print("the proxy is up and opens nothing - Ctrl+C ends it", flush=True)
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            return 0
    key = bytes.fromhex(_secret(cfg["key_file"]))
    if len(key) < 32:
        raise SystemExit("the key must be at least 64 hex characters")
    agent = Agent(cfg, Relay(cfg["aurix_url"], key), desktop, connector(cfg))
    agent.egress = Egress(bind, port, lambda ip: bool(agent.mission) and ip == agent.address)
    print("connected side: calling", cfg["aurix_url"], "- Ctrl+C stops it", flush=True)
    try:
        agent.forever()
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
