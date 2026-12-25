"use strict";

let STATE = {
  rev: "", vault_path: "", mcp_server_path: "", projects: [], memories: [], tasks: [], inbox: [],
  agents_md: "", logs: [], warnings: [], trash_count: 0, stats: {},
};

let currentView = "dashboard";
let currentProject = null; // "project" ekranında açık olan projenin kimliği
let projectFilter = "all";
let memoryFilter = "all";
let selectedMemorySlug = null;
let draggedTaskId = null;

const CATEGORY_LABELS = {
  "hata-cozumu": tr("Hata çözümü"), "mimari-karar": tr("Mimari karar"), "kod-sablonu": tr("Kod şablonu"),
  "kural": tr("Kural"), "arastirma": tr("Araştırma"), "tecrube": tr("Tecrübe"),
};
const STATUS_LABELS = { aktif: tr("Aktif"), beklemede: tr("Beklemede"), tamamlandi: tr("Tamamlandı") };
const TRASH_KINDS = { proje: tr("Proje"), tecrube: tr("Tecrübe"), gorev: tr("Görev"), "hizli-not": tr("Not") };

const FIELD_LABELS = {
  title: tr("Ad"), status: tr("Durum"), progress: tr("İlerleme"), last_ai: tr("AI modeli"), ai_model: tr("AI modeli"),
  where_i_left: tr("Nerede kaldım"), next_step: tr("Sıradaki adım"), stack: tr("Teknolojiler"), repo_path: tr("Klasör"),
  body: tr("Notlar"), category: tr("Kategori"), projects: tr("Bağlı projeler"), tags: tr("Etiketler"),
  project: tr("Proje"), priority: tr("Öncelik"), due: tr("Son tarih"),
};

// Başka cihazdan açılınca bu bilgisayarın dosya yöneticisini açan düğmeler gizlenir
if (!["127.0.0.1", "localhost"].includes(location.hostname)) document.documentElement.classList.add("remote");

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ METİN */
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Türkçe karakter ve büyük/küçük harf farkını yok sayar (vault_store.fold ile aynı kural)
function fold(str) {
  return String(str ?? "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/ı/g, "i").toLowerCase();
}

// Tıklanınca ACTIONS içindeki bir işlevi çağıran öznitelikler
function act(name, ...args) {
  return `data-act="${name}" data-args="${escapeHtml(JSON.stringify(args))}"`;
}

const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const iconBtn = (name, label, action, cls = "") =>
  `<button class="icon-btn ${cls}" ${action} title="${label}" aria-label="${label}">${icon(name)}</button>`;
const who = (name) => escapeHtml(name === "Ben" ? tr("Ben") : trServer(name));
const RESTORE = LANG === "en" ? "Restore" : tr("Geri al"); // çöpten geri almak, İngilizcede "Undo" değildir
const category = (c) => escapeHtml(CATEGORY_LABELS[c] || c);
const mark = `<i class="mark" aria-hidden="true"></i>`;

/* Her projenin kalıcı bir rengi vardır; proje eklenince ötekilerin rengi değişmez */
const HUE_COUNT = 6;
let hues = {};

function assignHues() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("proje-renkleri")) || {}; } catch { /* bozuk kayıt: baştan dağıt */ }
  const used = Array(HUE_COUNT).fill(0);
  const next = {};
  const slugs = STATE.projects.map((p) => p.slug).sort();
  for (const slug of slugs) {
    if (Number.isInteger(saved[slug]) && saved[slug] >= 0 && saved[slug] < HUE_COUNT) used[next[slug] = saved[slug]]++;
  }
  for (const slug of slugs) {
    if (!(slug in next)) used[next[slug] = used.indexOf(Math.min(...used))]++;
  }
  hues = next;
  try { localStorage.setItem("proje-renkleri", JSON.stringify(next)); } catch { /* depolama kapalı */ }
}

const hueClass = (slug) => (slug in hues ? `h${hues[slug]}` : "");
const projectByTitle = (title) => STATE.projects.find((p) => fold(p.title) === fold(title));

function projectTag(title) {
  if (!title) return "";
  return `<span class="tag ${hueClass(projectByTitle(title)?.slug)}">${mark}<span>${escapeHtml(title)}</span></span>`;
}

const metaLine = (...parts) => parts.filter(Boolean).join("\u00a0· ");

/* ------------------------------------------------------------------ ZAMAN */
const parseDate = (str) => {
  const m = String(str).match(/^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d))?/);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : null;
};
const dayDiff = (d) => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date().setHours(0, 0, 0, 0)) / 864e5);

function shortDate(d) {
  const opts = { day: "numeric", month: "short" };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(LOCALE, opts);
}

function agoText(str) {
  const d = parseDate(str);
  if (!d) return String(str || "");
  const min = Math.floor((Date.now() - d) / 6e4);
  const days = -dayDiff(d);
  if (min < 2) return tr("az önce");
  if (min < 60) return tr("{0} dk önce", min);
  if (days === 0) return tr("{0} saat önce", Math.floor(min / 60));
  if (days === 1) return tr("dün");
  return days < 7 ? tr("{0} gün önce", days) : shortDate(d);
}

const ago = (str) => `<time data-at="${escapeHtml(str)}" title="${escapeHtml(str)}">${escapeHtml(agoText(str))}</time>`;

function dueHtml(t) {
  const d = parseDate(t.due);
  if (!d) return "";
  const days = dayDiff(d);
  const text = days < -1 ? tr("{0} gün gecikti", -days) : days === -1 ? tr("dünden kaldı") : days === 0 ? tr("bugün") : days === 1 ? tr("yarın") : shortDate(d);
  return `<span class="${days < 0 && t.status !== "done" ? "late" : ""}" title="${tr("Son tarih {0}", escapeHtml(t.due))}">${text}</span>`;
}

function resolveNote(target) {
  const t = fold(target.split("#")[0].trim().replace(/\.md$/i, ""));
  if (!t) return null;
  if (t === "agents") return { type: "agents" };
  const asSlug = t.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const match = (n) => {
    const slug = fold(n.slug);
    return slug === t || slug.split("/").pop() === t || slug === asSlug || fold(n.title) === t;
  };
  const m = STATE.memories.find(match);
  if (m) return { type: "memory", slug: m.slug };
  const p = STATE.projects.find(match);
  return p ? { type: "project", slug: p.slug } : null;
}

/* --------------------------------------------------------------- MARKDOWN */
function renderInline(text) {
  const stash = [];
  const keep = (html) => `\u0000${stash.push(html) - 1}\u0000`;
  let s = text.replace(/\u0000/g, "");

  s = s.replace(/(`+)(.+?)\1/g, (_, _t, code) => keep(`<code>${escapeHtml(code.trim())}</code>`));
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => {
    const hit = resolveNote(target);
    const note = hit && [...STATE.memories, ...STATE.projects].find((n) => n.slug === hit.slug);
    const label = escapeHtml(alias || note?.title || target);
    return hit
      ? keep(`<button type="button" class="wikilink" ${act("openWikilink", target)}>${label}</button>`)
      : keep(`<span class="wikilink wikilink-missing" title="${tr("Bu ada sahip not yok")}">${label}</span>`);
  });
  const link = (url, label) => keep(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`);
  s = s.replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/gi, (_, label, url) => link(url, label));
  s = s.replace(/https?:\/\/[^\s<>"'\u0000]+[^\s<>"'\u0000.,;:!?)]/gi, (url) => link(url, url));

  s = escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/(^|[^*\w])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![*\w])/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_([^_\s](?:[^_\n]*[^_\s])?)_(?!\w)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
}

function renderList(items) {
  let i = 0;
  const build = (indent) => {
    const { ordered, start } = items[i];
    let html = ordered ? `<ol start="${start}">` : "<ul>";
    while (i < items.length && items[i].indent >= indent) {
      const it = items[i++];
      const box = it.checked === null ? "" : `<input type="checkbox" disabled ${it.checked ? "checked" : ""}> `;
      html += `<li${box ? ' class="task-li"' : ""}>${box}${it.text.map(renderInline).join("<br>")}`;
      if (i < items.length && items[i].indent > it.indent) html += build(items[i].indent);
      html += "</li>";
    }
    return html + (ordered ? "</ol>" : "</ul>");
  };
  let out = "";
  while (i < items.length) out += build(items[i].indent);
  return out;
}

const RE_FENCE = /^\s*(`{3,}|~{3,})([^`]*)$/;
const RE_LIST = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const RE_TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const RE_HR = /^\s*([-*_])(\s*\1){2,}\s*$/;

function renderMarkdown(md, depth = 0) {
  if (!md || !md.trim()) return depth ? "" : `<p class="empty">${tr("Henüz not yazılmamış.")}</p>`;
  const lines = md.replace(/\t/g, "    ").split("\n");
  const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const isTable = (n) => lines[n].includes("|") && RE_TABLE_SEP.test(lines[n + 1] ?? "") && lines[n + 1].includes("-");
  const startsBlock = (n) => RE_FENCE.test(lines[n]) || /^#{1,6}\s/.test(lines[n]) || /^\s*>/.test(lines[n]) ||
    RE_LIST.test(lines[n]) || RE_HR.test(lines[n]) || isTable(n);
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = line.match(RE_FENCE);
    if (fence) {
      const code = [];
      i++;
      const closes = (l) => { const m = l.match(RE_FENCE); return m && m[1].startsWith(fence[1]) && !m[2].trim(); };
      while (i < lines.length && !closes(lines[i])) code.push(lines[i++]);
      i++;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const n = heading[1].length;
      out.push(`<h${n}>${renderInline(heading[2])}</h${n}>`);
      i++;
      continue;
    }
    if (RE_HR.test(line)) { out.push("<hr>"); i++; continue; }
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${depth < 5 ? renderMarkdown(quote.join("\n"), depth + 1) : escapeHtml(quote.join("\n"))}</blockquote>`);
      continue;
    }
    if (isTable(i)) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(cells(lines[i++]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${renderInline(c)}</th>`).join("")}</tr></thead><tbody>` +
        rows.map((r) => `<tr>${head.map((_, k) => `<td>${renderInline(r[k] ?? "")}</td>`).join("")}</tr>`).join("") + "</tbody></table></div>");
      continue;
    }
    if (RE_LIST.test(line)) {
      const items = [];
      while (i < lines.length && lines[i].trim()) {
        const m = lines[i].match(RE_LIST);
        if (m) {
          const box = m[4].match(/^\[([ xX])\]\s+(.*)$/);
          items.push({
            indent: m[1].length, ordered: m[3] !== undefined, start: Number(m[3] ?? 1),
            checked: box ? box[1] !== " " : null, text: [box ? box[2] : m[4]],
          });
        } else if (/^\s/.test(lines[i]) && !RE_FENCE.test(lines[i])) {
          items[items.length - 1].text.push(lines[i].trim());
        } else break;
        i++;
      }
      out.push(renderList(items));
      continue;
    }
    const para = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(i)) para.push(lines[i++]);
    out.push(`<p>${para.map(renderInline).join("<br>")}</p>`);
  }
  return out.join("\n");
}

/* ------------------------------------------------------- BİLDİRİM VE ONAY */
let toastTimer = null;
let toastUndo = null;

function showToast(msg, { error = false, undo = null } = {}) {
  const el = $("toast");
  el.classList.toggle("toast-error", error);
  el.innerHTML = `<span>${escapeHtml(msg)}</span>` + (undo ? `<button type="button" ${act("undoToast")}>${tr("Geri al")}</button>` : "");
  el.style.display = "flex";
  toastUndo = undo;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = "none"; toastUndo = null; }, error || undo ? 7000 : 2600);
}

async function undoToast() {
  const undo = toastUndo;
  $("toast").style.display = "none";
  toastUndo = null;
  if (undo) await undo();
}

let confirmResolve = null;

function askConfirm(title, text, okLabel) {
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-ok").textContent = okLabel;
  showModal("confirm-modal", "confirm-cancel");
  return new Promise((resolve) => { confirmResolve = resolve; });
}

function answerConfirm(answer) {
  hideModal("confirm-modal");
  const resolve = confirmResolve;
  confirmResolve = null;
  if (resolve) resolve(answer);
}

/* ---------------------------------------------------------------- SUNUCU */
async function apiCall(url, method = "GET", payload = null) {
  const opts = { method, headers: {} };
  if (method === "POST" || method === "PUT") {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(payload ?? {});
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    setOnline(false);
    throw new Error(tr("Sunucuya ulaşılamıyor. Uygulama kapanmış olabilir, baslat.sh ile yeniden aç."));
  }
  setOnline(true);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error ? trServer(data.error) : tr("İşlem başarısız ({0})", res.status));
    err.status = res.status;
    err.conflicts = data.conflicts;
    throw err;
  }
  return data;
}

function setOnline(online) {
  const el = $("sync-status");
  el.textContent = online ? tr("Kayıtlar güncel") : tr("Bağlantı yok");
  el.classList.toggle("offline", !online);
}

async function refreshState(notify = false) {
  const next = await apiCall(`/api/state?rev=${encodeURIComponent(STATE.rev)}`);
  if (!next.unchanged) {
    STATE = next;
    renderAll();
  }
  if (notify) showToast(tr("Dosyalar yeniden okundu"));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Yalnızca kullanıcının değiştirdiği alanları gönderir. Aynı alanı bu sırada bir AI
 * değiştirdiyse sorar; sessizce üzerine yazmaz. İptal edilirse null döner.
 */
async function saveChanges(url, form, base) {
  const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => !same(v, base[k])));
  if (!Object.keys(changed).length) return base;
  const expected = Object.fromEntries(Object.keys(changed).map((k) => [k, base[k]]));
  try {
    return await apiCall(url, "PUT", { ...changed, expected });
  } catch (err) {
    if (err.status !== 409) throw err;
    const list = Object.entries(err.conflicts)
      .map(([k, v]) => `• ${FIELD_LABELS[k] || k}: "${String(Array.isArray(v) ? v.join(", ") : v).slice(0, 160)}"`).join("\n");
    const ok = await askConfirm(tr("Bu kayıt sen yazarken değişti"), tr("Diskteki yeni hali:\n{0}\n\nSenin yazdığın bunun yerine geçsin mi?", list), tr("Benimkini kaydet"));
    return ok ? apiCall(url, "PUT", changed) : null;
  }
}

/* ---------------------------------------------------------------- GÖRÜNÜM */
const ROUTES = {
  dashboard: ["", tr("Kaldığın yer")], projects: ["projeler", tr("Projeler")], kanban: ["gorevler", tr("Görevler")],
  memories: ["tecrubeler", tr("Tecrübeler")], inbox: ["notlar", tr("Notlar")], graph: ["harita", tr("Harita")],
  mcp: ["ai-baglantisi", tr("AI bağlantısı")], trash: ["cop", tr("Çöp ve yedek")],
};

// Açık ekran adreste durur: F5 aynı yerde açar, geri tuşu önceki ekrana döner
function syncRoute(replace = false) {
  let [path, title] = ROUTES[currentView] ?? ["proje/" + encodeURIComponent(currentProject), STATE.projects.find((p) => p.slug === currentProject)?.title];
  if (currentView === "memories" && selectedMemorySlug) path += "/" + encodeURIComponent(selectedMemorySlug);
  document.title = `${title} · Mim`;
  if (location.hash.slice(1) === path) return;
  history[replace ? "replaceState" : "pushState"](null, "", path ? "#" + path : location.pathname);
}

function openRoute() {
  const [head, ...rest] = location.hash.slice(1).split("/");
  let arg = "";
  try { arg = decodeURIComponent(rest.join("/")); } catch { /* bozuk adres: ana ekran */ }
  if (head === "proje" && STATE.projects.some((p) => p.slug === arg)) return openProject(arg);
  const view = head === "gelen-kutusu" ? "inbox" : Object.keys(ROUTES).find((v) => ROUTES[v][0] === head) ?? "dashboard"; // Notlar'ın eski adresi
  if (view === "memories" && STATE.memories.some((m) => m.slug === arg)) return openMemoryInView(arg);
  return switchView(view);
}

function switchView(view) {
  currentView = view;
  document.querySelectorAll(".view").forEach((s) => s.classList.toggle("active", s.id === "view-" + view));
  markNav();
  syncRoute();
  if (view === "memories") setMemoryReading(false);
  $("main").scrollTop = 0;
  if (view === "graph") requestAnimationFrame(syncGraph);
  if (view === "inbox") markLongNotes();
  if (view === "mcp") return loadConnections();
  if (view === "trash") return loadTrashView();
}

function markNav() {
  const slug = currentView === "project" ? currentProject : null;
  const inSide = slug && document.querySelector(`#side-projects [data-slug="${CSS.escape(slug)}"]`);
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const on = inSide ? b === inSide : b.dataset.view === (slug ? "projects" : currentView);
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
}

function openProject(slug) {
  if (!STATE.projects.some((p) => p.slug === slug)) return;
  currentProject = slug;
  switchView("project");
  renderProjectPage();
}

function focusQuickTask() {
  switchView("kanban");
  $("quick-task-title").focus();
}

function focusInbox() {
  switchView("inbox");
  $("inbox-text").focus();
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue("--frame").trim();
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  localStorage.setItem("beyin-tema", next);
}

// Sayfa yeniden açılır; yarım yazı varsa önce onu kaydettirir
function toggleLang() {
  if (agentsDirty() || $("inbox-text").value.trim()) throw new Error(tr("Önce yazdığını kaydet, sonra dili değiştir."));
  localStorage.setItem("mim-dil", LANG === "en" ? "tr" : "en");
  location.reload();
}

function renderAll() {
  // Arka planda yenilenince klavyeyle üstünde durulan düğme kaybolmasın
  const focused = document.activeElement?.closest?.("[data-act]");
  const focusKey = focused && [focused.dataset.act, focused.dataset.args];
  assignHues();
  $("side-projects").innerHTML = STATE.projects.filter((p) => p.status === "aktif").slice(0, 7).map((p) => `
    <button class="nav-btn ${hueClass(p.slug)}" data-slug="${escapeHtml(p.slug)}" ${act("openProject", p.slug)} title="${escapeHtml(p.title)}">${mark}<span>${escapeHtml(p.title)}</span></button>`).join("");
  $("side-projects-title").hidden = !$("side-projects").childElementCount;
  markNav();
  $("vault-path-label").textContent = STATE.vault_path;
  const count = (id, n) => { $(id).textContent = n || ""; };
  count("nav-count-projects", STATE.projects.length);
  count("nav-count-tasks", STATE.stats.open_tasks);
  count("nav-count-memories", STATE.memories.length);
  count("nav-count-inbox", STATE.inbox.length);
  count("nav-count-trash", STATE.trash_count);

  const banner = $("warnings-banner");
  banner.style.display = STATE.warnings.length ? "block" : "none";
  banner.innerHTML = STATE.warnings.map((w) => `<div>${escapeHtml(trServer(w))}</div>`).join("");

  renderDashboard();
  renderInbox();
  renderProjectsView();
  populateProjectDropdowns();
  if (!draggedTaskId) renderKanban();
  renderMemoriesView();
  renderMcpView();
  if (currentView === "project") {
    if (STATE.projects.some((p) => p.slug === currentProject)) renderProjectPage();
    else switchView("projects");
  }
  if (currentView === "graph") syncGraph();
  if (currentView === "trash") run(loadTrashView);
  loadGitInfo();
  if (focusKey && !focused.isConnected) {
    [...document.querySelectorAll(".side [data-act], .view.active [data-act]")]
      .find((el) => el.dataset.act === focusKey[0] && el.dataset.args === focusKey[1])?.focus({ preventScroll: true });
  }
}

const linkedMemories = (p) => STATE.memories.filter((m) => m.projects.some((mp) => fold(mp) === fold(p.title)));

const allProjectTasks = (p) => STATE.tasks.filter((t) => fold(t.project) === fold(p.title));
const projectTasks = (p) => allProjectTasks(p).filter((t) => t.status !== "done").sort((a, b) => urgency(a) - urgency(b));
const gitHtml = (p) => (p.repo_path ? `<div class="git" data-git-slug="${escapeHtml(p.slug)}">${gitLineHtml(p.slug)}</div>` : "");
const ribbon = (p) => `<div class="ribbon" style="--p:${p.progress / 100}" role="img" aria-label="${tr("İlerleme yüzde {0}", p.progress)}" title="${tr("İlerleme %{0}", p.progress)}"><i></i></div>`;
const lengthClass = (text, mid, long) => (text.length > long ? "long" : text.length > mid ? "mid" : "");

// Kod kutularına kopyalama düğmesi ekler
function withCopyButtons(html) {
  let n = 0;
  return html.replace(/<pre>[\s\S]*?<\/pre>/g,
    (pre) => `<div class="codebox">${pre}${iconBtn("copy", tr("Kodu kopyala"), act("copyCode", n++))}</div>`);
}

function copyCode(i) {
  return copyText(document.querySelectorAll(".view.active .codebox pre")[i].textContent, tr("Kod kopyalandı"));
}

// Bu kutu proje sayfasıyla birlikte oluşur, index.html'de yoktur
const projectTaskInput = () => document.querySelector("#project-task");

let showFinished = false; // proje sayfasında biten görevler açık mı
let showHistory = false; // proje sayfasında önceki "nerede kaldım" notları açık mı

function toggleHistory() {
  showHistory = !showHistory;
  renderProjectPage();
}

function historyHtml(p) {
  if (!p.history?.length) return "";
  return `<section class="past">
      <button class="link fold" aria-expanded="${showHistory}" ${act("toggleHistory")}>${icon("next")}${tr("Önceki kayıtlar ({0})", p.history.length)}</button>
      ${showHistory ? p.history.map((h) => `<div><p>${escapeHtml(LANG === "en" ? h.text.replace(" → Sıradaki: ", " → Next: ") : h.text)}</p><span class="meta">${metaLine(who(h.ai), ago(h.at))}</span></div>`).join("") : ""}
    </section>`;
}

function toggleFinished() {
  showFinished = !showFinished;
  renderProjectPage();
}

function renderProjectPage() {
  const p = STATE.projects.find((x) => x.slug === currentProject);
  if (!p) return;
  const tasks = projectTasks(p);
  const finished = allProjectTasks(p).filter((t) => t.status === "done").sort((a, b) => b.updated.localeCompare(a.updated));
  const memories = linkedMemories(p);
  const where = p.where_i_left || tr("Nerede kaldığın henüz yazılmamış.");
  // Arka planda yenilenirse yarım yazılmış görev kaybolmasın
  const old = projectTaskInput();
  const draft = old?.dataset.slug === p.slug ? old.value : "";
  const typing = old && old === document.activeElement;
  $("project-page").innerHTML = `
    <button class="link crumb" ${act("switchView", "projects")}>${icon("back")}${tr("Projeler")}</button>
    <div class="phead">
      <div>
        <h1>${escapeHtml(p.title)}</h1>
        <span class="meta">${metaLine(STATUS_LABELS[p.status] || escapeHtml(p.status), tr("%{0}", p.progress), escapeHtml(p.stack), `${who(p.last_ai)}, ${ago(p.updated)}`)}</span>
      </div>
      <div class="actions">
        ${p.repo_path && !STATE.mcp_url ? `<button class="btn" ${act("openFolder", p.slug)}>${tr("Klasörü aç")}</button>` : ""}
        <button class="btn" ${act("openProjectModal", p.slug)}>${tr("Güncelle")}</button>
        <button class="btn btn-primary" ${act("copyAiHandoff", p.slug)}>${icon("copy")}${tr("AI için özeti kopyala")}</button>
      </div>
    </div>
    <div class="hero spot card ${hueClass(p.slug)}">
      ${ribbon(p)}
      <button ${act("openProjectModal", p.slug)} title="${tr("Güncelle")}"><span>${tr("Nerede kaldım")}</span><strong class="where ${lengthClass(where, 200, 200)}">${escapeHtml(where)}</strong></button>
      <button ${act("openProjectModal", p.slug, "pm-next")} title="${tr("Güncelle")}"><span>${tr("Sıradaki adım")}</span><strong>${escapeHtml(p.next_step || tr("Henüz belirlenmedi."))}</strong></button>
    </div>
    ${historyHtml(p)}
    <div class="pbody">
      <section>
        <div class="head"><h2>${tr("Notlar")}</h2><button class="link" ${act("openProjectModal", p.slug, "pm-body")}>${tr("Düzenle")}</button></div>
        <div class="md">${withCopyButtons(renderMarkdown(p.body))}</div>
      </section>
      <aside>
        <section>
          <div class="head"><h2>${tr("Açık görevler")}${tasks.length ? ` <b>${tasks.length}</b>` : ""}</h2></div>
          <div class="add-line"><input id="project-task" class="field" data-slug="${escapeHtml(p.slug)}" aria-label="${tr("Bu projeye görev ekle")}" placeholder="${tr("Görev yaz, Enter'a bas")}" autocomplete="off" />${iconBtn("plus", tr("Görevi ekle"), act("addProjectTask"))}</div>
          ${tasks.map((t) => taskCardHtml(t, false, false)).join("")}
          ${finished.length ? `<button class="link fold" aria-expanded="${showFinished}" ${act("toggleFinished")}>${icon("next")}${tr("Biten görevler ({0})", finished.length)}</button>` : ""}
          ${showFinished ? finished.slice(0, 20).map((t) => taskCardHtml(t, false, false)).join("") : ""}
        </section>
        <section>
          <div class="head"><h2>${tr("İlgili tecrübeler")}${memories.length ? ` <b>${memories.length}</b>` : ""}</h2><button class="link" ${act("addMemoryFor", p.title)}>${tr("Tecrübe ekle")}</button></div>
          <div class="rows">${memories.map((m) => memoryRowHtml(m)).join("") || `<p class="empty">${tr("Bu projeye bağlı tecrübe yok.")}</p>`}</div>
        </section>
        ${p.repo_path ? `<section><div class="head"><h2>${tr("Klasör")}</h2></div><p class="meta" style="overflow-wrap:anywhere">${escapeHtml(p.repo_path)}</p>${gitHtml(p)}</section>` : ""}
      </aside>
    </div>`;
  projectTaskInput().value = draft;
  if (typing) projectTaskInput().focus({ preventScroll: true });
}

async function addProjectTask() {
  const input = projectTaskInput();
  const title = input.value.trim();
  const p = STATE.projects.find((x) => x.slug === input.dataset.slug);
  if (!title || !p) return input.focus();
  await apiCall("/api/tasks", "POST", { title, project: p.title, ai_model: "Ben" });
  projectTaskInput().value = "";
  await refreshState();
  projectTaskInput()?.focus();
  showToast(tr("Görev eklendi"));
}

const addMemoryFor = (title) => openMemoryModal(null, { projects: [title] });

/* Proje klasörünün son commit bilgisi: ekranı bekletmemek için sonradan doldurulur */
const gitCache = new Map();

function gitLineHtml(slug) {
  const g = gitCache.get(slug)?.info;
  if (!g) return "";
  return `<span title="${escapeHtml(g.commit)}, ${escapeHtml(g.when)}">${tr("Son commit: {0} ({1})", escapeHtml(g.subject), escapeHtml(g.branch))}</span>` +
    (g.dirty ? `<span>${tr("{0} dosya commit'lenmedi", g.dirty)}</span>` : "");
}

async function loadGitInfo() {
  const stale = STATE.projects.filter((p) => p.repo_path && Date.now() - (gitCache.get(p.slug)?.at ?? 0) > 60000);
  for (const p of stale) {
    gitCache.set(p.slug, { at: Date.now(), info: gitCache.get(p.slug)?.info ?? null });
    const res = await apiCall(`/api/projects/${encodeURIComponent(p.slug)}/git`).catch(() => null);
    if (!res) continue;
    gitCache.set(p.slug, { at: Date.now(), info: res.git });
    document.querySelectorAll("[data-git-slug]").forEach((el) => {
      if (el.dataset.gitSlug === p.slug) el.innerHTML = gitLineHtml(p.slug);
    });
  }
}

async function openFolder(slug) {
  await apiCall(`/api/projects/${encodeURIComponent(slug)}/open`, "POST");
  showToast(tr("Klasör açılıyor"));
}

// Küçük olan öne gelir: gecikenler, yaklaşanlar, öncelikliler, gerisi
function urgency(t) {
  const d = parseDate(t.due);
  return d ? dayDiff(d) : { yuksek: 8, dusuk: 900 }[t.priority] ?? 400;
}

function upcomingTasks(limit = 3) {
  const open = STATE.tasks.filter((t) => t.status !== "done");
  const rank = (t) => (t.status === "doing" && !parseDate(t.due) ? 3 : urgency(t));
  return open.sort((a, b) => rank(a) - rank(b)).slice(0, limit);
}

function renderHomeFocus(p) {
  const open = STATE.stats.open_tasks ?? 0;
  const due = `
    <aside class="card due">
      <h2>${tr("Sıradaki görevler")}</h2>
      ${upcomingTasks().map((t) => taskCardHtml(t, false)).join("") || `<p class="empty">${tr("Bekleyen görev yok.")}</p>`}
      <div class="due-foot">${open ? `<button class="link" ${act("switchView", "kanban")}>${tr("Tüm görevler ({0})", open)}</button>` : ""}<button class="link" ${act("focusQuickTask")}>${tr("Görev ekle")}</button></div>
    </aside>`;
  if (!p) {
    $("home-focus").innerHTML = `
      <section class="card hero h0">
        <div class="ribbon" style="--p:0"><i></i></div>
        <p class="where" style="margin-top:0">${STATE.projects.length ? tr("Şu an aktif projen yok.") : tr("İlk projeni ekle, kaldığın yeri burada tutalım.")}</p>
        <div class="actions"><button class="btn btn-primary" ${act("openProjectModal")}>${tr("Proje ekle")}</button><button class="btn" ${act("switchView", "mcp")}>${tr("AI'larını bağla")}</button></div>
      </section>${due}`;
    return;
  }
  const where = p.where_i_left || tr("Nerede kaldığın henüz yazılmamış.");
  $("home-focus").innerHTML = `
    <section class="card hero ${hueClass(p.slug)}">
      ${ribbon(p)}
      <div class="hero-top">
        <button ${act("openProject", p.slug)}>${escapeHtml(p.title)}</button>
        <span class="meta">${metaLine(tr("%{0}", p.progress), who(p.last_ai), ago(p.updated))}</span>
      </div>
      <button class="where ${lengthClass(where, 110, 220)}" title="${tr("Güncelle")}" ${act("openProjectModal", p.slug)}>${escapeHtml(where)}</button>
      <button class="next" title="${tr("Güncelle")}" ${act("openProjectModal", p.slug, "pm-next")}><span>${tr("Sıradaki adım")}</span>${p.next_step ? escapeHtml(p.next_step) : `<i>${tr("Henüz yazılmamış, eklemek için bas.")}</i>`}</button>
      <div class="actions">
        <button class="btn btn-primary" ${act("copyAiHandoff", p.slug)}>${icon("copy")}${tr("AI için özeti kopyala")}</button>
        <button class="btn" ${act("openProjectModal", p.slug)}>${tr("Güncelle")}</button>
        ${p.repo_path && !STATE.mcp_url ? `<button class="btn" ${act("openFolder", p.slug)}>${tr("Klasörü aç")}</button>` : ""}
      </div>
      ${gitHtml(p)}
    </section>${due}`;
}

function memoryRowHtml(m, showProject = false) {
  return `
    <button type="button" ${act("openMemoryInView", m.slug)}>
      <strong>${escapeHtml(m.title)}</strong>
      <span class="meta with-tag">${showProject === true && m.projects.length ? projectTag(m.projects[0]) : ""}<span>${metaLine(category(m.category), who(m.ai_model), ago(m.updated))}</span></span>
    </button>`;
}

// Günlükte adı geçen kayıt duruyorsa adına basınca açılır
function logTitleHtml(title) {
  const hit = resolveNote(title);
  const task = STATE.tasks.find((t) => t.title === title);
  const open = hit?.type === "memory" ? act("openMemoryInView", hit.slug) : hit?.type === "project" ? act("openProject", hit.slug)
    : task ? act("openTaskModal", task.id) : "";
  return open ? `<button ${open}>${escapeHtml(title)}</button>` : `<em>${escapeHtml(title)}</em>`;
}

// Art arda gelen aynı tür işlemler tek satırda toplanır
function logGroups(lines) {
  const groups = [];
  for (const line of lines) {
    const m = line.match(/^\*\*(.+?)\*\*\s+`\[(.+?)\]`\s+(.*)$/);
    const text = (m ? m[3] : line).replace(/\p{Extended_Pictographic}\uFE0F?\s?/gu, "").replace(/\s*\(Nerede kaldım: .*\)\.?$/, ".");
    const [, before, title, after] = text.match(/^((?:[^*]*: )?)\*([^*]+)\*(.*)$/) ?? [null, text, "", ""];
    const kind = [m?.[2], before, after].join("|");
    const last = groups.at(-1);
    if (title && last?.kind === kind) last.more++;
    else {
      const say = (s) => (/^\s*$/.test(s) ? s : trServer(s) + (s.endsWith(" ") ? " " : ""));
      groups.push({ kind, at: m?.[1], who: m?.[2], before: say(before), title, after: say(after), more: 0 });
    }
  }
  return groups;
}

const logRowHtml = (g) => `
  <div>${g.at ? ago(g.at) : "<span></span>"}<span>${g.who ? `<b>${who(g.who)}:</b> ` : ""}${renderInline(g.before)}${g.title ? logTitleHtml(g.title) + (g.after.trim().replace(/^\.$/, "") ? " " : "") : ""}${renderInline(g.more ? g.after.trim().replace(/\.$/, "") : g.after.trim())}${
    g.more ? `, <b>${tr("{0} benzer işlem daha", g.more)}</b>` : ""}</span></div>`;

const HOME_PROJECTS = 4;

function renderDashboard() {
  const active = STATE.projects.filter((p) => p.status === "aktif");
  renderHomeFocus(active[0]);

  const late = STATE.tasks.filter((t) => t.status !== "done" && parseDate(t.due) && dayDiff(parseDate(t.due)) < 0).length;
  const notes = STATE.inbox.length;
  $("home-waiting").innerHTML = (late ? `<button class="late" ${act("switchView", "kanban")}>${tr("{0} görev gecikti", late)}</button>` : "") +
    (notes ? `<button ${act("switchView", "inbox")}>${tr("{0} not bekliyor", notes)}</button>` : "");

  const others = active.slice(1);
  $("home-others").innerHTML = others.length
    ? `<div class="head"><h2>${tr("Diğer aktif projeler")}</h2><button class="link" ${act("switchView", "projects")}>${tr("Tüm projeler ({0})", STATE.projects.length)}</button></div>
      <div class="pcards">${others.slice(0, HOME_PROJECTS).map(projectCardHtml).join("")}</div>`
    : "";
  $("dash-memories-list").innerHTML = STATE.memories.slice(0, 5).map((m) => memoryRowHtml(m, true)).join("") ||
    `<p class="empty">${tr("Bir hatayı çözdüğünde ya da karar aldığında buraya kaydet; bağlı AI'lar da kaydeder.")}</p>`;
  $("dash-memories-all").hidden = !STATE.memories.length;
  $("dash-logs-list").innerHTML = logGroups(STATE.logs).slice(0, 7).map(logRowHtml).join("") || `<p class="empty">${tr("Henüz bir işlem yok.")}</p>`;
}

/* ----------------------------------------------------------------- NOTLAR */
const openNotes = new Set(); // tamamı gösterilen uzun notlar

function renderInbox() {
  $("inbox-list").innerHTML = STATE.inbox.map((n) => `
    <article class="paper ${openNotes.has(n.slug) ? "open" : ""}">
      <div class="md">${renderMarkdown(n.body)}</div>
      <button class="link more" ${act("toggleNote", n.slug)}>${openNotes.has(n.slug) ? tr("Kısalt") : tr("Tamamını göster")}</button>
      <span class="meta">${metaLine(who(n.source), ago(n.updated))}</span>
      <footer>
        <button ${act("inboxToTask", n.slug)}>${icon("board")}${tr("Göreve çevir")}</button>
        <button ${act("inboxToMemory", n.slug)}>${icon("note")}${tr("Tecrübeye çevir")}</button>
        ${iconBtn("trash", tr("Notu sil"), act("deleteInboxNote", n.slug))}
      </footer>
    </article>
  `).join("") || `<p class="empty">${tr("Henüz not yok. Aklına geleni boş kâğıda yaz.")}</p>`;
  markLongNotes();
}

// "Tamamını göster" yalnız sığmayan notlarda çıkar; ölçmek için ekranın açık olması gerekir
function markLongNotes() {
  for (const el of document.querySelectorAll("#inbox-list .paper:not(.open)")) {
    const md = el.querySelector(".md");
    el.classList.toggle("long", md.scrollHeight > md.clientHeight + 4);
  }
}

function toggleNote(slug) {
  if (!openNotes.delete(slug)) openNotes.add(slug);
  renderInbox();
}

async function addInboxNote() {
  const el = $("inbox-text");
  const text = el.value.trim();
  if (!text) return;
  await apiCall("/api/inbox", "POST", { text });
  el.value = "";
  await refreshState();
  showToast(tr("Not kaydedildi"));
}

async function deleteInboxNote(slug) {
  const res = await apiCall(`/api/inbox/${encodeURIComponent(slug)}`, "DELETE");
  await refreshState();
  showToast(tr("Not çöpe taşındı"), { undo: () => restoreTrash(res.trash_id) });
}

async function inboxToTask(slug) {
  const n = STATE.inbox.find((x) => x.slug === slug);
  if (!n) return;
  const extra = n.body.trim().split("\n").filter((l) => l.trim()).length > 1;
  if (extra && !await askConfirm(tr("Not birden fazla satır"), tr("Göreve yalnızca ilk satır yazılacak. Notun tamamı çöp kutusunda kalır, oradan geri alabilirsin."), tr("Göreve çevir"))) return;
  await apiCall("/api/tasks", "POST", { title: n.title, ai_model: "Ben" });
  await apiCall(`/api/inbox/${encodeURIComponent(slug)}`, "DELETE");
  await refreshState();
  showToast(tr("Göreve çevrildi"));
}

function inboxToMemory(slug) {
  const n = STATE.inbox.find((x) => x.slug === slug);
  if (n) openMemoryModal(null, { title: n.title, body: n.body, inboxSlug: slug });
}

/* --------------------------------------------------------------- PROJELER */
function markPill(groupId, value) {
  document.querySelectorAll(`#${groupId} button`).forEach((b) => {
    b.classList.toggle("active", JSON.parse(b.dataset.args)[0] === value);
  });
}

function setProjectFilter(filter) {
  projectFilter = filter;
  renderProjectsView();
}

function taskCountHtml(p) {
  const open = projectTasks(p);
  const late = open.filter((t) => t.due && dayDiff(parseDate(t.due) ?? new Date()) < 0).length;
  return (open.length ? `<span>${tr("{0} açık görev", open.length)}</span>` : "") + (late ? `<span class="late">${tr("{0} gecikti", late)}</span>` : "");
}

const projectTools = (p) => `
  <div class="tools">
    ${iconBtn("copy", tr("AI için özeti kopyala"), act("copyAiHandoff", p.slug))}
    ${p.repo_path && !STATE.mcp_url ? iconBtn("open", tr("Klasörü aç"), act("openFolder", p.slug)) : ""}
    ${iconBtn("edit", tr("Güncelle"), act("openProjectModal", p.slug))}
  </div>`;

// Aktif projeler: ana ekrandaki ayraçlı kartın küçüğü
const projectCardHtml = (p) => `
  <article class="card pcard ${hueClass(p.slug)}" data-slug="${escapeHtml(p.slug)}">
    ${ribbon(p)}
    <header>
      <div><button class="name" ${act("openProject", p.slug)}>${escapeHtml(p.title)}</button>
      ${p.stack ? `<span class="meta">${escapeHtml(p.stack)}</span>` : ""}</div>
      ${projectTools(p)}
    </header>
    <p class="${p.where_i_left ? "" : "none"}">${escapeHtml(p.where_i_left || tr("Nerede kaldığın yazılmamış."))}</p>
    ${p.next_step ? `<div class="then"><span>${tr("Sıradaki adım")}</span><p>${escapeHtml(p.next_step)}</p></div>` : ""}
    <footer><span>${tr("%{0}", p.progress)}</span>${taskCountHtml(p)}<span class="when">${metaLine(who(p.last_ai), ago(p.updated))}</span></footer>
  </article>`;

// Bekleyen ve biten projeler: tek satır
const projectLineHtml = (p) => `
  <div class="pline ${hueClass(p.slug)}" data-slug="${escapeHtml(p.slug)}">
    ${mark}
    <button class="name" ${act("openProject", p.slug)}>${escapeHtml(p.title)}</button>
    <p>${escapeHtml(p.where_i_left)}</p>
    <span class="meta">${metaLine(tr("%{0}", p.progress), ago(p.updated))}</span>
    ${projectTools(p)}
  </div>`;

function renderProjectsView() {
  const groups = Object.keys(STATUS_LABELS).map((st) => [STATUS_LABELS[st], STATE.projects.filter((p) => p.status === st), st]);
  groups.push([tr("Diğer"), STATE.projects.filter((p) => !STATUS_LABELS[p.status]), "diger"]);
  const filled = groups.filter(([, list]) => list.length);
  if (!filled.some(([, , st]) => st === projectFilter)) projectFilter = "all";
  const total = STATE.projects.length;
  $("project-filters").innerHTML = filled.length < 2 ? "" : [[tr("Tümü"), { length: total }, "all"], ...filled].map(([label, list, st]) =>
    `<button class="${st === projectFilter ? "active" : ""}" aria-pressed="${st === projectFilter}" ${act("setProjectFilter", st)}>${label} <b>${list.length}</b></button>`).join("");
  $("all-projects-grid").innerHTML = filled.filter(([, , st]) => projectFilter === "all" || projectFilter === st).map(([label, list, st]) => `
    <section class="group">${filled.length > 1 && projectFilter === "all" ? `<div class="head"><h2>${label}</h2></div>` : ""}
      ${st === "aktif" ? `<div class="pcards">${list.map(projectCardHtml).join("")}</div>` : `<div class="card list">${list.map(projectLineHtml).join("")}</div>`}
    </section>`).join("") || `<p class="empty">${tr("Henüz proje yok. Yukarıdaki Yeni proje düğmesinden ekleyebilirsin.")}</p>`;
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Tailscale adresi http olduğu için tarayıcı yeni pano yolunu kapatır
    const box = document.createElement("textarea");
    box.value = text;
    box.style.cssText = "position:fixed;opacity:0";
    document.body.append(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    if (!ok) throw new Error(tr("Panoya kopyalanamadı. Yeniden dene."));
  }
  showToast(message);
}

async function copyAiHandoff(slug) {
  const p = STATE.projects.find((x) => x.slug === slug);
  if (!p) return;
  const lines = [
    tr("# Proje Bağlam Özeti: {0}", p.title),
    tr("- Teknoloji: {0}", p.stack || "-"),
    tr("- Klasör: {0}", p.repo_path || "-"),
    tr("- İlerleme: %{0} (Son çalışan model: {1})", p.progress, p.last_ai),
    tr("- EN SON NEREDE KALDIM: {0}", p.where_i_left || "-"),
    tr("- SIRADAKİ ADIM: {0}", p.next_step || "-"),
    "", tr("## Proje Notları"), p.body || "-",
  ];
  const tasks = STATE.tasks.filter((t) => t.status !== "done" && fold(t.project) === fold(p.title));
  if (tasks.length) lines.push("", tr("## Açık Görevler"), ...tasks.map((t) => `- ${t.title}${t.due ? tr(" (son tarih {0})", t.due) : ""}`));
  const related = linkedMemories(p);
  if (related.length) {
    lines.push("", tr("## İlgili Geçmiş AI Tecrübeleri"),
      ...related.map((m) => `- **${m.title}** (${m.category}): ${m.body.replace(/\s+/g, " ").slice(0, 220)}`));
  }
  lines.push("", tr("Lütfen bu bağlamı dikkate alarak kaldığımız yerden devam edelim."));
  await copyText(lines.join("\n"), tr("Özet kopyalandı. Devam edeceğin AI'a yapıştır."));
}

/* ----------------------------------------------------------------- KANBAN */
function setOptions(sel, emptyLabel, keepValue) {
  const titles = STATE.projects.map((p) => p.title);
  if (keepValue && !titles.includes(keepValue)) titles.push(keepValue);
  sel.innerHTML = `<option value="">${emptyLabel}</option>` +
    titles.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
  sel.value = keepValue || "";
}

function populateProjectDropdowns() {
  const known = (v) => (STATE.projects.some((p) => p.title === v) ? v : "");
  setOptions($("kanban-project-filter"), tr("Tüm projeler"), known($("kanban-project-filter").value));
  setOptions($("quick-task-project"), tr("Projesiz"), known($("quick-task-project").value));
}

function taskCardHtml(t, movable = true, showProject = true) {
  const done = t.status === "done";
  const label = done ? tr("Yeniden aç") : tr("Tamamla");
  const move = movable && { todo: ["next", tr("Başla"), "doing"], doing: ["back", tr("Yapılacaklara geri al"), "todo"] }[t.status];
  return `
    <div class="task-card ${done ? "done" : ""}" draggable="${movable}" data-task-id="${escapeHtml(t.id)}">
      <button class="tick ${done ? "on" : ""}" ${act("moveTask", t.id, done ? "todo" : "done")} title="${label}" aria-label="${label}: ${escapeHtml(t.title)}">${icon("check")}</button>
      <div>
        <button class="task-open" ${act("openTaskModal", t.id)}>${escapeHtml(t.title)}</button>
        <div class="facts-line">${!movable && t.status === "doing" ? `<span>${tr("Devam ediyor")}</span>` : ""}${done ? "" : dueHtml(t)}${t.priority === "yuksek" && !done ? `<span class="high">${tr("Öncelikli")}</span>` : ""}${showProject ? projectTag(t.project) : ""}</div>
      </div>
      ${!move ? "" : t.status === "todo"
        ? `<button class="start" ${act("moveTask", t.id, move[2])} aria-label="${move[1]}: ${escapeHtml(t.title)}">${move[1]}</button>`
        : iconBtn(move[0], move[1], act("moveTask", t.id, move[2]), "move")}
    </div>`;
}

let showAllDone = false;

function showDone() {
  showAllDone = true;
  renderKanban();
}

function renderKanban() {
  const filter = $("kanban-project-filter").value;
  const tasks = filter ? STATE.tasks.filter((t) => t.project === filter) : STATE.tasks;
  const empty = { todo: tr("Yapılacak görev yok."), doing: tr("Başladığın görev yok."), done: tr("Biten görev yok.") };
  const tabs = $("kanban-tabs").querySelectorAll("b");
  ["todo", "doing", "done"].forEach((st, i) => {
    const list = tasks.filter((t) => t.status === st)
      .sort((a, b) => (st === "done" ? b.updated.localeCompare(a.updated) : urgency(a) - urgency(b)));
    $("count-" + st).textContent = tabs[i].textContent = list.length;
    // Biten görevler yıllar içinde birikir; son 15'i yeter, gerisi istenince açılır
    const cut = st === "done" && !showAllDone ? list.slice(0, 15) : list;
    const col = $("col-" + st);
    const scroll = col.scrollTop;
    col.innerHTML = (cut.map((t) => taskCardHtml(t)).join("") || `<p class="empty">${empty[st]}</p>`) +
      (cut.length < list.length ? `<button class="link" ${act("showDone")}>${tr("Daha eski {0} görevi göster", list.length - cut.length)}</button>` : "");
    col.scrollTop = scroll;
  });
}

// Dar pencerede sütunlar tek tek görünür
function showKanbanCol(st) {
  document.querySelector(".kanban-board").dataset.col = st;
  markPill("kanban-tabs", st);
}

// Süzülen projeden başka bir projeye görev eklenirse görev gözden kaybolmasın
function revealProject(title) {
  const filter = $("kanban-project-filter");
  if (!filter.value || filter.value === title) return;
  filter.value = "";
  renderKanban();
}

function filterKanban() {
  const title = $("kanban-project-filter").value;
  if (title) $("quick-task-project").value = title; // yeni görev de bakılan projeye eklenir
  renderKanban();
}

function quickDue() {
  const when = $("quick-task-when").value;
  if (when === "pick") return $("quick-task-due").value;
  if (!when) return "";
  const d = new Date();
  d.setDate(d.getDate() + Number(when));
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

function syncQuickDue() {
  const pick = $("quick-task-when").value === "pick";
  $("quick-task-due").hidden = !pick;
  if (pick) $("quick-task-due").focus();
  else $("quick-task-due").value = "";
}

async function addQuickTask() {
  const titleEl = $("quick-task-title");
  const title = titleEl.value.trim();
  if (!title) return titleEl.focus();
  const project = $("quick-task-project").value;
  await apiCall("/api/tasks", "POST", {
    title, project, priority: $("quick-task-priority").value, due: quickDue(), ai_model: "Ben",
  });
  titleEl.value = $("quick-task-when").value = "";
  $("quick-task-priority").value = "normal";
  syncQuickDue();
  await refreshState();
  revealProject(project);
  showKanbanCol("todo");
  titleEl.focus();
  showToast(tr("Görev eklendi"));
}

async function moveTask(id, status) {
  const before = STATE.tasks.find((t) => t.id === id)?.status;
  await apiCall(`/api/tasks/${encodeURIComponent(id)}`, "PUT", { status });
  await refreshState();
  if (status === "done" && before) showToast(tr("Görev tamamlandı"), { undo: () => moveTask(id, before) });
}

async function removeTask(id) {
  const res = await apiCall(`/api/tasks/${encodeURIComponent(id)}`, "DELETE");
  await refreshState();
  showToast(tr("Görev çöpe taşındı"), { undo: () => restoreTrash(res.trash_id) });
}

function bindKanbanDrag() {
  const board = document.querySelector(".kanban-board");
  // Kartın boş yerine basmak da görevi açar
  board.addEventListener("click", (ev) => {
    const card = ev.target.closest(".task-card");
    if (card && !ev.target.closest("button")) openTaskModal(card.dataset.taskId);
  });
  board.addEventListener("dragstart", (ev) => {
    const card = ev.target.closest?.(".task-card");
    if (!card) return;
    draggedTaskId = card.dataset.taskId;
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", draggedTaskId);
  });
  board.addEventListener("dragend", () => {
    draggedTaskId = null;
    renderKanban();
  });
  board.querySelectorAll(".kanban-col").forEach((col) => {
    col.addEventListener("dragover", (ev) => {
      if (!draggedTaskId) return;
      ev.preventDefault();
      col.classList.add("drag-over");
    });
    col.addEventListener("dragleave", (ev) => {
      if (!col.contains(ev.relatedTarget)) col.classList.remove("drag-over");
    });
    col.addEventListener("drop", (ev) => {
      ev.preventDefault();
      col.classList.remove("drag-over");
      const id = draggedTaskId;
      draggedTaskId = null;
      if (id && STATE.tasks.find((t) => t.id === id)?.status !== col.dataset.status) run(() => moveTask(id, col.dataset.status));
    });
  });
}

/* ------------------------------------------------------------- TECRÜBELER */
let memoryQuery = "";
let memoryListScroll = 0;

function setMemoryFilter(cat) {
  memoryFilter = cat;
  renderMemoriesView();
}

function setMemoryQuery(text) {
  memoryQuery = text;
  if ($("memory-search").value !== text) $("memory-search").value = text;
  renderMemoriesView();
}

function searchTag(tag) {
  memoryFilter = "all";
  setMemoryReading(false);
  setMemoryQuery(tag);
}

// Dar pencerede liste ile okuma ayrı ekranlardır; geniş pencerede bu sınıfın etkisi yoktur
function setMemoryReading(on) {
  const view = $("view-memories");
  if (view.classList.contains("reading") === on) return;
  if (on) memoryListScroll = $("main").scrollTop;
  view.classList.toggle("reading", on);
  $("main").scrollTop = on ? 0 : memoryListScroll;
}

function closeMemory() {
  setMemoryReading(false);
  $("memories-list-col").querySelector(".active")?.focus();
}

function openMemoryInView(slug) {
  const m = STATE.memories.find((x) => x.slug === slug);
  if (m && !shownMemories().includes(m)) {
    memoryFilter = "all";
    memoryQuery = $("memory-search").value = "";
  }
  selectedMemorySlug = slug;
  switchView("memories");
  setMemoryReading(true);
  renderMemoriesView();
  $("memories-list-col").querySelector(".active")?.scrollIntoView({ block: "nearest" });
}

function selectMemory(slug) {
  selectedMemorySlug = slug;
  setMemoryReading(true);
  renderMemoriesView();
  syncRoute(true);
}

// Listede yukarı/aşağı okları bir sonraki kaydı açar
function stepMemory(ev) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
  const from = ev.target.closest("button");
  if (!step || !from) return;
  ev.preventDefault();
  const rows = [...$("memories-list-col").querySelectorAll("button")];
  const next = rows[rows.indexOf(from) + step];
  if (!next) return;
  next.focus();
  if (getComputedStyle($("memory-detail-col")).display !== "none") next.click();
}

function openWikilink(target) {
  if ($("old-modal").classList.contains("open")) hideModal("old-modal");
  const hit = resolveNote(target);
  if (!hit) return;
  if (hit.type === "agents") return switchView("mcp");
  return hit.type === "memory" ? openMemoryInView(hit.slug) : openProject(hit.slug);
}

function searchedMemories() {
  const words = fold(memoryQuery).split(/\s+/).filter(Boolean);
  if (!words.length) return STATE.memories;
  return STATE.memories.filter((m) => {
    const text = fold([m.title, CATEGORY_LABELS[m.category] || m.category, m.ai_model, ...m.projects, ...m.tags, m.body].join(" "));
    return words.every((w) => text.includes(w));
  });
}

const shownMemories = () => searchedMemories().filter((m) => memoryFilter === "all" || m.category === memoryFilter);

// Listede görünen ilk cümle: başlıklar ve kod atlanır
function memoryExcerpt(m) {
  const text = m.body.replace(/^\s*(`{3,}|~{3,})[\s\S]*?(?:^\s*\1.*$|$(?![\s\S]))/gm, " ").replace(/^\s*#{1,6}\s.*$/gm, " ")
    .replace(/^\s*(?:[-*+]|\d+[.)]|>)\s+(?:\[[ xX]\]\s+)?/gm, "");
  return plain(text).slice(0, 160);
}

function memoryAge(m) {
  const d = parseDate(m.updated);
  const days = d ? -dayDiff(d) : Infinity;
  return days <= 0 ? tr("Bugün") : days === 1 ? tr("Dün") : days < 7 ? tr("Bu hafta") : days < 31 ? tr("Son 30 gün") : tr("Daha eski");
}

function memoryListHtml(list) {
  let age = "";
  return list.map((m) => {
    const head = memoryAge(m) === age ? "" : `<h2>${age = memoryAge(m)}</h2>`;
    const on = m.slug === selectedMemorySlug;
    const more = m.projects.length > 1 ? ` +${m.projects.length - 1}` : "";
    return `${head}
      <button type="button" class="${on ? "active" : ""}" ${on ? 'aria-current="true"' : ""} ${act("selectMemory", m.slug)}>
        <strong>${escapeHtml(m.title)}</strong>
        <span class="peek">${escapeHtml(memoryExcerpt(m))}</span>
        <span class="meta">${m.projects.length ? projectTag(m.projects[0]) + more : ""}<span>${category(m.category)}</span></span>
      </button>`;
  }).join("");
}

// Önce birbirine bağlantı verenler, sonra aynı projeden olanlar
function relatedMemories(m) {
  const linksTo = (a, b) => [...a.body.matchAll(/\[\[([^\]|]+)/g)].some(([, t]) => resolveNote(t)?.slug === b.slug);
  const others = STATE.memories.filter((x) => x.slug !== m.slug);
  const linked = others.filter((x) => linksTo(m, x) || linksTo(x, m));
  const shared = others.filter((x) => !linked.includes(x) && x.projects.some((p) => m.projects.some((q) => fold(p) === fold(q))));
  return [...linked, ...shared].slice(0, 4);
}

function memoryDetailHtml(m) {
  const body = withCopyButtons(renderMarkdown(m.body));
  const projects = m.projects.map((t) => {
    const p = projectByTitle(t);
    return p ? `<button ${act("openProject", p.slug)}>${projectTag(t)}</button>` : projectTag(t);
  }).join("");
  const related = relatedMemories(m);
  return `
    <button class="link crumb back" ${act("closeMemory")}>${icon("back")}${tr("Tüm tecrübeler")}</button>
    <header>
      <div>
        <h2>${escapeHtml(m.title)}</h2>
        <span class="meta">${metaLine(category(m.category), tr("{0} kaydetti", who(m.ai_model)), ago(m.updated))}</span>
        ${projects ? `<div class="homes">${projects}</div>` : ""}
      </div>
      <div class="tools">
        ${iconBtn("edit", tr("Düzenle"), act("openMemoryModal", m.slug))}
        ${iconBtn("trash", tr("Çöpe taşı"), act("deleteMemoryBySlug", m.slug))}
      </div>
    </header>
    <div class="md">${body}</div>
    <footer>
      ${m.tags.length ? `<div class="tags">${m.tags.map((t) => `<button ${act("searchTag", t)} title="${tr("Bu etiketi ara")}">#${escapeHtml(t)}</button>`).join("")}</div>` : ""}
      ${related.length ? `<h3>${tr("İlgili tecrübeler")}</h3><div class="rows">${related.map((x) => `
        <button type="button" ${act("openMemoryInView", x.slug)}><strong>${escapeHtml(x.title)}</strong><span class="meta">${category(x.category)}</span></button>`).join("")}</div>` : ""}
      <div class="path">${escapeHtml(m.file_path.replace(STATE.vault_path + "/", ""))}</div>
    </footer>`;
}

function renderMemoriesView() {
  const found = searchedMemories();
  const cats = [...new Set([...Object.keys(CATEGORY_LABELS), ...STATE.memories.map((m) => m.category)])]
    .filter((c) => STATE.memories.some((m) => m.category === c));
  if (memoryFilter !== "all" && !cats.includes(memoryFilter)) memoryFilter = "all";
  const list = shownMemories();
  if (!list.some((m) => m.slug === selectedMemorySlug)) selectedMemorySlug = list[0]?.slug ?? null;

  const none = !STATE.memories.length;
  $("view-memories").classList.toggle("none", none);
  $("memory-filters").innerHTML = ["all", ...cats].map((c) => `
    <button class="${c === memoryFilter ? "active" : ""}" aria-pressed="${c === memoryFilter}" ${act("setMemoryFilter", c)}>${c === "all" ? tr("Tümü") : category(c)}
      <b>${c === "all" ? found.length : found.filter((m) => m.category === c).length}</b></button>`).join("");

  // Liste yeniden çizilirken yeri ve klavye odağı kaybolmasın
  const col = $("memories-list-col");
  const scroll = col.scrollTop;
  const focused = col.contains(document.activeElement);
  col.innerHTML = memoryListHtml(list) || (none
    ? `<p class="empty">${tr("Henüz tecrübe yok. Çözdüğün bir hatayı ya da aldığın bir kararı kaydet; bağlı AI'lar da buraya yazar.")}</p>`
    : `<p class="empty">${tr("Eşleşen tecrübe yok.")}</p><button class="btn" ${act("clearMemorySearch")}>${tr("Aramayı temizle")}</button>`);
  col.scrollTop = scroll;
  if (focused) col.querySelector(".active")?.focus({ preventScroll: true });

  const m = list.find((x) => x.slug === selectedMemorySlug);
  if (!m) setMemoryReading(false);
  const detail = $("memory-detail-col");
  const top = detail.dataset.slug === m?.slug ? detail.scrollTop : 0;
  detail.innerHTML = m ? memoryDetailHtml(m) : "";
  detail.dataset.slug = m?.slug ?? "";
  detail.scrollTop = top;
}

function clearMemorySearch() {
  memoryFilter = "all";
  setMemoryQuery("");
  $("memory-search").focus();
}

/* -------------------------------------------------------- MCP & AGENTS.MD */
let agentsBase = null; // düzenlemeye başlanan metin; editörle farklıysa taslak var demektir
const agentsDirty = () => agentsBase !== null && $("agents-md-editor").value !== agentsBase;

function renderAgentsNote() {
  const note = $("agents-md-note");
  const dirty = agentsDirty();
  note.style.display = dirty ? "block" : "none";
  note.textContent = dirty && STATE.agents_md !== agentsBase
    ? tr("Kaydedilmemiş yazın var ve dosya bu sırada diskte değişti. Kaydederken sorulacak.")
    : tr("Kaydedilmemiş değişiklik var");
}

const AI_TOOLS = {
  "claude-code": ["Claude Code", "cli"], codex: ["Codex", "toml"], antigravity: ["Antigravity", "json"],
  cursor: ["Cursor", "json"], "claude-desktop": ["Claude Desktop", "json"],
};
const AI_STATES = {
  bagli: tr("Bağlandı"), bekliyor: tr("Ayarı hazır, henüz hiç bağlanmadı"), yok: tr("Bağlı değil"), yeni: tr("Henüz hiç bağlanmadı"), "kurulu-degil": tr("Bu bilgisayarda bulunamadı"), kapali: tr("Eklenmiş ama kapalı"),
  eski: tr("Uygulamanın eski yerini gösteriyor"), "baska-kasa": tr("Başka bir kasaya bağlı"), okunamadi: tr("Ayar dosyası okunamadı"),
};
let connections = [];
let openTool = null; // kurulum adımları açık olan araç

// Kasa uygulamanın yanında değilse araca yerini de söylemek gerekir; yoksa başka kasaya yazar
function setupText(kind) {
  const url = STATE.mcp_url;
  if (url) {
    if (kind === "cli") return `claude mcp add --transport http --scope user ai-ikinci-beyin ${url}`;
    if (kind === "toml") return `[mcp_servers.ai-ikinci-beyin]\nurl = ${JSON.stringify(url)}`;
    const key = openTool === "antigravity" ? "serverUrl" : "url";
    return JSON.stringify({ mcpServers: { "ai-ikinci-beyin": { [key]: url } } }, null, 2);
  }
  const path = STATE.mcp_server_path;
  const vault = STATE.vault_path === path.replace(/mcp_server\.py$/, "vault") ? null : STATE.vault_path;
  const quote = (s) => `'${s.replace(/'/g, "'\\''")}'`;
  if (kind === "cli") {
    return `claude mcp add --scope user ai-ikinci-beyin${vault ? ` -e ${quote("IKINCI_BEYIN_VAULT=" + vault)}` : ""} -- python3 ${quote(path)}`;
  }
  if (kind === "toml") {
    return `[mcp_servers.ai-ikinci-beyin]\ncommand = "python3"\nargs = [${JSON.stringify(path)}]` +
      (vault ? `\nenv = { IKINCI_BEYIN_VAULT = ${JSON.stringify(vault)} }` : "");
  }
  const entry = { command: "python3", args: [path], ...(vault && { env: { IKINCI_BEYIN_VAULT: vault } }) };
  return JSON.stringify({ mcpServers: { "ai-ikinci-beyin": entry } }, null, 2);
}

function setupHtml(c) {
  const kind = AI_TOOLS[c.id][1];
  const file = `<code>${escapeHtml(c.config)}</code>`;
  const renew = c.status === "eski" || c.status === "baska-kasa";
  const add = {
    cli: [renew && tr("Önce eskisini kaldır: <code>claude mcp remove --scope user ai-ikinci-beyin</code>"), tr("Bu komutu terminalde bir kez çalıştır:")],
    toml: [tr("{0} dosyasını aç.", file), renew ? tr("Eski <code>ai-ikinci-beyin</code> bölümünün yerine bunu yaz:") : tr("Bunu dosyanın sonuna ekle:")],
    json: [tr("{0} dosyasını aç, yoksa oluştur.", file), renew
      ? tr("Bunu yapıştır. Dosyada başka araçlar varsa yalnız <code>\"ai-ikinci-beyin\"</code> bölümünü eskisinin yerine yaz:")
      : tr("Bunu yapıştır. Dosyada başka araçlar varsa yalnız <code>\"ai-ikinci-beyin\"</code> bölümünü onların yanına ekle:")],
  };
  if (STATE.mcp_url) add[kind].unshift(tr("Bunu, aracı kullandığın her bilgisayarda bir kez yap. O bilgisayarda Tailscale açık olmalı."));
  else if (c.status === "bekliyor") return `<div class="setup"><p class="hint">${tr("Ayar {0} dosyasında hazır. {1} uygulamasını kapatıp aç. İlk bağlandığında burada işaretlenir.", file, AI_TOOLS[c.id][0])}</p></div>`;
  else if (c.status === "bagli") return `<div class="setup"><p class="hint">${tr("Yapman gereken bir şey yok. Ayar {0} dosyasında duruyor.", file)}</p></div>`;
  else if (c.status === "okunamadi") return `<div class="setup"><p class="hint">${tr("{0} dosyasında yazım hatası var ya da dosya açılamıyor. Düzelttikten sonra yukarıdaki “Hafızayı dene”ye bas.", file)}</p></div>`;
  else if (c.status === "kapali") return `<div class="setup"><p class="hint">${tr("{0} dosyasında <code>ai-ikinci-beyin</code> kapatılmış. {1} satırını silince açılır.", file, kind === "toml" ? "<code>enabled = false</code>" : "<code>\"disabled\": true</code>")}</p></div>`;
  const steps = add[kind];
  return `
    <div class="setup">
      <ol>${steps.filter(Boolean).map((s) => `<li>${s}</li>`).join("")}</ol>
      <div class="codebox"><pre><code>${escapeHtml(setupText(kind))}</code></pre>${iconBtn("copy", tr("Kopyala"), act("copySetup", kind))}</div>
      <p class="hint">${tr("Sonra {0} uygulamasını kapatıp aç.", AI_TOOLS[c.id][0])}</p>
    </div>`;
}

function renderAiTools() {
  // Bağlı olanlar üstte, bu bilgisayarda olmayanlar altta
  const rank = (c) => (c.status === "bagli" ? 0 : c.status === "kurulu-degil" ? 2 : 1);
  const waits = (c) => c.status === "bekliyor";
  $("ai-tools").innerHTML = [...connections].sort((a, b) => rank(a) - rank(b)).filter((c) => AI_TOOLS[c.id]).map((c) => {
    const on = c.status === "bagli";
    const warn = !on && !["yok", "yeni", "kurulu-degil", "bekliyor"].includes(c.status);
    const open = openTool === c.id;
    return `
      <div class="ai-tool ${on ? "on" : ""}">
        <span class="lamp" aria-hidden="true">${on ? icon("check") : ""}</span>
        <div><strong>${AI_TOOLS[c.id][0]}</strong>
          <span class="meta ${warn ? "late" : ""}">${metaLine(AI_STATES[c.status] ?? escapeHtml(c.status), c.last_used ? tr("son {0}", ago(c.last_used)) : "")}</span></div>
        <button class="${on || waits(c) || c.status === "kurulu-degil" ? "link" : "btn"}" aria-expanded="${open}" ${act("toggleTool", c.id)}>${open ? tr("Kapat") : on ? tr("Nerede?") : waits(c) ? tr("Ne yapmalıyım?") : warn ? tr("Düzelt") : tr("Bağla")}</button>
        ${open ? setupHtml(c) : ""}
      </div>`;
  }).join("") || `<p class="empty">${tr("Araçlara bakılıyor…")}</p>`;
}

async function loadConnections() {
  try {
    connections = (await apiCall("/api/connections")).items;
  } catch (err) {
    if (err.status !== 404) throw err;
    $("ai-tools").innerHTML = `<p class="empty">${tr("Bu ekran yenilendi. Görmek için uygulamayı kapatıp yeniden aç.")}</p>`;
    return;
  }
  renderAiTools();
}

function toggleTool(id) {
  openTool = openTool === id ? null : id;
  renderAiTools();
}

const copySetup = (kind) => copyText(setupText(kind), tr("Kopyalandı"));

async function tryConnection() {
  showToast(tr("Deneniyor…"));
  const res = await apiCall("/api/connections/try", "POST");
  if (!res.ok) throw new Error(tr("Hafıza sunucusu yanıt vermedi. Uygulamayı kapatıp yeniden aç, sonra bir daha dene."));
  await loadConnections();
  showToast(tr("Mim'in hafızası çalışıyor"));
}

function renderMcpView() {
  if (!agentsDirty()) {
    agentsBase = STATE.agents_md;
    if ($("agents-md-editor").value !== agentsBase) $("agents-md-editor").value = agentsBase;
    agentsBase = $("agents-md-editor").value;
  }
  $("agents-md-view").innerHTML = renderMarkdown(STATE.agents_md.replace(/^# .*\n+/, "").replace(/\p{Extended_Pictographic}\uFE0F?\s?/gu, ""));
  renderAgentsNote();
  renderAiTools();
  if (currentView === "mcp") run(loadConnections);
}

function setAgentsEditing(on) {
  $("agents-box").classList.toggle("editing", on);
}

function editAgentsMd() {
  setAgentsEditing(true);
  $("agents-md-editor").focus();
  $("agents-md-editor").setSelectionRange(0, 0);
}

async function cancelAgentsMd() {
  if (agentsDirty() && !await askConfirm(tr("Değişiklikler silinsin mi?"), tr("Kurallarda yaptığın değişiklikler kaydedilmedi."), tr("Değişiklikleri sil"))) return;
  agentsBase = null;
  renderMcpView();
  setAgentsEditing(false);
}

async function saveAgentsMd() {
  const content = $("agents-md-editor").value;
  try {
    await apiCall("/api/agents-md", "PUT", { content, expected: { content: agentsBase } });
  } catch (err) {
    if (err.status !== 409) throw err;
    if (!await askConfirm(tr("AGENTS.md sen yazarken değişti"), tr("Dosyanın diskteki hali senin başladığın halden farklı. Senin yazdığın onun yerine geçsin mi?"), tr("Benimkini kaydet"))) return;
    await apiCall("/api/agents-md", "PUT", { content });
  }
  agentsBase = content;
  setAgentsEditing(false);
  await refreshState();
  renderAgentsNote();
  showToast(tr("Kurallar kaydedildi"));
}

/* ------------------------------------------------------------ ÇÖP & YEDEK */
const HISTORY_STEP = 5;
const TRASH_FIRST = 6; // uzun çöp listesi eski sürümleri aşağı itmesin
let trashAll = false;
let historyItems = [];
let historyShown = HISTORY_STEP;

async function loadTrashView() {
  const [trash, backup, past] = await Promise.all([apiCall("/api/trash"), apiCall("/api/backup"), apiCall("/api/backup/history")]).catch((err) => {
    if (err.status === 404) $("backup-status").textContent = tr("Bu ekran yenilendi. Görmek için uygulamayı kapatıp yeniden aç.");
    throw err.status === 404 ? new Error(tr("Uygulamayı kapatıp yeniden aç.")) : err;
  });
  const n = trash.items.length;
  $("trash-title").textContent = n ? tr("Silinenler ({0})", n) : tr("Silinenler");
  $("trash-list").innerHTML = (trashAll ? trash.items : trash.items.slice(0, TRASH_FIRST)).map((t) => `
    <div class="row">
      <button class="open" ${act("openTrashItem", t.id)}><strong>${escapeHtml(t.title)}</strong><span class="meta">${metaLine(TRASH_KINDS[t.kind] || escapeHtml(t.kind), tr("{0} silindi", ago(t.deleted_at)))}</span></button>
      <button class="btn" ${act("restoreTrash", t.id)}>${RESTORE}</button>
    </div>
  `).join("") || `<p class="empty">${tr("Çöp kutusu boş. Sildiğin her şey önce buraya gelir.")}</p>`;
  $("trash-more").hidden = trashAll || n <= TRASH_FIRST;
  $("trash-more").textContent = tr("Hepsini göster ({0})", n);
  $("empty-trash-btn").style.display = n ? "" : "none";
  $("backup-status").innerHTML = backup.error
    ? `<span class="late">${tr("Son yedek alınamadı.")}</span> ${escapeHtml(trServer(backup.error))}`
    : {
      otomatik: `${tr("Açık, 5 dakikada bir bakıp değişeni kaydediyor.")} <strong>${tr("Son yedek {0}.", ago(backup.last))}</strong>`,
      kullanici: tr("Kayıt klasöründe senin kurduğun bir git deposu var. Uygulama ona karışmıyor, yedeği sen yönetiyorsun."),
      kurulmadi: tr("Henüz yedek alınmadı."),
      yok: tr("Git kurulu olmadığı için otomatik yedek alınamıyor."),
    }[backup.mode];
  $("backup-now").hidden = backup.mode === "kullanici" || backup.mode === "yok";
  $("copy-status").innerHTML = tr("Otomatik yedek aynı diskte durur, disk bozulursa o da gider. Çıkan zip dosyasını USB belleğe ya da buluta koy.") + " " +
    `<strong>${backup.copied ? `${tr("Son kopya {0}:", ago(backup.copied))}</strong> <code>${escapeHtml(backup.copy_path)}</code>` : `${tr("Henüz kopya çıkarmadın.")}</strong>`}`;
  historyItems = past.items;
  renderHistory();
}

function renderHistory() {
  $("history-box").hidden = !historyItems.length;
  $("history-list").innerHTML = historyItems.slice(0, historyShown).map((v) => `
    <div class="version"><span class="meta">${ago(v.at)}</span><div>${v.records.map((r) => `
      <button class="open" ${act("openOldVersion", r.version, r.path, v.at)}><strong>${escapeHtml(r.kind === "kurallar" ? tr("Ortak kurallar") : r.title)}</strong><span class="meta">${metaLine(r.kind === "kurallar" ? tr("Kurallar") : TRASH_KINDS[r.kind], trServer(r.change))}</span></button>`).join("")}</div></div>`).join("");
  $("history-more").hidden = historyItems.length <= historyShown;
}

function showAllTrash() {
  trashAll = true;
  return loadTrashView();
}

function moreHistory() {
  historyShown += HISTORY_STEP * 2;
  renderHistory();
}

function showOld(title, when, item, foot) {
  const part = (label, text) => (text ? `<h3>${label}</h3><p>${escapeHtml(text)}</p>` : "");
  $("old-title").textContent = title;
  $("old-when").innerHTML = when;
  $("old-body").innerHTML = part(tr("Nerede kaldım"), item.where_i_left) + part(tr("Sıradaki adım"), item.next_step) +
    (item.body?.trim() ? renderMarkdown(item.body) : item.where_i_left || item.next_step ? "" : `<p class="empty">${tr("İçinde başka yazı yok.")}</p>`);
  $("old-foot").innerHTML = foot;
  if (!$("old-modal").classList.contains("open")) showModal("old-modal");
  $("old-foot").lastElementChild.focus();
}

async function openTrashItem(id) {
  const t = await apiCall(`/api/trash/item?id=${encodeURIComponent(id)}`);
  const when = metaLine(TRASH_KINDS[t.kind], t.project && escapeHtml(t.project), t.due && tr("son tarih {0}", escapeHtml(t.due)), tr("{0} silindi", ago(t.deleted_at)));
  showOld(t.title, when, t, `<button class="link danger" ${act("deleteForever", id, t.title)}>${tr("Kalıcı sil")}</button><button class="btn btn-primary" ${act("restoreTrash", id)}>${RESTORE}</button>`);
}

async function deleteForever(id, title) {
  if (!await askConfirm(tr("Kalıcı olarak silinsin mi?"), tr("“{0}” çöp kutusundan da kalkar, buradan geri alınamaz. Yedekteki eski sürümlerde izi kalabilir.", title), tr("Kalıcı sil"))) return;
  await apiCall("/api/trash/delete", "POST", { id });
  hideModal("old-modal");
  await refreshState();
  await loadTrashView();
  showToast(tr("Kalıcı olarak silindi"));
}

async function openOldVersion(version, path, at) {
  const old = await apiCall(`/api/backup/version?v=${encodeURIComponent(version)}&path=${encodeURIComponent(path)}`);
  const state = old.same ? tr("şu anki hâliyle aynı") : old.exists ? tr("şu anki hâlinden farklı") : tr("bu kayıt artık yok");
  showOld(old.title, metaLine(tr(version.endsWith("^") ? "{0} silinmeden önceki hâli" : "{0} yedeğindeki hâli", `${shortDate(parseDate(at))} ${at.slice(11)}`), state), old,
    `<button class="btn" ${act("closeModal", "old-modal")}>${tr("Kapat")}</button>` +
    (old.same ? "" : `<button class="btn btn-primary" ${act("restoreVersion", version, path)}>${old.exists ? tr("Bu hâline döndür") : tr("Kaydı geri getir")}</button>`));
}

async function restoreVersion(version, path) {
  const res = await apiCall("/api/backup/restore", "POST", { version, path });
  hideModal("old-modal");
  await refreshState();
  if (currentView === "trash") await loadTrashView();
  showToast(tr("Eski hâline döndü: {0}", res.title), res.undo ? { undo: () => restoreVersion(res.undo, path) } : {});
}

async function exportCopy() {
  showToast(tr("Kopya hazırlanıyor…"));
  const res = await apiCall("/api/backup/copy", "POST");
  await loadTrashView();
  showToast(tr("Kopya hazır, {0} dosya", res.count));
}

async function restoreTrash(id) {
  const res = await apiCall("/api/trash/restore", "POST", { id });
  if ($("old-modal").classList.contains("open")) hideModal("old-modal");
  await refreshState();
  if (currentView === "trash") await loadTrashView();
  showToast(tr("Geri alındı: {0}", res.title));
}

async function emptyTrash() {
  if (!await askConfirm(tr("Çöp kutusu boşaltılsın mı?"), tr("{0} kayıt kalıcı olarak silinir, buradan geri alınamaz. Yedekteki eski sürümlerde izleri kalabilir.", STATE.trash_count), tr("Boşalt"))) return;
  await apiCall("/api/trash", "DELETE");
  await refreshState();
  await loadTrashView();
  showToast(tr("Çöp kutusu boşaltıldı"));
}

async function backupNow() {
  const res = await apiCall("/api/backup", "POST");
  await loadTrashView();
  if (!res.ok) throw new Error(trServer(res.error) || tr("Yedek alınamadı."));
  showToast(res.changed ? tr("Yedek alındı") : tr("Yedek zaten güncel"));
}

/* --------------------------------------------------------------- MODALLAR */
const forms = {}; // modal id → { base: açılıştaki değerler, read(): şimdiki değerler, ... }
let focusBefore = null;

function showModal(id, focusId) {
  if (!document.querySelector(".modal-backdrop.open")) focusBefore = document.activeElement;
  $(id).classList.add("open");
  document.querySelectorAll(".side, .main").forEach((el) => { el.inert = true; });
  $(id).inert = false;
  document.querySelectorAll(".modal-backdrop.open").forEach((m) => { if (m.id !== id) m.inert = true; });
  $(focusId)?.focus();
}

function hideModal(id) {
  $(id).classList.remove("open");
  const rest = [...document.querySelectorAll(".modal-backdrop.open")];
  rest.forEach((m) => { m.inert = false; });
  if (!rest.length) {
    document.querySelectorAll(".side, .main").forEach((el) => { el.inert = false; });
    if (focusBefore?.isConnected) focusBefore.focus();
  }
}

const formDirty = (id) => Boolean(forms[id]) && !same(forms[id].read(), forms[id].initial);

async function closeModal(id) {
  if (formDirty(id) && !await askConfirm(tr("Kaydetmeden kapatılsın mı?"), tr("Yazdıkların kaybolacak."), tr("Kapat, kaydetme"))) return;
  delete forms[id];
  hideModal(id);
}

function openForm(id, focusId, form) {
  forms[id] = form;
  form.initial = form.read();
  showModal(id, focusId);
}

function finishForm(id) {
  delete forms[id];
  hideModal(id);
}

// Listede olmayan bir değer (ör. MCP'den gelen model adı) kaybolmasın diye seçenek olarak eklenir
function setSelect(id, value) {
  const sel = $(id);
  sel.querySelectorAll("option[data-extra]").forEach((o) => o.remove());
  if (value && ![...sel.options].some((o) => o.value === value)) {
    const opt = new Option(value, value);
    opt.dataset.extra = "1";
    sel.add(opt);
  }
  sel.value = value;
}

function readProjectForm() {
  return {
    title: $("pm-title").value.trim(), status: $("pm-status").value, progress: Number($("pm-progress").value),
    last_ai: $("pm-last-ai").value, where_i_left: $("pm-where").value.trim(), next_step: $("pm-next").value.trim(),
    stack: $("pm-stack").value.trim(), repo_path: $("pm-repo").value.trim(), body: $("pm-body").value.replace(/^\n+|\n+$/g, ""),
  };
}

function openProjectModal(slug = null, focus = slug ? "pm-where" : "pm-title") {
  const p = slug ? STATE.projects.find((x) => x.slug === slug) : {
    title: "", status: "aktif", progress: 0, last_ai: "Ben", where_i_left: "", next_step: "", stack: "", repo_path: "",
    body: tr("## Proje Özeti\n\n## Mimari Notlar\n- "),
  };
  if (!p) return;
  $("project-modal-title").textContent = slug ? p.title : tr("Yeni proje");
  // Güncellerken önce nerede kaldığın sorulur; seyrek değişen bilgiler kapalı durur
  const more = $("pm-more");
  if (slug) more.querySelector("summary").after($("pm-title-box"));
  else more.parentElement.prepend($("pm-title-box"));
  $("pm-more-label").textContent = slug ? tr("Ad, teknolojiler, klasör, notlar") : tr("Teknolojiler, klasör, notlar");
  more.open = focus === "pm-body";
  $("pm-title").value = p.title;
  setSelect("pm-status", p.status);
  $("pm-progress").value = p.progress;
  $("pm-prog-val").textContent = p.progress;
  setSelect("pm-last-ai", p.last_ai);
  $("pm-where").value = p.where_i_left;
  $("pm-next").value = p.next_step;
  $("pm-stack").value = p.stack;
  $("pm-repo").value = p.repo_path;
  $("pm-body").value = p.body;
  $("pm-delete-btn").style.display = slug ? "inline-flex" : "none";
  openForm("project-modal", focus, { slug, base: p, read: readProjectForm });
}

async function submitProjectForm() {
  const { slug, base, read } = forms["project-modal"];
  const data = read();
  if (!data.title) throw new Error(tr("Lütfen proje adını yaz."));
  const saved = slug
    ? await saveChanges(`/api/projects/${encodeURIComponent(slug)}`, data, base)
    : await apiCall("/api/projects", "POST", data);
  if (!saved) return;
  finishForm("project-modal");
  gitCache.delete(saved.slug);
  await refreshState();
  showToast(tr("Proje kaydedildi"));
}

async function deleteCurrentProject() {
  const { slug, base } = forms["project-modal"];
  if (!await askConfirm(tr("Proje silinsin mi?"), tr("\"{0}\" çöp kutusuna taşınacak. Bağlı tecrübeler ve görevler silinmez.", base.title), tr("Çöpe taşı"))) return;
  const res = await apiCall(`/api/projects/${encodeURIComponent(slug)}`, "DELETE");
  finishForm("project-modal");
  await refreshState();
  showToast(tr("Proje çöpe taşındı"), { undo: () => restoreTrash(res.trash_id) });
}

function readMemoryForm() {
  return {
    title: $("mm-title").value.trim(), category: $("mm-category").value, ai_model: $("mm-ai").value,
    projects: [...document.querySelectorAll("#mm-projects input:checked")].map((c) => c.value),
    tags: [...new Set($("mm-tags").value.split(",").map((t) => t.trim().replace(/^#+/, "").trim()).filter(Boolean))],
    body: $("mm-body").value.replace(/^\n+|\n+$/g, ""),
  };
}

function openMemoryModal(slug = null, draft = {}) {
  const m = slug ? STATE.memories.find((x) => x.slug === slug) : {
    title: draft.title ?? "", category: "hata-cozumu", ai_model: "Ben", projects: draft.projects ?? [], tags: [],
    body: draft.body ?? tr("## Yaşanan Sorun / Bağlam\n\n## Öğrenilen Çözüm\n"),
  };
  if (!m) return;
  $("memory-modal-title").textContent = slug ? tr("Tecrübeyi düzenle") : tr("Yeni tecrübe");
  $("mm-title").value = m.title;
  setSelect("mm-category", m.category);
  setSelect("mm-ai", m.ai_model);
  // Önce nottaki sıra, sonra diğer projeler; kasada artık olmayan adlar da korunur
  const names = [...m.projects, ...STATE.projects.map((p) => p.title).filter((t) => !m.projects.includes(t))];
  $("mm-projects").innerHTML = names.map((n) => `
    <label><input type="checkbox" value="${escapeHtml(n)}" ${m.projects.includes(n) ? "checked" : ""}> ${escapeHtml(n)}</label>
  `).join("") || `<span>${tr("Henüz proje yok")}</span>`;
  $("mm-tags").value = m.tags.join(", ");
  $("mm-body").value = m.body;
  openForm("memory-modal", "mm-title", { slug, base: m, read: readMemoryForm, inboxSlug: draft.inboxSlug });
}

async function submitMemoryForm() {
  const { slug, base, read, inboxSlug } = forms["memory-modal"];
  const data = read();
  if (!data.title) throw new Error(tr("Lütfen bir başlık gir."));
  const saved = slug
    ? await saveChanges(`/api/memories/${encodeURIComponent(slug)}`, data, base)
    : await apiCall("/api/memories", "POST", data);
  if (!saved) return;
  if (inboxSlug) await apiCall(`/api/inbox/${encodeURIComponent(inboxSlug)}`, "DELETE");
  finishForm("memory-modal");
  selectedMemorySlug = saved.slug;
  await refreshState();
  renderMemoriesView();
  showToast(tr("Tecrübe kaydedildi"));
}

async function deleteMemoryBySlug(slug) {
  const m = STATE.memories.find((x) => x.slug === slug);
  if (!m || !await askConfirm(tr("Tecrübe notu silinsin mi?"), tr("\"{0}\" çöp kutusuna taşınacak.", m.title), tr("Çöpe taşı"))) return;
  const res = await apiCall(`/api/memories/${encodeURIComponent(slug)}`, "DELETE");
  await refreshState();
  showToast(tr("Tecrübe notu çöpe taşındı"), { undo: () => restoreTrash(res.trash_id) });
}

function readTaskForm() {
  return {
    title: $("tm-title").value.trim(), project: $("tm-project").value, status: $("tm-status").value,
    priority: $("tm-priority").value, due: $("tm-due").value,
  };
}

function openTaskModal(id) {
  const t = STATE.tasks.find((x) => x.id === id);
  if (!t) return;
  $("tm-title").value = t.title;
  setOptions($("tm-project"), tr("Projesiz"), t.project);
  setSelect("tm-status", t.status);
  setSelect("tm-priority", t.priority);
  $("tm-due").value = t.due;
  renderDueHint();
  openForm("task-modal", "tm-title", { id, base: t, read: readTaskForm });
}

// Tarih kutusunun biçimi sisteme göre değişir; altında Türkçesi yazar
function renderDueHint() {
  const d = parseDate($("tm-due").value);
  $("tm-due-hint").innerHTML = d
    ? `${escapeHtml(d.toLocaleDateString(LOCALE, { day: "numeric", month: "long", weekday: "long" }))} <button class="link" ${act("clearDue")}>${tr("Tarihi kaldır")}</button>`
    : tr("Tarih yok");
}

function clearDue() {
  $("tm-due").value = "";
  renderDueHint();
}

async function deleteCurrentTask() {
  const { id } = forms["task-modal"];
  finishForm("task-modal");
  await removeTask(id);
}

async function submitTaskForm() {
  const { id, base, read } = forms["task-modal"];
  const data = read();
  if (!data.title) throw new Error(tr("Görev başlığı boş olamaz."));
  if (!await saveChanges(`/api/tasks/${encodeURIComponent(id)}`, data, base)) return;
  finishForm("task-modal");
  await refreshState();
  showToast(tr("Görev kaydedildi"));
}

/* ------------------------------------------------------------ GLOBAL ARAMA */
let searchTimer = null;
let searchSeq = 0;

function openSearch() {
  closeSearch();
  renderQuickActions();
  showModal("search-modal", "global-search");
}

function closeSearch() {
  searchSeq++;
  clearTimeout(searchTimer);
  $("global-search").value = "";
}

// Arama özetinde Markdown işaretleri okunmaz, düz metin gösterilir
const plain = (text) => String(text ?? "").replace(/```\w*|`|\*\*|\[\[|\]\]|(^|\s)#{1,6}(?=\s)/g, "$1").replace(/\s+/g, " ").trim();

const resultHtml = (attrs, title, sub = "", hue = null) =>
  `<button type="button" role="option" tabindex="-1" class="${hue ?? ""}" ${attrs}><strong>${hue === null ? "" : mark}${escapeHtml(title)}</strong>${sub ? `<span>${escapeHtml(sub)}</span>` : ""}</button>`;

// Arama boşken en sık yapılanlar
function renderQuickActions() {
  const active = STATE.projects.filter((p) => p.status === "aktif").slice(0, 5);
  showResults(
    (active.length ? `<h3>${tr("Projeye git")}</h3>` + active.map((p) => resultHtml(act("openProject", p.slug), p.title, "", hueClass(p.slug))).join("") : "") +
    `<h3>${tr("Ekle")}</h3>` + resultHtml(act("focusQuickTask"), tr("Yeni görev")) + resultHtml(act("focusInbox"), tr("Yeni not")) +
    resultHtml(act("openMemoryModal"), tr("Yeni tecrübe")) + resultHtml(act("openProjectModal"), tr("Yeni proje")));
}

function showResults(html) {
  $("search-results-banner").innerHTML = html;
  $("search-results-banner").scrollTop = 0;
  $("search-results-banner").querySelectorAll("button").forEach((b, i) => { b.id = "sonuc-" + i; });
  pickResult(0);
}

function pickResult(step) {
  const all = [...$("search-results-banner").querySelectorAll("button")];
  const now = all.findIndex((b) => b.classList.contains("on"));
  const next = all.length ? (Math.max(now, 0) + step + all.length) % all.length : -1;
  all.forEach((b, i) => {
    b.classList.toggle("on", i === next);
    b.setAttribute("aria-selected", String(i === next));
  });
  if (next >= 0) {
    $("global-search").setAttribute("aria-activedescendant", all[next].id);
    if (step) all[next].scrollIntoView({ block: "nearest" });
  } else $("global-search").removeAttribute("aria-activedescendant");
}

async function handleGlobalSearch() {
  const seq = ++searchSeq;
  const q = $("global-search").value.trim();
  if (!q) return renderQuickActions();
  const res = await apiCall(`/api/search?q=${encodeURIComponent(q)}`);
  if (seq !== searchSeq) return; // daha yeni bir arama başladı, eski sonucu gösterme
  const group = (label, items, attrs, sub, hue = () => null) =>
    (items.length ? `<h3>${label}</h3>` + items.slice(0, 6).map((x) => resultHtml(attrs(x), x.title, sub(x), hue(x))).join("") : "");
  const html =
    group(tr("Projeler"), res.projects, (p) => act("openProject", p.slug), (p) => plain(p.where_i_left), (p) => hueClass(p.slug)) +
    group(tr("Tecrübeler"), res.memories, (m) => act("openMemoryInView", m.slug), (m) => plain(m.snippet)) +
    group(tr("Görevler"), res.tasks, (t) => act("openTaskModal", t.id), (t) => t.project) +
    group(tr("Notlar"), res.inbox, () => act("switchView", "inbox"), (n) => plain(n.snippet));
  showResults(html
    ? (res.partial ? `<p>${tr("Kelimelerin hepsi birlikte geçmiyor, en yakın sonuçlar:")}</p>` : "") + html
    : `<p>${tr("\"{0}\" için sonuç yok.", escapeHtml(q))}</p>`);
}

/* ----------------------------------------------------------------- HARİTA */
/*
 * Düğümler HTML düğmesi, çizgiler SVG'dir: yazı net kalır, klavyeyle gezilir, renkler temadan gelir.
 * Yerleşim bir kerede hesaplanır ve durur; boşta işlemci harcamaz.
 * Elle taşınan düğümlerin yeri localStorage'da saklanır.
 */
const MAP_KEY = "beyin-harita";
const MAP_FAR = 0.62; // bundan uzakta küçük yazılar gizlenir
const MAP_TASKS = 6; // bir projenin çevresinde en çok bu kadar görev durur, gerisi "+N" olur
const graph = {
  nodes: new Map(), edges: [], halos: [], pos: new Map(), pins: {}, hidden: new Set(),
  x: 0, y: 0, z: 1, w: 0, h: 0, moved: false, selected: null, sign: "", raf: null, bound: false,
};

function saveMap() {
  const alive = graph.nodes;
  graph.pins = Object.fromEntries(Object.entries(graph.pins).filter(([id]) => alive.has(id)));
  // Elle düzenlenen harita bir sonraki açılışta bırakıldığı gibi gelsin
  const spots = Object.keys(graph.pins).length ? Object.fromEntries([...graph.pos].filter(([id]) => alive.has(id)).map(([id, at]) => [id, at.map(Math.round)])) : {};
  try { localStorage.setItem(MAP_KEY, JSON.stringify({ pins: graph.pins, spots, hidden: [...graph.hidden] })); } catch { /* depolama kapalı */ }
}

function loadMap() {
  try {
    const saved = JSON.parse(localStorage.getItem(MAP_KEY)) || {};
    graph.hidden = new Set(saved.hidden || []);
    for (const [id, at] of Object.entries(saved.pins || {})) if (at?.every?.(Number.isFinite)) graph.pins[id] = at;
    for (const [id, at] of Object.entries(saved.spots || {})) if (at?.every?.(Number.isFinite)) graph.pos.set(id, at);
  } catch { /* bozuk kayıt: varsayılanla başla */ }
}

/* Kayıtlardan düğüm ve bağ listesi çıkarır; ekrana dokunmaz */
function readGraph() {
  const nodes = new Map();
  const edges = new Map();
  const add = (id, props) => nodes.set(id, { id, kids: [], owner: null, x: 0, y: 0, ...props });
  const link = (a, b, kind) => {
    if (a === b || !nodes.has(a) || !nodes.has(b)) return;
    const key = [a, b].sort().join("\n");
    if (!edges.has(key)) edges.set(key, { a: nodes.get(a), b: nodes.get(b), kind });
  };

  add("core", { type: "core", r: 21, label: tr("Ortak kurallar") });
  for (const p of STATE.projects) {
    const id = "project:" + p.slug;
    add(id, { type: "project", r: 29, label: p.title, item: p, hue: hueClass(p.slug) });
    link("core", id, "core");
    const tasks = upcomingTasks(Infinity).filter((t) => fold(t.project) === fold(p.title));
    for (const t of tasks.slice(0, MAP_TASKS)) {
      add("task:" + t.id, { type: "task", r: 8, label: t.title, item: t, hue: hueClass(p.slug) });
      link(id, "task:" + t.id, "own");
    }
    if (tasks.length > MAP_TASKS) {
      add("more:" + p.slug, { type: "task", more: true, r: 8, label: tr("{0} görev daha", tasks.length - MAP_TASKS), item: { project: p.title }, hue: hueClass(p.slug) });
      link(id, "more:" + p.slug, "own");
    }
  }
  for (const m of STATE.memories) {
    const homes = STATE.projects.filter((p) => m.projects.some((t) => fold(t) === fold(p.title)));
    add("memory:" + m.slug, { type: "memory", r: 15, label: m.title, item: m, hue: homes.length === 1 ? hueClass(homes[0].slug) : "" });
    homes.forEach((p) => link("project:" + p.slug, "memory:" + m.slug, "own"));
  }
  const scan = (from, body) => {
    for (const [, target] of body.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) {
      const hit = resolveNote(target);
      if (hit?.slug) link(from, `${hit.type}:${hit.slug}`, "note");
    }
  };
  STATE.projects.forEach((p) => scan("project:" + p.slug, p.body));
  STATE.memories.forEach((m) => scan("memory:" + m.slug, m.body));

  // Her tecrübenin bir sahibi olur: bağlı ilk projesi, yoksa ona [[bağlantı]] veren, o da yoksa merkez
  for (const kind of ["own", "note"]) {
    for (const e of edges.values()) {
      const [p, k] = e.a.type === "project" ? [e.a, e.b] : [e.b, e.a];
      if (e.kind === kind && p.type === "project" && (k.type === "memory" || k.type === "task") && !k.owner) k.owner = p;
    }
  }
  for (const n of nodes.values()) {
    if (n.type === "core" || n.type === "project") continue;
    if (!n.owner) {
      n.owner = nodes.get("core");
      if (![...edges.values()].some((e) => e.a === n || e.b === n)) link("core", n.id, "core");
    }
    n.owner.kids.push(n);
  }
  const ties = new Map();
  for (const e of edges.values()) for (const n of [e.a, e.b]) ties.set(n, (ties.get(n) || 0) + (e.kind === "note" ? 0 : 1));
  for (const n of nodes.values()) n.own = n.kids.filter((k) => ties.get(k) <= 1);
  return { nodes, edges: [...edges.values()] };
}

/* Sahibinin üstünde kalan düğümün yazısı da üste çıkar; böylece bağ çizgisi yazıdan geçmez */
function flipLabel(n) {
  if (n.type === "project" || n.type === "core") return;
  const dy = n.y - n.owner.y;
  if (dy < -34) n.up = true;
  else if (dy > -14) n.up = false;
  n.oy = (n.up ? -1 : 1) * (n.bh / 2 - n.r);
}

/* Merkezden o yöne düğümün kapladığı yer (daire, önünde yazı varsa yazı da); dizilimde boşluk bırakmak için */
function edgeGap(n, ux, uy) {
  const disc = n.r + (n.type === "project" ? 9 : 4);
  const down = n.up ? -uy : uy;
  if (down <= 0) return disc;
  const depth = n.bh - n.r + 3;
  const half = n.bw / 2 + 3;
  if ((Math.abs(ux) / down) * depth <= half) return depth / down;
  const side = half / Math.abs(ux);
  return down * side > n.r + 6 ? side : disc;
}

/* ---- Yerleşim: önce dallar merkezin çevresine açılır, sonra çakışmalar giderilir */
// Pencere genişse harita yatay, darsa dikey yayılır
const mapStretch = () => Math.max(0.55, Math.min(1.45, (graph.w / Math.max(120, graph.h - 90)) ** 0.8));

function layoutMap(keep = false, rounds = 0) {
  const nodes = [...graph.nodes.values()];
  const core = graph.nodes.get("core");
  const projects = nodes.filter((n) => n.type === "project");
  const wide = graph.wide = mapStretch();
  const weight = (p) => 1.6 + p.kids.length;
  const total = projects.reduce((sum, p) => sum + weight(p), 0) || 1;
  const reach = Math.max(185, projects.reduce((sum, p) => sum + 170 + 45 * Math.sqrt(p.kids.length), 0) / (Math.PI * 2));

  const place = (n, x, y) => {
    n.fixed = Boolean(graph.pins[n.id]) || (n === core && !keep); // sonradan taşımada merkez de esner
    [n.x, n.y] = graph.pins[n.id] ?? (keep ? graph.pos.get(n.id) : null) ?? [x, y];
  };
  // Sonradan gelen, sahibinin çevresindeki en geniş boşluğa konur
  const squeeze = (owner) => {
    const taken = owner.kids.filter((k) => graph.pos.has(k.id));
    taken.forEach((k) => place(k));
    const angles = [...taken, ...(owner === core ? projects : [core])].map((k) => Math.atan2(k.y - owner.y, k.x - owner.x));
    for (const k of owner.kids.filter((x) => !graph.pos.has(x.id))) {
      angles.sort((a, b) => a - b);
      const gaps = angles.map((a, i) => [a, (angles[i + 1] ?? angles[0] + Math.PI * 2) - a]).sort((a, b) => b[1] - a[1]);
      const a = gaps.length ? gaps[0][0] + gaps[0][1] / 2 : 0;
      angles.push(Math.atan2(Math.sin(a), Math.cos(a)));
      place(k, owner.x + Math.cos(a) * 130, owner.y + Math.sin(a) * 130);
    }
  };
  const fan = (owner, angle, width) => (keep ? squeeze(owner) : owner.kids.forEach((k, j) => {
    const m = owner.kids.length;
    const a = angle + (m > 1 ? (j / (m - 1) - 0.5) * Math.min(width, 0.62 * (m - 1)) : 0);
    const d = (k.type === "task" ? 118 : 145) + (m > 5 ? (j % 2) * 74 : 0);
    place(k, owner.x + Math.cos(a) * d, owner.y + Math.sin(a) * d);
  }));

  place(core, 0, 0);
  // İki proje düz bir çizgi yerine hafif çapraz durur, boş alan daha iyi dolar
  let turn = Math.PI - (projects.length ? (weight(projects[0]) / total) * Math.PI : 0) + (projects.length === 2 ? 0.75 : 0);
  for (const [i, p] of projects.entries()) {
    const slice = (weight(p) / total) * Math.PI * 2;
    const a = turn + slice / 2;
    turn += slice;
    const ring = reach * (projects.length > 8 ? (i % 2 ? 1.2 : 0.8) : 1); // kalabalıkta iki halka
    place(p, core.x + Math.cos(a) * ring * wide, core.y + (Math.sin(a) * ring) / wide);
    fan(p, Math.atan2(p.y - core.y, p.x - core.x), Math.max(2.2, Math.min(4.2, slice * 1.3)));
  }
  fan(core, Math.PI / 2, 4);

  const spring = (e, d, dx, dy) => {
    if (e.kind === "note") return 230;
    if (e.kind === "core") return e.a.type !== "project" && e.b.type !== "project" ? 130 : reach; // projesiz tecrübe merkeze yakın durur
    return 66 + edgeGap(e.a, dx / d, dy / d) + edgeGap(e.b, -dx / d, -dy / d); // yazılar çıkınca görünen çizgi hep aynı boyda
  };
  const pull = { core: 0.03, own: 0.09, note: 0.006 };
  const move = (n, dx, dy) => { if (!n.fixed) { n.x += dx; n.y += dy; } };
  // Uzaktan bakınca proje adları büyür; yerleri baştan ona göre ayrılır
  const spread = Math.max(1.1, Math.min(2.4, (0.82 * (2 * reach * wide + 800)) / graph.w));
  const steps = rounds || Math.round(Math.max(60, Math.min(320, 2.4e7 / nodes.length ** 2)));
  for (let s = 0; s < steps; s++) {
    const heat = (1 - s / steps) * (keep ? 0.3 : 1);
    nodes.forEach(flipLabel);
    for (const e of graph.edges) {
      const [dx, dy] = [e.b.x - e.a.x, e.b.y - e.a.y];
      const d = (e.kind === "core" ? Math.hypot(dx / wide, dy * wide) : Math.hypot(dx, dy)) || 1;
      const f = ((d - spring(e, d, dx, dy)) / d) * pull[e.kind] * heat;
      move(e.a, dx * f, dy * f);
      move(e.b, -dx * f, -dy * f);
    }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const [a, b] = [nodes[i], nodes[j]];
        const dx = b.x - a.x || 0.1;
        const dy = b.y - a.y || 0.1;
        const d2 = Math.max(400, dx * dx + dy * dy);
        const both = a.type === "project" && b.type === "project";
        if (d2 < 360000) {
          const f = ((both ? 7000 : a.owner === b.owner ? 700 : 1500) / d2) * heat;
          const d = Math.sqrt(d2);
          move(a, (-dx / d) * f * wide, (-dy / d) * f / wide);
          move(b, (dx / d) * f * wide, (dy / d) * f / wide);
        }
        // Yazılarıyla birlikte kutuları çakışmasın: az kaydıkları yönde ayrılırlar
        const oy = (a.bh + b.bh) / 2 + 12 - Math.abs(dy + b.oy - a.oy);
        if (oy <= 0) continue;
        const ox = ((a.bw + b.bw) / 2) * (both ? spread : 1) + 16 - Math.abs(dx);
        if (ox <= 0) continue;
        const share = a.fixed || b.fixed ? 0.7 : 0.35;
        if (ox < oy) {
          move(a, -Math.sign(dx) * ox * share, 0);
          move(b, Math.sign(dx) * ox * share, 0);
        } else {
          const dir = Math.sign(dy + b.oy - a.oy) || 1;
          move(a, 0, -dir * oy * share);
          move(b, 0, dir * oy * share);
        }
      }
    }
  }
  nodes.forEach(flipLabel);
}

const mapDisc = {
  core: () => mark,
  project: (p) => `<svg class="ring" viewBox="0 0 62 62" aria-hidden="true"><circle cx="31" cy="31" r="29"/><circle class="arc" cx="31" cy="31" r="29" pathLength="100" stroke-dasharray="${p.progress} 100"/></svg>${p.status === "tamamlandi" ? icon("check") : mark}`,
  memory: () => icon("note"),
  task: () => "",
};

function mapNodeHtml(n) {
  const kind = { core: "", project: tr("Proje: "), memory: tr("Tecrübe: "), task: n.more ? "" : tr("Görev: ") }[n.type];
  const sub = n.type === "project" ? `<small>${tr("%{0}", n.item.progress)}</small>` : n.type === "task" && !n.more && n.item.due ? `<small>${dueHtml(n.item)}</small>` : "";
  const extra = n.type === "project" ? n.item.status : n.type === "task" && dueHtml(n.item).includes('"late"') ? "overdue" : n.more ? "more" : "";
  return `<button type="button" class="mnode ${n.type} ${n.hue ?? ""} ${escapeHtml(extra)}" data-id="${escapeHtml(n.id)}" aria-label="${escapeHtml(kind + n.label)}" aria-pressed="false">
    <span class="disc">${mapDisc[n.type](n.item)}</span><span class="cap"><span>${escapeHtml(n.label)}</span>${sub}</span></button>`;
}

function syncGraph() {
  const box = $("map").getBoundingClientRect();
  if (!box.width) return;
  const resized = box.width !== graph.w || box.height !== graph.h;
  [graph.w, graph.h] = [box.width, box.height];
  bindMap();

  const data = readGraph();
  const sign = JSON.stringify([[...data.nodes.values()].map((n) => [n.id, n.label, n.hue, n.item?.progress, n.item?.status, n.item?.due]),
    data.edges.map((e) => [e.a.id, e.b.id, e.kind]), new Date().toDateString()]);
  if (sign !== graph.sign) {
    const first = !graph.sign;
    const focusId = document.activeElement?.closest?.(".mnode")?.dataset.id;
    Object.assign(graph, data, { sign });
    if (!graph.nodes.has(graph.selected)) graph.selected = null;
    // Sekme sırası dalları izlesin: proje, ardından kendi tecrübe ve görevleri
    const order = [graph.nodes.get("core"), ...graph.nodes.get("core").kids,
      ...STATE.projects.flatMap((p) => { const n = graph.nodes.get("project:" + p.slug); return [n, ...n.kids]; })];
    $("map-nodes").innerHTML = order.map(mapNodeHtml).join("");
    for (const el of $("map-nodes").children) {
      const n = graph.nodes.get(el.dataset.id);
      Object.assign(n, { el, bw: el.offsetWidth, bh: el.offsetHeight, oy: el.offsetHeight / 2 - n.r });
      if (n.id === focusId) el.focus({ preventScroll: true });
    }
    drawMapLines();
    // Tek tük kayıt değiştiyse herkes yerinden başlar, gerektiği kadar kayar; yeni proje varsa baştan dizilir
    const fresh = [...data.nodes.values()].filter((n) => !graph.pos.has(n.id));
    const restored = first && !fresh.length;
    if (restored) {
      for (const n of graph.nodes.values()) [n.x, n.y] = graph.pos.get(n.id);
      graph.wide = mapStretch();
      graph.nodes.forEach(flipLabel);
    } else layoutMap(fresh.length < data.nodes.size * 0.3 && !fresh.some((n) => n.type === "project"));
    settleMap(first && !restored ? () => [0, 0] : (n) => graph.pos.get(n.id) ?? (n.owner ? graph.pos.get(n.owner.id) : null) ?? [n.x, n.y]);
    if (!graph.moved) viewMap(!first);
  } else if (resized) {
    if (Math.abs(mapStretch() - graph.wide) > 0.2 && !Object.keys(graph.pins).length) {
      layoutMap();
      settleMap((n) => graph.pos.get(n.id));
    }
    if (!graph.moved) viewMap(false);
  }
  $("map-empty").hidden = graph.nodes.size > 1;
  applyMapFilter();
  showMapCard();
}

/* Düğümleri eski yerinden yenisine kısa bir hareketle götürür */
function settleMap(from) {
  cancelAnimationFrame(graph.raf);
  const nodes = [...graph.nodes.values()];
  const path = nodes.map((n) => [n, ...from(n), n.x, n.y]);
  for (const n of nodes) graph.pos.set(n.id, [n.x, n.y]);
  if (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return drawMap();
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, Math.max(0, now - start) / 520);
    const ease = 1 - (1 - t) ** 3;
    for (const [n, x0, y0, x1, y1] of path) [n.x, n.y] = [x0 + (x1 - x0) * ease, y0 + (y1 - y0) * ease];
    drawMap();
    if (t < 1) graph.raf = requestAnimationFrame(tick);
  };
  tick(start);
}

/* Sürüklerken her karede birkaç adım: harita elin altında esner */
function relaxMap() {
  graph.raf = null;
  layoutMap(true, 10);
  for (const n of graph.nodes.values()) graph.pos.set(n.id, [n.x, n.y]);
  drawMap();
}

function drawMapLines() {
  const glow = [...Array(HUE_COUNT).keys()].map((i) => `<radialGradient id="glow-${i}"><stop offset="0" stop-color="var(--h${i})" stop-opacity=".12"/><stop offset=".55" stop-color="var(--h${i})" stop-opacity=".05"/><stop offset="1" stop-color="var(--h${i})" stop-opacity="0"/></radialGradient>`).join("");
  const halos = [...graph.nodes.values()].filter((n) => n.type === "project");
  $("map-lines").innerHTML = `<defs>${glow}</defs>` +
    halos.map((n) => `<circle class="halo" fill="url(#glow-${n.hue.slice(1)})"/>`).join("") +
    graph.edges.map((e) => {
      const leaf = e.a.type === "project" ? e.b : e.a;
      return `<path class="${e.kind} to-${leaf.type} ${e.kind === "own" ? (e.a.type === "project" ? e.a : e.b).hue : ""}"/>`;
    }).join("");
  const els = [...$("map-lines").children].slice(1);
  graph.halos = halos.map((n, i) => ({ n, el: els[i] }));
  graph.edges.forEach((e, i) => { e.el = els[halos.length + i]; });
}

function drawMap() {
  for (const n of graph.nodes.values()) {
    n.el.classList.toggle("up", Boolean(n.up));
    n.el.style.transform = `translate(${n.x.toFixed(1)}px, ${n.y.toFixed(1)}px) translate(-50%, ${n.up ? n.r - n.bh : -n.r}px)`;
  }
  for (const { a, b, el } of graph.edges) {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const d = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / d, dy / d];
    const [ra, rb] = [a, b].map((n) => n.r + (n.type === "project" ? 3 : 0)); // projede halkanın dış kenarı
    const [x1, y1, x2, y2] = [a.x + ux * ra, a.y + uy * ra, b.x - ux * rb, b.y - uy * rb];
    const bend = Math.max(0, d - ra - rb) * 0.08;
    el.setAttribute("d", d < ra + rb ? "" : `M${x1.toFixed(1)} ${y1.toFixed(1)}Q${((x1 + x2) / 2 - uy * bend).toFixed(1)} ${((y1 + y2) / 2 + ux * bend).toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`);
  }
  for (const { n, el } of graph.halos) {
    const group = [n, ...n.own];
    const cx = group.reduce((s, k) => s + k.x, 0) / group.length;
    const cy = group.reduce((s, k) => s + k.y, 0) / group.length;
    el.setAttribute("cx", cx.toFixed(1));
    el.setAttribute("cy", cy.toFixed(1));
    el.setAttribute("r", (Math.max(...group.map((k) => Math.hypot(k.x - cx, k.y - cy))) + 120).toFixed(1));
  }
}

/* ---- Görüş alanı */
function applyMapView(glide = false) {
  $("map").classList.toggle("glide", glide);
  $("map").classList.toggle("far", graph.z < MAP_FAR);
  $("map").style.setProperty("--z", graph.z.toFixed(3));
  $("map").style.backgroundPosition = `${graph.x}px ${graph.y}px`;
  $("map").style.backgroundSize = `${28 * graph.z}px ${28 * graph.z}px`;
  $("map-world").style.transform = `translate(${graph.x}px, ${graph.y}px) scale(${graph.z})`;
}

const mapKindHidden = (n) => graph.hidden.has(n.type);

/* Verilen düğümleri, bilgi kartından kalan alana sığdırır */
function frameMap(nodes, most = 1.3) {
  const shown = nodes.filter((n) => !mapKindHidden(n)).map((n) => ({ n, at: graph.pos.get(n.id) }));
  const card = Boolean(graph.selected);
  const beside = graph.w > 820;
  const pad = { top: beside ? 88 : 70 + $("map-title").offsetHeight - 38, side: 34, bottom: card && !beside ? graph.h * 0.46 + 20 : 34 };
  const left = Math.min(...shown.map(({ n, at }) => at[0] - n.bw / 2));
  const right = Math.max(...shown.map(({ n, at }) => at[0] + n.bw / 2));
  const top = Math.min(...shown.map(({ n, at }) => at[1] - (n.up ? n.bh - n.r : n.r)));
  const bottom = Math.max(...shown.map(({ n, at }) => at[1] + (n.up ? n.r : n.bh - n.r)));
  const [w, h] = [graph.w - pad.side * 2 - (card && beside ? 330 : 0), Math.max(80, graph.h - pad.top - pad.bottom)];
  graph.z = Math.max(0.12, Math.min(most, w / (right - left), h / (bottom - top)));
  graph.x = pad.side + w / 2 - ((left + right) / 2) * graph.z;
  graph.y = pad.top + h / 2 - ((top + bottom) / 2) * graph.z;
}

function fitMap(glide = true) {
  frameMap([...graph.nodes.values()]);
  graph.moved = false;
  applyMapView(glide);
}

/* Elle kaydırılmadıkça görünüm: haritanın tamamı; yazılar okunmayacak kadar küçülüyorsa seçilenin çevresi */
function viewMap(glide = true) {
  frameMap([...graph.nodes.values()]);
  const n = graph.nodes.get(graph.selected);
  if (n && graph.z < MAP_FAR) frameMap([n, ...linkedNodes(n).filter((x) => x.type !== "core" || n.type === "memory")], 1.05);
  applyMapView(glide);
}

const linkedNodes = (n) => graph.edges.filter((e) => e.a === n || e.b === n).map((e) => (e.a === n ? e.b : e.a));

function zoomMap(factor, x = graph.w / 2, y = graph.h / 2, glide = true) {
  const z = Math.max(0.12, Math.min(2.5, graph.z * factor));
  graph.x = x - (x - graph.x) * (z / graph.z);
  graph.y = y - (y - graph.y) * (z / graph.z);
  graph.z = z;
  graph.moved = true;
  applyMapView(glide);
}

function recenterGraph() {
  graph.pins = {};
  saveMap();
  layoutMap();
  settleMap((n) => graph.pos.get(n.id) ?? [0, 0]);
  fitMap();
}

function toggleMapKind(kind) {
  if (!graph.hidden.delete(kind)) graph.hidden.add(kind);
  if (graph.nodes.get(graph.selected)?.type === kind) selectMapNode(null);
  saveMap();
  applyMapFilter();
  if (!graph.moved) viewMap();
}

function applyMapFilter() {
  for (const kind of ["memory", "task"]) {
    $("map").classList.toggle("no-" + kind, graph.hidden.has(kind));
    const btn = $("map-show-" + kind);
    btn.classList.toggle("active", !graph.hidden.has(kind));
    btn.setAttribute("aria-pressed", String(!graph.hidden.has(kind)));
  }
}

/* ---- Seçim ve bilgi kartı */
function lightMap(id) {
  $("map").classList.toggle("lit", Boolean(id));
  for (const n of graph.nodes.values()) n.el.classList.toggle("near", n.id === id);
  for (const e of graph.edges) {
    const on = Boolean(id) && (e.a.id === id || e.b.id === id);
    e.el.classList.toggle("near", on);
    if (on) (e.a.id === id ? e.b : e.a).el.classList.add("near");
  }
}

function selectMapNode(id) {
  if (id === graph.selected) return;
  graph.selected = id;
  showMapCard();
  if (!graph.moved) viewMap();
  else if (id) revealMapNode(graph.nodes.get(id));
}

/* Düğüm ekranın dışında ya da kartın altında kaldıysa haritayı ona kadar kaydırır */
function revealMapNode(n) {
  const [x, y] = [graph.x + n.x * graph.z, graph.y + n.y * graph.z];
  const wide = graph.w > 820;
  const card = Boolean(graph.selected);
  const right = graph.w - (wide && card ? 330 : 0) - (n.bw * graph.z) / 2 - 24;
  const bottom = !wide && card ? graph.h * 0.5 : graph.h - n.bh * graph.z - 16;
  const dx = Math.min(0, right - x) || Math.max(0, 60 - x);
  const dy = Math.min(0, bottom - y) || Math.max(0, 110 - y);
  if (dx || dy) {
    graph.x += dx;
    graph.y += dy;
    applyMapView(true);
  }
}

function showMapCard() {
  const card = $("graph-inspector");
  const n = graph.nodes.get(graph.selected);
  for (const m of graph.nodes.values()) m.el.setAttribute("aria-pressed", String(m === n));
  lightMap(graph.selected);
  card.hidden = !n;
  if (!n) return;
  const { item } = n;
  const part = (label, text) => (text ? `<h3>${label}</h3><p>${escapeHtml(text)}</p>` : "");
  const go = (label, action) => `<button class="btn btn-primary" ${action}>${label}</button>`;
  const [meta, body, buttons] = {
    core: () => ["", `<p>${tr("Bütün AI'ların oturum başında okuduğu kurallar. Her proje buna bağlıdır.")}</p>`, go(tr("Kuralları düzenle"), act("switchView", "mcp"))],
    project: () => [metaLine(STATUS_LABELS[item.status] || escapeHtml(item.status), tr("%{0}", item.progress), `${who(item.last_ai)}, ${ago(item.updated)}`),
      part(tr("Nerede kaldım"), item.where_i_left) + part(tr("Sıradaki adım"), item.next_step), go(tr("Projeyi aç"), act("openProject", item.slug))],
    memory: () => [metaLine(category(item.category), who(item.ai_model), ago(item.updated)),
      `<p class="clip">${escapeHtml(plain(item.body).slice(0, 320))}</p>`, go(tr("Tecrübeyi oku"), act("openMemoryInView", item.slug))],
    task: () => (n.more ? ["", `<p>${tr("{0} projesinin haritaya sığmayan açık görevleri.", escapeHtml(item.project))}</p>`, go(tr("Görevlere git"), act("switchView", "kanban"))]
      : [metaLine({ todo: tr("Yapılacak"), doing: tr("Devam ediyor") }[item.status], dueHtml(item), item.priority === "yuksek" ? tr("Yüksek öncelik") : ""), "",
        go(tr("Tamamla"), act("moveTask", item.id, "done")) + `<button class="btn" ${act("openTaskModal", item.id)}>${tr("Düzenle")}</button>`]),
  }[n.type]();
  const links = linkedNodes(n).filter((x) => x.type !== "core" || n.type === "memory");
  card.innerHTML = `
    <header><strong class="${n.hue ?? ""}">${n.type === "project" ? mark : ""}${escapeHtml(n.label)}</strong>${iconBtn("x", tr("Kapat"), act("selectMapNode", null))}</header>
    ${meta ? `<span class="meta">${meta}</span>` : ""}
    ${body}
    ${links.length ? `<h3>${tr("Bağlantılar")}</h3><div class="map-links">${links.map((x) => `
      <button type="button" class="${x.hue ?? ""}" ${act("selectMapNode", x.id)}>${{ project: mark, memory: icon("note"), core: mark }[x.type] ?? `<i class="dot"></i>`}<span>${escapeHtml(x.label)}</span></button>`).join("")}</div>` : ""}
    <div class="actions">${buttons}</div>`;
}

function bindMap() {
  if (graph.bound) return;
  graph.bound = true;
  const map = $("map");
  const at = (ev) => {
    const r = map.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  };
  let drag = null; // { x, y: son konum, group: taşınan düğümler (boşsa harita kayar), live: eşik aşıldı }
  let skipClick = false;

  map.addEventListener("pointerdown", (ev) => {
    skipClick = false;
    if (ev.button || ev.target.closest(".map-card, .map-zoom")) return;
    const n = graph.nodes.get(ev.target.closest(".mnode")?.dataset.id);
    // Proje taşınınca yalnız ona ait olanlar da gelir
    drag = { x: ev.clientX, y: ev.clientY, group: n ? [n, ...(n.type === "project" ? n.own : [])] : [], live: false };
  });
  map.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    const [dx, dy] = [ev.clientX - drag.x, ev.clientY - drag.y];
    if (!drag.live) {
      if (Math.hypot(dx, dy) < 5) return;
      drag.live = true;
      cancelAnimationFrame(graph.raf);
      graph.raf = null;
      for (const n of graph.nodes.values()) [n.x, n.y] = graph.pos.get(n.id);
      map.setPointerCapture(ev.pointerId);
      map.classList.add("dragging");
    }
    [drag.x, drag.y] = [ev.clientX, ev.clientY];
    if (drag.group.length) {
      for (const n of drag.group) {
        n.x += dx / graph.z;
        n.y += dy / graph.z;
        graph.pos.set(n.id, [n.x, n.y]);
        delete graph.pins[n.id];
      }
      const [n] = drag.group;
      graph.pins[n.id] = [n.x, n.y]; // yalnız tutulan sabit; bağlı olanlar yay gibi peşinden gelir
      graph.raf ||= requestAnimationFrame(relaxMap);
    } else {
      graph.x += dx;
      graph.y += dy;
      graph.moved = true;
      applyMapView();
    }
  });
  const release = () => {
    if (drag?.live) {
      skipClick = true;
      map.classList.remove("dragging");
      if (drag.group.length) {
        const now = new Map([...graph.nodes.values()].map((n) => [n.id, [n.x, n.y]]));
        layoutMap(true); // bırakınca kalanlar yerine oturur
        settleMap((n) => now.get(n.id));
        // Harita kendiliğinden kaymaz; yalnız bir şey ekranın dışında kaldıysa sığdırılır
        const out = [...graph.nodes.values()].some((n) => {
          const [x, y] = graph.pos.get(n.id).map((v, i) => v * graph.z + [graph.x, graph.y][i]);
          return !mapKindHidden(n) && (x < 40 || y < 60 || x > graph.w - 40 || y > graph.h - 40);
        });
        if (out) viewMap();
        else graph.moved = true;
        saveMap();
      }
    }
    drag = null;
  };
  map.addEventListener("pointerup", release);
  map.addEventListener("pointercancel", release);

  map.addEventListener("click", (ev) => {
    if (skipClick || ev.target.closest(".map-card, .map-zoom")) return;
    const id = ev.target.closest(".mnode")?.dataset.id ?? null;
    selectMapNode(id === graph.selected ? null : id);
  });
  map.addEventListener("wheel", (ev) => {
    if (ev.target.closest(".map-card")) return;
    ev.preventDefault();
    const step = ev.deltaY * (ev.deltaMode === 1 ? 24 : 1);
    zoomMap(Math.exp(-step * (ev.ctrlKey ? 0.01 : 0.0014)), ...at(ev), false);
  }, { passive: false });

  const peek = (ev) => {
    if (!drag?.live) lightMap(ev.target.closest(".mnode")?.dataset.id ?? graph.selected);
  };
  map.addEventListener("pointerover", peek);
  map.addEventListener("focusin", (ev) => {
    peek(ev);
    const el = ev.target.closest(".mnode:focus-visible");
    if (el) revealMapNode(graph.nodes.get(el.dataset.id));
  });
  map.addEventListener("pointerleave", () => lightMap(graph.selected));
  map.addEventListener("focusout", () => lightMap(graph.selected));
  new ResizeObserver(() => { if (currentView === "graph") syncGraph(); }).observe(map);
}

/* ---------------------------------------------------- OLAYLAR & BAŞLANGIÇ */
const ACTIONS = {
  switchView, openSearch, showDone, showKanbanCol, clearDue, openProject, focusQuickTask, focusInbox, addProjectTask, addMemoryFor, toggleFinished, toggleHistory, deleteCurrentTask, toggleTheme, toggleLang, refreshState, undoToast, answerConfirm, closeModal,
  openProjectModal, submitProjectForm, deleteCurrentProject, setProjectFilter, copyAiHandoff, openFolder,
  openMemoryModal, submitMemoryForm, deleteMemoryBySlug, setMemoryFilter, openMemoryInView, selectMemory, closeMemory, searchTag, clearMemorySearch, copyCode, openWikilink,
  addQuickTask, moveTask, removeTask, openTaskModal, submitTaskForm,
  addInboxNote, toggleNote, deleteInboxNote, inboxToTask, inboxToMemory,
  saveAgentsMd, copySetup, toggleTool, tryConnection, editAgentsMd, cancelAgentsMd, restoreTrash, emptyTrash, backupNow, openTrashItem, deleteForever, openOldVersion, restoreVersion, moreHistory, showAllTrash, exportCopy, recenterGraph, fitMap, zoomMap, toggleMapKind, selectMapNode,
};

// Her işlem buradan geçer: hata sessizce kaybolmaz, kullanıcıya gösterilir
async function run(fn) {
  try {
    await fn();
  } catch (err) {
    console.error(err);
    showToast(err.message, { error: true });
  }
}

const busy = new Set();

// Menü dışarı tıklayınca, arama paleti seçim yapınca kapanır (işlem ondan sonra çalışır)
document.addEventListener("click", (ev) => {
  if (!ev.target.closest("#new-menu summary")) $("new-menu").open = false;
  if (ev.target.closest(".results button")) hideModal("search-modal");
});

// Pencerenin dışına basmak Esc gibidir; yarım yazı varsa yine sorar
document.addEventListener("mousedown", (ev) => {
  if (ev.target.matches(".modal-backdrop.open:not(#confirm-modal)")) run(() => closeModal(ev.target.id));
});

document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el || !Object.hasOwn(ACTIONS, el.dataset.act)) return;
  const key = el.dataset.act + (el.dataset.args || "");
  if (busy.has(key)) return; // çift tıklama aynı kaydı iki kez oluşturmasın
  busy.add(key);
  await run(() => ACTIONS[el.dataset.act](...JSON.parse(el.dataset.args || "[]")));
  busy.delete(key);
});

document.addEventListener("keydown", (ev) => {
  const open = [...document.querySelectorAll(".modal-backdrop.open")];
  const top = open.find((m) => m.id === "confirm-modal") ?? open[0];
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
    ev.preventDefault();
    if (!top) openSearch();
  } else if (ev.key === "Escape") {
    if (top?.id === "confirm-modal") answerConfirm(false);
    else if (top) run(() => closeModal(top.id));
    else {
      $("new-menu").open = false;
      if (currentView === "graph") selectMapNode(null);
    }
  } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && !ev.repeat) {
    if (top) top.querySelector(".btn-primary[data-act^='submit']")?.click();
    else if (document.activeElement === $("inbox-text")) run(addInboxNote);
  }
});

(function init() {
  $("global-search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => run(handleGlobalSearch), 180);
  });
  $("global-search").addEventListener("keydown", (ev) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
    if (step) {
      ev.preventDefault();
      pickResult(step);
    } else if (ev.key === "Enter" && !ev.repeat) {
      ev.preventDefault();
      $("search-results-banner").querySelector("button.on")?.click();
    }
  });
  $("kanban-project-filter").addEventListener("change", filterKanban);
  $("quick-task-when").addEventListener("change", syncQuickDue);
  $("quick-task-due").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.repeat) run(addQuickTask);
  });
  $("tm-due").addEventListener("input", renderDueHint);
  $("memory-search").addEventListener("input", (ev) => setMemoryQuery(ev.target.value));
  $("memories-list-col").addEventListener("keydown", stepMemory);
  $("quick-task-title").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.repeat) run(addQuickTask);
  });
  $("pm-progress").addEventListener("input", (ev) => { $("pm-prog-val").textContent = ev.target.value; });
  $("agents-md-editor").addEventListener("input", renderAgentsNote);
  bindKanbanDrag();
  $("project-page").addEventListener("keydown", (ev) => {
    if (ev.target.id === "project-task" && ev.key === "Enter" && !ev.repeat) run(addProjectTask);
  });
  // Kartın boş yerine basmak da projeyi açar; yazı seçerken açmaz
  for (const id of ["all-projects-grid", "home-others"]) $(id).addEventListener("click", (ev) => {
    const card = ev.target.closest("[data-slug]");
    if (card && !ev.target.closest("button") && !String(getSelection())) openProject(card.dataset.slug);
  });
  window.addEventListener("beforeunload", (ev) => {
    if (agentsDirty() || Object.keys(forms).some(formDirty) || $("inbox-text").value.trim()) ev.preventDefault();
  });

  loadMap();
  // Kayıtlar gelmeden adres çözülemez: önce oku, sonra kalınan ekranı aç
  run(async () => {
    await refreshState();
    openRoute();
  });
  window.addEventListener("popstate", openRoute);
  // Arka planda bir AI modeli MCP veya dosya sistemi üzerinden not eklerse otomatik yakala
  const poll = () => refreshState().catch(() => {}); // bağlantı durumu sol üstte görünür
  setInterval(poll, 10000);
  setInterval(() => document.querySelectorAll("time[data-at]").forEach((el) => { el.textContent = agoText(el.dataset.at); }), 60000);
  window.addEventListener("focus", poll);
})();
