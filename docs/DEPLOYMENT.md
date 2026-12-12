# 网站发布与回滚

[正式站](https://liuyao.1eak.me/)使用 [Cloudflare 静态资源配置](../wrangler.jsonc)。发布前保存当前可回滚的 Worker 版本号。

```sh
npm run release:check
npm run release:deploy
node scripts/verify-release-url.js https://liuyao.1eak.me/
```

如需登录，使用 `npx wrangler login`。保存新版本号。浏览器验收使用模拟请求，真实付费调用需要另行确认预算和次数。

## 回滚

在 Cloudflare 恢复上一个已验证版本及其完整资源。回退到没有 PWA 的版本时，仍需在 `/sw.js` 提供退役脚本，激活后仅删除 `liuyao-pwa:` 缓存并注销自己。等旧页面关闭后重新打开，核对离线状态和本机卦簿。直接撤掉该路由会让已安装的浏览器继续使用旧缓存。
