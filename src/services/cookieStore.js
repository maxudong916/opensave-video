import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

const SUPPORTED_PLATFORMS = new Set(['douyin', 'xiaohongshu', 'wechat']);

/**
 * Parse cookies from Netscape cookies.txt, JSON array, or raw Cookie header string.
 * Returns normalized `{ header, count, keys, format }`.
 */
export function parseCookieInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') {
    throw new Error('Cookie 内容不能为空');
  }

  const text = rawInput.trim();
  if (!text) {
    throw new Error('Cookie 内容不能为空');
  }

  // 1. JSON array format (e.g. Cookie-Editor / EditThisCookie JSON export)
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.cookies) ? parsed.cookies : null;
      if (list) {
        const nowSec = Math.floor(Date.now() / 1000);
        const pairs = new Map();
        for (const item of list) {
          if (!item || typeof item.name !== 'string' || item.value === undefined) continue;
          const exp = Number(item.expirationDate ?? item.expiry ?? 0);
          if (exp > 0 && exp < nowSec) continue;
          const name = item.name.trim();
          const val = String(item.value).trim();
          if (name) pairs.set(name, val);
        }
        if (pairs.size === 0) {
          throw new Error('JSON 中未找到有效且未过期的 Cookie 条目');
        }
        return buildResult(pairs, 'json');
      }
    } catch (err) {
      if (err.message.includes('未找到有效')) throw err;
      // Fall through to other formats
    }
  }

  // 2. Netscape cookies.txt format (tab-separated 7 columns)
  const lines = text.split(/\r?\n/);
  const netscapePairs = new Map();
  let netscapeLineCount = 0;
  const nowSec = Math.floor(Date.now() / 1000);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // Handle "#HttpOnly_..." prefix used by curl / browser cookie exporters
    const normalized = line.startsWith('#HttpOnly_') ? line.slice('#HttpOnly_'.length) : line;
    if (normalized.startsWith('#')) continue;

    const cols = normalized.split('\t');
    if (cols.length >= 7) {
      netscapeLineCount += 1;
      const expiry = Number(cols[4]);
      const name = cols[5].trim();
      const value = cols.slice(6).join('\t').trim();
      if (expiry > 0 && expiry < nowSec) continue;
      if (name) {
        netscapePairs.set(name, value);
      }
    }
  }

  if (netscapeLineCount > 0) {
    if (netscapePairs.size === 0) {
      throw new Error('cookies.txt 中的所有 Cookie 均已过期，请重新导出');
    }
    return buildResult(netscapePairs, 'netscape');
  }

  // 3. Raw HTTP Cookie header format ("Cookie: a=1; b=2" or "a=1; b=2")
  const cleaned = text.replace(/^cookie\s*:\s*/i, '').replace(/[\r\n]+/g, '; ');
  const headerPairs = new Map();
  for (const part of cleaned.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name || /[\s,;]/.test(name)) continue;
    headerPairs.set(name, value);
  }

  if (headerPairs.size === 0) {
    throw new Error('未能识别 Cookie 格式，请粘贴浏览器 Cookie 请求头、JSON 或 Netscape cookies.txt');
  }

  return buildResult(headerPairs, 'header');
}

function buildResult(pairsMap, format) {
  const keys = [...pairsMap.keys()];
  const header = [...pairsMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    header,
    count: pairsMap.size,
    keys,
    format,
  };
}

export class CookieStore {
  constructor(dataDir = config.dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'cookies.json');
    this.cache = null;
  }

  async load() {
    if (this.cache) return this.cache;
    try {
      const content = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(content);
      this.cache = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  async saveToDisk() {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(this.cache, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  assertPlatform(platform) {
    if (!SUPPORTED_PLATFORMS.has(platform)) {
      throw new Error(`不支持的 Cookie 平台: ${platform}（仅支持 douyin / xiaohongshu / wechat）`);
    }
  }

  async setCookie(platform, rawInput) {
    this.assertPlatform(platform);
    const parsed = parseCookieInput(rawInput);
    const store = await this.load();
    store[platform] = {
      header: parsed.header,
      count: parsed.count,
      keys: parsed.keys.slice(0, 12),
      format: parsed.format,
      updatedAt: new Date().toISOString(),
    };
    await this.saveToDisk();
    return this.getPlatformStatus(platform);
  }

  async deleteCookie(platform) {
    this.assertPlatform(platform);
    const store = await this.load();
    delete store[platform];
    await this.saveToDisk();
    return this.getPlatformStatus(platform);
  }

  async getCookieHeader(platform) {
    if (!SUPPORTED_PLATFORMS.has(platform)) return '';
    const store = await this.load();
    return store[platform]?.header || '';
  }

  async getPlatformStatus(platform) {
    const store = await this.load();
    const entry = store[platform];
    if (!entry || !entry.header) {
      return {
        platform,
        configured: false,
        count: 0,
        keys: [],
        format: null,
        updatedAt: null,
      };
    }
    return {
      platform,
      configured: true,
      count: entry.count || 0,
      keys: entry.keys || [],
      format: entry.format || 'header',
      updatedAt: entry.updatedAt || null,
    };
  }

  async getAllStatus() {
    const platforms = [...SUPPORTED_PLATFORMS];
    const entries = await Promise.all(platforms.map((p) => this.getPlatformStatus(p)));
    return Object.fromEntries(entries.map((item) => [item.platform, item]));
  }
}
