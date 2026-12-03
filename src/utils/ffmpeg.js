import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { config } from '../config.js';

let cachedInfo = null;

function canRunBinary(binPath) {
  try {
    const result = spawnSync(binPath, ['-version'], {
      stdio: 'ignore',
      timeout: 4000,
      windowsHide: true,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

export async function getFfmpegInfo() {
  if (cachedInfo) return cachedInfo;

  if (config.ffmpegPath && fs.existsSync(config.ffmpegPath) && canRunBinary(config.ffmpegPath)) {
    cachedInfo = { available: true, path: config.ffmpegPath, source: 'env' };
    return cachedInfo;
  }

  if (canRunBinary('ffmpeg')) {
    cachedInfo = { available: true, path: 'ffmpeg', source: 'system' };
    return cachedInfo;
  }

  try {
    const mod = await import('ffmpeg-static');
    const staticPath = mod.default || mod;
    if (typeof staticPath === 'string' && fs.existsSync(staticPath) && canRunBinary(staticPath)) {
      cachedInfo = { available: true, path: staticPath, source: 'ffmpeg-static' };
      return cachedInfo;
    }
  } catch {
    // Optional dependency not installed
  }

  cachedInfo = { available: false, path: null, source: null };
  return cachedInfo;
}

export async function convertVideoToMp3(inputPath, outputPath) {
  const info = await getFfmpegInfo();
  if (!info.available || !info.path) {
    throw new Error('当前环境未检测到 FFmpeg，无法将视频转码为 MP3（可安装 ffmpeg 或使用 Docker 部署）');
  }

  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-acodec',
      'libmp3lame',
      '-q:a',
      '2',
      outputPath,
    ];

    const child = spawn(info.path, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) {
        stderr = stderr.slice(-4000);
      }
    });

    child.on('error', (err) => {
      reject(new Error(`FFmpeg 启动失败: ${err.message}`));
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve(outputPath);
      } else {
        reject(new Error(`FFmpeg 转码失败 (exit ${code}): ${stderr.slice(-300)}`));
      }
    });
  });
}
