/**
 * Shared extractor errors and helpers.
 */
export class ExtractorError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'ExtractorError';
    this.code = options.code || 'EXTRACT_FAILED';
    this.statusCode = options.statusCode || 422;
    this.hint = options.hint || '';
    this.platform = options.platform || null;
  }
}

/**
 * Extract a balanced JSON object literal starting right after a JS assignment marker
 * such as `window._ROUTER_DATA = `.
 */
export function extractJsonObjectAfter(source, markerRegex) {
  const match = markerRegex.exec(source);
  if (!match) return null;

  const startSearch = match.index + match[0].length;
  const openIdx = source.indexOf('{', startSearch);
  if (openIdx === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openIdx; i < source.length; i += 1) {
    const ch = source[i];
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
        const jsonSlice = source.slice(openIdx, i + 1);
        return JSON.parse(jsonSlice);
      }
    }
  }

  return null;
}

export function formatResolutionLabel(width, height, fallback = '默认画质') {
  const shortSide = Math.min(Number(width) || 0, Number(height) || 0);
  const longSide = Math.max(Number(width) || 0, Number(height) || 0);
  if (shortSide >= 2160 || longSide >= 3840) return '4K 超清';
  if (shortSide >= 1440 || longSide >= 2560) return '2K 超清';
  if (shortSide >= 1000 || longSide >= 1800) return '1080P 原画';
  if (shortSide >= 700 || longSide >= 1200) return '720P 高清';
  if (shortSide >= 480 || longSide >= 800) return '540P 标清';
  if (shortSide > 0) return `${shortSide}P`;
  return fallback;
}

export function normalizeMediaUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let result = url.trim();
  if (result.startsWith('//')) {
    result = `https:${result}`;
  }
  return result;
}
