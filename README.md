<p align="center"><img src="assets/images/icon.png" width="96" alt="朱砂色木章"></p>
<h1 align="center">剁手审批局</h1>
<p align="center">想下单？先给自己递张折子。把价格换成工时，长按 650 毫秒，亲手盖下「驳回」或「准奏」。</p>
<p align="center"><a href="https://github.com/liushaohao2004-netizen/veto-bureau/releases/latest">下载已发布的 Android 版</a> · <a href="#在-windows-上运行">本地运行</a> · <a href="RELEASE_ANDROID.md">签发 APK</a> · <a href="SPEC.md">实现规范</a></p>

> 「买了它，我明天就会早起做早餐。」
>
> 「你缺的是早起，家里那台破壁机也这么说。」

凌晨一点，一台 299 元的华夫饼机。按每小时 50 元、每杯奶茶 18 元算，这一单要上 **6.0 小时**班，够喝 **16.6 杯**奶茶。现在还想买吗？

| 印章陈列柜 | 盖章法庭 | 红头批复单 |
| :---: | :---: | :---: |
| <img src="docs/screens/seals.png" width="260" alt="七款朱砂印章双列陈列"> | <img src="docs/screens/chamber.png" width="260" alt="陶艺体验课折子上砸下梅花印"> | <img src="docs/screens/verdict.png" width="260" alt="省下 168 元，够喝 9.3 杯奶茶"> |

截图取自 Android 模拟器。右两张使用独立演示账本和入编测试状态，展示深夜纸色与梅花印。体验折不计入真实账本。

## 玩一遍

1. **递折子**　填商品和价格，选一句求批理由。冷静会计官、毒舌闺蜜、十年后的你、佛系哲学家在本地批阅。还拿不定主意，可以先关进 48 小时冷静柜。
2. **找搭子**　面对面把手机交给对方，或复制「剁手请示折」发给朋友。对方导入、写批语、盖章，再把批复口令传回来。朋友没装应用也能看请示图，你可以手动录入回复。
3. **听那声咚**　蓄力时松手可撤销。按满后木章砸落，纸面震动，朱砂或墨绿飞墨散开。驳回时心愿罐滚动入账，记下这笔没花出去的钱。
4. **留一份批复**　按 3:4（1080 × 1440）或 9:16（1080 × 1920）导出 PNG。默认隐藏工时，保留奶茶换算。想再看一句批语，可以从红头档案重开。

「审批局 → 默认印章」能预览两种印泥下的**公文方章、鎏金玉玺、复古钢印、猫爪章、财务作废章、旧邮戳、梅花印**。法庭里的「换章」只影响当前折子。

## 数据与版本边界

- **免登录，本地账本。** SQLite 保存折子、心愿和设置。心愿罐只做个人消费模拟，应用不划转资金。应用内可导出、恢复或清空账本。
- **分享前看一眼。** 双人口令不含薪资和配图，但能读出折子内容，校验和不证明对方身份。备份 JSON 包含薪资，不含图片或权益，请自行妥善保管。
- **尚未接入收款。** 标准双色方章、一个心愿罐、四位审批官、无限递交和带署名导出都能直接使用。另六枚章、多心愿罐、自定义批语、深夜纸色及无署名导出属于正式编制。
- **离线兑换。** 签名赠码需要 1.0.1 或以上版本。更新一次后，在「审批局 → 终身正式编制」粘贴完整赠码即可。请保留原码，换机或重装时重新输入。开发名单不会进入正式包。[发行方发码操作](RELEASE_ANDROID.md#离线赠码)

## 在 Windows 上运行

准备 Node.js 24、npm、Android SDK Platform Tools 和支持 SDK 58 的 Expo Go。手机开启 USB 调试并确认授权，在项目根目录打开两个 PowerShell 窗口。

**窗口一**安装锁定依赖并启动本机开发服务。

```powershell
npm ci
npx expo start --go --localhost --port 8093
```

**窗口二**连接手机。以下命令适用于一台在线设备，多设备时在每条设备命令中加 `-s 设备序列号`。

```powershell
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
& $adb devices
& $adb reverse tcp:8093 tcp:8093
& $adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8093 -p host.exp.exponent
```

第一次进应用可跳过薪资设置，试盖华夫饼机那一单。想快速体验其他折子，随后到「审批局 → 演示折子」加载三件样品。

## 验证与构建

```powershell
npm test
npx tsc --noEmit
npm run check:ui
npx expo export --platform android
python scripts/check-release.py dist
```

导出命令生成 Hermes 资源。要安装独立版，请按 [Windows 正式签发步骤](RELEASE_ANDROID.md) 在独立短路径副本运行预构建、配置外部签名、执行 `assembleRelease` 并验签。项目还提供 EAS 的 `preview` APK 与 `production` AAB 两种配置。

| 工程部分 | 实现 |
| --- | --- |
| 页面和存储 | Expo SDK 58、React Native 0.88、Expo Router、TypeScript 严格模式、SQLite |
| 动效和声音 | Reanimated、Gesture Handler、SVG、Expo Audio、Haptics |
| 分享 | View Shot、Image Manipulator、Media Library、Sharing |
| 本地生成 | `node scripts/gen-icons.mjs` 重建图标和启动图，`node scripts/gen-audio.mjs` 合成三段音效 |

## 致谢

感谢 [komako-workshop/stringers](https://github.com/komako-workshop/stringers) 的移动端设计与工程参考。项目沿用 Butter Hatch 的奶油纸色和手绘语言，用本地矢量图、印泥和音效完成审批体验。参考素材与原始动效示例不随仓库分发。
