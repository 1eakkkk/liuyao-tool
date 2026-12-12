# Android 与 Windows 客户端

网页更新无需重装客户端。更换站点时，把已确认归属的地址写入 [site.json](site.json) 并发布到 `main`。客户端可在「网站地址」手动切换或恢复自动连接。不同域名的卦簿、设置和密钥彼此独立，换站前请先备份。

## 构建与签名

在 [Build Android and Windows clients](../.github/workflows/build-clients.yml) 选择 `main`。仅在正式发布时勾选 `publish`。签名所需的四项 Actions 密钥见工作流。未签名的 Windows 安装包首次运行可能出现 SmartScreen 提醒，请核对下载来源和 SHA256SUMS。

本地构建 Windows 客户端可在 `clients/desktop` 运行 `npm ci` 和 `npm run build:win`。Android 使用 `gradle -p clients/android assembleDebug`，正式签名配置见 [build.gradle](android/app/build.gradle)。

## 旧版迁移

旧 Android 包的调试签名 SHA-256 指纹为

`8C:3D:9E:84:5D:0E:55:2B:0B:28:34:1F:D1:C4:87:0F:08:99:9D:05:22:8C:C8:6C:92:DB:2A:0D:73:DA:C1:15`

可用 keytool 核对原账户的 `%USERPROFILE%\.android\debug.keystore`。签名不同需先卸载，卸载会清除客户端数据，请先备份卦簿并保管好新签名。旧 Windows 安装器的完整标识未能恢复，首次升级可能需要卸载旧程序或清理重复快捷方式。
