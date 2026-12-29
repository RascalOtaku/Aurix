#!/usr/bin/env bash
# hearthwild_tower_setup.sh - one-time Tower setup for AURIX's Hearthwild lane (docs/HEARTHWILD.md). Safe to run again.
#
#   bash scripts/hearthwild_tower_setup.sh [--repo DIR] [--kb-b64 BLOB] [--deploy]
#
#   --repo DIR     the AURIX checkout (the folder with docker-compose.yml). Default: this script's repo, else found under $HOME.
#   --kb-b64 BLOB  the private Hearthwild notes (a base64 tar.gz of *.md files). They go to data/hearthwild/kb/; files already
#                  there are kept (your edits win). They never go into git: data/ is git-ignored.
#   --deploy       finish with scripts/aurix_deploy.sh (your normal deploy, which rolls itself back if the build isn't healthy).
#
# What it does: makes data/hearthwild/kb/, unpacks the notes, makes the staging folder hearthwild/ inside the brain's synced gaming/
# folder (the PC sees it through Syncthing), and checks everything. It changes no code, no .env and no docker-compose.yml.
set -euo pipefail

REPO="" KB="" DEPLOY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="$2"; shift 2 ;;
    --kb-b64) KB="$2"; shift 2 ;;
    --deploy) DEPLOY=1; shift ;;
    -h|--help) sed -n 2,14p "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

is_repo() { [ -f "$1/docker-compose.yml" ] && grep -q "odysseus:" "$1/docker-compose.yml" 2>/dev/null; }
if [ -z "$REPO" ]; then
  here="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." 2>/dev/null && pwd || true)"
  if [ -n "$here" ] && is_repo "$here"; then REPO="$here"; else
    for d in $(find "$HOME" -maxdepth 4 -name docker-compose.yml -not -path "*/node_modules/*" 2>/dev/null); do
      if is_repo "$(dirname "$d")"; then REPO="$(dirname "$d")"; break; fi
    done
  fi
fi
[ -n "$REPO" ] && is_repo "$REPO" || { echo "NO-GO: could not find the AURIX checkout. Run again with --repo /path/to/it" >&2; exit 1; }
echo "AURIX checkout: $REPO"
cd "$REPO"

KBDIR="data/hearthwild/kb"
mkdir -p "$KBDIR"
if [ -n "$KB" ]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  printf '%s' "$KB" | base64 -d > "$tmp/kb.tgz" || { echo "NO-GO: the notes blob is not valid base64" >&2; exit 1; }
  mkdir "$tmp/x"
  tar -xzf "$tmp/kb.tgz" -C "$tmp/x" --no-same-owner --no-same-permissions
  added=0
  for f in "$tmp"/x/*.md; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    name="$(basename "$f")"
    if [ -e "$KBDIR/$name" ]; then echo "  kept your $KBDIR/$name"; else cp "$f" "$KBDIR/$name"; added=$((added+1)); fi
  done
  echo "Notes: $added file(s) added to $KBDIR"
fi

brain="$(grep -E '^\s*AURIX_BRAIN_HOST=' .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true)"
brain="${brain/#\~/$HOME}"
[ -n "$brain" ] || brain="./data/aurix-brain"
if [ -d "$brain/gaming" ]; then
  mkdir -p "$brain/gaming/hearthwild/_for_crew"
  echo "Staging: $brain/gaming/hearthwild (AURIX sees it at /aurix/gaming/hearthwild; Syncthing carries it to the PC)"
else
  echo "WARN: $brain/gaming is missing, so the PC can't see AURIX's staging. Jobs will stage on the Tower only (data/hearthwild/staging)."
  mkdir -p data/hearthwild/staging
fi

# owner of data/ inside the container (entrypoint chowns it too, this just avoids a root-owned folder until then)
uid="$(grep -E '^\s*PUID=' .env 2>/dev/null | tail -1 | cut -d= -f2 || true)"; uid="${uid:-1000}"
chown -R "$uid" data/hearthwild 2>/dev/null || true

if [ "$DEPLOY" = "1" ]; then
  if ! grep -q "hearthwild" src/foundation/commands.py 2>/dev/null; then
    echo "NO-GO for deploy: this checkout doesn't have the Hearthwild lane yet. Merge the pull request, update the checkout, run again." >&2
    exit 1
  fi
  bash scripts/aurix_deploy.sh
fi
echo "GO: Hearthwild lane set up on the Tower. In Telegram, send: hw"
