# PREPARE: serah terima Vettly

Dokumen ini untuk siapa pun yang melanjutkan Vettly. Baca sampai habis sebelum mengubah apa pun.

## 1. Vettly itu apa

Terminal gratis untuk semua token yang launch di **Pons** (launchpad di **Robinhood Chain**, chain id 4663).
Setiap token baru diberi **skor 0–100 dari fakta on-chain** (sniper, dev jual, sebaran holder, likuiditas, dll),
dan setiap poin skor ditampilkan alasannya baris per baris. Pengguna juga bisa trade langsung dari wallet sendiri
(non-custodial, tanpa fee dari Vettly).

Halaman:

| URL | Isi |
|---|---|
| `/` | Landing: hero 3D (render Blender + koin live Three.js berisi ticker asli), cara kerja, FAQ |
| `/app` | Board: token baru / hot / holding, update live lewat SSE |
| `/app#/token/<CA>` | Laporan token: skor + alasan, chart candle, trade, holder, transaksi |
| `/app#/wallet/<addr>` | Lookup wallet |
| `/app#/alerts` | Alert (dev jual, rug, dll) |
| `/docs` | Dokumentasi aturan skor |

## 2. Status per 23 Des 2026

Sudah jalan (dites lokal, desktop 1440 px dan HP 390 px):
- Indexer sendiri: launch Pons v3 (instant) dan v2 (curve), graduation, swap Uniswap v4, buy/sell curve, transfer (holder).
- Harga token yang di-pair ke non-ETH (USDG, token saham) lewat quote Uniswap v3 ke USDG/WETH.
  Catatan: pair SPOT dan DKNG belum punya rute quote, jadi tidak muncul di board.
- Chart candle bersambung (open = close candle sebelumnya, bucket kosong diisi flat).
- Trade: beli dan jual-semua di pool v3 dan curve v2 sudah dites di **fork mainnet (anvil)**, belum dengan uang sungguhan.
- Logo final (koin navy bergerigi dengan V berlubang) di `design/logo/`.

Belum ada / harus dikerjakan:
1. **Domain**: belum dibeli. `vettly.xyz` sempat tercatat kosong per RDAP 22 Des 2026, cek lagi.
2. **Deploy**: belum online. Lihat bagian 5.
3. **Akun X**: belum dibuat.
4. **Launch kit**: banner, PFP, post prelaunch/after-launch belum dibuat.
5. **Token $VET**: belum launch. Setelah launch, isi env `VET_TOKEN=<CA>` dan restart, CA otomatis tampil di web.
6. **Halaman wallet** belum dites menyeluruh di HP.
7. **Belum diaudit.** Jangan pernah menulis "audited" di web atau post.

## 3. Menjalankan di lokal

Butuh **Node.js 24+** (pakai `node:sqlite` bawaan, tidak perlu install database).

```bash
git clone https://github.com/<owner>/vettly.git
cd vettly/server
npm install
BACKFILL_HOURS=24 PORT=8820 node src/server.mjs
# buka http://127.0.0.1:8820
```

Start pertama akan backfill 24 jam data dari chain (beberapa menit). Database dibuat di `server/data/` (gitignored).

Kalau mengubah `web-src/trade.mjs` atau `web-src/hero3d.mjs`, bundle ulang:

```bash
cd web-src && npm install && npm run build   # menulis web/trade.js dan web/hero3d.js
```

File di `web/` disajikan langsung oleh server, tanpa build step lain.

### Environment variables

| Var | Default | Fungsi |
|---|---|---|
| `PORT` | 8820 | Port HTTP |
| `RPC_URL` | RPC publik Robinhood | Ganti ke RPC berbayar / archive kalau ada |
| `DB_FILE` | `server/data/vettly.sqlite` | Lokasi database |
| `BACKFILL_HOURS` | 24 | Jam data yang diambil saat database masih kosong |
| `VET_TOKEN` | kosong | CA $VET setelah launch |
| `DEBUG` | kosong | Log tambahan |

Tidak ada API key atau secret yang dibutuhkan. Kalau nanti menambah secret, simpan di `.env` (sudah gitignored), jangan di-commit.

## 4. Struktur kode

```
server/src/
  server.mjs     API JSON + SSE + file statis + rate limit
  indexer.mjs    baca log chain: launch, swap v4, curve, transfer, harga pair non-ETH
  metrics.mjs    statistik per token + "ledger" skor (mulai 50, tiap aturan +/- poin dengan alasan)
  db.mjs         skema SQLite
web/
  index.html, landing.css     landing
  app.html, app.js, app.css   terminal (board, token, wallet, alerts)
  docs.html                   docs
  site.css                    palet warna bersama (semua halaman)
  hero/                       plate render Blender + scene.json (kamera untuk Three.js)
web-src/
  trade.mjs      wallet + trade (viem), dibundle ke web/trade.js
  hero3d.mjs     koin 3D live di hero, dibundle ke web/hero3d.js
design/
  blender/hero.py   script render hero (blender -b -P hero.py -- --export --plate)
  logo/             logo SVG/PNG (pakai mark-small untuk ukuran <= 32 px)
```

API: `/api/board`, `/api/token/:ca` (termasuk candles), `/api/wallet/:addr`, `/api/alerts`, `/api/search`, `/api/stats`,
`/api/stream` (SSE), `/api/config`, `/api/img/:ca`, `/api/health`.

Hal teknis yang perlu diketahui:
- RPC publik membatasi `eth_getLogs` 10.000 log per request; indexer memakai block step adaptif.
- RPC publik hanya menyimpan state ~10 menit terakhir (bukan archive).
- Trade pair non-ETH sengaja diblokir di UI ("trade it on Pons"); hanya pair ETH yang bisa di-trade dari Vettly.
- Trade non-ETH yang lama tidak di-backfill ulang (supaya saldo tidak dobel); data non-ETH dihitung sejak restart terakhir.
- Explorer Blockscout ada di belakang Cloudflare: `curl` ke API-nya bisa diblok, buka lewat browser.

## 5. Deploy

Proses Node tunggal, RAM sekitar 80–150 MB, database SQLite ~100 MB per beberapa hari data. Cukup:
- VPS 1 vCPU / 1–2 GB RAM, Node 24, jalankan dengan systemd atau pm2.
- Reverse proxy (Caddy/Nginx) untuk HTTPS ke port 8820. Endpoint `/api/stream` adalah SSE: matikan buffering di proxy.
- Opsional: Cloudflare di depan untuk cache file statis.

Contoh unit systemd:

```ini
[Service]
WorkingDirectory=/opt/vettly/server
Environment=PORT=8820 BACKFILL_HOURS=24
ExecStart=/usr/bin/node src/server.mjs
Restart=always
```

Setelah deploy, buka semua halaman di desktop dan HP, cek tidak ada error di console, dan cek board terisi.

## 6. Checklist launch $VET

1. Domain dibeli, web online di HTTPS, semua halaman dites.
2. Akun X dibuat, bio + link web, post prelaunch 1–2 hari.
3. Launch $VET di Pons (dilakukan dan ditandatangani sendiri oleh pemilik wallet).
4. Set `VET_TOKEN`, restart, cek CA tampil dan tombol salin berfungsi.
5. Pin tweet berisi CA yang sama persis.
6. Post after-launch hanya dengan data asli dari chain.

## 7. Aturan yang wajib dijaga

- **Tidak ada angka palsu.** Semua statistik di web dan post diambil dari chain. Simulasi harus diberi label simulasi.
- **Jangan klaim "audited"** sebelum ada audit pihak ketiga. Tulis "not audited".
- Jangan klaim partner, endorsement, atau afiliasi (Robinhood, Pons, Anthropic, dll). Jangan janji harga naik.
- Jangan sembunyikan wallet dev dari GMGN atau explorer.
- Private key, seed phrase, dan API key **tidak pernah** masuk repo, chat, atau server publik.
- Jangan menyalin teks, logo, atau kode situs lain 1:1.
- Warna logo/koin tetap satu warna (navy), jangan dibuat ramai.

## 8. Kontak

Pemilik proyek: tanyakan langsung ke yang memberi repo ini.
