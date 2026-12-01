# All-in-One Tools & Media API (BoldKit Neubrutalism UI)

Web UI interaktif berbasis desain **BoldKit Neubrutalism** dan REST API terpadu untuk media downloader, scraper, network utilities, public data, dan konverter preset Alight Motion.

## Cara Menjalankan
```bash
npm install
npm start
```
Buka **`http://localhost:3000`** di browser untuk mengakses Dashboard Web UI, atau gunakan **`GET /api/health`** untuk melihat manifest JSON endpoint.

## Daftar 28 Endpoint Aktif

### Pinterest Tools
1. `GET  /api/pinterest/search?q=anime&limit=10` — Pencarian pin resolusi asli (`orig` & `736x`)
2. `GET  /api/pinterest/download?url=https://pin.it/...` — Unduh gambar & video MP4 Pinterest

### YouTube Tools
3. `GET  /api/youtube/search?q=lofi&limit=5` — Pencarian video YouTube
4. `GET  /api/youtube/download?url=https://youtube.com/watch?v=...` — Ekstrak format & URL stream YouTube

### TikTok Tools
5. `GET  /api/tiktok/download?url=https://www.tiktok.com/...` — Unduh video TikTok tanpa watermark (HD/SD), audio MP3, & slide foto

### Alight Motion & Vector
6. `GET  /api/alightmotion/preset?url=https://alight.link/...` — Parser metadata & deep link preset Alight Motion
7. `POST /api/convert/image-to-svg` — Konversi JPG/PNG ke vektor SVG (upload `image` atau JSON `{"image_url": "..."}`)
8. `POST /api/convert/svg-to-am-xml` — Konversi SVG ke Alight Motion XML (upload `svg_file` atau JSON `{"svg": "..."}`)
9. `POST /api/convert/image-to-am-xml` — Pipeline otomatis JPG/PNG -> SVG -> Alight Motion XML

### Web & Image Utilities
10. `GET  /api/tools/unshorten?url=https://...` — Bypass shortlink / pelacak redirect
11. `POST /api/tools/upscale` — Pembesar resolusi gambar 2x–4x (upload `image` + `scale=2..4`)
12. `GET  /api/tools/qrcode?text=https://...&size=320` — Generator QR Code PNG / DataURL
13. `POST /api/tools/image-convert` — Konversi format gambar (`webp`, `png`, `jpeg`, `avif`)
14. `POST /api/tools/image-inspect` — Inspeksi dimensi, format, alpha, & warna dominan gambar

### Web & Developer Scrapers
15. `GET  /api/tools/web-meta?url=https://...` — Scraper title, meta description, OpenGraph image, & links
16. `GET  /api/tools/github-repo?repo=owner/name` — Scraper metadata repositori GitHub, root files, & link ZIP
17. `GET  /api/tools/npm-info?pkg=express` — Scraper detail versi, lisensi, & dependensi paket NPM
18. `GET  /api/tools/pypi-info?pkg=requests` — Scraper versi, author, lisensi, & file rilis paket Python PyPI
19. `POST /api/tools/crypto-hash` — Generator hash MD5/SHA-1/SHA-256/SHA-512, UUID v4, Base64, & JWT decoder

### Network & Domain Tools
20. `GET  /api/tools/dns-lookup?domain=github.com` — Lookup record DNS (`A`, `AAAA`, `MX`, `TXT`, `NS`, `CNAME`)
21. `GET  /api/tools/ip-info?ip=8.8.8.8` — Pelacak geolokasi IP, koordinat, timezone, ASN, & ISP
22. `GET  /api/tools/http-headers?url=https://...` — Inspeksi status HTTP, latensi respons, & headers
23. `GET  /api/tools/whois?domain=github.com` — Cek registrasi domain resmi via protokol RDAP WHOIS

### Finance & Data Utilities
24. `GET  /api/tools/currency?from=USD&to=IDR&amount=1` — Konverter kurs mata uang real-time
25. `GET  /api/tools/crypto?ids=bitcoin,ethereum,solana&vs=idr,usd` — Harga aset kripto real-time (CoinGecko)

### Public Data & Weather
26. `GET  /api/tools/bmkg-gempa` — Data gempa bumi terkini resmi BMKG Indonesia beserta shakemap
27. `GET  /api/tools/weather?lat=-6.2&lon=106.8` — Prakiraan cuaca global terkini (Open-Meteo)

### Spotify Tools
28. `GET  /api/spotify/info?url=https://open.spotify.com/track/...` — Metadata publik track/album/playlist/artist, cover, audio preview, & tracklist (tanpa OAuth/client secret)
