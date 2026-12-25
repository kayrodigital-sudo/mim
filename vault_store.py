"""
Kasa Dosya Katmanı (Vault Store)

Dosyaya güvenli dokunmanın tek yeri burasıdır:
- süreçler arası kilit (uygulama ve birden fazla MCP sunucusu aynı anda yazabilir)
- yarım kalmayan (atomik) yazma
- Obsidian'ın yazdığı frontmatter'ı bozmadan okuma / güncelleme
"""

from __future__ import annotations

import os
import re
import tempfile
import threading
import unicodedata
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

try:
    import fcntl
except ImportError:  # Windows: yalnızca süreç içi kilit kullanılabilir
    fcntl = None  # type: ignore[assignment]


# --------------------------------------------------------------------------- #
# Kilit
# --------------------------------------------------------------------------- #
class VaultLock:
    """Aynı süreçteki iş parçacıklarını ve farklı süreçleri sıraya sokan, iç içe alınabilir kilit."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._thread_lock = threading.RLock()
        self._depth = 0
        self._fd: int | None = None

    @contextmanager
    def hold(self) -> Iterator[None]:
        with self._thread_lock:
            if self._depth == 0 and fcntl is not None:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                fd = os.open(self.path, os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX)
                except BaseException:
                    os.close(fd)
                    raise
                self._fd = fd
            self._depth += 1
            try:
                yield
            finally:
                self._depth -= 1
                if self._depth == 0 and self._fd is not None:
                    fd, self._fd = self._fd, None
                    os.close(fd)  # kapanınca kilit de bırakılır


# --------------------------------------------------------------------------- #
# Okuma / yazma
# --------------------------------------------------------------------------- #
def atomic_write(path: Path, text: str) -> None:
    """Önce geçici dosyaya yazar, sonra tek hamlede yerine koyar; elektrik kesilse de yarım dosya kalmaz."""
    target = path.resolve() if path.is_symlink() else path
    target.parent.mkdir(parents=True, exist_ok=True)
    mode = target.stat().st_mode & 0o777 if target.exists() else 0o644
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=target.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, target)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        raise


def read_text(path: Path) -> tuple[str, bool]:
    """(metin, utf8_miydi) döner. UTF-8 değilse eski Windows Türkçe kodlamasıyla okur."""
    raw = path.read_bytes()
    try:
        text, clean = raw.decode("utf-8-sig"), True
    except UnicodeDecodeError:
        text, clean = raw.decode("cp1254", errors="replace"), False
    return text.replace("\r\n", "\n").replace("\r", "\n"), clean


# --------------------------------------------------------------------------- #
# Metin yardımcıları
# --------------------------------------------------------------------------- #
def fold(text: Any) -> str:
    """Arama ve karşılaştırma için sadeleştirir: 'İkinci' == 'ikinci', 'ÇÖZÜM' == 'cozum'."""
    decomposed = unicodedata.normalize("NFKD", str(text or "")).replace("ı", "i")
    return "".join(c for c in decomposed if not unicodedata.combining(c)).lower()


# --------------------------------------------------------------------------- #
# Frontmatter
# --------------------------------------------------------------------------- #
_KEY_RE = re.compile(r"^([^\s#:\-][^:]*?)\s*:(?:\s+(.*)|\s*)$")


def _unquote(val: str) -> str:
    val = val.strip()
    if len(val) >= 2 and val[0] == val[-1] == '"':
        return re.sub(r'\\(["\\])', r"\1", val[1:-1])
    if len(val) >= 2 and val[0] == val[-1] == "'":
        return val[1:-1].replace("''", "'")
    return val


def _quote(val: str) -> str:
    return '"' + val.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _split_inline_list(inner: str) -> list[str]:
    """`a, "b, c", d` → ['a', 'b, c', 'd']"""
    parts: list[str] = []
    buf, quote, prev = "", "", ""
    for ch in inner:
        if quote:
            buf += ch
            if ch == quote and prev != "\\":
                quote = ""
        elif ch in "\"'" and not buf.strip():
            quote = ch
            buf += ch
        elif ch == ",":
            parts.append(buf)
            buf = ""
        else:
            buf += ch
        prev = ch
    parts.append(buf)
    return [p for p in (_unquote(x) for x in parts) if p]


class Frontmatter:
    """
    Üst bilgiyi alan alan, ham satırlarıyla birlikte tutar. Değeri değişmeyen
    ya da uygulamanın tanımadığı alanlar (aliases, cssclasses…) birebir geri yazılır.
    """

    def __init__(self) -> None:
        self._blocks: list[tuple[str | None, list[str]]] = []
        self.values: dict[str, Any] = {}

    @classmethod
    def parse(cls, block: str) -> "Frontmatter":
        fm = cls()
        for line in block.split("\n"):
            m = _KEY_RE.match(line)
            if m:
                fm._blocks.append((m.group(1).strip().strip("\"'"), [line]))
            elif fm._blocks:
                fm._blocks[-1][1].append(line)
            elif line.strip():
                fm._blocks.append((None, [line]))
        for key, lines in fm._blocks:
            if key is not None:
                fm.values[key] = cls._parse_value(lines)
        return fm

    @staticmethod
    def _parse_value(lines: list[str]) -> Any:
        m = _KEY_RE.match(lines[0])
        head = ((m.group(2) if m else "") or "").strip()
        rest = lines[1:]
        if re.fullmatch(r"[|>][+-]?\d*", head):
            sep = "\n" if head[0] == "|" else " "
            return sep.join(ln.strip() for ln in rest).strip()
        if head.startswith("[") and head.endswith("]"):
            return _split_inline_list(head[1:-1])
        items = [ln.strip()[1:].strip() for ln in rest if re.match(r"^\s*-(\s|$)", ln)]
        if not head and items:
            return [x for x in (_unquote(i) for i in items) if x]
        return _unquote(head)

    def get(self, key: str, default: Any = "") -> Any:
        val = self.values.get(key)
        return default if val in (None, "", []) else val

    def set(self, key: str, value: Any) -> None:
        if key in self.values and self.values[key] == value:
            return
        if key in self.values and not isinstance(value, list) and str(self.values[key]) == str(value):
            return
        if isinstance(value, list):
            lines = [f"{key}:"] + [f"  - {_quote(str(v))}" for v in value] if value else [f"{key}: []"]
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            lines = [f"{key}: {value}"]
        else:
            flat = re.sub(r"\s*\n\s*", " ", str(value if value is not None else "")).strip()
            lines = [f"{key}: {_quote(flat)}"]
        self.values[key] = value
        for i, (existing, _) in enumerate(self._blocks):
            if existing == key:
                self._blocks[i] = (key, lines)
                return
        self._blocks.append((key, lines))

    def dump(self) -> str:
        return "\n".join(ln for _, lines in self._blocks for ln in lines)


def split_document(raw: str) -> tuple[Frontmatter, str]:
    if raw.startswith("---\n"):
        m = re.compile(r"^---[ \t]*$", re.M).search(raw, 4)
        if m:
            block = raw[4:m.start()].rstrip("\n")
            first = next((ln for ln in block.split("\n") if ln.strip()), "")
            # '---' ile başlayan ama üst bilgi olmayan (yatay çizgi) notları gövde say
            if not first or _KEY_RE.match(first) or first.lstrip().startswith("#"):
                return Frontmatter.parse(block), raw[m.end():].strip("\n")
    return Frontmatter(), raw.strip("\n")


def join_document(fm: Frontmatter, body: str) -> str:
    return f"---\n{fm.dump()}\n---\n\n{(body or '').strip(chr(10))}\n"
