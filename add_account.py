#!/usr/bin/env python3
"""CLI utility to directly add Google accounts to Flow2API without web browser pairing."""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

# Add project root to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent))

from src.core.database import Database
from src.core.config import config
from src.services.flow_client import FlowClient
from src.services.token_manager import TokenManager
from src.services.concurrency_manager import ConcurrencyManager


from typing import Optional


async def add_account_main(email: str, cookies: str, proxy: Optional[str] = None):
    db = Database()
    await db.init_db()

    concurrency_manager = ConcurrencyManager()
    tokens = await db.get_all_tokens()
    await concurrency_manager.initialize(tokens)

    flow_client = FlowClient(db)
    token_manager = TokenManager(db, flow_client)

    print(f"[*] Validating and adding account: {email}...")
    try:
        token = await token_manager.add_token(
            st="",
            google_cookies=cookies,
            login_account=email,
            proxy_url=proxy,
            image_enabled=True,
            video_enabled=True,
            image_concurrency=-1,
            video_concurrency=-1,
            auto_refresh_enabled=True,
        )
        print(f"[+] SUCCESS! Added account {token.email} (ID: {token.id})")
        print(f"    - Credits: {token.credits}")
        print(f"    - Access Token: {token.at[:15]}..." if token.at else "    - No AT generated yet")
        return token
    except Exception as e:
        print(f"[-] ERROR adding account: {e}", file=sys.stderr)
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description="Add a Google Flow account to Flow2API")
    parser.add_argument("email", help="Google Account Email")
    parser.add_argument("cookies", help="Cookies as JSON string, raw Cookie header string, or path to a file")
    parser.add_argument("--proxy", help="Optional proxy URL (e.g. http://user:pass@host:port)", default=None)

    args = parser.parse_args()

    cookie_val = args.cookies.strip()
    if os.path.isfile(cookie_val):
        with open(cookie_val, "r", encoding="utf-8") as f:
            cookie_val = f.read().strip()

    asyncio.run(add_account_main(args.email, cookie_val, args.proxy))


if __name__ == "__main__":
    main()
