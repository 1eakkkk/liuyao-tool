// iPadOS can identify itself as a Mac when requesting desktop pages.
export function mobileChat({ userAgent, maxTouchPoints }) {
  if (/Android/i.test(userAgent)) {
    return /MicroMessenger|LiuyaoAndroid|; wv\)/i.test(userAgent) ? 'webview' : 'android';
  }
  return /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
    ? 'ios' : null;
}

export function appLink(platform, { app, chat, package: packageName }, page) {
  // Never put query data (e.g. a shared plate) inside an external intent.
  if (platform !== 'android' || page.includes('?')) return app;
  const [scheme, path] = (app === 'chatgpt://' ? chat : app).split('://');
  // A same-document fallback keeps the plate open if Chrome cannot resolve the package.
  const fallback = page.split('#')[0] + '#handoffTitle';
  return 'intent://' + path + '#Intent;scheme=' + scheme + ';package=' + packageName +
    ';S.browser_fallback_url=' + encodeURIComponent(fallback) + ';end';
}
