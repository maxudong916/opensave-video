import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractAwemeIdFromUrl,
  parseDouyinHtml,
  toNoWatermarkUrl,
} from '../src/extractors/douyin.js';

test('toNoWatermarkUrl replaces /playwm/ with /play/', () => {
  const wm = 'https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v0200fg1&ratio=1080p&watermark=1';
  const clean = toNoWatermarkUrl(wm);
  assert.equal(clean, 'https://aweme.snssdk.com/aweme/v1/play/?video_id=v0200fg1&ratio=1080p&watermark=0');
});

test('extractAwemeIdFromUrl parses video, note, share, and modal_id formats', () => {
  assert.equal(extractAwemeIdFromUrl('https://www.douyin.com/video/7345678901234567890'), '7345678901234567890');
  assert.equal(extractAwemeIdFromUrl('https://www.iesdouyin.com/share/video/7345678901234567890/'), '7345678901234567890');
  assert.equal(extractAwemeIdFromUrl('https://www.douyin.com/note/7345678901234567891'), '7345678901234567891');
  assert.equal(
    extractAwemeIdFromUrl('https://www.douyin.com/jingxuan?modal_id=7345678901234567892'),
    '7345678901234567892'
  );
});

test('parseDouyinHtml extracts multi-bitrate watermark-free video and BGM from _ROUTER_DATA', () => {
  const routerData = {
    loaderData: {
      'video_(id)/page': {
        videoInfoRes: {
          item_list: [
            {
              aweme_id: '7345678901234567890',
              desc: '测试视频标题 </script> 含特殊字符',
              author: {
                nickname: '测试创作者',
                avatar_thumb: { url_list: ['https://p3-pc.douyinpic.com/avatar.jpeg'] },
              },
              statistics: { digg_count: 15200, comment_count: 340, share_count: 89 },
              video: {
                duration: 24600,
                cover: { url_list: ['https://p3-pc.douyinpic.com/cover.jpeg'] },
                play_addr: {
                  width: 1080,
                  height: 1920,
                  data_size: 4200000,
                  url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=abc1080'],
                },
                bit_rate: [
                  {
                    gear_name: 'normal_720_0',
                    bit_rate: 1200000,
                    is_h265: 0,
                    play_addr: {
                      width: 720,
                      height: 1280,
                      data_size: 2100000,
                      url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=abc720'],
                    },
                  },
                  {
                    gear_name: 'normal_1080_0',
                    bit_rate: 2500000,
                    is_h265: 1,
                    play_addr: {
                      width: 1080,
                      height: 1920,
                      data_size: 4200000,
                      url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=abc1080'],
                    },
                  },
                ],
              },
              music: {
                title: '夏日海风',
                play_url: { url_list: ['https://sf3-cdn-tos.douyinstatic.com/audio.mp3'] },
              },
            },
          ],
        },
      },
    },
  };

  const html = `<!doctype html><html><script>window._ROUTER_DATA = ${JSON.stringify(routerData)};window.__OTHER=1;</script></html>`;
  const parsed = parseDouyinHtml(html, { sourceUrl: 'https://v.douyin.com/demo/' });

  assert.ok(parsed);
  assert.equal(parsed.platform, 'douyin');
  assert.equal(parsed.mediaType, 'video');
  assert.equal(parsed.title, '测试视频标题 </script> 含特殊字符');
  assert.equal(parsed.durationSec, 25);
  assert.equal(parsed.author.name, '测试创作者');

  const videoFormats = parsed.formats.filter((f) => f.kind === 'video');
  assert.equal(videoFormats.length, 2);
  assert.equal(videoFormats[0].quality, '1080P 原画');
  assert.ok(videoFormats[0].url.includes('/play/'));
  assert.ok(!videoFormats[0].url.includes('/playwm/'));

  const bgm = parsed.formats.find((f) => f.kind === 'audio');
  assert.ok(bgm);
  assert.equal(bgm.ext, 'mp3');
  assert.equal(bgm.requiresFfmpeg, false);

  const extractMp3 = parsed.formats.find((f) => f.kind === 'extract_mp3');
  assert.ok(extractMp3);
  assert.equal(extractMp3.requiresFfmpeg, true);
});

test('parseDouyinHtml extracts Douyin image slides carousel and BGM', () => {
  const routerData = {
    loaderData: {
      'note_(id)/page': {
        videoInfoRes: {
          item_list: [
            {
              aweme_id: '7345678909999999999',
              desc: '春日摄影图集',
              author: { nickname: '摄影师小王' },
              images: [
                {
                  width: 1080,
                  height: 1440,
                  url_list: ['https://p3-pc.douyinpic.com/slide1.webp', 'https://p3-pc.douyinpic.com/slide1.jpeg'],
                },
                {
                  width: 1080,
                  height: 1440,
                  url_list: ['https://p3-pc.douyinpic.com/slide2.png'],
                },
              ],
              music: {
                title: '轻音乐',
                play_url: { url_list: ['https://sf3-cdn-tos.douyinstatic.com/bgm.m4a'] },
              },
            },
          ],
        },
      },
    },
  };

  const html = `<script>window._ROUTER_DATA = ${JSON.stringify(routerData)}</script>`;
  const parsed = parseDouyinHtml(html);

  assert.ok(parsed);
  assert.equal(parsed.mediaType, 'images');
  assert.equal(parsed.images.length, 2);
  assert.equal(parsed.images[0].ext, 'jpg');
  assert.equal(parsed.images[1].ext, 'png');
  assert.equal(parsed.formats.length, 1);
  assert.equal(parsed.formats[0].ext, 'm4a');
});

test('parseDouyinHtml expands 1080p/720p/540p ratio variants when bit_rate is absent', () => {
  const routerData = {
    loaderData: {
      'video_(id)/page': {
        videoInfoRes: {
          item_list: [
            {
              aweme_id: '7712006935700049178',
              desc: '长视频测试',
              author: { nickname: '作者A' },
              video: {
                duration: 2405000,
                width: 1080,
                height: 1920,
                play_addr: {
                  url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?video_id=v0300fg1&ratio=720p&line=0'],
                },
              },
            },
          ],
        },
      },
    },
  };

  const html = `<script>window._ROUTER_DATA = ${JSON.stringify(routerData)}</script>`;
  const parsed = parseDouyinHtml(html);

  assert.ok(parsed);
  const videos = parsed.formats.filter((f) => f.kind === 'video');
  assert.equal(videos.length, 3);
  assert.ok(videos[0].url.includes('/play/') && videos[0].url.includes('ratio=1080p'));
  assert.ok(videos[1].url.includes('/play/') && videos[1].url.includes('ratio=720p'));
  assert.ok(videos[2].url.includes('/play/') && videos[2].url.includes('ratio=540p'));
});
