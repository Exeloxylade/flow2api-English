"""Sign-in opens an ordinary browser and preserves local profile/extension storage."""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx
from fastapi import FastAPI
from src.api import admin
from src.services import managed_browser as module
from src.services.dashboard_login import DashboardSetupError
from src.services.extension_login import ExtensionLogin


class ManagedBrowserTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.browser = module.ManagedFlowBrowser(root=self.root)
        self.browser._chromium = AsyncMock(return_value=Path('fixture-chromium.exe'))
        self.addAsyncCleanup(self.browser.close)
        platform = patch.object(module, 'sys', types.SimpleNamespace(platform='win32', executable=sys.executable))
        platform.start(); self.addCleanup(platform.stop)

    async def launch(self, profile='flow1', sign_in=False):
        # The fixture pretends to be Windows, even if unittest runs on Linux.
        with patch.object(module.subprocess, 'CREATE_NO_WINDOW', 0x08000000, create=True), patch.object(module.subprocess, 'Popen') as opened:
            self.browser.open(profile, sign_in)
            await self.browser.task
        self.assertEqual(self.browser.status()['phase'], 'ready')
        return opened.call_args.args[0]

    async def test_manual_signin_has_no_automation_controller_or_cookie_capture(self):
        args = await self.launch(sign_in=True)
        self.assertEqual(args[-1], 'https://accounts.google.com/')
        self.assertIn(f'--user-data-dir={self.root / "profiles/flow1"}', args)
        self.assertIn(f'--load-extension={self.root / "connector"}', args)
        self.assertFalse(any('remote-debugging' in arg or 'automation' in arg for arg in args))
        self.assertFalse((self.root / 'account-profiles.json').exists())

    async def test_reopening_same_profile_retains_storage_and_flow2_is_independent(self):
        await self.launch()
        profile = self.root / 'profiles/flow1/Default'
        profile.mkdir()
        (profile / 'Cookies').write_bytes(b'fixture-cookie-store')
        (profile / 'Secure Preferences').write_text(json.dumps({'extensions': {'settings': {
            'a' * 32: {'path': str(self.root / 'connector')}
        }}}))
        reopened = await self.launch()
        self.assertIn('chrome-extension://' + 'a' * 32 + '/background-monitor.html', reopened)
        other = await self.launch('flow2')
        self.assertIn(f'--user-data-dir={self.root / "profiles/flow2"}', other)
        self.assertFalse((self.root / 'profiles/flow2/Default/Cookies').exists())
        self.assertEqual((profile / 'Cookies').read_bytes(), b'fixture-cookie-store')

    async def test_connector_updates_in_place_with_backup_and_preserves_profile(self):
        await self.launch()
        connector = self.root / 'connector'
        (connector / 'background.js').write_text('// previous connector')
        await self.launch()
        backups = list(self.root.glob('connector.backup-*'))
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / 'background.js').read_text(), '// previous connector')
        self.assertEqual((connector / 'background.js').read_bytes(), (self.browser.connector / 'background.js').read_bytes())
        self.assertEqual(json.loads((connector / 'manifest.json').read_text())['version'], '1.4.0')

    async def test_managed_pairing_remembers_the_account_profile_without_storing_credentials(self):
        service = ExtensionLogin(self.root / 'pairing')
        self.addAsyncCleanup(service.close)
        register = AsyncMock(return_value={'success': True, 'account': {'id': 7, 'email': 'fixture@example.test'}})
        with patch.object(module, 'managed_browser', self.browser):
            state = await service.start(register, browser_profile='flow2')
            await service.submit(state['pairing_code'].split(':')[1], 'fixture@example.test', 'fixture-private-cookies')
        saved = (self.root / 'account-profiles.json').read_text()
        self.assertEqual(json.loads(saved), {'7': 'flow2'})
        self.assertNotIn('fixture-private-cookies', saved + json.dumps(service.status()))
        self.assertEqual(module.ManagedFlowBrowser(self.root).profile_for(7), 'flow2')

    async def test_arbitrary_profiles_and_unknown_connector_folders_are_not_modified(self):
        with self.assertRaises(DashboardSetupError):
            self.browser.open('../daily-browser')
        self.browser._chromium.assert_not_awaited()
        connector = self.root / 'connector'
        connector.mkdir()
        (connector / 'manifest.json').write_text('{"name":"Another extension"}')
        with self.assertRaises(DashboardSetupError):
            self.browser._stage_connector()
        self.assertEqual(json.loads((connector / 'manifest.json').read_text())['name'], 'Another extension')

    async def test_real_chromium_reloads_same_extension_id_and_pairing_storage(self):
        from playwright.async_api import async_playwright
        connector = self.browser._stage_connector()
        options = {'headless': True, 'channel': 'chromium', 'args': [f'--load-extension={connector}', f'--disable-extensions-except={connector}']}
        if os.environ.get('FLOW_TEST_CHROMIUM_EXECUTABLE'):
            options['executable_path'] = os.environ['FLOW_TEST_CHROMIUM_EXECUTABLE']
        async with async_playwright() as playwright:
            async def launch(profile):
                context = await playwright.chromium.launch_persistent_context(str(profile), **options)
                try:
                    worker = context.service_workers[0] if context.service_workers else await context.wait_for_event('serviceworker')
                    return context, worker
                except BaseException:
                    await context.close()
                    raise

            context, worker = await launch(self.root / 'profiles/flow1')
            try:
                extension_id = worker.url.split('/')[2]
                self.assertEqual(await worker.evaluate('chrome.runtime.getManifest().version'), '1.4.0')
                self.assertTrue(await worker.evaluate("fetch(chrome.runtime.getURL('background-monitor.html')).then(r => r.ok)"))
                await worker.evaluate("chrome.storage.local.set({flowBridgeAccounts:{'8000:7':{account_id:7,port:8000,email:'fixture@example.test',tab_id:999,secret:'a'.repeat(64)}}})")
            finally:
                await context.close()
            context, worker = await launch(self.root / 'profiles/flow1')
            try:
                self.assertEqual(worker.url.split('/')[2], extension_id)
                self.assertEqual(await worker.evaluate("chrome.storage.local.get('flowBridgeAccounts').then(s => s.flowBridgeAccounts['8000:7'].account_id)"), 7)
            finally:
                await context.close()
            context, worker = await launch(self.root / 'profiles/flow2')
            try:
                self.assertIsNone(await worker.evaluate("chrome.storage.local.get('flowBridgeAccounts').then(s => s.flowBridgeAccounts || null)"))
            finally:
                await context.close()


class ManagedBrowserApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.browser = types.SimpleNamespace(open=Mock(return_value={'phase': 'preparing', 'busy': True}),
                                            status=lambda: {'supported': True, 'busy': False}, profile_for=lambda account: 'flow2')
        self.service = types.SimpleNamespace(start=AsyncMock(return_value={'phase': 'login'}))
        for name, value in (('managed_browser', self.browser), ('dashboard_login', self.service),
                            ('token_manager', types.SimpleNamespace(get_token=AsyncMock(return_value=types.SimpleNamespace(login_account='owner@example.test', email='owner@example.test'))))):
            mocked = patch.object(admin, name, value); mocked.start(); self.addCleanup(mocked.stop)
        auth = 'managed-browser-test'
        admin.active_admin_tokens.add(auth)
        self.addCleanup(admin.active_admin_tokens.discard, auth)
        self.headers = {'Authorization': 'Bearer ' + auth}
        app = FastAPI(); app.include_router(admin.router)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app, client=('127.0.0.1', 1234)), base_url='http://127.0.0.1:8000')
        self.addAsyncCleanup(self.client.aclose)

    async def test_open_requires_local_admin_and_accepts_only_known_profiles(self):
        response = await self.client.post('/api/flow-browser/open', json={})
        self.assertEqual(response.status_code, 401)
        for extra in ({'Origin': 'https://external.example'}, {'Host': 'remote.example'}):
            response = await self.client.post('/api/flow-browser/open', headers={**self.headers, **extra}, json={})
            self.assertEqual(response.status_code, 403)
        for body in ({'profile_id': '../daily-profile'}, {'sign_in': 'true'}, {'url': 'https://external.example'}):
            response = await self.client.post('/api/flow-browser/open', headers=self.headers, json=body)
            self.assertEqual(response.status_code, 422)
        self.browser.open.assert_not_called()
        response = await self.client.post('/api/flow-browser/open', headers=self.headers, json={'profile_id': 'flow2', 'sign_in': True})
        self.assertEqual(response.status_code, 200)
        self.browser.open.assert_called_once_with('flow2', True)

    async def test_reconnect_uses_the_saved_account_profile(self):
        response = await self.client.post('/api/browser-login/start', headers=self.headers, json={'expected_account_id': 7})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.service.start.call_args.kwargs['browser_profile'], 'flow2')


if __name__ == '__main__':
    unittest.main()
