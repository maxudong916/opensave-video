import { ExtractorError } from './base.js';

const CHANNELS_HOST_RE = /(^|\.)(channels\.weixin\.qq\.com|finder\.video\.qq\.com)$/i;

export const wechatChannelsNoticeExtractor = {
  id: 'wechat_channels',
  name: '微信视频号（说明）',
  matches(url) {
    try {
      const { hostname } = new URL(url);
      return CHANNELS_HOST_RE.test(hostname);
    } catch {
      return false;
    }
  },

  async extract() {
    throw new ExtractorError('微信视频号暂不支持纯链接解析', {
      code: 'WECHAT_CHANNELS_UNSUPPORTED',
      statusCode: 400,
      platform: 'wechat_channels',
      hint: '微信视频号不提供公开网页直链且传输流经过客户端专有加密，无法在纯 Web/PWA 中仅凭链接下载。当前已支持「抖音无水印视频/图集」与「微信公众号文章视频（mp.weixin.qq.com）」，更多说明请点击右上角「帮助」。',
    });
  },
};
