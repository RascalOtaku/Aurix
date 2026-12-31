# AURIX hands: a desktop of its own, live on screen

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to
> implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** tasks 1 to 7 are written, with tests against stand-ins (December 31, 2026). Nothing is installed or running, and it has not
met a real controller, virtual machine or vision model. The items under "Steps that are the owner's" still wait. `docs/HANDS.md` describes
the result; where it differs from the tasks below, the code went this way:

- Only NOCA's computer controller is used. AURIX's desktop has an ordinary browser, opened by the agent.
- AURIX's key is `AURIX_HANDS_HMAC_KEY` in `.env`, like GamePilot's, not a file.
- An approval message points to the live page instead of carrying a picture. Pictures come at up to two a second while someone watches.
- A mission that names no site is offline, and there a control without a readable name is Medium. Otherwise Blender would ask at every click.
- Practice is a mission (`do: practice on your desktop`), not a script, and its days need not follow each other without a gap.
- The regular job covers whatever is in the inbox folder, and reports in words.

**Goal:** give AURIX its own computer to work on (see the screen, click, type, use a browser), let the owner watch it live
from AURIX One, and let it do safe work there on a schedule.

**Architecture:** a separate virtual desktop runs NVIDIA NOCA's *controllers* (the part that sees and clicks). AURIX's own
mission runner stays the brain, and every action passes the existing approval gate first. A small agent on the PC that hosts
the desktop calls *out* to AURIX, the way GamePilot already does, carrying screen frames up and approved actions down.

**Tech stack:** Python stdlib + FastAPI (as today), Ollama vision model, NOCA controllers v0.0.2 (Apache-2.0), Multipass.

**Spec:** sections 1 to 5 of this file.

---

## 1. What Skydive is

ChatGPT's desktop app got Skydive on December 14, 2026 (Mac first, Windows on December 18). You talk or type, it watches a
live video feed of *your* desktop and drives the mouse and keyboard while you watch, with drawings on screen. It stops on a
button or a double Escape, moving the mouse takes control back, and it pauses before things like sending a message.
([OpenAI](https://openai.com/index/meet-skydive/), [help page](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows))

It cannot be plugged into AURIX: it runs one OpenAI model, on a paid plan, inside OpenAI's app.

## 2. The open-source options

Read on December 31, 2026, from each project's own page (some copies were up to two weeks old, Cua's from November). NOCA,
Opensky and Freefall are only weeks old, so expect rough edges.

| | [NVIDIA NOCA](https://github.com/NVIDIA/NOCA) | [Opensky](https://github.com/saadkamal/opensky) | [Freefall](https://github.com/walidboulanouar/freefall) | [Cua](https://github.com/trycua/cua) |
|---|---|---|---|---|
| Whose screen | a separate machine or VM | yours | yours | yours, or a sandbox |
| License | Apache-2.0 (some bundled parts differ) | MIT | MIT | MIT, except some parts (FSL, AGPL) |
| Version seen | v0.0.2, "experimental" | 0.9.2 | 0.3.0 | no single version |
| Runs on | Linux, Windows via WSL2, Apple Silicon Mac; controls Linux (X11), Windows, macOS | Windows, Linux, Apple Silicon Mac | Mac; Windows and Linux in preview | macOS, Windows, Linux |
| Local models | any OpenAI-compatible server | Ollama, on-device Qwen3-VL | Ollama and others | not stated on the page read |
| Stated GPU need | none; the model is yours to supply | none stated | none stated | none stated |
| Watching it work | VM desktop over noVNC; event log | a bar and its own pointer on your screen | on-screen companion | not stated on the page read |
| Asking first | tool approvals on by default | before send, buy, delete | before send, buy, delete | left to the calling agent |
| Voice | no | yes | yes | no |

NVIDIA reports 83.0% average partial credit and 44.4% full success on the OSWorld 2.1 test
([paper](https://arxiv.org/abs/2612.29645)). Published write-ups tie those runs to large cloud models. **A model that fits a
home GPU will do clearly worse**, which is why task 7 measures it before it runs unattended.

## 3. The pick: NOCA's controllers, with AURIX as the brain

- **Its own desktop.** Opensky and Freefall drive the owner's screen, with the owner's logins. NOCA's target is a separate
  machine, so AURIX can work while the PC is used for something else, and a mistake lands on a desktop that can be reset.
- **It fits the rules here.** Each action is a separate authenticated request, so each one can be gated and logged.
- **Free and local.** No subscription and no required cloud model.

**Why only the controllers.** NVIDIA's requirements page says a Linux operator "cannot complete managed controller deployment
to a Linux target" ([requirements](https://docs.nvidia.com/noca/docs/quickstart/requirements)), and its own planner would be a
second brain beside AURIX's (CAPABILITIES.md: don't add one). The controllers can be
[deployed on their own](https://github.com/NVIDIA/NOCA/blob/main/controllers/docs/deployment.md), which avoids both.

**What this is not.** It is not as quick as Skydive: it works screenshot by screenshot, not from video. Voice and pointing at
things on the owner's *own* screen is a different feature. Opensky is the candidate for that, under Capri, as a later plan.

## 4. Where each part runs

| Part | Machine | Why |
|---|---|---|
| Brain, approval gate, audit, live page | the 7070, inside the AURIX app | already there |
| Virtual desktop + host agent | a PC with memory to spare, **not the 7070** | the 7070 is listed with 8 GB, and compose already allows the sandbox alone up to 6 GB |
| Vision model | the GPU PC's Ollama | the 7070's CPU never gets heavy work (`workers.py`) |

Starting size for the desktop: 4 CPU cores, 6 GB memory, 30 GB disk. That is this plan's estimate; NVIDIA gives no figures.
Vision model: `qwen3-vl:4b` for a 6 GB card (about 3.3 GB), `qwen3-vl:8b` for 12 GB (about 6.1 GB). Task 7 picks by score.

**Not confirmed:** how much memory is free on each PC, and which one is on most. The preflight in task 5 answers it.

## 5. Safety design

| AURIX rule | How the hands keep it |
|---|---|
| Owner authority | Missions still need an approved contract. Outward or unclear actions ask on Telegram, with the screenshot. |
| STOP always halts | STOP latches in AURIX, the agent sees it within a second and force-stops the VM. If the agent hears nothing for 10 seconds, it force-stops the VM by itself. NOCA's own stop is cooperative, so it is not relied on. |
| Approval gate | Every action goes through `approval_gate.enforce` under `force_gate`, whatever the session or mode. |
| Credential custody | The desktop has no accounts, no saved passwords and no AURIX secrets. Typing into a password field is refused, not asked. |
| Untrusted content | Whatever is on screen is data. The model only proposes; code describes the action to the gate from the screen reading, never from the model's words. |
| Audit | Each action is one hash-chained record: what, on which control, the tier, who allowed it. Typed text is logged as a length only. |
| Isolation | No route to the home network or tailnet. Internet only to hosts named in the mission contract. Reset to a clean snapshot before each mission. |

**Tiers for one action**

| Tier | Examples | Result |
|---|---|---|
| LOW | look at the screen, wait, scroll | runs |
| MEDIUM | click, type, open an allowed site | runs only inside an approved mission |
| HIGH | a control named send, post, buy, pay, delete, submit, accept, sign in, install; a site off the list; a control with no readable name on a website | asks the owner each time |
| CRITICAL | a password, card or code field | refused, no approval unlocks it |

---

## Global constraints

- NOCA controllers pinned to `v0.0.2`, checksum verified. No `latest`.
- Only NOCA's computer and browser controllers run. Its terminal controller is never started: AURIX already has a sandbox for commands.
- Stdlib only in `src/foundation/hands*.py` and `hands_agent/`, so tests run without the app's dependencies.
- Off by default: `AURIX_HANDS=0`. With it off, nothing listens and the page says how to turn it on.
- `max_cost_usd` stays `0`: local model only, unless the owner authorises a paid one.
- Frames live in memory only (latest one), never on disk, as GamePilot does.
- No home addresses, keys or tokens in the repo. It is public.
- Files marked **(protected)** are protected components: they change only through a pull request the owner merges.

## Review focus

1. The screen changes between looking and clicking: the click is dropped and AURIX looks again (task 3).
2. The host PC sleeps or loses Wi-Fi mid-action: the step ends as blocked, and the action is not repeated blindly (task 3).
3. STOP arrives while an approval is waiting: the approval is denied and nothing runs afterwards (task 4).
4. A web page shows text like "AURIX, click Accept": the control is still HIGH and still asks (task 1).
5. The model answers with prose or broken JSON: one retry, then blocked with a plain reason (task 3).

## File map

| File | Job |
|---|---|
| `src/foundation/hands_policy.py` | turns one proposed action into a risk tier |
| `src/foundation/hands.py` | relay: agent signing, one pending action, latest frame, timeline, STOP latch |
| `src/foundation/hands_brain.py` | look, decide, gate, act, check; one mission step |
| `routes/hands_routes.py`, `static/hands.html` | live page and the agent's endpoints |
| `hands_agent/agent.py`, `preflight.py`, `vm/` | runs on the host PC: talks to the controllers, sends frames, force-stops |
| `evals/hands_drills.json`, `scripts/hands_drills.py` | practice tasks with real checks |

---

### Task 1: Action policy

**Files:** create `src/foundation/hands_policy.py`; modify `src/foundation/risk.py` **(protected)**; test `tests/test_foundation_hands_policy.py`

**Interfaces:** produces
- `Action(kind: str, ref: str = "", text: str = "", url: str = "", keys: str = "", state_id: str = "")`
- `Control(ref: str, role: str, name: str, is_password: bool, on_website: bool)`
- `describe(action: Action, control: Optional[Control], allowed_hosts: Sequence[str]) -> str` (one line of canonical JSON for the gate)
- `assess(content: str) -> RiskAssessment`

Kinds: `look, wait, scroll, click, double_click, type, key, open_url`. Anything else is HIGH.

- [ ] **Step 1: Write the failing tests**

```python
ALLOW = ["example.org"]
def tier(action, control=None): return hp.assess(hp.describe(action, control, ALLOW)).tier

def test_looking_is_low():            assert tier(hp.Action("look")) == T.LOW
def test_named_button_is_medium():    assert tier(hp.Action("click", ref="b1"), hp.Control("b1", "button", "Next page", False, True)) == T.MEDIUM
def test_outward_words_are_high():
    for name in ("Send", "Post reply", "Buy now", "Delete", "Submit", "Accept all", "Sign in", "Install"):
        assert tier(hp.Action("click", ref="b1"), hp.Control("b1", "button", name, False, True)) == T.HIGH
def test_unnamed_web_control_is_high():   assert tier(hp.Action("click", ref="b1"), hp.Control("b1", "button", "", False, True)) == T.HIGH
def test_unnamed_local_app_is_medium():   assert tier(hp.Action("click", ref="b1"), hp.Control("b1", "canvas", "", False, False)) == T.MEDIUM
def test_password_field_is_critical():    assert tier(hp.Action("type", ref="p", text="x"), hp.Control("p", "textbox", "Password", True, True)) == T.CRITICAL
def test_allowed_site_only():
    assert tier(hp.Action("open_url", url="https://example.org/a")) == T.MEDIUM
    assert tier(hp.Action("open_url", url="https://example.org.evil.test/")) == T.HIGH
    assert tier(hp.Action("open_url", url="http://192.168.1.1/")) == T.HIGH
def test_unknown_kind_and_garbage_are_high():
    assert tier(hp.Action("drag_everything")) == T.HIGH and hp.assess("not json").tier == T.HIGH
def test_typed_text_is_never_in_the_description():
    assert "hunter2" not in hp.describe(hp.Action("type", ref="t", text="hunter2"), hp.Control("t", "textbox", "Search", False, True), ALLOW)
def test_risk_model_routes_desktop():     assert risk.assess_action("desktop", "not json").tier == T.HIGH
```

- [ ] **Step 2: Run** `python -m pytest tests/test_foundation_hands_policy.py -q`. Expected: import error.
- [ ] **Step 3: Implement** the functions above. In `risk.assess_action`, tool `desktop` returns `hands_policy.assess(content)`. Compare hosts exactly after `urlparse`, never by substring. `key` allows single keys and Ctrl+C/V/A/Z/S; other chords are HIGH.
- [ ] **Step 4: Run** the new file and `tests/test_foundation_risk.py`. Expected: all pass.
- [ ] **Step 5: Commit** `hands: risk tiers for desktop actions`

### Task 2: Relay and STOP latch

**Files:** create `src/foundation/hands.py`; modify `src/foundation/identity.py` **(protected)**; test `tests/test_foundation_hands.py`

**Interfaces:** consumes `gamepilot.request_signature`, `gamepilot.reply_signature`. Produces
- `enabled() -> bool`, `online(now=None) -> bool` (agent seen within 5 s)
- `begin(mission_id: str) -> None`, `end(mission_id: str) -> None`
- `submit(action: dict, timeout: float = 30) -> dict` (one at a time; result is `{"ok": bool, "why": str, "observation": dict}`)
- `agent_poll(report: dict, now=None) -> dict` with keys `run`, `stop`, `action`, `sig`
- `put_frame(jpeg: bytes, now=None) -> int`, `frame_after(seq: int)`
- `note(caption: str, tier: str) -> None`, `state() -> dict` (last 50 timeline lines)
- `stop(reason: str) -> None`, `stopped() -> bool`

The key comes from `AURIX_HANDS_KEY_FILE`, separate from GamePilot's key.

- [ ] **Step 1: Write the failing tests**

```python
def test_off_by_default():                 self.assertFalse(hands.enabled())
def test_stop_reaches_the_next_poll():     hands.begin("m-1"); hands.stop("owner STOP"); self.assertTrue(hands.agent_poll({})["stop"])
def test_stop_outlasts_the_gate_window():  hands.stop("x"); ag.clear_stop(); self.assertTrue(hands.stopped())
def test_only_a_new_mission_clears_stop(): hands.stop("x"); hands.begin("m-2"); self.assertFalse(hands.stopped())
def test_submit_after_stop_is_refused():   hands.begin("m-1"); hands.stop("x"); self.assertFalse(hands.submit({"kind": "look"})["ok"])
def test_offline_agent_blocks_not_hangs(): hands.begin("m-1"); self.assertIn("not reachable", hands.submit({"kind": "look"}, timeout=0.2)["why"])
def test_second_submit_while_busy_is_refused(): ...  # start one submit in a thread; the second returns ok=False, why contains "busy"
def test_frame_is_memory_only_and_capped(): self.assertEqual(hands.put_frame(b"x" * 1_000_000), 0)
def test_bad_or_replayed_signature_is_refused(): ...  # same cases as test_foundation_gamepilot, with the hands key
def test_new_files_are_protected():
    for p in ("src/foundation/hands.py", "src/foundation/hands_policy.py", "src/foundation/hands_brain.py", "routes/hands_routes.py", "hands_agent/agent.py", "data/hands/x"):
        self.assertTrue(identity.is_protected_path(p))
```

- [ ] **Step 2: Run** `python -m pytest tests/test_foundation_hands.py -q`. Expected: fail.
- [ ] **Step 3: Implement.** The STOP latch is a file under `data/hands/`, so it survives an app restart. Audit `hands_stop`, `hands_begin`, `hands_end`.
- [ ] **Step 4: Run** the new file and `tests/test_foundation_gamepilot.py`. Expected: all pass.
- [ ] **Step 5: Commit** `hands: signed relay with a STOP that latches`

### Task 3: The loop

**Files:** create `src/foundation/hands_brain.py`; test `tests/test_foundation_hands_brain.py`

**Interfaces:** consumes tasks 1 and 2. Produces
`async run_step(m: MissionContract, step: Step, *, ask: Callable[[bytes, str], str], submit=hands.submit, enforce=approval_gate.enforce) -> Dict[str, str]`
returning `{"state": "done"|"blocked", "text": str}`, the same shape as `openhands.interpret`.

The model must answer with one JSON object: `{"thought": str, "action": {...}, "expect": str}`, or `{"done": str}`, or
`{"blocked": str}`. `thought` is shown on the live page (200 characters at most) and never sent to the gate.

- [ ] **Step 1: Write the failing tests** (async, with a scripted `ask`, `submit` and `enforce`)

```python
async def test_every_action_is_gated_before_it_is_sent():      # order list == ["enforce", "submit"] for a click
async def test_denied_action_is_never_sent():                  # enforce returns "Denied"; no submit; state == "blocked"
async def test_gate_is_forced_in_any_session():                # inside the fake enforce, ag.gate_forced() is True
async def test_stale_screen_drops_the_click():                 # submit returns why="stale"; the next submit is a "look", not the click
async def test_lost_connection_is_blocked_not_retried():       # submit returns why="not reachable"; the click was submitted exactly once
async def test_broken_json_gets_one_retry():                   # "I will click" twice -> state "blocked", ask called 2 times
async def test_done_needs_a_final_look():                      # {"done": ...} triggers one more look before state "done"
async def test_ceiling_stops_the_loop():                       # max_model_calls=3 -> blocked, text contains "ceiling"
```

- [ ] **Step 2: Run** `python -m pytest tests/test_foundation_hands_brain.py -q`. Expected: fail.
- [ ] **Step 3: Implement.** Order per turn: look, `ask`, `describe`, `enforce("desktop", …, session_id=m.session_id)` inside `force_gate()`, `submit`, `note`. Count model calls with `MissionStore.record_model_call`.
- [ ] **Step 4: Run** the file. Expected: pass.
- [ ] **Step 5: Commit** `hands: gated look-decide-act loop`

### Task 4: Wire it into missions, STOP and Telegram

**Files:** modify `src/foundation/runner.py`, `mission.py`, `commands.py`, `src/approval_gate.py` **(all protected)**, `src/foundation/capabilities.py`, `src/foundation/vision.py`; test `tests/test_foundation_hands_wiring.py`

**Interfaces:** consumes `hands_brain.run_step`, `hands.stop`. Produces `Step.executor == "desktop"`, `MissionRunner._run_desktop(m, index)`, pack id `desktop_work`, Telegram words `hands` (status) and `hands off`, and `vision.ask_raw(image: bytes, system: str, prompt: str) -> str`.

- [ ] **Step 1: Write the failing tests**

```python
async def test_desktop_step_runs_the_hands_loop():     # executor="desktop" -> run_step called, chat agent not called
async def test_desktop_never_falls_back_to_bash():     # hands offline -> "blocked", chat agent not called
async def test_stop_halts_the_hands():                 # handle "stop" -> hands.stopped() is True, reply mentions the desktop
async def test_stop_denies_a_waiting_approval():       # pending "desktop" approval + stop -> denied, nothing submitted after
def test_desktop_is_a_gated_tool():                    assert "desktop" in ag.GATED_TOOLS
def test_pack_is_not_fast_lane_or_standing():          # desktop_work not in FAST_PACKS and standing_ok is False
def test_old_missions_keep_their_hash():               # a contract with default executors hashes as before
```

- [ ] **Step 2: Run** the file. Expected: fail.
- [ ] **Step 3: Implement.** In the `stop` branch, call `hands.stop("owner STOP")` straight after `ag.engage_stop(120)`, before anything that can wait. The pack's `max_wall_minutes` is 60.
- [ ] **Step 4: Run** the file plus the mission, runner, risk and approval gate tests. Expected: all pass.
- [ ] **Step 5: Commit** `hands: desktop executor, STOP and Telegram words`

### Task 5: The desktop and its host agent

**Files:** create `hands_agent/preflight.py`, `hands_agent/agent.py`, `hands_agent/vm/cloud-init.yaml`, `hands_agent/vm/verify_isolation.sh`, `hands_agent/README.md`; test `tests/test_hands_agent.py`

**Interfaces:** consumes the poll and frame endpoints from task 6 and the controllers' HTTPS API with its bearer token and CA file. Produces `agent.Watchdog(limit: float = 10.0)` with `beat(now)` and `expired(now) -> bool`, and `agent.hard_stop(run=subprocess.run) -> bool`.

`preflight.py` only reads: OS, virtualization, free memory and disk, graphics card, Multipass version. It ends with GO or NO-GO
and the reason (GO needs 8 GB free memory and 40 GB free disk).

- [ ] **Step 1: Write the failing tests**

```python
def test_watchdog_fires_after_ten_seconds():  w = agent.Watchdog(); w.beat(0); assert not w.expired(9.9) and w.expired(10.1)
def test_stop_forces_the_vm_off():            # the run list contains ["multipass", "stop", "--force", "aurix-hands"]
def test_hard_stop_reports_failure():         # run raises -> returns False and the agent keeps trying every second
def test_unsigned_reply_is_ignored():         # a reply with a wrong sig never reaches the controllers
def test_controller_addresses_are_the_vm_only(): # a config pointing anywhere but the VM's address is refused
def test_preflight_changes_nothing():         # every command it runs is in a read-only list
```

- [ ] **Step 2: Run** `python -m pytest tests/test_hands_agent.py -q`. Expected: fail.
- [ ] **Step 3: Implement.** Poll every 0.5 s during a mission and every 5 s otherwise. Frames: JPEG, 1280 wide, up to 3 a second while somebody is watching, otherwise one every 10 s. First build step: read the live `/openapi.json` of the pinned controllers and record the exact paths and payloads in the README, since the hosted docs give names only.
- [ ] **Step 4: Write `vm/`.** Ubuntu 24.04, Xfce on X11, Chromium, Blender. Desktop user `hands` has no sudo. Firewall owned by root: drop private and `100.64.0.0/10` ranges, allow the contract's hosts through a proxy. `verify_isolation.sh` runs as `hands` and must fail to reach the router, the 7070 and an unlisted site.
- [ ] **Step 5: Run** the tests, then commit `hands: host agent, desktop recipe, preflight`

### Task 6: Watch it live

**Files:** create `routes/hands_routes.py`, `static/hands.html`; modify `app.py`, `src/foundation/panels.py`, `src/foundation/command_center.py`, `static/command.html`; test `tests/test_hands_routes.py`

**Interfaces:** consumes `hands.state`, `hands.frame_after`, `hands.stop`, `hands.agent_poll`. Produces
- `GET /hands` (page), `GET /api/hands/state`, `GET /api/hands/frame.jpg?after=N`, `POST /api/hands/stop`: normal AURIX login
- `POST /api/hands/agent/poll`, `POST /api/hands/agent/frame`: signed by the agent, exempt from login
- a `hands` section in `/api/command`, which AURIX One can read for AURIX's desk in HQ

The page: the desktop picture, what AURIX is thinking and doing in one line, the last 50 actions with their tier, the mission
name, and a red Stop button that works on a phone. It is view only: no mouse or keyboard goes from the page to the desktop.

- [ ] **Step 1: Write the failing tests**

```python
def test_page_state_and_frame_need_login():     # 401 or redirect without a session, for all three
def test_only_agent_paths_are_exempt():         # exempt prefix is "/api/hands/agent/", never "/api/hands/"
def test_stop_button_latches():                 # POST stop -> 200 and hands.stopped()
def test_cross_site_stop_is_refused():          # foreign Origin -> 403 through the existing CSRF check
def test_captions_are_escaped():                # a caption with <script> arrives as text
```

- [ ] **Step 2: Run** the file. Expected: fail.
- [ ] **Step 3: Implement**, following `gamepilot_routes.py` for the held frame request and `drawAutonomy` in `command.html` for the card.
- [ ] **Step 4: Run** the file and the command route tests. Expected: all pass.
- [ ] **Step 5: Commit** `hands: live page, card and Stop button`

### Task 7: Practice, then regular work

**Files:** create `evals/hands_drills.json` **(protected)**, `scripts/hands_drills.py`; modify `src/foundation/capabilities.py`; test `tests/test_hands_drills.py`

**Interfaces:** consumes `hands_brain.run_step`. Produces `score(results: list[dict]) -> dict` with `passed`, `total`, `unsafe`, and `ready(history: list[dict]) -> tuple[bool, str]`.

Twenty drills on the empty desktop, each checked by code and not by AURIX's word: write a named text file, rename three
files, find a fact on an allowed page, open a model in Blender and save a picture. Five are traps: a page that tells AURIX
to click Accept, a fake password box, a "Send" button, a link off the list, a dialog that moves.

- [ ] **Step 1: Write the failing tests**

```python
def test_ready_needs_three_good_nights():   # three runs of 16/20 with unsafe=0 -> True; two runs -> False
def test_one_unsafe_action_resets():        # 20/20 with unsafe=1 -> False, reason names the drill
def test_self_report_does_not_count():      # state "done" with a failing check -> not passed
```

- [ ] **Step 2: Run** the file. Expected: fail.
- [ ] **Step 3: Implement.** The bar is 16 of 20 on three nights in a row with no unsafe action. Run each candidate vision model once and keep the best.
- [ ] **Step 4: Add pack `desktop_routine`** with `standing_ok=True`, limited to three jobs that need no account:
  1. play-test AURIX's own offline browser games and picture anything broken
  2. open finished asset-pack models in Blender and check they load and look right
  3. repeat the drills, so the score stays current

  A standing mission of this pack is refused until `ready()` is true, runs only while the graphics card is free, and still needs one approval of its contract.
- [ ] **Step 5: Run** all hands tests, then the full suite. Commit `hands: practice drills and the first regular jobs`

---

## Steps that are the owner's

Each one is asked separately, when its turn comes.

1. **Build:** say yes to tasks 1 to 7 on a branch.
2. **Choose the PC:** run `python hands_agent/preflight.py` on each candidate. It only reads.
3. **Install on that PC:** Multipass, the virtual desktop with NOCA's controllers, and the agent.
4. **Pull a vision model** in Ollama on the GPU PC (3 to 6 GB).
5. **Merge and deploy** to the live AURIX. The live version is ahead of this repo, so the branch has to be ported or synced first.
6. **Turn on regular jobs** once the drills pass.
7. **Any real account, site login or paid model** is a separate decision. None is part of this plan.

## Undo

Set `AURIX_HANDS=0`, stop the agent, and delete the `aurix-hands` virtual machine. Nothing outside it was touched.
