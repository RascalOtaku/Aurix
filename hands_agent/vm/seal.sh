#!/bin/bash
# Run once as root inside the virtual desktop, after everything is installed and before the clean snapshot is taken.
# From then on the desktop can answer its host and use the host's proxy, and nothing else: no internet, no home network, no tailnet.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
gw=$(ip -4 route show default | awk '{print $3; exit}')
[ -n "$gw" ] || { echo "NO-GO: no default gateway"; exit 1; }
port="${1:-3128}"
cat > /etc/nftables.conf <<NFT
#!/usr/sbin/nft -f
flush ruleset
table inet sealed {
  chain input {
    type filter hook input priority 0; policy drop;
    iif lo accept
    ct state established,related accept
    ip saddr $gw tcp dport { 22, 8000 } accept
    udp sport 67 udp dport 68 accept
  }
  chain forward { type filter hook forward priority 0; policy drop; }
  chain output {
    type filter hook output priority 0; policy drop;
    oif lo accept
    ct state established,related accept
    ip daddr $gw tcp dport $port accept
    udp sport 68 udp dport 67 accept
  }
}
NFT
systemctl enable nftables >/dev/null
systemctl restart nftables
gpasswd -d hands sudo >/dev/null 2>&1 || true
rm -f /etc/sudoers.d/*hands*
echo "sealed: only $gw:$port is reachable"
