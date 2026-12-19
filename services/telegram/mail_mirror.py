# services/telegram/mail_mirror.py
"""Copy what AURIX sends the owner on Telegram into the owner's own mailbox.

Every TelegramService.send / send_document call hands its text to `mirror()`. A background
thread batches the copies and emails them to the configured mail account's own From address
(the same SMTP account the scheduler's `email:self` delivery uses), with subjects that start
with "[AURIX]". That gives anything that can read the owner's mail (an hourly watch, a phone
filter) a running record of what AURIX said, without touching the bot token or polling.

Rules this module keeps:
  * The Telegram send never waits on it and never fails because of it: `mirror()` only appends
    to an in-memory queue and returns. All SMTP work happens on a daemon thread, and every
    error is logged and swallowed.
  * No floods: a burst is gathered for GATHER_SECONDS and sent as ONE email, and two emails
    are at least MIN_INTERVAL_SECONDS apart (so at most ~30 an hour). The queue is capped;
    overflow drops the oldest copies and the next email says how many were dropped.
  * No loops: the mail is stamped X-Odysseus-Origin/Kind (the markers the inbox scanners
    already skip) and Auto-Submitted: auto-generated, and a mail failure is only logged,
    never reported back through Telegram.
  * Off switch: AURIX_TELEGRAM_MAIL_MIRROR=0 (also false/no/off). Default on, like
    TELEGRAM_ENABLED. If no SMTP account is configured the copy is skipped with one warning.

Stdlib-only at import time (the Telegram service is loaded in environments without FastAPI);
the mail helpers are imported only when an email actually goes out.
"""

from __future__ import annotations

import collections
import logging
import os
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, Optional

logger = logging.getLogger(__name__)

SUBJECT_PREFIX = "[AURIX]"
MIRROR_KIND = "telegram-mirror"          # X-Odysseus-Kind on every mirror email
ENV_FLAG = "AURIX_TELEGRAM_MAIL_MIRROR"

GATHER_SECONDS = 10.0                    # wait this long after the first copy to catch the rest of a burst
MIN_INTERVAL_SECONDS = 120.0             # never two mirror emails closer than this
MAX_QUEUE = 300                          # copies held between emails; beyond this the oldest are dropped
MAX_ITEM_CHARS = 20_000                  # one Telegram message in the email body
MAX_BODY_CHARS = 200_000                 # whole email body
SUBJECT_SNIPPET_CHARS = 90


def mirror_enabled() -> bool:
    """Read the flag on every call so it can be flipped without a restart (and in tests)."""
    return os.environ.get(ENV_FLAG, "true").strip().lower() not in {"0", "false", "no", "off", ""}


@dataclass
class MirrorItem:
    text: str
    status: str = "sent"                 # "sent" or a short failure reason from the Telegram call
    kind: str = "message"                # "message" or "document"
    at: datetime = field(default_factory=datetime.now)


_HEADER_UNSAFE = re.compile(r"[\r\n\t]+")


def _first_line(text: str) -> str:
    for line in (text or "").splitlines():
        line = line.strip()
        if line:
            return line
    return ""


def build_subject(items: list) -> str:
    """'[AURIX] <first line>' for one copy, '[AURIX] 3 messages: <first line>' for a batch."""
    snippet = _HEADER_UNSAFE.sub(" ", _first_line(items[0].text if items else "")).strip()
    if len(snippet) > SUBJECT_SNIPPET_CHARS:
        snippet = snippet[: SUBJECT_SNIPPET_CHARS - 1].rstrip() + "…"
    snippet = snippet or "(empty message)"
    if len(items) > 1:
        return f"{SUBJECT_PREFIX} {len(items)} messages: {snippet}"
    return f"{SUBJECT_PREFIX} {snippet}"


def build_body(items: list, dropped: int = 0) -> str:
    parts = []
    if dropped:
        parts.append(f"({dropped} earlier message(s) were dropped because too many arrived at once.)\n")
    for it in items:
        label = "file" if it.kind == "document" else "message"
        delivery = "delivered" if it.status == "sent" else f"NOT delivered ({it.status})"
        text = it.text or ""
        if len(text) > MAX_ITEM_CHARS:
            text = text[:MAX_ITEM_CHARS] + "\n… (truncated)"
        parts.append(f"── {it.at.strftime('%a %b %d %H:%M:%S')} · Telegram {label} {delivery} ──\n{text}\n")
    body = "\n".join(parts)
    if len(body) > MAX_BODY_CHARS:
        body = body[:MAX_BODY_CHARS] + "\n… (email truncated)"
    return body


def _default_send(subject: str, body: str, ref: str) -> None:
    """Send through the app's configured SMTP account, to that account's own address. Raises on failure."""
    from email.message import EmailMessage
    from routes.email_routes import _resolve_send_config
    from routes.email_helpers import _send_smtp_message

    owner = os.environ.get("TELEGRAM_AGENT_OWNER", "rascal")
    cfg = _resolve_send_config(owner=owner)
    to_addr = cfg.get("from_address") or cfg.get("smtp_user") or ""
    if not (to_addr and cfg.get("smtp_host")):
        raise RuntimeError("no SMTP account configured")
    msg = EmailMessage()
    msg["From"] = to_addr
    msg["To"] = to_addr
    msg["Subject"] = subject
    msg["Auto-Submitted"] = "auto-generated"          # RFC 3834: auto-responders must not answer this
    msg["X-Odysseus-Origin"] = "odysseus-ui"           # the marker AURIX's own inbox scanners skip
    msg["X-Odysseus-Kind"] = MIRROR_KIND
    msg["X-Odysseus-Ref"] = ref
    msg.set_content(body)
    _send_smtp_message(cfg, to_addr, [to_addr], msg.as_string(), timeout=30)


class TelegramMailMirror:
    """Queue + one daemon thread. `send_fn(subject, body, ref)` raises on failure."""

    def __init__(self, send_fn: Optional[Callable[[str, str, str], None]] = None,
                 gather_seconds: float = GATHER_SECONDS, min_interval: float = MIN_INTERVAL_SECONDS,
                 max_queue: int = MAX_QUEUE, clock: Callable[[], float] = time.monotonic,
                 start_thread: bool = True):
        self._send_fn = send_fn or _default_send
        self.gather_seconds = gather_seconds
        self.min_interval = min_interval
        self._clock = clock
        self._queue: collections.deque = collections.deque()
        self._max_queue = max_queue
        self._dropped = 0
        self._first_at: Optional[float] = None
        self._last_sent: Optional[float] = None
        self._cv = threading.Condition()
        self._start_thread = start_thread
        self._thread: Optional[threading.Thread] = None
        self._warned_no_smtp = False
        self.sent_count = 0
        self.failed_count = 0

    # ── producer side: called from TelegramService, must be instant and never raise ──

    def enqueue(self, text: str, status: str = "sent", kind: str = "message") -> None:
        try:
            if not mirror_enabled():
                return
            with self._cv:
                if len(self._queue) >= self._max_queue:
                    self._queue.popleft()
                    self._dropped += 1
                self._queue.append(MirrorItem(text=text or "", status=(status or "sent")[:120], kind=kind))
                if self._first_at is None:
                    self._first_at = self._clock()
                self._ensure_thread()
                self._cv.notify()
        except Exception as e:                       # never let the mirror touch the Telegram path
            logger.debug("mail mirror enqueue failed: %s", e)

    def pending(self) -> int:
        with self._cv:
            return len(self._queue)

    # ── consumer side ──

    def due_in(self) -> Optional[float]:
        """Seconds until the next email may go out, or None if nothing is queued."""
        with self._cv:
            return self._due_in_locked()

    def _due_in_locked(self) -> Optional[float]:
        if not self._queue:
            return None
        now = self._clock()
        ready_at = (self._first_at if self._first_at is not None else now) + self.gather_seconds
        if self._last_sent is not None:
            ready_at = max(ready_at, self._last_sent + self.min_interval)
        return max(0.0, ready_at - now)

    def flush(self) -> bool:
        """Send everything queued as one email now (ignores timing). True if an email went out."""
        with self._cv:
            if not self._queue:
                return False
            items = list(self._queue)
            self._queue.clear()
            dropped, self._dropped = self._dropped, 0
            self._first_at = None
            self._last_sent = self._clock()          # a failed attempt also counts, so a dead SMTP server isn't hammered
        subject, body = build_subject(items), build_body(items, dropped)
        ref = uuid.uuid4().hex[:16]
        try:
            self._send_fn(subject, body, ref)
            self.sent_count += 1
            return True
        except Exception as e:
            self.failed_count += 1
            if "no SMTP account" in str(e):
                if not self._warned_no_smtp:
                    logger.warning("Telegram mail mirror: %s; copies are skipped until one is set up", e)
                    self._warned_no_smtp = True
            else:
                logger.warning("Telegram mail mirror: email of %d message(s) failed: %s", len(items), e)
            return False

    def _ensure_thread(self) -> None:
        if not self._start_thread or (self._thread and self._thread.is_alive()):
            return
        self._thread = threading.Thread(target=self._run, name="telegram-mail-mirror", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while True:
            try:
                with self._cv:
                    wait = self._due_in_locked()
                    while wait is None or wait > 0:
                        self._cv.wait(timeout=wait if wait is not None else 3600)
                        wait = self._due_in_locked()
                self.flush()
            except Exception as e:                   # the loop must survive anything
                logger.debug("mail mirror loop error: %s", e)
                time.sleep(5)


_MIRROR: Optional[TelegramMailMirror] = None
_MIRROR_LOCK = threading.Lock()


def get_mirror() -> TelegramMailMirror:
    global _MIRROR
    with _MIRROR_LOCK:
        if _MIRROR is None:
            _MIRROR = TelegramMailMirror()
        return _MIRROR


def mirror(text: str, status: str = "sent", kind: str = "message") -> None:
    """Fire-and-forget copy of one outgoing Telegram message. Never raises, never blocks."""
    try:
        if mirror_enabled():
            get_mirror().enqueue(text, status=status, kind=kind)
    except Exception as e:
        logger.debug("mail mirror skipped: %s", e)
