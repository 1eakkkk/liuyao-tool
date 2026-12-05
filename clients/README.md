# 一念六爻客户端

Android（原生 WebView）和 Windows（Electron）均在线加载网站，不打包六爻核心代码。网页仍使用仓库原来的 Vite / Cloudflare 部署流程；修改网页后不必重打安装包。

- Android 客户端兼容高清排盘 PNG 长图与最大 8 MB 卦簿备份文件导出。
- 桌面与移动端外壳在首次联网缓存完成后，断网重开仍可通过网页 Service Worker 离线使用排盘与卦簿。

## 更换网站

修改并提交本目录的 `site.json` 到 `main`。客户端启动或选择「重新连接」时，从固定的 GitHub Raw HTTPS 地址取得配置；无法取得则使用上次缓存或编译时内置的地址。不应把已经失去控制权的域名留作备用地址。

- `url`：站点主地址，必须为 HTTPS。
- `fallbackUrl`：可选的、已经确认是同一服务的 HTTPS 备用地址。当前为空；有实际可用的 Workers 默认域名后再填写。
- 菜单「网站地址」可手动指定可信 HTTPS 地址，或恢复自动模式。手动地址失败时不会自动切换到其他域名。

配置不允许 HTTP、凭据、查询参数或 URL 片段。客户端不禁用 TLS 验证，不向网页暴露原生执行接口。外部网站链接交给浏览器。不同网页来源的 localStorage 相互独立；换域名不会自动复制历史、设置和 API Key。不要启动指向已过期域名的旧版客户端。

## 自动构建

GitHub Actions → Build Android and Windows clients → Run workflow。默认生成 Actions 工件，不自动发布正式 Release。发布时须在 main 运行并勾选 publish；生成正式签名 APK、Windows x64 NSIS 安装包和 SHA256SUMS。

Android 兼容旧应用包名 `cool.eak.liuyao`（旧版 versionCode=1，新版=2），但只有使用旧签名的新版才能覆盖旧版。旧 APK 使用 Android Debug 签名，SHA256 指纹：

`8C:3D:9E:84:5D:0E:55:2B:0B:28:34:1F:D1:C4:87:0F:08:99:9D:05:22:8C:C8:6C:92:DB:2A:0D:73:DA:C1:15`

先检查原 Windows 账户的 `%USERPROFILE%\.android\debug.keystore` 是否仍存在。默认调试密钥的 alias 为 `androiddebugkey`，密码一般为 `android`；先用 keytool 核对指纹，不要直接假定是同一把。找不到原密钥时，必须让用户卸载旧版后安装新版（卸载会清除客户端数据）。可生成新专用发布签名，后续永远保留和安全备份同一密钥。

在仓库 Settings → Secrets and variables → Actions 添加四个 repository secrets：

- ANDROID_KEYSTORE_BASE64：PowerShell 使用 `[Convert]::ToBase64String([IO.File]::ReadAllBytes("你的签名密钥绝对路径"))` 复制到 Secret。
- ANDROID_KEYSTORE_PASSWORD
- ANDROID_KEY_ALIAS
- ANDROID_KEY_PASSWORD

不要提交签名文件、口令或 Base64 内容到 Git。没有密钥时，CI 只生成带 `-test.apk` 后缀的临时 debug 签名测试包，禁止作为正式 Release 发布。

## 本地构建

Windows 需要 Node.js 24：

```powershell
cd clients/desktop
npm ci
npm test
npm start
npm run build:win
```

安装包位于 `clients/desktop/release/`。Windows 包没有商业代码签名；首次安装可能出现 SmartScreen 提醒，先检查来源和 SHA256。

Android 需要 JDK 17、Gradle 8.9、Android SDK 35 和 Build Tools 35.0.0：

```powershell
gradle -p clients/android assembleDebug
```

签名正式版本时，在本地设置 ANDROID_KEYSTORE_PATH、ANDROID_KEYSTORE_PASSWORD、ANDROID_KEY_ALIAS、ANDROID_KEY_PASSWORD 后运行 `gradle -p clients/android assembleRelease`。安装包输出在 `clients/android/app/build/outputs/apk/`。

Android 旧版签名如能找回，先核对证书，再覆盖测试；否则先提示用户卸载风险。Windows 保留旧程序的 npm 名称和安装显示名；旧安装器的完整 NSIS 标识未能恢复，首次迁移可能需要卸载旧安装或手动清理重复快捷方式。

## 更新版本

同时修改 desktop/package.json（并同步 package-lock.json）、android/app/build.gradle 中的 versionName，并递增 Android versionCode。发布新的客户端版本时使用新的 tag；旧安装包留在历史 Release 里，勿覆盖。
