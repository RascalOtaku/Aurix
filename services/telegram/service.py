# services/telegram/service.py
"""Telegram notification service — send alerts and reports to the owner's Telegram."""

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
import html
import json
import logging
import os
import re
import time
import urllib.request
import urllib.error

logger = logging.getLogger(__name__)


@dataclass
class TelegramResult:
    """Result of a Telegram send attempt."""
    ok: bool
    error: str = ""
    fell_back_to_file: bool = False


class TelegramService:
    """
    Telegram notification service. Absorbed from the legacy core/telegram.py
    script — same behavior (send + fallback to file on failure), but as a
    proper odysseus service so routes/tasks can depend on it via DI instead
    of a bare module-level import.

    Usage:
        service = TelegramService()
        result = service.send_alert("Something happened")
    """

    API_BASE = "https://api.telegram.org"
    MAX_MESSAGE_LEN = 4096

    def __init__(
        self,
        bot_token: str | None = None,
        chat_id: str | None = None,
        fallback_dir: Path | None = None,
        timeout: int = 15,
    ):
        self.bot_token = bot_token or os.environ.get("TELEGRAM_BOT_TOKEN", "")
        self.chat_id = chat_id or os.environ.get("TELEGRAM_CHAT_ID", "")
        self.enabled = os.environ.get("TELEGRAM_ENABLED", "true").lower() == "true"
        # Use the app's own writable data dir rather than a hardcoded
        # personal home path (the bug we fixed in cortex/resource_governor.py).
        self.fallback_dir = fallback_dir or Path(
            os.getenv("AURIX_PROJECT_ROOT", "/app")
        ) / "data" / "unsent_reports"
        self.timeout = timeout

    def _fallback(self, reason: str, text: str) -> None:
        try:
            self.fallback_dir.mkdir(parents=True, exist_ok=True)
            ts = datetime.now().strftime("%Y%m%d-%H%M%S-%f")              # microseconds + a tag: two failures in one second
            path = self.fallback_dir / f"{ts}-{os.urandom(2).hex()}.txt"   # used to overwrite each other, losing a message
            one_line = " ".join(str(reason).split())[:200]
            path.write_text(f"[{one_line}]\n{text}", encoding="utf-8")
            logger.warning("Telegram send failed (%s); wrote fallback to %s", reason, path)
        except Exception as e:
            logger.error("Telegram fallback write also failed: %s", e)

    CHUNK_LEN = 3900        # under the 4096 limit, leaving room for the "(2/3)" markers

    @classmethod
    def split_message(cls, text: str) -> list:
        """Split on line boundaries into pieces Telegram will accept (a long line is hard-split)."""
        text = text or ""
        if len(text) <= cls.MAX_MESSAGE_LEN:
            return [text]
        chunks, cur = [], ""
        for line in text.split("\n"):
            while len(line) > cls.CHUNK_LEN:                    # a single huge line
                if cur:
                    chunks.append(cur)
                    cur = ""
                chunks.append(line[:cls.CHUNK_LEN])
                line = line[cls.CHUNK_LEN:]
            if len(cur) + len(line) + 1 > cls.CHUNK_LEN and cur:
                chunks.append(cur)
                cur = ""
            cur = f"{cur}\n{line}" if cur else line
        if cur:
            chunks.append(cur)
        return chunks

    _TG_TAG = re.compile(r"</?(?:b|strong|i|em|u|ins|s|strike|del|code|pre|a|tg-spoiler|blockquote)(?:\s[^<>]*)?>", re.I)

    @classmethod
    def strip_html(cls, text: str) -> str:
        """Plain-text version: removes only Telegram's own tags, so a literal 'a < b' survives."""
        return html.unescape(cls._TG_TAG.sub("", text or ""))

    RETRIES = 2              # after a 429 ("slow down") or a transient network/server error
    MAX_RETRY_WAIT = 30      # seconds; Telegram's retry_after is honoured up to this
    _sleep = staticmethod(time.sleep)

    def _post_message(self, text: str, parse_mode: str | None, reply_markup: dict | None = None) -> tuple:
        """sendMessage with retries: a 429 waits as long as Telegram asks (capped), a network blip or 5xx waits 2 s. -> (ok, error)."""
        for attempt in range(self.RETRIES + 1):
            ok, err, wait = self._post_once(text, parse_mode, reply_markup)
            if ok or wait is None or attempt == self.RETRIES:
                return ok, err
            self._sleep(min(wait, self.MAX_RETRY_WAIT))
        return False, "unreachable"

    def _post_once(self, text: str, parse_mode: str | None, reply_markup: dict | None = None) -> tuple:
        """One sendMessage call -> (ok, error, seconds to wait before a retry or None if retrying will not help). Never raises."""
        body = {"chat_id": self.chat_id, "text": text, "disable_web_page_preview": True}
        if parse_mode:
            body["parse_mode"] = parse_mode
        if reply_markup:
            body["reply_markup"] = reply_markup
        req = urllib.request.Request(
            f"{self.API_BASE}/bot{self.bot_token}/sendMessage", data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                resp = json.loads(r.read())
            return (True, "", None) if resp.get("ok") else (False, str(resp)[:300], None)
        except urllib.error.HTTPError as e:
            try:
                payload = json.loads(e.read())
            except Exception:
                payload = {}
            detail = str(payload.get("description", ""))
            if e.code == 429:
                return False, f"HTTP 429: {detail}"[:300], float((payload.get("parameters") or {}).get("retry_after") or 5)
            return False, f"HTTP {e.code}: {detail}"[:300], (2.0 if e.code >= 500 else None)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            return False, str(e)[:300], 2.0
        except Exception as e:
            return False, str(e)[:300], None

    def send(self, text: str, parse_mode: str = "HTML", reply_markup: dict | None = None, fallback: bool = True) -> TelegramResult:
        """Send a message. Long text is split into several messages; if Telegram rejects the markup
        (agent replies routinely contain a stray '<'), the same text is re-sent as plain text instead of
        being lost. Only if that also fails does it fall back to a file."""
        if not self.enabled:
            return TelegramResult(ok=False, error="disabled")
        if not self.bot_token or not self.chat_id:
            self._fallback("no_token", text)
            return TelegramResult(ok=False, error="no_token", fell_back_to_file=True)

        chunks = self.split_message(text)
        for i, chunk in enumerate(chunks, 1):
            if len(chunks) > 1:
                chunk = f"({i}/{len(chunks)})\n{chunk}"
            markup = reply_markup if i == len(chunks) else None          # buttons ride on the last piece
            ok, err = self._post_message(chunk, parse_mode, markup)
            if not ok and parse_mode and "parse" in err.lower():
                ok, err = self._post_message(self.strip_html(chunk)[: self.MAX_MESSAGE_LEN], None, markup)
            if not ok:
                if fallback:
                    self._fallback(err, text)
                return TelegramResult(ok=False, error=err, fell_back_to_file=fallback)
        return TelegramResult(ok=True)

    # -- redelivery ---------------------------------------------------------------------------------------------------------
    # A message that could not be sent (Telegram or the internet down) used to be written to data/unsent_reports/ and never
    # read again: an overnight outage silently swallowed even an emergency. These read that folder back.

    def unsent(self) -> list:
        """[(path, reason, text)] oldest first."""
        out = []
        try:
            files = sorted(self.fallback_dir.glob("*.txt"))
        except OSError:
            return []
        for f in files:
            try:
                raw = f.read_text(encoding="utf-8")
            except OSError:
                continue
            first, _, body = raw.partition("\n")
            if first.startswith("[") and first.endswith("]"):
                out.append((f, first[1:-1], body))
            else:                                                          # a file written some other way: keep all of it
                out.append((f, "", raw))
        return out

    @staticmethod
    def _when(path: Path) -> str:
        try:
            return datetime.strptime(path.name[:15], "%Y%m%d-%H%M%S").strftime("%b %d %H:%M")
        except ValueError:
            return "earlier"

    def redeliver(self, decide=None, limit: int = 10) -> dict:
        """Send what could not be sent before, oldest first, each marked with when it was written.

        `decide(text)` -> 'send' | 'hold' | 'drop' (the listener passes the outbox's decision, so a backlog that comes back at
        3 AM waits for the morning summary unless it is an emergency). A held or dropped message is handed over and its file
        removed; a sent one is removed once Telegram accepted it. The first failure stops the pass (still offline) and keeps the
        rest for the next one. Re-sending never writes a new fallback file, so nothing is duplicated. -> {sent, held, left}"""
        decide = decide or (lambda text: "send")
        sent = held = 0
        items = self.unsent()
        for path, _reason, text in items[:limit]:
            verdict = decide(text)
            if verdict == "send":
                if not self.send(f"📭 <i>Delayed from {self._when(path)}</i>\n{text}", fallback=False).ok:
                    break
                sent += 1
            else:
                held += 1
            try:
                path.unlink()
            except OSError:
                pass
        return {"sent": sent, "held": held, "left": len(self.unsent())}

    def redeliverable(self) -> bool:
        """Cheap check for a scheduler: is anything waiting AND could it be sent at all?"""
        if not (self.enabled and self.bot_token and self.chat_id):
            return False
        try:
            return any(self.fallback_dir.glob("*.txt"))
        except OSError:
            return False

    MAX_DOCUMENT_BYTES = 45 * 1024 * 1024        # Bot API limit is 50 MB; stay clear of it

    def send_document(self, path: str | Path, caption: str = "") -> TelegramResult:
        """Upload a file to the owner's chat (multipart/form-data, stdlib only)."""
        if not self.enabled:
            return TelegramResult(ok=False, error="disabled")
        if not self.bot_token or not self.chat_id:
            return TelegramResult(ok=False, error="no_token")
        p = Path(path)
        try:
            size = p.stat().st_size
            if size > self.MAX_DOCUMENT_BYTES:
                return TelegramResult(ok=False, error=f"file too large ({size // (1024 * 1024)} MB)")
            blob = p.read_bytes()
        except OSError as e:
            return TelegramResult(ok=False, error=f"unreadable: {e}")
        boundary = "----aurix" + os.urandom(8).hex()
        parts = []
        for name, value in (("chat_id", self.chat_id), ("caption", caption[:1000])):
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
        safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in p.name) or "file"
        parts.append((f'--{boundary}\r\nContent-Disposition: form-data; name="document"; filename="{safe_name}"\r\n'
                      "Content-Type: application/octet-stream\r\n\r\n").encode() + blob + b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        req = urllib.request.Request(
            f"{self.API_BASE}/bot{self.bot_token}/sendDocument", data=b"".join(parts),
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=max(self.timeout, 60)) as r:
                resp = json.loads(r.read())
            return TelegramResult(ok=bool(resp.get("ok")), error="" if resp.get("ok") else str(resp)[:200])
        except Exception as e:
            return TelegramResult(ok=False, error=str(e)[:200])

    def send_report(self, subject: str, body: str) -> TelegramResult:
        """Send a formatted AURIX report."""
        ts = datetime.now().strftime("%a %b %d %H:%M")
        msg = f"<b>AURIX · {subject}</b>\n<i>{ts}</i>\n\n{body}"
        return self.send(msg)

    def send_alert(self, text: str) -> TelegramResult:
        """Send a short alert."""
        return self.send(f"⚠️ {text}")
