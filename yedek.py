"""
Yedeğin görünen yüzü: eski sürümleri listeler, bir kaydı eski hâline döndürür, kasanın zip kopyasını çıkarır.
Yedeği alan kod vault_engine.git_backup'tadır.
"""

from __future__ import annotations

import os
import re
import subprocess
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Any

import vault_engine as ve
from vault_store import atomic_write, read_text, split_document

AGENTS_PATH = "99_Sistem/AGENTS.md"
KINDS = {"10_Projeler": "proje", "20_Tecrubeler": "tecrube", "00_Inbox": "hizli-not"}
CHANGES = {"A": "eklendi", "D": "silindi"}
COPY_FILE = ve.STATE_DIR / "son-kopya"
_VERSION_RE = re.compile(r"[0-9a-f]{7,40}\^?")


def _kind(path: str) -> str | None:
    """Yalnızca uygulamadaki kayıtlar; günlük, içindekiler ve çöp kutusu listelenmez."""
    if path == AGENTS_PATH:
        return "kurallar"
    parts = Path(path).parts
    if len(parts) < 2 or ".." in parts or not path.endswith(".md"):
        return None
    return KINDS.get(parts[0])


@lru_cache(maxsize=512)
def _content(version: str, path: str) -> str:
    res = ve._git(ve.VAULT_DIR, "show", f"{version}:{path}")
    if res.returncode != 0:
        raise ve.NotFoundError("Bu sürüm yedekte bulunamadı.")
    return res.stdout


def _title(path: str, text: str) -> str:
    if path == AGENTS_PATH:
        return "Ortak kurallar"
    fm, body = split_document(text)
    first = next((x.strip("#*- ").strip() for x in body.splitlines() if x.strip("#*- ").strip()), "")
    return str(fm.get("title") or (first[:80] if path.startswith("00_Inbox") else "") or Path(path).stem)


def history(limit: int = 30) -> list[dict[str, Any]]:
    if ve._backup_mode() != "otomatik":
        return []
    res = ve._git(ve.VAULT_DIR, "log", "-300", "-z", "--name-status", "--no-renames", "--format=%x01%h%x02%cd",
                  "--date=format:%Y-%m-%d %H:%M")
    versions: list[dict[str, Any]] = []
    tokens = iter(res.stdout.split("\0"))
    for token in tokens:
        token = token.lstrip("\n")
        if token.startswith("\x01"):
            if len(versions) >= limit and versions[-1]["records"]:
                break
            if versions and not versions[-1]["records"]:
                versions.pop()  # yalnız günlük değişmiş
            commit, at = token[1:].split("\x02")
            versions.append({"id": commit, "at": at, "records": []})
        elif token:
            path = next(tokens, "")
            kind = _kind(path)
            if not kind:
                continue
            # Silinen kaydın işe yarayan hâli, silinmeden önceki hâlidir
            version = versions[-1]["id"] + ("^" if token == "D" else "")
            try:
                title = _title(path, _content(version, path))
            except ve.NotFoundError:
                continue
            versions[-1]["records"].append({"version": version, "path": path, "kind": kind, "title": title,
                                            "change": CHANGES.get(token, "değişti")})
    return [v for v in versions if v["records"]]


def _checked(version: Any, path: Any) -> tuple[str, str, Path]:
    version, path = str(version or ""), str(path or "")
    if not _VERSION_RE.fullmatch(version) or not _kind(path) or ve._backup_mode() != "otomatik":
        raise ve.NotFoundError("Bu sürüm yedekte bulunamadı.")
    target = ve.VAULT_DIR / path
    if not target.resolve().is_relative_to(ve.VAULT_DIR):
        raise ve.NotFoundError("Bu sürüm yedekte bulunamadı.")
    return version, path, target


def old_version(version: Any, path: Any) -> dict[str, Any]:
    version, path, target = _checked(version, path)
    text = _content(version, path)
    fm, body = split_document(text)
    current = read_text(target)[0] if target.exists() else None
    return {"title": _title(path, text), "body": body, "where_i_left": str(fm.get("where_i_left") or ""),
            "next_step": str(fm.get("next_step") or ""), "exists": current is not None, "same": current == text}


@ve.locked
def restore_version(version: Any, path: Any) -> dict[str, Any]:
    version, path, target = _checked(version, path)
    text = _content(version, path)
    # Şimdiki hâl de yedekte dursun ki bu işlem de geri alınabilsin
    if not ve.git_backup("Eski sürüme dönmeden önce")["ok"]:
        raise ValueError("Şimdiki hâlin yedeği alınamadı, bu yüzden eski sürüme dönülmedi.")
    before = ve._git(ve.VAULT_DIR, "rev-parse", "--short", "HEAD").stdout.strip()
    existed = target.exists()
    atomic_write(target, text)
    title = _title(path, text)
    ve.append_log("Ben", f"*{title}* eski bir sürümüne döndürüldü.")
    ve.rebuild_index()
    return {"ok": True, "title": title, "undo": before if existed else None}


def trash_preview(trash_id: str) -> dict[str, Any]:
    item = next((x for x in ve.list_trash() if x["id"] == trash_id), None)
    if item is None:
        raise ve.NotFoundError("Bu kayıt çöp kutusunda yok.")
    if item["kind"] == "gorev":
        task = next(t for t in ve._load_trashed_tasks() if f"gorev:{t['id']}" == trash_id)
        return {**item, "body": "", "project": task.get("project", ""), "due": task.get("due", "")}
    fm, body = split_document(read_text(ve.TRASH_DIR / trash_id)[0])
    return {**item, "body": body, "where_i_left": str(fm.get("where_i_left") or ""), "next_step": str(fm.get("next_step") or "")}


def _copy_folder() -> Path:
    try:
        found = subprocess.run(["xdg-user-dir", "DOWNLOAD"], capture_output=True, text=True, timeout=5,
                               stdin=subprocess.DEVNULL).stdout.strip()
        if found and Path(found).is_dir():
            return Path(found)
    except (OSError, subprocess.SubprocessError):
        pass
    return Path.home()


@ve.locked
def export_copy() -> dict[str, Any]:
    """Kasanın tamamını (çöp kutusu dahil, sürüm geçmişi hariç) tek zip dosyası olarak İndirilenler'e koyar."""
    folder, stem = _copy_folder(), f"mim-{ve.now_str().replace(' ', '-').replace(':', '')}"
    target, n = folder / f"{stem}.zip", 2
    while target.exists():
        target, n = folder / f"{stem}-{n}.zip", n + 1
    tmp, count = target.with_suffix(".zip.yarim"), 0
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, strict_timestamps=False) as out:
            for root, dirs, files in os.walk(ve.VAULT_DIR):
                dirs[:] = sorted(d for d in dirs if d not in (".git", ".beyin"))
                for name in sorted(files):
                    file = Path(root) / name
                    if name.startswith(".tmp-") or not file.is_file() or file.is_relative_to(folder) and file.suffix in (".zip", ".yarim"):
                        continue
                    out.write(file, file.relative_to(ve.VAULT_DIR))
                    count += 1
        os.chmod(tmp, 0o600)
        with zipfile.ZipFile(tmp) as check:
            if check.testzip() is not None:
                raise ValueError("Kopya doğrulanamadı.")
        os.replace(tmp, target)
    except OSError as exc:
        raise ValueError(f"Kopya yazılamadı: {exc.strerror or exc}") from None
    finally:
        tmp.unlink(missing_ok=True)
    atomic_write(COPY_FILE, f"{ve.now_str()}\n{target}")
    return {"ok": True, "path": str(target), "count": count}


def status() -> dict[str, Any]:
    copied = read_text(COPY_FILE)[0] if COPY_FILE.exists() else ""
    at, _, path = copied.partition("\n")
    return {**ve.backup_status(), "copied": at.strip(), "copy_path": path.strip()}
