# All-in-One Media & Alight Motion Tools API

Folder proyek: `/workspace/all-in-one-api`

## Cara Menjalankan
```bash
cd /workspace/all-in-one-api
npm start
```

## Daftar Endpoint
1. `GET  /api/pinterest/search?q=anime&limit=10`
2. `GET  /api/pinterest/download?url=https://pin.it/...`
3. `GET  /api/youtube/search?q=lofi&limit=5`
4. `GET  /api/youtube/download?url=https://youtube.com/watch?v=...`
5. `GET  /api/alightmotion/preset?url=https://alight.link/...`
6. `POST /api/convert/image-to-svg` (upload `image` atau JSON `{"image_url": "..."}`)
7. `POST /api/convert/svg-to-am-xml` (upload `svg_file` atau JSON `{"svg": "..."}`)
8. `POST /api/convert/image-to-am-xml` (pipeline JPG/PNG -> SVG -> AM XML)
9. `GET  /api/tools/unshorten?url=https://...` (bypass shortlink / redirect)
10. `POST /api/tools/upscale` (upload `image` + `scale=2..4`)
