"""Verify that background launch preserves the connector's endpoint."""
from contextlib import contextmanager
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import tomllib
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import start_local
from src.core.config import config


class HeadlessLauncherTests(unittest.TestCase):
    def test_headless_uses_fixed_loopback_without_browser_or_ticket(self):
        cwd = Path.cwd()
        self.addCleanup(os.chdir, cwd)
        with (
            patch.object(start_local, 'ensure_configuration') as configure,
            patch.object(start_local, 'choose_port', return_value=18000) as port,
            patch.object(start_local.threading, 'Thread') as thread,
            patch.dict(os.environ, {'FLOW_LOCAL_DASHBOARD_TICKET': 'old-ticket', 'FLOW_DEFER_BROWSER_WARMUP': ''}),
            patch.dict(config.get_raw_config()['server']),
            patch('uvicorn.run') as serve,
            patch('src.core.database.Database.reload_config_to_memory'),
        ):
            start_local.main(['--headless', '--port', '18000'])
            port.assert_called_once_with(18000)
            configure.assert_called_once_with(Path(start_local.__file__).parent, captcha_method='paired_browser')
            thread.assert_not_called()
            self.assertNotIn('FLOW_LOCAL_DASHBOARD_TICKET', os.environ)
            self.assertEqual(os.environ['FLOW_DEFER_BROWSER_WARMUP'], '1')
            args = serve.call_args.kwargs
            self.assertEqual((args['host'], args['port'], args['proxy_headers']), ('127.0.0.1', 18000, False))

    def test_requested_port_does_not_silently_move_to_free_port(self):
        with socket.socket() as held:
            held.bind(('127.0.0.1', 0))
            held.listen()
            with self.assertRaisesRegex(RuntimeError, 'Choose a fixed free port'):
                start_local.choose_port(held.getsockname()[1])

    def test_headless_bootstrap_uses_paired_browser_and_keeps_saved_config(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'config').mkdir()
            (root / 'config/setting_example.toml').write_bytes(
                (Path(start_local.__file__).parent / 'config/setting_example.toml').read_bytes()
            )
            start_local.ensure_configuration(root, captcha_method='paired_browser')
            path = root / 'config/setting.toml'
            original = path.read_text(encoding='utf-8')
            self.assertEqual(tomllib.loads(original)['captcha']['captcha_method'], 'paired_browser')
            start_local.ensure_configuration(root)
            self.assertEqual(path.read_text(encoding='utf-8'), original)

    @unittest.skipIf(os.name == 'nt', 'POSIX permissions are not Windows ACLs')
    def test_existing_settings_with_group_or_other_access_are_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / 'config/setting.toml'
            path.parent.mkdir()
            path.write_text('# Existing settings fixture\n', encoding='utf-8')
            path.chmod(0o644)
            with self.assertRaisesRegex(RuntimeError, 'chmod 600'):
                start_local.ensure_configuration(root, captcha_method='paired_browser')
            self.assertEqual(path.read_text(encoding='utf-8'), '# Existing settings fixture\n')

    def test_interrupted_configuration_write_does_not_publish_partial_file(self):
        original_fdopen = os.fdopen

        @contextmanager
        def failing_writer(fd, *args, **kwargs):
            with original_fdopen(fd, *args, **kwargs) as handle:
                def write(text):
                    handle.write(text[:10])
                    raise OSError('simulated interrupted write')
                yield SimpleNamespace(write=write)

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'config').mkdir()
            (root / 'config/setting_example.toml').write_bytes(
                (Path(start_local.__file__).parent / 'config/setting_example.toml').read_bytes()
            )
            with patch.object(start_local.os, 'fdopen', failing_writer):
                with self.assertRaisesRegex(OSError, 'simulated interrupted write'):
                    start_local.ensure_configuration(root, captcha_method='paired_browser')
            self.assertEqual([path.name for path in (root / 'config').iterdir()], ['setting_example.toml'])

    def test_zero_port_is_rejected_before_starting(self):
        command = [sys.executable, str(Path(start_local.__file__)), '--headless', '--port', '0']
        result = subprocess.run(command, capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 2)
        self.assertIn('1 to 65535', result.stderr)
