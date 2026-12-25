"""
Çalıştırma: python3 -m unittest discover tests
Testler geçici bir kasada çalışır, gerçek vault/ klasörüne dokunmaz.
"""

import contextlib
import http.client
import io
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
_TMP = tempfile.mkdtemp(prefix="beyin-test-")
os.environ["IKINCI_BEYIN_VAULT"] = _TMP
sys.path.insert(0, str(ROOT))

import ag  # noqa: E402
import baglanti  # noqa: E402
import mcp_server as mcp  # noqa: E402
import server  # noqa: E402
import vault_engine as ve  # noqa: E402
import yedek  # noqa: E402
from vault_store import fold  # noqa: E402

assert str(ve.VAULT_DIR) == str(Path(_TMP).resolve()), "Testler gerçek kasada çalışmamalı"


def tearDownModule():
    shutil.rmtree(_TMP, ignore_errors=True)


class VaultCase(unittest.TestCase):
    def setUp(self):
        for child in Path(_TMP).iterdir():
            shutil.rmtree(child) if child.is_dir() else child.unlink()
        ve.ensure_dirs()


class DataSafety(VaultCase):
    def test_parallel_processes_lose_nothing(self):
        code = ("import sys; sys.path.insert(0, sys.argv[1]); import vault_engine as ve\n"
                "for i in range(25): ve.save_task({'title': f'{sys.argv[2]}{i}'})")
        procs = [subprocess.Popen([sys.executable, "-c", code, str(ROOT), n]) for n in "ABCD"]
        self.assertEqual([p.wait() for p in procs], [0] * 4)
        self.assertEqual(len(ve.list_tasks()), 100)
        self.assertEqual(sum("yeni görev" in x for x in ve.get_logs(1000)), 100)

    def test_parallel_threads_lose_nothing(self):
        ts = [threading.Thread(target=lambda n=n: [ve.save_task({"title": f"{n}-{i}"}) for i in range(10)]) for n in range(5)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual(len(ve.list_tasks()), 50)

    def test_corrupt_tasks_file_is_recovered(self):
        ve.save_task({"title": "bir"})
        ve.save_task({"title": "iki"})
        ve.TASKS_FILE.write_text(ve.TASKS_FILE.read_text()[:-6])
        ve.save_task({"title": "üç"})
        self.assertEqual({t["title"] for t in ve.list_tasks()}, {"bir", "iki", "üç"})
        self.assertEqual(len(list(ve.SYSTEM_DIR.glob("tasks.bozuk-*.json"))), 1)

    def test_corrupt_tasks_without_backup_is_never_overwritten(self):
        ve.TASKS_FILE.write_text("[{bozuk")
        ve.TASKS_BACKUP_FILE.unlink(missing_ok=True)
        with self.assertRaises(ValueError):
            ve.save_task({"title": "x"})
        self.assertEqual(ve.TASKS_FILE.read_text(), "[{bozuk")
        ve.init_vault()  # uygulama yine de açılır
        self.assertTrue(any("bozuk" in w for w in ve.get_full_state()["warnings"]))

    def test_one_bad_file_does_not_break_everything(self):
        ve.save_memory({"title": "Sağlam", "body": "x"})
        bad = ve.MEMORIES_DIR / "eski.md"
        bad.write_bytes("Başlık ığüşöç".encode("cp1254"))
        state = ve.get_full_state()
        self.assertEqual(len(state["memories"]), 2)
        self.assertTrue(any("eski.md" in w for w in state["warnings"]))
        self.assertIn("ığüşöç", next(m for m in state["memories"] if m["slug"] == "eski")["body"])
        ve.save_memory({"title": "Yeni ad"}, slug="eski")
        self.assertIn("ığüşöç", bad.read_text(encoding="utf-8"))
        self.assertEqual(len(list(ve.TRASH_DIR.glob("*.bak"))), 1)

    def test_delete_and_restore(self):
        p = ve.save_project({"title": "Proje", "body": "önemli"})
        m = ve.save_memory({"title": "Not", "body": "x"})
        t = ve.save_task({"title": "Görev", "due": "2027-01-05"})
        n = ve.add_inbox("fikir")
        ids = [ve.delete_project(p["slug"]), ve.delete_memory(m["slug"]), ve.delete_task(t["id"]), ve.delete_inbox(n["slug"])]
        self.assertEqual((ve.list_projects(), ve.list_memories(), ve.list_tasks(), ve.list_inbox()), ([], [], [], []))
        self.assertEqual(len(ve.list_trash()), 4)
        for x in ids:
            ve.restore_trash(x["trash_id"])
        self.assertEqual(ve.list_projects()[0]["body"], "önemli")
        self.assertEqual(ve.list_tasks()[0], t)
        self.assertEqual(len(ve.list_memories()) + len(ve.list_inbox()), 2)
        self.assertEqual(ve.list_trash(), [])

    def test_restore_does_not_overwrite_and_rejects_paths(self):
        a = ve.save_project({"title": "Aynı", "body": "ilk"})
        trash = ve.delete_project(a["slug"])["trash_id"]
        ve.save_project({"title": "Aynı", "body": "ikinci"})
        ve.restore_trash(trash)
        self.assertEqual({p["body"] for p in ve.list_projects()}, {"ilk", "ikinci"})
        for bad in ("../99_Sistem/AGENTS.md", "10_Projeler/../../x.md", ""):
            with self.assertRaises(ve.NotFoundError):
                ve.restore_trash(bad)

    def test_empty_trash_keeps_foreign_files(self):
        ve.delete_task(ve.save_task({"title": "a"})["id"])
        ve.delete_project(ve.save_project({"title": "b"})["slug"])
        foreign = ve.TRASH_DIR / "obsidian-notu.md"
        foreign.write_text("Obsidian sildi")
        ve.empty_trash()
        self.assertEqual(ve.list_trash(), [])
        self.assertTrue(foreign.exists())

    @unittest.skipUnless(shutil.which("git"), "git yok")
    def test_git_backup(self):
        ve.save_project({"title": "Yedekli"})
        self.assertTrue(ve.git_backup()["changed"])
        self.assertFalse(ve.git_backup()["changed"])
        self.assertEqual(ve.backup_status()["count"], 1)
        tracked = subprocess.run(["git", "ls-files"], cwd=_TMP, capture_output=True, text=True).stdout
        self.assertIn("10_Projeler/yedekli.md", tracked)
        self.assertNotIn(".beyin", tracked)

    @unittest.skipUnless(shutil.which("git"), "git yok")
    def test_foreign_git_repo_is_left_alone(self):
        subprocess.run(["git", "init", "-q", _TMP], check=True)
        ve.save_project({"title": "x"})
        self.assertEqual(ve.git_backup()["mode"], "kullanici")
        self.assertEqual(ve.backup_status()["mode"], "kullanici")


@unittest.skipUnless(shutil.which("git"), "git yok")
class OldVersions(VaultCase):
    def test_go_back_and_forth(self) -> None:
        p = ve.save_project({"title": "Şiir Defteri", "body": "ilk hâl"})
        ve.git_backup()
        ve.save_project({"body": "bozuk hâl"}, slug=p["slug"])
        first = yedek.history()[-1]["records"][0]
        self.assertEqual((first["title"], first["change"]), ("Şiir Defteri", "eklendi"))
        old = yedek.old_version(first["version"], first["path"])
        self.assertEqual((old["body"].strip(), old["same"], old["exists"]), ("ilk hâl", False, True))
        undo = yedek.restore_version(first["version"], first["path"])["undo"]
        self.assertEqual(ve.list_projects()[0]["body"].strip(), "ilk hâl")
        yedek.restore_version(undo, first["path"])  # henüz yedeklenmemiş hâl de kaybolmamalı
        self.assertEqual(ve.list_projects()[0]["body"].strip(), "bozuk hâl")

    def test_deleted_record_comes_back(self) -> None:
        m = ve.save_memory({"title": "Silinecek", "body": "içerik"})
        ve.git_backup()
        ve.delete_from_trash(ve.delete_memory(m["slug"])["trash_id"])
        self.assertEqual((ve.list_trash(), ve.list_memories()), ([], []))
        ve.git_backup()
        gone = yedek.history()[0]["records"][0]
        self.assertEqual(gone["change"], "silindi")
        yedek.restore_version(gone["version"], gone["path"])
        self.assertEqual(ve.list_memories()[0]["body"].strip(), "içerik")

    def test_rejects_other_files(self) -> None:
        ve.save_project({"title": "a"})
        ve.git_backup()
        v = yedek.history()[0]["id"]
        for version, path in ((v, "99_Sistem/log.md"), (v, "10_Projeler/../99_Sistem/tasks.json"), (v, "10_Projeler/yok.md"),
                              ("--output=x", "10_Projeler/a.md"), ("HEAD", "10_Projeler/a.md")):
            with self.assertRaises(ve.NotFoundError):
                yedek.restore_version(version, path)

    def test_failed_backup_is_reported_and_blocks_restore(self) -> None:
        ve.save_project({"title": "a", "body": "bir"})
        ve.git_backup()
        r = yedek.history()[0]["records"][0]
        ve.save_project({"body": "iki"}, slug="a")
        lock = ve.VAULT_DIR / ".git/index.lock"
        lock.touch()
        with self.assertRaises(ValueError):
            yedek.restore_version(r["version"], r["path"])
        self.assertEqual(ve.list_projects()[0]["body"].strip(), "iki")
        self.assertTrue(yedek.status()["error"])
        lock.unlink()
        ve.git_backup()
        self.assertEqual(yedek.status()["error"], "")

    def test_copy_has_every_record(self) -> None:
        ve.save_project({"title": "a"})
        ve.delete_memory(ve.save_memory({"title": "çöpteki", "body": "x"})["slug"])
        ve.git_backup()
        with tempfile.TemporaryDirectory() as out, mock.patch.object(yedek, "_copy_folder", return_value=Path(out)):
            paths = [yedek.export_copy()["path"] for _ in range(2)]
            self.assertEqual(len(set(paths)), 2)
            names = zipfile.ZipFile(paths[0]).namelist()
            self.assertEqual(len(os.listdir(out)), 2)
        self.assertIn("10_Projeler/a.md", names)
        self.assertTrue(any(x.startswith(".trash/") for x in names))
        self.assertFalse([x for x in names if x.startswith((".git/", ".beyin/"))])


class Editing(VaultCase):
    def test_partial_update_keeps_other_fields(self):
        p = ve.save_project({"title": "Gama", "where_i_left": "önemli", "stack": "py", "body": "uzun not"})
        q = ve.save_project({"progress": 50}, slug=p["slug"])
        self.assertEqual((q["where_i_left"], q["stack"], q["body"], q["progress"]), ("önemli", "py", "uzun not", 50))

    def test_conflict_only_on_same_field(self):
        p = ve.save_project({"title": "P", "where_i_left": "eski", "next_step": "s"})
        ve.save_project({"where_i_left": "AI yazdı"}, slug=p["slug"])
        with self.assertRaises(ve.ConflictError) as cm:
            ve.save_project({"where_i_left": "ben"}, slug=p["slug"], expected={"where_i_left": "eski"})
        self.assertEqual(cm.exception.conflicts, {"where_i_left": "AI yazdı"})
        q = ve.save_project({"next_step": "yeni"}, slug=p["slug"], expected={"next_step": "s"})
        self.assertEqual((q["where_i_left"], q["next_step"]), ("AI yazdı", "yeni"))

    def test_unknown_slug_is_an_error(self):
        for fn in (ve.save_project, ve.save_memory):
            with self.assertRaises(ve.NotFoundError):
                fn({"title": "x"}, slug="yok")
        self.assertEqual(ve.list_projects() + ve.list_memories(), [])

    def test_rename_moves_links(self):
        p = ve.save_project({"title": "Alfa, Beta"})
        ve.save_memory({"title": "n", "projects": ["Alfa, Beta", "Başka"], "body": "b"})
        ve.save_task({"title": "g", "project": "Alfa, Beta"})
        ve.save_project({"title": "Delta"}, slug=p["slug"])
        self.assertEqual(ve.list_memories()[0]["projects"], ["Delta", "Başka"])
        self.assertEqual(ve.list_tasks()[0]["project"], "Delta")

    def test_legacy_comma_text_with_known_project(self):
        ve.save_project({"title": "Site, Panel"})
        (ve.MEMORIES_DIR / "e.md").write_text('---\ntitle: "e"\nprojects: "Site, Panel, Diğer"\n---\n\nx\n')
        self.assertEqual(ve.list_memories()[0]["projects"], ["Site, Panel", "Diğer"])

    def test_validation(self):
        with self.assertRaises(ValueError):
            ve.save_task({"title": "x", "status": "uydurma"})
        self.assertEqual(ve.save_task({"title": "x", "status": "bitti"})["status"], "done")
        for bad in ({"title": "x", "due": "yarın"}, {"title": ""}, {"title": ["liste"]}):
            with self.assertRaises(ValueError):
                ve.save_task(bad)
        with self.assertRaises(ValueError):
            ve.save_project({"title": "x", "progress": "çok"})
        with self.assertRaises(ValueError):
            ve.save_agents_md("  ")


class ObsidianCompat(VaultCase):
    NOTE = ('---\ntitle: Obs Notu\ntags:\n  - docker\n  - api\naliases: [x, "y, z"]\n'
            'cssclasses:\n  - genis\n# yorum\nprojects: "P1"\n---\n\n# Gövde\n\n---\nson\n')

    def test_lists_are_read_and_unknown_fields_survive(self):
        f = ve.MEMORIES_DIR / "Alt Klasör" / "Obs Notum.md"
        f.parent.mkdir()
        f.write_text(self.NOTE, encoding="utf-8")
        m = ve.list_memories()[0]
        self.assertEqual((m["slug"], m["tags"]), ("Alt Klasör/Obs Notum", ["docker", "api"]))
        ve.save_memory({"title": "Yeni Ad"}, slug=m["slug"])
        text = f.read_text(encoding="utf-8")
        for part in ("tags:\n  - docker\n  - api\n", 'aliases: [x, "y, z"]', "cssclasses:\n  - genis", "# yorum", "# Gövde\n\n---\nson"):
            self.assertIn(part, text)
        self.assertEqual(len(ve.list_memories()), 1)
        ve.save_memory({"tags": ["yeni", "a, b"]}, slug=m["slug"])
        self.assertEqual(ve.list_memories()[0]["tags"], ["yeni", "a, b"])

    def test_quotes_and_backslashes_round_trip(self):
        for value in ('C:\\yol\\"tırnak"', "son\\", "it's: # özel", "[köşeli]", "- tire", "|"):
            slug = ve.save_project({"title": "t " + value, "where_i_left": value})["slug"]
            self.assertEqual(next(p for p in ve.list_projects() if p["slug"] == slug)["where_i_left"], value)

    def test_horizontal_rule_is_not_frontmatter(self):
        (ve.MEMORIES_DIR / "h.md").write_text("---\nSadece metin\n---\nson")
        self.assertIn("Sadece metin", ve.list_memories()[0]["body"])

    def test_kanban_edits_flow_back(self):
        a = ve.save_task({"title": "Bir", "project": "P", "due": "2027-01-02"})
        b = ve.save_task({"title": "İki"})
        c = ve.save_task({"title": "Üç", "status": "done"})
        text = ve.KANBAN_MD_FILE.read_text()
        text = text.replace("- [ ] Bir", "- [x] Birinci").replace("- [x] Üç", "- [ ] Üç")
        text = text.replace("## ⚙️ Devam Ediyor\n*(Görev yok)*", "## ⚙️ Devam Ediyor\n- [ ] Obsidian'dan geldi\n\nserbest satır")
        ve.KANBAN_MD_FILE.write_text(text)
        tasks = {t["title"]: t for t in ve.list_tasks()}
        self.assertEqual(set(tasks), {"Birinci", "İki", "Üç", "Obsidian'dan geldi"})
        self.assertEqual((tasks["Birinci"]["id"], tasks["Birinci"]["status"], tasks["Birinci"]["project"], tasks["Birinci"]["due"]),
                         (a["id"], "done", "P", "2027-01-02"))
        self.assertEqual((tasks["İki"]["id"], tasks["Üç"]["id"], tasks["Üç"]["status"]), (b["id"], c["id"], "todo"))
        self.assertEqual(tasks["Obsidian'dan geldi"]["status"], "doing")
        ve.save_task({"title": "sonra"})
        self.assertIn("serbest satır", ve.KANBAN_MD_FILE.read_text())
        self.assertEqual(len(ve.list_tasks()), 5)

    def test_old_kanban_format_creates_no_duplicates(self):
        ve.TASKS_FILE.write_text(json.dumps([{"id": "t-1", "title": "Eski", "project": "P", "status": "todo", "ai_model": "Ben"}]))
        ve.KANBAN_MD_FILE.write_text("# 📋 Ortak Kanban Görev Tahtası\n\n## 📌 Yapılacak\n- [ ] Eski `[P]` — *(Ben)*\n\n"
                                     "## ⚙️ Devam Ediyor\n- *(Görev yok)*\n\n## ✅ Tamamlandı\n- *(Görev yok)*\n")
        self.assertEqual([(t["id"], t["title"], t["project"]) for t in ve.list_tasks()], [("t-1", "Eski", "P")])
        self.assertNotIn("📝 Notlar", ve.KANBAN_MD_FILE.read_text())


class Naming(VaultCase):
    def test_old_log_header_is_renewed(self) -> None:
        ve.LOG_FILE.write_text("# 📜 İkinci Beyin Aktivite Günlüğü\n\n- **2026-01-01 10:00** `[Ben]` eski kayıt\n", encoding="utf-8")
        ve.append_log("Ben", "yeni kayıt")
        text = ve.LOG_FILE.read_text(encoding="utf-8")
        self.assertTrue(text.startswith("# 📜 Mim Aktivite Günlüğü\n\n- "))
        self.assertEqual((text.count("# 📜"), len(ve.get_logs())), (1, 2))


class Search(VaultCase):
    def setUp(self):
        super().setUp()
        ve.save_project({"title": "AI İkinci Beyin", "where_i_left": "Webhook bitti, bildirim kuyruğu kaldı"})
        ve.save_memory({"title": "Docker Build Cache Sorunu", "category": "hata-cozumu", "body": "önbelleksiz derle"})
        ve.save_memory({"title": "Başka konu", "body": "burada docker geçiyor"})

    def test_turkish_and_word_order(self):
        self.assertEqual(fold("İKİNCİ ığ"), "ikinci ig")
        for q in ("ikinci", "İkinci", "IKINCI", "beyin ikinci", "webhook kuyru"):
            self.assertEqual(len(ve.search_brain(q)["projects"]), 1, q)
        for q in ("docker cache", "cache docker", "docker hata", "onbelleksiz"):
            self.assertEqual(ve.search_brain(q)["memories"][0]["title"], "Docker Build Cache Sorunu", q)

    def test_ranking_and_partial(self):
        res = ve.search_brain("docker")
        self.assertEqual([m["title"] for m in res["memories"]], ["Docker Build Cache Sorunu", "Başka konu"])
        self.assertFalse(res["partial"])
        res = ve.search_brain("docker kubernetes")
        self.assertTrue(res["partial"] and res["memories"])
        self.assertEqual(ve.search_brain("!!!")["projects"], [])


    def test_meaning_suffix_and_typo(self):
        for q in ("container cache", "önbelleği", "dockerda önbellek", "konteyner derlemesi", "dokcer cache", "stale docker cache"):
            self.assertEqual([m["title"] for m in ve.search_brain(q)["memories"]][:1], ["Docker Build Cache Sorunu"], q)
        # Yalnız "hata" gibi genel bir kelime tutuyorsa alakasız kayıt gelmez
        for q in ("kubernetes hatası", "kripto cüzdan"):
            self.assertEqual(ve.search_brain(q)["memories"], [], q)


class Mcp(VaultCase):
    def ask(self, name, **args):
        res = self.talk(self.init(), self.call(1, name, **args))[1]["result"]
        text = res["content"][0]["text"]
        return res["isError"], text if res["isError"] else json.loads(text)

    def test_overview_stays_small(self):
        for i in range(30):
            ve.save_project({"title": f"Proje {i}", "where_i_left": "uzun " * 200, "body": "gövde " * 2000})
            ve.save_memory({"title": f"Not {i}", "projects": ["Proje 1"], "body": "metin " * 500})
        ve._write_tasks([{"id": f"t{i}", "title": "iş " * 100, "project": "Proje 1", "status": "todo", "priority": "normal",
                          "ai_model": "Ben", "due": "", "updated": ""} for i in range(99)] +
                        [{"id": "acil", "title": "acil iş", "project": "Proje 1", "status": "todo", "priority": "yuksek",
                          "ai_model": "Ben", "due": "", "updated": ""}])
        for args in ({}, {"project": "Proje 1"}):
            failed, out = self.ask("get_brain_overview", **args)
            self.assertFalse(failed)
            self.assertLess(len(json.dumps(out, ensure_ascii=False)), 16000)
            self.assertEqual((out.get("current_project") or out)["open_tasks"][0]["id"], "acil")
            self.assertIn("100 açık görev", out["not"])

    def test_checkpoints_do_not_erase_each_other(self):
        self.ask("update_project_checkpoint", title="A", where_i_left="ödeme bitti", next_step="test", last_ai="Claude")
        _, out = self.ask("update_project_checkpoint", slug="a", where_i_left="menü bitti", last_ai="GPT")
        self.assertEqual((out["önceki_not"]["ai"], out["önceki_not"]["text"]), ("Claude", "ödeme bitti → Sıradaki: test"))
        ve.save_project({"progress": 40}, slug="a")
        p = ve.get_project("a")
        self.assertEqual((p["where_i_left"], [h["ai"] for h in p["history"]]), ("menü bitti", ["Claude"]))
        cur = self.ask("get_brain_overview", project="A")[1]["current_project"]
        self.assertIn("ödeme bitti", cur["previous_checkpoints"][0]["text"])
        self.assertEqual(len(ve.search_brain("ödeme")["projects"]), 1)
        for i in range(30):
            ve.save_project({"where_i_left": f'adım "{i}" | a, b: c'}, slug="a")
        history = ve.get_project("a")["history"]
        self.assertEqual((len(history), history[0]["text"]), (ve.CHECKPOINT_LIMIT, 'adım "28" | a, b: c → Sıradaki: test'))

    def test_notes_are_added_or_backed_up(self):
        ve.save_project({"title": "A", "body": "eski not"})
        self.ask("update_project_checkpoint", slug="a", add_note="yeni satır")
        self.assertEqual(ve.get_project("a")["body"], "eski not\n\nyeni satır")
        with mock.patch.object(ve, "git_backup", return_value={"ok": False}):
            failed = mcp.handle_request(self.call(1, "update_project_checkpoint", slug="a", body="silindi"))["result"]["isError"]
        self.assertTrue(failed)
        self.assertEqual(ve.get_project("a")["body"], "eski not\n\nyeni satır")
        self.assertFalse(self.ask("update_project_checkpoint", slug="a", body="tamamen yeni")[0])
        bodies = [yedek.old_version(r["version"], r["path"])["body"] for v in yedek.history() for r in v["records"] if r["kind"] == "proje"]
        self.assertIn("eski not\n\nyeni satır", bodies)

    def test_same_experience_is_not_saved_twice(self):
        body = "önbellek yüzünden derleme eski dosyaları kullanıyor, no-cache ile yeniden derleyince sorun tamamen çözüldü"
        self.assertFalse(self.ask("save_experience", title="Docker eski kodu çalıştırıyor", body=body)[0])
        for title, text in (("docker eski kodu calistiriyor", "başka metin"), ("Bambaşka başlık", body + " bitti")):
            failed, text = self.ask("save_experience", title=title, body=text)
            self.assertTrue(failed)
            self.assertIn("docker-eski-kodu-calistiriyor", text)
        self.assertFalse(self.ask("save_experience", title="Docker eski kodu çalıştırıyor", body="başka konu", create_new=True)[0])
        self.assertFalse(self.ask("save_experience", title="Sürüm 1.2 notları", body="a")[0])
        self.assertFalse(self.ask("save_experience", title="Sürüm 1.3 notları", body="b")[0])
        self.assertEqual(len(ve.list_memories()), 4)

    def test_search_with_other_wordings(self):
        ve.save_memory({"title": "Fatura yuvarlama", "body": "kuruş farkı"})
        res = self.ask("search_experiences", query="zzz yok", also=["kuruş farkı", "fatura"])[1]
        self.assertEqual([m["title"] for m in res["experiences"]], ["Fatura yuvarlama"])
        self.assertIn("bulunamadı", self.ask("search_experiences", query="zzz yok")[1]["not"])

    def talk(self, *messages, raw=None):
        data = raw if raw is not None else "".join(json.dumps(m) + "\n" for m in messages).encode()
        proc = subprocess.run([sys.executable, str(ROOT / "mcp_server.py")], input=data, capture_output=True, timeout=30)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode())
        return [json.loads(x) for x in proc.stdout.splitlines()]

    @staticmethod
    def call(i, name, **args):
        return {"jsonrpc": "2.0", "id": i, "method": "tools/call", "params": {"name": name, "arguments": args}}

    @staticmethod
    def init(client="claude-code", version="2025-06-18"):
        return {"jsonrpc": "2.0", "id": 0, "method": "initialize",
                "params": {"protocolVersion": version, "capabilities": {}, "clientInfo": {"name": client, "version": "1"}}}

    def test_handshake_delivers_agents_md(self):
        ve.save_agents_md("# Kurallar\nHep Türkçe konuş")
        res = self.talk(self.init(), {"jsonrpc": "2.0", "method": "notifications/initialized"}, {"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        self.assertEqual([r["id"] for r in res], [0, 1])
        self.assertIn("Hep Türkçe konuş", res[0]["result"]["instructions"])
        self.assertEqual(self.talk(self.init(version="1999-01-01"))[0]["result"]["protocolVersion"], "2025-06-18")

    def test_survives_garbage(self):
        ping = b'{"jsonrpc":"2.0","id":9,"method":"ping"}\n'
        for junk in (b"bozuk{\n", b"\xff\xfe\n", b"5\n", b'{"id":1}\n', b'{"jsonrpc":"2.0","id":1,"method":"tools/call","params":null}\n'):
            self.assertEqual(self.talk(raw=junk + ping)[-1], {"jsonrpc": "2.0", "id": 9, "result": {}}, junk)

    def test_secrets_are_never_saved(self):
        bad = ["sk-ant-" + "a1B2" * 8, "ghp_" + "x9" * 18, "-----BEGIN OPENSSH PRIVATE KEY-----", "DB_PASSWORD=hunter2hunter2",
               "postgres://ali:gizli99@sunucu/db", "Şifre: Kedi12345", "AKIA" + "ABCD1234" * 2]
        good = ["Şifre: .env dosyasında duruyor", "password = os.environ['DB_PASSWORD']", "token: <TOKEN>", "API_KEY=${API_KEY}",
                "https://ornek.com:8080/yol", "max_tokens: 4096", "sk-learn ile dene", "postgres://USER:$PASS@host/db"]
        calls = [self.call(i, "save_experience", title=f"n{i}", body=text) for i, text in enumerate(bad + good, 1)]
        calls.append(self.call(99, "manage_task", title="ghp_" + "x9" * 18))
        res = [r["result"]["isError"] for r in self.talk(self.init(), *calls)[1:]]
        self.assertEqual(res, [True] * len(bad) + [False] * len(good) + [True])
        self.assertEqual(len(ve.list_memories()), len(good))

    def test_instructions_fit_client_limit(self):
        ve.save_agents_md("# Kurallar\n" + "uzun kural\n" * 900)
        self.assertLess(len(self.talk(self.init())[0]["result"]["instructions"]), 4096)

    def test_actor_comes_from_client(self):
        self.talk(self.init("codex-mcp-client"), self.call(1, "save_experience", title="k", body="x"))
        self.assertEqual(ve.list_memories()[0]["ai_model"], "GPT")

    def test_wrong_slug_and_similar_title(self):
        ve.save_project({"title": "Otomasyon Botu", "body": "not", "repo_path": "/srv/bot"})
        res = self.talk(self.init(), self.call(1, "update_project_checkpoint", slug="yanlis", where_i_left="x"),
                        self.call(2, "update_project_checkpoint", title="Otomasyon Bot", where_i_left="x"),
                        self.call(3, "update_project_checkpoint", title="OTOMASYON BOTU", where_i_left="oldu"))
        self.assertEqual([r["result"]["isError"] for r in res[1:]], [True, True, False])
        self.assertIn("otomasyon-botu", res[1]["result"]["content"][0]["text"])
        p, = ve.list_projects()
        self.assertEqual((p["title"], p["where_i_left"], p["body"], p["last_ai"]), ("Otomasyon Botu", "oldu", "not", "Claude"))

    def test_overview_finds_project_by_folder(self):
        ve.save_project({"title": "Bot", "body": "tam gövde", "repo_path": "/srv/bot"})
        ve.save_memory({"title": "İlgili", "projects": ["Bot"], "body": "z"})
        res = self.talk(self.init(), self.call(1, "get_brain_overview", project="/srv/bot/src"))
        cur = json.loads(res[1]["result"]["content"][0]["text"])["current_project"]
        self.assertEqual((cur["body"], cur["related_experiences"][0]["title"]), ("tam gövde", "İlgili"))


class Http(VaultCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = server.make_server("127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def req(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        head = {"Content-Type": "application/json"} if body is not None else {}
        conn.request(method, path, body=body if isinstance(body, (bytes, type(None))) else json.dumps(body), headers={**head, **(headers or {})})
        res = conn.getresponse()
        data = res.read()
        conn.close()
        return res.status, data

    def test_other_sites_cannot_read_or_write(self):
        note = {"title": "SIZDI", "body": "x"}
        evil = "https://kotu-site.example"
        self.assertEqual(self.req("POST", "/api/memories", note, {"Origin": evil})[0], 403)
        self.assertEqual(self.req("POST", "/api/memories", note, {"Origin": "null"})[0], 403)
        self.assertEqual(self.req("POST", "/api/memories", note, {"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.req("GET", "/api/state", headers={"Host": "kotu-site.example"})[0], 403)
        self.assertEqual(self.req("GET", "/api/state", headers={"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertEqual(self.req("PUT", "/api/agents-md", {"content": "x"}, {"Host": f"kotu.example:{self.port}"})[0], 403)
        self.assertEqual(self.req("OPTIONS", "/api/memories", headers={"Origin": evil})[0], 501)
        self.assertEqual(ve.list_memories(), [])

    def test_own_page_works(self):
        origin = {"Origin": f"http://127.0.0.1:{self.port}", "Sec-Fetch-Site": "same-origin"}
        status, data = self.req("POST", "/api/projects", {"title": "Çalışıyor"}, origin)
        self.assertEqual(status, 201)
        slug = json.loads(data)["slug"]
        ve.save_project({"where_i_left": "AI"}, slug=slug)
        status, data = self.req("PUT", f"/api/projects/{slug}", {"where_i_left": "ben", "expected": {"where_i_left": ""}}, origin)
        self.assertEqual((status, json.loads(data)["conflicts"]), (409, {"where_i_left": "AI"}))

    def test_static_and_errors(self):
        self.assertEqual(self.req("GET", "/")[0], 200)
        for path in ("/favicon.ico", "/../server.py", "/%2e%2e/server.py", "/..%2fserver.py", "/%00", "/api/yok"):
            self.assertIn(self.req("GET", path)[0], (400, 404), path)
        self.assertEqual(self.req("POST", "/api/tasks", [1])[0], 400)
        self.assertEqual(self.req("POST", "/api/tasks", b"{bozuk")[0], 400)
        self.assertEqual(self.req("PUT", "/api/agents-md", {})[0], 400)
        self.assertEqual(self.req("DELETE", "/api/projects/yok")[0], 404)

    def test_unchanged_state_is_short(self):
        rev = json.loads(self.req("GET", "/api/state")[1])["rev"]
        self.assertEqual(json.loads(self.req("GET", f"/api/state?rev={rev}")[1]), {"unchanged": True, "rev": rev})


class Tailnet(VaultCase):
    """Dinleyen adres testte 127.0.0.1'dir; 'ağdan geliyor' denetimi ayrıca taklit edilir."""

    def setUp(self) -> None:
        super().setUp()
        with socket.create_server(("127.0.0.1", 0)) as s:
            self.port = s.getsockname()[1]
        self.stop = threading.Event()
        patcher = mock.patch.object(ag, "this_machine", return_value=("127.0.0.1", ["127.0.0.1", "ev.ornek.ts.net", "ev"]))
        patcher.start()
        self.addCleanup(patcher.stop)
        thread = threading.Thread(target=ag.serve, args=(server.BrainRequestHandler, self.port, self.stop))
        with contextlib.redirect_stdout(io.StringIO()):
            thread.start()
            for _ in range(100):
                with contextlib.suppress(OSError):
                    socket.create_connection(("127.0.0.1", self.port), 0.2).close()
                    break
                time.sleep(0.02)
        self.addCleanup(thread.join)
        self.addCleanup(self.stop.set)

    def req(self, method: str, path: str, host: str = "ev", body: str | None = None, **headers: str) -> int:
        con = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        con.request(method, path, body=body, headers={"Host": f"{host}:{self.port}", "Content-Type": "application/json", **headers})
        res = con.getresponse()
        res.read()
        con.close()
        return res.status

    def test_only_tailnet_addresses_get_in(self) -> None:
        self.assertEqual(self.req("GET", "/api/state"), 403)
        with mock.patch.object(ag, "is_tailnet", return_value=True):
            self.assertEqual(self.req("GET", "/api/state"), 200)
            self.assertEqual(self.req("GET", "/", host="ev.ornek.ts.net"), 200)
            self.assertEqual(self.req("GET", "/api/state", host="kotu.site"), 403)
            self.assertEqual(self.req("POST", "/api/inbox", body='{"text": "x"}', Origin="http://kotu.site"), 403)
            self.assertEqual(self.req("POST", "/api/inbox", body='{"text": "x"}', Origin=f"http://ev:{self.port}"), 201)
            slug = ve.save_project({"title": "a", "repo_path": "/tmp"})["slug"]
            self.assertEqual(self.req("POST", f"/api/projects/{slug}/open", body="{}"), 403)

    def test_address_ranges(self) -> None:
        self.assertEqual([ag.is_tailnet(a) for a in ("100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::1", "100.63.0.1",
                                                      "192.168.1.5", "127.0.0.1", "8.8.8.8", "::1", "")],
                         [True, True, True, False, False, False, False, False, False])


class Connections(VaultCase):
    def setUp(self) -> None:
        super().setUp()
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home)
        patcher = mock.patch.object(baglanti.Path, "home", return_value=self.home)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, path: str, text: str) -> None:
        target = self.home / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")

    def entry(self, script: str = str(ROOT / "mcp_server.py"), **extra) -> str:
        entry = {"command": "python3", "args": [script], "env": {"IKINCI_BEYIN_VAULT": str(ve.VAULT_DIR)}, **extra}
        return json.dumps({"mcpServers": {"ai-ikinci-beyin": entry}, "gizli": "anahtar-123"})

    def status(self) -> dict[str, str]:
        return {c["id"]: c["status"] for c in baglanti.connections()}

    def test_reads_each_tool(self) -> None:
        self.write(".claude.json", self.entry())
        self.write(".codex/config.toml", f'[mcp_servers.ai-ikinci-beyin]\ncommand = "python3"\nargs = ["{ROOT}/mcp_server.py"]\n'
                                         f'env = {{ IKINCI_BEYIN_VAULT = "{ve.VAULT_DIR}" }}\n')
        self.write(".gemini/config/mcp_config.json", "{bozuk")
        self.write(".cursor/mcp.json", '{"mcpServers": {"baska": {"command": "x"}}}')
        self.assertEqual(self.status(), {"claude-code": "bekliyor", "codex": "bekliyor", "antigravity": "okunamadi",
                                         "cursor": "yok", "claude-desktop": "kurulu-degil"})
        self.assertNotIn("anahtar-123", json.dumps(baglanti.connections()))

    def test_spots_wrong_settings(self) -> None:
        self.write(".claude.json", self.entry("/eski/yer/mcp_server.py"))
        self.write(".cursor/mcp.json", self.entry(env={}))
        self.write(".gemini/config/mcp_config.json", self.entry(disabled=True))
        got = self.status()
        self.assertEqual((got["claude-code"], got["cursor"], got["antigravity"]), ("eski", "baska-kasa", "kapali"))

    def test_connected_only_after_a_real_handshake(self) -> None:
        self.write(".claude.json", self.entry())
        baglanti.try_server()  # uygulamanın kendi denemesi araç sayılmaz
        self.assertEqual((self.status()["claude-code"], ve.seen_clients()), ("bekliyor", {}))
        Mcp().talk(Mcp.init("claude-code"))
        self.assertEqual(self.status()["claude-code"], "bagli")

    def test_last_use_is_per_tool(self) -> None:
        ve.mark_client("claude-code")
        used = {c["id"]: c["last_used"] for c in baglanti.connections()}
        self.assertTrue(used["claude-code"])
        self.assertEqual(used["claude-desktop"], "")

    def test_server_can_be_tried(self) -> None:
        self.assertEqual(baglanti.try_server(), {"ok": True, "tools": 7})


class Center(VaultCase):
    """Mim tek bilgisayarda durur, diğerlerindeki araçlar /mcp adresinden bağlanır."""

    def setUp(self) -> None:
        super().setUp()
        self.httpd = server.make_server("127.0.0.1", 0)
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        patcher = mock.patch.object(server.BrainRequestHandler, "center", True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def post(self, body, method="POST", path="/mcp", **headers):
        con = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.addCleanup(con.close)
        con.request(method, path, json.dumps(body) if body is not None else None, {"Content-Type": "application/json", **headers})
        res = con.getresponse()
        raw = res.read()
        return res.status, json.loads(raw) if raw else None, res.getheader("Mcp-Session-Id")

    def init(self, name):
        return self.post({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                          "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": name}}})

    def call(self, session, name, args):
        return self.post({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": name, "arguments": args}}, **{"Mcp-Session-Id": session})

    def test_two_tools_share_one_memory(self) -> None:
        status, reply, claude = self.init("claude-code")
        self.assertEqual((status, reply["result"]["serverInfo"]["title"]), (200, "Mim"))
        codex = self.init("codex-mcp-client")[2]
        self.assertEqual(self.post({"jsonrpc": "2.0", "method": "notifications/initialized"}, **{"Mcp-Session-Id": claude})[:2], (202, None))
        self.call(claude, "update_project_checkpoint", {"title": "Ortak", "where_i_left": "a"})
        self.assertEqual(ve.get_project("ortak")["last_ai"], "Claude")  # araya Codex girse de kim yazdıysa o
        self.call(codex, "update_project_checkpoint", {"slug": "ortak", "where_i_left": "b"})
        self.assertEqual(ve.get_project("ortak")["last_ai"], "GPT")
        states = {c["id"]: c["status"] for c in baglanti.connections(center=True)}
        self.assertEqual(states, {"claude-code": "bagli", "codex": "bagli", "antigravity": "yeni", "cursor": "yeni"})

    def test_web_pages_cannot_use_it(self) -> None:
        body = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
        self.assertEqual(self.post(body, Origin=f"http://127.0.0.1:{self.port}")[0], 403)
        self.assertEqual(self.post(body, Host="kotu.example")[0], 403)
        self.assertEqual(self.post(body, **{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.post(None, method="GET")[0], 405)

    def test_closed_unless_center(self) -> None:
        with mock.patch.object(server.BrainRequestHandler, "center", False):
            self.assertEqual(self.init("claude-code")[0], 404)
            self.assertNotIn("mcp_url", self.post(None, method="GET", path="/api/state")[1])
        self.assertEqual(self.post(None, method="GET", path="/api/state")[1]["mcp_url"], f"http://127.0.0.1:{self.port}/mcp")


class DesktopWindow(unittest.TestCase):
    """Pencere yalnız kendi sayfasında gezer; dışarıya yalnız güvenli bağlantılar gider."""

    def setUp(self) -> None:
        try:
            import pencere
        except (ImportError, ValueError) as err:
            self.skipTest(f"GTK/WebKit yok: {err}")
        self.w = pencere

    def test_only_own_address_stays_inside(self) -> None:
        base = "http://127.0.0.1:8765/"
        self.assertFalse(self.w.is_external(base + "#harita", base))
        for uri in ("https://example.com/", "http://127.0.0.1:9999/", "http://127.0.0.1:8765.example.com/", "file:///etc/passwd"):
            self.assertTrue(self.w.is_external(uri, base), uri)

    def test_unsafe_schemes_never_open(self) -> None:
        self.assertTrue(self.w.can_open_outside("https://example.com/"))
        for uri in ("file:///etc/passwd", "javascript:alert(1)", "smb://x/y"):
            self.assertFalse(self.w.can_open_outside(uri), uri)


class InterfaceHooks(unittest.TestCase):
    """Tasarım değişince app.js'in aradığı adlar index.html'de sessizce kaybolmasın."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.js = (ROOT / "static/app.js").read_text(encoding="utf-8")
        cls.html = (ROOT / "static/index.html").read_text(encoding="utf-8")

    def test_every_id_used_by_script_exists(self) -> None:
        ids = set(re.findall(r'\$\("([\w-]+)"\)', self.js))
        self.assertGreater(len(ids), 40)
        self.assertEqual([i for i in sorted(ids) if f'id="{i}"' not in self.html], [])

    def test_every_action_is_defined(self) -> None:
        used = set(re.findall(r'data-act="(\w+)"', self.html)) | set(re.findall(r'\bact\("(\w+)"', self.js))
        known = set(re.findall(r"\w+", re.search(r"const ACTIONS = \{(.*?)\};", self.js, re.S).group(1)))
        self.assertEqual(sorted(used - known), [])

    def test_page_behind_a_dialog_is_locked(self) -> None:
        groups = re.findall(r'querySelectorAll\("([^"]+)"\)\.forEach\(\(el\) => \{ el\.inert', self.js)
        self.assertEqual(len(groups), 2)
        for name in {part.strip(" .") for group in groups for part in group.split(",")}:
            self.assertRegex(self.html, rf'class="(?:[^"]* )?{re.escape(name)}(?: [^"]*)?"')


class Language(unittest.TestCase):
    """Yeni bir metin eklenince İngilizcesi unutulmasın."""

    @classmethod
    def setUpClass(cls):
        cls.js = (ROOT / "static/app.js").read_text(encoding="utf-8")
        cls.html = (ROOT / "static/index.html").read_text(encoding="utf-8")
        lang = (ROOT / "static/lang.js").read_text(encoding="utf-8")
        cls.en, cls.server = (json.loads(re.search(rf"const {name} = (\{{.*?\n\}});", lang, re.S)[1]) for name in ("EN", "EN_SERVER"))

    def test_every_text_has_english(self):
        used = {json.loads(f'"{m}"') for m in re.findall(r'\btr\("((?:[^"\\]|\\.)*)"', self.js)}
        self.assertGreater(len(used), 200)
        self.assertEqual(sorted(used - set(self.en)), [])
        body = re.sub(r"<script.*?</script>|<symbol.*?</symbol>|<code.*?</code>", "", self.html, flags=re.S)
        fixed = {t.strip() for t in re.findall(r">([^<>]+)<", body)} | set(re.findall(r'(?:title|aria-label|placeholder)="([^"]*)"', body))
        same = {"", "0", "Mim", "EN", "English", "Normal", "Antigravity", "Claude", "Cursor", "GPT / Codex", "Esc", "Ctrl K",
                "Ctrl + Enter", "Next.js, PostgreSQL", "docker, deploy"}
        self.assertEqual(sorted(fixed - set(self.en) - same), [])

    def test_no_untranslated_turkish_in_code(self):
        code = re.sub(r'\btr\("(?:[^"\\]|\\.)*"', "", self.js)
        code = re.sub(r"/\*.*?\*/|(?<![:\"'/])//[^\n]*", "", code, flags=re.S)
        allowed = ("replace(/ı/g", "Nerede kaldım: .*", "silinmeden önceki hâli", " → Sıradaki: ", 'const RESTORE')
        left = [ln.strip() for ln in code.splitlines() if re.search("[çğıöşüÇĞİÖŞÜ]", ln) and not any(a in ln for a in allowed)]
        self.assertEqual(left, [])

    def test_placeholders_match(self):
        for key, value in {**self.en, **self.server}.items():
            for text in value if isinstance(value, list) else [value]:
                self.assertLessEqual(set(re.findall(r"\{\d\}", text)), set(re.findall(r"\{\d\}", key)), key)
                self.assertTrue(text.strip(), key)

    def test_server_errors_have_english(self):
        known = [re.compile(re.sub(r"\\\{\d\\\}", ".+?", re.escape(k)) + "$") for k in self.server]
        technical = ("Content-Length", "JSON", "application/json", "uç nokta", "'expected'")
        for name in ("vault_engine.py", "server.py", "yedek.py"):
            src = (ROOT / name).read_text(encoding="utf-8")
            for text in re.findall(r'(?:Error\((?:\d+, )?|warnings\.append\()f?"((?:[^"\\]|\\.)+)"', src):
                sample = re.sub(r"\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}", "x", text)
                if not any(x in text for x in technical):
                    self.assertTrue(any(k.match(sample) for k in known), f"{name}: {text}")


if __name__ == "__main__":
    unittest.main()
