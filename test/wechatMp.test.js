import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseWechatMpHtml,
  parseWechatVideoPlayerJson,
} from '../src/extractors/wechatMp.js';

test('parseWechatMpHtml extracts multiple videos and resolutions from videoPageInfos', () => {
  const html = `
    <html>
      <head><meta property="og:title" content="开源工具实战分享" /></head>
      <body>
        <script>
          var msg_title = '开源工具实战分享';
          var nickname = htmlDecode("技术观察站");
          var msg_cdn_url = "https://mmbiz.qpic.cn/cover_main.jpg";
          var biz = "MzA1MjM0NTY3OA==";
          var mid = "2650123456";
          var idx = "1";
          var videoPageInfos = [
            {
              video_id: 'wxv_3979298133925838854',
              cover_url: 'https://mmbiz.qpic.cn/v1_cover.jpg',
              mp_video_trans_info: [
                {
                  duration_ms: 125000,
                  filesize: 8400000,
                  format_id: 10003,
                  height: 720,
                  width: 1280,
                  url: 'https://mpvideo.qpic.cn/v1_720.mp4?dis_k=aaa\\x26amp;dis_t=123'
                },
                {
                  duration_ms: 125000,
                  filesize: 19200000,
                  format_id: 10002,
                  height: 1080,
                  width: 1920,
                  url: 'https://mpvideo.qpic.cn/v1_1080.mp4?dis_k=bbb\\x26dis_t=456'
                }
              ]
            },
            {
              video_id: 'wxv_3979298133925839999',
              cover_url: 'https://mmbiz.qpic.cn/v2_cover.jpg',
              mp_video_trans_info: [
                {
                  duration_ms: 42000,
                  filesize: 3100000,
                  format_id: 10002,
                  height: 720,
                  width: 1280,
                  url: 'https://mpvideo.qpic.cn/v2_720.mp4?dis_k=ccc'
                }
              ]
            }
          ];
        </script>
      </body>
    </html>
  `;

  const { meta, items, missingVids } = parseWechatMpHtml(html, {
    sourceUrl: 'https://mp.weixin.qq.com/s/demo',
  });

  assert.equal(meta.author, '技术观察站');
  assert.equal(items.length, 2);
  assert.equal(missingVids.length, 0);

  // First video should sort 1080P ahead of 720P and decode \x26 cleanly
  const v1 = items[0];
  assert.equal(v1.platform, 'wechat_mp');
  assert.equal(v1.durationSec, 125);
  assert.equal(v1.formats[0].quality, '1080P 原画');
  assert.equal(v1.formats[0].url, 'https://mpvideo.qpic.cn/v1_1080.mp4?dis_k=bbb&dis_t=456');
  assert.equal(v1.formats[1].url, 'https://mpvideo.qpic.cn/v1_720.mp4?dis_k=aaa&dis_t=123');
  assert.equal(v1.formats[2].kind, 'extract_mp3');
});

test('parseWechatVideoPlayerJson parses get_mp_video_play_url JSON response', () => {
  const json = {
    title: '视频演示片段',
    cover_url: 'https://mmbiz.qpic.cn/demo_cover.jpg',
    url_info: [
      {
        format_id: 10002,
        width: 1920,
        height: 1080,
        filesize: 12000000,
        duration_ms: 60000,
        video_quality_wording: '超清',
        url: 'https://mpvideo.qpic.cn/demo_1080.mp4?auth_key=xyz',
      },
    ],
  };

  const item = parseWechatVideoPlayerJson(
    json,
    'wxv_123456789012345',
    { author: '官方号' },
    'https://mp.weixin.qq.com/s/test'
  );

  assert.ok(item);
  assert.equal(item.title, '视频演示片段');
  assert.equal(item.formats[0].label, '超清 MP4');
  assert.equal(item.formats[1].kind, 'extract_mp3');
});
