#!/usr/bin/env bash
# Kullanım: baslat.sh [--yeniden | --durdur | --kisayol | --servis | --merkez | --servis-kaldir | --sunucu ADRES]
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8765}"
URL="http://127.0.0.1:${PORT}"
LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/ai-ikinci-beyin"
LOG_FILE="${LOG_DIR}/sunucu.log"
ADRES_DOSYASI="${XDG_CONFIG_HOME:-$HOME/.config}/mim/sunucu" # Mim başka bir bilgisayardaysa adresi

# Yazılan: "yok" (port boş) | "eski" (bu uygulamanın eski sürümü) | "yabanci" | sürüm numarası
durum() {
  python3 - "$PORT" "${APP_DIR}" <<'PY'
import json, socket, sys, urllib.request
port, app_dir = sys.argv[1], sys.argv[2]
try:
    socket.create_connection(("127.0.0.1", int(port)), 0.5).close()
except OSError:
    print("yok"); raise SystemExit
def get(path):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=3) as r:
            return json.load(r)
    except Exception:
        return {}
health = get("/api/health")
if health.get("app") == "ai-ikinci-beyin":
    print(health["version"])
elif str(get("/api/state").get("mcp_server_path", "")).startswith(app_dir + "/"):
    print("eski")
else:
    print("yabanci")
PY
}

# Bilgisayarla birlikte açılan servis (yalnızca 8765 portu ve bu klasör için)
BIRIM="mim.service"
BIRIM_DOSYASI="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/${BIRIM}"
servis_var() { [ "${PORT}" = "8765" ] && grep -qsF "\"${APP_DIR}/server.py\"" "${BIRIM_DOSYASI}"; }

bekle() {
  for _ in $(seq 1 100); do
    [ "$(durum)" = "$(surum)" ] && return 0
    sleep 0.1
  done
  return 1
}

servis() {
  PORT=8765
  durdur
  mkdir -p "$(dirname "${BIRIM_DOSYASI}")"
  cat >"${BIRIM_DOSYASI}" <<EOF
[Unit]
Description=Mim sunucusu
# Klasörün olduğu disk geç bağlanırsa vazgeçmeden yeniden dene
StartLimitIntervalSec=0

[Service]
Environment=MIM_SERVIS=1
ExecStart=/usr/bin/python3 "${APP_DIR}/server.py" --port 8765 --ag${MERKEZ:+ --merkez}
Restart=on-failure
RestartSec=10
TimeoutStopSec=30

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now "${BIRIM}"
  bekle || { echo "❌ Servis açılmadı: journalctl --user -u ${BIRIM}" >&2; return 1; }
  echo "✅ Mim artık bilgisayarla birlikte açılıyor."
}

servis_kaldir() {
  systemctl --user disable --now "${BIRIM}" || true
  rm -f "${BIRIM_DOSYASI}"
  systemctl --user daemon-reload
  echo "✅ Mim artık bilgisayarla birlikte açılmıyor."
}

surum() { (cd "${APP_DIR}" && python3 -c "import vault_engine; print(vault_engine.VERSION)"); }

durdur() {
  # Yalnızca bu klasördeki server.py süreçleri ve yalnızca bu port
  local pid
  servis_var && systemctl --user stop "${BIRIM}"
  for pid in $(pgrep -f "server\.py --port ${PORT}( |$)" || true); do
    if tr '\0' '\n' <"/proc/${pid}/cmdline" 2>/dev/null | grep -qxF "${APP_DIR}/server.py"; then
      kill "${pid}" 2>/dev/null || true
    fi
  done
  for _ in $(seq 1 50); do
    [ "$(durum)" = "yok" ] && return 0
    sleep 0.1
  done
  echo "❌ Eski sunucu kapanmadı (port ${PORT})." >&2
  return 1
}

kisayol() {
  local dir="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "${dir}"
  rm -f "${dir}/ai-ikinci-beyin.desktop" # eski ad; masaüstü eski başlığı aklında tutuyordu
  cat >"${dir}/mim.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Mim
Comment=Projelerinde kaldığın yer ve AI'larının ortak hafızası
Keywords=proje;görev;not;hafıza;ikinci beyin;
Exec="${APP_DIR}/baslat.sh"
Icon=${APP_DIR}/static/mim.svg
Terminal=false
Categories=Office;Development;
StartupWMClass=local.ai_ikinci_beyin
StartupNotify=true
EOF
  echo "✅ Uygulama menüsüne eklendi: ${dir}/mim.desktop"
}

case "${1:-}" in
  --durdur) durdur; echo "⏹️ Sunucu durduruldu."; exit 0 ;;
  --kisayol) kisayol; exit 0 ;;
  --servis) servis; exit 0 ;;
  --merkez) MERKEZ=1; servis; exit 0 ;;
  --sunucu)
    if [ -n "${2:-}" ]; then
      mkdir -p "$(dirname "${ADRES_DOSYASI}")"; printf '%s\n' "${2%/}" >"${ADRES_DOSYASI}"
      echo "✅ Mim penceresi artık şurayı açacak: ${2%/}"
    else
      rm -f "${ADRES_DOSYASI}"; echo "✅ Mim penceresi artık bu bilgisayardaki Mim'i açacak."
    fi
    exit 0 ;;
  --servis-kaldir) servis_kaldir; exit 0 ;;
  --yeniden) durdur ;;
  "") ;;
  *) echo "Kullanım: baslat.sh [--yeniden | --durdur | --kisayol | --servis | --merkez | --servis-kaldir | --sunucu ADRES]" >&2; exit 2 ;;
esac

# Mim başka bir bilgisayarda: burada sunucu açılmaz, yalnız pencere
if [ "${PORT}" = "8765" ] && [ -s "${ADRES_DOSYASI}" ]; then
  URL="$(cat "${ADRES_DOSYASI}")"
  mkdir -p "${LOG_DIR}"
  if [ "${PENCERE:-1}" = "tarayici" ]; then
    nohup xdg-open "${URL}" >/dev/null 2>&1 </dev/null &
  else
    nohup /usr/bin/python3 "${APP_DIR}/pencere.py" --adres "${URL}" >"${LOG_DIR}/pencere.log" 2>&1 </dev/null &
  fi
  echo "Mim açıldı: ${URL}"
  exit 0
fi

DURUM="$(durum)"
if [ "${DURUM}" = "yabanci" ]; then
  echo "❌ ${PORT} portunu başka bir program kullanıyor. Farklı port için: PORT=8770 ${APP_DIR}/baslat.sh" >&2
  exit 1
fi

# Eski sürüm çalışıyorsa yenisiyle değiştir
if [ "${DURUM}" != "yok" ] && [ "${DURUM}" != "$(surum)" ]; then
  echo "🔄 Eski sürüm kapatılıyor…"
  durdur
  DURUM="yok"
fi

if [ "${DURUM}" = "yok" ] && servis_var; then
  systemctl --user start "${BIRIM}"
  bekle || { echo "❌ Sunucu açılmadı: journalctl --user -u ${BIRIM}" >&2; exit 1; }
elif [ "${DURUM}" = "yok" ]; then
  mkdir -p "${LOG_DIR}"
  nohup python3 "${APP_DIR}/server.py" --port "${PORT}" >>"${LOG_FILE}" 2>&1 </dev/null &
  for _ in $(seq 1 100); do
    [ "$(durum)" = "$(surum)" ] && break
    sleep 0.1
  done
  if [ "$(durum)" != "$(surum)" ]; then
    echo "❌ Sunucu açılmadı. Son satırlar (${LOG_FILE}):" >&2
    tail -n 15 "${LOG_FILE}" >&2
    exit 1
  fi
  BASLATTIM=1 # sunucuyu bu açılış başlattı; pencere kapanınca o da kapanır
fi

# PENCERE=0: yalnız sunucu | PENCERE=tarayici: varsayılan tarayıcıda aç
case "${PENCERE:-1}" in
  0) ;;
  tarayici) nohup xdg-open "${URL}" >/dev/null 2>&1 </dev/null & ;;
  *)
    if ! /usr/bin/python3 -c 'import gi; gi.require_version("Gtk", "4.0"); gi.require_version("WebKit", "6.0")' 2>/dev/null; then
      echo "❌ Pencere için gereken paketler eksik: sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-webkit-6.0" >&2
      echo "   O zamana kadar tarayıcıda açmak için: PENCERE=tarayici ${APP_DIR}/baslat.sh" >&2
      exit 1
    fi
    mkdir -p "${LOG_DIR}"
    nohup /usr/bin/python3 "${APP_DIR}/pencere.py" --port "${PORT}" ${BASLATTIM:+--sunucu-benim} >"${LOG_DIR}/pencere.log" 2>&1 </dev/null &
    ;;
esac
echo "Mim açıldı: ${URL}"
