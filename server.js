const express = require('express');
const cors = require('cors');
const multer = require('multer');
const axios = require('axios');
const cheerio = require('cheerio');
const ytdl = require('@distube/ytdl-core');
const yts = require('yt-search');
const potrace = require('potrace');
const sharp = require('sharp');
const { svgPathProperties } = require('svg-path-properties');
const { create } = require('xmlbuilder2');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const upload = multer({ storage: multer.memoryStorage() });

// ==========================================
// 1. PINTEREST SEARCH SCRAPER
// ==========================================
app.get('/api/pinterest/search', async (req, res) => {
  try {
    const { q, limit = 20 } = req.query;
    if (!q) return res.status(400).json({ status: false, error: 'Parameter ?q= wajib diisi' });

    const sourceUrl = `/search/pins/?q=${encodeURIComponent(q)}&rs=typed`;
    const dataParam = JSON.stringify({
      options: {
        isPrefetch: false,
        query: q,
        scope: 'pins',
        no_fetch_context_on_resource: false,
        page_size: Number(limit)
      },
      context: {}
    });

    const apiUrl = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent(sourceUrl)}&data=${encodeURIComponent(dataParam)}`;
    const response = await axios.get(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
        'X-APP-VERSION': 'c056fb7',
        'X-Pinterest-AppState': 'active',
        'X-Pinterest-Source-Url': sourceUrl
      }
    });

    const results = response.data?.resource_response?.data?.results || [];
    const formatted = results
      .filter(item => item && item.images)
      .slice(0, Number(limit))
      .map(item => ({
        id: item.id,
        title: item.title || item.grid_title || item.description || 'Pinterest Pin',
        description: item.description || '',
        pin_url: `https://www.pinterest.com/pin/${item.id}/`,
        image_orig: item.images?.orig?.url || item.images?.['736x']?.url,
        image_736x: item.images?.['736x']?.url,
        width: item.images?.orig?.width,
        height: item.images?.orig?.height,
        pinner: item.pinner?.username || null
      }));

    res.json({ status: true, query: q, count: formatted.length, results: formatted });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 2. PINTEREST DOWNLOADER (IMAGE & VIDEO)
// ==========================================
app.get('/api/pinterest/download', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) return res.status(400).json({ status: false, error: 'Parameter ?url= wajib diisi' });

    const response = await axios.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      },
      maxRedirects: 5
    });

    const html = response.data;
    const $ = cheerio.load(html);

    let videoUrl = null;
    let imageUrl = $('meta[property="og:image"]').attr('content') || null;
    const title = $('meta[property="og:title"]').attr('content') || $('title').text() || 'Pinterest Media';

    // Extract JSON state embedded in Pinterest HTML
    $('script[type="application/json"]').each((_, el) => {
      const text = $(el).html();
      if (!text) return;
      const mp4Matches = text.match(/https:\/\/v1\.pinimg\.com\/videos\/[^"']+\.mp4/g);
      if (mp4Matches && mp4Matches.length > 0) {
        // Prefer highest resolution (usually 720p)
        videoUrl = mp4Matches.find(u => u.includes('720p')) || mp4Matches[0];
      }
      const origImgMatches = text.match(/https:\/\/i\.pinimg\.com\/originals\/[^"']+\.(jpg|jpeg|png|webp|gif)/g);
      if (origImgMatches && origImgMatches.length > 0) {
        imageUrl = origImgMatches[0];
      }
    });

    if (imageUrl && imageUrl.includes('/236x/')) {
      imageUrl = imageUrl.replace('/236x/', '/originals/');
    }

    res.json({
      status: true,
      title,
      type: videoUrl ? 'video' : 'image',
      download_url: videoUrl || imageUrl,
      video_url: videoUrl,
      image_url: imageUrl
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 3. YOUTUBE SEARCH & DOWNLOADER
// ==========================================
app.get('/api/youtube/search', async (req, res) => {
  try {
    const { q, limit = 10 } = req.query;
    if (!q) return res.status(400).json({ status: false, error: 'Parameter ?q= wajib diisi' });

    const r = await yts(q);
    const videos = r.videos.slice(0, Number(limit)).map(v => ({
      videoId: v.videoId,
      title: v.title,
      url: v.url,
      duration: v.timestamp,
      views: v.views,
      ago: v.ago,
      thumbnail: v.thumbnail,
      author: v.author?.name
    }));
    res.json({ status: true, query: q, results: videos });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

app.get('/api/youtube/download', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url || !ytdl.validateURL(url)) {
      return res.status(400).json({ status: false, error: 'URL YouTube tidak valid' });
    }

    const info = await ytdl.getInfo(url);
    const formats = info.formats
      .filter(f => f.hasVideo || f.hasAudio)
      .map(f => ({
        itag: f.itag,
        container: f.container,
        qualityLabel: f.qualityLabel || null,
        audioBitrate: f.audioBitrate || null,
        hasVideo: f.hasVideo,
        hasAudio: f.hasAudio,
        url: f.url
      }));

    res.json({
      status: true,
      title: info.videoDetails.title,
      author: info.videoDetails.author?.name,
      lengthSeconds: info.videoDetails.lengthSeconds,
      thumbnail: info.videoDetails.thumbnails?.pop()?.url,
      formats
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 4. ALIGHT MOTION PRESET SCRAPER & PARSER
// ==========================================
app.get('/api/alightmotion/preset', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) {
      return res.status(400).json({
        status: false,
        error: 'Parameter ?url= wajib diisi (contoh: https://alight.link/... atau https://alightcreative.com/am/share/...)'
      });
    }

    const response = await axios.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
      },
      maxRedirects: 10
    });

    const finalUrl = response.request?.res?.responseUrl || url;
    const html = response.data;
    const $ = cheerio.load(html);

    const title = $('meta[property="og:title"]').attr('content') || $('title').text().trim();
    const description = $('meta[property="og:description"]').attr('content') || '';
    const thumbnail = $('meta[property="og:image"]').attr('content') || '';

    // Extract project ID or direct XML/ZIP links if exposed in page metadata/scripts
    const projectIdMatch = finalUrl.match(/\/p\/([a-zA-Z0-9_-]+)/) || html.match(/projectId["']?\s*[:=]\s*["']([a-zA-Z0-9_-]+)["']/);
    const projectId = projectIdMatch ? projectIdMatch[1] : null;

    res.json({
      status: true,
      title,
      description,
      thumbnail,
      share_url: finalUrl,
      project_id: projectId,
      deep_link: projectId ? `alightmotion://project/${projectId}` : null
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 5. JPG / PNG TO SVG VECTORIZER
// ==========================================
app.post('/api/convert/image-to-svg', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer' });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload file field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const color = req.body.color || '#000000';
    const threshold = req.body.threshold ? Number(req.body.threshold) : 128;

    // Normalize PNG/JPG/WebP via sharp first
    const normalizedPng = await sharp(imgBuffer).png().toBuffer();

    potrace.trace(normalizedPng, { color, threshold }, (err, svg) => {
      if (err) return res.status(500).json({ status: false, error: err.message });
      if (req.query.raw === 'true') {
        res.setHeader('Content-Type', 'image/svg+xml');
        return res.send(svg);
      }
      res.json({ status: true, svg });
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 6. SVG TO ALIGHT MOTION XML CONVERTER
// ==========================================
function svgToAlightMotionXml(svgString, projectTitle = 'SVG_Vector_Import') {
  const $ = cheerio.load(svgString, { xmlMode: true });
  const svgEl = $('svg');
  const viewBox = (svgEl.attr('viewBox') || '0 0 1080 1080').split(/[\s,]+/).map(Number);
  const width = Math.round(Number(svgEl.attr('width')) || viewBox[2] || 1080);
  const height = Math.round(Number(svgEl.attr('height')) || viewBox[3] || 1080);

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('scene', {
      title: projectTitle,
      width: String(width),
      height: String(height),
      exportWidth: String(width),
      exportHeight: String(height),
      fps: '60',
      totalTime: '5000',
      bgcolor: '#00000000',
      amver: '420'
    });

  let layerId = 1000001;

  $('path, rect, circle, ellipse, polygon').each((idx, el) => {
    const tag = el.tagName.toLowerCase();
    let d = $(el).attr('d') || '';

    if (tag === 'rect') {
      const x = Number($(el).attr('x') || 0);
      const y = Number($(el).attr('y') || 0);
      const w = Number($(el).attr('width') || 100);
      const h = Number($(el).attr('height') || 100);
      d = `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
    } else if (tag === 'circle') {
      const cx = Number($(el).attr('cx') || 0);
      const cy = Number($(el).attr('cy') || 0);
      const r = Number($(el).attr('r') || 50);
      d = `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
    } else if (tag === 'polygon') {
      const pts = ($(el).attr('points') || '').trim().split(/[\s,]+/);
      if (pts.length >= 4) {
        d = `M ${pts[0]} ${pts[1]} ` + pts.slice(2).reduce((acc, val, i) => acc + (i % 2 === 0 ? `L ${val} ` : `${val} `), '') + 'Z';
      }
    }

    if (!d) return;

    let fill = $(el).attr('fill') || '#ffffff';
    if (fill === 'none') fill = '#00000000';
    else if (fill.startsWith('#') && fill.length === 7) fill = '#ff' + fill.slice(1);

    const shape = root.ele('shape', {
      id: String(layerId++),
      label: `Layer_${idx + 1}_${tag}`,
      startTime: '0',
      endTime: '5000',
      fillType: 'color',
      s: '.custom'
    });

    const transform = shape.ele('transform');
    transform.ele('location', { value: `${width / 2},${height / 2},0.0` });
    transform.ele('scale', { value: '1.0,1.0' });
    transform.ele('rotation', { value: '0.0' });
    transform.ele('opacity', { value: '1.0' });

    shape.ele('fillColor', { value: fill });

    // Convert path data to Alight Motion path prop
    const prop = shape.ele('property', { name: 'path', type: 'path' });
    prop.txt(d);
  });

  return root.end({ prettyPrint: true });
}

app.post('/api/convert/svg-to-am-xml', upload.single('svg_file'), (req, res) => {
  try {
    let svgContent = req.file ? req.file.buffer.toString('utf8') : req.body.svg;
    if (!svgContent) {
      return res.status(400).json({ status: false, error: 'Kirim raw SVG di body {"svg": "<svg>...</svg>"} atau upload field "svg_file"' });
    }
    const title = req.body.title || 'SVG_Vector_Import';
    const xml = svgToAlightMotionXml(svgContent, title);

    if (req.query.download === 'true') {
      res.setHeader('Content-Type', 'application/xml');
      res.setHeader('Content-Disposition', `attachment; filename="${title}.xml"`);
      return res.send(xml);
    }
    res.json({ status: true, title, xml });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 7. ALL-IN-ONE PIPELINE: JPG/PNG -> SVG -> ALIGHT MOTION XML
// ==========================================
app.post('/api/convert/image-to-am-xml', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer' });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const color = req.body.color || '#ffffff';
    const threshold = req.body.threshold ? Number(req.body.threshold) : 128;
    const title = req.body.title || 'Image_To_AM_Preset';
    const normalizedPng = await sharp(imgBuffer).png().toBuffer();

    potrace.trace(normalizedPng, { color, threshold }, (err, svg) => {
      if (err) return res.status(500).json({ status: false, error: err.message });
      const xml = svgToAlightMotionXml(svg, title);
      if (req.query.download === 'true') {
        res.setHeader('Content-Type', 'application/xml');
        res.setHeader('Content-Disposition', `attachment; filename="${title}.xml"`);
        return res.send(xml);
      }
      res.json({ status: true, title, svg, xml });
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// API INDEX / HEALTH CHECK
// ==========================================
app.get('/', (req, res) => {
  res.json({
    status: true,
    name: 'All-in-One Media & Alight Motion Tools API',
    endpoints: [
      'GET  /api/pinterest/search?q=anime&limit=10',
      'GET  /api/pinterest/download?url=https://pin.it/...',
      'GET  /api/youtube/search?q=lofi&limit=5',
      'GET  /api/youtube/download?url=https://youtube.com/watch?v=...',
      'GET  /api/alightmotion/preset?url=https://alight.link/...',
      'POST /api/convert/image-to-svg (multipart image atau JSON image_url)',
      'POST /api/convert/svg-to-am-xml (multipart svg_file atau JSON svg)',
      'POST /api/convert/image-to-am-xml (pipeline langsung JPG/PNG -> SVG -> AM XML)'
    ]
  });
});



// ==========================================
// 8. SHORTLINK RESOLVER / UNSHORTEN
// ==========================================
app.get('/api/tools/unshorten', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) return res.status(400).json({ status: false, error: 'Parameter ?url= wajib diisi' });

    try {
      const unshortenRes = await axios.get(`https://unshorten.me/json/${encodeURIComponent(url)}`, { timeout: 6000 });
      if (unshortenRes.data && unshortenRes.data.success && unshortenRes.data.resolved_url) {
        return res.json({
          status: true,
          original_url: url,
          resolved_url: unshortenRes.data.resolved_url
        });
      }
    } catch (_) {}

    const response = await axios.get(url, {
      maxRedirects: 10,
      timeout: 8000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const finalUrl = response.request?.res?.responseUrl || url;
    res.json({ status: true, original_url: url, resolved_url: finalUrl });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 9. IMAGE UPSCALER (2X / 4X LANCZOS + SHARPEN)
// ==========================================
app.post('/api/tools/upscale', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer' });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const scale = Math.min(Number(req.body.scale) || 2, 4);
    const metadata = await sharp(imgBuffer).metadata();
    const newWidth = Math.round((metadata.width || 512) * scale);

    const upscaledBuffer = await sharp(imgBuffer)
      .resize({ width: newWidth, kernel: sharp.kernel.lanczos3 })
      .sharpen({ sigma: 1.2 })
      .png()
      .toBuffer();

    res.setHeader('Content-Type', 'image/png');
    res.send(upscaledBuffer);
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('All-in-One API running on port ' + PORT));
