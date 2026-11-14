"""Persistent local Chromium profiles with explicit, ordinary Google sign-in."""
import asyncio
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

from .dashboard_login import DashboardSetupError


CONNECTOR_FILES = (
    'manifest.json', 'popup.html', 'popup.css', 'connector.js', 'popup.js',
    'background.js', 'page-bridge.js', 'page-session.js',
    'background-monitor.html', 'background-monitor.js', 'README.md',
)


class ManagedFlowBrowser:
    def __init__(self, root=None, connector=None):
        # A stable path retains the unpacked extension ID even when the repo moves.
        base = Path(os.environ.get('LOCALAPPDATA', str(Path.home() / 'AppData/Local')))
        self.root = Path(root or base / 'Flow2API').resolve()
        self.connector = Path(connector or Path(__file__).resolve().parents[2] / 'browser-extension')
        self.task = None
        self.installer = None
        self.state = {'phase': 'idle', 'profile_id': 'flow1', 'message': 'Open Flow 1 or Flow 2 to sign in.'}

    def status(self):
        return {**self.state, 'supported': sys.platform == 'win32', 'busy': bool(self.task and not self.task.done())}

    def _account_profiles(self):
        file = self.root / 'account-profiles.json'
        if not file.exists():
            return {}
        try:
            values = json.loads(file.read_text(encoding='utf-8'))
            if not isinstance(values, dict) or any(not key.isdigit() or int(key) < 1 or profile not in ('flow1', 'flow2')
                                                  for key, profile in values.items()):
                raise ValueError()
            return values
        except (OSError, ValueError, TypeError, AttributeError):
            raise DashboardSetupError('Saved Flow profile choices could not be read. Restore account-profiles.json from backup.') from None

    def profile_for(self, account_id):
        return self._account_profiles().get(str(account_id))

    def remember_profile(self, account_id, profile_id):
        if profile_id not in ('flow1', 'flow2') or not isinstance(account_id, int) or account_id < 1:
            raise DashboardSetupError('Invalid Flow account profile.')
        values = self._account_profiles()
        values[str(account_id)] = profile_id
        self.root.mkdir(parents=True, exist_ok=True)
        temporary = self.root / 'account-profiles.json.tmp'
        temporary.write_text(json.dumps(values), encoding='utf-8')
        temporary.replace(self.root / 'account-profiles.json')

    def open(self, profile_id='flow1', sign_in=False):
        if profile_id not in ('flow1', 'flow2'):
            raise DashboardSetupError('Choose Flow 1 or Flow 2.')
        if sys.platform != 'win32':
            raise DashboardSetupError('Managed Chromium currently requires Windows. Use the connector in your own browser.')
        if self.task and not self.task.done():
            raise DashboardSetupError('The Flow browser is still preparing. Please wait.')
        self.state = {'phase': 'preparing', 'profile_id': profile_id, 'message': 'Preparing the Flow browser…'}
        self.task = asyncio.create_task(self._launch(profile_id, sign_in))
        return self.status()

    async def _chromium(self):
        from playwright.async_api import async_playwright
        async with async_playwright() as playwright:
            executable = Path(playwright.chromium.executable_path)
        if not executable.is_file():
            self.state['message'] = 'Installing Chromium. The first download may take a few minutes…'
            self.installer = await asyncio.create_subprocess_exec(
                sys.executable, '-m', 'playwright', 'install', 'chromium',
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            try:
                result = await asyncio.wait_for(self.installer.wait(), timeout=600)
            finally:
                if self.installer.returncode is None:
                    self.installer.kill()
                    await self.installer.wait()
                self.installer = None
            if result or not executable.is_file():
                raise DashboardSetupError('Chromium installation failed. Check your connection and try Open browser again.')
        return executable

    def _stage_connector(self):
        target = self.root / 'connector'
        if target.exists():
            try:
                current = json.loads((target / 'manifest.json').read_text(encoding='utf-8'))
                if current.get('name') != 'Flow Account Connector':
                    raise ValueError()
            except (OSError, ValueError, AttributeError):
                raise DashboardSetupError('The saved connector folder is not Flow Account Connector. Restore it from backup.') from None
            changed = any(not (target / name).is_file() or (target / name).read_bytes() != (self.connector / name).read_bytes()
                          for name in CONNECTOR_FILES)
            if changed:
                shutil.copytree(target, self.root / f'connector.backup-{time.time_ns()}')
        target.mkdir(parents=True, exist_ok=True)
        for name in CONNECTOR_FILES:
            shutil.copyfile(self.connector / name, target / name)
        return target

    @staticmethod
    def _monitor_url(profile, connector):
        # Existing ordinary profiles record the loaded extension ID. Reading that
        # ID lets us open its monitor without attaching CDP or controlling sign-in.
        for filename in ('Secure Preferences', 'Preferences'):
            try:
                prefs = json.loads((profile / 'Default' / filename).read_text(encoding='utf-8'))
                for extension_id, item in prefs.get('extensions', {}).get('settings', {}).items():
                    if (len(extension_id) == 32 and set(extension_id) <= set('abcdefghijklmnop')
                            and str(Path(item.get('path', '')).resolve()).casefold() == str(connector).casefold()):
                        return f'chrome-extension://{extension_id}/background-monitor.html'
            except (OSError, ValueError, AttributeError, TypeError):
                pass
        return None

    async def _launch(self, profile_id, sign_in):
        try:
            executable = await self._chromium()
            connector = self._stage_connector()
            profile = self.root / 'profiles' / profile_id
            profile.mkdir(parents=True, exist_ok=True)
            target = 'https://accounts.google.com/' if sign_in else 'https://flow.google.com/projects'
            monitor = self._monitor_url(profile, connector)
            args = [str(executable), f'--user-data-dir={profile}', '--no-first-run',
                    '--no-default-browser-check', '--start-maximized',
                    f'--disable-extensions-except={connector}', f'--load-extension={connector}',
                    *([monitor] if monitor and not sign_in else []), target]
            subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
            self.state.update(phase='ready', message=f'{"Flow 1" if profile_id == "flow1" else "Flow 2"} opened. Sign in normally, then pair from its Flow studio.')
        except asyncio.CancelledError:
            self.state.update(phase='idle', message='Browser preparation stopped. Saved profiles and pairings are retained.')
            raise
        except DashboardSetupError as error:
            self.state.update(phase='error', message=str(error))
        except Exception:
            self.state.update(phase='error', message='The Flow browser could not open. Check disk space and try again.')

    async def close(self):
        if self.task and not self.task.done():
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass


managed_browser = ManagedFlowBrowser()
