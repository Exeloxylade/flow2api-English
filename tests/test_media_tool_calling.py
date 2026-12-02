"""The OpenAI-shaped endpoint must not treat function calls as render jobs."""
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.api import routes


class MediaToolCallingTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(routes.router)
        app.dependency_overrides[routes.verify_api_key_flexible] = lambda: "fixture"
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.body = {
            "model": "gemini-3.1-flash-image-portrait",
            "messages": [{"role": "user", "content": "A red paper boat"}],
        }

    def test_tool_requests_are_rejected_before_normalization_or_streaming(self):
        function = {"name": "get_title", "parameters": {"type": "object"}}
        cases = [
            ("tools", [{"type": "function", "function": function}]),
            ("tool_choice", "required"),
            ("functions", [function]),
            ("function_call", {"name": "get_title"}),
        ]
        async def fixture_stream(*args):
            yield "data: [DONE]\n\n"

        for stream in (False, True):
            for field, value in cases:
                with self.subTest(stream=stream, field=field):
                    with (
                        patch.object(routes, "_normalize_openai_request", wraps=routes._normalize_openai_request) as normalize,
                        patch.object(routes, "_collect_non_stream_result", new_callable=AsyncMock, return_value='{"choices": []}'),
                        patch.object(routes, "_iterate_openai_stream", fixture_stream),
                    ):
                        response = self.client.post(
                            "/v1/chat/completions",
                            json={**self.body, "stream": stream, field: value},
                        )
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(response.json()["error"]["code"], "unsupported_tool_calling")
                    self.assertEqual(response.json()["error"]["param"], field)
                    normalize.assert_not_awaited()

    def test_empty_and_disabled_tool_fields_do_not_block_plain_media_prompt(self):
        with patch.object(routes, "_collect_non_stream_result", new_callable=AsyncMock, return_value='{"choices": []}') as generate:
            response = self.client.post("/v1/chat/completions", json={
                **self.body, "tools": [], "tool_choice": "none", "functions": None, "function_call": "none",
            })
        self.assertEqual(response.status_code, 200)
        generate.assert_awaited_once()
        self.assertEqual(generate.await_args.args[:2], (self.body["model"], "A red paper boat"))

    def test_definitions_with_an_explicit_none_choice_do_not_block_media(self):
        function = {"name": "get_title", "parameters": {"type": "object"}}
        cases = (
            {"tools": [{"type": "function", "function": function}], "tool_choice": "none"},
            {"functions": [function], "function_call": "none"},
        )
        for options in cases:
            with self.subTest(options=options):
                with patch.object(routes, "_collect_non_stream_result", new_callable=AsyncMock, return_value='{"choices": []}') as generate:
                    response = self.client.post("/v1/chat/completions", json={**self.body, **options})
                self.assertEqual(response.status_code, 200)
                generate.assert_awaited_once()
