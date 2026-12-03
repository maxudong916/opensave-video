import os from 'node:os';
import { createApp } from './app.js';
import { config } from './config.js';
import { getFfmpegInfo } from './utils/ffmpeg.js';

function getLocalLanIps() {
  const ips = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const addr of entries || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push(addr.address);
      }
    }
  }
  return ips;
}

async function main() {
  const { app, downloadManager } = createApp();
  await downloadManager.init();
  const ffmpeg = await getFfmpegInfo();

  const server = app.listen(config.port, config.host, () => {
    const lanIps = getLocalLanIps();
    console.log('');
    console.log('====================================================');
    console.log('  OpenSave Video · 开源无水印视频保存工具 (Web / PWA)');
    console.log('====================================================');
    console.log(`  本机访问 : http://localhost:${config.port}`);
    for (const ip of lanIps) {
      console.log(`  手机同网 : http://${ip}:${config.port}`);
    }
    console.log(`  FFmpeg   : ${ffmpeg.available ? `已就绪 (${ffmpeg.source})` : '未安装（MP3转码不可用，直链音频正常）'}`);
    console.log(`  下载目录 : ${config.downloadDir}`);
    console.log('====================================================');
    console.log('');
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start OpenSave Video:', err);
  process.exit(1);
});
