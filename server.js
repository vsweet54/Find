const express = require('express');
const cors = require('cors');
const multer = require('multer');
const axios = require('axios');
const cheerio = require('cheerio');
const ytdl = require('@distube/ytdl-core');
const yts = require('yt-search');
const potrace = require('potrace');
const { vectorize, ColorMode, Hierarchical, PathSimplifyMode } = require('@neplex/vectorizer');
const sharp = require('sharp');
const { svgPathProperties } = require('svg-path-properties');
const { create } = require('xmlbuilder2');
const QRCode = require('qrcode');
const JSZip = require('jszip');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const upload = multer({ storage: multer.memoryStorage() });
app.use(express.static(path.join(__dirname, 'public')));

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

    const homeResp = await axios.get('https://www.pinterest.com/', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    const setCookies = homeResp.headers['set-cookie'] || [];
    const cookieHeader = setCookies.map(c => c.split(';')[0]).join('; ');
    const csrfMatch = cookieHeader.match(/csrftoken=([^;]+)/);
    const csrfToken = csrfMatch ? csrfMatch[1] : '';

    const apiUrl = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent(sourceUrl)}&data=${encodeURIComponent(dataParam)}`;
    const response = await axios.get(apiUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'Referer': `https://www.pinterest.com${sourceUrl}`,
        'X-Requested-With': 'XMLHttpRequest',
        'X-CSRFToken': csrfToken,
        'Cookie': cookieHeader,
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

    const ytResp = await axios.post(
      'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
      {
        context: {
          client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'id', gl: 'ID' }
        },
        query: q
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        },
        maxBodyLength: Infinity
      }
    );

    const videos = [];
    function collectVideos(node) {
      if (!node || typeof node !== 'object' || videos.length >= Number(limit)) return;
      if (node.videoRenderer && node.videoRenderer.videoId) {
        const vr = node.videoRenderer;
        const vid = vr.videoId;
        const title = vr.title?.runs?.map(r => r.text).join('') || 'YouTube Video';
        const author = vr.ownerText?.runs?.[0]?.text || vr.longBylineText?.runs?.[0]?.text || null;
        const duration = vr.lengthText?.simpleText || 'LIVE';
        const views = vr.viewCountText?.simpleText || '';
        const ago = vr.publishedTimeText?.simpleText || '';
        const thumbs = vr.thumbnail?.thumbnails || [];
        const thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url : `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        videos.push({
          videoId: vid,
          title,
          url: `https://www.youtube.com/watch?v=${vid}`,
          duration,
          views,
          ago,
          thumbnail,
          author
        });
        return;
      }
      if (Array.isArray(node)) {
        for (const item of node) collectVideos(item);
      } else {
        for (const val of Object.values(node)) collectVideos(val);
      }
    }
    collectVideos(ytResp.data);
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
function svgToAlightMotionXml(svgString, projectTitle = 'SVG_Vector_Import', options = {}) {
  const skipFullBg = Boolean(options.skipFullBg);
  const skipWhiteBg = Boolean(options.skipWhiteBg);
  const maxLayers = Number(options.maxLayers) || 400;
  const aspect = (options.aspect || 'original').toLowerCase();
  const durationSec = Math.min(60, Math.max(1, Number(options.duration) || 5));
  const totalTimeMs = String(Math.round(durationSec * 1000));
  const fpsVal = [24, 25, 30, 60].includes(Number(options.fps)) ? String(Number(options.fps)) : '60';
  const holeMode = (options.holeMode || 'exclude').toLowerCase();

  const $ = cheerio.load(svgString, { xmlMode: true });
  const svgEl = $('svg');
  const attrW = parseFloat(svgEl.attr('width'));
  const attrH = parseFloat(svgEl.attr('height'));
  const rawVb = svgEl.attr('viewBox');
  const viewBoxRaw = rawVb ? rawVb.trim().split(/[\s,]+/).map(Number) : [0, 0, attrW || 1080, attrH || 1080];
  const vbX = Number.isFinite(viewBoxRaw[0]) ? viewBoxRaw[0] : 0;
  const vbY = Number.isFinite(viewBoxRaw[1]) ? viewBoxRaw[1] : 0;
  const vbW = Number.isFinite(viewBoxRaw[2]) && viewBoxRaw[2] > 0 ? viewBoxRaw[2] : (attrW || 1080);
  const vbH = Number.isFinite(viewBoxRaw[3]) && viewBoxRaw[3] > 0 ? viewBoxRaw[3] : (attrH || 1080);

  const srcW = Math.round(Number.isFinite(attrW) && attrW > 0 ? attrW : vbW);
  const srcH = Math.round(Number.isFinite(attrH) && attrH > 0 ? attrH : vbH);

  let width = srcW;
  let height = srcH;
  if (aspect === '1:1') { width = 1080; height = 1080; }
  else if (aspect === '9:16') { width = 1080; height = 1920; }
  else if (aspect === '16:9') { width = 1920; height = 1080; }

  // Fit source artwork cleanly inside target canvas while preserving aspect ratio
  const fitScale = aspect === 'original' ? 1 : Math.min((width * 0.9) / vbW, (height * 0.9) / vbH);
  const scaleX = aspect === 'original' ? (width / vbW) : fitScale;
  const scaleY = aspect === 'original' ? (height / vbH) : fitScale;
  const offsetX = aspect === 'original' ? 0 : (width - vbW * scaleX) / 2;
  const offsetY = aspect === 'original' ? 0 : (height - vbH * scaleY) / 2;

  function normalizeColor(rawColor, fallback = '#ffffffff') {
    if (!rawColor) return fallback;
    const c = rawColor.trim().toLowerCase();
    if (c === 'none' || c === 'transparent') return '#00000000';
    if (c === 'black') return '#ff000000';
    if (c === 'white') return '#ffffffff';
    if (c === 'red') return '#ffff0000';
    if (c === 'green') return '#ff008000';
    if (c === 'blue') return '#ff0000ff';
    const rgbMatch = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(d+)(?:\s*,\s*([\d.]+))?\s*\)$/);
    if (rgbMatch) {
      const r = Math.min(255, Number(rgbMatch[1])).toString(16).padStart(2, '0');
      const g = Math.min(255, Number(rgbMatch[2])).toString(16).padStart(2, '0');
      const b = Math.min(255, Number(rgbMatch[3])).toString(16).padStart(2, '0');
      const a = rgbMatch[4] !== undefined ? Math.round(Math.min(1, Math.max(0, Number(rgbMatch[4]))) * 255).toString(16).padStart(2, '0') : 'ff';
      return '#' + a + r + g + b;
    }
    if (c.startsWith('#')) {
      const hex = c.slice(1);
      if (hex.length === 3) {
        return '#ff' + hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
      }
      if (hex.length === 6) return '#ff' + hex;
      if (hex.length === 8) return '#' + hex.slice(6, 8) + hex.slice(0, 6);
    }
    return fallback;
  }

  function extractStyleProp(el, propName) {
    const direct = $(el).attr(propName);
    if (direct) return direct;
    const style = $(el).attr('style') || '';
    const m = style.match(new RegExp('(?:^|;)\\s*' + propName + '\\s*:\\s*([^;]+)', 'i'));
    if (m) return m[1].trim();
    const parentWithProp = $(el).parents().filter((_, p) => $(p).attr(propName)).first();
    if (parentWithProp.length) return parentWithProp.attr(propName);
    return null;
  }

  function parseTransformAttr(transformStr) {
    let tx = 0, ty = 0, sx = 1, sy = 1;
    if (!transformStr) return { tx, ty, sx, sy };
    const tMatch = transformStr.match(/translate\(([^)]+)\)/i);
    if (tMatch) {
      const parts = tMatch[1].trim().split(/[\s,]+/).map(Number);
      if (Number.isFinite(parts[0])) tx = parts[0];
      if (Number.isFinite(parts[1])) ty = parts[1];
    }
    const sMatch = transformStr.match(/scale\(([^)]+)\)/i);
    if (sMatch) {
      const parts = sMatch[1].trim().split(/[\s,]+/).map(Number);
      if (Number.isFinite(parts[0])) sx = parts[0];
      sy = Number.isFinite(parts[1]) ? parts[1] : sx;
    }
    return { tx, ty, sx, sy };
  }

  function getCumulativeTransform(el) {
    let tx = 0, ty = 0, sx = 1, sy = 1;
    const chain = [...$(el).parents().toArray().reverse(), el];
    for (const node of chain) {
      const t = parseTransformAttr($(node).attr('transform'));
      tx += t.tx * sx;
      ty += t.ty * sy;
      sx *= t.sx;
      sy *= t.sy;
    }
    return { tx, ty, sx, sy };
  }

  // Convert SVG path d (including relative m/l/h/v/c/s/q/t/a) into clean absolute M/L/C/Q/A/Z subpaths
  // AND compute each subpath's local coordinates centered at its own bounding box (cx, cy)
  function convertPathToAMSubpaths(d, elTransform) {
    const tokens = d.match(/[MmZzLlHhVvCcSsQqTtAa]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
    if (!tokens) return [];

    const rawSubpaths = [];
    let i = 0;
    let cmd = '';
    let cx = 0, cy = 0;
    let startX = 0, startY = 0;
    let lastCtrlX = 0, lastCtrlY = 0;
    let lastCmd = '';
    let currentOps = [];

    const toScene = (x, y) => {
      const txPtX = x * elTransform.sx + elTransform.tx;
      const txPtY = y * elTransform.sy + elTransform.ty;
      return [
        (txPtX - vbX) * scaleX + offsetX,
        (txPtY - vbY) * scaleY + offsetY
      ];
    };

    const flushSub = () => {
      if (currentOps.length >= 2) {
        rawSubpaths.push(currentOps);
      }
      currentOps = [];
    };

    const nextNum = () => Number(tokens[i++]);

    while (i < tokens.length) {
      if (/^[A-Za-z]$/.test(tokens[i])) {
        cmd = tokens[i++];
      }

      if (cmd === 'M' || cmd === 'm') {
        flushSub();
        const x = nextNum(), y = nextNum();
        cx = cmd === 'm' ? cx + x : x;
        cy = cmd === 'm' ? cy + y : y;
        startX = cx; startY = cy;
        lastCtrlX = cx; lastCtrlY = cy;
        const [sx, sy] = toScene(cx, cy);
        currentOps.push({ type: 'M', pts: [[sx, sy]] });
        cmd = cmd === 'm' ? 'l' : 'L';
        lastCmd = 'M';
      } else if (cmd === 'L' || cmd === 'l') {
        const x = nextNum(), y = nextNum();
        cx = cmd === 'l' ? cx + x : x;
        cy = cmd === 'l' ? cy + y : y;
        lastCtrlX = cx; lastCtrlY = cy;
        const [sx, sy] = toScene(cx, cy);
        currentOps.push({ type: 'L', pts: [[sx, sy]] });
        lastCmd = 'L';
      } else if (cmd === 'H' || cmd === 'h') {
        const x = nextNum();
        cx = cmd === 'h' ? cx + x : x;
        lastCtrlX = cx; lastCtrlY = cy;
        const [sx, sy] = toScene(cx, cy);
        currentOps.push({ type: 'L', pts: [[sx, sy]] });
        lastCmd = 'L';
      } else if (cmd === 'V' || cmd === 'v') {
        const y = nextNum();
        cy = cmd === 'v' ? cy + y : y;
        lastCtrlX = cx; lastCtrlY = cy;
        const [sx, sy] = toScene(cx, cy);
        currentOps.push({ type: 'L', pts: [[sx, sy]] });
        lastCmd = 'L';
      } else if (cmd === 'C' || cmd === 'c') {
        const x1 = nextNum(), y1 = nextNum(), x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
        const ax1 = cmd === 'c' ? cx + x1 : x1;
        const ay1 = cmd === 'c' ? cy + y1 : y1;
        const ax2 = cmd === 'c' ? cx + x2 : x2;
        const ay2 = cmd === 'c' ? cy + y2 : y2;
        cx = cmd === 'c' ? cx + x : x;
        cy = cmd === 'c' ? cy + y : y;
        lastCtrlX = ax2; lastCtrlY = ay2;
        currentOps.push({
          type: 'C',
          pts: [toScene(ax1, ay1), toScene(ax2, ay2), toScene(cx, cy)]
        });
        lastCmd = 'C';
      } else if (cmd === 'S' || cmd === 's') {
        const x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
        const ax1 = (lastCmd === 'C' || lastCmd === 'S') ? 2 * cx - lastCtrlX : cx;
        const ay1 = (lastCmd === 'C' || lastCmd === 'S') ? 2 * cy - lastCtrlY : cy;
        const ax2 = cmd === 's' ? cx + x2 : x2;
        const ay2 = cmd === 's' ? cy + y2 : y2;
        cx = cmd === 's' ? cx + x : x;
        cy = cmd === 's' ? cy + y : y;
        lastCtrlX = ax2; lastCtrlY = ay2;
        currentOps.push({
          type: 'C',
          pts: [toScene(ax1, ay1), toScene(ax2, ay2), toScene(cx, cy)]
        });
        lastCmd = 'S';
      } else if (cmd === 'Q' || cmd === 'q') {
        const x1 = nextNum(), y1 = nextNum(), x = nextNum(), y = nextNum();
        const ax1 = cmd === 'q' ? cx + x1 : x1;
        const ay1 = cmd === 'q' ? cy + y1 : y1;
        const endX = cmd === 'q' ? cx + x : x;
        const endY = cmd === 'q' ? cy + y : y;
        // Elevate quadratic Bezier to cubic Bezier (AM natively uses C curves)
        const c1x = cx + (2 / 3) * (ax1 - cx);
        const c1y = cy + (2 / 3) * (ay1 - cy);
        const c2x = endX + (2 / 3) * (ax1 - endX);
        const c2y = endY + (2 / 3) * (ay1 - endY);
        cx = endX; cy = endY;
        lastCtrlX = ax1; lastCtrlY = ay1;
        currentOps.push({
          type: 'C',
          pts: [toScene(c1x, c1y), toScene(c2x, c2y), toScene(cx, cy)]
        });
        lastCmd = 'Q';
      } else if (cmd === 'T' || cmd === 't') {
        const x = nextNum(), y = nextNum();
        const ax1 = (lastCmd === 'Q' || lastCmd === 'T') ? 2 * cx - lastCtrlX : cx;
        const ay1 = (lastCmd === 'Q' || lastCmd === 'T') ? 2 * cy - lastCtrlY : cy;
        const endX = cmd === 't' ? cx + x : x;
        const endY = cmd === 't' ? cy + y : y;
        const c1x = cx + (2 / 3) * (ax1 - cx);
        const c1y = cy + (2 / 3) * (ay1 - cy);
        const c2x = endX + (2 / 3) * (ax1 - endX);
        const c2y = endY + (2 / 3) * (ay1 - endY);
        cx = endX; cy = endY;
        lastCtrlX = ax1; lastCtrlY = ay1;
        currentOps.push({
          type: 'C',
          pts: [toScene(c1x, c1y), toScene(c2x, c2y), toScene(cx, cy)]
        });
        lastCmd = 'T';
      } else if (cmd === 'A' || cmd === 'a') {
        const rx = nextNum(), ry = nextNum(), rot = nextNum(), laf = nextNum(), sf = nextNum(), x = nextNum(), y = nextNum();
        const endX = cmd === 'a' ? cx + x : x;
        const endY = cmd === 'a' ? cy + y : y;
        // Sample arc into smooth line segments so AM never fails on SVG A commands
        const arcProps = new svgPathProperties(`M ${cx} ${cy} A ${rx} ${ry} ${rot} ${laf} ${sf} ${endX} ${endY}`);
        const aLen = arcProps.getTotalLength();
        const segs = Math.min(32, Math.max(6, Math.ceil(aLen / 8)));
        for (let s = 1; s <= segs; s++) {
          const p = arcProps.getPointAtLength((s / segs) * aLen);
          currentOps.push({ type: 'L', pts: [toScene(p.x, p.y)] });
        }
        cx = endX; cy = endY;
        lastCtrlX = cx; lastCtrlY = cy;
        lastCmd = 'A';
      } else if (cmd === 'Z' || cmd === 'z') {
        cx = startX; cy = startY;
        currentOps.push({ type: 'Z', pts: [] });
        flushSub();
        lastCmd = 'Z';
      } else {
        i++;
      }
    }
    flushSub();

    return rawSubpaths.map(ops => {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const op of ops) {
        for (const [px, py] of op.pts) {
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        }
      }
      if (!Number.isFinite(minX)) return null;
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;

      const dParts = ops.map(op => {
        if (op.type === 'Z') return 'Z';
        const coords = op.pts
          .map(([px, py]) => `${(px - centerX).toFixed(2)} ${(py - centerY).toFixed(2)}`)
          .join(' ');
        return `${op.type} ${coords}`;
      });

      return {
        minX,
        minY,
        maxX,
        maxY,
        centerX: centerX.toFixed(6),
        centerY: centerY.toFixed(6),
        boxW: maxX - minX,
        boxH: maxY - minY,
        d: dParts.join(' ')
      };
    }).filter(Boolean);
  }

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('scene', {
      title: projectTitle,
      width: String(width),
      height: String(height),
      exportWidth: String(width),
      exportHeight: String(height),
      precompose: 'dynamicResolution',
      bgcolor: '#00000000',
      totalTime: totalTimeMs,
      fps: fpsVal,
      modifiedTime: String(Date.now()),
      amver: '1028425',
      ffver: '106',
      am: 'com.alightcreative.motion/5.0.273.1028425',
      amplatform: 'android',
      retime: 'freeze',
      retimeAdaptFPS: 'false'
    });

  let layerId = 101;

  $('path, rect, circle, ellipse, polygon, polyline').each((idx, el) => {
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
      const k = 0.5522847498;
      d = `M ${cx} ${cy - r} C ${cx + r * k} ${cy - r} ${cx + r} ${cy - r * k} ${cx + r} ${cy} C ${cx + r} ${cy + r * k} ${cx + r * k} ${cy + r} ${cx} ${cy + r} C ${cx - r * k} ${cy + r} ${cx - r} ${cy + r * k} ${cx - r} ${cy} C ${cx - r} ${cy - r * k} ${cx - r * k} ${cy - r} ${cx} ${cy - r} Z`;
    } else if (tag === 'ellipse') {
      const cx = Number($(el).attr('cx') || 0);
      const cy = Number($(el).attr('cy') || 0);
      const rx = Number($(el).attr('rx') || 50);
      const ry = Number($(el).attr('ry') || 50);
      const k = 0.5522847498;
      d = `M ${cx} ${cy - ry} C ${cx + rx * k} ${cy - ry} ${cx + rx} ${cy - ry * k} ${cx + rx} ${cy} C ${cx + rx} ${cy + ry * k} ${cx + rx * k} ${cy + ry} ${cx} ${cy + ry} C ${cx - rx * k} ${cy + ry} ${cx - rx} ${cy + ry * k} ${cx - rx} ${cy} C ${cx - rx} ${cy - ry * k} ${cx - rx * k} ${cy - ry} ${cx} ${cy - ry} Z`;
    } else if (tag === 'polygon' || tag === 'polyline') {
      const pts = ($(el).attr('points') || '').trim().split(/[\s,]+/);
      if (pts.length >= 4) {
        d = `M ${pts[0]} ${pts[1]} ` + pts.slice(2).reduce((acc, val, i) => acc + (i % 2 === 0 ? `L ${val} ` : `${val} `), '') + (tag === 'polygon' ? 'Z' : '');
      }
    }

    if (!d) return;

    const rawFill = extractStyleProp(el, 'fill');
    const rawStroke = extractStyleProp(el, 'stroke');
    const strokeWidth = parseFloat(extractStyleProp(el, 'stroke-width')) || 0;
    const fillHex = normalizeColor(rawFill, '#ffffffff');
    const strokeHex = normalizeColor(rawStroke, '#00000000');
    const elTransform = getCumulativeTransform(el);

    const subpaths = convertPathToAMSubpaths(d, elTransform);
    if (!subpaths.length) return;

    // Sort subpaths outer-first by area so enclosing contour is always emitted before inner holes
    subpaths.sort((a, b) => (b.boxW * b.boxH) - (a.boxW * a.boxH));

    subpaths.forEach((sub, subIdx) => {
      if (layerId - 101 >= maxLayers) return;
      // Skip tiny noise specks (< 1.5px)
      if (sub.boxW < 1.5 && sub.boxH < 1.5) return;
      const artW = vbW * scaleX;
      const artH = vbH * scaleY;
      // Skip full-canvas background rectangle if requested
      if (skipFullBg && sub.boxW > artW * 0.92 && sub.boxH > artH * 0.92) return;
      // Skip near-white outer backdrop shapes when skipWhiteBg is active
      if (skipWhiteBg && /^#ff(f[8-9a-f]){3}$/i.test(fillHex) && sub.boxW > artW * 0.55 && sub.boxH > artH * 0.55) return;

      // Detect if this subpath is an enclosed hole inside a larger subpath of the same path
      const isEnclosedHole = subIdx > 0 && subpaths.slice(0, subIdx).some(outer =>
        sub.minX > outer.minX + 0.5 &&
        sub.maxX < outer.maxX - 0.5 &&
        sub.minY > outer.minY + 0.5 &&
        sub.maxY < outer.maxY - 0.5
      );

      const shapeAttrs = {
        id: String(layerId++),
        label: isEnclosedHole ? `Hole_${layerId - 100}` : `Shape_${layerId - 100}`,
        startTime: '0',
        endTime: totalTimeMs,
        fillType: fillHex === '#00000000' ? 'none' : 'color',
        mediaFillMode: 'fill'
      };
      if (isEnclosedHole && holeMode === 'exclude') {
        shapeAttrs.blending = 'exclude';
      }

      // Exact Alight Motion native vector schema (verified from am-code & Image-to-vektor.xml):
      // NO s= attribute on <shape>, with <path d="M ... C ... Z" /> child!
      const shape = root.ele('shape', shapeAttrs);

      const transform = shape.ele('transform');
      transform.ele('location', { value: `${sub.centerX},${sub.centerY},0.000000` });

      if (fillHex !== '#00000000') {
        shape.ele('fillColor', { value: fillHex });
      }

      if (strokeHex !== '#00000000' && strokeWidth > 0) {
        const ps = shape.ele('path-stroke', {
          direction: 'centered',
          endCap: 'round',
          join: 'round'
        });
        ps.ele('color', { value: strokeHex });
        ps.ele('size', { value: (strokeWidth * scaleX * elTransform.sx).toFixed(6) });
      }

      shape.ele('path', { d: sub.d });
    });
  });

  if (layerId === 101) {
    const shape = root.ele('shape', {
      id: String(layerId++),
      label: 'Empty_Shape',
      startTime: '0',
      endTime: totalTimeMs,
      fillType: 'color',
      mediaFillMode: 'fill',
      s: '.rect'
    });
    const transform = shape.ele('transform');
    transform.ele('location', { value: `${(width / 2).toFixed(6)},${(height / 2).toFixed(6)},0.000000` });
    shape.ele('fillColor', { value: '#ffffffff' });
    shape.ele('property', { name: 'size', type: 'vec2', value: '100.000000,100.000000' });
  }

  return root.end({ prettyPrint: true });
}

app.post('/api/convert/svg-to-am-xml', upload.single('svg_file'), (req, res) => {
  try {
    let svgContent = req.file ? req.file.buffer.toString('utf8') : req.body.svg;
    if (!svgContent) {
      return res.status(400).json({ status: false, error: 'Kirim raw SVG di body {"svg": "<svg>...</svg>"} atau upload field "svg_file"' });
    }
    const title = req.body.title || 'SVG_Vector_Import';
    const xml = svgToAlightMotionXml(svgContent, title, {
      duration: req.body.duration,
      fps: req.body.fps,
      holeMode: req.body.hole_mode || 'exclude'
    });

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

    const title = req.body.title || 'Image_To_AM_Preset';
    const aspect = (req.body.aspect || 'original').toLowerCase();
    const detail = (req.body.detail || 'standard').toLowerCase();
    const skipBg = req.body.skip_bg !== 'false' && req.body.skip_bg !== false;

    const detailProfiles = {
      light: { targetDim: 800, filterSpeckle: 12, colorPrecision: 5, layerDifference: 28, maxLayers: 90, minArea: 28 },
      standard: { targetDim: 1100, filterSpeckle: 6, colorPrecision: 6, layerDifference: 18, maxLayers: 200, minArea: 14 },
      ultra: { targetDim: 1400, filterSpeckle: 3, colorPrecision: 7, layerDifference: 12, maxLayers: 380, minArea: 6 }
    };
    const prof = detailProfiles[detail] || detailProfiles.standard;

    const meta = await sharp(imgBuffer).metadata();
    const longestSide = Math.max(meta.width || 1, meta.height || 1);

    // Upscale low-res/blurry inputs with Lanczos3 + Unsharp Mask so VTracer traces razor-sharp edges
    let pipeline = sharp(imgBuffer).resize({
      width: prof.targetDim,
      height: prof.targetDim,
      fit: 'inside',
      kernel: sharp.kernel.lanczos3,
      withoutEnlargement: false
    });

    if (longestSide < prof.targetDim) {
      pipeline = pipeline.sharpen({ sigma: 1.4, m1: 1.2, m2: 2.5 });
    } else {
      pipeline = pipeline.sharpen({ sigma: 0.8, m1: 0.8, m2: 1.5 });
    }

    const pngBuffer = await pipeline.png().toBuffer();

    const tracedSvg = await vectorize(pngBuffer, {
      colorMode: ColorMode.Color,
      hierarchical: Hierarchical.Stacked,
      filterSpeckle: prof.filterSpeckle,
      colorPrecision: prof.colorPrecision,
      layerDifference: prof.layerDifference,
      mode: PathSimplifyMode.Spline,
      cornerThreshold: 50,
      lengthThreshold: 3.0,
      maxIterations: 15,
      spliceThreshold: 40,
      pathPrecision: 3
    });

    // Sort traced paths largest-to-smallest area BEFORE capping maxLayers so major shapes are never cut off
    const $s = cheerio.load(tracedSvg, { xmlMode: true });
    const svgRoot = $s('svg');
    const w = parseFloat(svgRoot.attr('width')) || prof.targetDim;
    const h = parseFloat(svgRoot.attr('height')) || prof.targetDim;

    const scoredPaths = [];
    svgRoot.find('path').each((_, el) => {
      const d = $s(el).attr('d') || '';
      const nums = d.match(/[-+]?(?:\d*\.\d+|\d+)/g);
      if (!nums || nums.length < 6) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const x = Number(nums[i]), y = Number(nums[i + 1]);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      const bw = maxX - minX;
      const bh = maxY - minY;
      const area = bw * bh;
      if (area < prof.minArea) return;
      scoredPaths.push({ el, area });
    });

    scoredPaths.sort((a, b) => b.area - a.area);
    const keptPaths = scoredPaths.slice(0, prof.maxLayers + 10);
    svgRoot.empty();
    for (const item of keptPaths) {
      svgRoot.append(item.el);
    }
    const sortedSvg = $s.xml();

    const xml = svgToAlightMotionXml(sortedSvg, title, {
      skipFullBg: skipBg,
      skipWhiteBg: skipBg,
      aspect,
      maxLayers: prof.maxLayers,
      duration: req.body.duration,
      fps: req.body.fps,
      holeMode: 'exclude'
    });

    if (req.query.download === 'true') {
      res.setHeader('Content-Type', 'application/xml');
      res.setHeader('Content-Disposition', `attachment; filename="${title}.xml"`);
      return res.send(xml);
    }
    res.json({ status: true, title, svg: sortedSvg, xml });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// API INDEX / HEALTH CHECK
// ==========================================
const API_MANIFEST = {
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
    'POST /api/convert/image-to-am-xml (pipeline langsung JPG/PNG -> SVG -> AM XML)',
    'GET  /api/tools/unshorten?url=https://...',
    'POST /api/tools/upscale (multipart image + scale=2..4)',
    'GET  /api/tiktok/download?url=https://www.tiktok.com/...',
    'GET  /api/tools/web-meta?url=https://...',
    'GET  /api/tools/github-repo?repo=owner/name',
    'GET  /api/tools/npm-info?pkg=express',
    'GET  /api/tools/qrcode?text=https://...&size=300',
    'POST /api/tools/image-convert (multipart image + format=webp|png|jpeg|avif)',
    'GET  /api/tools/dns-lookup?domain=github.com',
    'GET  /api/tools/ip-info?ip=8.8.8.8',
    'GET  /api/tools/currency?from=USD&to=IDR&amount=1',
    'POST /api/tools/image-inspect (multipart image atau JSON image_url)',
    'GET  /api/tools/http-headers?url=https://...',
    'GET  /api/tools/whois?domain=github.com',
    'GET  /api/tools/pypi-info?pkg=requests',
    'GET  /api/tools/bmkg-gempa',
    'GET  /api/tools/weather?lat=-6.2&lon=106.8',
    'GET  /api/tools/crypto?ids=bitcoin,ethereum,solana&vs=idr,usd',
    'POST /api/tools/crypto-hash (JSON text + algo/base64/jwt)',
    'GET  /api/spotify/info?url=https://open.spotify.com/track/...'
  ]
};

app.get('/api/health', (req, res) => {
  res.json(API_MANIFEST);
});

app.get('/', (req, res) => {
  if (req.query.format === 'json' || (req.headers.accept && !req.headers.accept.includes('text/html'))) {
    return res.json(API_MANIFEST);
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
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

// ==========================================
// 10. TIKTOK NO-WATERMARK DOWNLOADER & AUDIO
// ==========================================
app.get('/api/tiktok/download', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) return res.status(400).json({ status: false, error: 'Parameter ?url= wajib diisi' });

    const response = await axios.post(
      'https://www.tikwm.com/api/',
      new URLSearchParams({ url, hd: '1' }),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        },
        timeout: 12000
      }
    );

    const payload = response.data;
    if (!payload || payload.code !== 0 || !payload.data) {
      return res.status(400).json({ status: false, error: payload?.msg || 'Gagal mengambil data TikTok' });
    }

    const d = payload.data;
    res.json({
      status: true,
      id: d.id,
      title: d.title,
      duration: d.duration,
      cover: d.cover,
      author: d.author ? { id: d.author.id, unique_id: d.author.unique_id, nickname: d.author.nickname } : null,
      video_hd: d.hdplay || d.play,
      video_sd: d.play,
      video_watermark: d.wmplay,
      music_url: d.music,
      images: d.images || null,
      stats: {
        plays: d.play_count,
        likes: d.digg_count,
        comments: d.comment_count,
        shares: d.share_count
      }
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 11. WEB METADATA / OPENGRAPH SCRAPER
// ==========================================
app.get('/api/tools/web-meta', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) return res.status(400).json({ status: false, error: 'Parameter ?url= wajib diisi' });

    const response = await axios.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      },
      maxRedirects: 5,
      timeout: 10000
    });

    const finalUrl = response.request?.res?.responseUrl || url;
    const $ = cheerio.load(response.data);

    const getMeta = (name) =>
      $(`meta[property="${name}"]`).attr('content') ||
      $(`meta[name="${name}"]`).attr('content') ||
      null;

    const links = [];
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (href && href.startsWith('http') && links.length < 25) {
        links.push({ text: $(el).text().trim().slice(0, 80) || href, href });
      }
    });

    res.json({
      status: true,
      url: finalUrl,
      title: $('title').text().trim() || getMeta('og:title'),
      description: getMeta('description') || getMeta('og:description'),
      og_image: getMeta('og:image'),
      site_name: getMeta('og:site_name'),
      twitter_card: getMeta('twitter:card'),
      keywords: getMeta('keywords'),
      sample_links: links
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 12. GITHUB REPOSITORY SCRAPER
// ==========================================
app.get('/api/tools/github-repo', async (req, res) => {
  try {
    let { repo } = req.query;
    if (!repo) return res.status(400).json({ status: false, error: 'Parameter ?repo= wajib diisi (contoh: vsweet54/Find)' });

    repo = repo.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    const parts = repo.split('/');
    if (parts.length < 2) {
      return res.status(400).json({ status: false, error: 'Format repo harus owner/repo' });
    }
    const slug = `${parts[0]}/${parts[1]}`;

    const [repoRes, filesRes] = await Promise.all([
      axios.get(`https://api.github.com/repos/${slug}`, {
        headers: { 'User-Agent': 'AllInOneTools/1.0' },
        timeout: 8000
      }),
      axios.get(`https://api.github.com/repos/${slug}/contents`, {
        headers: { 'User-Agent': 'AllInOneTools/1.0' },
        timeout: 8000
      }).catch(() => ({ data: [] }))
    ]);

    const r = repoRes.data;
    const files = Array.isArray(filesRes.data)
      ? filesRes.data.map(f => ({ name: f.name, type: f.type, size: f.size, path: f.path, download_url: f.download_url }))
      : [];

    res.json({
      status: true,
      full_name: r.full_name,
      description: r.description,
      html_url: r.html_url,
      default_branch: r.default_branch,
      language: r.language,
      stars: r.stargazers_count,
      forks: r.forks_count,
      open_issues: r.open_issues_count,
      updated_at: r.updated_at,
      zip_url: `https://github.com/${slug}/archive/refs/heads/${r.default_branch}.zip`,
      root_files: files
    });
  } catch (err) {
    res.status(err.response?.status || 500).json({ status: false, error: err.response?.data?.message || err.message });
  }
});

// ==========================================
// 13. NPM PACKAGE REGISTRY SCRAPER
// ==========================================
app.get('/api/tools/npm-info', async (req, res) => {
  try {
    const { pkg } = req.query;
    if (!pkg) return res.status(400).json({ status: false, error: 'Parameter ?pkg= wajib diisi (contoh: express)' });

    const response = await axios.get(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`, { timeout: 8000 });
    const d = response.data;
    res.json({
      status: true,
      name: d.name,
      version: d.version,
      description: d.description || '',
      license: d.license || null,
      homepage: d.homepage || null,
      repository: d.repository?.url || null,
      tarball: d.dist?.tarball || null,
      dependencies: d.dependencies || {}
    });
  } catch (err) {
    res.status(err.response?.status || 500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 14. QR CODE GENERATOR (PNG / JSON DATAURL)
// ==========================================
app.get('/api/tools/qrcode', async (req, res) => {
  try {
    const { text, size = 320, format = 'png' } = req.query;
    if (!text) return res.status(400).json({ status: false, error: 'Parameter ?text= wajib diisi' });

    const width = Math.min(Math.max(Number(size) || 320, 100), 1024);
    if (format === 'json') {
      const dataUrl = await QRCode.toDataURL(text, { width, margin: 2 });
      return res.json({ status: true, text, width, data_url: dataUrl });
    }

    const pngBuffer = await QRCode.toBuffer(text, { width, margin: 2 });
    res.setHeader('Content-Type', 'image/png');
    res.send(pngBuffer);
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 15. IMAGE FORMAT CONVERTER (WEBP / PNG / JPEG / AVIF)
// ==========================================
app.post('/api/tools/image-convert', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer' });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const allowed = ['png', 'jpeg', 'webp', 'avif'];
    const targetFormat = allowed.includes((req.body.format || '').toLowerCase())
      ? req.body.format.toLowerCase()
      : 'webp';
    const quality = Math.min(Math.max(Number(req.body.quality) || 85, 10), 100);

    const outBuffer = await sharp(imgBuffer)
      .toFormat(targetFormat, { quality })
      .toBuffer();

    res.setHeader('Content-Type', `image/${targetFormat}`);
    res.send(outBuffer);
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});


// ==========================================
// 16. DNS RECORD LOOKUP (A, AAAA, MX, TXT, NS, CNAME)
// ==========================================
app.get('/api/tools/dns-lookup', async (req, res) => {
  try {
    let { domain } = req.query;
    if (!domain) return res.status(400).json({ status: false, error: 'Parameter ?domain= wajib diisi' });

    domain = domain.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim();

    const safeResolve = async (fn) => {
      try { return await fn(); } catch (_) { return []; }
    };

    const [a, aaaa, mx, txt, ns, cname] = await Promise.all([
      safeResolve(() => dns.resolve4(domain)),
      safeResolve(() => dns.resolve6(domain)),
      safeResolve(() => dns.resolveMx(domain)),
      safeResolve(() => dns.resolveTxt(domain)),
      safeResolve(() => dns.resolveNs(domain)),
      safeResolve(() => dns.resolveCname(domain))
    ]);

    res.json({
      status: true,
      domain,
      records: {
        A: a,
        AAAA: aaaa,
        MX: mx,
        TXT: txt.map(chunks => chunks.join('')),
        NS: ns,
        CNAME: cname
      }
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 17. IP GEOLOCATION & ISP LOOKUP
// ==========================================
app.get('/api/tools/ip-info', async (req, res) => {
  try {
    const ip = (req.query.ip || '').trim();
    const target = ip ? encodeURIComponent(ip) : '';
    const response = await axios.get(`https://ipwho.is/${target}`, { timeout: 8000 });
    const d = response.data;

    if (!d || d.success === false) {
      return res.status(400).json({ status: false, error: d?.message || 'IP tidak valid atau gagal dilacak' });
    }

    res.json({
      status: true,
      ip: d.ip,
      type: d.type,
      continent: d.continent,
      country: d.country,
      country_code: d.country_code,
      region: d.region,
      city: d.city,
      latitude: d.latitude,
      longitude: d.longitude,
      timezone: d.timezone?.id || null,
      isp: d.connection?.isp || null,
      org: d.connection?.org || null,
      asn: d.connection?.asn || null
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 18. REAL-TIME CURRENCY CONVERTER
// ==========================================
app.get('/api/tools/currency', async (req, res) => {
  try {
    const from = (req.query.from || 'USD').toUpperCase().trim();
    const to = (req.query.to || 'IDR').toUpperCase().trim();
    const amount = Number(req.query.amount) || 1;

    const response = await axios.get(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, { timeout: 8000 });
    const d = response.data;

    if (!d || d.result !== 'success' || !d.rates?.[to]) {
      return res.status(400).json({ status: false, error: `Kode mata uang tidak didukung: ${from} -> ${to}` });
    }

    const rate = d.rates[to];
    res.json({
      status: true,
      from,
      to,
      amount,
      rate,
      converted: Number((amount * rate).toFixed(4)),
      last_update_utc: d.time_last_update_utc
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 19. IMAGE DOMINANT COLOR & METADATA INSPECTOR
// ==========================================
app.post('/api/tools/image-inspect', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer', timeout: 8000 });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const image = sharp(imgBuffer);
    const [meta, stats] = await Promise.all([image.metadata(), image.stats()]);
    const { r, g, b } = stats.dominant;
    const toHex = (n) => n.toString(16).padStart(2, '0');
    const dominantHex = `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();

    res.json({
      status: true,
      format: meta.format,
      width: meta.width,
      height: meta.height,
      space: meta.space,
      channels: meta.channels,
      has_alpha: meta.hasAlpha,
      size_bytes: imgBuffer.length,
      dominant_color: {
        hex: dominantHex,
        rgb: { r, g, b }
      },
      is_opaque: stats.isOpaque
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 20. HTTP RESPONSE HEADERS & STATUS INSPECTOR
// ==========================================
app.get('/api/tools/http-headers', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) return res.status(400).json({ status: false, error: 'Parameter ?url= wajib diisi' });

    const start = Date.now();
    const response = await axios.get(url, {
      maxRedirects: 5,
      timeout: 8000,
      validateStatus: () => true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    res.json({
      status: true,
      requested_url: url,
      final_url: response.request?.res?.responseUrl || url,
      http_status: response.status,
      status_text: response.statusText,
      response_time_ms: Date.now() - start,
      headers: response.headers
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});


// ==========================================
// 21. DOMAIN WHOIS / RDAP LOOKUP
// ==========================================
app.get('/api/tools/whois', async (req, res) => {
  try {
    let { domain } = req.query;
    if (!domain) return res.status(400).json({ status: false, error: 'Parameter ?domain= wajib diisi' });
    domain = domain.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim().toLowerCase();

    const response = await axios.get(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      timeout: 10000,
      headers: { 'User-Agent': 'AllInOneTools/1.0' }
    });
    const d = response.data;
    const events = Array.isArray(d.events)
      ? d.events.reduce((acc, ev) => { acc[ev.eventAction] = ev.eventDate; return acc; }, {})
      : {};
    const nameservers = Array.isArray(d.nameservers)
      ? d.nameservers.map(ns => ns.ldhName).filter(Boolean)
      : [];

    res.json({
      status: true,
      domain: d.ldhName || domain,
      handle: d.handle || null,
      domain_status: d.status || [],
      events,
      nameservers
    });
  } catch (err) {
    res.status(err.response?.status || 500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 22. PYTHON PYPI PACKAGE SCRAPER
// ==========================================
app.get('/api/tools/pypi-info', async (req, res) => {
  try {
    const { pkg } = req.query;
    if (!pkg) return res.status(400).json({ status: false, error: 'Parameter ?pkg= wajib diisi (contoh: requests)' });

    const response = await axios.get(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`, { timeout: 8000 });
    const info = response.data?.info || {};
    const urls = Array.isArray(response.data?.urls) ? response.data.urls : [];

    res.json({
      status: true,
      name: info.name,
      version: info.version,
      summary: info.summary || '',
      author: info.author || info.maintainer || null,
      license: info.license || null,
      home_page: info.home_page || info.project_url || null,
      requires_python: info.requires_python || null,
      requires_dist: info.requires_dist || [],
      releases: urls.map(u => ({ filename: u.filename, packagetype: u.packagetype, size: u.size, url: u.url }))
    });
  } catch (err) {
    res.status(err.response?.status || 500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 23. BMKG GEMPA TERKINI INDONESIA (RESMI)
// ==========================================
app.get('/api/tools/bmkg-gempa', async (req, res) => {
  try {
    const response = await axios.get('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json', { timeout: 8000 });
    const g = response.data?.Infogempa?.gempa;
    if (!g) return res.status(500).json({ status: false, error: 'Data BMKG tidak tersedia' });

    res.json({
      status: true,
      tanggal: g.Tanggal,
      jam: g.Jam,
      datetime: g.DateTime,
      coordinates: g.Coordinates,
      lintang: g.Lintang,
      bujur: g.Bujur,
      magnitude: g.Magnitude,
      kedalaman: g.Kedalaman,
      wilayah: g.Wilayah,
      potensi: g.Potensi,
      dirasakan: g.Dirasakan,
      shakemap_url: g.Shakemap ? `https://data.bmkg.go.id/DataMKG/TEWS/${g.Shakemap}` : null
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 24. OPEN-METEO GLOBAL WEATHER FORECAST
// ==========================================
app.get('/api/tools/weather', async (req, res) => {
  try {
    const lat = Number(req.query.lat ?? -6.2);
    const lon = Number(req.query.lon ?? 106.8);
    if (Number.isNaN(lat) || Number.isNaN(lon)) {
      return res.status(400).json({ status: false, error: 'Parameter lat dan lon harus berupa angka valid' });
    }

    const response = await axios.get(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true`,
      { timeout: 8000 }
    );
    const d = response.data;
    res.json({
      status: true,
      latitude: d.latitude,
      longitude: d.longitude,
      elevation: d.elevation,
      timezone: d.timezone,
      current_weather: d.current_weather,
      units: d.current_weather_units
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 25. COINGECKO CRYPTO PRICE TICKER
// ==========================================
app.get('/api/tools/crypto', async (req, res) => {
  try {
    const ids = (req.query.ids || 'bitcoin,ethereum,solana').toLowerCase().trim();
    const vs = (req.query.vs || 'idr,usd').toLowerCase().trim();

    const response = await axios.get(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=${encodeURIComponent(vs)}&include_24hr_change=true`,
      { timeout: 8000 }
    );
    res.json({
      status: true,
      ids: ids.split(','),
      vs_currencies: vs.split(','),
      prices: response.data
    });
  } catch (err) {
    res.status(err.response?.status || 500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 26. HASH, BASE64 & JWT DECODER UTILITY
// ==========================================
app.post('/api/tools/crypto-hash', (req, res) => {
  try {
    const { text = '', mode = 'all' } = req.body || {};
    if (!text) return res.status(400).json({ status: false, error: 'Field "text" wajib diisi' });

    const result = { status: true, mode };

    if (mode === 'all' || mode === 'hash') {
      result.hashes = {
        md5: crypto.createHash('md5').update(text).digest('hex'),
        sha1: crypto.createHash('sha1').update(text).digest('hex'),
        sha256: crypto.createHash('sha256').update(text).digest('hex'),
        sha512: crypto.createHash('sha512').update(text).digest('hex'),
        uuid_v4: crypto.randomUUID()
      };
    }

    if (mode === 'all' || mode === 'base64') {
      let decoded = null;
      try { decoded = Buffer.from(text, 'base64').toString('utf8'); } catch (_) {}
      result.base64 = {
        encoded: Buffer.from(text, 'utf8').toString('base64'),
        decoded
      };
    }

    if (mode === 'jwt' || (mode === 'all' && text.split('.').length === 3)) {
      const parts = text.split('.');
      if (parts.length !== 3) {
        return res.status(400).json({ status: false, error: 'Format JWT harus terdiri dari 3 bagian (header.payload.signature)' });
      }
      const decodePart = (p) => JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
      result.jwt = {
        header: decodePart(parts[0]),
        payload: decodePart(parts[1])
      };
    }

    res.json(result);
  } catch (err) {
    res.status(400).json({ status: false, error: err.message });
  }
});


// ==========================================
// 27. SPOTIFY PUBLIC METADATA & EMBED SCRAPER
// ==========================================
app.get('/api/spotify/info', async (req, res) => {
  try {
    const { url } = req.query;
    if (!url) {
      return res.status(400).json({
        status: false,
        error: 'Parameter ?url= wajib diisi (contoh: https://open.spotify.com/track/... atau album/playlist/artist)'
      });
    }

    const match = String(url).match(/open\.spotify\.com\/(?:embed\/)?(track|album|playlist|artist|episode|show)\/([a-zA-Z0-9]+)/i);
    if (!match) {
      return res.status(400).json({
        status: false,
        error: 'URL Spotify tidak valid. Gunakan link track, album, playlist, artist, episode, atau show dari open.spotify.com'
      });
    }

    const entityType = match[1].toLowerCase();
    const entityId = match[2];
    const canonicalUrl = `https://open.spotify.com/${entityType}/${entityId}`;
    const embedUrl = `https://open.spotify.com/embed/${entityType}/${entityId}`;

    let oembed = null;
    try {
      const oeRes = await axios.get(
        `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`,
        { timeout: 8000 }
      );
      oembed = oeRes.data;
    } catch (_) {}

    const embRes = await axios.get(embedUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      },
      timeout: 10000
    });

    const $ = cheerio.load(embRes.data);
    const nextDataRaw = $('#__NEXT_DATA__').html();
    let entity = null;
    if (nextDataRaw) {
      try {
        const parsed = JSON.parse(nextDataRaw);
        entity = parsed?.props?.pageProps?.state?.data?.entity || null;
      } catch (_) {}
    }

    const artists = Array.isArray(entity?.artists)
      ? entity.artists.map(a => ({ name: a.name, uri: a.uri }))
      : [];

    const coverArt =
      oembed?.thumbnail_url ||
      entity?.visualIdentity?.image?.[0]?.url ||
      null;

    const trackList = Array.isArray(entity?.trackList)
      ? entity.trackList.slice(0, 50).map(t => ({
          title: t.title,
          subtitle: t.subtitle,
          duration_ms: t.duration,
          uri: t.uri
        }))
      : null;

    res.json({
      status: true,
      type: entityType,
      id: entityId,
      spotify_url: canonicalUrl,
      embed_url: embedUrl,
      title: entity?.name || entity?.title || oembed?.title || null,
      subtitle: entity?.subtitle || null,
      artists,
      release_date: entity?.releaseDate || null,
      duration_ms: entity?.duration || null,
      is_explicit: Boolean(entity?.isExplicit),
      thumbnail: coverArt,
      audio_preview_url: entity?.audioPreview?.url || null,
      track_count: Array.isArray(entity?.trackList) ? entity.trackList.length : null,
      tracks: trackList
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 29. TIKTOK PROFILE STALKER
// ==========================================
app.get('/api/tiktok/profile', async (req, res) => {
  try {
    const rawUser = (req.query.username || '').trim().replace(/^@+/, '');
    if (!rawUser) {
      return res.status(400).json({ status: false, error: 'Parameter ?username= wajib diisi (contoh: @khaby.lame)' });
    }
    const profileUrl = `https://www.tiktok.com/@${encodeURIComponent(rawUser)}`;
    const resp = await axios.get(profileUrl, {
      timeout: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,id;q=0.8'
      }
    });

    const html = String(resp.data || '');
    const rehydrationMatch = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    let userInfo = null;
    if (rehydrationMatch) {
      try {
        const parsed = JSON.parse(rehydrationMatch[1]);
        const detail = parsed?.__DEFAULT_SCOPE__?.['webapp.user-detail'];
        if (detail?.userInfo?.user) {
          userInfo = detail.userInfo;
        }
      } catch (_) {}
    }

    if (userInfo?.user) {
      const u = userInfo.user;
      const s = userInfo.stats || {};
      return res.json({
        status: true,
        profile_url: profileUrl,
        id: u.id,
        unique_id: u.uniqueId,
        nickname: u.nickname,
        avatar: u.avatarLarger || u.avatarMedium || u.avatarThumb,
        signature: u.signature || '',
        verified: Boolean(u.verified),
        private_account: Boolean(u.privateAccount),
        region: u.region || null,
        stats: {
          followers: s.followerCount ?? null,
          following: s.followingCount ?? null,
          hearts: (typeof (s.heartCount ?? s.heart) === 'number' && (s.heartCount ?? s.heart) < 0) ? ((s.heartCount ?? s.heart) >>> 0) : (s.heartCount ?? s.heart ?? null),
          videos: s.videoCount ?? null,
          diggs: s.diggCount ?? null
        }
      });
    }

    // Fallback: TikWM user search API
    const fallback = await axios.post('https://www.tikwm.com/api/user/info', new URLSearchParams({ unique_id: rawUser }), {
      timeout: 12000,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });
    const d = fallback.data?.data;
    if (d?.user) {
      return res.json({
        status: true,
        profile_url: profileUrl,
        id: d.user.id,
        unique_id: d.user.uniqueId,
        nickname: d.user.nickname,
        avatar: d.user.avatarLarger || d.user.avatarMedium,
        signature: d.user.signature || '',
        verified: Boolean(d.user.verified),
        private_account: Boolean(d.user.privateAccount),
        region: d.user.region || null,
        stats: {
          followers: d.stats?.followerCount ?? null,
          following: d.stats?.followingCount ?? null,
          hearts: d.stats?.heartCount ?? null,
          videos: d.stats?.videoCount ?? null
        }
      });
    }

    res.status(404).json({ status: false, error: 'Profil TikTok tidak ditemukan atau bersifat privat.' });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 30. INSTAGRAM PUBLIC PROFILE & POST INFO
// ==========================================
app.get('/api/instagram/info', async (req, res) => {
  try {
    let target = (req.query.url || req.query.username || '').trim();
    if (!target) {
      return res.status(400).json({ status: false, error: 'Parameter ?url= (tautan post/reel/profil IG atau @username) wajib diisi' });
    }
    if (!/^https?:\/\//i.test(target)) {
      const cleanUser = target.replace(/^@+/, '').split('/')[0];
      target = `https://www.instagram.com/${encodeURIComponent(cleanUser)}/`;
    }

    const resp = await axios.get(target, {
      timeout: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    const $ = cheerio.load(String(resp.data || ''));
    const ogTitle = $('meta[property="og:title"]').attr('content') || $('title').text() || '';
    const ogDesc = $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content') || '';
    const ogImage = $('meta[property="og:image"]').attr('content') || null;
    const ogType = $('meta[property="og:type"]').attr('content') || 'website';

    // Parse follower/following/post counts if present in description (e.g., "10M Followers, 500 Following, 1,200 Posts")
    const statsMatch = ogDesc.match(/([\d.,KMB]+)\s+Followers,\s+([\d.,KMB]+)\s+Following,\s+([\d.,KMB]+)\s+Posts/i);

    res.json({
      status: true,
      url: target,
      type: ogType,
      title: ogTitle.trim(),
      description: ogDesc.trim(),
      thumbnail: ogImage,
      stats: statsMatch ? {
        followers: statsMatch[1],
        following: statsMatch[2],
        posts: statsMatch[3]
      } : null
    });
  } catch (err) {
    res.status(500).json({ status: false, error: 'Gagal membaca halaman Instagram publik: ' + err.message });
  }
});

// ==========================================
// 31. IMAGE COLOR PALETTE EXTRACTOR
// ==========================================
app.post('/api/tools/color-palette', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer', timeout: 15000 });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const k = Math.min(10, Math.max(3, Number(req.body.count) || 6));
    const { data: pixels, info } = await sharp(imgBuffer)
      .resize({ width: 160, height: 160, fit: 'inside' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const total = info.width * info.height;
    const samples = [];
    for (let i = 0; i < total; i++) {
      samples.push([pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]]);
    }

    const actualK = Math.min(k, samples.length);
    const centroids = [samples[0].slice()];
    while (centroids.length < actualK) {
      let bestIdx = 0, bestDist = -1;
      for (let i = 0; i < samples.length; i++) {
        const [r, g, b] = samples[i];
        let minD = Infinity;
        for (const [cr, cg, cb] of centroids) {
          const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
          if (d < minD) minD = d;
        }
        if (minD > bestDist) { bestDist = minD; bestIdx = i; }
      }
      if (bestDist <= 0) break;
      centroids.push(samples[bestIdx].slice());
    }

    const kLen = centroids.length;
    let counts = new Uint32Array(kLen);
    for (let iter = 0; iter < 12; iter++) {
      const sumR = new Float64Array(kLen), sumG = new Float64Array(kLen), sumB = new Float64Array(kLen);
      counts = new Uint32Array(kLen);
      for (let i = 0; i < samples.length; i++) {
        const [r, g, b] = samples[i];
        let bestC = 0, bestD = Infinity;
        for (let c = 0; c < kLen; c++) {
          const d = (r - centroids[c][0]) ** 2 + (g - centroids[c][1]) ** 2 + (b - centroids[c][2]) ** 2;
          if (d < bestD) { bestD = d; bestC = c; }
        }
        sumR[bestC] += r; sumG[bestC] += g; sumB[bestC] += b; counts[bestC]++;
      }
      for (let c = 0; c < kLen; c++) {
        if (counts[c] > 0) {
          centroids[c] = [sumR[c] / counts[c], sumG[c] / counts[c], sumB[c] / counts[c]];
        }
      }
    }

    const palette = centroids.map((rgb, idx) => {
      const r = Math.round(rgb[0]), g = Math.round(rgb[1]), b = Math.round(rgb[2]);
      const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      return {
        hex,
        rgb: `rgb(${r}, ${g}, ${b})`,
        percentage: Number(((counts[idx] / Math.max(1, samples.length)) * 100).toFixed(1)),
        pixels: counts[idx]
      };
    }).filter(p => p.pixels > 0).sort((a, b) => b.pixels - a.pixels);

    res.json({ status: true, count: palette.length, palette });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 32. TARGET-SIZE IMAGE COMPRESSOR (< KB)
// ==========================================
app.post('/api/tools/compress-target', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer', timeout: 15000 });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const targetKb = Math.min(5000, Math.max(15, Number(req.body.target_kb) || 200));
    const targetBytes = targetKb * 1024;
    const format = ['jpeg', 'webp'].includes((req.body.format || '').toLowerCase())
      ? req.body.format.toLowerCase()
      : 'jpeg';

    const meta = await sharp(imgBuffer).metadata();
    let width = meta.width || 1200;
    let bestBuf = null;
    let usedQuality = 85;

    // Binary search quality first, then step down dimensions if still above targetBytes
    for (let scalePass = 0; scalePass < 4; scalePass++) {
      let low = 12, high = 92;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const pipeline = sharp(imgBuffer).resize({ width: Math.round(width), withoutEnlargement: true });
        const candidate = format === 'webp'
          ? await pipeline.webp({ quality: mid }).toBuffer()
          : await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: mid, mozjpeg: true }).toBuffer();

        if (candidate.length <= targetBytes) {
          bestBuf = candidate;
          usedQuality = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      if (bestBuf) break;
      width = Math.max(240, Math.round(width * 0.72));
    }

    if (!bestBuf) {
      const pipeline = sharp(imgBuffer).resize({ width: 320, withoutEnlargement: true });
      bestBuf = format === 'webp'
        ? await pipeline.webp({ quality: 15 }).toBuffer()
        : await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 15 }).toBuffer();
      usedQuality = 15;
    }

    const outMeta = await sharp(bestBuf).metadata();
    const mime = format === 'webp' ? 'image/webp' : 'image/jpeg';
    res.json({
      status: true,
      format,
      quality: usedQuality,
      original_bytes: imgBuffer.length,
      compressed_bytes: bestBuf.length,
      compressed_kb: Number((bestBuf.length / 1024).toFixed(2)),
      target_kb: targetKb,
      width: outMeta.width,
      height: outMeta.height,
      data_url: `data:${mime};base64,${bestBuf.toString('base64')}`
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 33. INSTAGRAM GRID 3x3 SPLITTER (ZIP)
// ==========================================
app.post('/api/tools/grid-splitter', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer', timeout: 15000 });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const rows = Math.min(4, Math.max(1, Number(req.body.rows) || 3));
    const cols = 3;
    const meta = await sharp(imgBuffer).metadata();
    const srcW = meta.width || 1080;
    const srcH = meta.height || 1080;

    // Crop image cleanly to exact cols:rows aspect ratio before slicing
    const tileSize = Math.min(1080, Math.floor(Math.min(srcW / cols, srcH / rows)));
    const cropW = tileSize * cols;
    const cropH = tileSize * rows;

    const resizedBase = await sharp(imgBuffer)
      .resize(cropW, cropH, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer();

    const zip = new JSZip();
    const tiles = [];
    let index = 1;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tileBuf = await sharp(resizedBase)
          .extract({ left: c * tileSize, top: r * tileSize, width: tileSize, height: tileSize })
          .png()
          .toBuffer();
        const filename = `grid_${String(index).padStart(2, '0')}_r${r + 1}c${c + 1}.png`;
        zip.file(filename, tileBuf);
        tiles.push({
          index,
          filename,
          data_url: `data:image/png;base64,${tileBuf.toString('base64')}`
        });
        index++;
      }
    }

    const zipBase64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    res.json({
      status: true,
      grid: `${cols}x${rows}`,
      tile_size: `${tileSize}x${tileSize}`,
      total_tiles: tiles.length,
      tiles,
      zip_data_url: `data:application/zip;base64,${zipBase64}`
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 34. ANIME & SERIES FINDER (JIKAN / MAL)
// ==========================================
app.get('/api/tools/anime-search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) {
      return res.status(400).json({ status: false, error: 'Parameter ?q= (judul anime) wajib diisi' });
    }
    const limit = Math.min(15, Math.max(1, Number(req.query.limit) || 8));

    // Primary: AniList GraphQL API
    try {
      const gql = `query ($search: String, $perPage: Int) {
        Page(page: 1, perPage: $perPage) {
          media(search: $search, type: ANIME, isAdult: false) {
            id idMal format episodes status averageScore seasonYear siteUrl
            title { romaji english }
            description(asHtml: false)
            coverImage { large }
            genres
            studios(isMain: true) { nodes { name } }
            trailer { id site }
          }
        }
      }`;
      const alResp = await axios.post('https://graphql.anilist.co', {
        query: gql,
        variables: { search: q, perPage: limit }
      }, { timeout: 9000 });

      const mediaList = alResp.data?.data?.Page?.media;
      if (Array.isArray(mediaList) && mediaList.length > 0) {
        const results = mediaList.map(m => ({
          mal_id: m.idMal || m.id,
          title: m.title?.romaji || m.title?.english || q,
          title_english: m.title?.english || m.title?.romaji || q,
          type: m.format || 'TV',
          episodes: m.episodes,
          status: m.status,
          score: m.averageScore ? Number((m.averageScore / 10).toFixed(2)) : null,
          year: m.seasonYear || null,
          studios: (m.studios?.nodes || []).map(s => s.name).join(', ') || '-',
          genres: (m.genres || []).join(', ') || '-',
          synopsis: (m.description || '').replace(/<[^>]+>/g, ''),
          thumbnail: m.coverImage?.large || null,
          trailer_url: m.trailer?.site === 'youtube' ? `https://www.youtube.com/watch?v=${m.trailer.id}` : null,
          url: m.siteUrl
        }));
        return res.json({ status: true, source: 'anilist', query: q, count: results.length, results });
      }
    } catch (_) {}

    // Fallback: Kitsu Edge API
    const kResp = await axios.get('https://kitsu.io/api/edge/anime', {
      params: { 'filter[text]': q, 'page[limit]': limit },
      timeout: 9000
    });
    const results = (kResp.data?.data || []).map(item => {
      const attr = item.attributes || {};
      const avg = attr.averageRating ? Number((Number(attr.averageRating) / 10).toFixed(2)) : null;
      return {
        mal_id: Number(item.id),
        title: attr.canonicalTitle || attr.titles?.en || attr.titles?.en_jp || q,
        title_english: attr.titles?.en || attr.canonicalTitle || q,
        type: attr.subtype || 'TV',
        episodes: attr.episodeCount ?? null,
        status: attr.status || null,
        score: avg,
        year: attr.startDate ? Number(attr.startDate.slice(0, 4)) : null,
        studios: '-',
        genres: '-',
        synopsis: attr.synopsis || '',
        thumbnail: attr.posterImage?.large || attr.posterImage?.medium || attr.posterImage?.original || null,
        trailer_url: attr.youtubeVideoId ? `https://www.youtube.com/watch?v=${attr.youtubeVideoId}` : null,
        url: `https://kitsu.app/anime/${item.slug || item.id}`
      };
    });
    return res.json({ status: true, source: 'kitsu', query: q, count: results.length, results });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 35. ARTICLE / WEB CLEAN READER EXTRACTOR
// ==========================================
app.get('/api/tools/web-reader', async (req, res) => {
  try {
    const targetUrl = (req.query.url || '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return res.status(400).json({ status: false, error: 'Parameter ?url= (diawali http:// atau https://) wajib diisi' });
    }

    const resp = await axios.get(targetUrl, {
      timeout: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
      }
    });

    const $ = cheerio.load(String(resp.data || ''));
    $('script, style, nav, footer, header, aside, noscript, iframe, form').remove();

    const title = ($('meta[property="og:title"]').attr('content') || $('h1').first().text() || $('title').text() || '').trim();
    const author = ($('meta[name="author"]').attr('content') || $('[rel="author"]').first().text() || '').trim() || null;
    const published = ($('meta[property="article:published_time"]').attr('content') || $('time').first().attr('datetime') || '').trim() || null;

    const rootEl = $('article').length ? $('article').first() : ($('main').length ? $('main').first() : $('body'));
    const blocks = [];
    rootEl.find('h1, h2, h3, p, li, blockquote').each((_, el) => {
      const tag = el.tagName.toLowerCase();
      const txt = $(el).text().replace(/\s+/g, ' ').trim();
      if (txt.length < 20 && !tag.startsWith('h')) return;
      if (!txt) return;
      if (tag === 'h1') blocks.push(`# ${txt}`);
      else if (tag === 'h2') blocks.push(`## ${txt}`);
      else if (tag === 'h3') blocks.push(`### ${txt}`);
      else if (tag === 'li') blocks.push(`- ${txt}`);
      else if (tag === 'blockquote') blocks.push(`> ${txt}`);
      else blocks.push(txt);
    });

    const cleanText = blocks.join('\n\n').slice(0, 25000);
    const wordCount = cleanText ? cleanText.split(/\s+/).length : 0;

    res.json({
      status: true,
      url: targetUrl,
      title,
      author,
      published,
      word_count: wordCount,
      reading_time_min: Math.max(1, Math.ceil(wordCount / 200)),
      content: cleanText
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 36. BACKGROUND REMOVER (TRANSPARENT PNG)
// ==========================================
app.post('/api/tools/remove-bg', upload.single('image'), async (req, res) => {
  try {
    let imgBuffer = req.file?.buffer;
    if (!imgBuffer && req.body.image_url) {
      const resp = await axios.get(req.body.image_url, { responseType: 'arraybuffer', timeout: 15000 });
      imgBuffer = Buffer.from(resp.data);
    }
    if (!imgBuffer) {
      return res.status(400).json({ status: false, error: 'Upload field "image" atau kirim JSON {"image_url": "..."}' });
    }

    const tolerance = Math.min(100, Math.max(5, Number(req.body.tolerance) || 32));
    const { data, info } = await sharp(imgBuffer)
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    const total = w * h;
    const visited = new Uint8Array(total);
    const out = Buffer.from(data);

    // Sample dominant border pixel as reference background color
    const borderSamples = [];
    for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 32))) {
      borderSamples.push([data[x * 4], data[x * 4 + 1], data[x * 4 + 2]]);
      const bIdx = ((h - 1) * w + x) * 4;
      borderSamples.push([data[bIdx], data[bIdx + 1], data[bIdx + 2]]);
    }
    const bgR = Math.round(borderSamples.reduce((a, c) => a + c[0], 0) / Math.max(1, borderSamples.length));
    const bgG = Math.round(borderSamples.reduce((a, c) => a + c[1], 0) / Math.max(1, borderSamples.length));
    const bgB = Math.round(borderSamples.reduce((a, c) => a + c[2], 0) / Math.max(1, borderSamples.length));

    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    for (let x = 0; x < w; x++) {
      queue[tail++] = x;
      queue[tail++] = (h - 1) * w + x;
    }
    for (let y = 0; y < h; y++) {
      queue[tail++] = y * w;
      queue[tail++] = y * w + (w - 1);
    }

    while (head < tail) {
      const idx = queue[head++];
      if (idx < 0 || idx >= total || visited[idx]) continue;
      visited[idx] = 1;

      const p = idx * 4;
      const dist = Math.max(
        Math.abs(data[p] - bgR),
        Math.abs(data[p + 1] - bgG),
        Math.abs(data[p + 2] - bgB)
      );
      if (dist > tolerance) continue;

      // Soft edge feather near tolerance boundary
      if (dist > tolerance * 0.72) {
        const ratio = (dist - tolerance * 0.72) / Math.max(1, tolerance * 0.28);
        out[p + 3] = Math.min(out[p + 3], Math.round(ratio * 255));
      } else {
        out[p + 3] = 0;
      }

      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) queue[tail++] = idx - 1;
      if (x < w - 1) queue[tail++] = idx + 1;
      if (y > 0) queue[tail++] = idx - w;
      if (y < h - 1) queue[tail++] = idx + w;
    }

    const pngOut = await sharp(out, { raw: { width: w, height: h, channels: 4 } })
      .png({ compressionLevel: 6 })
      .toBuffer();

    res.json({
      status: true,
      width: w,
      height: h,
      detected_bg_hex: '#' + [bgR, bgG, bgB].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(),
      tolerance,
      size_kb: Number((pngOut.length / 1024).toFixed(2)),
      data_url: `data:image/png;base64,${pngOut.toString('base64')}`
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 37. ALIGHT MOTION PRESET SEARCH (PUBLIC INDEX)
// ==========================================
app.get('/api/alightmotion/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) {
      return res.status(400).json({ status: false, error: 'Parameter ?q= (kata kunci preset Alight Motion) wajib diisi' });
    }
    const limit = Math.min(12, Math.max(1, Number(req.query.limit) || 6));

    // Search public GitHub preset/XML repositories & shared templates matching query
    const ghResp = await axios.get('https://api.github.com/search/repositories', {
      params: {
        q: `${q} alight motion preset OR xml`,
        sort: 'updated',
        order: 'desc',
        per_page: limit
      },
      headers: {
        'User-Agent': 'All-in-One-Tools-App',
        'Accept': 'application/vnd.github+json'
      },
      timeout: 10000
    });

    const items = (ghResp.data?.items || []).map(repo => ({
      name: repo.name,
      full_name: repo.full_name,
      owner: repo.owner?.login || '-',
      description: repo.description || 'Repositori preset / XML Alight Motion publik',
      stars: repo.stargazers_count || 0,
      updated_at: repo.updated_at ? repo.updated_at.split('T')[0] : null,
      repo_url: repo.html_url,
      zip_url: `${repo.html_url}/archive/refs/heads/${repo.default_branch || 'main'}.zip`
    }));

    res.json({
      status: true,
      query: q,
      count: items.length,
      items
    });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// 38. PUBLIC MOVIE & TV CATALOG FINDER (TVMAZE)
// ==========================================
app.get('/api/tools/media-catalog', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) {
      return res.status(400).json({ status: false, error: 'Parameter ?q= (judul film atau serial) wajib diisi' });
    }
    const limit = Math.min(12, Math.max(1, Number(req.query.limit) || 6));

    const resp = await axios.get('https://api.tvmaze.com/search/shows', {
      params: { q },
      timeout: 10000
    });

    const results = (resp.data || []).slice(0, limit).map(entry => {
      const show = entry.show || {};
      return {
        id: show.id,
        title: show.name,
        type: show.type || 'Show',
        language: show.language || '-',
        status: show.status || '-',
        rating: show.rating?.average ?? null,
        premiered: show.premiered || null,
        network: show.network?.name || show.webChannel?.name || '-',
        genres: (show.genres || []).join(', ') || '-',
        summary: (show.summary || '').replace(/<[^>]+>/g, '').trim(),
        thumbnail: show.image?.original || show.image?.medium || null,
        url: show.url
      };
    });

    res.json({ status: true, query: q, count: results.length, results });
  } catch (err) {
    res.status(500).json({ status: false, error: err.message });
  }
});

// ==========================================
// SITEMAP.XML & ROBOTS.TXT FOR SEO & DEEP-LINKS
// ==========================================
const TOOL_SLUGS = [
  'pinterest-search', 'pinterest-download', 'youtube-search', 'youtube-download',
  'alightmotion-preset', 'image-to-svg', 'svg-to-am-xml', 'image-to-am-xml',
  'tools-unshorten', 'tools-upscale', 'tiktok-download', 'tiktok-profile',
  'instagram-info', 'tools-web-meta', 'tools-web-reader', 'tools-github-repo',
  'tools-npm-info', 'tools-qrcode', 'tools-image-convert', 'tools-color-palette',
  'tools-compress-target', 'tools-grid-splitter', 'tools-dns-lookup', 'tools-ip-info',
  'tools-http-headers', 'tools-currency', 'tools-image-inspect', 'tools-whois',
  'tools-pypi-info', 'tools-bmkg-gempa', 'tools-weather', 'tools-anime-search',
  'tools-crypto', 'tools-crypto-hash', 'spotify-info',
  'tools-remove-bg', 'alightmotion-search', 'tools-media-catalog'
];

app.get("/api/download-source.zip", (req, res) => {
  const zipPath = fs.existsSync("/workspace/all-in-one-api.zip") ? "/workspace/all-in-one-api.zip" : path.join(__dirname, "all-in-one-api.zip");
  if (!fs.existsSync(zipPath)) return res.status(404).json({ status: false, error: "Zip belum tersedia" });
  res.download(zipPath, "all-in-one-api.zip");
});

app.get('/sitemap.xml', (req, res) => {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
  const baseUrl = `${proto}://${host}`;
  const lastmod = new Date().toISOString().split('T')[0];

  const urls = [
    `  <url>\n    <loc>${baseUrl}/</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`,
    ...TOOL_SLUGS.map(slug =>
      `  <url>\n    <loc>${baseUrl}/?tool=${encodeURIComponent(slug)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.85</priority>\n  </url>`
    )
  ].join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(xml);
});

app.get('/robots.txt', (req, res) => {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
  const baseUrl = `${proto}://${host}`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(`User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`);
});

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log('All-in-One API running on port ' + PORT));
}

module.exports = app;
