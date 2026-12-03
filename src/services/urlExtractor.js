const URL_REGEX = /https?:\/\/[^\s<>"'`\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)}\]>'"，。！？；：、】）》」』]+$/;

/**
 * Extract the best candidate URL from messy share copy text
 * (e.g. Douyin share snippets or WeChat article messages).
 */
export function extractUrlFromText(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') {
    return { url: null, rawText: '' };
  }

  const trimmed = rawInput.trim();
  const matches = trimmed.match(URL_REGEX);
  if (!matches || matches.length === 0) {
    // Also handle domain without scheme like "v.douyin.com/xxxxx/"
    const bareMatch = trimmed.match(
      /\b((?:v\.douyin\.com|(?:www\.|m\.)?(?:douyin|iesdouyin)\.com|xhslink\.(?:com|cn)|(?:www\.)?xiaohongshu\.com|mp\.weixin\.qq\.com|channels\.weixin\.qq\.com)\/[^\s<>"'`\u4e00-\u9fa5]+)/i
    );
    if (bareMatch) {
      const cleaned = `https://${bareMatch[1].replace(TRAILING_PUNCTUATION, '')}`;
      return { url: cleaned, rawText: trimmed, extractedFromText: cleaned !== trimmed };
    }
    return { url: null, rawText: trimmed, extractedFromText: false };
  }

  const cleanedUrls = matches
    .map((m) => m.replace(TRAILING_PUNCTUATION, ''))
    .filter((u) => {
      try {
        new URL(u);
        return true;
      } catch {
        return false;
      }
    });

  if (cleanedUrls.length === 0) {
    return { url: null, rawText: trimmed, extractedFromText: false };
  }

  // Prefer known supported domains when multiple URLs appear in share text
  const preferred = cleanedUrls.find((u) =>
    /(douyin\.com|iesdouyin\.com|xiaohongshu\.com|xhslink\.(?:com|cn)|mp\.weixin\.qq\.com|channels\.weixin\.qq\.com|finder\.video\.qq\.com)/i.test(u)
  );

  const selected = preferred || cleanedUrls[0];
  return {
    url: selected,
    allUrls: cleanedUrls,
    rawText: trimmed,
    extractedFromText: selected !== trimmed,
  };
}
