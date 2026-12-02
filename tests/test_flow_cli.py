"""Exercise the CLI over real loopback HTTP, with an offline response fixture."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from runpy import run_path
import subprocess
import sys
import tempfile
import threading
from typing import cast
import unittest
from unittest.mock import patch

CLI = Path(__file__).resolve().parents[1] / 'tools' / 'flow2api_cli.py'
MODELS = ['gemini-3.1-flash-image-portrait', 'omni-1.2-flash-4s-portrait']


class FixtureServer(ThreadingHTTPServer):
    calls: list[tuple[str, str, str | None, object]]
    mode: str
    media: dict[str, str]


class FixtureHandler(BaseHTTPRequestHandler):
    @property
    def fixture(self):
        return cast(FixtureServer, self.server)

    def log_message(self, format, *args):
        pass

    def reply(self, value, status=200):
        body = json.dumps(value).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.fixture.calls.append(('GET', self.path, self.headers.get('Authorization'), None))
        if self.path == '/health':
            self.reply({'backend_running': True, 'has_active_tokens': False})
        elif self.path == '/v1/models':
            if self.fixture.mode == 'redirect':
                self.send_response(302)
                self.send_header('Location', '/must-not-follow')
                self.end_headers()
            else:
                self.reply({'data': [{'id': model} for model in MODELS]})
        else:
            self.reply({}, 404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.fixture.calls.append(('POST', self.path, self.headers.get('Authorization'), body))
        if self.fixture.mode == 'redirect':
            self.send_response(302)
            self.send_header('Location', '/must-not-follow')
            self.end_headers()
        elif self.fixture.mode == 'unavailable':
            self.reply({'error': {'message': 'private provider detail'}}, 503)
        else:
            media = self.fixture.media[body['model']]
            self.reply({'choices': [{'message': {'content': media}}]})


class MediaCliTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.key = self.root / 'key'
        self.key.write_text('fixture', encoding='utf-8')
        self.key.chmod(0o600)
        self.prompt = self.root / 'prompt.txt'
        self.prompt.write_text('A red paper boat', encoding='utf-8')
        self.server = FixtureServer(('127.0.0.1', 0), FixtureHandler)
        self.addCleanup(self.server.server_close)
        self.server.calls = []
        self.server.mode = 'success'
        self.server.media = {
            MODELS[0]: '![result](https://media.example.test/image.jpg?token=private)',
            MODELS[1]: "```html\n<video src='https://media.example.test/video.mp4?token=private' controls></video>\n```",
        }
        t = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
        t.start()
        self.addCleanup(t.join, 2)
        self.addCleanup(self.server.shutdown)
        self.url = f'http://127.0.0.1:{self.server.server_port}'

    def cli(self, *args, url=None):
        env = {**os.environ, 'FLOW2API_KEY_FILE': str(self.key)}
        return subprocess.run([sys.executable, str(CLI), '--url', url or self.url, *map(str, args)],
                              env=env, text=True, capture_output=True, timeout=6)

    def generate(self, model, response):
        return self.cli('generate', '--model', model, '--prompt-file', self.prompt, '--output', response)

    def test_health_and_authenticated_catalog_do_not_generate(self):
        health = self.cli('health')
        models = self.cli('models')
        self.assertEqual(health.returncode, 0, health.stderr)
        self.assertFalse(json.loads(health.stdout)['has_active_tokens'])
        self.assertEqual(models.returncode, 0, models.stderr)
        self.assertEqual(models.stdout.splitlines(), MODELS)
        self.assertEqual(self.server.calls, [('GET', '/health', None, None), ('GET', '/v1/models', 'Bearer fixture', None)])

    def test_generate_sends_one_plain_request_per_media_response(self):
        for i, model in enumerate(MODELS):
            out = self.root / f'{i}.json'
            result = self.generate(model, out)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn('token=private', result.stdout + result.stderr)
            self.assertEqual(json.loads(out.read_text(encoding='utf-8'))['choices'][0]['message']['content'], self.server.media[model])
            if os.name != 'nt':
                self.assertEqual(out.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.server.calls, [('POST', '/v1/chat/completions', 'Bearer fixture', {
            'model': model, 'messages': [{'role': 'user', 'content': 'A red paper boat'}], 'stream': False,
        }) for model in MODELS])

    def test_redirect_and_provider_failure_are_not_replayed(self):
        for mode in ('redirect', 'unavailable'):
            self.server.mode = mode
            out = self.root / f'{mode}.json'
            result = self.generate(MODELS[0], out)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('no automatic retry', result.stderr)
            self.assertNotIn('private provider detail', result.stderr)
            self.assertFalse(out.exists())
        self.assertEqual([call[1] for call in self.server.calls], ['/v1/chat/completions'] * 2)

    def test_authenticated_catalog_does_not_follow_redirect(self):
        self.server.mode = 'redirect'
        result = self.cli('models')
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('HTTP 302', result.stderr)
        self.assertEqual(self.server.calls, [('GET', '/v1/models', 'Bearer fixture', None)])

    def test_existing_file_and_external_origin_fail_before_any_request(self):
        result = self.generate(MODELS[0], self.prompt)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.prompt.read_text(encoding='utf-8'), 'A red paper boat')
        result = self.cli('models', url='http://external.example:8000')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('loopback', result.stderr)
        self.assertEqual(self.server.calls, [])


class CliInputValidationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cli = run_path(str(CLI))

    def test_scoped_ipv6_origins_are_refused(self):
        # Pure parser check; never sends a request or reads a key.
        loopback_origin = self.cli['loopback_origin']
        with self.assertRaisesRegex(self.cli['ClientError'], 'loopback'):
            loopback_origin('http://[::1%25lo]:8000')
        self.assertEqual(loopback_origin('http://[::1]:8000/'), 'http://[::1]:8000')

    @unittest.skipIf(os.name == 'nt', 'POSIX permissions are not Windows ACLs')
    def test_key_permissions_are_validated_on_the_open_file(self):
        with tempfile.TemporaryDirectory() as directory:
            key = Path(directory) / 'key'
            key.write_text('fixture', encoding='utf-8')
            key.chmod(0o600)
            old_stat = key.stat()
            key.chmod(0o644)
            with patch.object(Path, 'stat', return_value=old_stat):
                with self.assertRaisesRegex(self.cli['ClientError'], 'owner-only'):
                    self.cli['read_key'](key)
