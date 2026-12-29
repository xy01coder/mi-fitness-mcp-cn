"""One-shot owner enrollment on macOS. Secrets enter only via hidden stdin."""
import asyncio
import base64
import json
import logging
import os
from pathlib import Path
import re
import sys
import time
from urllib.parse import urlsplit

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from mi_fitness_mcp.auth.qr_login import client_options, fetch_ticket, poll_result, QRLoginError
from mi_fitness_mcp.auth.terminal_qr import _render
from mi_fitness_mcp.adapters.mi_fitness_cloud import MiFitnessCloudAdapter
from mi_fitness_mcp.security import build_async_http_client

logging.disable(logging.CRITICAL)
ROOT = Path(__file__).resolve().parent.parent


async def scan():
    async with build_async_http_client(**client_options(os.urandom(12).hex())) as client:
        ticket = await fetch_ticket(client, "cn", allow_unconfirmed_region=True)
        _render(ticket.png)  # Upstream format check only. Never print the image.
        process = await asyncio.create_subprocess_exec(
            str(ROOT / ".venv/mi-scan"), stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        try:
            process.stdin.write(ticket.png)
            await process.stdin.drain()
            process.stdin.close()
            print("scan-cn" if ticket.region_verified else "scan-unconfirmed", flush=True)
            deadline = min(ticket.expires_at, time.monotonic() + 150)
            for _ in range(30):
                if process.returncode is not None or time.monotonic() >= deadline:
                    break
                try:
                    response = await client.get(ticket.poll_url, timeout=15)
                except httpx.ReadTimeout:
                    continue
                if process.returncode is not None or time.monotonic() >= deadline:
                    break
                result = poll_result(response)
                if result:
                    return result
                await asyncio.sleep(1)
            raise TimeoutError()
        finally:
            if process.returncode is None:
                process.terminate()
            await process.wait()


async def main():
    config = json.loads(sys.stdin.readline())
    site = config["site"]
    u = urlsplit(site)
    if not re.fullmatch(r"https://[a-z0-9.-]+\.chatgpt\.site", site) or not u.hostname:
        raise ValueError()
    try:
        uid, token = await scan()
    except QRLoginError as exc:
        print("ticket-stopped", exc.status_code)
        return
    print("scan-confirmed", flush=True)
    adapter = MiFitnessCloudAdapter(uid, token, region="cn")
    adapter.request_retries = 1
    adapter.max_pages = 10
    try:
        if not await adapter.connect() or not await adapter.health_check(force=True):
            print("local-check-failed")
            return
        print("local-cn-verified", flush=True)
        body = json.dumps(dict(uid=uid, token=adapter.pass_token, at=int(time.time()*1000))).encode()
        iv = os.urandom(12)
        envelope = iv + AESGCM(base64.b64decode(config["key"])).encrypt(iv, body, b"enroll-v1")
    finally:
        await adapter.close()
    async with httpx.AsyncClient(follow_redirects=False, timeout=40) as client:
        r = await client.post(site + "/enroll", content=envelope, headers={
            "OAI-Sites-Authorization": "Bearer " + config["access"],
            "X-Probe": "1", "Content-Type": "application/octet-stream"})
        if r.status_code != 200:
            print("gateway", r.status_code)
            return
        state = r.json().get("state")
        allowed = {"saved","occupied","size","expired","login-rejected","login-format",
                   "identity","session","redirect","conflict","envelope-failed",
                   "exchange-failed","save-failed","vault-failed","secret"}
        print(state if state in allowed or re.fullmatch(r"(login|session)-http-\d{3}",str(state)) else "failed")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except TimeoutError:
        print("expired-or-cancelled")
    except Exception:
        print("stopped")
