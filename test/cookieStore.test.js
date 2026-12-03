import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CookieStore, parseCookieInput } from '../src/services/cookieStore.js';

test('parseCookieInput handles raw Cookie header', () => {
  const res = parseCookieInput('Cookie: ttwid=abc123; s_v_web_id=verify_999; odin_tt=xyz');
  assert.equal(res.format, 'header');
  assert.equal(res.count, 3);
  assert.equal(res.header, 'ttwid=abc123; s_v_web_id=verify_999; odin_tt=xyz');
});

test('parseCookieInput handles Netscape cookies.txt and skips expired cookies', () => {
  const future = Math.floor(Date.now() / 1000) + 3600;
  const past = Math.floor(Date.now() / 1000) - 3600;
  const txt = [
    '# Netscape HTTP Cookie File',
    `.douyin.com\tTRUE\t/\tTRUE\t${future}\tttwid\tvalid_token`,
    `#HttpOnly_.douyin.com\tTRUE\t/\tTRUE\t${future}\tsessionid\tsecret_sid`,
    `.douyin.com\tTRUE\t/\tTRUE\t${past}\told_key\texpired_val`,
  ].join('\n');

  const res = parseCookieInput(txt);
  assert.equal(res.format, 'netscape');
  assert.equal(res.count, 2);
  assert.equal(res.header, 'ttwid=valid_token; sessionid=secret_sid');
});

test('parseCookieInput handles JSON cookie export', () => {
  const json = JSON.stringify([
    { name: 'wxuin', value: '123456' },
    { name: 'pass_ticket', value: 'token_abc' },
  ]);
  const res = parseCookieInput(json);
  assert.equal(res.format, 'json');
  assert.equal(res.count, 2);
  assert.equal(res.header, 'wxuin=123456; pass_ticket=token_abc');
});

test('CookieStore persists and masks cookie status on disk', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'opensave-cookie-'));
  try {
    const store = new CookieStore(tmpDir);
    const saved = await store.setCookie('douyin', 'ttwid=super_secret_value; msToken=xyz');
    assert.equal(saved.configured, true);
    assert.equal(saved.count, 2);
    assert.deepEqual(saved.keys, ['ttwid', 'msToken']);
    assert.equal('header' in saved, false);

    // Reload from disk with a fresh instance
    const store2 = new CookieStore(tmpDir);
    assert.equal(await store2.getCookieHeader('douyin'), 'ttwid=super_secret_value; msToken=xyz');

    await store2.deleteCookie('douyin');
    const afterDelete = await store2.getPlatformStatus('douyin');
    assert.equal(afterDelete.configured, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
