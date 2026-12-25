"""
Aramanın dil bilgisi: Türkçe ekleri atar, aynı anlama gelen teknik kelimeleri (cache = önbellek) birlikte arar,
yazım hatalarını düzeltir. Bütün metinler 'fold' ile sadeleştirilmiş gelir (ı → i, ö → o, büyük → küçük).
"""

from __future__ import annotations

import difflib
import re
from functools import lru_cache
from typing import Iterable

# Her satır aynı anlama gelen kelimelerdir. Yeni satır eklemek yeterli.
_GROUPS = """
cache onbellek
docker container konteyner
deploy deployment dagitim canliya yayinla
build derleme derle compile
bug hata sorun problem error exception ariza
fix cozum coz duzelt onar solution
auth login oturum giris authentication
permission yetki izin forbidden
password parola sifre
database veritabani db sql postgres mysql sqlite
query sorgu
migration goc migrasyon
backup yedek
restore geri
server sunucu backend
client istemci
frontend arayuz ui tasarim
queue kuyruk
payment odeme checkout
invoice fatura
shipping kargo teslimat
stock stok envanter
order siparis
customer musteri
user kullanici
email eposta mail
notification bildirim
file dosya
folder klasor dizin directory
image resim gorsel foto
upload yukle
download indir
update guncelle degistir degisiklik yenile
delete sil kaldir remove
install kur kurulum setup
start baslat calistir run
stop durdur kapat
restart yeniden
slow yavas performans performance
fast hizli
memory bellek ram hafiza
network ag baglanti connection
timeout zamanasimi
port kapi
firewall guvenlik security
certificate sertifika ssl tls https
domain alanadi dns
test deneme
schedule cron zamanlama zamanlanmis
log gunluk kayit
config ayar yapilandirma configuration settings
dependency bagimlilik paket package
version surum
encoding kodlama charset utf8
translation ceviri
search arama ara
menu gezinti navigation
button dugme buton
page sayfa
table tablo
theme tema
color renk
mobile mobil telefon
keyboard klavye
window pencere
api servis service endpoint
webhook kanca
token anahtar key
script betik
library kutuphane
print yazdir yazici printer
report rapor
price fiyat ucret
tax vergi kdv
"""
_SETS = [frozenset(line.split()) for line in _GROUPS.strip().splitlines()]

FILLER = frozenset("ve ile icin bir bu su o da de mi mu ne nasil neden niye gibi ama veya ya the a an of to in is for and how why too many not".split())
# Tek başına bir şey anlatmayan kelimeler: yalnız bunlar tutuyorsa sonuç sayılmaz
GENERIC = frozenset("hata sorun problem bug error exception ariza fix cozum coz duzelt onar solution var yok olmuyor".split())

_SUFFIXES = sorted("""
lar ler lari leri larin lerin lara lere larda lerde lardan lerden larini lerini
da de ta te dan den tan ten
in un nin nun im um
i u e a yi yu ye ya si su ni nu ini unu sini sunu ine una sine suna inde unda sinde sunda inden undan
iyor uyor miyor muyor iyorum uyorum miyorum muyorum
di du ti tu dim dum medi madi medim madim
mis mus memis mamis
mek mak mesi masi
en an ince unca
li lu siz suz lik luk
ir ur er ar mez maz
il ul ilir ulur ildi uldu
la le yla yle
s ing
""".split(), key=len, reverse=True)
_SOFT = {"g": "k", "b": "p", "d": "t"}


@lru_cache(maxsize=4096)
def stems(word: str) -> tuple[str, ...]:
    """'onbellegi' → onbellegi, onbelleg, onbellek. Kökler en az 4 harftir ki alakasız kelime gelmesin."""
    out, frontier = [word], [word]
    for _ in range(3):
        nxt = []
        for w in frontier:
            for suf in _SUFFIXES:
                root = w[:-len(suf)]
                if len(root) >= 4 and w.endswith(suf) and root not in out:
                    out.append(root)
                    nxt.append(root)
                    if root[-1] in _SOFT:
                        out.append(root[:-1] + _SOFT[root[-1]])
        frontier = nxt
    return tuple(out)


@lru_cache(maxsize=4096)
def variants(word: str) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """(kelimenin kökleri, eş anlamlıları)"""
    own = stems(word)
    same = {s for group in _SETS if group & set(own) for s in group} - set(own)
    return own, tuple(sorted(same))


def matcher(word: str, extra: Iterable[str] = ()) -> re.Pattern[str]:
    """Kelimenin kendisi her yerde, kök ve eş anlamlıları yalnız kelime başında aranır."""
    own, same = variants(word)
    # Kısa eş anlamlılar (ag, db, ui) ancak tam kelimeyse sayılır
    heads = [re.escape(w) + (r"(?![^\W_])" if len(w) < 4 else "") for w in (*own[1:], *same, *extra)]
    return re.compile("|".join([re.escape(word)] + ([rf"(?<![^\W_])(?:{'|'.join(heads)})"] if heads else [])))


def correct(word: str, vocabulary: Iterable[str]) -> list[str]:
    """Hiç geçmeyen kelime için yazımı en yakın olanlar."""
    if len(word) < 5:
        return []
    near = [w for w in vocabulary if abs(len(w) - len(word)) <= 2]
    return difflib.get_close_matches(word, near, n=2, cutoff=0.8)
