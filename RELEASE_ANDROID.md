# Android 本地签发

包名为 `app.vetobureau.mobile`。腾讯云版为 `2.0.1`，`android.versionCode = 4`，沿用 V1 和 2.0.0 签名证书。覆盖安装时保留原应用和数据。后续发布同步更新 `package.json` 与 `app.config.ts` 中的版本号，并递增 `android.versionCode`。以下步骤在可信的 Windows 终端、同一 PowerShell 7.4+ 会话中完成，需要 Node 24、Python 3、JDK 17 和 Android SDK 命令行工具。首次准备依赖需要网络，本地签名无需上传密钥。

## 一次性赠码

**2.0.1 新码**使用 [腾讯云发码入口](server-tcb/README.md)，双击根目录的「生成腾讯云赠码.cmd」。`DS2T` 码仅由腾讯云核销，2.0.0 用户须先升级。

**原有 DS2 码**继续由 Cloudflare D1 核销，原「生成赠码.cmd」仍连接 D1。手动操作见 [原库发码步骤](server-cf/DEPLOY_CLOUDFLARE.md#6-正式发码)。不要跨库重复导入同一批码。

下例仅用于 [本地联调或自行部署的 Node 服务](SERVER_DEPLOY.md)，代码会写入该服务的 `DB_PATH`，与 D1 分开保存。

```powershell
$out = (Resolve-Path -LiteralPath (Read-Host '仓库外的赠码目录')).Path
npm run gift -- --channel XHS --campaign spring --count 20 --out "$out"
```

支持 XHS、KOL、GIFT，每次 1 至 10000 枚。数据库只写摘要和批次信息，明码只写到指定目录内的新文本文件。仅向对应收件人提供单枚码，保护好整个批次和数据库备份。开发环境生成的码只在对应开发数据库有效。

V2 已下线静态离线码，旧版核销记录不会自动授予新账号权益。旧用户由发行方核验后补发一次性码。同一枚新码只能绑定一个工号。换机凭恢复码找回原工号后同步权益，私人账本另用 JSON 备份恢复。

## 1. 从项目根目录准备环境

2.0.1 的 HTTPS 地址和验签公钥必须与 `src/cloud/release.ts` 的 `targetApi` 和 `targetKey` 一致，旧工号才能按指定来源迁移。`sourceApi` 和 `sourceKey` 用于核对旧会话。所有 `EXPO_PUBLIC_*` 都会随客户端分发，严禁填入签名私钥、Bearer 令牌、恢复码或兑换码。服务端私钥、数据库和赠码导出目录都留在应用构建副本外。

```powershell
$env:EXPO_PUBLIC_API_URL = (Read-Host '正式 HTTPS 服务地址').TrimEnd('/')
if ($env:EXPO_PUBLIC_API_URL -notmatch '^https://[^/]+') { throw '请使用线上 HTTPS 服务地址' }
$env:EXPO_PUBLIC_ENTITLEMENT_KEY = Read-Host '腾讯云正式环境权益验签公钥'
$env:EXPO_PUBLIC_TCB_PREVIEW = '0'
```

若明确只发布离线版，跳过上述赋值并确认环境与构建配置均未设置 `EXPO_PUBLIC_API_URL`。离线包不能注册、加好友、联网审批或核销新码。

先配置 `JAVA_HOME`、`ANDROID_HOME`，让 `JAVA_HOME` 指向 JDK 17。React Native 的 Gradle 插件指定了 Java 17 工具链，仅安装较新的 Android Studio 运行时可能触发额外下载。SDK 58 的 Gradle Wrapper 随预构建生成。优先使用模板的 Build Tools 37.0.0，若本地只有 36.0.0，命令会选用 [AGP 9.2 支持的 36.0.0](https://developer.android.com/build/releases/agp-9-2-0-release-notes)，编译平台仍是 API 37。SDK 组件已装齐时可跳过 `sdkmanager` 那一行。

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:PYTHONUTF8 = '1'
$repo = (Get-Location).Path
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$buildTools = '37.0.0'
if (!(Test-Path "$env:ANDROID_HOME\build-tools\37.0.0") -and (Test-Path "$env:ANDROID_HOME\build-tools\36.0.0")) { $buildTools = '36.0.0' }
$tools = Join-Path $env:ANDROID_HOME "build-tools\$buildTools"
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" 'platforms;android-37.0' "build-tools;$buildTools" 'platform-tools' 'ndk;27.1.12297006' 'cmake;3.22.1'
```

选两个已有的**项目外真实目录**，不要用符号链接、目录联接或云同步盘。工作目录用短英文路径，避开 Windows 原生工具的路径限制。密钥目录仅限签发人可访问。

```powershell
$base = (Resolve-Path -LiteralPath (Read-Host '临时构建父目录')).Path
$privateDir = (Resolve-Path -LiteralPath (Read-Host '独立密钥目录')).Path
foreach ($path in $base, $privateDir) {
    if (($path + '\').StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw '构建和密钥目录都必须在仓库外'
    }
}
if ($base -eq $privateDir) { throw '密钥与构建目录必须分开' }
$store = Join-Path $privateDir (Read-Host '密钥库文件名，含 .p12 后缀')
$aliasName = Read-Host '签名别名'
if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($store)) -ne $privateDir) { throw '只输入文件名' }
```

## 2. 首发生成密钥，更新沿用原密钥

首次签发才执行下面一段。按 `keytool` 提示输入强密码和可公开的证书主体，单独离线备份密钥库，分开保管别名和密码。后续版本沿用原签名证书，递增 `android.versionCode`。详见 [Android 签名密钥管理](https://developer.android.com/studio/publish/app-signing)。

```powershell
if (Test-Path -LiteralPath $store) { throw '已有密钥库，禁止覆盖。更新版本跳过本段。' }
keytool.exe -genkeypair -storetype PKCS12 -keystore $store -alias $aliasName -keyalg RSA -keysize 3072 -validity 10000
```

## 3. 在全新副本预构建并签发

`--clean` 会重建原生目录，只在下面新建的副本使用。Expo 模板的 release 默认引用调试签名。`configure-signing.mjs` 仅修改副本，将 release 切到正式签名，模板不匹配会停止。请在授信的依赖和构建环境中操作，构建子进程可以读取临时环境变量。

```powershell
if (!(Test-Path -LiteralPath $store -PathType Leaf)) { throw '未找到密钥库' }
$work = Join-Path $base ('vb-' + (New-Guid).ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $work | Out-Null
$items = 'assets','src','scripts','app.config.ts','package.json','package-lock.json','tsconfig.json'
foreach ($item in $items) { Copy-Item -LiteralPath (Join-Path $repo $item) -Destination $work -Recurse }
Push-Location -LiteralPath $work
try {
    npm ci
    if (Test-Path -LiteralPath 'android') { throw '副本中已有原生目录，请人工确认' }
    npx expo prebuild --platform android --clean --no-install
    node scripts/configure-signing.mjs
    # 在新副本中显式开启 v3，与已发布 V1 的 v2、v3 双签名保持一致。
    Add-Content -LiteralPath 'android\app\build.gradle' -Value "`nandroid.signingConfigs.release.enableV3Signing = true"
    Set-Location -LiteralPath 'android'
    $env:VETO_STORE_FILE = $store
    $env:VETO_KEY_ALIAS = $aliasName
    $env:VETO_STORE_PASSWORD = Read-Host '密钥库密码' -MaskInput
    $env:VETO_KEY_PASSWORD = $env:VETO_STORE_PASSWORD
    .\gradlew.bat :app:createBundleReleaseJsAndAssets --rerun assembleRelease --no-daemon --no-configuration-cache -I ..\scripts\windows-cmake.gradle "-Pandroid.buildToolsVersion=$buildTools"
} finally {
    $env:VETO_STORE_PASSWORD = $env:VETO_KEY_PASSWORD = $null
    $env:VETO_STORE_FILE = $env:VETO_KEY_ALIAS = $null
    Pop-Location
}
```

Windows 下请保留 `-I ..\scripts\windows-cmake.gradle`。它只给应用模块设置 [CMake 对象路径上限](https://cmake.org/cmake/help/latest/variable/CMAKE_OBJECT_PATH_MAX.html) 248，让 CMake 缩短手势模块生成的子目录名。若 Ninja 提示 `mkdir ... rngesturehandler_codegen ... No such file or directory`，还要确认构建父目录靠近盘符根部，避免嵌套长路径。

以上命令适用于新建的 PKCS12 同密码密钥库。旧库若密钥密码不同，将 `VETO_KEY_PASSWORD` 的赋值改为 `Read-Host '密钥密码' -MaskInput`。不要在命令行参数、源码、`.env`、`gradle.properties` 或构建日志中写明文密码。

单独改动 WAV 或图片时，Gradle 有可能沿用旧资源。命令中的 `--rerun` 只强制重跑前面的打包任务。取包前用下方脚本逐字节对照三段音效。

## 4. 验证通过后才取包

```powershell
$apk = Join-Path $work 'android\app\build\outputs\apk\release\app-release.apk'
& "$tools\apksigner.bat" verify --verbose --print-certs $apk
keytool.exe -list -v -keystore $store -alias $aliasName
& "$tools\zipalign.exe" -c -P 16 4 $apk
& "$tools\aapt.exe" dump badging $apk | Select-String '^package:|^application-debuggable'
& "$tools\aapt.exe" dump permissions $apk
python scripts/check-release.py $apk
Get-FileHash -LiteralPath $apk -Algorithm SHA256
```

- 逐字核对签名证书 SHA-256 与 `keytool` 输出和既有签发记录，忽略冒号与大小写。文件 SHA-256 另存作分发校验。核对包名、版本和无 `application-debuggable`。参见 [Android 验签](https://developer.android.com/tools/apksigner) 和 [16 KiB 对齐检查](https://developer.android.com/tools/zipalign)。
- 核对最终合并权限。协同服务需要 `android.permission.INTERNET`。若出现录音、相机、悬浮窗或整库媒体读取，暂停发布。检查旧系统存储写权限的适用范围，离线验证保存、分享、面对面、识图与口令互批。旧库升级后确认 SQLite 版本升至 7，历史折子、印章和原心愿罐仍可读取。
- 联网版在双机上验证互加、送达、审批、自动结案和原罐入账。使用专用测试账号核对同一码第二个工号不能兑换，再用恢复码换机，确认原账号权益可恢复。详情见 [双机联调](SERVER_DEPLOY.md)。
- 检查脚本核对 Hermes 业务包、三段音效及敏感标记，发现演示折入口或样品时会阻止通过。独立验收 Expo 导出时可运行 `python scripts/check-release.py dist`。仅分发通过验签的 `$apk`，保留签发记录。

## 可选的 EAS 构建

`eas.json` 中 `preview` 为内部 APK，`production` 为商店 AAB，版本来自本地配置。云构建涉及源码上传与签名凭据管理，需另行授权并核对签名身份。配置本身不会触发上传。详见 [EAS 构建配置](https://docs.expo.dev/eas/json/)。
