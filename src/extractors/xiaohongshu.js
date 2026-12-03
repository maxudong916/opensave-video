import { DESKTOP_UA, MOBILE_UA, safeFetch } from '../utils/http.js';
import {
  ExtractorError,
  formatResolutionLabel,
  normalizeMediaUrl,
} from './base.js';

const XHS_HOST_RE = /(^|\.)(xiaohongshu\.com|xhslink\.com|xhslink\.cn)$/i;
const XHS_VIDEO_CDN = 'https://sns-video-bd.xhscdn.com';

export function extractNoteIdFromUrl(urlStr) {
  if (!urlStr) return null;
  const patterns = [
    /\/explore\/([0-9a-fA-F]{16,32})/,
    /\/discovery\/item\/([0-9a-fA-F]{16,32})/,
    /\/user\/profile\/[^/]+\/([0-9a-fA-F]{16,32})/,
    /[?&]noteId=([0-9a-fA-F]{16,32})/,
  ];
  for (const re of patterns) {
    const m = urlStr.match(re);
    if (m) return m[1];
  }
  return null;
}

/**
 * Replace unquoted JS `undefined` literals with `null` outside JSON string literals
 * so Xiaohongshu's `window.__INITIAL_STATE__` can be safely parsed with JSON.parse.
 */
export function sanitizeJsObjectLiteral(src) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (src.startsWith('undefined', i)) {
      const prev = i > 0 ? src[i - 1] : '';
      const next = i + 9 < src.length ? src[i + 9] : '';
      const prevOk = !/[A-Za-z0-9_$]/.test(prev);
      const nextOk = !/[A-Za-z0-9_$]/.test(next);
      if (prevOk && nextOk) {
        out += 'null';
        i += 8;
        continue;
      }
    }

    out += ch;
  }

  return out;
}

export function extractInitialStateFromHtml(html) {
  if (!html || typeof html !== 'string') return null;
  const marker = /window\.__INITIAL_STATE__\s*=\s*/.exec(html);
  if (!marker) return null;

  const openIdx = html.indexOf('{', marker.index + marker[0].length);
  if (openIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let endIdx = -1;

  for (let i = openIdx; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }

  if (endIdx === -1) return null;
  const rawObject = html.slice(openIdx, endIdx + 1);
  const sanitized = sanitizeJsObjectLiteral(rawObject);
  return JSON.parse(sanitized);
}

function parseInteractCount(val) {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const str = String(val).trim();
  const wanMatch = str.match(/^([\d.]+)\s*[万wW]/);
  if (wanMatch) return Math.round(Number(wanMatch[1]) * 10000);
  const num = Number(str.replace(/[^\d.]/g, ''));
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function toHttpsUrl(url) {
  const norm = normalizeMediaUrl(url);
  if (!norm) return '';
  return norm.replace(/^http:\/\//i, 'https://');
}

function findNoteInInitialState(state, noteIdHint = '') {
  if (!state || typeof state !== 'object') return null;

  // Desktop SSR: state.note.noteDetailMap[noteId].note
  const detailMap = state.note?.noteDetailMap;
  if (detailMap && typeof detailMap === 'object') {
    if (noteIdHint && detailMap[noteIdHint]?.note) {
      return detailMap[noteIdHint].note;
    }
    for (const entry of Object.values(detailMap)) {
      if (entry?.note && (entry.note.noteId || entry.note.title || entry.note.video || entry.note.imageList)) {
        return entry.note;
      }
    }
  }

  // Mobile SSR: state.noteData.data.noteData
  if (state.noteData?.data?.noteData) {
    return state.noteData.data.noteData;
  }

  // Alternate shape: state.note.note
  if (state.note?.note && typeof state.note.note === 'object') {
    return state.note.note;
  }

  return null;
}

/**
 * Pure parser for Xiaohongshu note page HTML (`window.__INITIAL_STATE__`).
 */
export function parseXiaohongshuHtml(html, context = {}) {
  if (!html || typeof html !== 'string') return null;

  let state = null;
  try {
    state = extractInitialStateFromHtml(html);
  } catch {
    state = null;
  }

  const note = findNoteInInitialState(state, context.noteId || '');
  if (!note) return null;

  return normalizeXiaohongshuNote(note, context);
}

export function normalizeXiaohongshuNote(note, context = {}) {
  const noteId = String(note.noteId || note.id || context.noteId || 'unknown');
  const rawTitle = (note.title || '').trim();
  const rawDesc = (note.desc || '').trim();
  const title = rawTitle || rawDesc.split('\n')[0] || `小红书笔记_${noteId}`;

  const user = note.user || {};
  const authorName = user.nickname || user.nickName || '小红书作者';
  const authorAvatar = toHttpsUrl(user.avatar || user.images || '');

  const rawImages = Array.isArray(note.imageList) ? note.imageList : [];
  const videoObj = note.video || null;
  const isVideo = note.type === 'video' || Boolean(videoObj?.media?.stream || videoObj?.consumer?.originVideoKey);

  const formats = [];
  const seenUrls = new Set();

  // 1. Video note: originVideoKey (no watermark original) + multi-stream h264/h265
  if (isVideo && videoObj) {
    const originKey =
      videoObj.consumer?.originVideoKey ||
      videoObj.consumer?.origin_video_key ||
      '';
    if (originKey) {
      const originUrl = `${XHS_VIDEO_CDN}/${String(originKey).replace(/^\/+/, '')}`;
      seenUrls.add(originUrl);
      const metaStream =
        videoObj.media?.stream?.h264?.[0] ||
        videoObj.media?.stream?.h265?.[0] ||
        {};
      const w = Number(metaStream.width) || null;
      const h = Number(metaStream.height) || null;
      formats.push({
        id: 'xhs-v-origin',
        kind: 'video',
        label: '原画无水印 MP4',
        quality: formatResolutionLabel(w, h, '原画'),
        badge: '原画直出',
        ext: 'mp4',
        width: w,
        height: h,
        bitrate: Number(metaStream.videoBitrate) || null,
        sizeBytes: null,
        noWatermark: true,
        requiresFfmpeg: false,
        url: originUrl,
      });
    }

    const streamObj = videoObj.media?.stream || {};
    const allStreams = [
      ...(Array.isArray(streamObj.h264) ? streamObj.h264.map((s) => ({ ...s, _codec: 'H.264' })) : []),
      ...(Array.isArray(streamObj.h265) ? streamObj.h265.map((s) => ({ ...s, _codec: 'H.265' })) : []),
    ];

    allStreams.sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0) || (Number(b.videoBitrate) || 0) - (Number(a.videoBitrate) || 0));

    allStreams.forEach((s, idx) => {
      const candidate = toHttpsUrl(s.masterUrl || s.backupUrls?.[0] || '');
      if (!candidate || seenUrls.has(candidate)) return;
      seenUrls.add(candidate);

      const width = Number(s.width) || null;
      const height = Number(s.height) || null;
      const quality = formatResolutionLabel(width, height, s.qualityType || s.streamDesc || `清晰度 ${idx + 1}`);
      formats.push({
        id: `xhs-v-s-${idx}`,
        kind: 'video',
        label: `${quality} 无水印 MP4`,
        quality,
        badge: s._codec || 'MP4',
        ext: 'mp4',
        width,
        height,
        bitrate: Number(s.videoBitrate) || null,
        sizeBytes: Number(s.size) || null,
        noWatermark: true,
        requiresFfmpeg: false,
        url: candidate,
      });
    });

    const bestVideo = formats.find((f) => f.kind === 'video');
    if (bestVideo) {
      formats.push({
        id: 'xhs-extract-mp3',
        kind: 'extract_mp3',
        label: '提取视频完整音轨 (MP3)',
        quality: 'MP3 转码',
        badge: '音频',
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
  }

  // 2. Images & Live Photo dynamic video tracks
  const images = [];
  rawImages.forEach((img, idx) => {
    const infoList = Array.isArray(img.infoList) ? img.infoList : [];
    const dftEntry = infoList.find((e) => e.imageScene === 'WB_DFT') || infoList[infoList.length - 1];
    const picked = toHttpsUrl(
      dftEntry?.url || img.urlDefault || img.urlPre || img.url || ''
    );
    if (picked) {
      const ext = /\.png(\?|$)/i.test(picked)
        ? 'png'
        : /\.jpe?g(\?|$)/i.test(picked)
          ? 'jpg'
          : 'webp';
      images.push({
        index: images.length,
        url: picked,
        width: Number(img.width) || null,
        height: Number(img.height) || null,
        ext,
      });
    }

    // Live Photo (实况图) includes an embedded MP4 stream!
    if (img.livePhoto && img.stream) {
      const liveStream = img.stream.h264?.[0] || img.stream.h265?.[0];
      const liveUrl = toHttpsUrl(liveStream?.masterUrl || liveStream?.backupUrls?.[0] || '');
      if (liveUrl && !seenUrls.has(liveUrl)) {
        seenUrls.add(liveUrl);
        formats.push({
          id: `xhs-live-${idx}`,
          kind: 'video',
          label: `实况图 #${idx + 1} 动态视频 (Live Photo)`,
          quality: '实况 MP4',
          badge: 'Live',
          ext: 'mp4',
          width: Number(liveStream?.width || img.width) || null,
          height: Number(liveStream?.height || img.height) || null,
          bitrate: null,
          sizeBytes: Number(liveStream?.size) || null,
          noWatermark: true,
          requiresFfmpeg: false,
          url: liveUrl,
        });
      }
    }
  });

  if (formats.length === 0 && images.length === 0) {
    return null;
  }

  const cover =
    images[0]?.url ||
    toHttpsUrl(videoObj?.image?.thumbnailUrl || '') ||
    null;

  const rawDur = Number(
    videoObj?.capa?.duration ||
      videoObj?.media?.video?.duration ||
      videoObj?.duration ||
      0
  );
  const durationSec = rawDur > 1000 ? Math.round(rawDur / 1000) : rawDur > 0 ? Math.round(rawDur) : null;

  const interact = note.interactInfo || {};

  return {
    platform: 'xiaohongshu',
    platformLabel: '小红书',
    mediaType: !isVideo && images.length > 0 ? 'images' : 'video',
    id: noteId,
    title,
    author: {
      name: authorName,
      avatar: authorAvatar || null,
    },
    cover,
    durationSec,
    sourceUrl: context.sourceUrl || `https://www.xiaohongshu.com/explore/${noteId}`,
    stats: {
      likes: parseInteractCount(interact.likedCount),
      comments: parseInteractCount(interact.commentCount),
      shares: parseInteractCount(interact.shareCount || interact.collectedCount),
    },
    requestHeaders: {
      'User-Agent': DESKTOP_UA,
      Referer: 'https://www.xiaohongshu.com/',
    },
    formats,
    images: isVideo ? [] : images,
  };
}

export const xiaohongshuExtractor = {
  id: 'xiaohongshu',
  name: '小红书',
  matches(url) {
    try {
      const { hostname } = new URL(url);
      return XHS_HOST_RE.test(hostname);
    } catch {
      return false;
    }
  },

  async extract(url, { cookieStore, preferCookie = false, fetchImpl } = {}) {
    const userCookie = cookieStore ? await cookieStore.getCookieHeader('xiaohongshu') : '';
    const desktopHeaders = {
      'User-Agent': DESKTOP_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: 'https://www.xiaohongshu.com/',
    };
    const mobileHeaders = {
      'User-Agent': MOBILE_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: 'https://www.xiaohongshu.com/',
    };

    // Step 1: Follow short link (xhslink.cn / xhslink.com) using Mobile UA FIRST
    // (Desktop UA triggers Xiaohongshu's /login redirect wall, whereas Mobile UA renders SSR __INITIAL_STATE__ cleanly!)
    let resolvedUrl = url;
    let initialHtml = '';
    try {
      const initHeaders = preferCookie && userCookie ? { ...mobileHeaders, Cookie: userCookie } : mobileHeaders;
      const { response, finalUrl } = await safeFetch(url, {
        headers: initHeaders,
        fetchImpl,
      });
      resolvedUrl = finalUrl || url;
      // If redirected to /login?redirectPath=..., recover the real target URL (preserving xsec_token)
      try {
        const parsedFinal = new URL(resolvedUrl);
        if (parsedFinal.pathname.startsWith('/login') && parsedFinal.searchParams.get('redirectPath')) {
          resolvedUrl = parsedFinal.searchParams.get('redirectPath').replace(/^http:\/\//i, 'https://');
        }
      } catch {
        // Keep resolvedUrl as-is
      }
      const ct = response.headers.get('content-type') || '';
      if (response.ok && ct.includes('text/html')) {
        initialHtml = await response.text();
      } else {
        await response.body?.cancel?.().catch(() => {});
      }
    } catch (err) {
      throw new ExtractorError(`无法访问小红书链接：${err.message}`, {
        code: 'XHS_NETWORK_ERROR',
        platform: 'xiaohongshu',
      });
    }

    const noteId = extractNoteIdFromUrl(resolvedUrl) || extractNoteIdFromUrl(url);

    if (initialHtml) {
      const parsedInit = parseXiaohongshuHtml(initialHtml, {
        noteId,
        sourceUrl: resolvedUrl,
      });
      if (parsedInit) {
        if (preferCookie && userCookie) parsedInit.requestHeaders.Cookie = userCookie;
        return { items: [parsedInit] };
      }
    }

    // Build candidate URLs preserving query string (especially xsec_token & xsec_source!)
    let queryString = '';
    try {
      queryString = new URL(resolvedUrl).search || '';
    } catch {
      queryString = '';
    }

    const candidateUrls = [resolvedUrl];
    if (noteId) {
      const discoveryUrl = `https://www.xiaohongshu.com/discovery/item/${noteId}${queryString}`;
      const exploreUrl = `https://www.xiaohongshu.com/explore/${noteId}${queryString}`;
      if (!candidateUrls.includes(discoveryUrl)) candidateUrls.push(discoveryUrl);
      if (!candidateUrls.includes(exploreUrl)) candidateUrls.push(exploreUrl);
    }

    const attempts = [];
    if (userCookie) {
      attempts.push(
        { headers: { ...desktopHeaders, Cookie: userCookie }, hasCookie: true },
        { headers: { ...mobileHeaders, Cookie: userCookie }, hasCookie: true }
      );
    }
    attempts.push(
      { headers: mobileHeaders, hasCookie: false },
      { headers: desktopHeaders, hasCookie: false }
    );

    let sawLoginWall = /\/login\b|请先登录/.test(resolvedUrl);

    for (const attempt of attempts) {
      for (const targetUrl of candidateUrls) {
        try {
          const { response, finalUrl } = await safeFetch(targetUrl, {
            headers: attempt.headers,
            fetchImpl,
          });
          if (/\/login\b/.test(finalUrl || '')) {
            sawLoginWall = true;
            await response.body?.cancel?.().catch(() => {});
            continue;
          }
          if (!response.ok) {
            await response.body?.cancel?.().catch(() => {});
            continue;
          }
          const html = await response.text();
          if (/扫码登录|登录后查看|安全验证/.test(html) && !html.includes('__INITIAL_STATE__')) {
            sawLoginWall = true;
            continue;
          }
          const parsed = parseXiaohongshuHtml(html, {
            noteId: noteId || extractNoteIdFromUrl(finalUrl),
            sourceUrl: finalUrl || resolvedUrl,
          });
          if (parsed) {
            if (attempt.hasCookie && userCookie) {
              parsed.requestHeaders.Cookie = userCookie;
            }
            return { items: [parsed] };
          }
        } catch {
          // Try next candidate
        }
      }
    }

    throw new ExtractorError(
      sawLoginWall
        ? '小红书页面要求登录后查看（触发了网页登录墙或风控）'
        : '未能从小红书页面解析出视频或图集资源',
      {
        code: 'XHS_EXTRACT_FAILED',
        platform: 'xiaohongshu',
        hint: userCookie
          ? '已携带你导入的小红书 Cookie 仍解析失败，请确认 Cookie（含 web_session）未过期，且分享链接包含完整的 xsec_token 参数。'
          : '请尽量直接从 App 复制完整分享短链（含 xhslink.com），或在右上角「Cookie 设置 → 小红书 Cookie」中导入浏览器登录后的 Cookie 再重试。',
      }
    );
  },
};
