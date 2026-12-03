import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { assertSafePublicUrl } from '../src/utils/http.js';

function createMockFetch() {
  const routerData = {
    loaderData: {
      'video_(id)/page': {
        videoInfoRes: {
          item_list: [
            {
              aweme_id: '7399999999999999999',
              desc: '端到端集成测试视频 #OpenSave',
              author: {
                nickname: '测试号',
                avatar_thumb: { url_list: ['https://p3-pc.douyinpic.com/avatar.png'] },
              },
              video: {
                duration: 12000,
                cover: { url_list: ['https://p3-pc.douyinpic.com/cover.png'] },
                play_addr: {
                  width: 1080,
                  height: 1920,
                  data_size: 16,
                  url_list: ['https://v26-web.douyinvod.com/demo/playwm/video.mp4'],
                },
              },
              music: {
                title: '原声测试',
                play_url: { url_list: ['https://sf3-cdn-tos.douyinstatic.com/demo.mp3'] },
              },
            },
          ],
        },
      },
    },
  };

  // Tiny 1x1 PNG bytes
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  const fakeMp4 = Buffer.from('00000018667479706d70343200000000', 'hex');

  return async function mockFetch(url) {
    const u = String(url);
    if (u.startsWith('https://v.douyin.com/')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://www.iesdouyin.com/share/video/7399999999999999999/' },
      });
    }
    if (u.includes('iesdouyin.com/share/video/7399999999999999999')) {
      return new Response(
        `<html><script>window._ROUTER_DATA = ${JSON.stringify(routerData)};</script></html>`,
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    }
    if (u.includes('douyinpic.com/')) {
      return new Response(tinyPng, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }
    if (u.includes('douyinvod.com/')) {
      assert.ok(u.includes('/play/'), 'Expected watermark-free /play/ URL');
      return new Response(fakeMp4, {
        status: 200,
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(fakeMp4.length),
        },
      });
    }
    return new Response('Not Found', { status: 404 });
  };
}

test('SSRF guard blocks loopback and private IPs', () => {
  assert.throws(() => assertSafePublicUrl('http://127.0.0.1:3000/api/health'));
  assert.throws(() => assertSafePublicUrl('http://localhost:8080/'));
  assert.throws(() => assertSafePublicUrl('http://192.168.1.1/admin'));
  assert.throws(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => assertSafePublicUrl('file:///etc/passwd'));
});

test('End-to-end API flow: health, parse, image proxy, download, file stream, cookies, Channels notice', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'opensave-e2e-'));
  const dataDir = path.join(tmpBase, 'data');
  const downloadDir = path.join(tmpBase, 'downloads');

  const { app, downloadManager } = createApp({
    dataDir,
    downloadDir,
    fetchImpl: createMockFetch(),
  });
  await downloadManager.init();

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // 1. Health endpoint
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.ok(health.supportedPlatforms.some((p) => p.id === 'douyin'));
    assert.ok(health.supportedPlatforms.some((p) => p.id === 'wechat_mp'));

    // 2. Parse Douyin share text
    const parseRes = await fetch(`${base}/api/parse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        input: '复制打开抖音 https://v.douyin.com/test123/ 快来看！',
      }),
    });
    assert.equal(parseRes.status, 200);
    const parsed = await parseRes.json();
    assert.equal(parsed.ok, true);
    assert.equal(parsed.extractedFromText, true);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].title, '端到端集成测试视频 #OpenSave');

    // 3. Token-gated cover image proxy
    const coverRes = await fetch(`${base}${parsed.items[0].cover}`);
    assert.equal(coverRes.status, 200);
    assert.equal(coverRes.headers.get('content-type'), 'image/png');

    // 4. Start download task & wait for completion
    const dlRes = await fetch(`${base}/api/downloads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: parsed.token,
        itemIndex: 0,
        formatId: parsed.items[0].formats[0].id,
      }),
    });
    assert.equal(dlRes.status, 201);
    const { task } = await dlRes.json();

    let finalTask = task;
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const checkRes = await fetch(`${base}/api/downloads/${task.id}`);
      const checkJson = await checkRes.json();
      finalTask = checkJson.task;
      if (finalTask.status === 'completed' || finalTask.status === 'failed') break;
    }
    assert.equal(finalTask.status, 'completed', `Download failed: ${finalTask.error}`);
    assert.equal(finalTask.sizeBytes, 16);

    // 5. Download saved file with attachment Content-Disposition
    const fileRes = await fetch(`${base}${finalTask.fileUrl}`);
    assert.equal(fileRes.status, 200);
    assert.ok(fileRes.headers.get('content-disposition').includes('attachment'));
    const bytes = Buffer.from(await fileRes.arrayBuffer());
    assert.equal(bytes.length, 16);

    // 6. Delete download record
    const delRes = await fetch(`${base}/api/downloads/${task.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    // 7. Cookie API CRUD
    const putCookie = await fetch(`${base}/api/cookies/douyin`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cookie: 'ttwid=demo123; msToken=abc456' }),
    });
    assert.equal(putCookie.status, 200);
    const cookieJson = await putCookie.json();
    assert.equal(cookieJson.status.configured, true);
    assert.equal(cookieJson.status.count, 2);

    // 8. WeChat Channels returns clear structured explanation
    const chRes = await fetch(`${base}/api/parse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: 'https://channels.weixin.qq.com/web/pages/feed' }),
    });
    assert.equal(chRes.status, 400);
    const chJson = await chRes.json();
    assert.equal(chJson.code, 'WECHAT_CHANNELS_UNSUPPORTED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpBase, { recursive: true, force: true });
  }
});
