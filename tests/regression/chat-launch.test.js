import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { mobileChat, appLink } from '../../src/ui/chat-launch.js';

const page = 'https://liuyao.1eak.me/';
const apps = [
  ['DeepSeek', 'dpsk://chat/new', 'com.deepseek.chat'],
  ['豆包', 'doubao://doubao-chat', 'com.larus.nova'],
  ['千问', 'tongyi://page/root', 'com.aliyun.tongyi'],
  ['ChatGPT', 'chatgpt://', 'com.openai.chatgpt'],
];

test.each([
  ['Android 14 Chrome/130', 5, 'android'],
  ['Android 12 MicroMessenger/8.0', 5, 'webview'],
  ['Android 13; wv)', 5, 'webview'],
  ['Android 15 LiuyaoAndroid/1', 5, 'webview'],
  ['iPhone OS 17_5', 5, 'ios'],
  ['iPad; CPU OS 18', 5, 'ios'],
  ['Macintosh; Intel Mac OS X', 5, 'ios'],
  ['Macintosh; Intel Mac OS X', 0, null],
  ['Windows NT 10.0; Win64', 10, null],
])('routes %s with %i touch points', (userAgent, maxTouchPoints, expected) => {
  expect(mobileChat({userAgent,maxTouchPoints})).toBe(expected);
});

test('the four phone destinations match the Android launcher allowlist', () => {
  const html = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
  const buttons = [...html.querySelectorAll('.chat-choices button')];
  const native = readFileSync('clients/android/app/src/main/java/cool/eak/liuyao/MainActivity.java', 'utf8');
  expect(buttons.map(b => [b.textContent, b.dataset.app, b.dataset.package])).toEqual(apps);
  for (const button of buttons) {
    const data = button.dataset;
    expect(native).toContain('case "' + data.app + '": app="' + data.package + '"');
    for (const platform of ['ios', 'webview']) expect(appLink(platform, data, page)).toBe(data.app);
    const link = appLink('android', data, page + '#old');
    expect(link).toContain(';package=' + data.package + ';');
    expect(link).toContain('S.browser_fallback_url=' + encodeURIComponent(page + '#handoffTitle') + ';end');
    expect(link).not.toMatch(/market:|play\.google|old/);
    expect(appLink('android', data, page + '?c=967899&t=original')).toEqual(data.app);
  }
});
