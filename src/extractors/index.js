import { ExtractorError } from './base.js';
import { douyinExtractor } from './douyin.js';
import { xiaohongshuExtractor } from './xiaohongshu.js';
import { wechatMpExtractor } from './wechatMp.js';
import { wechatChannelsNoticeExtractor } from './wechatChannels.js';
import { extractUrlFromText } from '../services/urlExtractor.js';

export class ExtractorRegistry {
  constructor(extractors = []) {
    this.extractors = [...extractors];
  }

  register(extractor) {
    this.extractors.push(extractor);
  }

  listSupported() {
    return this.extractors
      .filter((e) => e.id !== 'wechat_channels')
      .map((e) => ({ id: e.id, name: e.name }));
  }

  findExtractor(url) {
    return this.extractors.find((ext) => ext.matches(url)) || null;
  }

  async parseInput(rawInput, options = {}) {
    const { url, rawText, extractedFromText } = extractUrlFromText(rawInput);

    if (!url) {
      if (/视频号|微信小视频/.test(rawText)) {
        throw new ExtractorError('未检测到有效网址，且微信视频号不支持纯链接下载', {
          code: 'WECHAT_CHANNELS_UNSUPPORTED',
          statusCode: 400,
          hint: '请粘贴抖音分享口令/链接（v.douyin.com / douyin.com）或微信公众号文章链接（mp.weixin.qq.com）。',
        });
      }
      throw new ExtractorError('未在输入内容中识别到有效链接', {
        code: 'NO_URL_FOUND',
        statusCode: 400,
        hint: '请直接粘贴包含链接的抖音分享文案，或微信公众号文章网址。',
      });
    }

    const extractor = this.findExtractor(url);
    if (!extractor) {
      throw new ExtractorError('暂不支持该网站链接', {
        code: 'UNSUPPORTED_PLATFORM',
        statusCode: 400,
        hint: '当前版本专注于国内平台：抖音（视频/图文/原声）、小红书（视频/图集/实况图）与微信公众号文章视频（mp.weixin.qq.com）。欢迎通过插件架构扩展更多站点！',
      });
    }

    const result = await extractor.extract(url, options);
    return {
      inputUrl: url,
      extractedFromText,
      platform: extractor.id,
      items: result.items,
    };
  }
}

export function createDefaultRegistry() {
  return new ExtractorRegistry([
    douyinExtractor,
    xiaohongshuExtractor,
    wechatMpExtractor,
    wechatChannelsNoticeExtractor,
  ]);
}
