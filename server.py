#!/usr/bin/env python3
"""
Mim — Yerel Uygulama Sunucusu
Sıfır harici bağımlılık ile (Python 3.10+ stdlib) çalışır.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import signal
import subprocess
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import ag
import baglanti
import mcp_server
import vault_engine as ve
import yedek

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
MAX_BODY = 5 * 1024 * 1024
BACKUP_EVERY = 300  # saniye

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
        "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


# Oturumdan önce açılan servis masaüstünü tanımaz; dosya yöneticisini oturumun kendisine açtır
_DESKTOP = ["systemd-run", "--user", "--collect", "--quiet"] if os.environ.get("MIM_SERVIS") else []


class RequestError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class BrainRequestHandler(BaseHTTPRequestHandler):
    server_version = "Mim"
    sys_version = ""
    allowed_hosts: frozenset[str] = frozenset()
    center = False  # Mim'in tek yeri burası; AI araçları da ağdan /mcp adresine bağlanır
    remote = False  # Tailscale ağındaki başka bir cihaz için açılan kapı (ag.py)

    def log_message(self, fmt: str, *args: object) -> None:
        pass  # Temiz konsol çıktısı; gerçek hatalar _dispatch içinde yazılır

    # -- yanıt yardımcıları -------------------------------------------------- #
    def _send(self, raw: bytes, content_type: str, status: int = 200, cache: str = "no-store",
              extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", cache)
        for key, val in {**SECURITY_HEADERS, **(extra or {})}.items():
            self.send_header(key, val)
        self.end_headers()
        self.wfile.write(raw)

    def _send_json(self, payload: object, status: int = 200) -> None:
        self._send(json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", status)

    # -- istek denetimi ------------------------------------------------------ #
    def _guard(self) -> None:
        """
        Sunucu yalnızca kendi arayüzüne hizmet eder. Tarayıcıda açık başka bir site,
        yerel adrese istek atarak hafızaya yazamaz veya onu okuyamaz.
        """
        if self.remote and not ag.is_tailnet(self.client_address[0]):
            raise RequestError(403, "Bu adresten erişime izin yok.")
        host = (self.headers.get("Host") or "").lower()
        if host not in self.allowed_hosts:
            raise RequestError(403, "Bu adresten erişime izin yok.")
        origin = self.headers.get("Origin")
        if origin is not None and origin.lower() != f"http://{host}":
            raise RequestError(403, "Başka bir siteden gelen istek reddedildi.")
        same_site = (self.headers.get("Sec-Fetch-Site") or "same-origin") in ("same-origin", "none")
        if not same_site and self.path.startswith("/api/"):  # sayfanın kendisine bağlantı verilebilir
            raise RequestError(403, "Başka bir siteden gelen istek reddedildi.")

    def _read_body(self) -> bytes:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise RequestError(400, "Geçersiz Content-Length.") from None
        if length < 0:
            raise RequestError(400, "Geçersiz Content-Length.")
        if length > MAX_BODY:
            self.close_connection = True
            raise RequestError(413, "İçerik çok büyük (en fazla 5 MB).")
        # Türü zorunlu tutmak, başka sitelerin 'basit istek' ile yazmasını da engeller
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            raise RequestError(415, "İstek application/json türünde olmalı.")
        return self.rfile.read(length)

    def _read_json(self) -> dict[str, Any]:
        raw = self._read_body()
        try:
            data = json.loads(raw.decode("utf-8")) if raw else {}
        except ValueError:
            raise RequestError(400, "Geçersiz JSON.") from None
        if not isinstance(data, dict):
            raise RequestError(400, "İstek gövdesi bir JSON nesnesi olmalı.")
        return data

    def _mcp(self, method: str) -> None:
        """MCP'nin ağ üzerinden hâli (Streamable HTTP): her istek tek JSON yanıt alır."""
        if method != "POST":
            self._send(b"", "application/json", 405, extra={"Allow": "POST"})
            return
        if self.headers.get("Origin") is not None:  # AI araçları göndermez; gönderen bir web sayfasıdır
            raise RequestError(403, "Başka bir siteden gelen istek reddedildi.")
        reply, session = mcp_server.handle_http(self._read_body(), self.headers.get("Mcp-Session-Id") or "")
        raw = b"" if reply is None else json.dumps(reply, ensure_ascii=False).encode("utf-8", "replace")
        self._send(raw, "application/json", 202 if reply is None else 200, extra={"Mcp-Session-Id": session})

    # -- yönlendirme --------------------------------------------------------- #
    def _dispatch(self, method: str) -> None:
        try:
            self._guard()
            parsed = urlparse(self.path)
            if parsed.path == "/mcp" and self.center:
                self._mcp(method)
            elif parsed.path.startswith("/api/"):
                parts = [unquote(p) for p in parsed.path[len("/api/"):].split("/")]
                query = {k: v[0] for k, v in parse_qs(parsed.query).items()}
                body = self._read_json() if method in ("POST", "PUT") else {}
                status, payload = self._api(method, parts, query, body)
                self._send_json(payload, status)
            elif method == "GET":
                self._serve_static(unquote(parsed.path))
            else:
                raise RequestError(404, "Bilinmeyen uç nokta")
        except RequestError as exc:
            self._send_json({"error": str(exc)}, exc.status)
        except ve.ConflictError as exc:
            self._send_json({"error": str(exc), "conflicts": exc.conflicts}, 409)
        except ve.NotFoundError as exc:
            self._send_json({"error": str(exc)}, 404)
        except ValueError as exc:
            self._send_json({"error": str(exc)}, 400)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc(file=sys.stderr)
            self._send_json({"error": "Beklenmeyen sunucu hatası. Ayrıntı günlük dosyasında."}, 500)

    def _api(self, method: str, parts: list[str], query: dict[str, str], body: dict[str, Any]) -> tuple[int, Any]:
        resource, rest = parts[0], parts[1:]
        expected = body.pop("expected", None)
        if expected is not None and not isinstance(expected, dict):
            raise RequestError(400, "'expected' bir nesne olmalı.")

        match (method, resource, rest):
            case ("GET", "health", []):
                return 200, {"app": "ai-ikinci-beyin", "version": ve.VERSION, "pid": os.getpid()}
            case ("GET", "state", []):
                state = ve.get_full_state()
                if query.get("rev") == state["rev"]:
                    return 200, {"unchanged": True, "rev": state["rev"]}
                if self.center:
                    state["mcp_url"] = f"http://{self.headers.get('Host')}/mcp"
                return 200, state
            case ("GET", "search", []):
                return 200, ve.search_brain(query.get("q", ""))
            case ("GET", "trash", []):
                return 200, {"items": ve.list_trash()}
            case ("GET", "connections", []):
                return 200, {"items": baglanti.connections(self.center)}
            case ("POST", "connections", ["try"]):
                return 200, baglanti.try_server()
            case ("GET", "backup", []):
                return 200, yedek.status()
            case ("GET", "backup", ["history"]):
                return 200, {"items": yedek.history()}
            case ("GET", "backup", ["version"]):
                return 200, yedek.old_version(query.get("v"), query.get("path"))
            case ("POST", "backup", ["restore"]):
                return 200, yedek.restore_version(body.get("version"), body.get("path"))
            case ("POST", "backup", ["copy"]):
                return 201, yedek.export_copy()

            case ("POST", "projects", []):
                return 201, ve.save_project(body)
            case ("PUT", "projects", [slug]):
                return 200, ve.save_project(body, slug=slug, expected=expected)
            case ("DELETE", "projects", [slug]):
                return 200, ve.delete_project(slug)
            case ("GET", "projects", [slug, "git"]):
                return 200, {"git": ve.project_git_info(slug)}
            case ("POST", "projects", [slug, "open"]):
                if self.remote:
                    raise RequestError(403, "Klasör yalnızca Mim'in kurulu olduğu bilgisayarda açılabilir.")
                folder = ve.project_folder(slug)
                try:
                    subprocess.Popen([*_DESKTOP, "xdg-open", str(folder)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL, start_new_session=True)
                except OSError:
                    raise RequestError(500, "Dosya yöneticisi açılamadı (xdg-open yok).") from None
                return 200, {"ok": True}

            case ("POST", "memories", []):
                return 201, ve.save_memory(body)
            case ("PUT", "memories", [slug]):
                return 200, ve.save_memory(body, slug=slug, expected=expected)
            case ("DELETE", "memories", [slug]):
                return 200, ve.delete_memory(slug)

            case ("POST", "tasks", []):
                return 201, ve.save_task(body)
            case ("PUT", "tasks", [task_id]):
                return 200, ve.save_task(body, task_id=task_id, expected=expected)
            case ("DELETE", "tasks", [task_id]):
                return 200, ve.delete_task(task_id)

            case ("POST", "inbox", []):
                return 201, ve.add_inbox(body.get("text", ""))
            case ("DELETE", "inbox", [slug]):
                return 200, ve.delete_inbox(slug)

            case ("POST", "trash", ["restore"]):
                return 200, ve.restore_trash(str(body.get("id", "")))
            case ("GET", "trash", ["item"]):
                return 200, yedek.trash_preview(query.get("id", ""))
            case ("POST", "trash", ["delete"]):
                return 200, ve.delete_from_trash(str(body.get("id", "")))
            case ("DELETE", "trash", []):
                return 200, ve.empty_trash()

            case ("PUT", "agents-md", []):
                ve.save_agents_md(body.get("content"), expected=(expected or {}).get("content"))
                return 200, {"ok": True}
            case ("POST", "backup", []):
                return 200, {**ve.git_backup("Elle yedek"), "status": yedek.status()}
        raise RequestError(404, "Bilinmeyen uç nokta")

    def _serve_static(self, rel_path: str) -> None:
        root = STATIC_DIR.resolve()
        target = (root / (rel_path.lstrip("/") or "index.html")).resolve()
        if "\0" in rel_path or not target.is_relative_to(root) or not target.is_file():
            raise RequestError(404, "Dosya bulunamadı")
        mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if mime.startswith("text/") or mime.endswith(("javascript", "json", "xml")):
            mime += "; charset=utf-8"
        self._send(target.read_bytes(), mime, cache="no-cache")

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_PUT(self) -> None:
        self._dispatch("PUT")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")


def make_server(host: str, port: int) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((host, port), BrainRequestHandler)
    server.daemon_threads = True
    actual = server.server_address[1]
    names = {"127.0.0.1", "localhost", host}
    BrainRequestHandler.allowed_hosts = frozenset(f"{n}:{actual}".lower() for n in names)
    return server


def _backup_loop(stop: threading.Event) -> None:
    while not stop.wait(BACKUP_EVERY):
        ve.git_backup()


def main() -> None:
    parser = argparse.ArgumentParser(description="Mim sunucusu")
    parser.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1", "localhost"],
                        help="Uygulamada parola olmadığı için yalnızca bu bilgisayardan erişilir")
    parser.add_argument("--ag", action="store_true", help="Tailscale ağındaki kendi cihazlarına da aç")
    parser.add_argument("--merkez", action="store_true", help="Diğer bilgisayarlardaki AI araçları bu Mim'i kullansın (--ag ile)")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    # Port doluysa kasaya dokunmadan çık
    server = make_server(args.host, args.port)
    ve.init_vault()
    BrainRequestHandler.center = args.merkez
    stop = threading.Event()
    threading.Thread(target=_backup_loop, args=(stop,), daemon=True).start()
    if args.ag:
        threading.Thread(target=ag.serve, args=(BrainRequestHandler, args.port, stop), daemon=True).start()

    def _terminate(*_: object) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, _terminate)
    print(f"Mim çalışıyor: http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        server.server_close()
        ve.git_backup("Kapanış yedeği")


if __name__ == "__main__":
    main()
