import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config.js';

export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';

export const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const WECHAT_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 MicroMessenger/8.0.51.2720(0x28003339) NetType/WIFI Language/zh_CN';

export function isPrivateIp(ip) {
  if (!ip) return true;
  const cleaned = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true;
    }
    return false;
  }
  return true;
}

export function assertSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('无效的链接格式');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http / https 链接');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('出于安全限制，不允许请求本地或内网地址');
  }

  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error('出于安全限制，不允许请求私有 IP 地址');
  }

  return parsed;
}

export async function assertSafeResolvedUrl(rawUrl) {
  const parsed = assertSafePublicUrl(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    return parsed;
  }

  try {
    const addresses = await dns.lookup(host, { all: true });
    for (const entry of addresses) {
      if (isPrivateIp(entry.address)) {
        throw new Error('目标域名解析到内网地址，已拦截');
      }
    }
  } catch (err) {
    if (err.message.includes('已拦截')) {
      throw err;
    }
    // Let fetch report DNS / network errors naturally if lookup fails
  }

  return parsed;
}

export function isHostAllowed(rawUrl, allowedSuffixes) {
  try {
    const { hostname } = new URL(rawUrl);
    const lower = hostname.toLowerCase();
    return allowedSuffixes.some((suffix) => lower === suffix || lower.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

/**
 * Fetch wrapper with redirect validation and timeout.
 * Follows redirects manually so every hop is checked against SSRF rules.
 */
export async function safeFetch(rawUrl, options = {}) {
  const {
    headers = {},
    method = 'GET',
    timeoutMs = config.requestTimeoutMs,
    maxRedirects = 8,
    skipDnsCheck = false,
    fetchImpl = globalThis.fetch,
  } = options;

  let currentUrl = rawUrl;
  let redirects = 0;

  while (true) {
    if (skipDnsCheck) {
      assertSafePublicUrl(currentUrl);
    } else {
      await assertSafeResolvedUrl(currentUrl);
    }

    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(new Error('请求超时')), timeoutMs) : null;
    let res;
    try {
      res = await fetchImpl(currentUrl, {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) {
        return { response: res, finalUrl: currentUrl };
      }
      redirects += 1;
      if (redirects > maxRedirects) {
        throw new Error('重定向次数过多，请检查链接是否有效');
      }
      // Cancel body stream to avoid leaking sockets
      await res.body?.cancel?.().catch(() => {});
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }
}

export function sanitizeFilename(name, fallback = 'opensave_video') {
  const cleaned = String(name || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);

  return cleaned || fallback;
}
