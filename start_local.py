"""Start a private local server, with an optional desktop dashboard launch."""
import argparse
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser


def ensure_configuration(root, *, captcha_method='personal'):
    destination = root / 'config/setting.toml'
    try:
        info = destination.stat()
    except FileNotFoundError:
        text = (root / 'config/setting_example.toml').read_text(encoding='utf-8')
        values = {'api_key': secrets.token_hex(32), 'admin_username': 'admin', 'admin_password': secrets.token_urlsafe(32), 'host': '127.0.0.1', 'captcha_method': captcha_method}
        for name, value in values.items():
            text = re.sub(r'(?m)^' + name + r'\s*=.*$', name + ' = "' + value + '"', text)
        fd, temporary = tempfile.mkstemp(dir=destination.parent, prefix=f'.{destination.name}.', suffix='.tmp')
        try:
            try:
                with os.fdopen(fd, 'w', encoding='utf-8', closefd=False) as output:
                    output.write(text)
            finally:
                os.close(fd)
            try:
                if os.name == 'nt':
                    os.rename(temporary, destination)
                else:
                    os.link(temporary, destination)
            except FileExistsError:
                pass  # Another launcher published its settings first.
        finally:
            Path(temporary).unlink(missing_ok=True)
        info = destination.stat()
    if not stat.S_ISREG(info.st_mode):
        raise RuntimeError('config/setting.toml must be a file, not a directory.')
    if os.name == 'posix' and info.st_mode & 0o077:
        raise RuntimeError('config/setting.toml must be owner-only. Run chmod 600 config/setting.toml and retry.')


def choose_port(preferred=None):
    for port in (preferred,) if preferred is not None else range(8000, 8011):
        with socket.socket() as probe:
            if os.name != 'nt':
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(('127.0.0.1', port))
                return port
            except OSError:
                pass
    if preferred is not None:
        raise RuntimeError(f'Port {preferred} is unavailable on 127.0.0.1. Choose a fixed free port or stop its listener.')
    raise RuntimeError('Ports 8000–8010 are busy. Close another Flow2API server and start again.')


def main(argv=()):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--headless', action='store_true', help='Do not open a browser; use a fixed port (default: 8000).')
    parser.add_argument('--port', type=int, help='Use this fixed loopback port instead of searching for a port.')
    options = parser.parse_args(argv)
    if options.port is not None and not 1 <= options.port <= 65535:
        parser.error('--port must be 1 to 65535')
    root = Path(__file__).resolve().parent
    os.chdir(root)
    try:
        port = choose_port(8000 if options.headless and options.port is None else options.port)
        ensure_configuration(root, captcha_method='paired_browser' if options.headless else 'personal')
    except (OSError, RuntimeError) as error:
        parser.exit(1, f'Flow2API startup: {error}\n')
    ticket = None if options.headless else secrets.token_urlsafe(36)
    if ticket is None:
        os.environ.pop('FLOW_LOCAL_DASHBOARD_TICKET', None)
        os.environ['FLOW_DEFER_BROWSER_WARMUP'] = '1'
    else:
        os.environ['FLOW_LOCAL_DASHBOARD_TICKET'] = ticket
        os.environ.setdefault('FLOW_DEFER_BROWSER_WARMUP', '1')
    os.environ['PYTHONUTF8'] = '1'
    from src.core.config import config
    from src.core.database import Database
    config.get_raw_config()['server'].update(host='127.0.0.1', port=port)
    original_reload = Database.reload_config_to_memory
    async def local_reload(self):
        await original_reload(self)
        config.get_raw_config()['server'].update(host='127.0.0.1', port=port)
    Database.reload_config_to_memory = local_reload
    from src.main import app
    import uvicorn
    base = f'http://127.0.0.1:{port}'
    def open_dashboard(login_ticket):
        for _ in range(180):
            try:
                with urllib.request.urlopen(base + '/login', timeout=1) as response:
                    if response.status == 200:
                        webbrowser.open(base + '/login#local=' + login_ticket)
                        return
            except (OSError, urllib.error.URLError):
                pass
            time.sleep(0.5)
        print('Dashboard startup is taking longer than expected. Close this window and run START - WIN again.')
    if ticket is not None:
        threading.Thread(target=open_dashboard, args=(ticket,), daemon=True).start()
        print('Preparing Flow2API. The dashboard will open automatically.')
    else:
        print(f'Preparing Flow2API at {base}. Sign in at {base}/login to pair an account.', flush=True)
    print('Keep this window open while using Flow2API. Press Ctrl+C to stop.')
    uvicorn.run(app, host='127.0.0.1', port=port, proxy_headers=False, log_level='warning', access_log=False)


if __name__ == '__main__':
    main(sys.argv[1:])
