<p align="center"><img src="static/mim.svg" width="88" alt="Mim logosu"></p>
<h1 align="center">Mim</h1>
<p align="center"><b>Bütün yapay zeka araçların için tek ortak hafıza.</b><br>Claude ile başla, Codex ile devam et, Antigravity ile bitir. Hepsi nerede kaldığını bilir.</p>
<p align="center"><a href="README.md">English</a> · <b>Türkçe</b></p>

![Mim ana ekranı: son kalınan yer, sıradaki adım ve görevler](docs/img/ana.png)

*Mim koymak: unutmamak için işaret bırakmak.*

## Sorun

Her yapay zeka aracı sıfırdan başlıyor. Projeyi Claude'a anlatıyorsun, sonra Codex'e baştan anlatıyorsun. Geçen ay çözdüğün hata yeniden çözülüyor. Sohbeti kapatınca sırada ne olduğunu kimse hatırlamıyor.

## Mim ne yapar?

- **Nerede kaldığını hatırlar.** Her projenin bir "nerede kaldım"ı ve bir "sıradaki adım"ı var. AI sohbet başında bunları okur, iş bitince günceller.
- **AI'lar birbirinin notunu silmez.** Biri öbürünün üstüne yazarsa eski not projenin geçmişinde kalır (son 20).
- **Çözülen hatalar ortak nota dönüşür.** Araçların işe başlamadan önce eski çözümlere bakar. AI aynı dersi ikinci kez kaydetmeye kalkarsa Mim var olan notu gösterir.
- **Yalnızca gerekeni gönderir.** 40 proje ve 1.000 notluk denememizde sohbet başı özeti yaklaşık 70.000 karakterden 7.500'e indi.
- **Gerçek bir ekranı var.** Projeler, görev panosu, notlar, harita, arama, çöp ve eski sürümler tek pencerede.
- **Hepsi düz dosya.** Hafızan bir klasörde Markdown olarak durur. Obsidian'da aç, yedekle, Mim olmadan da oku.

| Proje sayfası | Görev panosu |
| --- | --- |
| ![Kalınan yer, notlar ve görevlerle proje sayfası](docs/img/proje.png) | ![Üç sütunlu görev panosu](docs/img/gorevler.png) |

## Farkı ne?

Bu alanda iyi araçlar var, bazıları Mim'in yapmadığı şeyleri yapıyor. Aralık 2026'daki tanıtım sayfalarına göre:

| Araç | Şunu istiyorsan onu seç |
| --- | --- |
| [claude-mem](https://github.com/thedotmack/claude-mem) | Sohbetler kendiliğinden kaydedilsin, anlama göre aransın |
| [basic-memory](https://github.com/basicmachines-co/basic-memory) | Obsidian ile kullanılan, anlama göre aranan Markdown bilgi ağı |
| [mcp-memory-service](https://github.com/doobidoo/mcp-memory-service) | Kendi sunucunda çalışan, anlama göre arayan, panelli hafıza |
| [Backlog.md](https://github.com/MrLesk/Backlog.md) | Git deposu içinde ayrıntılı görev yönetimi |
| **Mim** | **"Nerede kaldım?", görevler ve tecrübeler tek ekranda, Türkçe ve İngilizce; bütün AI araçlarına ortak, PyPI ya da npm'den kurulacak bir şey yok** |

**Mim'in yapmadıkları:** Yapay zekalı anlam araması yok; kelime kökü, Türkçe/İngilizce eş anlamlı listesi ve yazım düzeltmesi kullanır. Sohbetleri kendiliğinden kaydetmez; AI'ın Mim'i çağırması gerekir ve bazen unutabilir.

## Kurulum

Linux ve Python 3.11 ya da üstü gerekir. `git` isteğe bağlıdır, otomatik sürüm geçmişi için kullanılır. Ubuntu ve Python 3.12 üzerinde geliştirildi. macOS ve Windows denenmedi.

```bash
git clone https://github.com/kayrodigital-sudo/mim.git
cd mim
PENCERE=tarayici ./baslat.sh
```

Bu, Mim'i tarayıcıda açar. Kendi penceresinde açmak için şu paketleri kur, sonra `./baslat.sh` çalıştır:

```bash
sudo apt install python3-gi gir1.2-gtk-4.0 gir1.2-webkit-6.0
```

| Komut | Ne yapar |
| --- | --- |
| `./baslat.sh --kisayol` | Uygulama menüsüne simge ekler |
| `./baslat.sh --servis` | Mim'i bilgisayarla birlikte başlatır ve Tailscale ağındaki cihazlara açar |
| `./baslat.sh --merkez` | Aynısı; ayrıca diğer bilgisayarlarındaki AI araçları da bu Mim'i `http://<ad>:8765/mcp` adresinden kullanır |
| `./baslat.sh --sunucu http://<ad>:8765` | Pencerede o bilgisayardaki Mim'i açar |
| `./baslat.sh --servis-kaldir` | Bunu geri alır |
| `./baslat.sh --yeniden` | Sunucuyu yeniden başlatır |
| `./baslat.sh --durdur` | Sunucuyu kapatır |

Kısayollar: `Ctrl+K` ara, `F5` yenile, `F11` tam ekran, `Ctrl+Q` kapat. Hata günlükleri `~/.local/state/ai-ikinci-beyin/` içindedir.

## AI araçlarını bağlama

Komutu `mim` klasöründe çalıştır. Bağlantı adı projenin eski adı olan `ai-ikinci-beyin`; bağlantı ekranı bu ada baktığı için değiştirme.

**Claude Code**

```bash
claude mcp add --scope user ai-ikinci-beyin -- python3 "$PWD/mcp_server.py"
```

**Codex**, `~/.codex/config.toml`

```toml
[mcp_servers.ai-ikinci-beyin]
command = "python3"
args = ["/tam/yol/mim/mcp_server.py"]
```

**Antigravity** (`~/.gemini/config/mcp_config.json`), **Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "ai-ikinci-beyin": {
      "command": "python3",
      "args": ["/tam/yol/mim/mcp_server.py"]
    }
  }
}
```

Sonra bir proje klasöründe yeni sohbet aç ve şunu yaz: *"Mim'e bak, bu projeyi ekleyelim."* Claude Code ve Codex bağlantısı denendi; Antigravity ve Cursor aynı standardı kullanıyor ama henüz denenmedi.

Alışkanlık olsun diye her aracın genel kural dosyasına (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`) şu satırı ekle:

> Sohbet başında Mim hafızasından (ai-ikinci-beyin) get_brain_overview çağır, iş bitince update_project_checkpoint ile kaldığımız yeri yaz.

## Veriler nerede?

Her şey `vault/` klasöründe durur. Başka yere taşımak için `IKINCI_BEYIN_VAULT=/yeni/yol` değişkenini hem uygulamada hem MCP ayarlarında tanımla.

- `00_Inbox/`: notlar
- `10_Projeler/`: projeler ve nerede kaldığın
- `20_Tecrubeler/`: çözülen hatalar ve kararlar
- `99_Sistem/`: ortak kurallar (`AGENTS.md`), görevler (`tasks.json`, `Kanban.md`), günlük
- `.trash/`: silinenler

Obsidian'da `Kanban.md` içinden görev ekleyip taşıyabilirsin. Satır sonundaki `^t-…` görevin kimliğidir, silme.

`git` kuruluysa kasa kendi geçmişini tutar ve eski sürümlere **Çöp ve yedek** ekranından dönülür. Bu yedek aynı disktedir; disk arızasına karşı aynı ekrandan zip kopyası al.

## Gizlilik ve güvenlik

- Mim'in kendisi buluta bağlanmaz, hesap istemez, kullanım verisi toplamaz. Bir AI aracının okuduğu notlar o aracın sağlayıcısına gider.
- `--servis` ya da `--merkez` kullanmadıkça yalnız kendi bilgisayarından açılır. İkisi de onu Tailscale ağına açar; `--merkez` ile o ağdaki AI araçları da hafızayı okuyup yazabilir. Parola yoktur; güvenmediğin kişilerle paylaştığın bir Tailscale ağında kullanma.
- AI araçları parola ya da API anahtarına benzeyen metni kaydedemez. Bu, yaygın biçimleri yakalar, hepsini değil.
- Notların `vault/` içindedir ve git'e girmez; kodla birlikte gönderilmez.

## Katkı

Fikir, hata bildirimi ve kod katkısı Türkçe ya da İngilizce olabilir. Başlamak için iyi yerler: yeni bir dil (çeviriler `static/lang.js` içinde), görevlere açıklama ve yapılacaklar listesi, macOS desteği, eş anlamlı kelime listesi (`arama.py`).

Ayrıntı: [CONTRIBUTING.md](CONTRIBUTING.md). Mim işine yaradıysa bir yıldız, başkalarının da bulmasını kolaylaştırır.

## Lisans

[MIT](LICENSE)
