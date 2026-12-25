"""
Mim'i kullanıcının Tailscale ağındaki diğer cihazlara açar.
Yalnızca bu bilgisayarın Tailscale adresi dinlenir; ev ağından ya da internetten gelen istek kabul edilmez.
"""

from __future__ import annotations

import ipaddress
import json
import subprocess
import sys
import threading
from http.server import ThreadingHTTPServer
from typing import Any

RETRY = 15  # saniye; açılışta Tailscale, Mim'den sonra hazır olabilir
NETWORKS = (ipaddress.ip_network("100.64.0.0/10"), ipaddress.ip_network("fd7a:115c:a1e0::/48"))


def is_tailnet(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return any(ip.version == net.version and ip in net for net in NETWORKS)


def this_machine() -> tuple[str, list[str]] | None:
    """(Tailscale adresi, bu bilgisayarın ağdaki adları); Tailscale kapalıysa None."""
    try:
        out = subprocess.run(["tailscale", "status", "--json", "--peers=false"], capture_output=True, text=True,
                             timeout=10, stdin=subprocess.DEVNULL)
        data = json.loads(out.stdout)
        ip = next(a for a in data["Self"]["TailscaleIPs"] if "." in a and is_tailnet(a))
        name = str(data["Self"].get("DNSName") or "").rstrip(".").lower()
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, StopIteration):
        return None
    if data.get("BackendState") != "Running":
        return None
    return ip, [ip, *([name, name.split(".")[0]] if name else [])]


def serve(base_handler: Any, port: int, stop: threading.Event) -> None:
    """Tailscale hazır olunca dinlemeye başlar, adres değişirse yenisine geçer."""
    server: ThreadingHTTPServer | None = None
    current = None
    while True:
        found = this_machine()
        if found != current and (found or current):
            if server:
                server.shutdown()
                server.server_close()
                server = None
            current = None
            if found:
                ip, names = found
                handler = type("RemoteHandler", (base_handler,), {
                    "remote": True, "allowed_hosts": frozenset(f"{n}:{port}" for n in names)})
                try:
                    server = ThreadingHTTPServer((ip, port), handler)
                    server.daemon_threads = True
                    threading.Thread(target=server.serve_forever, daemon=True).start()
                    current = found
                    print(f"Tailscale ağına açık: http://{names[-1]}:{port}", flush=True)
                except OSError as exc:
                    print(f"Tailscale adresi dinlenemedi: {exc}", file=sys.stderr, flush=True)
        if stop.wait(RETRY):
            break
    if server:
        server.shutdown()
        server.server_close()
