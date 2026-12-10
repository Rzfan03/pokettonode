<div align="center">

# PokettoNode （ポケットノード）

**Dashboard monitoring, package manager, dan console untuk HP Android yang dijadikan homeserver (Termux, Python stdlib).**

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white" alt="Python 3.10+">
  <img src="https://img.shields.io/badge/Platform-Termux%20%7C%20Linux-24292f" alt="Platform: Termux / Linux">
  <img src="https://img.shields.io/badge/Dependencies-none%20(stdlib%20only)-2EA44F" alt="Dependencies: none">
</p>

</div>

PokettoNode mengubah HP Android lama (atau server Linux kecil mana pun) menjadi
node rumah yang bisa dipantau dan dikendalikan dari browser: status device
secara real-time, start/stop service, install/uninstall paket Termux, dan
**terminal sungguhan langsung dari browser** — tanpa harus memegang HP-nya.

Semua angka yang ditampilkan dibaca dari device itu sendiri (`/proc`, sysfs,
`sv`, `dpkg`/`apt`). Tidak ada data karangan: nilai yang memang tidak bisa
dibaca Android ditampilkan kosong, bukan ditebak.

![Overview desktop](docs/screenshots/overview-desktop.png)

![Overview mobile](docs/screenshots/overview-mobile.png)

Console multi-tab dari browser yang sama:

![Console desktop](docs/screenshots/console-desktop.png)

## Fitur

- **Overview** — jam, ring CPU/RAM, storage, lalu lintas jaringan, dan grid
  launcher aplikasi yang terpasang. Widget bisa diurutkan dan disembunyikan.
- **System** — detail device: model, Android, kernel, memori, disk, core,
  jaringan, dan grafik historis (sampel tiap 2 detik, 6 menit terakhir).
- **Services** — daftar service runit (`sv`) dengan kontrol start/stop/restart.
- **Store** — cari, install, dan hapus paket Termux (`pkg`), lengkap dengan
  log job yang bisa diikuti di halaman Activity.
- **Activity** — riwayat job install/uninstall sesi ini beserta output-nya.
- **Console** — shell login asli (bash/zsh/fish/sh) di browser berbasis
  xterm.js + websocket, multi-tab (maks. 6 sesi), resize mengikuti jendela.
- **Configuration** — tema Material 3 terang/gelap/sistem, aksen warna,
  wallpaper gambar/video/GIF (disimpan lokal di browser), kepadatan, sudut,
  urutan widget, dan backup/restore pengaturan (JSON, tervalidasi sebelum
  diterapkan).

## Quick start

Yang dibutuhkan hanya **Python 3.10+**. Tidak ada `npm install`, tidak ada
build step, tidak ada dependensi pip — server memakai stdlib saja.

### Cara 1 — setup.sh (disarankan)

```bash
git clone https://github.com/<user>/pokettonode.git
cd pokettonode
chmod +x setup.sh
./setup.sh
```

Script akan: memeriksa/memasang Python 3.10+, memvalidasi file, menghentikan
instance lama dari direktori yang sama (idempoten), lalu menjalankan server
dan mengeceknya sampai menjawab HTTP 200. Terakhir ia mencetak URL-nya.

Lalu buka di browser device yang sama:

```
http://127.0.0.1:8099
```

Opsi:

```bash
PORT=8100 ./setup.sh                  # port lain
./setup.sh --no-start                 # hanya periksa/install, tidak menjalankan
./setup.sh --stop                     # hentikan server
HOST=0.0.0.0 TOKEN=rahasia-panjang ./setup.sh   # akses dari LAN (token wajib)
```

### Cara 2 — manual

```bash
python3 node.py --port 8099
# atau, agar tetap hidup setelah terminal ditutup:
setsid python3 node.py --port 8099 > server.log 2>&1 < /dev/null &
echo $! > server.pid
```

Di HP/Android mulailah dari [Termux](https://termux.dev), lalu jalankan dua
perintah di atas di dalam Termux. Buka URL di browser HP yang sama.

### Akses dari perangkat lain (LAN / hotspot)

Server secara default hanya bind ke `127.0.0.1`. Untuk dibuka dari laptop di
jaringan yang sama, token **wajib** dipakai:

```bash
HOST=0.0.0.0 TOKEN=ganti-dengan-rahasia-panjang ./setup.sh
# buka: http://<ip-hp-di-lan>:8099/?token=ganti-dengan-rahasia-panjang
```

Atau tanpa membuka port LAN sama sekali, buat tunnel SSH dari laptop:

```bash
ssh -L 8099:127.0.0.1:8099 <user>@<ip-hp>
# lalu buka http://127.0.0.1:8099 di laptop
```

> Jangan expose port ini langsung ke internet. Token dikirim sebagai query
> saat login pertama lalu disimpan sebagai cookie HttpOnly, tetapi trafiknya
> tetap tidak terenkripsi tanpa HTTPS/reverse proxy.

## Penggunaan

- **Navigasi**: Overview, System, Services, Store, Activity, Console adalah
  tab utama; ikon gear membuka Configuration. Di HP navigasi menjadi dock
  melayang di bawah (ikon saja).
- **Console**: tekan **+** untuk menambah sesi shell (maks. 6), klik tab untuk
  berpindah, **×** untuk menutup. Tiap tab adalah sesi login sungguhan —
  proses yang berjalan di satu tab tidak ikut berhenti saat pindah tab.
  Tombol **New session** me-restart sesi aktif.
- **Store**: pencarian `< 2` karakter menampilkan paket unggulan. Install/
  hapus berjalan sebagai job; pantau di kartu job atau halaman Activity.
- **Configuration**: semua preferensi hanya tersimpan di browser yang sedang
  dipakai (localStorage; wallpaper di IndexedDB, maks. 12 MB) — bukan di
  server. Export menghasilkan JSON untuk dipindah ke browser lain; Import
  memvalidasi dan menampilkan ringkasan sebelum diterapkan.

## Konfigurasi server

| Flag | Default | Keterangan |
| --- | --- | --- |
| `--host` | `127.0.0.1` | Interface bind. Selain localhost wajib `--token`. |
| `--port` | `8099` | Port HTTP. |
| `--token` | — | Token akses (header `X-Node-Token`, cookie `poketto_token`, atau query `?token=`). Wajib bila host bukan localhost. |

Environment variable `PREFIX` (dipakai Termux untuk lokasi `pkg`/`sv`) dihormati
bila diset; selain itu setup.sh membaca `HOST`, `PORT`, `TOKEN`.

Fitur opsional per halaman: **Services** butuh runit (`sv status`, Termux:
paket `termux-services`); **Store** butuh `pkg`/`apt-cache` (bawaan Termux).
Di luar Termux/Linux keduanya degradasi dengan anggun — halaman lain tetap jalan.

## Keamanan

- Default bind `127.0.0.1`; bind ke LAN/internet ditolak tanpa `--token`.
- Console adalah fitur sensitif: websocket hanya upgrade untuk Origin yang
  sama dengan Host, dibatasi 6 sesi bersamaan, dan shell-nya adalah shell
  login user yang menjalankan server.
- API (`/api/*`) menolak request tak terautentikasi bila token diset.
- Wallpaper dan preferensi tidak pernah dikirim ke server.

Perlakukan token seperti password: panjang, acak, dan jangan dibagikan.

## Arsitektur

```
Browser ──HTTP──▶ node.py (ThreadingHTTPServer, stdlib)
   │                ├─ Collector: sampel /proc + sysfs tiap 2 s (180 titik)
   │                ├─ Store: job `pkg install/remove` di thread terpisah
   │                └─ /console/ws: pty + login shell per tab (websocket)
   └── web/  statis tanpa build: index.html, app.css, app.js, charts.js
```

- `node.py` — seluruh backend: API JSON, penyajian file statis, store,
  dan console websocket (pty) dalam satu file Python stdlib.
- `web/index.html` — struktur keenam halaman + dialog import.
- `web/app.js` — routing hash (`#/overview` … `#/console`), polling API,
  pengaturan, dan pengelola tab console.
- `web/charts.js` — grafik SVG tanpa dependensi (line/bars/rings), warna dari
  CSS variable tema.
- `web/app.css` — token desain Material 3 monokrom; aksen warna hanya menimpa
  kontrol, tidak pernah data.
- `web/vendor/` — xterm.js dan Font Awesome yang di-vendor agar tidak perlu
  CDN (file lengkap beserta lisensinya).

Grafik selalu mulai pendek setelah server restart dan terisi penuh setelah
±6 menit (180 sampel × 2 detik). Ini memang perilaku sebenarnya, bukan bug.

## Struktur repo

```
pokettonode/
├── node.py            # server (Python stdlib saja)
├── setup.sh           # installer + launcher idempoten
├── README.md
├── LICENSE            # MIT (komponen vendor: lisensi masing-masing)
├── docs/screenshots/  # screenshot untuk README
└── web/
    ├── index.html
    ├── app.js
    ├── app.css
    ├── charts.js
    ├── fonts/         # Roboto variable (woff2)
    └── vendor/        # xterm.js, Font Awesome
```

## Troubleshooting

- **`Address already in use`** — ada instance lama. `./setup.sh --stop` lalu
  `./setup.sh` lagi, atau `kill $(cat server.pid)`.
- **Halaman kosong / "device unreachable"** — server belum jalan atau beda
  port. Cek `cat server.log`.
- **Console: "connection lost"** — sesi ditolak (melebihi 6 sesi, token
  salah, atau dibuka dari origin lain). Tutup tab lain lalu coba lagi.
- **CPU/grafik terlihat kosong di awal** — normal; historis terisi setelah
  ±6 menit. Beberapa metrik memang diblok Android 14 untuk app biasa
  (`/proc/stat`, `/proc/loadavg`, daftar port) sehingga selalu kosong.
- **Dari laptop tidak bisa membuka** — server hanya bind localhost. Pakai
  tunnel SSH (lihat Quick start) atau `HOST=0.0.0.0` + `TOKEN=...`.

## Lisensi dan kredit

Kode PokettoNode berlisensi **MIT** — lihat [LICENSE](LICENSE).

Komponen vendor (tetap tunduk pada lisensi masing-masing):

- [xterm.js](https://github.com/xtermjs/xterm.js) — MIT (`web/vendor/xterm/LICENSE`)
- [Font Awesome Free 6.7.2](https://fontawesome.com) — ikon CC BY 4.0, font SIL OFL 1.1
- [Roboto & Roboto Mono](https://fonts.google.com) — Apache License 2.0
