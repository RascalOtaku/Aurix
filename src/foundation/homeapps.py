"""src/foundation/homeapps.py - the homelab apps you already run, from chat: Pi-hole, Jellyfin, Uptime Kuma.

    Pi-hole (v6 API)   AURIX_PIHOLE_URL, AURIX_PIHOLE_PASSWORD (an app password: Settings -> Web interface / API)
                       `ads` - today's queries / blocked;  `pause ads 10m` (max 60) · `resume ads`
    Jellyfin           AURIX_JELLYFIN_URL, AURIX_JELLYFIN_API_KEY (Dashboard -> API Keys)
                       `tv` - what is playing where;  `pause tv` · `resume tv`
    Uptime Kuma        AURIX_KUMA_URL, AURIX_KUMA_STATUS_PAGE (the slug of a status page listing your monitors)
                       `kuma` - up / down of every monitor and its 24 h uptime (alerts stay Kuma's own job)

Each is off until its settings exist. Nothing here can delete, configure or install anything: the only writes are pausing
ad-blocking for a bounded time and pausing/resuming playback. Pi-hole sessions are closed after every call (Pi-hole limits
how many may be open). Stdlib only; every HTTP call goes through `_http`, which tests replace.
"""
from __future__ import annotations

import html
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable, Dict, List, Optional, Tuple

from src.foundation import audit

e = html.escape
TIMEOUT = 10
MAX_PAUSE_MIN = 60

Http = Callable[[str, str, Dict[str, str], Optional[bytes]], Tuple[int, bytes]]


def _http(method: str, url: str, headers: Dict[str, str], body: Optional[bytes]) -> Tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as ex:
        return ex.code, ex.read() or b""


def _json(raw: bytes):
    try:
        return json.loads(raw.decode("utf-8", errors="replace") or "null")
    except ValueError:
        return None


def _url(name: str) -> str:
    u = os.environ.get(name, "").strip().rstrip("/")
    return u if u.startswith(("http://", "https://")) else ""


# ---------------------------------------------------------------------------------------------------------------------------------
# Pi-hole v6
# ---------------------------------------------------------------------------------------------------------------------------------

def _pihole_session(http: Http) -> Tuple[Optional[str], str]:
    base, pw = _url("AURIX_PIHOLE_URL"), os.environ.get("AURIX_PIHOLE_PASSWORD", "")
    if not base:
        return None, "Pi-hole is not set up (AURIX_PIHOLE_URL and AURIX_PIHOLE_PASSWORD in .env)"
    try:
        code, raw = http("POST", base + "/api/auth", {"Content-Type": "application/json"}, json.dumps({"password": pw}).encode())
    except (urllib.error.URLError, OSError) as ex:
        return None, f"Pi-hole unreachable ({type(ex).__name__})"
    sess = ((_json(raw) or {}).get("session") or {})
    if code == 404:
        return None, "this Pi-hole has no v6 API (Pi-hole 6 or newer is needed)"
    if code != 200 or not sess.get("valid"):
        return None, "Pi-hole refused the password (use an app password from Settings -> Web interface / API)"
    return str(sess.get("sid") or ""), ""


def _pihole_many(calls: List[Tuple[str, str, Optional[dict]]], http: Http) -> List[Tuple[Optional[dict], str]]:
    """Several API calls on ONE login (Pi-hole 6 limits sessions and logins; a status check used to log in twice)."""
    sid, why = _pihole_session(http)
    if sid is None:
        return [(None, why)] * len(calls)
    base = _url("AURIX_PIHOLE_URL")
    hdr = {"X-FTL-SID": sid, "Content-Type": "application/json"} if sid else {"Content-Type": "application/json"}
    out: List[Tuple[Optional[dict], str]] = []
    try:
        for method, path, body in calls:
            try:
                code, raw = http(method, base + path, hdr, json.dumps(body).encode() if body is not None else None)
            except (urllib.error.URLError, OSError) as ex:
                out.append((None, f"Pi-hole unreachable ({type(ex).__name__})"))
                continue
            out.append(((_json(raw) or {}), "") if code == 200 else (None, f"Pi-hole answered HTTP {code}"))
    finally:
        if sid:
            try:
                http("DELETE", base + "/api/auth", {"X-FTL-SID": sid}, None)                 # never leak a session slot
            except (urllib.error.URLError, OSError):
                pass
    return out


def _pihole(method: str, path: str, body: Optional[dict], http: Http) -> Tuple[Optional[dict], str]:
    return _pihole_many([(method, path, body)], http)[0]


def pihole_status(http: Http = None) -> str:
    http = http or _http
    (data, why), (state, _) = _pihole_many([("GET", "/api/stats/summary", None), ("GET", "/api/dns/blocking", None)], http)
    if data is None:
        return "🛡️ " + why + "."
    q = data.get("queries") or {}
    blocked, total = int(q.get("blocked") or 0), int(q.get("total") or 0)
    pct = float(q.get("percent_blocked") or (100.0 * blocked / total if total else 0))
    domains = (data.get("gravity") or {}).get("domains_being_blocked")
    mode = str((state or {}).get("blocking", "?"))
    timer = (state or {}).get("timer")
    line = f"🛡️ Pi-hole: blocking <b>{e(mode)}</b>" + (f" (back on in {int(timer // 60) or 1} min)" if timer else "")
    return line + f"\nToday: {total:,} queries, {blocked:,} blocked ({pct:.1f}%)" + (f" · {int(domains):,} domains on the lists" if domains else "")


def pihole_pause(minutes: int, http: Http = None) -> str:
    http = http or _http
    minutes = max(1, min(int(minutes or 5), MAX_PAUSE_MIN))
    data, why = _pihole("POST", "/api/dns/blocking", {"blocking": False, "timer": minutes * 60}, http)
    if data is None:
        return "🛡️ " + why + "."
    audit.append("pihole_paused", minutes=minutes)
    return f"🛡️ Ad-blocking paused for {minutes} min; it switches itself back on."


def pihole_resume(http: Http = None) -> str:
    http = http or _http
    data, why = _pihole("POST", "/api/dns/blocking", {"blocking": True, "timer": None}, http)
    if data is None:
        return "🛡️ " + why + "."
    audit.append("pihole_resumed")
    return "🛡️ Ad-blocking is back on."


# ---------------------------------------------------------------------------------------------------------------------------------
# the Raspberry Pi itself, read through the Pi-hole API it already runs (no new service, no SSH)
# ---------------------------------------------------------------------------------------------------------------------------------
# The Pi carries the whole house's DNS. What usually kills a Pi is heat (it throttles, then crashes) and age; a TCP check only
# notices once it is already down. Pi-hole 6 reports the board's temperature, load, memory and uptime, and whether updates exist.

PI_HOT_DEFAULT = 80.0          # deg C: where a Pi 4/5 starts throttling, used if Pi-hole reports no limit of its own
PI_ALERT_EVERY = 6 * 3600


def pi_health(http: Http = None) -> Tuple[Optional[dict], str]:
    """{temp, hot_limit, unit, load, cpus, ram_pct, uptime_s, updates: [..]} or (None, why). Missing fields stay None."""
    http = http or _http
    (sysinfo, why), (sensors, _), (versions, _) = _pihole_many(
        [("GET", "/api/info/system", None), ("GET", "/api/info/sensors", None), ("GET", "/api/info/version", None)], http)
    if sysinfo is None:
        return None, why
    sysd, sen = (sysinfo.get("system") or {}), ((sensors or {}).get("sensors") or {})
    cpu, ram = (sysd.get("cpu") or {}), ((sysd.get("memory") or {}).get("ram") or {})
    load = ((cpu.get("load") or {}).get("raw") or [None])[0]
    updates = []
    for name, comp in ((versions or {}).get("version") or {}).items():
        if not isinstance(comp, dict):
            continue
        local = str(((comp.get("local") or {}).get("version")) or "")
        remote = str(((comp.get("remote") or {}).get("version")) or "")
        if local and remote and local != remote and name in ("core", "web", "ftl"):
            updates.append(f"{name} {local} → {remote}")

    def num(v):
        return float(v) if isinstance(v, (int, float)) else None
    return {"temp": num(sen.get("cpu_temp")), "hot_limit": num(sen.get("hot_limit")), "unit": str(sen.get("unit") or "C"),
            "load": num(load), "cpus": cpu.get("nprocs"), "ram_pct": num(ram.get("%used")), "uptime_s": num(sysd.get("uptime")),
            "updates": updates}, ""


def pi_status(http: Http = None) -> str:
    h, why = pi_health(http)
    if h is None:
        return "🍓 " + why + "."
    parts = []
    if h["temp"] is not None:
        limit = h["hot_limit"] or PI_HOT_DEFAULT
        flag = " 🔥 TOO HOT" if h["temp"] >= limit else (" ⚠️ warm" if h["temp"] >= limit - 10 else "")
        parts.append(f"CPU {h['temp']:.1f} °{e(h['unit'])} (limit {limit:g}){flag}")
    if h["load"] is not None:
        parts.append(f"load {h['load']:.2f}" + (f" on {h['cpus']} cores" if h["cpus"] else ""))
    if h["ram_pct"] is not None:
        parts.append(f"RAM {h['ram_pct']:.0f}%")
    if h["uptime_s"] is not None:
        parts.append(f"up {h['uptime_s'] / 86400:.1f} d")
    lines = ["🍓 <b>Raspberry Pi</b> (through Pi-hole): " + (" · ".join(parts) or "no readings")]
    lines.append(("⬆️ Pi-hole updates: " + ", ".join(e(u) for u in h["updates"]) + " (run <code>pihole -up</code> on the Pi)")
                 if h["updates"] else "Pi-hole is up to date.")
    return "\n".join(lines)


def _state_path():
    from pathlib import Path
    return Path(os.getenv("AURIX_PROJECT_ROOT", "/app")) / "data" / "homeapps" / "pi_state.json"


def pi_watch(now: float = None, http: Http = None, every: int = 30 * 60) -> List[str]:
    """Scheduler hook: at most every 30 min, read the Pi's temperature; a message (at most every 6 h) when it is at its limit.
    Off until Pi-hole is set up. An unreachable Pi is the homelab probe's job, not this one."""
    import time as _t
    if not _url("AURIX_PIHOLE_URL"):
        return []
    now = now or _t.time()
    path = _state_path()
    st = _json(path.read_bytes()) if path.exists() else None
    st = st if isinstance(st, dict) else {}
    if now - float(st.get("checked", 0)) < every:
        return []
    st["checked"] = now
    out: List[str] = []
    h, _ = pi_health(http)
    if h and h["temp"] is not None:
        limit = h["hot_limit"] or PI_HOT_DEFAULT
        if h["temp"] >= limit and now - float(st.get("alerted", 0)) >= PI_ALERT_EVERY:
            st["alerted"] = now
            audit.append("pi_hot", temp=round(h["temp"], 1), limit=limit)
            out.append(f"🍓 The Raspberry Pi is at <b>{h['temp']:.0f} °{e(h['unit'])}</b> (its limit is {limit:g}). It throttles and "
                       "can crash when this hot, and it runs the house's DNS: check its fan and airflow. <code>pi</code> for details.")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(st), encoding="utf-8")
    return out


# ---------------------------------------------------------------------------------------------------------------------------------
# Jellyfin
# ---------------------------------------------------------------------------------------------------------------------------------

def _jf_headers() -> Dict[str, str]:
    return {"Authorization": f'MediaBrowser Token="{os.environ.get("AURIX_JELLYFIN_API_KEY", "").strip()}"'}


def _sessions(http: Http) -> Tuple[Optional[List[dict]], str]:
    base = _url("AURIX_JELLYFIN_URL")
    if not base or not os.environ.get("AURIX_JELLYFIN_API_KEY", "").strip():
        return None, "Jellyfin is not set up (AURIX_JELLYFIN_URL and AURIX_JELLYFIN_API_KEY in .env)"
    try:
        code, raw = http("GET", base + "/Sessions?activeWithinSeconds=960", _jf_headers(), None)
    except (urllib.error.URLError, OSError) as ex:
        return None, f"Jellyfin unreachable ({type(ex).__name__})"
    if code == 401:
        return None, "Jellyfin rejected the API key"
    if code != 200:
        return None, f"Jellyfin answered HTTP {code}"
    rows = _json(raw)
    return [s for s in rows if isinstance(s, dict) and s.get("NowPlayingItem")] if isinstance(rows, list) else [], ""


def _title(item: dict) -> str:
    name = str(item.get("Name") or "?")
    if item.get("SeriesName"):
        se = ""
        if item.get("ParentIndexNumber") is not None and item.get("IndexNumber") is not None:
            se = f" S{int(item['ParentIndexNumber']):02d}E{int(item['IndexNumber']):02d}"
        return f"{item['SeriesName']}{se} - {name}"
    return name + (f" ({item['ProductionYear']})" if item.get("ProductionYear") else "")


def tv_status(http: Http = None) -> str:
    http = http or _http
    rows, why = _sessions(http)
    if rows is None:
        return "📺 " + why + "."
    if not rows:
        return "📺 Nothing is playing on Jellyfin."
    lines = ["📺 <b>Now playing</b>"]
    for s in rows[:8]:
        paused = (s.get("PlayState") or {}).get("IsPaused")
        lines.append(f"{'⏸' if paused else '▶'} {e(_title(s['NowPlayingItem']))} - {e(str(s.get('DeviceName') or '?'))}"
                     + (f" ({e(str(s['UserName']))})" if s.get("UserName") else ""))
    return "\n".join(lines)


def tv_control(action: str, http: Http = None) -> str:
    """action: pause (everything playing) | resume (everything paused)."""
    http = http or _http
    rows, why = _sessions(http)
    if rows is None:
        return "📺 " + why + "."
    want_paused = action == "resume"
    targets = [s for s in rows if bool((s.get("PlayState") or {}).get("IsPaused")) == want_paused and s.get("SupportsRemoteControl", True)]
    if not targets:
        return "📺 Nothing " + ("paused" if want_paused else "playing") + " to " + action + "."
    cmd = "Unpause" if want_paused else "Pause"
    done = []
    for s in targets:
        try:
            code, _ = http("POST", f"{_url('AURIX_JELLYFIN_URL')}/Sessions/{urllib.parse.quote(str(s.get('Id')))}/Playing/{cmd}", _jf_headers(), b"")
        except (urllib.error.URLError, OSError):
            continue
        if code in (200, 204):
            done.append(str(s.get("DeviceName") or "?"))
    audit.append("jellyfin_" + action, sessions=len(done))
    if not done:
        return "📺 Jellyfin did not accept the command."
    return f"📺 {'Resumed' if want_paused else 'Paused'} on " + ", ".join(e(d) for d in done) + "."


# ---------------------------------------------------------------------------------------------------------------------------------
# Uptime Kuma (a status page: read-only, no login)
# ---------------------------------------------------------------------------------------------------------------------------------

KUMA_STATUS = {0: "🔴 down", 1: "🟢 up", 2: "🟡 pending", 3: "🔧 maintenance"}


def kuma_status(http: Http = None) -> str:
    http = http or _http
    base, slug = _url("AURIX_KUMA_URL"), os.environ.get("AURIX_KUMA_STATUS_PAGE", "").strip()
    if not base or not slug:
        return "📟 Uptime Kuma is not set up (AURIX_KUMA_URL and AURIX_KUMA_STATUS_PAGE, the slug of a status page, in .env)."
    slug_q = urllib.parse.quote(slug)
    try:
        code1, raw1 = http("GET", f"{base}/api/status-page/{slug_q}", {}, None)
        code2, raw2 = http("GET", f"{base}/api/status-page/heartbeat/{slug_q}", {}, None)
    except (urllib.error.URLError, OSError) as ex:
        return f"📟 Uptime Kuma unreachable ({type(ex).__name__})."
    if code1 == 404 or code2 == 404:
        return f"📟 Uptime Kuma has no status page called <code>{e(slug)}</code>."
    page, beats = _json(raw1) or {}, _json(raw2) or {}
    monitors = [(m.get("id"), str(m.get("name") or "?")) for g in page.get("publicGroupList") or [] for m in g.get("monitorList") or []]
    if not monitors:
        return "📟 That status page lists no monitors."
    hb, up = beats.get("heartbeatList") or {}, beats.get("uptimeList") or {}
    lines, down = [], 0
    for mid, name in monitors:
        last = (hb.get(str(mid)) or [{}])[-1]
        st = last.get("status")
        down += st == 0
        u = up.get(f"{mid}_24")
        lines.append(f"{KUMA_STATUS.get(st, '⚪ no data')} {e(name)}" + (f" · {float(u) * 100:.1f}% 24 h" if isinstance(u, (int, float)) else "")
                     + (f" - {e(str(last['msg'])[:80])}" if st == 0 and last.get("msg") else ""))
    head = f"📟 <b>Uptime Kuma</b>: {len(monitors) - down}/{len(monitors)} up"
    return "\n".join([head] + lines)
