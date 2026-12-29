"""Dec 15 money-lane fixes: diffusion server CORS and image cap, MCP OAuth callback port, catalog entries."""
import ast
import importlib.util
import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


dcfg = _load(ROOT / "scripts" / "diffusion_config.py", "diffusion_config_under_test")


class DiffusionCorsTests(unittest.TestCase):
    def test_default_is_aurix_on_this_machine_only(self):
        self.assertEqual(dcfg.cors_origins({}), ["http://localhost:7000", "http://127.0.0.1:7000"])

    def test_follows_app_port(self):
        self.assertEqual(dcfg.cors_origins({"APP_PORT": "7100"}), ["http://localhost:7100", "http://127.0.0.1:7100"])

    def test_explicit_list_wins_and_a_wildcard_is_dropped(self):
        got = dcfg.cors_origins({"DIFFUSION_CORS_ORIGINS": "http://aurix.tail.ts.net:7000/, *, http://localhost:7000"})
        self.assertEqual(got, ["http://aurix.tail.ts.net:7000", "http://localhost:7000"])
        self.assertEqual(dcfg.cors_origins({"DIFFUSION_CORS_ORIGINS": "*"}), [])


class DiffusionServerSourceTests(unittest.TestCase):
    """diffusion_server.py imports torch at load time, so check its source instead of importing it."""

    src = (ROOT / "scripts" / "diffusion_server.py").read_text()
    tree = ast.parse(src)

    def test_no_wildcard_cors(self):
        self.assertNotIn('allow_origins=["*"]', self.src)
        self.assertIn("allow_origins=cors_origins()", self.src)

    def test_image_count_is_bounded(self):
        cls = next(n for n in ast.walk(self.tree) if isinstance(n, ast.ClassDef) and n.name == "ImageRequest")
        n_field = next(s for s in cls.body if isinstance(s, ast.AnnAssign) and getattr(s.target, "id", "") == "n")
        call = n_field.value
        self.assertIsInstance(call, ast.Call)
        self.assertEqual(getattr(call.func, "id", ""), "Field")
        kws = {k.arg: k.value for k in call.keywords}
        self.assertEqual(ast.literal_eval(kws["ge"]), 1)
        self.assertEqual(getattr(kws["le"], "id", ""), "MAX_IMAGES_PER_REQUEST")
        self.assertEqual(dcfg.MAX_IMAGES_PER_REQUEST, 4)

    def test_field_bound_rejects_large_n(self):
        from pydantic import BaseModel, Field, ValidationError

        class Req(BaseModel):
            n: int = Field(1, ge=1, le=dcfg.MAX_IMAGES_PER_REQUEST)

        self.assertEqual(Req(n=4).n, 4)
        for bad in (0, 5, 10_000):
            with self.assertRaises(ValidationError):
                Req(n=bad)


class OAuthRedirectTests(unittest.TestCase):
    def setUp(self):
        # routes.mcp_routes pulls in the database layer, so lift just the helper out of its source.
        src = (ROOT / "routes" / "mcp_routes.py").read_text()
        fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == "_oauth_redirect_uri")
        ns = {"os": os}
        exec(compile(ast.Module(body=[fn], type_ignores=[]), "mcp_routes_helper", "exec"), ns)
        self.m = type("M", (), {"_oauth_redirect_uri": staticmethod(ns["_oauth_redirect_uri"])})

    def test_default_port(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("APP_PORT", None)
            os.environ.pop("AURIX_OAUTH_REDIRECT_URI", None)
            self.assertEqual(self.m._oauth_redirect_uri(), "http://localhost:7000/api/mcp/oauth/callback")

    def test_follows_app_port(self):
        with mock.patch.dict(os.environ, {"APP_PORT": "7100"}):
            os.environ.pop("AURIX_OAUTH_REDIRECT_URI", None)
            self.assertEqual(self.m._oauth_redirect_uri(), "http://localhost:7100/api/mcp/oauth/callback")

    def test_override(self):
        with mock.patch.dict(os.environ, {"AURIX_OAUTH_REDIRECT_URI": "http://127.0.0.1:9000/api/mcp/oauth/callback"}):
            self.assertEqual(self.m._oauth_redirect_uri(), "http://127.0.0.1:9000/api/mcp/oauth/callback")

    def test_no_hardcoded_7000_callback_left(self):
        src = (ROOT / "routes" / "mcp_routes.py").read_text()
        self.assertNotIn("localhost:7000/api/mcp/oauth/callback", src)
        self.assertEqual(src.count("redirect_uri = _oauth_redirect_uri()"), 2)


class CatalogTests(unittest.TestCase):
    def test_itch_lanes_are_in_the_catalog(self):
        d = json.loads((ROOT / "money" / "opportunities.json").read_text())
        by = {i["id"]: i for i in d["items"]}
        for key in ("itch_asset_packs", "sundown_itch_game"):
            self.assertIn(key, by)
            self.assertIn("itch.io", by[key]["gate"])
            self.assertEqual(by[key]["capital"], 0)
        self.assertIn("Frontier 1864", by["itch_asset_packs"]["summary"])


if __name__ == "__main__":
    unittest.main()
