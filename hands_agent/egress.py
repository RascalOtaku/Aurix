"""hands_agent/egress.py - the desktop's only way out: a small proxy on the host PC that opens the sites the current mission names.

The virtual desktop's own firewall drops everything except this port, so there is no other route (vm/seal.sh). A request passes only if
it comes from the desktop itself, names a listed host exactly, uses port 80 or 443, and that name resolves to a public address - looked
up here, and connected to by that address, so a name cannot turn into a machine on the home network. With no mission the list is empty.
Contents are not read or stored. Stdlib only.
"""
from __future__ import annotations

import ipaddress
import re
import select
import socket
import socketserver
import threading
import time
from typing import Callable, Iterable, List, Optional, Set
from urllib.parse import urlsplit

IDLE = 120
MAX_HEAD = 16_384


def public_address(host: str, port: int, resolve: Callable = socket.getaddrinfo) -> Optional[str]:
    """One address for `host`, only if EVERY address it resolves to is a public one."""
    try:
        found = [i[4][0] for i in resolve(host, port, 0, socket.SOCK_STREAM)]
        ips = [ipaddress.ip_address(a.split("%")[0]) for a in found]
    except (OSError, ValueError):
        return None
    ips = [getattr(ip, "ipv4_mapped", None) or ip for ip in ips]
    if not ips or not all(ip.is_global and not ip.is_multicast for ip in ips):
        return None
    return str(next((ip for ip in ips if ip.version == 4), ips[0]))


class Egress:
    def __init__(self, bind: str, port: int, client_ok: Callable[[str], bool], resolve: Callable = socket.getaddrinfo,
                 connect: Callable = socket.create_connection):
        self._allowed: Set[str] = set()
        self._live: List[socket.socket] = []
        self._lock = threading.Lock()
        self.client_ok, self.resolve, self.connect = client_ok, resolve, connect
        outer = self

        class Handler(socketserver.BaseRequestHandler):
            def handle(self):
                outer._serve(self.request, self.client_address[0])

        class Server(socketserver.ThreadingTCPServer):
            daemon_threads, allow_reuse_address = True, True
        self.server = Server((bind, port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def port(self) -> int:
        return self.server.server_address[1]

    def allow(self, hosts: Iterable[str]) -> None:
        """Replace the list. Anything still open from a longer list is cut."""
        new = {h.lower().rstrip(".") for h in hosts}
        with self._lock:
            cut, self._allowed = bool(self._allowed - new), new
            live = list(self._live) if cut else []
        for s in live:
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def close(self) -> None:
        self.allow([])
        self.server.shutdown()
        self.server.server_close()

    def _serve(self, client: socket.socket, addr: str) -> None:
        client.settimeout(15)
        head = b""
        try:
            while b"\r\n\r\n" not in head and len(head) < MAX_HEAD:
                part = client.recv(4096)
                if not part:
                    return
                head += part
        except OSError:
            return
        first, _, rest = head.partition(b"\r\n")
        m = re.fullmatch(r"([A-Z]+) (\S+) HTTP/1\.[01]", first.decode("latin-1"))
        try:
            if not m or not self.client_ok(addr):
                raise ValueError("not allowed")
            tunnel = m[1] == "CONNECT"
            u = urlsplit("//" + m[2] if tunnel else m[2])
            host, port = (u.hostname or "").rstrip("."), u.port or (443 if tunnel else 80)
            if port not in (80, 443) or u.username or (not tunnel and (u.scheme != "http" or m[1] not in ("GET", "HEAD"))):
                raise ValueError("not allowed")
        except ValueError:
            return self._refuse(client)
        with self._lock:
            listed = host in self._allowed
        ip = public_address(host, port, self.resolve) if listed else None
        if not ip:
            return self._refuse(client)
        try:
            up = self.connect((ip, port), 15)
        except OSError:
            return self._refuse(client, "502 Bad Gateway")
        with self._lock:
            if host not in self._allowed:
                up.close()
                return
            self._live += [client, up]
        try:
            if tunnel:
                client.sendall(b"HTTP/1.1 200 Connection established\r\n\r\n")
                up.sendall(head.partition(b"\r\n\r\n")[2])
            else:                                                              # one plain request per connection, for this host only
                lines = [ln for ln in rest.split(b"\r\n\r\n", 1)[0].split(b"\r\n")
                         if not re.match(rb"(?:proxy-[\w-]+|connection|host|keep-alive):", ln, re.I)]
                target = (u.path or "/") + ("?" + u.query if u.query else "")
                up.sendall(b"\r\n".join([f"{m[1]} {target} HTTP/1.1".encode("latin-1"), b"Host: " + host.encode(), *[ln for ln in lines if ln],
                                         b"Connection: close"]) + b"\r\n\r\n" + head.partition(b"\r\n\r\n")[2])
            self._pump(client, up, both=tunnel)
        except OSError:
            pass
        finally:
            with self._lock:
                self._live = [s for s in self._live if s not in (client, up)]
            up.close()

    @staticmethod
    def _refuse(client: socket.socket, status: str = "403 Forbidden") -> None:
        try:
            client.sendall(f"HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".encode())
        except OSError:
            pass

    @staticmethod
    def _pump(a: socket.socket, b: socket.socket, both: bool) -> None:
        last = time.monotonic()
        while time.monotonic() - last < IDLE:
            ready, _, _ = select.select([a, b] if both else [b], [], [], 5)
            for s in ready:
                data = s.recv(65536)
                if not data:
                    return
                (b if s is a else a).sendall(data)
                last = time.monotonic()
