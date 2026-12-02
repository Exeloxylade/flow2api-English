import asyncio
import time
import unittest
from unittest.mock import AsyncMock, patch

from src.core.config import config
from src.services.flow_client import FlowClient


class FlowAntiBurstPacingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = FlowClient(proxy_manager=None)

    async def test_image_launch_gate_spaces_concurrent_calls_without_delaying_first(self):
        raw = config.get_raw_config()
        flow_cfg = raw.setdefault("flow", {})
        previous = flow_cfg.get("image_launch_stagger_ms")
        flow_cfg["image_launch_stagger_ms"] = 80
        self.client._frontend_cookie = AsyncMock()
        self.client._paired_browser_account = AsyncMock(return_value=False)
        self.client._resolve_flow_frontend_cookie_storage = AsyncMock(return_value="SID=ok")
        self.client._get_recaptcha_token = AsyncMock(return_value=("captcha-tok", None))
        self.client._notify_browser_captcha_request_finished = AsyncMock()
        self.client._current_rpc = AsyncMock(
            return_value=[[["11111111-1111-1111-1111-111111111111", "https://flow-content.google/image/ok.png"]]]
        )
        starts = []

        async def record_rpc(*args, **kwargs):
            starts.append(time.monotonic())
            return [[["11111111-1111-1111-1111-111111111111", "https://flow-content.google/image/ok.png"]]]

        self.client._current_rpc.side_effect = record_rpc
        try:
            t0 = time.monotonic()
            await asyncio.gather(
                self.client.generate_image(
                    at="at-tok",
                    project_id="01234567-89ab-cdef-0123-456789abcdef",
                    prompt="first",
                    model_name="BELUGA",
                    aspect_ratio="IMAGE_ASPECT_RATIO_LANDSCAPE",
                    google_cookies="SID=ok",
                ),
                self.client.generate_image(
                    at="at-tok",
                    project_id="01234567-89ab-cdef-0123-456789abcdef",
                    prompt="second",
                    model_name="BELUGA",
                    aspect_ratio="IMAGE_ASPECT_RATIO_LANDSCAPE",
                    google_cookies="SID=ok",
                ),
                self.client.generate_image(
                    at="at-tok",
                    project_id="01234567-89ab-cdef-0123-456789abcdef",
                    prompt="third",
                    model_name="BELUGA",
                    aspect_ratio="IMAGE_ASPECT_RATIO_LANDSCAPE",
                    google_cookies="SID=ok",
                ),
            )
            self.assertEqual(len(starts), 3)
            self.assertLess(starts[0] - t0, 0.05)
            self.assertGreaterEqual(starts[1] - starts[0], 0.065)
            self.assertGreaterEqual(starts[2] - starts[1], 0.065)
        finally:
            if previous is None:
                flow_cfg.pop("image_launch_stagger_ms", None)
            else:
                flow_cfg["image_launch_stagger_ms"] = previous

    async def test_unusual_activity_records_shared_cooldown_spacing(self):
        raw = config.get_raw_config()
        flow_cfg = raw.setdefault("flow", {})
        prev_stagger = flow_cfg.get("image_launch_stagger_ms")
        prev_retries = flow_cfg.get("max_retries")
        flow_cfg["image_launch_stagger_ms"] = 0
        flow_cfg["max_retries"] = 1
        self.client._frontend_cookie = AsyncMock()
        self.client._paired_browser_account = AsyncMock(return_value=False)
        self.client._resolve_flow_frontend_cookie_storage = AsyncMock(return_value="SID=ok")
        self.client._get_recaptcha_token = AsyncMock(return_value=("captcha-tok", None))
        self.client._notify_browser_captcha_request_finished = AsyncMock()
        self.client._current_rpc = AsyncMock(
            side_effect=RuntimeError("Flow frontend RPC rejected: rpc=ogiZ0b, error=PUBLIC_ERROR_UNUSUAL_ACTIVITY")
        )
        try:
            with patch.object(self.client, "note_unusual_activity", wraps=self.client.note_unusual_activity) as spy:
                with self.assertRaisesRegex(RuntimeError, "PUBLIC_ERROR_UNUSUAL_ACTIVITY"):
                    await self.client.generate_image(
                        at="at-tok",
                        project_id="01234567-89ab-cdef-0123-456789abcdef",
                        prompt="boom",
                        model_name="BELUGA",
                        aspect_ratio="IMAGE_ASPECT_RATIO_LANDSCAPE",
                        google_cookies="SID=ok",
                    )
                spy.assert_called_once()
            self.assertGreaterEqual(self.client._unusual_activity_cooldown_until, time.monotonic() + 25.0)
        finally:
            if prev_stagger is None:
                flow_cfg.pop("image_launch_stagger_ms", None)
            else:
                flow_cfg["image_launch_stagger_ms"] = prev_stagger
            if prev_retries is None:
                flow_cfg.pop("max_retries", None)
            else:
                flow_cfg["max_retries"] = prev_retries

    async def test_current_generate_image_forwards_reference_inputs_through_launch_gate(self):
        client = FlowClient(proxy_manager=None)
        client._frontend_cookie = AsyncMock()
        client._paired_browser_account = AsyncMock(return_value=False)
        client._resolve_flow_frontend_cookie_storage = AsyncMock(return_value="SID=ok")
        client._get_recaptcha_token = AsyncMock(return_value=("captcha-tok", None))
        client._notify_browser_captcha_request_finished = AsyncMock()
        client._current_rpc = AsyncMock(
            return_value=[[["11111111-1111-1111-1111-111111111111", "https://flow-content.google/image/ok.png"]]]
        )
        refs = [{"name": "11234567-89ab-cdef-0123-456789abcdef"}]
        raw = config.get_raw_config()
        flow_cfg = raw.setdefault("flow", {})
        prev_stagger = flow_cfg.get("image_launch_stagger_ms")
        flow_cfg["image_launch_stagger_ms"] = 0
        try:
            await client.generate_image(
                at="at-tok",
                project_id="01234567-89ab-cdef-0123-456789abcdef",
                prompt="check refs",
                model_name="BELUGA",
                aspect_ratio="IMAGE_ASPECT_RATIO_LANDSCAPE",
                image_inputs=refs,
                google_cookies="SID=ok",
            )
            rpc_kwargs = client._current_rpc.await_args.kwargs
            req = rpc_kwargs["argument"][1][0]
            self.assertEqual(len(req), 15)
            self.assertEqual(req[2], [["11234567-89ab-cdef-0123-456789abcdef", None, None, None, 1]])
            self.assertEqual(req[14], 4)
        finally:
            if prev_stagger is None:
                flow_cfg.pop("image_launch_stagger_ms", None)
            else:
                flow_cfg["image_launch_stagger_ms"] = prev_stagger


if __name__ == "__main__":
    unittest.main()
