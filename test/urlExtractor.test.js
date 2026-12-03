import assert from 'node:assert/strict';
import test from 'node:test';
import { extractUrlFromText } from '../src/services/urlExtractor.js';

test('extracts Douyin short URL from full Chinese share text', () => {
  const shareText =
    '6.48 复制打开抖音，看看【旅行日记的作品】海边日落太美了 #风景 https://v.douyin.com/iRNBhojb/ 02/15 l@P.xf cAt:/';
  const result = extractUrlFromText(shareText);
  assert.equal(result.url, 'https://v.douyin.com/iRNBhojb/');
  assert.equal(result.extractedFromText, true);
});

test('strips trailing Chinese punctuation from extracted URLs', () => {
  const text = '快看这篇文章的视频：https://mp.weixin.qq.com/s/AbCdEf123456，非常精彩！';
  const result = extractUrlFromText(text);
  assert.equal(result.url, 'https://mp.weixin.qq.com/s/AbCdEf123456');
  assert.equal(result.extractedFromText, true);
});

test('supports bare Douyin domain without scheme', () => {
  const result = extractUrlFromText('分享给你 v.douyin.com/abcDEF12/');
  assert.equal(result.url, 'https://v.douyin.com/abcDEF12/');
});

test('returns null when input has no URL', () => {
  const result = extractUrlFromText('这里没有任何链接文字');
  assert.equal(result.url, null);
});

test('extracts Xiaohongshu xhslink short URL from Chinese share text', () => {
  const text =
    '45 博主发布了一篇小红书笔记，快来看吧！ 😆 abc123 😆 http://xhslink.com/a/K9xYzAbCdEf，复制本条信息，打开【小红书】App查看精彩内容！';
  const result = extractUrlFromText(text);
  assert.equal(result.url, 'http://xhslink.com/a/K9xYzAbCdEf');
  assert.equal(result.extractedFromText, true);
});
