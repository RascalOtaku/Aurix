"""src/foundation/hygiene.py - catch the mistakes an agent makes when it works for the owner remotely.

Found in the Dec 23 test of the screen panel (owner away from the PC, driving AURIX from Telegram):

* it asked the owner, in chat, for his Gmail password / app token                 -> asks_for_secret()
* it ran `ssh -i /path/to/private/key ...`, a placeholder it made up              -> placeholder_in()
* after "No route to host" it kept proposing more ssh to the same box             -> remote_hosts() / unreachable()
* it printed the owner's full email address in a plan card                        -> mask_email()
* it asked the owner for things it could look up itself (mission details, paths)  -> self_lookup_question()

Pure functions, stdlib only, no state: approval_gate.py keeps the state (which hosts failed, when) and decides.
Every check is deliberately narrow so it does not fire on ordinary text.
"""
from __future__ import annotations

import os
import re
import shlex
from typing import List, Optional

# ---------------------------------------------------------------------------
# Secrets in chat
# ---------------------------------------------------------------------------

_SECRET_NOUN = (r"(?:pass(?:word|code|phrase)|app[- ]?(?:specific )?(?:password|token)|api[ _-]?key|access token|"
                r"auth(?:entication)? token|bearer token|\btoken\b|2fa(?: code)?|mfa code|otp\b|one[- ]time (?:code|password)|"
                r"verification code|sign[- ]?in code|login code|security code|recovery (?:code|phrase)|seed phrase|"
                r"private key|pin\b)")
_ASK_VERB = r"(?:what(?:'s| is| are)|send|give|provide|share|enter|type|tell|paste|need|reply with)"
# A question to the owner for a secret: an ask verb and a secret noun in one sentence that is a question,
# or a choice list that offers "I will provide the password".
_IN_SENTENCE = r"(?:[^.?!\n]|\.(?=\S))"          # a dot inside a word (an email, a domain) does not end the sentence
_ASK_SECRET_RE = re.compile(_ASK_VERB + r"\b" + _IN_SENTENCE + r"{0,80}?" + _SECRET_NOUN
                            + r"(?:[^.!\n]|\.(?=\S)){0,80}\?", re.IGNORECASE)
_CHOICE_SECRET_RE = re.compile(r"\bI(?:'ll| will) (?:provide|send|give|type|enter|paste)\b[^.\n]{0,40}" + _SECRET_NOUN,
                               re.IGNORECASE)
_NEGATED_RE = re.compile(r"\b(?:don'?t|do not|never|won'?t|will not|not|no need to)\b[^.?!\n]{0,30}$", re.IGNORECASE)

SIGN_IN_HANDOFF = (
    "I can't sign in for you, and I never ask for passwords, app tokens or sign-in codes in chat. "
    "If a browser profile on the PC is already signed in, I'll use that. Otherwise open the screen panel, "
    "sign in yourself, and tell me when you're in."
)


def asks_for_secret(text: str) -> bool:
    """True if `text` asks the owner to hand over a password, token, key or sign-in code."""
    t = text or ""
    if _CHOICE_SECRET_RE.search(t):
        return True
    for m in _ASK_SECRET_RE.finditer(t):
        if not _NEGATED_RE.search(t[max(0, m.start() - 40):m.start()]):
            return True
    return False


# ---------------------------------------------------------------------------
# Self-answerable questions
# ---------------------------------------------------------------------------

# Things AURIX can read with its own tools: its own missions/cases/approvals, files, paths, logs, keys, IPs, config.
_SELF_LOOKUP_RE = re.compile(
    r"\b(?:m-[0-9a-f]{5,}|c-[0-9a-f]{5,}|mission\s+\w+|case\s+\w+|"
    r"(?:file\s*)?path(?: to)?|which (?:file|folder|directory|key|port|service)|"
    r"ssh key|private key file|key file|ip address|hostname|log(?:s| file)?|error message|"
    r"config(?:uration)? file|what(?:'s| is) (?:running|installed)|version of)\b",
    re.IGNORECASE)


def self_lookup_question(text: str) -> bool:
    """True if a question to the owner is about something AURIX could look up itself first.
    Secrets are not lookups: those are refused outright (asks_for_secret)."""
    t = text or ""
    return bool(_SELF_LOOKUP_RE.search(t)) and not asks_for_secret(t)


# ---------------------------------------------------------------------------
# Placeholders in commands
# ---------------------------------------------------------------------------

_PLACEHOLDER_RES = [
    re.compile(r"(?:^|[\s='\"])(/?path/to/\S*)", re.IGNORECASE),
    re.compile(r"(<\s*(?:your|path|user(?:name)?|host(?:name)?|ip|key|password|token|server|file|email|port|"
               r"repo|id|domain|remote|target)[\w\s.-]{0,30}>)", re.IGNORECASE),
    re.compile(r"\b(YOUR_[A-Z0-9_]{2,}|REPLACE_?ME|CHANGE_?ME|INSERT_[A-Z0-9_]+|PLACEHOLDER)\b"),
    re.compile(r"\b((?:your|my)[-_](?:key|user(?:name)?|host|server|password|token|ip|email|file)\b[\w.-]*)", re.IGNORECASE),
    re.compile(r"(?:@|\s)((?:x{1,3}\.){3}x{1,3})\b", re.IGNORECASE),
]


def placeholder_in(command: str) -> Optional[str]:
    """The first made-up placeholder in a command (`/path/to/private/key`, `<your-host>`, `YOUR_API_KEY`), else None."""
    for rx in _PLACEHOLDER_RES:
        m = rx.search(command or "")
        if m:
            return m.group(1).strip()
    return None


# ---------------------------------------------------------------------------
# Remote hosts and reachability
# ---------------------------------------------------------------------------

REMOTE_VERBS = {"ssh", "scp", "sftp", "rsync", "mosh", "ssh-copy-id"}
PROBE_VERBS = {"ping", "ping6", "traceroute", "tracepath", "mtr", "nc", "ncat", "telnet"}
_SSH_VALUE_FLAGS = set("BbcDEeFIiJLlmOoPpQRSWw")   # ssh options that take a value
_SCP_VALUE_FLAGS = set("cFiJlOoPS")
_PING_VALUE_FLAGS = set("cfiIlMmpQstTwWW")         # flags followed by a value in ping/traceroute

_UNREACHABLE_RE = re.compile(
    r"no route to host|network is unreachable|host is unreachable|destination host unreachable|"
    r"connection timed out|operation timed out|could not resolve hostname|name or service not known|"
    r"temporary failure in name resolution|100% packet loss|request timed out|connection refused",
    re.IGNORECASE)
_REACHED_RE = re.compile(r"\bbytes from\b|\b[1-9]\d* (?:packets )?received\b", re.IGNORECASE)


def _segments(command: str) -> List[List[str]]:
    try:
        lex = shlex.shlex(command or "", posix=True, punctuation_chars=";&|()")
        lex.whitespace_split = True
        words = list(lex)
    except ValueError:
        return []
    segs, cur = [], []
    for w in words:
        if w and set(w) <= set(";&|()"):
            if cur:
                segs.append(cur)
            cur = []
        else:
            cur.append(w)
    if cur:
        segs.append(cur)
    return segs


def _strip_user(dest: str) -> str:
    host = dest.split("@", 1)[-1]
    if host.startswith("ssh://"):
        host = host[6:].split("@", 1)[-1]
    if host.startswith("[") and "]" in host:
        return host[1:host.index("]")].lower()
    return host.split(":", 1)[0].split("/", 1)[0].lower()


def _first_positional(args: List[str], value_flags: set) -> List[str]:
    pos, skip = [], False
    for a in args:
        if skip:
            skip = False
            continue
        if a.startswith("-") and len(a) > 1:
            if len(a) == 2 and a[1] in value_flags:
                skip = True
            continue
        pos.append(a)
    return pos


def remote_hosts(command: str) -> List[str]:
    """Hosts that ssh/scp/sftp/rsync/mosh in `command` would connect to."""
    hosts: List[str] = []
    for seg in _segments(command):
        verb = os.path.basename(seg[0])
        args = seg[1:]
        if verb in ("ssh", "mosh", "ssh-copy-id"):
            pos = _first_positional(args, _SSH_VALUE_FLAGS)
            if pos:
                hosts.append(_strip_user(pos[0]))
        elif verb in ("scp", "sftp", "rsync"):
            for p in _first_positional(args, _SCP_VALUE_FLAGS):
                if verb == "sftp" or (":" in p and not p.startswith("/")):
                    hosts.append(_strip_user(p))
    return [h for h in hosts if h]


def probed_hosts(command: str) -> List[str]:
    """Hosts that a reachability probe (ping, traceroute, nc, ...) or a remote command in `command` targets."""
    hosts = list(remote_hosts(command))
    for seg in _segments(command):
        verb = os.path.basename(seg[0])
        if verb in PROBE_VERBS:
            pos = _first_positional(seg[1:], _PING_VALUE_FLAGS)
            if pos:
                hosts.append(_strip_user(pos[0]))
    return [h for h in dict.fromkeys(hosts) if h]


def unreachable(output: str) -> Optional[str]:
    """The phrase in a command's output that says the host could not be reached, else None."""
    m = _UNREACHABLE_RE.search(output or "")
    return m.group(0) if m else None


def reached(output: str) -> bool:
    return bool(_REACHED_RE.search(output or "")) and "100% packet loss" not in (output or "").lower()


# ---------------------------------------------------------------------------
# Email masking
# ---------------------------------------------------------------------------

_EMAIL_RE = re.compile(r"\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")


def mask_email(text: str, only: Optional[List[str]] = None) -> str:
    """`jacksonwcurry@gmail.com` -> `ja•••@gmail.com`. With `only`, mask just those addresses (case-insensitive)."""
    wanted = {a.strip().lower() for a in (only or []) if a.strip()}

    def _sub(m: "re.Match") -> str:
        if wanted and m.group(0).lower() not in wanted:
            return m.group(0)
        local = m.group(1)
        return f"{local[:2]}•••@{m.group(2)}"

    if only is not None and not wanted:
        return text
    return _EMAIL_RE.sub(_sub, text or "")


def owner_emails() -> List[str]:
    """The owner's own addresses (OWNER_EMAILS, comma-separated), masked in everything AURIX posts to Telegram."""
    return [a.strip() for a in os.environ.get("OWNER_EMAILS", "").split(",") if a.strip()]
