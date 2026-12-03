import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractInitialStateFromHtml,
  extractNoteIdFromUrl,
  parseXiaohongshuHtml,
  sanitizeJsObjectLiteral,
} from '../src/extractors/xiaohongshu.js';

test('extractNoteIdFromUrl parses explore, discovery/item, and profile note URLs', () => {
  assert.equal(
    extractNoteIdFromUrl('https://www.xiaohongshu.com/explore/66a1b2c3d4e5f60718293a4b?xsec_token=abc'),
    '66a1b2c3d4e5f60718293a4b'
  );
  assert.equal(
    extractNoteIdFromUrl('https://www.xiaohongshu.com/discovery/item/66a1b2c3d4e5f60718293a4b?xsec_source=app_share'),
    '66a1b2c3d4e5f60718293a4b'
  );
  assert.equal(
    extractNoteIdFromUrl('https://www.xiaohongshu.com/user/profile/5f1234/66a1b2c3d4e5f60718293a4b'),
    '66a1b2c3d4e5f60718293a4b'
  );
});

test('sanitizeJsObjectLiteral replaces unquoted undefined without touching strings', () => {
  const raw = '{"a":undefined,"b":"hello undefined world","c":[1,undefined,3]}';
  const parsed = JSON.parse(sanitizeJsObjectLiteral(raw));
  assert.deepEqual(parsed, { a: null, b: 'hello undefined world', c: [1, null, 3] });
});

test('parseXiaohongshuHtml extracts watermark-free originVideoKey and streams from desktop __INITIAL_STATE__', () => {
  const noteId = '66a1b2c3d4e5f60718293a4b';
  const html = `
    <html><script>window.__INITIAL_STATE__={
      "note": {
        "noteDetailMap": {
          "${noteId}": {
            "note": {
              "noteId": "${noteId}",
              "type": "video",
              "title": "小红书无水印视频测试",
              "desc": "完整描述内容",
              "extra": undefined,
              "user": {
                "nickname": "小红书博主",
                "avatar": "http://sns-avatar-qc.xhscdn.com/avatar.jpg"
              },
              "interactInfo": {
                "likedCount": "2.3万",
                "commentCount": "456",
                "collectedCount": "1200"
              },
              "imageList": [
                { "urlDefault": "http://sns-webpic-qc.xhscdn.com/cover.webp", "width": 1080, "height": 1920 }
              ],
              "video": {
                "capa": { "duration": 38 },
                "consumer": { "originVideoKey": "spectrum/origin_demo_1080p.mp4" },
                "media": {
                  "stream": {
                    "h264": [
                      {
                        "width": 720,
                        "height": 1280,
                        "size": 5200000,
                        "videoBitrate": 1100000,
                        "masterUrl": "http://sns-video-bd.xhscdn.com/stream_720.mp4"
                      }
                    ],
                    "h265": [
                      {
                        "width": 1080,
                        "height": 1920,
                        "size": 9800000,
                        "videoBitrate": 2400000,
                        "masterUrl": "https://sns-video-bd.xhscdn.com/stream_1080.mp4"
                      }
                    ]
                  }
                }
              }
            }
          }
        }
      }
    }</script></html>
  `;

  assert.ok(extractInitialStateFromHtml(html));
  const parsed = parseXiaohongshuHtml(html, { noteId, sourceUrl: 'http://xhslink.com/a/demo' });

  assert.ok(parsed);
  assert.equal(parsed.platform, 'xiaohongshu');
  assert.equal(parsed.mediaType, 'video');
  assert.equal(parsed.title, '小红书无水印视频测试');
  assert.equal(parsed.author.name, '小红书博主');
  assert.equal(parsed.author.avatar, 'https://sns-avatar-qc.xhscdn.com/avatar.jpg');
  assert.equal(parsed.durationSec, 38);
  assert.equal(parsed.stats.likes, 23000);
  assert.equal(parsed.cover, 'https://sns-webpic-qc.xhscdn.com/cover.webp');

  const videos = parsed.formats.filter((f) => f.kind === 'video');
  assert.equal(videos.length, 3);
  assert.equal(videos[0].url, 'https://sns-video-bd.xhscdn.com/spectrum/origin_demo_1080p.mp4');
  assert.equal(videos[1].url, 'https://sns-video-bd.xhscdn.com/stream_1080.mp4');
  assert.equal(videos[2].url, 'https://sns-video-bd.xhscdn.com/stream_720.mp4');
  assert.ok(parsed.formats.some((f) => f.kind === 'extract_mp3'));
});

test('parseXiaohongshuHtml extracts image carousel and Live Photo MP4 tracks from mobile noteData', () => {
  const html = `
    <script>window.__INITIAL_STATE__={
      "noteData": {
        "data": {
          "noteData": {
            "noteId": "66b999999999999999999999",
            "type": "normal",
            "title": "实况图集测试",
            "user": { "nickName": "胶片日记" },
            "imageList": [
              {
                "width": 1080,
                "height": 1440,
                "livePhoto": true,
                "infoList": [
                  { "imageScene": "WB_PRV", "url": "http://sns-webpic-qc.xhscdn.com/p1_small.webp" },
                  { "imageScene": "WB_DFT", "url": "http://sns-webpic-qc.xhscdn.com/p1_full.jpg" }
                ],
                "stream": {
                  "h264": [{ "masterUrl": "http://sns-video-bd.xhscdn.com/live1.mp4", "width": 1080, "height": 1440 }]
                }
              },
              {
                "width": 1080,
                "height": 1440,
                "livePhoto": false,
                "urlDefault": "https://sns-webpic-qc.xhscdn.com/p2_full.png"
              }
            ]
          }
        }
      }
    }</script>
  `;

  const parsed = parseXiaohongshuHtml(html);
  assert.ok(parsed);
  assert.equal(parsed.mediaType, 'images');
  assert.equal(parsed.images.length, 2);
  assert.equal(parsed.images[0].url, 'https://sns-webpic-qc.xhscdn.com/p1_full.jpg');
  assert.equal(parsed.images[1].ext, 'png');
  assert.equal(parsed.formats.length, 1);
  assert.equal(parsed.formats[0].badge, 'Live');
  assert.equal(parsed.formats[0].url, 'https://sns-video-bd.xhscdn.com/live1.mp4');
});
