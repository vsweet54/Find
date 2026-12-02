# Daftar Lengkap Endpoint API — All-in-One Tools

Base URL:
- **Lokal:** `http://localhost:3000`
- **Vercel / Produksi:** `https://<domain-vercel-anda>.vercel.app`

---

## 1. Social Media & Downloader
| Method | Endpoint | Parameter Utama | Keterangan |
|---|---|---|---|
| `GET` | `/api/pinterest/search` | `?q=...&limit=10` | Cari pin gambar Pinterest resolusi penuh |
| `GET` | `/api/pinterest/download` | `?url=...` | Unduh video MP4 atau gambar asli dari tautan Pinterest |
| `GET` | `/api/youtube/search` | `?q=...&limit=10` | Cari video YouTube beserta durasi, channel, & thumbnail |
| `GET` | `/api/youtube/download` | `?url=...` | Ambil daftar format video & audio dari tautan YouTube |
| `GET` | `/api/tiktok/download` | `?url=...` | Unduh video TikTok tanpa watermark & audio MP3 |
| `GET` | `/api/tiktok/profile` | `?username=...` | Profil TikTok publik, avatar HD, bio, & statistik |
| `GET` | `/api/instagram/info` | `?url=...` atau `?username=...` | Info profil/postingan publik Instagram & statistik |
| `GET` | `/api/spotify/info` | `?url=...` | Info lagu, album, playlist, artis, sampul, & preview audio |

## 2. Alight Motion & Vector
| Method | Endpoint | Parameter / Body Utama | Keterangan |
|---|---|---|---|
| `GET` | `/api/alightmotion/preset` | `?url=...` | Baca metadata, thumbnail, & tautan preset Alight Motion |
| `GET` | `/api/alightmotion/search` | `?q=...&limit=6` | Cari repositori preset/XML Alight Motion publik & tautan ZIP |
| `POST` | `/api/convert/image-to-svg` | `image` (file) / `image_url`, `color`, `threshold` | Konversi gambar JPG/PNG menjadi vektor SVG |
| `POST` | `/api/convert/svg-to-am-xml` | `svg_file` / `svg`, `title`, `duration`, `fps`, `hole_mode` | Konversi SVG ke XML Alight Motion (dukungan lubang `exclude`) |
| `POST` | `/api/convert/image-to-am-xml` | `image` / `image_url`, `title`, `aspect`, `detail`, `skip_bg` | Pipeline langsung JPG/PNG ke XML Alight Motion multi-warna (VTracer) |

## 3. Web & Image Utilities
| Method | Endpoint | Parameter / Body Utama | Keterangan |
|---|---|---|---|
| `POST` | `/api/tools/upscale` | `image` (file) / `image_url`, `scale` (`2`–`4`) | Perbesar resolusi gambar hingga 4x dengan penajaman |
| `POST` | `/api/tools/image-convert` | `image` (file) / `image_url`, `format` (`webp`/`png`/`jpeg`/`avif`) | Ubah format gambar antar tipe modern |
| `POST` | `/api/tools/image-inspect` | `image` (file) / `image_url` | Cek dimensi piksel, format file, & warna dominan |
| `POST` | `/api/tools/color-palette` | `image` (file) / `image_url`, `count` (`3`–`10`) | Ekstrak palet warna dominan (`#HEX`, `RGB`, persentase) |
| `POST` | `/api/tools/compress-target` | `image` (file) / `image_url`, `target_kb`, `format` | Kompres ukuran foto otomatis di bawah target KB tertentu |
| `POST` | `/api/tools/grid-splitter` | `image` (file) / `image_url`, `rows` (`1`–`3`) | Potong gambar menjadi grid Instagram `3×1`, `3×2`, `3×3` + `.ZIP` |
| `POST` | `/api/tools/remove-bg` | `image` (file) / `image_url`, `tolerance` (`5`–`100`) | Hapus background tepi gambar menjadi PNG transparan |
| `GET` | `/api/tools/qrcode` | `?text=...&size=300` | Buat gambar QR Code instan dari teks atau tautan |
| `GET` | `/api/tools/unshorten` | `?url=...` | Lacak tautan pendek (*shortlink*) ke URL tujuan asli |

## 4. Web & Developer Scrapers
| Method | Endpoint | Parameter / Body Utama | Keterangan |
|---|---|---|---|
| `GET` | `/api/tools/web-meta` | `?url=...` | Ambil meta title, description, OG image, & tautan web |
| `GET` | `/api/tools/web-reader` | `?url=...` | Ekstrak teks bersih artikel web tanpa iklan/navigasi |
| `GET` | `/api/tools/github-repo` | `?repo=owner/name` atau `?url=...` | Info repositori GitHub, bintang, daftar file, & tautan ZIP |
| `GET` | `/api/tools/npm-info` | `?pkg=...` | Info versi terbaru, lisensi, & dependensi paket NPM |
| `GET` | `/api/tools/pypi-info` | `?pkg=...` | Info versi terbaru, ringkasan, & rilis paket Python PyPI |
| `POST` | `/api/tools/crypto-hash` | `text`, `mode`, `jwt` | Generate MD5/SHA256/SHA512, Base64 encode/decode, & decode JWT |

## 5. Network & Domain Tools
| Method | Endpoint | Parameter Utama | Keterangan |
|---|---|---|---|
| `GET` | `/api/tools/dns-lookup` | `?domain=...` | Cek catatan DNS (`A`, `AAAA`, `MX`, `TXT`, `NS`, `CNAME`) |
| `GET` | `/api/tools/ip-info` | `?ip=...` | Cek geolokasi negara, kota, koordinat, & ISP alamat IP |
| `GET` | `/api/tools/http-headers` | `?url=...` | Periksa status HTTP, waktu respons, & response headers |
| `GET` | `/api/tools/whois` | `?domain=...` | Cek tanggal registrasi, kedaluwarsa, & nameserver domain |

## 6. Finance, Public Data & Katalog Hiburan
| Method | Endpoint | Parameter Utama | Keterangan |
|---|---|---|---|
| `GET` | `/api/tools/currency` | `?from=USD&to=IDR&amount=1` | Konversi nilai tukar mata uang antar negara |
| `GET` | `/api/tools/crypto` | `?coins=bitcoin,ethereum&vs=idr,usd` | Cek harga aset kripto terkini dalam IDR/USD |
| `GET` | `/api/tools/bmkg-gempa` | *(tanpa parameter)* | Data gempa bumi terbaru BMKG beserta peta shakemap |
| `GET` | `/api/tools/weather` | `?lat=...&lon=...` | Prakiraan cuaca terkini berdasarkan koordinat |
| `GET` | `/api/tools/anime-search` | `?q=...&limit=8` | Pencarian anime (AniList + Kitsu), skor rating, episode, & trailer |
| `GET` | `/api/tools/media-catalog` | `?q=...&limit=6` | Pencarian katalog film & serial TV publik (TVMaze) |

## 7. Sistem, Frontend, Unduh ZIP & SEO
| Method | Endpoint | Keterangan |
|---|---|---|
| `GET` | `/` | Halaman utama Web UI (tambahkan `?format=json` untuk melihat daftar endpoint JSON) |
| `GET` | `/api/health` | Status kesehatan server & daftar manifest endpoint |
| `GET` | `/api/download-source.zip` | Unduh paket ZIP source code proyek beserta dokumentasi |
| `GET` | `/sitemap.xml` | Sitemap XML dinamis berisi seluruh URL halaman & tools |
| `GET` | `/robots.txt` | Konfigurasi crawler mesin pencari yang menunjuk ke `/sitemap.xml` |
