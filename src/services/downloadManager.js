import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { convertVideoToMp3, getFfmpegInfo } from '../utils/ffmpeg.js';
import { safeFetch, sanitizeFilename } from '../utils/http.js';

const MIME_BY_EXT = {
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export class DownloadManager {
  constructor(options = {}) {
    this.dataDir = options.dataDir || config.dataDir;
    this.downloadDir = options.downloadDir || config.downloadDir;
    this.coversDir = path.join(this.downloadDir, 'covers');
    this.historyFile = path.join(this.dataDir, 'history.json');
    this.maxHistoryItems = options.maxHistoryItems || config.maxHistoryItems;
    this.parseCacheTtlMs = options.parseCacheTtlMs || config.parseCacheTtlMs;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.parallelConnections = options.parallelConnections || 6;

    this.parseCache = new Map();
    this.activeControllers = new Map();
    this.tasks = [];
    this.loaded = false;

    this.cleanupTimer = setInterval(() => this.pruneParseCache(), 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  async init() {
    if (this.loaded) return;
    await fsp.mkdir(this.dataDir, { recursive: true });
    await fsp.mkdir(this.downloadDir, { recursive: true });
    await fsp.mkdir(this.coversDir, { recursive: true });

    try {
      const raw = await fsp.readFile(this.historyFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // Any task still marked downloading/converting from a previous crash becomes failed
        this.tasks = parsed.map((task) => {
          if (task.status === 'downloading' || task.status === 'converting') {
            return { ...task, status: 'failed', error: '服务重启导致下载中断，请重新解析下载' };
          }
          return task;
        });
      }
    } catch {
      this.tasks = [];
    }

    this.loaded = true;
  }

  async persistHistory() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    const trimmed = this.tasks.slice(0, this.maxHistoryItems);
    this.tasks = trimmed;
    await fsp.writeFile(this.historyFile, JSON.stringify(trimmed, null, 2), 'utf8');
  }

  saveParseSession(parsedResult) {
    this.pruneParseCache();
    const token = crypto.randomBytes(16).toString('hex');
    this.parseCache.set(token, {
      ...parsedResult,
      createdAt: Date.now(),
    });
    return token;
  }

  getParseSession(token) {
    if (!token || typeof token !== 'string') return null;
    const session = this.parseCache.get(token);
    if (!session) return null;
    if (Date.now() - session.createdAt > this.parseCacheTtlMs) {
      this.parseCache.delete(token);
      return null;
    }
    return session;
  }

  pruneParseCache() {
    const now = Date.now();
    for (const [token, session] of this.parseCache.entries()) {
      if (now - session.createdAt > this.parseCacheTtlMs) {
        this.parseCache.delete(token);
      }
    }
  }

  async listDownloads() {
    await this.init();
    const tasks = this.tasks.map((t) => this.serializeTask(t));
    const completed = tasks.filter((t) => t.status === 'completed');
    const totalBytes = completed.reduce((sum, t) => sum + (Number(t.sizeBytes) || 0), 0);
    return {
      tasks,
      stats: {
        total: tasks.length,
        completed: completed.length,
        active: tasks.filter((t) => t.status === 'downloading' || t.status === 'converting').length,
        totalBytes,
      },
    };
  }

  async getDownload(id) {
    await this.init();
    const task = this.tasks.find((t) => t.id === id);
    return task ? this.serializeTask(task) : null;
  }

  async getFileInfo(id) {
    await this.init();
    const task = this.tasks.find((t) => t.id === id);
    if (!task || task.status !== 'completed' || !task.storedFileName) {
      return null;
    }
    const fullPath = path.resolve(this.downloadDir, task.storedFileName);
    if (!fullPath.startsWith(path.resolve(this.downloadDir))) {
      return null;
    }
    try {
      await fsp.access(fullPath);
    } catch {
      return null;
    }
    return {
      fullPath,
      downloadName: task.downloadName || task.storedFileName,
      mimeType: task.mimeType || 'application/octet-stream',
    };
  }

  async getCoverPath(id) {
    await this.init();
    const task = this.tasks.find((t) => t.id === id);
    if (!task || !task.coverFileName) return null;
    const fullPath = path.resolve(this.coversDir, task.coverFileName);
    if (!fullPath.startsWith(path.resolve(this.coversDir))) return null;
    try {
      await fsp.access(fullPath);
      return fullPath;
    } catch {
      return null;
    }
  }

  async deleteDownload(id) {
    await this.init();
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    const [removed] = this.tasks.splice(idx, 1);

    // Abort in-flight download streams immediately if active
    const controller = this.activeControllers.get(id);
    if (controller) {
      controller.abort(new Error('用户已取消下载'));
      this.activeControllers.delete(id);
    }

    if (removed.storedFileName) {
      const filePath = path.resolve(this.downloadDir, removed.storedFileName);
      if (filePath.startsWith(path.resolve(this.downloadDir))) {
        await fsp.unlink(filePath).catch(() => {});
        await fsp.unlink(`${filePath}.part`).catch(() => {});
      }
    }
    if (removed.coverFileName) {
      const coverPath = path.resolve(this.coversDir, removed.coverFileName);
      if (coverPath.startsWith(path.resolve(this.coversDir))) {
        await fsp.unlink(coverPath).catch(() => {});
      }
    }
    await this.persistHistory();
    return true;
  }

  async startDownload({ token, itemIndex = 0, formatId = null, imageIndex = null }) {
    await this.init();
    const session = this.getParseSession(token);
    if (!session) {
      throw new Error('解析结果已过期，请重新粘贴链接解析');
    }

    const item = session.items[Number(itemIndex) || 0];
    if (!item) {
      throw new Error('未找到对应的媒体条目');
    }

    let targetUrl = '';
    let ext = 'mp4';
    let kind = 'video';
    let qualityLabel = '默认画质';
    let needsMp3Convert = false;

    if (imageIndex !== null && imageIndex !== undefined) {
      const img = item.images?.[Number(imageIndex)];
      if (!img) {
        throw new Error('未找到对应的图集图片');
      }
      targetUrl = img.url;
      ext = img.ext || 'jpg';
      kind = 'image';
      qualityLabel = `图集第 ${Number(imageIndex) + 1} 张`;
    } else {
      const format =
        item.formats.find((f) => f.id === formatId) ||
        item.formats.find((f) => f.kind === 'video') ||
        item.formats[0];

      if (!format) {
        throw new Error('未找到可下载的媒体格式');
      }

      if (format.kind === 'extract_mp3') {
        const ffmpeg = await getFfmpegInfo();
        if (!ffmpeg.available) {
          throw new Error(
            '当前环境未安装 FFmpeg，暂不支持视频转 MP3（抖音视频可优先选择「原声/背景音乐直链」，或使用 Docker 启动以自带 FFmpeg）'
          );
        }
        needsMp3Convert = true;
        ext = 'mp3';
        kind = 'audio';
      } else {
        ext = format.ext || 'mp4';
        kind = format.kind === 'audio' ? 'audio' : 'video';
      }

      targetUrl = format.url;
      qualityLabel = format.label || format.quality || '默认';
    }

    const id = crypto.randomUUID();
    const shortId = id.slice(0, 8);
    const baseTitle = sanitizeFilename(item.title, `${item.platform}_${item.id}`);
    const suffix = imageIndex !== null && imageIndex !== undefined ? `_图${Number(imageIndex) + 1}` : '';
    const downloadName = `${baseTitle}${suffix}.${ext}`;
    const storedFileName = `${shortId}_${downloadName}`;

    const task = {
      id,
      platform: item.platform,
      platformLabel: item.platformLabel,
      title: item.title,
      authorName: item.author?.name || '',
      kind,
      qualityLabel,
      ext,
      mimeType: MIME_BY_EXT[ext] || 'application/octet-stream',
      downloadName,
      storedFileName,
      coverFileName: null,
      sourceUrl: item.sourceUrl,
      durationSec: item.durationSec || null,
      status: 'downloading',
      progress: 0,
      speedBytesPerSec: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      sizeBytes: 0,
      error: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };

    this.tasks.unshift(task);
    await this.persistHistory();

    // Run download asynchronously in background
    this.executeDownload(task, {
      targetUrl,
      requestHeaders: item.requestHeaders || {},
      coverUrl: item.cover || null,
      needsMp3Convert,
    }).catch(() => {
      // Handled inside executeDownload
    });

    return this.serializeTask(task);
  }

  async executeDownload(task, { targetUrl, requestHeaders, coverUrl, needsMp3Convert }) {
    const finalPath = path.join(this.downloadDir, task.storedFileName);
    const tempPath = needsMp3Convert
      ? path.join(this.downloadDir, `.tmp_${task.id}.mp4`)
      : `${finalPath}.part`;

    const abortController = new AbortController();
    this.activeControllers.set(task.id, abortController);

    // Cache cover thumbnail in parallel (best-effort)
    if (coverUrl) {
      this.cacheCoverImage(task, coverUrl, requestHeaders).catch(() => {});
    }

    let lastSpeedAt = Date.now();
    let lastSpeedBytes = 0;
    const recordProgress = (deltaBytes, contentLength) => {
      task.downloadedBytes += deltaBytes;
      const now = Date.now();
      const elapsedMs = now - lastSpeedAt;
      if (elapsedMs >= 500) {
        task.speedBytesPerSec = Math.round(((task.downloadedBytes - lastSpeedBytes) * 1000) / elapsedMs);
        lastSpeedAt = now;
        lastSpeedBytes = task.downloadedBytes;
      }
      if (contentLength > 0) {
        const rawPct = Math.min(99, Math.round((task.downloadedBytes / contentLength) * 100));
        task.progress = needsMp3Convert ? Math.round(rawPct * 0.8) : rawPct;
      } else {
        task.progress = Math.min(85, Math.round(10 + Math.log10(task.downloadedBytes + 10) * 10));
      }
    };

    try {
      // Probe final redirected URL + Range support using a tiny 1-byte Range request (0-0)
      let useParallel = false;
      let resolvedMediaUrl = targetUrl;
      let totalLength = 0;

      if (this.parallelConnections > 1) {
        try {
          const probe = await safeFetch(targetUrl, {
            headers: { ...requestHeaders, Range: 'bytes=0-0' },
            timeoutMs: config.requestTimeoutMs,
            fetchImpl: this.fetchImpl,
          });
          resolvedMediaUrl = probe.finalUrl || targetUrl;
          const contentRange = probe.response.headers.get('content-range') || '';
          const totalMatch = contentRange.match(/\/(\d+)$/);
          await probe.response.body?.cancel?.().catch(() => {});
          if (probe.response.status === 206 && totalMatch) {
            totalLength = Number(totalMatch[1]);
            // Use multi-connection Range download for files >= 2 MB
            if (totalLength >= 2 * 1024 * 1024) {
              useParallel = true;
            }
          }
        } catch {
          // Fall back to standard single-stream download
        }
      }

      if (abortController.signal.aborted) {
        throw new Error('下载已取消');
      }

      if (useParallel) {
        task.totalBytes = totalLength;
        await this.downloadParallelChunks({
          url: resolvedMediaUrl,
          destPath: tempPath,
          totalLength,
          headers: requestHeaders,
          signal: abortController.signal,
          onBytes: (n) => recordProgress(n, totalLength),
        });
      } else {
        const { response } = await safeFetch(targetUrl, {
          headers: requestHeaders,
          timeoutMs: Math.max(config.requestTimeoutMs, 30000),
          fetchImpl: this.fetchImpl,
        });

        if (!response.ok || !response.body) {
          await response.body?.cancel?.().catch(() => {});
          throw new Error(`源站返回异常状态码 HTTP ${response.status}`);
        }

        const contentLength = Number(response.headers.get('content-length') || 0);
        task.totalBytes = contentLength;

        const writeStream = fs.createWriteStream(tempPath);
        const nodeStream = Readable.fromWeb(response.body);
        nodeStream.on('data', (chunk) => recordProgress(chunk.length, contentLength));

        await pipeline(nodeStream, writeStream, { signal: abortController.signal });
      }

      if (abortController.signal.aborted) {
        throw new Error('下载已取消');
      }

      if (needsMp3Convert) {
        task.status = 'converting';
        task.speedBytesPerSec = 0;
        task.progress = 88;
        await convertVideoToMp3(tempPath, finalPath);
        await fsp.unlink(tempPath).catch(() => {});
      } else {
        await fsp.rename(tempPath, finalPath);
      }

      const stat = await fsp.stat(finalPath);
      task.sizeBytes = stat.size;
      task.downloadedBytes = stat.size;
      task.totalBytes = stat.size;
      task.speedBytesPerSec = 0;
      task.progress = 100;
      task.status = 'completed';
      task.completedAt = new Date().toISOString();
      await this.persistHistory();
    } catch (err) {
      await fsp.unlink(tempPath).catch(() => {});
      await fsp.unlink(finalPath).catch(() => {});
      if (!this.tasks.some((t) => t.id === task.id)) {
        return; // Deleted by user while downloading
      }
      task.speedBytesPerSec = 0;
      task.status = 'failed';
      task.error = err.message || '下载失败';
      await this.persistHistory();
    } finally {
      this.activeControllers.delete(task.id);
    }
  }

  async downloadParallelChunks({ url, destPath, totalLength, headers, signal, onBytes }) {
    // Pre-allocate destination file so parallel workers can write directly to byte offsets
    const fh = await fsp.open(destPath, 'w');
    try {
      await fh.truncate(totalLength);
    } finally {
      await fh.close();
    }

    const chunkSize = Math.max(2 * 1024 * 1024, Math.ceil(totalLength / (this.parallelConnections * 3)));
    const ranges = [];
    for (let start = 0; start < totalLength; start += chunkSize) {
      const end = Math.min(totalLength - 1, start + chunkSize - 1);
      ranges.push({ start, end });
    }

    let nextIdx = 0;
    const workerCount = Math.min(this.parallelConnections, ranges.length);

    const runWorker = async () => {
      while (true) {
        if (signal.aborted) throw new Error('下载已取消');
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= ranges.length) return;

        const { start, end } = ranges[idx];
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (signal.aborted) throw new Error('下载已取消');
          let writtenThisAttempt = 0;
          try {
            const { response } = await safeFetch(url, {
              headers: { ...headers, Range: `bytes=${start}-${end}` },
              timeoutMs: config.requestTimeoutMs,
              fetchImpl: this.fetchImpl,
            });
            if (response.status !== 206 && response.status !== 200) {
              await response.body?.cancel?.().catch(() => {});
              throw new Error(`分片 HTTP ${response.status}`);
            }
            const ws = fs.createWriteStream(destPath, { flags: 'r+', start });
            const rs = Readable.fromWeb(response.body);
            rs.on('data', (chunk) => {
              writtenThisAttempt += chunk.length;
              onBytes(chunk.length);
            });
            await pipeline(rs, ws, { signal });
            lastErr = null;
            break;
          } catch (err) {
            if (writtenThisAttempt > 0) {
              onBytes(-writtenThisAttempt);
            }
            lastErr = err;
            if (signal.aborted) throw err;
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
        if (lastErr) throw lastErr;
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  }

  async cacheCoverImage(task, coverUrl, requestHeaders) {
    const { response } = await safeFetch(coverUrl, {
      headers: requestHeaders,
      timeoutMs: 10000,
      fetchImpl: this.fetchImpl,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel?.().catch(() => {});
      return;
    }
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/')) {
      await response.body?.cancel?.().catch(() => {});
      return;
    }
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    const coverFileName = `${task.id}.${ext}`;
    const dest = path.join(this.coversDir, coverFileName);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > 0 && buffer.length <= 5 * 1024 * 1024) {
      await fsp.writeFile(dest, buffer);
      task.coverFileName = coverFileName;
      await this.persistHistory();
    }
  }

  serializeTask(task) {
    return {
      id: task.id,
      platform: task.platform,
      platformLabel: task.platformLabel,
      title: task.title,
      authorName: task.authorName,
      kind: task.kind,
      qualityLabel: task.qualityLabel,
      ext: task.ext,
      mimeType: task.mimeType,
      downloadName: task.downloadName,
      sourceUrl: task.sourceUrl,
      durationSec: task.durationSec,
      status: task.status,
      progress: task.progress,
      speedBytesPerSec: task.speedBytesPerSec || 0,
      downloadedBytes: task.downloadedBytes,
      totalBytes: task.totalBytes,
      sizeBytes: task.sizeBytes,
      error: task.error,
      createdAt: task.createdAt,
      completedAt: task.completedAt,
      hasCover: Boolean(task.coverFileName),
      coverUrl: task.coverFileName ? `/api/downloads/${task.id}/cover` : null,
      fileUrl: task.status === 'completed' ? `/api/downloads/${task.id}/file` : null,
      previewUrl: task.status === 'completed' ? `/api/downloads/${task.id}/file?preview=1` : null,
    };
  }
}
