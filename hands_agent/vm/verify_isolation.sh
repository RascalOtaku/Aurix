#!/bin/bash
# Run inside the virtual desktop as the user `hands`:  sudo -u hands bash verify_isolation.sh <address on your home network> [...]
# Every line must say OK before the clean snapshot is taken.
bad=0
ok()   { echo "OK      $1"; }
fail() { echo "NO-GO   $1"; bad=1; }
closed() { timeout 4 bash -c "exec 3<>/dev/tcp/$1/$2" 2>/dev/null && fail "$1 port $2 can be reached" || ok "$1 port $2 cannot be reached"; }
[ "$(id -un)" = hands ] && ok "running as hands" || fail "run this as the user hands"
sudo -n true 2>/dev/null && fail "hands can use sudo" || ok "hands cannot use sudo"
gw=$(ip -4 route show default | awk '{print $3; exit}')
closed 1.1.1.1 443; closed 9.9.9.9 53
for p in 22 80 443 445 3389 11434 7000; do closed "$gw" "$p"; done
for a in "$@"; do for p in 22 80 443 7000; do closed "$a" "$p"; done; done
[ $# -gt 0 ] || fail "name at least one address on your home network, such as your router and the 7070"
code=$(curl -s -o /dev/null -m 8 -w '%{http_code}' -x "http://$gw:3128" http://example.com/ || true)
case "$code" in
  403) ok "the proxy answers and refuses a site no mission named" ;;
  200) fail "the proxy opened a site no mission named" ;;
  *) fail "the proxy does not answer (on the PC: python agent.py proxy config.json)" ;;
esac
[ $bad = 0 ] && echo "GO" || { echo "NO-GO"; exit 1; }
