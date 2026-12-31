"""hands_agent/noca.py - the only file that knows how NVIDIA NOCA's computer controller talks (github.com/NVIDIA/NOCA, Apache-2.0).

Written from the published guides for v0.0.2 (controllers/docs/computer.md), which show some request bodies in full and others only by
route. So nothing here is taken on trust: `mismatches()` compares every route and field below with the running controller's own
/openapi.json, and the agent refuses to start while anything differs, naming it. No controller code is included in this repo.

Every action carries the `state_id` of the screen it was chosen on. The controller refuses it when that screen is gone, which comes back
from here as "stale": not done, look again. Stdlib only.
"""
from __future__ import annotations

import base64
import http.client
import json
import re
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, List, Optional, Tuple

VERSION = "v0.0.2"
CERT_NAME = "aurix-hands"
# route -> (method, fields sent). Bodies marked * are not shown in the published guide; the check below is what vouches for them.
ROUTES: Dict[str, Tuple[str, Tuple[str, ...]]] = {
    "/accessibility/snapshot": ("post", ("scope", "view", "retain", "max_nodes", "max_depth")),
    "/screenshot/capabilities": ("get", ()),
    "/screenshot/": ("get", ("display_id", "format")),
    "/artifacts/{artifact_id}": ("get", ()),
    "/actions": ("post", ("state_id", "idempotency_key", "actions")),
    "/keyboard/type": ("post", ("state_id", "target", "text")),
    "/keyboard/hotkey": ("post", ("state_id", "target", "keys")),              # *
    "/keyboard/keyPress": ("post", ("state_id", "target", "key")),             # *
    "/mouse/scroll": ("post", ("state_id", "target", "delta_y")),              # *
}
_STALE = re.compile(r"stale|expired|epoch|generation|superseded|unknown_state|state_not_found|instance", re.I)
_BROWSER = re.compile(r"chrom|firefox|epiphany|browser", re.I)
MAX_IMAGE = 600_000
UNSURE = "the desktop did not confirm the action; it may or may not have happened"

Transport = Callable[[str, str, Optional[bytes], Dict[str, str], float], Tuple[int, bytes]]


class Refused(Exception):
    """The controller said no BEFORE doing anything. `stale` = the screen changed, look again."""

    def __init__(self, why: str, stale: bool = False):
        super().__init__(why)
        self.stale = stale


class Unsure(Exception):
    """No usable answer to a request that may already have been carried out."""


class _Pinned(http.client.HTTPSConnection):
    """The virtual machine's address can change between starts, so its certificate is checked by NAME (CERT_NAME) against our own CA file."""

    def connect(self) -> None:
        sock = socket.create_connection((self.host, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=CERT_NAME)


class _PinnedHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_Pinned, req, context=self._context)


def https_transport(ca_file: str) -> Transport:
    ctx = ssl.create_default_context(cafile=ca_file)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _PinnedHandler(context=ctx))

    def send(method: str, url: str, body: Optional[bytes], headers: Dict[str, str], timeout: float) -> Tuple[int, bytes]:
        req = urllib.request.Request(url, data=body, method=method, headers=headers)
        try:
            with opener.open(req, timeout=timeout) as r:
                return r.status, r.read(12_000_000)
        except urllib.error.HTTPError as e:
            return e.code, e.read(100_000)
    return send


# ---------------------------------------------------------------------------------------------------------------------------------
# reading answers (the guides name the fields but do not show whole objects, so these look for them instead of assuming a path)
# ---------------------------------------------------------------------------------------------------------------------------------

def plain(v: Any) -> str:
    """A semantic field is either a value or {"status": "present"|"redacted"|..., "value": ...}. Not collected is not an empty string."""
    if isinstance(v, dict):
        v = v.get("value") if v.get("status", v.get("state", "present")) == "present" else ""
    return v if isinstance(v, str) else ""


def find(obj: Any, key: str) -> Any:
    """First value under `key`, nearest to the top."""
    level = [obj]
    while level:
        for o in level:
            if isinstance(o, dict) and o.get(key) is not None:
                return o[key]
        level = [c for o in level for c in (o.values() if isinstance(o, dict) else o if isinstance(o, list) else ()) if isinstance(c, (dict, list))]
    return None


def box_of(node: dict) -> Optional[List[float]]:
    for key in ("bounds", "rect", "box", "extents"):
        b = node.get(key)
        if isinstance(b, dict) and isinstance(b.get("value"), (dict, list)):
            b = b["value"]
        if isinstance(b, dict):
            b = [b.get("x", b.get("left")), b.get("y", b.get("top")), b.get("width", b.get("w")), b.get("height", b.get("h"))]
        if isinstance(b, list) and len(b) == 4 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in b) and b[2] > 0 and b[3] > 0:
            return [float(v) for v in b]
    return None


def nodes(tree: Any, web: bool = False, browser: bool = False) -> List[dict]:
    """Every control with a ref, flattened, each marked with whether it sits in a browser window and inside a web page."""
    out: List[dict] = []
    if isinstance(tree, list):
        for t in tree:
            out += nodes(t, web, browser)
    elif isinstance(tree, dict):
        role = plain(tree.get("role"))
        inside = web or bool(re.search(r"document.?web|web.?(?:area|view)", role, re.I))
        browser = browser or inside or (bool(re.search(r"application|frame|window", role, re.I)) and bool(_BROWSER.search(plain(tree.get("name")))))
        if isinstance(tree.get("ref"), str):
            states = json.dumps(tree.get("states", "")).lower()
            out.append({"ref": tree["ref"], "role": role, "name": plain(tree.get("name")), "website": inside, "browser": browser,
                        "secret": bool(tree.get("protected")) or "password" in role.lower() or tree.get("protected") is None and '"protected"' in states,
                        "focused": tree.get("focused") is True or '"focused"' in states, "box": box_of(tree)})
        for v in tree.values():
            if isinstance(v, (list, dict)):
                out += nodes(v, inside, browser)
    return out


class Noca:
    def __init__(self, base: str, token: str, send: Transport):
        self.base, self.token, self.send = base.rstrip("/"), token, send
        self.shot: Dict[str, Any] = {}                                         # what the last look saw; actions are tied to it
        self.display: Any = None

    def _call(self, method: str, path: str, body: Optional[dict] = None, query: Optional[dict] = None, timeout: float = 15, raw: bool = False) -> Any:
        url = self.base + path + ("?" + urllib.parse.urlencode(query) if query else "")
        headers = {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
        data = None
        if body is not None:
            data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        try:
            status, got = self.send(method.upper(), url, data, headers, timeout)
        except (OSError, urllib.error.URLError) as e:
            raise Unsure(f"{UNSURE} ({type(e).__name__})") from e
        if raw and status == 200:
            return got
        try:
            d = json.loads(got)
        except ValueError:
            raise Unsure(f"{UNSURE} (HTTP {status})")
        if status >= 500:
            raise Unsure(f"{UNSURE} (HTTP {status})")
        if status >= 400 or (isinstance(d, dict) and d.get("ok") is False):
            err = d.get("error") if isinstance(d, dict) and isinstance(d.get("error"), dict) else {}
            code = str(err.get("code") or f"HTTP {status}")
            raise Refused(f"the desktop refused the action ({code[:60]})", stale=bool(_STALE.search(code)))
        return d.get("data", d) if isinstance(d, dict) else d

    def ready(self) -> bool:
        try:
            self._call("get", "/health/ready", timeout=4)
            return True
        except (Refused, Unsure):
            return False

    def mismatches(self) -> List[str]:
        """What this file sends that the running controller does not document, or that it requires and this file does not send."""
        spec = self._call("get", "/openapi.json", timeout=20)
        paths = spec.get("paths", {}) if isinstance(spec, dict) else {}
        out = []
        for path, (method, fields) in ROUTES.items():
            op = (paths.get(path) or paths.get(path.rstrip("/")) or {}).get(method)
            if not op:
                out.append(f"{method.upper()} {path} is missing")
                continue
            known, required = set(), set()
            for p in op.get("parameters", []):
                p = self._deref(spec, p)
                if p.get("in") == "query":
                    known.add(p.get("name"))
                    required |= {p.get("name")} if p.get("required") else set()
            schema = (((op.get("requestBody") or {}).get("content") or {}).get("application/json") or {}).get("schema")
            for s in self._parts(spec, schema):
                known |= set(s.get("properties", {}))
                required |= set(s.get("required", []))
            out += [f"{path}: it does not take '{f}'" for f in fields if f not in known]
            out += [f"{path}: it also needs '{f}'" for f in sorted(required - set(fields))]
        return out

    @staticmethod
    def _deref(spec: dict, s: Any) -> dict:
        for _ in range(8):
            if not (isinstance(s, dict) and isinstance(s.get("$ref"), str)):
                break
            node: Any = spec
            for part in s["$ref"].lstrip("#/").split("/"):
                node = node.get(part, {}) if isinstance(node, dict) else {}
            s = node
        return s if isinstance(s, dict) else {}

    def _parts(self, spec: dict, s: Any) -> List[dict]:
        s = self._deref(spec, s)
        return [s] + [p for sub in s.get("allOf", []) for p in self._parts(spec, sub)] if s else []

    # -- looking ---------------------------------------------------------------------------------------------------------------
    def look(self) -> dict:
        """The screen as AURIX sees it: a picture, and the controls with boxes in that picture's own pixels."""
        self.shot = {}
        if self.display is None:
            self.display = find(self._call("get", "/screenshot/capabilities"), "display_id")
            if self.display is None:
                raise Refused("the desktop reports no screen")
        tree = self._call("post", "/accessibility/snapshot", {"scope": "desktop", "view": "actionable", "retain": True, "max_nodes": 1000, "max_depth": 40})
        shot = self._call("get", "/screenshot/", query={"display_id": self.display, "format": "jpeg"})
        image, state = self._image(shot), find(shot, "state_id")
        if not image or not state:
            raise Refused("the desktop sent no picture")
        ox, oy = self._origin(shot)
        size = [int(find(shot, "width") or 0), int(find(shot, "height") or 0)]
        controls = nodes(tree)
        for c in controls:
            c["box"] = [c["box"][0] - ox, c["box"][1] - oy, c["box"][2], c["box"][3]] if c["box"] else None
        self.shot = {"id": str(state), "controls": {c["ref"]: c for c in controls}, "size": size}
        return {"screen": str(state), "image": base64.b64encode(image).decode(), "size": size, "title": plain(find(tree, "active_window_title")),
                "in_browser": not controls or any(c["browser"] for c in controls), "controls": [c for c in controls if c["box"] or c["focused"]]}

    def _image(self, shot: Any) -> bytes:
        stack = [shot]
        while stack:
            o = stack.pop()
            if isinstance(o, str) and o.startswith("/9j/"):
                try:
                    img = base64.b64decode(o)
                    return img if len(img) <= MAX_IMAGE else b""
                except ValueError:
                    return b""
            stack += list(o.values()) if isinstance(o, dict) else o if isinstance(o, list) else []
        art = find(shot, "artifact_id")
        if isinstance(art, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,200}", art):
            img = self._call("get", f"/artifacts/{art}", raw=True)
            return img if isinstance(img, bytes) and img.startswith(b"\xff\xd8") and len(img) <= MAX_IMAGE else b""
        return b""

    @staticmethod
    def _origin(shot: Any) -> Tuple[float, float]:
        o = find(shot, "desktop_origin")
        if isinstance(o, dict):
            o = [o.get("x"), o.get("y")]
        return (float(o[0]), float(o[1])) if isinstance(o, list) and len(o) == 2 and all(isinstance(v, (int, float)) for v in o) else (0.0, 0.0)

    # -- acting ----------------------------------------------------------------------------------------------------------------
    def _center(self, order: dict) -> Tuple[int, int]:
        c = self.shot["controls"].get(order.get("ref") or "")
        if c and c["box"]:
            return int(c["box"][0] + c["box"][2] / 2), int(c["box"][1] + c["box"][3] / 2)
        if "x" in order and "y" in order:
            return int(order["x"]), int(order["y"])
        raise Refused("that control has no place on the screen", stale=True)

    def _click(self, order: dict, key: str, count: int) -> None:
        x, y = self._center(order)
        res = self._call("post", "/actions", {"state_id": self.shot["id"], "idempotency_key": key, "actions": [
            {"action": "click", "target": {"point": {"space": "capture_px", "x": x, "y": y}}, "button": "left", "count": count}]}, timeout=35)
        why = find(res, "stop_reason")
        if why and str(why).lower() not in ("completed", "complete", "none"):
            raise Refused(f"the desktop refused the action ({str(why)[:60]})", stale=bool(_STALE.search(json.dumps(res))))

    def act(self, order: dict) -> None:
        """Carry out one order from AURIX. Raises Refused (nothing happened) or Unsure (it may have)."""
        kind, focused = order.get("kind"), {"focused": True}
        if not self.shot or order.get("screen") != self.shot["id"]:
            raise Refused("stale", stale=True)
        key, state = str(order.get("id", "")), self.shot["id"]
        if kind in ("click", "double_click"):
            self._click(order, key, 2 if kind == "double_click" else 1)
        elif kind == "type":
            want = self.shot["controls"].get(order.get("ref") or "")
            if want is None:
                raise Refused("stale", stale=True)
            if not want["focused"]:                                            # put the cursor there, then make sure it IS there
                self._click(order, key + "-focus", 1)
                self.look()
                now = next((c for c in self.shot["controls"].values() if c["focused"]), None)
                if now is None or (now["role"], now["name"], now["secret"]) != (want["role"], want["name"], want["secret"]):
                    raise Refused("stale", stale=True)
                state = self.shot["id"]
            self._call("post", "/keyboard/type", {"state_id": state, "target": focused, "text": order["text"]}, timeout=35)
        elif kind == "key":
            keys = str(order["keys"]).split("+")
            if len(keys) > 1:
                self._call("post", "/keyboard/hotkey", {"state_id": state, "target": focused, "keys": keys})
            else:
                self._call("post", "/keyboard/keyPress", {"state_id": state, "target": focused, "key": keys[0]})
        elif kind == "scroll":
            w, h = self.shot["size"]
            self._call("post", "/mouse/scroll", {"state_id": state, "target": {"point": {"space": "capture_px", "x": w // 2, "y": h // 2}},
                                                 "delta_y": int(order.get("amount", 3))})
        elif kind != "wait":
            raise Refused(f"unknown action {str(kind)[:30]}")
