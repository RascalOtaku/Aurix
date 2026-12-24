"""Gmail copy of AURIX's outgoing Telegram messages (services/telegram/mail_mirror.py)."""
import importlib.util
import os
import threading
import time
from email import message_from_string
from unittest import mock

import pytest

from services.telegram import mail_mirror as mm


def _load_service():
    path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "services", "telegram", "service.py")
    spec = importlib.util.spec_from_file_location("telegram_service_mirror_test", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.TelegramService


class FakeClock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


@pytest.fixture
def on(monkeypatch):
    monkeypatch.setenv(mm.ENV_FLAG, "1")


def _mirror(sent, clock=None, fail=None):
    def send_fn(subject, body, ref):
        if fail:
            raise fail
        sent.append((subject, body, ref))
    return mm.TelegramMailMirror(send_fn=send_fn, clock=clock or FakeClock(), start_thread=False)


def test_single_message_subject_and_body(on):
    sent = []
    m = _mirror(sent)
    m.enqueue("Backup finished\n12 GB copied")
    assert m.flush()
    subject, body, _ = sent[0]
    assert subject == "[AURIX] Backup finished"
    assert "12 GB copied" in body
    assert "Telegram message delivered" in body


def test_burst_becomes_one_email(on):
    sent = []
    m = _mirror(sent)
    for i in range(5):
        m.enqueue(f"step {i}")
    m.flush()
    assert len(sent) == 1
    assert sent[0][0] == "[AURIX] 5 messages: step 0"
    for i in range(5):
        assert f"step {i}" in sent[0][1]


def test_gather_window_and_min_interval(on):
    clock = FakeClock()
    m = _mirror([], clock=clock)
    assert m.due_in() is None
    m.enqueue("first")
    assert m.due_in() == pytest.approx(mm.GATHER_SECONDS)
    clock.t += mm.GATHER_SECONDS
    assert m.due_in() == 0
    m.flush()
    m.enqueue("second")                     # right after a send: held until the interval passes
    assert m.due_in() == pytest.approx(mm.MIN_INTERVAL_SECONDS)
    clock.t += mm.MIN_INTERVAL_SECONDS
    assert m.due_in() == 0


def test_queue_cap_drops_oldest_and_says_so(on):
    sent = []
    m = mm.TelegramMailMirror(send_fn=lambda s, b, r: sent.append((s, b)), max_queue=3,
                              clock=FakeClock(), start_thread=False)
    for i in range(5):
        m.enqueue(f"msg {i}")
    m.flush()
    subject, body = sent[0]
    assert "2 earlier message(s) were dropped" in body
    assert "msg 0" not in body and "msg 4" in body
    assert subject.startswith("[AURIX] 3 messages: msg 2")


def test_subject_is_one_clean_line(on):
    long = "x" * 300
    subj = mm.build_subject([mm.MirrorItem(text="\n\n  " + long + "\r\nsecond")])
    assert "\n" not in subj and "\r" not in subj
    assert len(subj) <= len(mm.SUBJECT_PREFIX) + 1 + mm.SUBJECT_SNIPPET_CHARS
    assert mm.build_subject([mm.MirrorItem(text="")]) == "[AURIX] (empty message)"


def test_send_failure_is_swallowed(on):
    m = _mirror([], fail=OSError("smtp down"))
    m.enqueue("hello")
    assert m.flush() is False
    assert m.failed_count == 1
    assert m.pending() == 0                 # dropped, not retried forever


def test_flag_off_queues_nothing(monkeypatch):
    monkeypatch.setenv(mm.ENV_FLAG, "off")
    m = _mirror([])
    m.enqueue("hello")
    assert m.pending() == 0


def test_background_thread_sends(on):
    got = threading.Event()
    sent = []

    def send_fn(s, b, r):
        sent.append(s)
        got.set()

    m = mm.TelegramMailMirror(send_fn=send_fn, gather_seconds=0.05, min_interval=0.05)
    m.enqueue("from the thread")
    assert got.wait(5)
    assert sent == ["[AURIX] from the thread"]


def test_default_send_builds_self_mail_with_loop_guards():
    cfg = {"smtp_host": "smtp.gmail.com", "smtp_port": 465, "smtp_user": "me@example.com",
           "smtp_password": "pw", "from_address": "me@example.com"}
    captured = {}

    def fake_smtp(c, from_addr, rcpts, message, timeout=30):
        captured.update(from_addr=from_addr, rcpts=rcpts, message=message)

    import types, sys
    routes_mod = types.ModuleType("routes.email_routes")
    routes_mod._resolve_send_config = lambda owner="": cfg
    helpers_mod = types.ModuleType("routes.email_helpers")
    helpers_mod._send_smtp_message = fake_smtp
    with mock.patch.dict(sys.modules, {"routes.email_routes": routes_mod, "routes.email_helpers": helpers_mod}):
        mm._default_send("[AURIX] hi", "body text", "abc123")
    assert captured["from_addr"] == "me@example.com"
    assert captured["rcpts"] == ["me@example.com"]
    msg = message_from_string(captured["message"])
    assert msg["Subject"] == "[AURIX] hi"
    assert msg["X-Odysseus-Origin"] == "odysseus-ui"
    assert msg["X-Odysseus-Kind"] == "telegram-mirror"
    assert msg["Auto-Submitted"] == "auto-generated"


def test_default_send_without_smtp_raises():
    import types, sys
    routes_mod = types.ModuleType("routes.email_routes")
    routes_mod._resolve_send_config = lambda owner="": {"smtp_host": "", "from_address": ""}
    helpers_mod = types.ModuleType("routes.email_helpers")
    helpers_mod._send_smtp_message = lambda *a, **k: None
    with mock.patch.dict(sys.modules, {"routes.email_routes": routes_mod, "routes.email_helpers": helpers_mod}):
        with pytest.raises(RuntimeError):
            mm._default_send("s", "b", "r")


# ── TelegramService hook ──

def _service_with_fake_post(ok=True):
    TelegramService = _load_service()
    svc = TelegramService(bot_token="123:abc", chat_id="42")
    svc.enabled = True
    svc._post_message = lambda text, parse_mode, markup=None: (ok, "" if ok else "HTTP 500: boom")
    svc._fallback = lambda reason, text: None
    return svc


def test_service_send_queues_plain_copy(on):
    calls = []
    svc = _service_with_fake_post()
    with mock.patch.object(mm, "mirror", lambda text, status="sent", kind="message": calls.append((text, status, kind))):
        assert svc.send("<b>Hello</b> &amp; welcome").ok
    assert calls == [("Hello & welcome", "sent", "message")]


def test_service_copies_failed_send_with_reason(on):
    calls = []
    svc = _service_with_fake_post(ok=False)
    with mock.patch.object(mm, "mirror", lambda text, status="sent", kind="message": calls.append((text, status))):
        assert not svc.send("hi").ok
    assert calls[0][0] == "hi" and "500" in calls[0][1]


def test_service_disabled_mirrors_nothing(on):
    calls = []
    svc = _service_with_fake_post()
    svc.enabled = False
    with mock.patch.object(mm, "mirror", lambda *a, **k: calls.append(a)):
        assert svc.send("hi").error == "disabled"
        assert svc.send_document("x.txt").error == "disabled"
    assert calls == []


def test_mirror_crash_never_breaks_telegram(on):
    svc = _service_with_fake_post()

    def boom(*a, **k):
        raise RuntimeError("mirror exploded")

    with mock.patch.object(mm, "mirror", boom):
        assert svc.send("still delivered").ok


def test_send_document_queues_name_and_caption(on, tmp_path):
    calls = []
    svc = _service_with_fake_post()
    f = tmp_path / "report.pdf"
    f.write_bytes(b"x")
    svc._send_document = lambda path, caption="": svc._send("x", None)        # a successful result, no mirror call
    with mock.patch.object(mm, "mirror", lambda text, status="sent", kind="message": calls.append((text, kind))):
        svc.send_document(f, "weekly numbers")
    assert calls == [("File: report.pdf\nweekly numbers", "document")]


def test_send_is_not_slowed_by_slow_mail(on):
    """The Telegram call returns while the mail sender is still blocked."""
    release = threading.Event()
    m = mm.TelegramMailMirror(send_fn=lambda s, b, r: release.wait(5), gather_seconds=0, min_interval=0)
    svc = _service_with_fake_post()
    with mock.patch.object(mm, "get_mirror", lambda: m):
        t0 = time.monotonic()
        for _ in range(20):
            assert svc.send("fast").ok
        assert time.monotonic() - t0 < 1.0
    release.set()


def test_poller_skips_mirror_mail():
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "routes", "email_pollers.py")).read()
    assert '== "telegram-mirror"' in src
