"""Safety settings for scripts/diffusion_server.py, kept free of torch so they can be tested.

* CORS: only AURIX's own pages may call the image server from a browser. The default is
  AURIX on this machine (http://localhost:$APP_PORT and http://127.0.0.1:$APP_PORT, APP_PORT
  defaulting to 7000). Set DIFFUSION_CORS_ORIGINS to a comma-separated list to allow others,
  for example the tailnet address you open AURIX at. AURIX's own server-side calls are not
  affected by CORS at all.
* Image cap: one request may ask for at most MAX_IMAGES_PER_REQUEST images, so a single call
  cannot tie the GPU up for minutes.
"""
from __future__ import annotations

import os
from typing import List

MAX_IMAGES_PER_REQUEST = 4


def cors_origins(env=None) -> List[str]:
    env = os.environ if env is None else env
    raw = (env.get("DIFFUSION_CORS_ORIGINS") or "").strip()
    if raw:
        origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
        return [o for o in origins if o != "*"]
    port = (env.get("APP_PORT") or "7000").strip() or "7000"
    return [f"http://localhost:{port}", f"http://127.0.0.1:{port}"]
