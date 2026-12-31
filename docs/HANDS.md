# AURIX's hands: its own desktop, live on screen

AURIX can work on a computer of its own (look, click, type, use a browser or Blender) while you watch at `/hands`. The desktop is a
separate virtual machine, so your own screen, files and logins are never involved. The part that sees and clicks is the computer
controller of [NVIDIA NOCA](https://github.com/NVIDIA/NOCA) (Apache-2.0, downloaded separately, no code of it is in this repo). AURIX
decides each step with a local vision model, and every action passes the approval gate first.

**State of this code:** written and tested against stand-ins. It has not run against a real NOCA controller, a real virtual machine or a
real vision model yet. `hands_agent/README.md` starts with checks that say GO or NO-GO before anything is switched on.

## Use it

| You say | What happens |
|---|---|
| `do: on your desktop, open example.org and tell me the headline` | A mission card lists the site it may open. After your approval it works, and you can watch. |
| `do: practice on your desktop` | Twenty small tasks with known answers, five of them traps. |
| `hands` | What it is doing now, and the practice score. |
| `stop` | Everything stops and the desktop is switched off. The live page has the same button. |
| `hands off` / `hands on` | Switch it off until you switch it on again. |

Sites count only when they are written out in the goal. A goal with no site has no internet at all.

## What it may do

| | Examples | Result |
|---|---|---|
| Low | look, wait, scroll | runs |
| Medium | click, type, open a site named in the mission | runs inside a mission you approved |
| High | anything named send, post, buy, pay, delete, submit, accept, sign in or install; a site off the list; a control on a website with no readable name | asks you on Telegram, each time |
| Critical | a password, card or code field | refused, and no approval changes that |

The tier comes from what is on the screen, never from what the model says about it. If two controls overlap, the riskier one counts. In a
mission with no internet a control without a readable name is Medium, because Blender and most games name none of theirs.

## Stop

`stop` is written to disk first, so a restart of AURIX does not undo it. The agent on the PC then pulls the plug on the virtual machine.
It does the same by itself when it has not heard from AURIX for ten seconds, and when it ends. A failed switch-off is tried again every
second. Each mission starts from a clean snapshot, so nothing carries over.

## Regular jobs

Two packs may run on a schedule: `desktop_practice` and `desktop_routine` (open the games and models you put in the inbox folder and say
what looks broken; no internet, no accounts). The second one stays locked until the last three practice days each reached 16 of 20 with
nothing unsafe, with the vision model in use now, and the last one is under two weeks old. One bad day locks it again. A scheduled run
waits when the PC is off or busy with a game.

    standing: practice on your desktop every day at 03:30
    standing: play-test the games on your desktop every day at 04:30

Ordinary desktop missions never run on a schedule.

## Settings

| `.env` | |
|---|---|
| `AURIX_HANDS=1` | off without it |
| `AURIX_HANDS_HMAC_KEY` | at least 64 hex characters, its own key: `openssl rand -hex 32` |
| `AURIX_HANDS_MODEL` | an Ollama vision model; falls back to `AURIX_VISION_MODEL` |

## Limits

- It works from still pictures, one step at a time. It is slower than a person and much slower than a video-driven tool.
- NVIDIA reports 44.4% full success on a public test with large cloud models. Expect less from a model that fits a home graphics card.
- It does not talk, and it does not touch your own screen.
- The live page is view only. No click or key goes from it to the desktop.

## Undo

Set `AURIX_HANDS=0`, end the agent, and run `multipass delete aurix-hands` (add `--purge` to delete it for good). Nothing else was changed.
