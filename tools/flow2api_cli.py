#!/usr/bin/env python3
"""Call a private Flow2API instance without an OpenAI chat/tool runtime."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import stat
import sys
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class ClientError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def loopback_origin(value):
    # Only accept a literal authority: IPv4 or bracketed IPv6, with an optional port.
    match = re.fullmatch(r'http://(?:([0-9.]+)|\[([0-9a-f:.]+)\])(?::([0-9]+))?/?', value, re.ASCII | re.IGNORECASE)
    try:
        if match is None:
            raise ValueError()
        ipv4, ipv6, port_text = match.groups()
        ip = ipaddress.IPv4Address(ipv4) if ipv4 is not None else ipaddress.IPv6Address(ipv6)
        port = int(port_text) if port_text is not None else None
        if not ip.is_loopback or (port is not None and not 1 <= port <= 65535):
            raise ValueError()
    except ValueError:
        raise ClientError('Use an HTTP loopback origin such as http://127.0.0.1:8000, without /v1, credentials, query or fragment.') from None
    host = f'[{ip}]' if ip.version == 6 else str(ip)
    return f'http://{host}:{port}' if port is not None else f'http://{host}'


def read_key(path):
    if not path:
        raise ClientError('Supply --key-file or set FLOW2API_KEY_FILE to a protected generation key file.')
    try:
        fd = os.open(path, os.O_RDONLY | (os.O_NONBLOCK if os.name == 'posix' else 0))
        try:
            mode = os.fstat(fd).st_mode
            if not stat.S_ISREG(mode) or (os.name == 'posix' and mode & 0o077):
                raise ClientError('Use a regular, owner-only generation key file (chmod 600 on Unix; restrict ACLs on Windows).')
            with os.fdopen(fd, 'r', encoding='utf-8-sig', closefd=False) as handle:
                key = handle.read().strip()
        finally:
            os.close(fd)
    except (OSError, UnicodeError):
        raise ClientError('Could not read the generation key file.') from None
    if not key or len(key) > 1024 or any(not 33 <= ord(c) <= 126 for c in key):
        raise ClientError('The key file must contain only the generation key, without spaces or quotes.')
    return key


def request_json(url, timeout, *, key=None, payload=None):
    headers = {'Accept': 'application/json'}
    if key is not None:
        headers['Authorization'] = f'Bearer {key}'
    data = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(payload).encode('utf-8')
    request = Request(url, headers=headers, data=data, method='GET' if data is None else 'POST')
    # Keep loopback traffic out of environment proxies, and never follow a redirect with the key.
    opener = build_opener(ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            result = json.load(response)
    except HTTPError as error:
        status = error.code
        error.close()
        hint = {401: 'Check the Flow2API generation key.', 503: 'Check the paired account and server request logs.'}.get(status, 'Check the endpoint and server request logs.')
        raise ClientError(f'HTTP {status}; {hint} There is no automatic retry.') from None
    except (URLError, OSError):
        raise ClientError('Connection failed or timed out; no automatic retry. Check server job state before repeating a generation request.') from None
    except (ValueError, UnicodeError):
        raise ClientError('The server did not return valid JSON. Check job state before retrying.') from None
    if not isinstance(result, dict) or 'error' in result:
        raise ClientError('Unexpected response or generation error. Check server job state; there is no automatic retry.')
    return result


def generate(args, url, key):
    try:
        prompt = args.prompt_file.read_text(encoding='utf-8-sig').strip()
    except (OSError, UnicodeError):
        raise ClientError('Could not read the UTF-8 prompt file.') from None
    if not prompt or not args.model or args.model != args.model.strip():
        raise ClientError('Supply a nonempty prompt file and the exact model ID from the catalog.')
    output = args.output
    try:
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except OSError:
        raise ClientError('Use a new output filename in an existing writable private directory.') from None
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            result = request_json(url + '/v1/chat/completions', args.timeout or 1800, key=key, payload={
                'model': args.model,
                'messages': [{'role': 'user', 'content': prompt}],
                'stream': False,
            })
            try:
                content = result['choices'][0]['message']['content']
                if not isinstance(content, str) or not content.strip():
                    raise ValueError()
            except (KeyError, TypeError, IndexError, ValueError):
                raise ClientError('No media response content returned. Inspect request logs before retrying.') from None
            json.dump(result, handle, indent=2, ensure_ascii=False)
            handle.write('\n')
    except BaseException:
        output.unlink(missing_ok=True)
        raise
    print(f'Response saved to {output}. Treat asset URLs as private.')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:8000', help='Loopback origin, not a /v1 base URL.')
    parser.add_argument('--key-file', type=Path, help='File holding the generation key (or set FLOW2API_KEY_FILE).')
    parser.add_argument('--timeout', type=int, help='Socket timeout in seconds (30 for checks, 1800 for generation).')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('health', help='Check server reachability without credentials or generation.')
    commands.add_parser('models', help='List exact model IDs without generation.')
    render = commands.add_parser('generate', help='Submit one image/video generation request. May use quota.')
    render.add_argument('--model', required=True)
    render.add_argument('--prompt-file', required=True, type=Path)
    render.add_argument('--output', required=True, type=Path, help='New private JSON file for the response.')
    args = parser.parse_args(argv)
    if args.timeout is not None and args.timeout < 1:
        parser.error('--timeout must be a positive integer')
    try:
        url = loopback_origin(args.url)
        if args.command == 'health':
            print(json.dumps(request_json(url + '/health', args.timeout or 30)))
            return 0
        key_file = args.key_file or os.environ.get('FLOW2API_KEY_FILE')
        key = read_key(Path(key_file).expanduser() if key_file else None)
        if args.command == 'models':
            response = request_json(url + '/v1/models', args.timeout or 30, key=key)
            models = response.get('data')
            if not isinstance(models, list) or any(not isinstance(row, dict) or not isinstance(row.get('id'), str) for row in models):
                raise ClientError('Unexpected /v1/models response format.')
            for row in models:
                print(row['id'])
        else:
            generate(args, url, key)
        return 0
    except ClientError as error:
        print(f'Flow2API: {error}', file=sys.stderr)
    except OSError:
        print('Flow2API: output I/O failed. Check job state before submitting again.', file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
