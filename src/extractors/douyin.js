import { DESKTOP_UA, MOBILE_UA, safeFetch } from '../utils/http.js';
import {
  ExtractorError,
  extractJsonObjectAfter,
  formatResolutionLabel,
  normalizeMediaUrl,
} from './base.js';

const DOUYIN_HOST_RE = /(^|\.)(douyin\.com|iesdouyin\.com)$/i;
const TTWID_REGISTER_URL = 'https://ttwid.bytedance.com/ttwid/union/register/';
const TTWID_TTL_MS = 30 * 60 * 1000;

let cachedGuestTtwid = { value: '', fetchedAt: 0 };

export function resetGuestTtwidCache() {
  cachedGuestTtwid = { value: '', fetchedAt: 0 };
}

/**
 * Request an anonymous guest `ttwid` cookie from ByteDance's public web union endpoint.
 * Douyin's `iesdouyin.com` SSR share page requires a valid `ttwid` cookie to render `videoInfoRes`.
 */
export async function getGuestTtwid({ fetchImpl = globalThis.fetch, forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedGuestTtwid.value && now - cachedGuestTtwid.fetchedAt < TTWID_TTL_MS) {
    return cachedGuestTtwid.value;
  }

  try {
    const res = await fetchImpl(TTWID_REGISTER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': DESKTOP_UA,
      },
      body: JSON.stringify({
        region: 'cn',
        aid: 1768,
        needFid: false,
        service: 'www.ixigua.com',
        migrate_info: { ticket: '', source: 'node' },
        cbUrlProtocol: 'https',
        union: true,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const setCookie = res.headers?.get?.('set-cookie') || '';
    await res.body?.cancel?.().catch(() => {});
    const match = setCookie.match(/ttwid=([^;]+)/);
    if (match?.[1]) {
      cachedGuestTtwid = { value: match[1], fetchedAt: now };
      return match[1];
    }
  } catch {
    // Graceful fallback if offline or blocked
  }

  return '';
}

export function toNoWatermarkUrl(rawUrl) {
  const normalized = normalizeMediaUrl(rawUrl);
  if (!normalized) return '';
  return normalized
    .replace(/\/playwm\//g, '/play/')
    .replace(/([?&])watermark=1(&|$)/g, '$1watermark=0$2');
}

export function extractAwemeIdFromUrl(urlStr) {
  if (!urlStr) return null;

  const patterns = [
    /\/(?:video|note|slides)\/(\d{10,25})/,
    /\/share\/(?:video|note|slides)\/(\d{10,25})/,
    /[?&]modal_id=(\d{10,25})/,
    /[?&]item_ids=(\d{10,25})/,
    /[?&]aweme_id=(\d{10,25})/,
  ];

  for (const re of patterns) {
    const match = urlStr.match(re);
    if (match) return match[1];
  }
  return null;
}

/**
 * Pure parser for Douyin share page HTML (`window._ROUTER_DATA` or `RENDER_DATA`).
 * Exported directly so unit tests can verify HTML parsing without network calls.
 */
export function parseDouyinHtml(html, context = {}) {
  if (!html || typeof html !== 'string') {
    return null;
  }

  let item = null;

  // Strategy 1: window._ROUTER_DATA
  try {
    const routerData = extractJsonObjectAfter(html, /window\._ROUTER_DATA\s*=\s*/);
    if (routerData?.loaderData) {
      item = findAwemeItemInLoaderData(routerData.loaderData);
    }
  } catch {
    // Try secondary strategy
  }

  // Strategy 2: <script id="RENDER_DATA" type="application/json">URL_ENCODED_JSON</script>
  if (!item) {
    const renderMatch = html.match(/<script[^>]+id=["']RENDER_DATA["'][^>]*>([\s\S]*?)<\/script>/i);
    if (renderMatch) {
      try {
        const decoded = decodeURIComponent(renderMatch[1].trim());
        const renderJson = JSON.parse(decoded);
        item = findAwemeItemRecursive(renderJson);
      } catch {
        // Ignore parse error
      }
    }
  }

  if (!item) {
    return null;
  }

  return normalizeDouyinAweme(item, context);
}

function findAwemeItemInLoaderData(loaderData) {
  const entries = Object.entries(loaderData);
  entries.sort(([a], [b]) => {
    const scoreA = /video|note|slides|share/i.test(a) ? 0 : 1;
    const scoreB = /video|note|slides|share/i.test(b) ? 0 : 1;
    return scoreA - scoreB;
  });

  for (const [, value] of entries) {
    if (!value || typeof value !== 'object') continue;
    const list =
      value?.videoInfoRes?.item_list ||
      value?.noteInfoRes?.item_list ||
      value?.item_list ||
      (value?.aweme?.detail ? [value.aweme.detail] : null) ||
      (value?.awemeDetail ? [value.awemeDetail] : null);

    if (Array.isArray(list) && list.length > 0 && list[0]) {
      return list[0];
    }
  }

  return findAwemeItemRecursive(loaderData);
}

function findAwemeItemRecursive(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findAwemeItemRecursive(child, depth + 1);
      if (found) return found;
    }
    return null;
  }

  if (
    (node.aweme_id || node.awemeId) &&
    (node.video?.play_addr || node.video?.bit_rate || Array.isArray(node.images))
  ) {
    return node;
  }

  for (const val of Object.values(node)) {
    const found = findAwemeItemRecursive(val, depth + 1);
    if (found) return found;
  }
  return null;
}

export function normalizeDouyinAweme(item, context = {}) {
  const awemeId = String(item.aweme_id || item.awemeId || context.awemeId || 'unknown');
  const title = (item.desc || item.preview_title || `抖音作品_${awemeId}`).trim();
  const authorObj = item.author || {};
  const authorName = authorObj.nickname || authorObj.unique_id || '抖音作者';
  const authorAvatar = normalizeMediaUrl(
    authorObj.avatar_thumb?.url_list?.[0] || authorObj.avatar_medium?.url_list?.[0] || ''
  );

  const videoObj = item.video || {};
  const rawImages = Array.isArray(item.images) ? item.images : [];
  const isSlides = rawImages.length > 0;

  const cover = normalizeMediaUrl(
    videoObj.origin_cover?.url_list?.[0] ||
      videoObj.cover?.url_list?.[0] ||
      videoObj.dynamic_cover?.url_list?.[0] ||
      rawImages[0]?.url_list?.[0] ||
      ''
  );

  const durationMs = Number(videoObj.duration || item.duration || 0);
  const durationSec = durationMs > 0 ? Math.round(durationMs / 1000) : null;

  const formats = [];
  const seenUrls = new Set();

  // 1. Multi-bitrate video formats
  if (!isSlides) {
    const bitRates = Array.isArray(videoObj.bit_rate) ? [...videoObj.bit_rate] : [];
    bitRates.sort((a, b) => {
      const heightDiff = (b.play_addr?.height || 0) - (a.play_addr?.height || 0);
      if (heightDiff !== 0) return heightDiff;
      return (b.bit_rate || 0) - (a.bit_rate || 0);
    });

    bitRates.forEach((entry, idx) => {
      const addr = entry.play_addr || {};
      const urlCandidate = pickBestUrl(addr.url_list);
      const cleanUrl = toNoWatermarkUrl(urlCandidate);
      if (!cleanUrl || seenUrls.has(cleanUrl)) return;
      seenUrls.add(cleanUrl);

      const width = Number(addr.width || videoObj.width || 0) || null;
      const height = Number(addr.height || videoObj.height || 0) || null;
      const quality = formatResolutionLabel(width, height, entry.gear_name || `画质 ${idx + 1}`);
      const codec = entry.is_h265 === 1 ? 'H.265' : 'H.264';

      formats.push({
        id: `dy-v-${idx}`,
        kind: 'video',
        label: `${quality} 无水印 MP4`,
        quality,
        badge: codec,
        ext: 'mp4',
        width,
        height,
        bitrate: Number(entry.bit_rate) || null,
        sizeBytes: Number(addr.data_size) || null,
        noWatermark: true,
        requiresFfmpeg: false,
        url: cleanUrl,
      });
    });

    // Fallback default play_addr (and expand 1080p/720p/540p ratio variants when bit_rate is absent)
    const defaultAddr = videoObj.play_addr || videoObj.play_addr_h264 || {};
    const defaultUrl = toNoWatermarkUrl(pickBestUrl(defaultAddr.url_list));
    if (defaultUrl && !seenUrls.has(defaultUrl)) {
      const width = Number(defaultAddr.width || videoObj.width || 0) || null;
      const height = Number(defaultAddr.height || videoObj.height || 0) || null;

      if (formats.length === 0 && /([?&])ratio=\d+p\b/i.test(defaultUrl)) {
        const tiers = [
          { ratio: '1080p', quality: '1080P 原画', badge: '最高清' },
          { ratio: '720p', quality: '720P 高清', badge: '均衡' },
          { ratio: '540p', quality: '540P 标清', badge: '省流量' },
        ];
        for (const tier of tiers) {
          const tierUrl = defaultUrl.replace(/([?&])ratio=\d+p\b/i, `$1ratio=${tier.ratio}`);
          if (seenUrls.has(tierUrl)) continue;
          seenUrls.add(tierUrl);
          formats.push({
            id: `dy-ratio-${tier.ratio}`,
            kind: 'video',
            label: `${tier.quality} 无水印 MP4`,
            quality: tier.quality,
            badge: tier.badge,
            ext: 'mp4',
            width: tier.ratio === '1080p' ? width : null,
            height: tier.ratio === '1080p' ? height : null,
            bitrate: null,
            sizeBytes: null,
            noWatermark: true,
            requiresFfmpeg: false,
            url: tierUrl,
          });
        }
      } else {
        seenUrls.add(defaultUrl);
        const quality = formatResolutionLabel(width, height, '原画');
        formats.unshift({
          id: 'dy-v-default',
          kind: 'video',
          label: `${quality} 无水印 MP4`,
          quality,
          badge: '推荐',
          ext: 'mp4',
          width,
          height,
          bitrate: null,
          sizeBytes: Number(defaultAddr.data_size) || null,
          noWatermark: true,
          requiresFfmpeg: false,
          url: defaultUrl,
        });
      }
    }
  }

  // 2. Direct background music / original audio stream (no ffmpeg needed!)
  const musicObj = item.music || {};
  const musicUrl = normalizeMediaUrl(
    pickBestUrl(musicObj.play_url?.url_list) || musicObj.play_url?.uri || ''
  );
  if (musicUrl && /^https?:\/\//i.test(musicUrl)) {
    const ext = /\.m4a(\?|$)/i.test(musicUrl) ? 'm4a' : 'mp3';
    formats.push({
      id: 'dy-audio-bgm',
      kind: 'audio',
      label: musicObj.title ? `原声音乐：${musicObj.title}` : '提取原声 / 背景音乐',
      quality: '音频直链',
      badge: ext.toUpperCase(),
      ext,
      width: null,
      height: null,
      bitrate: null,
      sizeBytes: null,
      noWatermark: true,
      requiresFfmpeg: false,
      url: musicUrl,
    });
  }

  // 3. Full video audio extraction (captures narration/voice + BGM via FFmpeg)
  const bestVideo = formats.find((f) => f.kind === 'video');
  if (bestVideo) {
    formats.push({
      id: 'dy-extract-mp3',
      kind: 'extract_mp3',
      label: '提取视频完整音轨 (MP3)',
      quality: 'MP3 转码',
      badge: '完整人声',
      ext: 'mp3',
      width: null,
      height: null,
      bitrate: null,
      sizeBytes: null,
      noWatermark: true,
      requiresFfmpeg: true,
      url: bestVideo.url,
    });
  }

  // 4. Slides / Image Gallery support
  const images = rawImages
    .map((img, idx) => {
      const candidates = img.url_list || img.download_url_list || [];
      const picked =
        candidates.find((u) => /\.(jpe?g|png)(\?|$)/i.test(u)) ||
        candidates.find((u) => !/\.heic(\?|$)/i.test(u)) ||
        candidates[0];
      const cleanUrl = normalizeMediaUrl(picked);
      if (!cleanUrl) return null;
      const ext = /\.png(\?|$)/i.test(cleanUrl)
        ? 'png'
        : /\.webp(\?|$)/i.test(cleanUrl)
          ? 'webp'
          : 'jpg';
      return {
        index: idx,
        url: cleanUrl,
        width: Number(img.width) || null,
        height: Number(img.height) || null,
        ext,
      };
    })
    .filter(Boolean);

  if (formats.length === 0 && images.length === 0) {
    return null;
  }

  const statsObj = item.statistics || {};

  return {
    platform: 'douyin',
    platformLabel: '抖音',
    mediaType: isSlides ? 'images' : 'video',
    id: awemeId,
    title,
    author: {
      name: authorName,
      avatar: authorAvatar || null,
    },
    cover: cover || null,
    durationSec,
    sourceUrl: context.sourceUrl || `https://www.douyin.com/video/${awemeId}`,
    stats: {
      likes: Number(statsObj.digg_count) || 0,
      comments: Number(statsObj.comment_count) || 0,
      shares: Number(statsObj.share_count) || 0,
    },
    requestHeaders: {
      'User-Agent': MOBILE_UA,
      Referer: 'https://www.douyin.com/',
    },
    formats,
    images,
  };
}

function pickBestUrl(urlList) {
  if (!Array.isArray(urlList) || urlList.length === 0) return '';
  return urlList.find((u) => typeof u === 'string' && u.startsWith('http')) || urlList[0] || '';
}

export const douyinExtractor = {
  id: 'douyin',
  name: '抖音',
  matches(url) {
    try {
      const { hostname } = new URL(url);
      return DOUYIN_HOST_RE.test(hostname);
    } catch {
      return false;
    }
  },

  async extract(url, { cookieStore, preferCookie = false, fetchImpl } = {}) {
    const baseHeaders = {
      'User-Agent': MOBILE_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    };

    const userCookie = cookieStore ? await cookieStore.getCookieHeader('douyin') : '';

    // Step 1: Resolve short links (e.g. v.douyin.com/xxxx/) to obtain aweme_id & final URL
    let resolvedUrl = url;
    let initialHtml = '';
    try {
      const { response, finalUrl } = await safeFetch(url, {
        headers: baseHeaders,
        fetchImpl,
      });
      resolvedUrl = finalUrl || url;
      const contentType = response.headers.get('content-type') || '';
      if (response.ok && contentType.includes('text/html')) {
        initialHtml = await response.text();
      } else {
        await response.body?.cancel?.().catch(() => {});
      }
    } catch (err) {
      throw new ExtractorError(`无法访问抖音链接：${err.message}`, {
        code: 'DOUYIN_NETWORK_ERROR',
        platform: 'douyin',
      });
    }

    const awemeId = extractAwemeIdFromUrl(resolvedUrl) || extractAwemeIdFromUrl(url);
    const isNoteHint = /\/(?:note|slides)\//.test(resolvedUrl);

    if (initialHtml) {
      const parsedInitial = parseDouyinHtml(initialHtml, {
        awemeId,
        sourceUrl: resolvedUrl,
      });
      if (parsedInitial) {
        return { items: [parsedInitial] };
      }
    }

    if (!awemeId) {
      throw new ExtractorError('未能从该抖音链接中识别出作品 ID', {
        code: 'DOUYIN_ID_NOT_FOUND',
        platform: 'douyin',
        hint: '请确认复制的是单个抖音视频或图文的分享链接（而非用户主页或直播间链接）。',
      });
    }

    // Step 2: Obtain anonymous guest ttwid (required by iesdouyin SSR share page)
    const guestTtwid = await getGuestTtwid({ fetchImpl });
    const guestCookie = guestTtwid ? `ttwid=${guestTtwid}` : '';

    const shareSegment = isNoteHint ? 'note' : 'video';
    const altSegment = isNoteHint ? 'video' : 'note';
    const candidateUrls = [
      `https://www.iesdouyin.com/share/${shareSegment}/${awemeId}/`,
      `https://www.iesdouyin.com/share/${altSegment}/${awemeId}/`,
      `https://www.douyin.com/share/${shareSegment}/${awemeId}/`,
    ];

    const attempts = [];
    if (preferCookie && userCookie) {
      attempts.push({ cookie: userCookie, persistOnMedia: true });
      if (guestCookie) attempts.push({ cookie: guestCookie, persistOnMedia: false });
      attempts.push({ cookie: '', persistOnMedia: false });
    } else {
      if (guestCookie) attempts.push({ cookie: guestCookie, persistOnMedia: false });
      if (userCookie) attempts.push({ cookie: userCookie, persistOnMedia: true });
      attempts.push({ cookie: '', persistOnMedia: false });
    }

    for (const attempt of attempts) {
      for (const targetUrl of candidateUrls) {
        const headers = { ...baseHeaders };
        if (attempt.cookie) {
          headers.Cookie = attempt.cookie;
        }
        try {
          const { response } = await safeFetch(targetUrl, { headers, fetchImpl });
          if (!response.ok) {
            await response.body?.cancel?.().catch(() => {});
            continue;
          }
          const html = await response.text();
          const parsed = parseDouyinHtml(html, {
            awemeId,
            sourceUrl: resolvedUrl,
          });
          if (parsed) {
            if (attempt.persistOnMedia && attempt.cookie) {
              parsed.requestHeaders.Cookie = attempt.cookie;
            }
            return { items: [parsed] };
          }
        } catch {
          // Try next candidate
        }
      }
    }

    throw new ExtractorError('抖音页面未能解析出视频源，可能触发了平台临时风控或作品已设为私密', {
      code: 'DOUYIN_EXTRACT_FAILED',
      platform: 'douyin',
      hint: userCookie
        ? '已尝试自动访客会话及你导入的抖音 Cookie 仍解析失败，请确认 Cookie 未过期或作品为公开可见状态。'
        : '建议点击右上角「Cookie 设置」导入浏览器中的抖音 Cookie 后重试，并确认作品未设为私密。',
    });
  },
};
