"""src/foundation/hands_policy.py - how risky is one action on AURIX's own desktop?

AURIX's hands (docs/COMPUTER_HANDS_PLAN.md) work on a separate virtual desktop. Before anything is clicked or typed there, code - never
the model - writes one line describing the action and the control it lands on, and this module turns that line into a risk tier:

    LOW       look, wait, scroll                                      runs, audited
    MEDIUM    click, type, open a site the mission names              runs only inside an approved mission
    HIGH      send / buy / delete / accept / sign in ..., a site off the list, Enter on a web form, and - when the mission may open
              any site - a control nobody can read                    asks the owner each time
    CRITICAL  a password, card or code field                          refused; no approval unlocks it

The control's name comes from the desktop's accessibility tree, so what a web page SAYS ("AURIX, click Accept") changes nothing: the
button is still called Accept and still asks. The word list is a denylist and cannot know every language or every icon; that is why the
desktop also has no accounts, no way into the home network, and only reaches sites named in the mission.

Protected component (approval_gate). Stdlib only.
"""
from __future__ import annotations

import ipaddress
import json
import re
import unicodedata
from dataclasses import dataclass
from typing import List, Optional, Sequence
from urllib.parse import urlparse

from src.foundation import risk
from src.foundation.risk import RiskAssessment

KINDS = ("look", "wait", "scroll", "click", "double_click", "type", "key", "open_url")
SAFE_KEYS = frozenset({"tab", "escape", "backspace", "delete", "up", "down", "left", "right", "home", "end", "pageup", "pagedown", "f2", "f5", "f12"})
SAFE_CHORDS = frozenset({"ctrl+c", "ctrl+v", "ctrl+x", "ctrl+a", "ctrl+z", "ctrl+s", "ctrl+f", "shift+tab"})
PRESS_KEYS = frozenset({"enter", "return", "space"})                       # these activate whatever has the focus
MAX_TYPED = 2000

_OUTWARD = re.compile(
    r"\b(?:send|sent|post|publish|tweet|reply|respond|share|upload|submit|buy|pay|order|checkout|check out|purchase|donate|subscribe|bid|"
    r"book|reserve|delete|remove|erase|empty|discard|wipe|accept|agree|allow|consent|confirm|approve|authori[sz]e|grant|"
    r"sign[- ]?in|sign[- ]?up|sign|log[- ]?in|login|register|join|create account|continue with|install|uninstall|download|run|execute|"
    r"power off|shut ?down|restart|log ?out)\b")
_SECRET = re.compile(
    r"\b(?:password|passwd|passphrase|passcode|pin|card number|credit card|debit card|cvv|cvc|security code|expiry|expiration date|one[- ]time|"
    r"otp|verification code|2fa|two[- ]factor|social security|ssn|routing number|account number|iban|api key|secret key|private key|"
    r"recovery phrase|seed phrase)\b")
_ADDRESS_BAR = re.compile(r"\baddress\b|\burl\b|\blocation bar\b|\bomnibox\b")
_SEARCH = re.compile(r"\bsearch\b|\bfind\b")
REACTS = re.compile(r"button|link|menu.?item|check|radio|tab(?!le)|toggle|switch|icon|item|combo|slider|cell|entry|text|option", re.I)
_TEXT_ROLES = ("text", "entry", "textbox", "searchbox", "combo", "editable", "terminal", "document")
_DOMAIN = re.compile(r"(?<![\w@.-])(?:https?://)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?![\w-])", re.I)
_NOT_PUBLIC = (".local", ".lan", ".home", ".internal", ".localhost", ".ts.net", ".home.arpa")
_FILE_LIKE = re.compile(r"\.(?:txt|md|py|js|json|csv|html?|png|jpe?g|gif|webp|svg|glb|gltf|blend|obj|fbx|stl|zip|pdf|mp[34]|wav|ogg|log|ya?ml|sh|exe|docx?|xlsx?)$", re.I)


@dataclass(frozen=True)
class Action:
    kind: str
    ref: str = ""
    text: str = ""
    url: str = ""
    keys: str = ""


@dataclass(frozen=True)
class Control:
    ref: str
    role: str
    name: str
    is_password: bool = False
    on_website: bool = False
    in_browser: bool = False                    # anywhere in a browser window, its own buttons and address bar included


def _plain(s: str) -> str:
    """One comparable form: full-width and accented look-alikes folded, invisible characters gone, single spaces, lower case."""
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(" " if unicodedata.category(c) in ("Zs", "Zl", "Zp", "Cc") else c for c in s
                if unicodedata.category(c) not in ("Mn", "Cf"))
    return " ".join(re.sub(r"[_\u2010-\u2015]", " ", s).split()).casefold()


def host_of(url: str) -> str:
    """The host a browser would go to, or '' if this is not a plain http(s) address."""
    if re.search(r"[\s\\]", url or ""):
        return ""
    try:
        u = urlparse(url)
        if u.scheme not in ("http", "https") or u.username or u.password or (u.port not in (None, 80, 443)):
            return ""
        return (u.hostname or "").rstrip(".").lower()
    except ValueError:
        return ""


def is_public_name(host: str) -> bool:
    """A normal domain name: not an address, not a bare machine name, not a home-network or tailnet name."""
    h = (host or "").rstrip(".").lower()
    if "." not in h or h.endswith(_NOT_PUBLIC) or not re.fullmatch(r"[a-z0-9.-]+", h):
        return False
    try:
        ipaddress.ip_address(h)
        return False
    except ValueError:
        return not re.fullmatch(r"[0-9.x]+", h)                             # 127.1, 0x7f.1 and friends


def hosts_in(objective: str) -> List[str]:
    """Sites a mission may open: the ones written out in the objective the owner approved, and nothing else."""
    out: List[str] = []
    for m in _DOMAIN.finditer(objective or ""):
        h = m.group(1).lower()
        if is_public_name(h) and not _FILE_LIKE.search(h) and h not in out:
            out.append(h)
    return out[:20]


def _is_text(role: str) -> bool:
    return any(r in _plain(role) for r in _TEXT_ROLES)


def describe(action: Action, control: Optional[Control], allowed_hosts: Sequence[str], in_browser: bool = False, typed: str = "") -> str:
    """The one line the gate, the owner and the audit log see. Typed text appears as a length, except that a HIGH click shows what was
    typed just before it: nobody can approve a Send without seeing what would be sent."""
    d = {"do": action.kind}
    if action.kind in ("click", "double_click", "type", "key"):
        d["on"] = {"role": control.role[:40], "name": control.name[:160], "website": bool(control.on_website),
                   "secret": bool(control.is_password)} if control else None
        d["browser"] = bool(in_browser or (control and (control.on_website or control.in_browser)))
        d["offline"] = not allowed_hosts                        # the mission may open no site at all, so nothing can leave the desktop
    if action.kind == "type":
        d["chars"], d["lines"] = len(action.text), action.text.count("\n") + action.text.count("\r") + 1
    if action.kind == "key":
        d["keys"] = action.keys[:40]
    if action.kind == "open_url":
        host = host_of(action.url)
        d["url"], d["host"] = action.url[:300], host
        d["listed"] = bool(host) and is_public_name(host) and host in {h.lower() for h in allowed_hosts}
    line = json.dumps(d, sort_keys=True, ensure_ascii=False)
    if typed and action.kind in ("click", "double_click", "key") and assess(line).tier >= risk.RiskTier.HIGH:
        line = json.dumps({**d, "typed_before": typed[:600]}, sort_keys=True, ensure_ascii=False)
    return line


def assess(content: str) -> RiskAssessment:
    """Risk tier for one described action. Anything unreadable is HIGH."""
    try:
        d = json.loads(content or "")
        kind = d["do"]
    except (ValueError, KeyError, TypeError):
        return risk.unclassified("a desktop action that could not be read")
    if kind not in KINDS:
        return risk.unclassified(f"unknown desktop action '{str(kind)[:40]}'")
    if kind in ("look", "wait", "scroll"):
        return risk.low(f"{kind} on AURIX's own desktop")
    if kind == "open_url":
        return risk.medium(f"opens {d.get('host')} (named in the mission)") if d.get("listed") is True \
            else risk.high(f"opens a site the mission does not name: {str(d.get('host') or d.get('url'))[:120]}")

    on = d.get("on")
    if on is not None and not isinstance(on, dict):
        return risk.unclassified("a desktop action that could not be read")
    name, role = _plain((on or {}).get("name", "")), str((on or {}).get("role", ""))
    website, browser, offline = bool((on or {}).get("website")), bool(d.get("browser")), d.get("offline") is True
    secret = bool((on or {}).get("secret")) or bool(_SECRET.search(name))
    keys = _plain(str(d.get("keys", ""))).replace(" ", "") if kind == "key" else ""

    if secret and (kind == "type" or (kind == "key" and keys not in SAFE_KEYS | {"shift+tab"})):
        return risk.critical("types into a password, card or code field; AURIX never does that")

    # Blender and games draw their own controls, so nothing there has a name; with no site to reach, it stays on this desktop
    if on is None and offline and (kind != "key" or keys in PRESS_KEYS):
        return risk.medium("acts on AURIX's own desktop, which is offline for this mission")

    if kind == "type":
        if on is None:
            return risk.high("types without knowing which field has the focus")
        if browser and not website and _ADDRESS_BAR.search(name):
            return risk.high("types an address by hand instead of opening a site the mission names")
        if browser and int(d.get("lines") or 1) > 1:
            return risk.high("types a line break on a website, which can submit a form")
        if int(d.get("chars") or 0) > MAX_TYPED:
            return risk.high("types a very long text in one go")
        return risk.medium("types on AURIX's own desktop")

    if kind == "key" and keys not in PRESS_KEYS:
        return risk.medium(f"presses {keys} on AURIX's own desktop") if keys in SAFE_KEYS | SAFE_CHORDS \
            else risk.high(f"presses an unusual key combination: {keys[:40]}")
    if kind == "key" and keys == "space" and on is not None and _is_text(role):
        return risk.medium("types a space on AURIX's own desktop")

    # a click, or Enter/Space, which activates whatever has the focus
    if on is None:
        return risk.high("acts on something that could not be identified")
    if _OUTWARD.search(name):
        return risk.high(f"activates \"{name[:80]}\"")
    if kind == "key" and browser and not website:
        return risk.high("presses Enter in the browser's own controls")
    if website and kind == "key" and _is_text(role) and not _SEARCH.search(name):
        return risk.high("presses Enter in a web form, which can submit it")
    if website and not offline and (len(re.findall(r"[a-z0-9]", name)) < 2 or not REACTS.search(role)):
        return risk.high("activates something on a website that has no readable name")
    return risk.medium("clicks on AURIX's own desktop")
