#!/usr/bin/python3
"""
Mim masaüstü penceresi (GTK 4 + WebKitGTK).
Doğrudan değil, baslat.sh üzerinden açılır; sunucuyu o hazırlar.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit  # noqa: E402

BASE_DIR = Path(__file__).resolve().parent
APP_ID = "local.ai_ikinci_beyin"
APP_NAME = "Mim"
DATA_DIR = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "ai-ikinci-beyin"
CACHE_DIR = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "ai-ikinci-beyin"
WINDOW_FILE = DATA_DIR / "pencere.json"
FRAME = "#131311"  # styles.css içindeki --frame; sayfa gelene kadar beyaz parlamasın


def is_external(uri: str, base: str) -> bool:
    """Uygulamanın kendi adresi dışındaki her şey dışarıdır."""
    a, b = urlparse(uri), urlparse(base)
    return uri != "about:blank" and (a.scheme, a.netloc) != (b.scheme, b.netloc)


def can_open_outside(uri: str) -> bool:
    return urlparse(uri).scheme in {"http", "https", "mailto"}


def read_window() -> dict:
    try:
        saved = json.loads(WINDOW_FILE.read_text())
        return {"w": max(420, int(saved["w"])), "h": max(400, int(saved["h"])), "max": bool(saved["max"])}
    except (OSError, ValueError, KeyError, TypeError):
        return {"w": 1320, "h": 860, "max": False}


class BrainApp(Gtk.Application):
    def __init__(self, port: int, owns_server: bool, address: str = "") -> None:
        # Ayrı porttaki deneme kopyası asıl uygulamanın penceresine karışmaz
        super().__init__(application_id=APP_ID if port == 8765 else f"{APP_ID}.p{port}")
        self.port = port
        self.url = f"{(address or f'http://127.0.0.1:{port}').rstrip('/')}/"
        self.owns_server = owns_server
        self.window: Gtk.ApplicationWindow | None = None
        self.view: WebKit.WebView | None = None
        self.closing = False
        self.reopen = False

    # -- açılış -------------------------------------------------------------- #
    def do_startup(self) -> None:
        Gtk.Application.do_startup(self)
        Gtk.Settings.get_default().set_property("gtk-application-prefer-dark-theme", True)
        for name, keys, run in (
            ("yenile", ["F5", "<Ctrl>r"], lambda: self.load()),
            ("kapat", ["<Ctrl>q", "<Ctrl>w"], lambda: self.window.close()),
            ("tam-ekran", ["F11"], self.toggle_fullscreen),
            ("buyut", ["<Ctrl>plus", "<Ctrl>equal", "<Ctrl>KP_Add"], lambda: self.zoom(1.1)),
            ("kucult", ["<Ctrl>minus", "<Ctrl>KP_Subtract"], lambda: self.zoom(1 / 1.1)),
            ("normal", ["<Ctrl>0", "<Ctrl>KP_0"], lambda: self.zoom(0)),
        ):
            action = Gio.SimpleAction.new(name, None)
            action.connect("activate", lambda *_, run=run: run())
            self.add_action(action)
            self.set_accels_for_action(f"app.{name}", keys)

    def do_activate(self) -> None:
        if self.closing:  # kapanırken yeniden tıklandı: kapanış bitince tekrar açılır
            self.reopen = True
            return
        if self.window is None:
            self.build()
        self.window.present()

    def build(self) -> None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        session = WebKit.NetworkSession.new(str(DATA_DIR / "web"), str(CACHE_DIR / "web"))
        self.view = WebKit.WebView(network_session=session)
        frame = Gdk.RGBA()
        frame.parse(FRAME)
        self.view.set_background_color(frame)
        self.view.get_settings().set_javascript_can_access_clipboard(True)
        self.view.connect("decide-policy", self.on_policy)
        self.view.connect("context-menu", self.on_context_menu)
        self.view.connect("load-failed", self.on_load_failed)
        self.view.connect("web-process-terminated", lambda *_: self.load())
        self.view.connect("notify::title", lambda *_: self.window.set_title(self.view.get_title() or APP_NAME))
        self.view.connect("close", self.on_page_closed)

        size = read_window()
        self.window = Gtk.ApplicationWindow(application=self, title=APP_NAME, default_width=size["w"], default_height=size["h"])
        self.window.set_size_request(420, 400)
        self.window.set_child(self.view)
        self.window.connect("close-request", self.on_close_request)
        if size["max"]:
            self.window.maximize()
        self.load()
        self.view.grab_focus()

    def load(self) -> None:
        current = self.view.get_uri() or ""
        if current.startswith(self.url) and not self.view.is_loading():
            self.view.reload()
        else:
            self.view.load_uri(self.url)

    def zoom(self, factor: float) -> None:
        self.view.set_zoom_level(max(0.6, min(2.0, self.view.get_zoom_level() * factor)) if factor else 1.0)

    def toggle_fullscreen(self) -> None:
        self.window.unfullscreen() if self.window.is_fullscreen() else self.window.fullscreen()

    # -- sayfa olayları ------------------------------------------------------ #
    def on_policy(self, _view, decision, kind) -> bool:
        if kind == WebKit.PolicyDecisionType.RESPONSE:
            return False
        uri = decision.get_navigation_action().get_request().get_uri()
        new_window = kind == WebKit.PolicyDecisionType.NEW_WINDOW_ACTION
        if not new_window and not is_external(uri, self.url):
            return False
        decision.ignore()
        if can_open_outside(uri):
            self.open_outside(uri)
        return True

    def open_outside(self, uri: str) -> None:
        """Bağlantılar varsayılan tarayıcıda açılır, uygulama kendi sayfasında kalır."""
        Gtk.UriLauncher.new(uri).launch(self.window, None, None)

    def on_context_menu(self, _view, _menu, hit) -> bool:
        # Boş yerde "Geri / Yeniden yükle" gibi tarayıcı menüsü çıkmasın
        return not (hit.context_is_editable() or hit.context_is_selection() or hit.context_is_link())

    def on_load_failed(self, view, _event, uri, error) -> bool:
        if error.matches(WebKit.NetworkError.quark(), WebKit.NetworkError.CANCELLED):
            return False
        view.load_alternate_html(
            f"<html lang=tr><body style='background:{FRAME};color:#dad9d7;font:16px sans-serif;display:grid;place-content:center;"
            "height:95vh;text-align:center'><h2>Sunucuya ulaşılamadı</h2>"
            "<p>Pencereyi kapatıp uygulamayı yeniden aç. Kayıtların yerinde duruyor.</p>"
            "<p lang=en>Can't reach the server. Close this window and start Mim again. Your records are safe.</p></body></html>", uri, None)
        return True

    # -- kapanış ------------------------------------------------------------- #
    def on_close_request(self, _window) -> bool:
        if self.view.get_is_web_process_responsive():
            self.view.try_close()  # kaydedilmemiş yazı varsa sayfa önce sorar
        else:
            self.on_page_closed()
        return True

    def on_page_closed(self, *_: object) -> None:
        if self.closing:
            return
        self.closing = True
        width, height = self.window.get_default_size()
        try:
            WINDOW_FILE.write_text(json.dumps({"w": width, "h": height, "max": self.window.is_maximized()}))
        except OSError:
            pass
        self.window.set_visible(False)
        if not self.owns_server:
            self.quit()
            return
        # Sunucu kapanırken kasanın yedeğini alır; bitmesi beklenir
        stop = Gio.Subprocess.new([str(BASE_DIR / "baslat.sh"), "--durdur"], Gio.SubprocessFlags.STDOUT_SILENCE)
        stop.wait_async(None, lambda *_: self.quit())


def main() -> int:
    parser = argparse.ArgumentParser(description="Mim penceresi")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--sunucu-benim", action="store_true", help="Pencere kapanınca sunucuyu da kapat")
    parser.add_argument("--adres", default="", help="Mim başka bir bilgisayardaysa onun adresi")
    args = parser.parse_args()
    os.environ["PORT"] = str(args.port)
    GLib.set_prgname(APP_ID)
    GLib.set_application_name(APP_NAME)
    app = BrainApp(args.port, args.sunucu_benim, args.adres)
    code = app.run([sys.argv[0]])
    if app.reopen:
        subprocess.Popen([str(BASE_DIR / "baslat.sh")], start_new_session=True)
    return code


if __name__ == "__main__":
    sys.exit(main())
