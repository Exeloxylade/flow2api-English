import time, json, urllib.request, asyncio

def wait_for_cdp():
    for _ in range(30):
        try:
            res = urllib.request.urlopen("http://127.0.0.1:9221/json/list", timeout=2)
            targets = json.loads(res.read())
            bg = [t for t in targets if "background.js" in t.get("url", "")]
            if bg:
                return bg[0]["webSocketDebuggerUrl"]
        except Exception:
            pass
        time.sleep(1)
    return None

async def main():
    import websockets
    ws_url = wait_for_cdp()
    if not ws_url:
        print("[auto_connect] Background worker CDP not found")
        return
    await asyncio.sleep(2)
    async with websockets.connect(ws_url) as ws:
        req = {
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {
                "expression": "openAndConnectAll()",
                "awaitPromise": True,
                "returnByValue": True
            }
        }
        await ws.send(json.dumps(req))
        resp = json.loads(await ws.recv())
        print("[auto_connect] Done")

if __name__ == "__main__":
    asyncio.run(main())
