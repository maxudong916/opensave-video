import { DESKTOP_UA, safeFetch } from '../utils/http.js';
import {
  ExtractorError,
  formatResolutionLabel,
  normalizeMediaUrl,
} from './base.js';

const WECHAT_MP_HOST_RE = /^mp\.weixin\.qq\.com$/i;

function decodeWechatString(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\\x26amp;/gi, '&')
    .replace(/\\x26/gi, '&')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .trim();
}

function extractArticleMetadata(html) {
  const titleMatch =
    html.match(/var\s+msg_title\s*=\s*['"]([^'"]+)['"]/) ||
    html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<title>([^<]+)<\/title>/i);

  const authorMatch =
    html.match(/var\s+nickname\s*=\s*htmlDecode\(["']([^"']+)["']\)/) ||
    html.match(/var\s+nickname\s*=\s*["']([^"']+)["']/) ||
    html.match(/<meta\s+name=["']author["']\s+content=["']([^"']+)["']/i);

  const coverMatch =
    html.match(/var\s+msg_cdn_url\s*=\s*["']([^"']+)["']/) ||
    html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i);

  const bizMatch =
    html.match(/var\s+biz\s*=\s*["']([^"']+)["']/) ||
    html.match(/__biz=([A-Za-z0-9=_-]+)/);
  const midMatch =
    html.match(/var\s+mid\s*=\s*["'](\d+)["']/) ||
    html.match(/[?&]mid=(\d+)/);
  const idxMatch =
    html.match(/var\s+idx\s*=\s*["'](\d+)["']/) ||
    html.match(/[?&]idx=(\d+)/);

  return {
    title: decodeWechatString(titleMatch?.[1] || '微信公众号视频'),
    author: decodeWechatString(authorMatch?.[1] || '微信公众号'),
    cover: normalizeMediaUrl(decodeWechatString(coverMatch?.[1] || '')),
    biz: bizMatch?.[1] || '',
    mid: midMatch?.[1] || '',
    idx: idxMatch?.[1] || '1',
  };
}

/**
 * Pure parser for WeChat Official Account article HTML.
 * Extracts embedded videos from `videoPageInfos` / `mp_video_trans_info` blocks,
 * plus any standalone `wxv_...` IDs for secondary `get_mp_video_play_url` lookup.
 */
export function parseWechatMpHtml(html, context = {}) {
  const meta = extractArticleMetadata(html || '');
  const items = [];
  const seenVids = new Set();

  // Strategy 1: Parse `mp_video_trans_info` embedded in `videoPageInfos`
  const videoBlockRegex =
    /video_id\s*:\s*['"](wxv_[0-9A-Za-z_]+)['"][\s\S]{0,6000}?mp_video_trans_info\s*:\s*\[([\s\S]*?)\]/g;

  let blockMatch;
  while ((blockMatch = videoBlockRegex.exec(html)) !== null) {
    const vid = blockMatch[1];
    const transArrayBody = blockMatch[2];
    if (seenVids.has(vid)) continue;

    // Look around blockMatch for per-video cover_url and title
    const contextSlice = html.slice(
      Math.max(0, blockMatch.index - 500),
      Math.min(html.length, blockMatch.index + blockMatch[0].length + 600)
    );
    const localCoverMatch = contextSlice.match(/cover_url\s*:\s*['"]([^'"]+)['"]/);
    const localTitleMatch = contextSlice.match(/title\s*:\s*['"]([^'"]+)['"]/);

    const formats = parseTransInfoList(transArrayBody, vid);
    if (formats.length > 0) {
      seenVids.add(vid);
      const durationMsMatch = transArrayBody.match(/duration_ms\s*:\s*['"]?(\d+)/);
      const durationSec = durationMsMatch ? Math.round(Number(durationMsMatch[1]) / 1000) : null;

      items.push(
        buildWechatItem({
          vid,
          title: decodeWechatString(localTitleMatch?.[1] || '') || meta.title,
          author: meta.author,
          cover: normalizeMediaUrl(decodeWechatString(localCoverMatch?.[1] || '')) || meta.cover,
          durationSec,
          formats,
          sourceUrl: context.sourceUrl || '',
        })
      );
    }
  }

  // Collect all wxv_ video IDs referenced anywhere in HTML for fallback API lookup
  const allVids = new Set();
  const vidPatterns = [
    /data-mpvid=["'](wxv_[0-9A-Za-z_]+)["']/g,
    /vid\s*[:=]\s*["'](wxv_[0-9A-Za-z_]+)["']/g,
    /\b(wxv_\d{12,25})\b/g,
  ];
  for (const pattern of vidPatterns) {
    let m;
    while ((m = pattern.exec(html)) !== null) {
      allVids.add(m[1]);
    }
  }

  const missingVids = [...allVids].filter((v) => !seenVids.has(v));

  return {
    meta,
    items,
    missingVids,
  };
}

function parseTransInfoList(arrayBody, vid) {
  const formats = [];
  const seenUrls = new Set();
  const objRegex = /\{([^{}]*)\}/g;

  let objMatch;
  let idx = 0;
  while ((objMatch = objRegex.exec(arrayBody)) !== null) {
    const body = objMatch[1];
    const urlMatch = body.match(/url\s*:\s*['"]([^'"]+)['"]/);
    if (!urlMatch) continue;

    const cleanUrl = normalizeMediaUrl(decodeWechatString(urlMatch[1]));
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl) || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const width = Number(body.match(/width\s*:\s*['"]?(\d+)/)?.[1] || 0) || null;
    const height = Number(body.match(/height\s*:\s*['"]?(\d+)/)?.[1] || 0) || null;
    const filesize = Number(body.match(/filesize\s*:\s*['"]?(\d+)/)?.[1] || 0) || null;
    const formatId = body.match(/format_id\s*:\s*['"]?(\d+)/)?.[1] || String(idx);
    const quality = formatResolutionLabel(width, height, `清晰度 #${formatId}`);

    formats.push({
      id: `wx-${vid}-${formatId}`,
      kind: 'video',
      label: `${quality} MP4`,
      quality,
      badge: `档位 ${formatId}`,
      ext: 'mp4',
      width,
      height,
      bitrate: null,
      sizeBytes: filesize,
      noWatermark: true,
      requiresFfmpeg: false,
      url: cleanUrl,
    });
    idx += 1;
  }

  formats.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.sizeBytes || 0) - (a.sizeBytes || 0));
  return formats;
}

export function parseWechatVideoPlayerJson(json, vid, meta = {}, sourceUrl = '') {
  const urlInfo = Array.isArray(json?.url_info) ? json.url_info : [];
  const formats = [];
  const seenUrls = new Set();

  for (const entry of urlInfo) {
    const cleanUrl = normalizeMediaUrl(decodeWechatString(entry.url || ''));
    if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const width = Number(entry.width) || null;
    const height = Number(entry.height) || null;
    const quality =
      entry.video_quality_wording || formatResolutionLabel(width, height, `档位 ${entry.format_id || ''}`);

    formats.push({
      id: `wx-${vid}-${entry.format_id || formats.length}`,
      kind: 'video',
      label: `${quality} MP4`,
      quality,
      badge: entry.format_id ? `档位 ${entry.format_id}` : 'MP4',
      ext: 'mp4',
      width,
      height,
      bitrate: null,
      sizeBytes: Number(entry.filesize) || null,
      noWatermark: true,
      requiresFfmpeg: false,
      url: cleanUrl,
    });
  }

  formats.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.sizeBytes || 0) - (a.sizeBytes || 0));
  if (formats.length === 0) return null;

  const durationMs = Number(urlInfo[0]?.duration_ms || json?.duration_ms || 0);
  const durationSec = durationMs > 0 ? Math.round(durationMs / 1000) : null;

  return buildWechatItem({
    vid,
    title: decodeWechatString(json?.title || '') || meta.title || `公众号视频_${vid}`,
    author: meta.author || '微信公众号',
    cover: normalizeMediaUrl(json?.cover_url || meta.cover || ''),
    durationSec,
    formats,
    sourceUrl,
  });
}

function buildWechatItem({ vid, title, author, cover, durationSec, formats, sourceUrl }) {
  const allFormats = [...formats];
  if (formats[0]) {
    allFormats.push({
      id: `wx-${vid}-mp3`,
      kind: 'extract_mp3',
      label: '提取视频音频 (MP3)',
      quality: 'MP3 转码',
      badge: '音频',
      ext: 'mp3',
      width: null,
      height: null,
      bitrate: null,
      sizeBytes: null,
      noWatermark: true,
      requiresFfmpeg: true,
      url: formats[0].url,
    });
  }

  return {
    platform: 'wechat_mp',
    platformLabel: '微信公众号',
    mediaType: 'video',
    id: vid,
    title,
    author: {
      name: author || '微信公众号',
      avatar: null,
    },
    cover: cover || null,
    durationSec,
    sourceUrl,
    stats: {},
    requestHeaders: {
      'User-Agent': DESKTOP_UA,
      Referer: 'https://mp.weixin.qq.com/',
    },
    formats: allFormats,
    images: [],
  };
}

export const wechatMpExtractor = {
  id: 'wechat_mp',
  name: '微信公众号视频',
  matches(url) {
    try {
      const { hostname } = new URL(url);
      return WECHAT_MP_HOST_RE.test(hostname);
    } catch {
      return false;
    }
  },

  async extract(url, { cookieStore, fetchImpl } = {}) {
    const userCookie = cookieStore ? await cookieStore.getCookieHeader('wechat') : '';
    const headers = {
      'User-Agent': DESKTOP_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: 'https://mp.weixin.qq.com/',
    };
    if (userCookie) {
      headers.Cookie = userCookie;
    }

    let html = '';
    let finalUrl = url;
    try {
      const result = await safeFetch(url, { headers, fetchImpl });
      finalUrl = result.finalUrl || url;
      if (!result.response.ok) {
        await result.response.body?.cancel?.().catch(() => {});
        throw new Error(`HTTP ${result.response.status}`);
      }
      html = await result.response.text();
    } catch (err) {
      throw new ExtractorError(`无法访问微信公众号文章链接：${err.message}`, {
        code: 'WECHAT_NETWORK_ERROR',
        platform: 'wechat_mp',
      });
    }

    if (/环境异常|完成验证后即可继续访问/.test(html)) {
      throw new ExtractorError('微信公众号页面触发了人机验证', {
        code: 'WECHAT_CAPTCHA',
        platform: 'wechat_mp',
        hint: '请稍后重试，或在右上角「Cookie 设置」中导入已通过验证的微信浏览器 Cookie。',
      });
    }

    const { meta, items, missingVids } = parseWechatMpHtml(html, { sourceUrl: finalUrl });

    // Strategy 2: Fallback query to mp/videoplayer for any wxv_ IDs not directly embedded with URLs
    for (const vid of missingVids.slice(0, 6)) {
      const params = new URLSearchParams({
        action: 'get_mp_video_play_url',
        preview: '0',
        __biz: meta.biz,
        mid: meta.mid,
        idx: meta.idx || '1',
        vid,
        f: 'json',
      });
      const playerUrl = `https://mp.weixin.qq.com/mp/videoplayer?${params.toString()}`;
      try {
        const { response } = await safeFetch(playerUrl, { headers, fetchImpl });
        if (!response.ok) {
          await response.body?.cancel?.().catch(() => {});
          continue;
        }
        const json = await response.json();
        const item = parseWechatVideoPlayerJson(json, vid, meta, finalUrl);
        if (item) items.push(item);
      } catch {
        // Ignore single video lookup error and keep others
      }
    }

    if (items.length === 0) {
      throw new ExtractorError('该微信公众号文章中未检测到可解析的原生视频', {
        code: 'WECHAT_NO_VIDEO',
        platform: 'wechat_mp',
        hint: '仅支持公众号文章内嵌的原生视频（wxv_）。如果文章引用的是「微信视频号」卡片，因视频号媒体流受客户端加密保护，无法通过纯链接解析。',
      });
    }

    // Add index suffix when an article contains multiple videos
    if (items.length > 1) {
      items.forEach((it, index) => {
        if (it.title === meta.title) {
          it.title = `${meta.title}（视频 ${index + 1}）`;
        }
      });
    }

    return { items };
  },
};
