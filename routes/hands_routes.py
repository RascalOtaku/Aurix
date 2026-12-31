# routes/hands_routes.py
"""AURIX's hands, live (src/foundation/hands.py, docs/HANDS.md).

    owner (normal login, admin)     GET  /hands                      the live page
                                    GET  /api/hands/state            what it is doing, the last actions
                                    GET  /api/hands/frame.jpg        the newest picture of AURIX's desktop
                                    POST /api/hands/stop             STOP: latch, deny waiting approvals, end the mission
    host agent (signed requests)    POST /api/hands/agent/poll       HMAC with its own key; the reply is signed back
                                    POST /api/hands/agent/frame      HMAC-signed JPEG

Only the two agent paths are exempt from the login (app.py). The page is view only: there is no route that sends a click or a key.
"""
import asyncio
import json
import time
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response

from core.middleware import require_admin
from src import approval_gate
from src.foundation import hands
from src.foundation import mission as ms

_PAGE = Path(__file__).resolve().parent.parent / "static" / "hands.html"
_NOSTORE = {"Cache-Control": "no-store"}


async def _signed_body(request: Request, limit: int) -> bytes:
    """The body of a genuine agent request. Read in pieces so nobody unsigned can make the app hold more than `limit`."""
    body = b""
    async for part in request.stream():
        body += part
        if len(body) > limit:
            raise HTTPException(413, "too large")
    why = hands.verify_agent(request.method, request.url.path, body, request.headers.get("X-Hands-Ts", ""), request.headers.get("X-Hands-Sig", ""))
    if why:
        raise HTTPException(401, why)
    return body


def setup_hands_routes() -> APIRouter:
    router = APIRouter(tags=["hands"])

    @router.get("/hands", response_class=HTMLResponse, dependencies=[Depends(require_admin)])
    async def page(request: Request):
        try:
            text = _PAGE.read_text(encoding="utf-8").replace("{{CSP_NONCE}}", getattr(request.state, "csp_nonce", ""))
        except OSError:
            raise HTTPException(404, "hands.html is missing")
        return HTMLResponse(text, headers=_NOSTORE)

    @router.get("/api/hands/state", dependencies=[Depends(require_admin)])
    async def state():
        hands.note_viewer()
        return JSONResponse(await asyncio.to_thread(hands.state), headers=_NOSTORE)

    @router.get("/api/hands/frame.jpg", dependencies=[Depends(require_admin)])
    async def frame(after: int = 0):
        hands.note_viewer()
        deadline = time.monotonic() + 1.2                                  # hold the request briefly: a new picture arrives as soon as it exists
        while True:
            got = hands.frame_after(after)
            if got:
                return Response(got[1], media_type="image/jpeg", headers={**_NOSTORE, "X-Hands-Seq": str(got[0]), "X-Content-Type-Options": "nosniff"})
            if time.monotonic() > deadline:
                return Response(status_code=204, headers=_NOSTORE)
            await asyncio.sleep(0.05)

    @router.post("/api/hands/stop", dependencies=[Depends(require_admin)])
    async def stop():
        """The same order as the owner's `stop` in Telegram, for this mission. Runs on the event loop: approvals are settled there."""
        mission = hands.state()["mission"]
        approval_gate.engage_stop(120)
        hands.stop("Stop pressed on the live page")
        approval_gate.handle_command("deny", "all", resolver="stop")
        store = ms.MissionStore()
        active = await asyncio.to_thread(store.active)
        if active and (active.id == mission or any(s.executor == "desktop" for s in active.steps)):
            await asyncio.to_thread(store.stop_active, "Stop pressed on the live page")
        return JSONResponse({"ok": True, "stopped": mission or None}, headers=_NOSTORE)

    @router.post("/api/hands/agent/poll")
    async def agent_poll(request: Request):
        raw = await _signed_body(request, hands.MAX_POLL_BYTES)
        try:
            report = json.loads(raw.decode("utf-8") or "{}")
        except ValueError:
            raise HTTPException(400, "bad json")
        return JSONResponse(await asyncio.to_thread(hands.agent_poll, report), headers=_NOSTORE)

    @router.post("/api/hands/agent/frame")
    async def agent_frame(request: Request):
        return {"ok": bool(hands.put_frame(await _signed_body(request, hands.MAX_FRAME_BYTES)))}

    return router
