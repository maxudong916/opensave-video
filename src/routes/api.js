import express from 'express';
import os from 'node:os';
import path from 'node:path';
import { ALLOWED_IMAGE_HOST_SUFFIXES, config } from '../config.js';
import { ExtractorError } from '../extractors/base.js';
import { getFfmpegInfo } from '../utils/ffmpeg.js';
import { isHostAllowed, safeFetch } from '../utils/http.js';

function getLanUrls(port) {
  const urls = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const addr of entries || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

export function createApiRouter({ registry, cookieStore, downloadManager, fetchImpl }) {
  const router = express.Router();

  router.get('/health', async (_req, res) => {
    const ffmpeg = await getFfmpegInfo();
    const cookies = await cookieStore.getAllStatus();
    res.json({
      ok: true,
      name: 'OpenSave Video',
      version: '1.0.0',
      ffmpeg: {
        available: ffmpeg.available,
        source: ffmpeg.source,
      },
      supportedPlatforms: registry.listSupported(),
      cookies,
      lanUrls: getLanUrls(config.port),
    });
  });

  router.post('/parse', async (req, res, next) => {
    try {
      const input = typeof req.body?.input === 'string' ? req.body.input : '';
      const preferCookie = Boolean(req.body?.preferCookie);

      const parsed = await registry.parseInput(input, {
        cookieStore,
        preferCookie,
        fetchImpl,
      });

      const ffmpeg = await getFfmpegInfo();
      const token = downloadManager.saveParseSession(parsed);

      // Build sanitized client response (media URLs stay server-side behind token)
      const items = parsed.items.map((item, itemIdx) => ({
        index: itemIdx,
        platform: item.platform,
        platformLabel: item.platformLabel,
        mediaType: item.mediaType,
        id: item.id,
        title: item.title,
        author: {
          name: item.author?.name || '',
          avatar: item.author?.avatar
            ? `/api/proxy/image?token=${encodeURIComponent(token)}&item=${itemIdx}&target=avatar`
            : null,
        },
        cover: item.cover
          ? `/api/proxy/image?token=${encodeURIComponent(token)}&item=${itemIdx}&target=cover`
          : null,
        durationSec: item.durationSec,
        sourceUrl: item.sourceUrl,
        stats: item.stats || {},
        formats: item.formats.map((f) => ({
          id: f.id,
          kind: f.kind,
          label: f.label,
          quality: f.quality,
          badge: f.badge || '',
          ext: f.ext,
          width: f.width,
          height: f.height,
          sizeBytes: f.sizeBytes,
          noWatermark: f.noWatermark,
          requiresFfmpeg: Boolean(f.requiresFfmpeg),
          available: f.requiresFfmpeg ? ffmpeg.available : true,
        })),
        images: (item.images || []).map((img, imgIdx) => ({
          index: imgIdx,
          width: img.width,
          height: img.height,
          ext: img.ext,
          previewUrl: `/api/proxy/image?token=${encodeURIComponent(token)}&item=${itemIdx}&target=img-${imgIdx}`,
        })),
      }));

      res.json({
        ok: true,
        token,
        inputUrl: parsed.inputUrl,
        extractedFromText: parsed.extractedFromText,
        platform: parsed.platform,
        ffmpegAvailable: ffmpeg.available,
        items,
      });
    } catch (err) {
      if (err instanceof ExtractorError) {
        return res.status(err.statusCode || 422).json({
          ok: false,
          code: err.code,
          error: err.message,
          hint: err.hint || '',
          platform: err.platform,
        });
      }
      next(err);
    }
  });

  // Token-gated image proxy (prevents hotlink 403s without exposing an open SSRF proxy)
  router.get('/proxy/image', async (req, res) => {
    const token = String(req.query.token || '');
    const itemIdx = Number(req.query.item || 0);
    const target = String(req.query.target || 'cover');

    const session = downloadManager.getParseSession(token);
    const item = session?.items?.[itemIdx];
    if (!item) {
      return res.status(404).end();
    }

    let imageUrl = '';
    if (target === 'cover') {
      imageUrl = item.cover || '';
    } else if (target === 'avatar') {
      imageUrl = item.author?.avatar || '';
    } else if (target.startsWith('img-')) {
      const idx = Number(target.slice(4));
      imageUrl = item.images?.[idx]?.url || '';
    }

    if (!imageUrl || !isHostAllowed(imageUrl, ALLOWED_IMAGE_HOST_SUFFIXES)) {
      return res.status(403).end();
    }

    try {
      const { response } = await safeFetch(imageUrl, {
        headers: item.requestHeaders || {},
        timeoutMs: 12000,
        fetchImpl,
      });

      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        return res.status(502).end();
      }

      const contentType = response.headers.get('content-type') || 'image/jpeg';
      if (!contentType.toLowerCase().startsWith('image/')) {
        await response.body?.cancel?.().catch(() => {});
        return res.status(415).end();
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(buffer);
    } catch {
      res.status(502).end();
    }
  });

  router.post('/downloads', async (req, res) => {
    try {
      const { token, itemIndex = 0, formatId = null, imageIndex = null } = req.body || {};
      const task = await downloadManager.startDownload({
        token,
        itemIndex,
        formatId,
        imageIndex,
      });
      res.status(201).json({ ok: true, task });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  router.get('/downloads', async (_req, res, next) => {
    try {
      const data = await downloadManager.listDownloads();
      res.json({ ok: true, ...data });
    } catch (err) {
      next(err);
    }
  });

  router.get('/downloads/:id', async (req, res, next) => {
    try {
      const task = await downloadManager.getDownload(req.params.id);
      if (!task) {
        return res.status(404).json({ ok: false, error: '未找到该下载任务' });
      }
      res.json({ ok: true, task });
    } catch (err) {
      next(err);
    }
  });

  router.get('/downloads/:id/file', async (req, res, next) => {
    try {
      const info = await downloadManager.getFileInfo(req.params.id);
      if (!info) {
        return res.status(404).json({ ok: false, error: '文件不存在或尚未下载完成' });
      }
      const isPreview = req.query.preview === '1' || req.query.preview === 'true';
      const disposition = isPreview ? 'inline' : 'attachment';
      const encodedName = encodeURIComponent(info.downloadName);
      const asciiFallback = info.downloadName.replace(/[^\x20-\x7E]/g, '_') || 'media';

      res.setHeader('Content-Type', info.mimeType);
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
      );
      res.sendFile(path.basename(info.fullPath), { root: path.dirname(info.fullPath) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/downloads/:id/cover', async (req, res, next) => {
    try {
      const coverPath = await downloadManager.getCoverPath(req.params.id);
      if (!coverPath) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(path.basename(coverPath), { root: path.dirname(coverPath) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/downloads/:id', async (req, res, next) => {
    try {
      const deleted = await downloadManager.deleteDownload(req.params.id);
      if (!deleted) {
        return res.status(404).json({ ok: false, error: '未找到该记录' });
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/cookies', async (_req, res, next) => {
    try {
      const status = await cookieStore.getAllStatus();
      res.json({ ok: true, cookies: status });
    } catch (err) {
      next(err);
    }
  });

  router.put('/cookies/:platform', async (req, res) => {
    try {
      const platform = req.params.platform;
      const rawCookie = typeof req.body?.cookie === 'string' ? req.body.cookie : '';
      const status = await cookieStore.setCookie(platform, rawCookie);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  router.delete('/cookies/:platform', async (req, res) => {
    try {
      const platform = req.params.platform;
      const status = await cookieStore.deleteCookie(platform);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  return router;
}
