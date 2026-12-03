# OpenSave Video

> An open-source, ad-free, mobile-first video saver (**Native Android APK + Web/PWA + Docker**) inspired by SaveVideo's clean UX — built for saving public, watermark-free media from Douyin, Xiaohongshu (RedNote), and WeChat Official Account articles.

🌐 **Download Page**: https://maxudong916.github.io/opensave-video/  
📦 **Android APK Releases**: https://github.com/maxudong916/opensave-video/releases/latest  
[中文文档](./README.md) · [Contributing](./CONTRIBUTING.md) · [MIT License](./LICENSE)

---

## Features

- **Clean Mobile-First PWA UI**: Mirrors SaveVideo's uncluttered paste-and-download workflow with zero ads and zero paywalls. Installable to Android/iOS Home Screen with Android Web Share Target support.
- **Smart Share-Text URL Extraction**: Paste full Douyin share text directly — URLs are extracted and cleaned automatically.
- **Douyin Support**:
  - Multi-quality watermark-free MP4 videos (`bit_rate` parsing + `/playwm/` removal)
  - Image/Slides carousels (single or batch save)
  - Direct original audio / BGM download (no FFmpeg required) + full MP3 audio extraction via FFmpeg
- **WeChat Official Account Article Videos (`mp.weixin.qq.com`)**:
  - Detects single or multiple embedded native videos (`videoPageInfos` + `get_mp_video_play_url` fallback)
  - Multi-resolution selection, MP3 extraction, and hotlink-safe cover proxying
- **Optional Cookie Manager**: Paste Netscape `cookies.txt`, JSON cookie arrays, or raw HTTP `Cookie` headers to handle anti-bot checks. Stored locally in `data/cookies.json`.
- **Built-in Download Manager & Player**: Real-time progress, media filtering (video/audio/images), Range-enabled HTML5 preview player, and one-tap device download.
- **Security First**: SSRF validation on every redirect hop, session-token-gated media/image proxy, and zero telemetry.

---

## Note on WeChat Channels (微信视频号)

Unlike Douyin and WeChat Official Account articles (`mp.weixin.qq.com`), **WeChat Channels** does not expose public web share URLs and encrypts video streams client-side (decrypted via WeChat's embedded WASM player). Pure link-based web tools cannot parse WeChat Channels without installing a local desktop HTTPS MITM proxy and root CA certificate. OpenSave intentionally remains a safe, non-invasive public-link tool.

---

## Quick Start

### Local (Node.js >= 20)

```bash
npm install
npm start
```

Open `http://localhost:3000` on your computer, or open the LAN URL printed in the console (`http://192.168.x.x:3000`) on your phone over the same Wi-Fi and tap **Add to Home Screen**.

### Docker (includes FFmpeg out of the box)

```bash
docker compose up -d
```

---

## Testing

```bash
npm test
npm run lint:check
```

---

## Legal & Disclaimer

Released under the [MIT License](./LICENSE). OpenSave only parses publicly accessible share pages and does not bypass private accounts, paywalls, DRM, or CAPTCHAs. Use responsibly for personal archiving, study, or authorized content only, and respect creators' copyrights.
