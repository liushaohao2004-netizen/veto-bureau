# Android 1.0.1 本地签发

目标是 `app.vetobureau.mobile`，版本 `1.0.1`，`versionCode = 2`。在可信的 Windows 终端使用 PowerShell 7.4+、Node 24、Python 3、JDK 17，以及 Android SDK 命令行工具。下列命令在同一会话按顺序运行。首次准备依赖需要网络，本地签名无需上传密钥。

## 离线赠码

**从 1.0.0 升级一次即可。** 首个支持签名赠码的版本是 1.0.1。后续包保留 `src/billing/issuer.json` 中的同一把公钥，发行方即可随时签发新码。签名赠码只用于赠送，无法跨设备防转发或远程撤销。

用原签发电脑的 Windows 账户在项目根目录运行。第一行只检查密钥，第二行签发 10 枚小红书渠道赠码。单独运行 `npm run gift` 默认签发一枚。

```powershell
node scripts/gift-key.mjs check
npm run gift -- --count 10 --channel XHS --campaign 首批
```

- 博主渠道用 `--channel KOL`。每批 1 至 10000 枚。批次名仅保留在发行方清单中，建议不含个人资料。默认在 Windows 用户目录中新建独立批次目录，控制台显示 `codes.txt` 路径。一行一枚，保留大小写与连接符，只私下发送对应的一行。请勿将整批明码或清单放入代码库。
- 正式渠道无需 `--register`，即便沿用旧命令也不会改写 `issued.json`。开发调试才使用 `--channel TEST --register`，仅更新开发名单。
- 公开源码中的 `issued.json` 和 `testing.json` 均为空数组。维护旧码的发行方须保管原 `issued.json` 并在本机打包前恢复它，清空会导致旧码和旧权益失效。签名码仅依赖公钥。正式包中旧码摘要及批次标识可被读取，禁止写入个人资料。
- 赠码密钥独立于 Android 签名证书。私钥用 Windows 当前账户保护，保存在项目外，应用只用公钥。仅复制加密文件到另一台电脑不能保证可用。请在换机或重装系统前做好受保护的系统和账户备份，并演练恢复。私钥遗失后无法再为旧安装包签发新码，泄露后需更新应用才可更换信任的公钥。
- 仅全新独立发行且尚无公钥时，运行一次 `node scripts/gift-key.mjs init`。已有公钥时命令会拒绝覆盖。正常更新、发码和下载源码运行应用均无需初始化。

## 1. 从项目根目录准备环境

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
- 核对最终合并权限。若出现录音、相机、悬浮窗或整库媒体读取，暂停发布。检查旧系统存储写权限的适用范围，离线验证保存、分享、双人互批和旧库升级。
- 检查脚本核对 Hermes 业务包、三段音效、赠码名单及敏感标记。独立验收 Expo 导出时可运行 `python scripts/check-release.py dist`。仅分发通过验签的 `$apk`，保留签发记录。

## 可选的 EAS 构建

`eas.json` 中 `preview` 为内部 APK，`production` 为商店 AAB，版本来自本地配置。云构建涉及源码上传与签名凭据管理，需另行授权并核对签名身份。配置本身不会触发上传。详见 [EAS 构建配置](https://docs.expo.dev/eas/json/)。
