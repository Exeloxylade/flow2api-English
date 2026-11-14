"""Real dashboard controls against local API fixtures; never opens Google sign-in."""
import json
import os
from pathlib import Path
import re
import unittest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class DashboardBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        options = {'headless': True}
        if os.environ.get('FLOW_TEST_CHROMIUM_EXECUTABLE'):
            options['executable_path'] = os.environ['FLOW_TEST_CHROMIUM_EXECUTABLE']
        try:
            cls.browser = cls.playwright.chromium.launch(**options)
        except Exception:
            cls.playwright.stop()
            raise

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def fixture(self, supported=True):
        page = self.browser.new_page()
        self.addCleanup(page.close)
        requests = []
        browser = {'supported': supported, 'busy': False, 'phase': 'idle', 'message': 'Open a Flow browser.'}
        state = {'phase': 'idle', 'busy': False, 'message': 'Connect your account.', 'managed_browser': browser}
        section = re.search(r'<section[^>]*aria-labelledby="flowSetupTitle".*?</section>', (ROOT / 'static/manage.html').read_text(encoding='utf-8'), re.S).group()
        helpers = '''let allTokens=[]; async function refreshTokens(){} async function loadATAutoRefreshConfig(){}
        async function apiRequest(path, options={}) {return fetch(path, {headers:{'Content-Type':'application/json'}, ...options});}'''
        markup = '<!doctype html><html><head><meta charset="utf-8"></head><body>' + section + '<script>' + helpers + '</script><script src="/dashboard-login.js" defer></script></body></html>'

        def route_request(route):
            path = route.request.url.split('http://127.0.0.1:8000')[-1]
            if path == '/manage':
                return route.fulfill(content_type='text/html', body=markup)
            if path == '/dashboard-login.js':
                return route.fulfill(content_type='application/javascript', body=(ROOT / 'static/dashboard-login.js').read_text(encoding='utf-8'))
            data = route.request.post_data_json if route.request.method == 'POST' else None
            if data is not None:
                requests.append((path, data))
            if path == '/api/browser-login/start':
                profile = 'flow2' if data.get('expected_account_id') else data.get('browser_profile')
                state.update(phase='login', busy=True, job_id='fixture-job', pairing_code='8000:fixture-pairing')
                if profile:
                    state['browser_profile'] = profile
            if path == '/api/flow-browser/open':
                return route.fulfill(json={**browser, 'phase': 'ready', 'profile_id': data['profile_id'], 'message': 'Browser opened.'})
            return route.fulfill(json=state)

        page.route('**/*', route_request)
        page.goto('http://127.0.0.1:8000/manage')
        page.wait_for_function("document.getElementById('flowSetupStatus').textContent === 'Connect your account.'")
        return page, requests

    def test_managed_pairing_opens_the_chosen_profile_and_signin_keeps_that_profile(self):
        page, requests = self.fixture()
        self.assertTrue(page.locator('#flowManagedBrowser').is_visible())
        page.select_option('#flowBrowserProfile', 'flow2')
        page.click('#flowConnectButton')
        page.wait_for_function("document.getElementById('flowBrowserStatus').textContent === 'Browser opened.'")
        self.assertIn(('/api/browser-login/start', {'browser_profile': 'flow2'}), requests)
        self.assertIn(('/api/flow-browser/open', {'profile_id': 'flow2', 'sign_in': False}), requests)
        self.assertEqual(page.input_value('#flowPairingCode'), '8000:fixture-pairing')
        with page.expect_request(lambda request: request.url.endswith('/api/flow-browser/open') and request.post_data_json.get('sign_in') is True):
            page.get_by_role('button', name='Sign in', exact=True).click()
        self.assertIn(('/api/flow-browser/open', {'profile_id': 'flow2', 'sign_in': True}), requests)

    def test_reconnect_uses_recorded_profile_and_external_choice_does_not_launch_browser(self):
        page, requests = self.fixture()
        page.evaluate('startGoogleFlowLogin(7)')
        self.assertEqual(page.input_value('#flowBrowserProfile'), 'flow2')
        self.assertIn(('/api/flow-browser/open', {'profile_id': 'flow2', 'sign_in': False}), requests)
        external, external_requests = self.fixture()
        external.select_option('#flowBrowserProfile', 'external')
        external.click('#flowConnectButton')
        external.wait_for_function("document.getElementById('flowPairingCode').value.length > 0")
        self.assertEqual(external_requests, [('/api/browser-login/start', {})])

    def test_non_windows_dashboard_keeps_external_pairing_without_browser_launch(self):
        page, requests = self.fixture(supported=False)
        self.assertFalse(page.locator('#flowManagedBrowser').is_visible())
        page.click('#flowConnectButton')
        page.wait_for_function("document.getElementById('flowPairingCode').value.length > 0")
        self.assertEqual(requests, [('/api/browser-login/start', {})])


if __name__ == '__main__':
    unittest.main()
