"""
AI araçlarının bu hafızaya bağlı olup olmadığını, araçların kendi ayar dosyalarına bakarak söyler.
Dosyalar yalnızca okunur; içerikleri arayüze gönderilmez, yalnız durum gönderilir.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import vault_engine as ve

try:
    import tomllib
except ImportError:  # Python 3.10
    tomllib = None  # type: ignore[assignment]

BASE_DIR = Path(__file__).resolve().parent
SERVER_FILE = BASE_DIR / "mcp_server.py"
SERVER_NAME = "ai-ikinci-beyin"
DEFAULT_VAULT = BASE_DIR / "vault"

# id, ayar dosyası, araç kuruluysa var olan klasör/dosya, MCP'de kendini tanıttığı ad parçaları
TOOLS: tuple[tuple[str, str, str, tuple[str, ...]], ...] = (
    ("claude-code", ".claude.json", ".claude.json", ("claude-code",)),
    ("codex", ".codex/config.toml", ".codex", ("codex",)),
    ("antigravity", ".gemini/config/mcp_config.json", ".gemini", ("antigravity", "gemini")),
    ("cursor", ".cursor/mcp.json", ".cursor", ("cursor",)),
    ("claude-desktop", ".config/Claude/claude_desktop_config.json", ".config/Claude", ("claude-ai", "claude-desktop")),
)


def _read_servers(path: Path) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".toml":
        if tomllib is None:
            raise ValueError("TOML okunamıyor")
        servers = tomllib.loads(text).get("mcp_servers")
    else:
        data = json.loads(text) if text.strip() else {}
        servers = data.get("mcpServers") if isinstance(data, dict) else None
    return servers if isinstance(servers, dict) else {}


def _entry_status(name: str, entry: Any) -> str | None:
    """Girdi bu uygulamaya ait değilse None."""
    if not isinstance(entry, dict):
        return None
    args = entry.get("args") if isinstance(entry.get("args"), list) else []
    scripts = [Path(str(a)).expanduser() for a in args if str(a).endswith("mcp_server.py")]
    ours = any(s.resolve() == SERVER_FILE for s in scripts)
    if not ours and name != SERVER_NAME:
        return None
    if not ours:
        return "eski"  # uygulama taşınmış ya da başka bir kopyayı gösteriyor
    if entry.get("disabled") is True or entry.get("enabled") is False:
        return "kapali"
    env = entry.get("env") if isinstance(entry.get("env"), dict) else {}
    vault = Path(str(env.get("IKINCI_BEYIN_VAULT") or DEFAULT_VAULT)).expanduser().resolve()
    return "bagli" if vault == ve.VAULT_DIR else "baska-kasa"


def _status(config: Path, installed: Path) -> str:
    if not config.exists():
        return "yok" if installed.exists() else "kurulu-degil"
    try:
        found = [s for s in (_entry_status(k, v) for k, v in _read_servers(config).items()) if s]
    except (OSError, ValueError):
        return "okunamadi"
    return "bagli" if "bagli" in found else found[0] if found else "yok"


def connections(center: bool = False) -> list[dict[str, str]]:
    """center: Mim ayrı bir bilgisayarda; araçların ayar dosyası görülemez, yalnız bağlanıp bağlanmadığı bilinir."""
    home, seen = Path.home(), ve.seen_clients()
    out = []
    for key, config, installed, names in TOOLS:
        used = max((at for client, at in seen.items() if any(n in client for n in names)), default="")
        if center:
            if key != "claude-desktop":  # Claude Desktop'ın ayar dosyası ağ adresi kabul etmiyor
                out.append({"id": key, "status": "bagli" if used else "yeni", "config": f"~/{config}", "last_used": used})
            continue
        status = _status(home / config, home / installed)
        if status == "bagli" and not used:
            status = "bekliyor"  # ayar doğru ama araç daha hiç bağlanmadı
        out.append({"id": key, "status": status, "config": f"~/{config}", "last_used": used})
    return out


def try_server() -> dict[str, Any]:
    """MCP sunucusunu bir aracın yapacağı gibi başlatıp el sıkışır."""
    requests = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "deneme", "version": "1"}}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    ]
    try:
        proc = subprocess.run([sys.executable, str(SERVER_FILE)], input="".join(json.dumps(r) + "\n" for r in requests),
                              capture_output=True, text=True, encoding="utf-8", timeout=20)
        replies = {r.get("id"): r for r in map(json.loads, proc.stdout.splitlines())}
        return {"ok": True, "tools": len(replies[2]["result"]["tools"])}
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        return {"ok": False, "tools": 0}
