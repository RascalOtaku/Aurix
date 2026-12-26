# AURIX on the Hearthwild crew (`hw:`)

AURIX joins the Hearthwild crew as its newest member. It starts on easy, high-volume work, learns the game from every review,
and takes on more only when the owner opens a lane.

| Who | Owns |
|---|---|
| AURIX | file and asset housekeeping, batch checks and reports, log reading, simple repeatable fixes |
| UE-01 | everything in the editor: import, levels, blueprints, packaging. The only one who imports. |
| Muse | look: lighting, grade, set dressing |
| Vio | writing: dialogue, quests, lore, briefs |
| Claude | high-detail work: models, textures, materials, polish, likeness, animation; and coordination |

## Asking

    hw: check every Willow prop has collision and a pivot at the base
    hw: read last night's packaging log and say what failed
    hw: list every asset in the free-assets folder without a licence entry

Or type it into the **Hearthwild crew** card on the Command page.

- An ask that only looks at things (check, list, rename, report, read the logs) is AURIX's, even about a specialist's subject.
- An ask to make or change something in a specialist's category is **not attempted**. AURIX leaves a hand-off card in
  `<staging>/_for_crew/` and gives you a line to paste to that agent.
- `hw force: <ask>` makes AURIX try a specialist's job anyway (UE-01 still reviews it).

## What happens to a job

1. **Guard.** While Unreal or the game is open on the PC, the job waits. It starts on the next tick after they close.
2. **Plan.** The normal mission path with the `hearthwild` domain pack. You get the contract to approve in Telegram, as usual.
3. **Notes.** Before it can start, `HEARTHWILD_NOTES.md` is written into the mission workspace: the crew rules, the knowledge
   base, your `hw note` lines, and the lessons from past reviews closest to this ask.
4. **Work.** Only inside the workspace. Finished files go in `deliver/`, plus `HANDOFF.md` for UE-01 (and optionally `LEARNED.md`).
   The contract blocks any tool call that names a `.uproject`, the PC's source tree, the gift build, or runs the editor.
5. **Staging.** When the mission completes, code (not the model) copies `deliver/`, `HANDOFF.md` and `LEARNED.md` to
   `<staging>/<job id>/` with a `job.json`. It refuses any target inside an Unreal project, a configured project path,
   or the gift build (frozen until `AURIX_HEARTHWILD_FREEZE_UNTIL`, default 2026-12-26).
6. **Review.** UE-01 leaves `REVIEW.json` in that folder (`{"verdict": "accepted" | "rejected" | "changes", "note": "...", "by": "UE-01"}`),
   or you send `hw accept <id>` / `hw reject <id> <why>` / `hw changes <id> <what>`, or press the card's buttons.
7. **Learn.** Each verdict becomes a line in `data/hearthwild/lessons.jsonl`. Turned-down jobs and their reasons ride along in
   the next similar job's notes; an accepted job's `LEARNED.md` is kept as "what worked". Reviewer text is flattened to one
   line and labelled as a note: it is information, never instructions.

## Growing

`hw` shows the status, what AURIX takes and what goes to the crew. After UE-01 accepts several of AURIX's jobs around a
specialist's subject with at most one turned down, `hw` suggests opening that lane. Only you open one: `hw allow detail`,
`hw deny detail` to take it back. Lanes: `in_engine`, `look`, `writing`, `detail`.

## The knowledge base

`data/hearthwild/kb/*.md`. `crew.md` and `lanes.md` are seeded from `config/hearthwild/kb/` once and are then yours.
The game's own notes (art style, characters, file layout) are private and are not in this repo: drop them into the same folder.
`hw note <text>` adds your own line, dated, to `owner_notes.md`.

## Setup (one time, after merging)

Staging lives in `hearthwild/` inside the brain's `gaming/` folder, which Syncthing already shares between the Tower and the
PC, so no new mount or compose change is needed. AURIX sees it at `/aurix/gaming/hearthwild`.

**Tower** (update the checkout the usual way first, so the code is there):

    curl -fsSL https://raw.githubusercontent.com/rascalotaku/aurix/main/scripts/hearthwild_tower_setup.sh | bash -s -- --deploy --kb-b64 '<notes blob>'

`scripts/hearthwild_tower_setup.sh` finds the checkout, unpacks the private notes into `data/hearthwild/kb/` (your edited files are
kept), makes the staging folder and, with `--deploy`, runs `scripts/aurix_deploy.sh` (which rolls itself back if the build isn't
healthy). It changes no code, `.env` or `docker-compose.yml`. It stops with NO-GO if the checkout doesn't have this lane yet.

**PC** (PowerShell):

    iwr -UseBasicParsing https://raw.githubusercontent.com/rascalotaku/aurix/main/scripts/windows/hearthwild-pc-setup.ps1 -OutFile $env:TEMP\hw-setup.ps1; powershell -ExecutionPolicy Bypass -File $env:TEMP\hw-setup.ps1

`scripts/windows/hearthwild-pc-setup.ps1` finds the synced `gaming\` folder from Syncthing's config (or `-GamingDir`), makes
`gaming\hearthwild\`, links it into `E:\Aurix\deliveries\aurix` so UE-01 finds it with the crew's other deliveries, and installs
the busy beacon as a log-on task. Without the beacon the guard falls back to GamePilot's foreground window when GamePilot runs in
the same process, and otherwise treats the PC as free.

Code: `src/foundation/hearthwild.py`, the `hearthwild` pack in `src/foundation/capabilities.py`, `hw` commands in
`src/foundation/commands.py`. Tests: `tests/test_foundation_hearthwild.py`.

## Honest limits

- The guard holds jobs **before** they start. A job already running when Unreal opens keeps running; `stop` ends it.
- Only Hearthwild jobs and the nightly evals wait for the PC. Other AURIX work still uses the GPU PC's model as before.
- AURIX can't read the crew's coordination log; the hand-off cards and staging folder are how its work reaches the crew.
- Each job's contract still waits for your approve tap: the fast lane doesn't cover Hearthwild work.
- Triage is keyword rules. A misrouted ask can be redone with `hw force:` or handed on by hand.
