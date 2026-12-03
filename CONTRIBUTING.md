# 贡献指南 (Contributing to OpenSave Video)

欢迎你为 **OpenSave Video** 提交代码、修复解析规则或扩展新的平台插件！

## 架构概览

本项目采用**插件化解析器（Extractor Plugin）架构**，所有平台解析器位于 `src/extractors/` 目录：

```text
src/
├── extractors/
│   ├── index.js          # ExtractorRegistry 注册中心
│   ├── base.js           # 公共数据结构与错误类型
│   ├── douyin.js         # 抖音解析器（视频 / 图集 / 原声）
│   └── wechatMp.js       # 微信公众号文章视频解析器
├── services/
│   ├── urlExtractor.js   # 分享口令中的链接自动提取
│   ├── cookieStore.js    # 本地 Cookie 管理（Netscape / JSON / Header）
│   └── downloadManager.js # 令牌校验、流式下载、FFmpeg 转码与历史记录
└── routes/
    └── api.js            # REST API 与防 SSRF 图片代理
```

## 如何新增一个平台解析器？

1. 在 `src/extractors/` 下新建模块（例如 `bilibili.js`），导出包含 `id`、`name`、`matches(url)`、`extract(url, ctx)` 的对象：

```js
export const myExtractor = {
  id: 'example',
  name: '示例平台',
  matches(url) {
    return /(^|\.)example\.com$/i.test(new URL(url).hostname);
  },
  async extract(url, { cookieStore, fetchImpl }) {
    return {
      items: [
        {
          platform: 'example',
          platformLabel: '示例平台',
          mediaType: 'video',
          id: '12345',
          title: '视频标题',
          author: { name: '作者', avatar: null },
          cover: 'https://...',
          durationSec: 60,
          sourceUrl: url,
          stats: {},
          requestHeaders: { 'User-Agent': '...' },
          formats: [
            {
              id: 'ex-1080p',
              kind: 'video',
              label: '1080P 无水印 MP4',
              quality: '1080P',
              ext: 'mp4',
              width: 1920,
              height: 1080,
              noWatermark: true,
              requiresFfmpeg: false,
              url: 'https://...',
            },
          ],
          images: [],
        },
      ],
    };
  },
};
```

2. 在 `src/extractors/index.js` 的 `createDefaultRegistry()` 中注册该解析器。
3. 如封面图需要走 `/api/proxy/image` 代理防盗链，请在 `src/config.js` 的 `ALLOWED_IMAGE_HOST_SUFFIXES` 中添加该平台的公开图片 CDN 域名后缀。
4. 在 `test/` 中补充对应离线 HTML/JSON 单元测试，确保运行 `npm test` 全部通过。

## 本地开发与测试

```bash
npm install
npm run dev
npm test
npm run lint:check
```

## 合规准则

- 仅解析公开可访问的网页与分享链接。
- 不接受绕过付费墙、私密账号鉴权、DRM 加密或人机验证（CAPTCHA）的代码贡献。
