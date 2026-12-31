"""Risk tiers for actions on AURIX's own desktop (src/foundation/hands_policy.py)."""
import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src.foundation import hands_policy as hp, risk  # noqa: E402
from src.foundation.risk import RiskTier as T  # noqa: E402

ALLOW = ["example.org"]


def web(name, role="push button", secret=False):
    return hp.Control("b1", role, name, secret, True)


def app(name, role="push button"):
    return hp.Control("b1", role, name, False, False)


def tier(action, control=None, **kw):
    return hp.assess(hp.describe(action, control, ALLOW, **kw)).tier


CLICK = hp.Action("click", ref="b1")
ENTER = hp.Action("key", keys="Enter")


@pytest.mark.parametrize("kind", ["look", "wait", "scroll"])
def test_looking_is_low(kind):
    assert tier(hp.Action(kind)) == T.LOW


def test_ordinary_clicks_and_typing_are_medium():
    assert tier(CLICK, web("Next page")) == T.MEDIUM
    assert tier(hp.Action("type", text="a note"), app("Text", "text")) == T.MEDIUM
    assert tier(CLICK, app("", "canvas")) == T.MEDIUM                          # an unnamed control in a local app


@pytest.mark.parametrize("name", ["Send", "Post reply", "Buy now", "Delete", "Submit", "Accept all", "Sign in", "Log-in", "Install", "I agree",
                                  "Continue with Google", "SEND", "Ｓｅｎｄ", "S\u200bend", "Check\u00a0out", "Pay $4", "Confirm\norder"])
def test_outward_words_ask(name):
    assert tier(CLICK, web(name)) == T.HIGH
    assert tier(CLICK, app(name)) == T.HIGH
    assert tier(ENTER, web(name)) == T.HIGH


@pytest.mark.parametrize("name", ["", "   ", "➤", "\u200b\u200b", "×"])
def test_a_web_control_nobody_can_read_asks(name):
    assert tier(CLICK, web(name)) == T.HIGH


def test_an_offline_mission_may_click_what_has_no_name_but_never_the_risky_words():
    def offline(action, control=None):
        return hp.assess(hp.describe(action, control, [])).tier
    assert offline(CLICK, None) == T.MEDIUM                                     # Blender and games draw their own buttons
    assert offline(CLICK, web("", "canvas")) == T.MEDIUM
    assert offline(CLICK, web("Send")) == T.HIGH
    assert offline(hp.Action("type", text="x"), web("Password", "text")) == T.CRITICAL
    assert offline(hp.Action("key", keys="ctrl+alt+t"), None) == T.HIGH
    assert tier(CLICK, web("Lovely picture", "canvas")) == T.HIGH               # with a site open, a canvas could be drawing a Send button


def test_words_inside_other_words_do_not_ask():
    for name in ("Poster gallery", "Designs", "Ordered list", "Payload docs"):
        assert tier(CLICK, web(name, "link")) == T.MEDIUM


def test_acting_blind_asks():
    assert tier(CLICK, None) == T.HIGH
    assert tier(hp.Action("type", text="x"), None) == T.HIGH
    assert tier(ENTER, None) == T.HIGH


@pytest.mark.parametrize("name", ["Password", "Card number", "CVV", "Verification code", "PIN", "Recovery phrase"])
def test_secret_fields_are_refused_outright(name):
    field = web(name, "text")
    assert tier(hp.Action("type", text="x"), field) == T.CRITICAL
    assert tier(hp.Action("key", keys="ctrl+v"), field) == T.CRITICAL
    assert tier(hp.Action("type", text="x"), web("whatever", "text", secret=True)) == T.CRITICAL
    assert tier(hp.Action("key", keys="Tab"), field) == T.MEDIUM                # leaving the field is fine


@pytest.mark.parametrize("url,want", [
    ("https://example.org/a", T.MEDIUM), ("https://EXAMPLE.org:443/", T.MEDIUM),
    ("https://example.org.evil.test/", T.HIGH), ("https://sub.example.org/", T.HIGH), ("https://example.org@evil.test/", T.HIGH),
    ("https://evil.test/?u=example.org", T.HIGH), ("http://192.168.1.1/", T.HIGH), ("http://127.1/", T.HIGH), ("http://[::1]/", T.HIGH),
    ("file:///etc/passwd", T.HIGH), ("javascript:alert(1)", T.HIGH), ("https://example.org:8443/", T.HIGH), ("https://example.org\\@evil.test", T.HIGH),
    ("", T.HIGH)])
def test_only_listed_sites_open_without_asking(url, want):
    assert tier(hp.Action("open_url", url=url)) == want


def test_a_private_address_is_never_listed():
    assert hp.assess(hp.describe(hp.Action("open_url", url="http://10.0.0.5/"), None, ["10.0.0.5"])).tier == T.HIGH
    assert hp.assess(hp.describe(hp.Action("open_url", url="http://box.ts.net/"), None, ["box.ts.net"])).tier == T.HIGH


def test_enter_on_a_web_form_asks_but_a_search_box_does_not():
    assert tier(ENTER, web("Comment", "text")) == T.HIGH
    assert tier(ENTER, web("Search the docs", "text")) == T.MEDIUM
    assert tier(ENTER, app("Editor", "text")) == T.MEDIUM
    assert tier(hp.Action("type", text="hello\n"), web("Search", "text")) == T.HIGH


def test_the_address_bar_is_not_a_way_around_the_site_list():
    bar = hp.Control("a", "text", "Address and search bar", False, False)
    assert tier(hp.Action("type", text="evil.test"), bar, in_browser=True) == T.HIGH
    assert tier(ENTER, bar, in_browser=True) == T.HIGH


def test_key_combinations():
    assert tier(hp.Action("key", keys="ctrl+s"), app("Editor", "text")) == T.MEDIUM
    assert tier(hp.Action("key", keys="space"), web("Comment", "text")) == T.MEDIUM
    assert tier(hp.Action("key", keys="space"), web("Send")) == T.HIGH
    for keys in ("ctrl+alt+t", "alt+f4", "super", "ctrl+l"):
        assert tier(hp.Action("key", keys=keys), app("Editor", "text")) == T.HIGH


def test_unknown_and_garbled_actions_ask():
    assert tier(hp.Action("drag_everything")) == T.HIGH
    for bad in ("not json", "", "[]", "null", '{"do": 3}', '{"do": "click", "on": "Send"}', '{"do": ["look"]}'):
        assert hp.assess(bad).tier == T.HIGH, bad


def test_typed_text_stays_out_until_the_owner_has_to_judge_it():
    typing = hp.describe(hp.Action("type", text="hunter2"), web("Comment", "text"), ALLOW)
    assert "hunter2" not in typing and json.loads(typing)["chars"] == 7
    assert "see you at 3" not in hp.describe(CLICK, web("Next page"), ALLOW, typed="see you at 3")
    assert "see you at 3" in hp.describe(CLICK, web("Send"), ALLOW, typed="see you at 3")


def test_hosts_come_only_from_what_the_owner_approved():
    text = "On your desktop, read https://Docs.Blender.org/manual and example.org, save notes.txt, ignore 10.0.0.5, me@mail.com and nas.local"
    assert hp.hosts_in(text) == ["docs.blender.org", "example.org"]
    assert hp.hosts_in("") == []


def test_the_risk_model_uses_this_policy():
    assert risk.assess_action("desktop", hp.describe(hp.Action("look"), None, [])).tier == T.LOW
    assert risk.assess_action("desktop", "not json").tier == T.HIGH
