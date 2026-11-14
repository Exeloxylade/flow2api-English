"""Catalog, request resolution and RPC contracts; no Google calls or generation credit."""
import unittest
from unittest.mock import AsyncMock
from src.api.routes import _get_openai_model_catalog
from src.core.models import ChatCompletionRequest
from src.core.model_resolver import resolve_model_name
from src.services.generation_handler import MODEL_CONFIG
from src.services.flow_client import FlowClient


class Omni12Tests(unittest.IsolatedAsyncioTestCase):
    def test_catalog_exposes_3_to_15_seconds_in_both_aspects_and_keeps_legacy_aliases(self):
        listed = {item["id"] for item in _get_openai_model_catalog()}
        for orientation in ("landscape", "portrait"):
            for seconds in range(3, 16):
                name = f"omni-1.2-flash-{seconds}s-{orientation}"
                self.assertIn(name, listed)
                cfg = MODEL_CONFIG[name]
                self.assertEqual(cfg["model_key"], f"macaron_cookie_t2v_{seconds}s")
                self.assertEqual(cfg["reference_model_key"], f"macaron_cookie_r2v_{seconds}s")
                self.assertEqual(cfg["reference_duration"], seconds)
                self.assertEqual(cfg["aspect_ratio"], f"VIDEO_ASPECT_RATIO_{orientation.upper()}")
        self.assertNotIn("omni-1.2-flash-16s-landscape", MODEL_CONFIG)
        self.assertEqual(MODEL_CONFIG["omni-1.1-flash-4s-portrait"]["model_key"], "abra_t2v_4s")
        self.assertEqual(MODEL_CONFIG["omni"]["model_key"], "macaron_cookie_t2v_8s")
        self.assertEqual(MODEL_CONFIG["omni_portrait"]["reference_model_key"], "macaron_cookie_r2v_8s")

    def test_family_alias_respects_requested_aspect(self):
        request = ChatCompletionRequest(model="omni-1.2-flash", messages=[], generationConfig={"aspectRatio": "9:16"})
        self.assertEqual(resolve_model_name(request.model, request, MODEL_CONFIG), "omni-1.2-flash-8s-portrait")

    async def test_text_and_reference_requests_keep_the_exact_model_duration(self):
        client = FlowClient(None)
        client._current_generate_video = AsyncMock(return_value={"ok": True})
        for seconds, orientation in ((3, "landscape"), (5, "portrait"), (15, "portrait"), (15, "landscape")):
            cfg = MODEL_CONFIG[f"omni-1.2-flash-{seconds}s-{orientation}"]
            await client.generate_video_text(at="fixture", project_id="project", prompt="A flag flutters.",
                model_key=cfg["model_key"], aspect_ratio=cfg["aspect_ratio"], token_id=7)
            sent = client._current_generate_video.call_args.kwargs
            self.assertEqual(sent["model_key"], cfg["model_key"])
            rpc, argument = client._build_frontend_video_generation_argument(project_id="project", prompt="A flag flutters.",
                model_key=sent["model_key"], aspect_ratio=sent["aspect_ratio"], recaptcha_token="fixture", session_id="session")
            self.assertEqual(rpc, "YhhmEf")
            self.assertEqual(argument[0][0][1], cfg["model_key"])
            await client.generate_video_reference_images(at="fixture", project_id="project", prompt="A flag flutters.",
                model_key=cfg["reference_model_key"], aspect_ratio=cfg["aspect_ratio"], reference_images=[{"mediaId": "frame"}], token_id=7)
            sent = client._current_generate_video.call_args.kwargs
            self.assertEqual(sent["model_key"], cfg["reference_model_key"])
            self.assertEqual(sent["mode"], "references")


if __name__ == "__main__":
    unittest.main()
