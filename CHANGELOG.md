# Changelog

All notable changes to Aurix are documented here. The version lives in
`core/constants.py` (`APP_VERSION`, served at `/api/version`) and is mirrored
in `pyproject.toml` and `package.json`.

## [Unreleased]

### Added
- `pi`: the Raspberry Pi's temperature, load, memory, uptime and pending Pi-hole updates, read through the Pi-hole API it
  already runs; AURIX warns (at most every 6 h) when the board reaches its temperature limit, since heat is what takes a Pi
  down, and it carries the house's DNS.
- **Housekeeping lane** (`src/foundation/ops.py` + host-side `scripts/aurix_ops_agent.py`, run by the upgrade agent's existing
  cron): AURIX updates itself (`update aurix`: sync with GitHub, rebuild, health-check with automatic rollback, then an
  `econ check` on the new build), prunes GitHub branches (`repo cleanup`: a read-only scan, then a card naming exactly the
  branches that are merged into main or carry the private patterns; never main or Dependabot's), and sets its CI secret
  (`ci secret`, from the host's own patterns file with the GitHub CLI). Every change is an HMAC-signed request the owner
  approved with a tap; the host re-checks everything and does only the one whitelisted operation.
- **Field Operations, phase 1** (`src/foundation/field.py`): a location (or venue) shared on Telegram becomes a field point
  (UUID, coordinates, reported accuracy, status unverified) before anything else runs; photos and voice notes sent within
  15 minutes attach to it (the original photo kept under `data/field/media/`, the voice note linked to its transcript, a
  model's reading of a photo stored as a lead, not an observation). `points`, `point [id]`, `point [id] name|type|note:`,
  `point <id> confirm`, and `points gpx|geojson` exports for Organic Maps, QGIS or a GPS. Times are labelled honestly as
  when Telegram received the message. Coordinates never go into the audit log.
- **Economic Engine** (`src/foundation/economy/`, spec in `docs/ECONOMIC_ENGINE.md`): the freedom number and milestones,
  an evidence-gated opportunity pipeline (discovered → … → scaled) stored in SQLite, one scorecard with hard limits first,
  owner approval cards before any money, launch or scale-up, a ledger that keeps projected, booked and collected revenue
  apart (with a tax reserve), a forecast-vs-actual learning loop, and a weekly review and monthly close via the outbox.
  Telegram: `freedom`, `opps`, `opp <id>`, `evidence`, `spent`/`booked`/`hours`, `review`, `help economy`.
- Build-pipeline approval cards (`aurix_approval.py`) are delivered to Telegram through the outbox
  (`src/foundation/build_approvals.py`); `yes build <id>` / `no build <id>` resolves them.
- Economic Engine 1.1: `econ check` (post-deploy verification incl. a scratch-ledger bookkeeping self-test and a live
  approval round-trip), refunds, net earned per hour of owner time, engineering / commercial / freedom progress shown
  separately, research and competitor evidence must cite a source to open a stage, and `hypothesis` evidence that never counts.
- Economic Engine 1.2, the validation gate: `sample` records a measured sample deliverable (owner and machine minutes, cost,
  sourced findings, open questions, decision value vs free tools); `opp <id> experiment $cap: plan` proposes one capped
  validation experiment as an approval card (only once a sample, a differentiator, an offer and a legal check exist);
  `opp <id> result:` ends it, and no demand points to closing or the next-best opportunity. researched → validated now needs
  all seven checklist items. Hours carry a category (production, acquisition, revision, support, admin). Two variants of the
  property offer (basic screen, ongoing monitoring) are added for comparison.
- Economic Engine 1.3: delivery economics ((revenue − direct costs) ÷ production, revision and support hours) and all-in
  economics ((revenue − all costs) ÷ every hour incl. finding customers and failed pitches) are reported separately; costs carry
  `direct` / `acquisition` (acquisition by default while a demand experiment runs); `engineering` hours (building AURIX) are
  shown but never counted as commercial.
- The web command center's Money tab shows the Economic Engine (read-only): freedom number and milestones, engineering vs commercial
  progress, delivery and all-in $/h, every opportunity with its score, blockers, next test and validation gate, and approvals
  waiting on Telegram. It never creates or seeds the engine and caches between polls.
- LandPilot `land buyer <property>`: a customer-facing buyer's dossier in seven sections that separates confirmed, indicated and
  open findings, names who resolves each open question, flags apparent-but-unrecorded access, states its scope at top and bottom,
  and measures itself for the `sample` record.
- The outbox keeps a held card's buttons: it arrives whole after the morning summary, still one tap.
- **Restore helper** (`scripts/aurix_restore.py`, documented in `docs/OPERATIONS.md`): `list` / `verify` / `restore`
  for the nightly snapshots, stdlib only. Verification opens every SQLite file read-only with `integrity_check`;
  `restore` refuses a corrupt snapshot, previews unless `--apply`, never deletes anything in the destination, and
  with `--overwrite` first copies each replaced file to `<destination>/.aurix-restore-pre/<stamp>/`. Default
  destination is a staging folder next to the snapshots, so the plain command never writes into live data.
  Covered by `tests/test_aurix_restore.py` (21 cases, temp trees only).
- `tests/test_js_syntax.py`: every shipped `static/js/**/*.js` (vendored `lib/` excluded) must parse, every relative
  import must resolve, every `<script src>` must exist, and every module `index.html` loads must be in the service
  worker's precache list. It runs `node --check` on each module and skips the syntax part when node is absent — the
  regression guard for the settings/admin breakage documented under Fixed.
- `tests/test_js_modules.py`: runs `static/js/integrationActions.js` under node and pins one cleanup request per
  Settings integration type (plus URL encoding and the unknown-type no-op).

### Fixed
- **Upgrade lane: good upgrades no longer get stuck behind bad ones, and every stop has a reason.** `upgrades` now shows where upgrades
  stopped (stage and reason), when the next draft is due, and what holds it up. The safety rules (protected files, signed approvals, the
  required test, size limits, two waiting at most, rollback) are unchanged.
  - An idea that kept failing was retried for ever and blocked everything behind it. It is set aside after 3 tries, with the reason;
    a model or sandbox outage does not count as a try.
  - Modules that may not be sent to a model used up a turn each and left no trace. They are no longer picked, and when only a module's
    test file is private, that file is left out instead of the whole module.
  - A test file name that was already taken threw the draft away. It now gets a repair round with a different name.
  - A waiting proposal whose file changed afterwards could never be applied but still held one of the two places. It is closed, and an
    owner idea goes back in the line.
  - An approval the server never picked up stayed "approved" for ever. It is reported after 45 minutes and closed after 25 hours.
  - A deploy cut off by a restart left the new code on disk and blamed an edit. The host agent restores the originals and starts over.
  - Long files were silently cut to Ollama's default 4096-token window, so the local model edited code it could not see. Code edits now ask for
    a window that fits (up to `AURIX_CODE_CTX_MAX`, default 16384) or say the file is too long.
- Telegram messages that failed while Telegram or the internet was down were written to `data/unsent_reports/` and never
  sent: an overnight outage swallowed even emergencies. They are now redelivered when Telegram is reachable again, marked
  "Delayed from ...", through the outbox (quiet hours still apply; emergencies go straight through). Sends now wait out a
  429 for as long as Telegram asks (capped at 30 s) and retry network blips and 5xx; two failures in the same second no
  longer overwrite each other's file.
- Pi-hole status logged in twice per check (Pi-hole 6 limits sessions and logins); it now uses one session.
- CI's dependency audit was red on advisories with no fixed release (pillow 13.0.0, orjson 3.13.0, the newest versions;
  older ones carry more). Each is now skipped with its written reason and a re-check date in `.github/pip-audit-ignore.txt`.
- **`static/js/settings.js` and `static/js/admin.js` did not parse** (broken by the 2026-10-02 api.js migration,
  `e02830e`), so the browser refused to evaluate them and every module importing settings.js (chat renderer, model
  picker, slash commands, email library, the admin panel) failed with them. Restored the deleted `try {` in the
  logout handler and the missing `} finally {` around two endpoint-form buttons.
- Deleting one integration in Settings no longer clears **every** integration type: the api.js migration dropped the
  `if (type === 'api') … else if (…)` guards, leaving calendar/contacts/email/MCP/vault calls to run unconditionally.
  The mapping now lives in `static/js/integrationActions.js` (pure, exactly one request per type, no-op for an unknown
  type) and is covered by `tests/test_js_modules.py`, so the UI and the test share one source of truth.
- Telegram digests escape skill names everywhere they appear (`waiting_for_you` and `pulse_digest`), so a name
  containing HTML can no longer break the message; `pulse_digest` had also computed `html.escape` and never used it.
- `tests/test_ada_integrations.py` supplies its own `requests` stub instead of depending on a transitive package
  (caldav now uses `niquests`), so `pip install -r requirements.txt` alone runs the whole suite.
- The PWA service worker precaches the modules `index.html` actually loads (tours, command palette, assistant, rail,
  health strip, plus the shared `api.js` and `integrationActions.js`), its offline fallback ignores query strings
  (`chat.js?v=…` missed the cached entry), and the cache name is bumped to `odysseus-v327`.
- `aurix_approval.ApprovalManager` now reads the shared state on disk before its in-memory copy, so a decision made in another
  process (the Telegram listener) reaches a polling pipeline.
- Removed a private hostname and address from comments in `aurix_build_brain.py`.
- `GET /api/health/aggregate` — aggregated degraded-state reporting across
  ChromaDB, SearXNG, email, ntfy, and configured model providers. Each probe is
  hard-capped at 3s; per-service `{status, latency_ms, error, detail}` plus a
  top-level `ok`. Read-only probes only (no notifications published, no IMAP
  logins).
- UI status strip (`static/js/healthStrip.js`) — green/amber/red/grey dot in the
  chat top bar fed by `/api/health/aggregate`, with per-service tooltip,
  click-to-repoll, and 60s polling.
- `static/js/api.js` — Aurix-native centralized frontend API client (no
  external dependencies): base-path-aware URLs, `same-origin` credentials,
  consistent `ApiError` parsing, 401 → login redirect (per-call opt-out),
  per-call timeouts. Concept ported from upstream odysseus PR #4379, minus the
  Axios CDN dependency. Existing `fetch()` call sites migrate incrementally.

### Changed
- `pyproject.toml` pins `asyncio_default_fixture_loop_scope = "function"`, the behaviour pytest-asyncio currently only
  warns about, so a future release cannot silently change fixture loop scoping.
- Dead code removed where it was doing nothing: an unused `real_len`, `touched`, `provider`, a duplicated `os` import,
  an unused lambda, and f-strings with no placeholders (pyflakes is now clean for `app.py`, `core/`, `src/`, `routes/`,
  `services/`, `mcp_servers/` apart from unused imports).
- Rebrand Odysseus → Aurix across UI, storage keys, and user-facing strings
  (69 files). Browser storage keys migrated `odysseus-*` → `aurix-*` on first
  load via a permanent `migrateLegacyKeys()` shim in `static/js/storage.js`;
  legacy keys are left in place for rollback. Deliberately untouched:
  `ODYSSEUS_*` env vars, compose service name, session cookie, Chroma
  collections, `X-Odysseus-*` headers, and CLI script names.
- Docs rebrand: README, `docs/index.html`, CONTRIBUTING, ROADMAP, SECURITY,
  `setup.py`, `.env.example` now say Aurix (upstream attribution retained).
- `AURIX_FIXES.md` corrected to describe the actual wiring (`is_free_model`
  in `model_discovery.py`/`spend_ledger.py`, MCP discovery in
  `builtin_mcp.py::_start_env_servers`) and the real test location
  (`tests/test_starred_integrations.py`).
- `pyproject.toml` and `package.json` now carry `name = "aurix"` /
  `version = "0.9.1"`, matching `core.constants.APP_VERSION`.

## [0.9.1] — 2026-10-01

- Public release lineage from the Odysseus fork (RascalOtaku/Aurix).
- Model routing helpers (`src/model_router.py`), environment-driven MCP
  discovery (`src/mcp_auto_discover.py`), hardened CI (secret guard, CodeQL,
  Docker build+boot smoke tests, compose validation).
