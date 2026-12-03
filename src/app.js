import express from 'express';
import path from 'node:path';
import { config } from './config.js';
import { createDefaultRegistry } from './extractors/index.js';
import { createApiRouter } from './routes/api.js';
import { CookieStore } from './services/cookieStore.js';
import { DownloadManager } from './services/downloadManager.js';

export function createApp(options = {}) {
  const app = express();
  const registry = options.registry || createDefaultRegistry();
  const cookieStore = options.cookieStore || new CookieStore(options.dataDir || config.dataDir);
  const downloadManager =
    options.downloadManager ||
    new DownloadManager({
      dataDir: options.dataDir || config.dataDir,
      downloadDir: options.downloadDir || config.downloadDir,
      fetchImpl: options.fetchImpl,
    });

  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.use(
    '/api',
    createApiRouter({
      registry,
      cookieStore,
      downloadManager,
      fetchImpl: options.fetchImpl,
    })
  );

  // Static download landing page preview (same file deployed on GitHub Pages / Cloudflare Pages)
  app.get(['/download', '/download/'], (_req, res) => {
    res.sendFile('index.html', { root: path.join(config.rootDir, 'docs') });
  });

  // Static PWA assets
  app.use(
    express.static(config.publicDir, {
      extensions: ['html'],
      setHeaders(res, filePath) {
        if (filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  // SPA / PWA fallback (also receives Android PWA share_target query params)
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile('index.html', { root: config.publicDir });
  });

  // Global error handler
  app.use((err, _req, res, _next) => {
    console.error('[OpenSave Error]', err);
    res.status(500).json({
      ok: false,
      error: err.message || '服务器内部错误，请稍后重试',
    });
  });

  return { app, registry, cookieStore, downloadManager };
}
