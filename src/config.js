import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolvePath(envValue, fallbackRelative) {
  if (!envValue) {
    return path.resolve(ROOT_DIR, fallbackRelative);
  }
  return path.isAbsolute(envValue) ? envValue : path.resolve(ROOT_DIR, envValue);
}

export const config = {
  rootDir: ROOT_DIR,
  publicDir: path.resolve(ROOT_DIR, 'public'),
  dataDir: resolvePath(process.env.DATA_DIR, 'data'),
  downloadDir: resolvePath(process.env.DOWNLOAD_DIR, 'downloads'),
  host: process.env.HOST || '0.0.0.0',
  port: Number.parseInt(process.env.PORT || '3000', 10) || 3000,
  requestTimeoutMs: Number.parseInt(process.env.REQUEST_TIMEOUT_MS || '20000', 10) || 20000,
  maxHistoryItems: Number.parseInt(process.env.MAX_HISTORY_ITEMS || '200', 10) || 200,
  ffmpegPath: process.env.FFMPEG_PATH || '',
  parseCacheTtlMs: 30 * 60 * 1000, // 30 minutes
};

export const ALLOWED_IMAGE_HOST_SUFFIXES = [
  'douyin.com',
  'iesdouyin.com',
  'douyinpic.com',
  'douyincdn.com',
  'douyinstatic.com',
  'byteimg.com',
  'bytedance.com',
  'bytetos.com',
  'pstatp.com',
  'snssdk.com',
  'zjcdn.com',
  'volccdn.com',
  'qpic.cn',
  'qlogo.cn',
  'gtimg.cn',
  'qq.com',
  'xhscdn.com',
  'xiaohongshu.com',
];
