# OpenSave Video

> 开源、无广告、仿 SaveVideo 移动端交互体验的视频保存工具（**Android 纯本地 APK + Web/PWA + Docker**），专注于国内平台公开链接的无水印保存。

🌐 **项目下载主页**：https://maxudong916.github.io/opensave-video/  
📦 **Android APK 发布页**：https://github.com/maxudong916/opensave-video/releases/latest  
[English Documentation](./README.en.md) · [贡献指南](./CONTRIBUTING.md) · [MIT License](./LICENSE)

---

## 核心特性

- **双形态覆盖全设备**：
  - **Android 原生 APK（`android/`）**：纯手机端本地解析与 6 线程分片加速下载，**零服务器依赖**，自动存入系统相册（`Movies/OpenSave` / `Pictures/OpenSave` / `Music/OpenSave`），支持在抖音 / 小红书直接点「分享 → OpenSave」直达！
  - **Web / PWA（`src/` + `public/`）**：仿 SaveVideo 清爽界面，支持 iPhone Safari「添加到主屏幕」与电脑浏览器使用，支持 Docker 一键自部署。
- **智能口令提取**：直接粘贴整段抖音分享文案（例如 `6.48 复制打开抖音... https://v.douyin.com/xxx/`），自动清洗并提取目标网址。
- **抖音全面支持**：
  - 高清无水印视频（自动提取多清晰度 `bit_rate` 列表，去除 `/playwm/` 水印）
  - 抖音图文 / 幻灯片（图集）高清原图单张与一键全部保存
  - 抖音原声 / 背景音乐直链下载（无需 FFmpeg）+ 视频完整音轨 MP3 提取
- **微信公众号文章视频支持**：
  - 支持 `mp.weixin.qq.com/s/...` 文章链接
  - 自动识别一篇文章内嵌的**单个或多个**原生视频（`videoPageInfos` + `get_mp_video_play_url` 双策略）
  - 支持多清晰度切换、MP3 音频提取及防盗链封面代理预览
- **可选 Cookie 管理**：支持粘贴浏览器 `Cookie:` 请求头、JSON 数组或标准 Netscape `cookies.txt`，轻松应对平台临时风控；Cookie 仅存储在你的本地实例中，不向任何第三方上传。
- **内置下载管理与播放器**：实时进度条、文件分类筛选（视频/音频/图集）、HTML5 内置播放器（支持断点拖拽进度）、一键保存到手机/电脑。
- **安全与隐私优先**：全链路 SSRF 防护、基于会话令牌（Token）的防盗链代理、零遥测数据收集。

---

## 平台支持矩阵（含微信视频号调研说明）

| 平台 | 支持状态 | 说明 |
| --- | :---: | --- |
| **抖音短视频 / 网页视频** | ✅ 支持 | 支持 `v.douyin.com` 短链、`douyin.com/video/...`、`modal_id`、分享口令，自动申请访客 `ttwid` 去除水印并展开多清晰度 |
| **抖音图文 / 幻灯片** | ✅ 支持 | 自动识别图集并支持逐张或批量保存高清原图 + 原声音乐 |
| **小红书视频 / 图集 / 实况图** | ✅ 支持 | 支持 `xhslink.com` 短链与笔记页链接，提取 `originVideoKey` 原画无水印视频、高清图集及 Live Photo 动态视频 |
| **微信公众号文章视频** | ✅ 支持 | 支持 `mp.weixin.qq.com/s/...` 公开文章内嵌的原生视频（支持单篇多视频） |
| **微信视频号 (Channels)** | ⚠️ 不支持纯链接模式 | 见下方技术说明 |

### 为什么「微信视频号」暂不支持在 Web/PWA 中纯粘贴链接下载？

经过技术调研，微信视频号与抖音、公众号文章在架构上存在本质差异：
1. **无公开网页链接**：视频号分享仅限微信生态内部卡片，不提供可供外部浏览器或服务器直接访问的公开 URL；
2. **传输流专有加密**：视频号媒体流采用客户端自定义分片加密，播放时由微信内置内核的 WASM 解密器实时解密。

因此，开源社区中的视频号下载方案（如 `wx_channels_download`、`res-downloader`）均需要**在电脑端安装本地 HTTPS 根证书并进行中间人（MITM）代理抓包**来嗅探 PC 微信客户端流量。为了保证本项目的**零入侵、跨手机平台与安全性**，OpenSave 坚持纯公开链接解析路线，并在界面中提供清晰提示。

---

## 快速开始

### 方式一：本地 Node.js 运行（推荐开发与家用）

环境要求：**Node.js >= 20**（可选安装 `ffmpeg` 以开启视频转 MP3 功能；抖音原声直链无需 FFmpeg）。

```bash
# 1. 进入项目目录并安装依赖
npm install

# 2. 启动服务
npm start
```

启动后终端会打印本机与局域网访问地址：
- 电脑浏览器访问：`http://localhost:3000`
- **手机同 Wi-Fi 访问**：打开终端输出的 `http://192.168.x.x:3000`，在浏览器菜单点击 **「添加到主屏幕」** 即可像原生 App 一样使用！

> **关于 FFmpeg**：如果你希望将 MP4 视频完整音轨提取为 MP3，请安装系统 `ffmpeg`（Windows 可运行 `winget install Gyan.FFmpeg`，macOS 运行 `brew install ffmpeg`），或直接使用下方 Docker 方式（已内置 FFmpeg）。

### 方式二：Docker 一键部署（自带 FFmpeg）

```bash
docker compose up -d
```

服务默认监听 `3000` 端口，下载记录与媒体文件分别持久化到宿主机的 `./data` 与 `./downloads` 目录。

---

## Cookie 导入指南（可选）

大多数公开视频无需 Cookie 即可直接解析。如果遇到抖音风控或公众号临时验证提示：

1. 在电脑浏览器登录对应平台（`douyin.com` 或在微信/浏览器打开公众号）；
2. 通过浏览器扩展（如 *Get cookies.txt LOCALLY* / *Cookie-Editor*）导出 `cookies.txt` 或 JSON，或在 F12 Network 面板复制 `Cookie` 请求头；
3. 点击 OpenSave 右上角 **钥匙图标（Cookie 设置）**，选择对应平台并粘贴保存即可。

> **隐私提示**：Cookie 仅保存在部署设备的 `data/cookies.json` 中（已加入 `.gitignore`），界面不会明文回显敏感值。

---

## 运行测试

```bash
npm test
npm run lint:check
```

---

## 免责声明与开源协议

- 本项目基于 [MIT License](./LICENSE) 开源。
- OpenSave 仅解析**公开可访问**的网页与分享链接，不提供任何绕过私密账号权限、付费墙、DRM 加密或人机验证的功能。
- 请仅将本项目用于**个人离线备份、技术学习及已获创作者授权**的内容保存，严格遵守所在国家/地区法律法规与源平台服务条款，尊重原创作者版权。
