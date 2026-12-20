<p align="center"><img src="assets/images/icon.png" width="96" alt="朱砂色木章"></p>
<h1 align="center">剁手审批局</h1>
<p align="center">想下单？先给自己递张折子。把价格换成工时，长按 650 毫秒，亲手盖下「驳回」或「准奏」。</p>
<p align="center"><a href="https://github.com/liushaohao2004-netizen/veto-bureau/releases/latest">下载已发布的 Android 版</a> · <a href="#在-windows-上运行">本地运行</a> · <a href="RELEASE_ANDROID.md">签发 APK</a> · <a href="SPEC.md">实现规范</a></p>

**2.0.1 升级提示**　直接覆盖安装，保留原应用和数据。搭子双方都升到 2.0.1 后，在「审批局 → 工号与搭子」下拉刷新。旧工号按切换时的快照迁入腾讯云，之后两个版本的好友和折子分别更新。

> 「买了它，我明天就会早起做早餐。」
>
> 「你缺的是早起，家里那台破壁机也这么说。」

凌晨一点，一台 299 元的华夫饼机。按每小时 50 元、每杯奶茶 18 元算，这一单要上 **6.0 小时**班，够喝 **16.6 杯**奶茶。现在还想买吗？

| 印章陈列柜 | 盖章法庭 | 红头批复单 |
| :---: | :---: | :---: |
| <img src="docs/screens/seals-v2.png" width="260" alt="印章陈列柜放大预览朱砂圆月官印"> | <img src="docs/screens/chamber.png" width="260" alt="陶艺体验课折子上砸下梅花印"> | <img src="docs/screens/verdict.png" width="260" alt="省下 168 元，够喝 9.3 杯奶茶"> |

截图取自 Android 模拟器。右两张使用独立演示账本和入编测试状态，展示深夜纸色与梅花印。体验折不计入真实账本。

## 玩一遍

1. **递折子**　填商品和价格，选一句求批理由。冷静会计官、毒舌闺蜜、十年后的你、佛系哲学家在本地批阅。还拿不定主意，可以先关进 48 小时冷静柜。
2. **找搭子**　在批阅台点「好友」，复制自己的工号名片，或输入对方工号申请好友。互加后，递折子时选「交给好友批」，点一位搭子，再点「发给 TA 审批」。对方点开批阅台上的来折贴纸，写批语、盖章。批复会自动回到你的折子里。
3. **听那声咚**　蓄力时松手可撤销。按满后木章砸落，纸面震动，朱砂或墨绿飞墨散开。驳回时心愿罐滚动入账，记下这笔没花出去的钱。
4. **留一份批复**　按 3:4（1080 × 1440）或 9:16（1080 × 1920）导出 PNG。默认隐藏工时，保留奶茶换算。想再看一句批语，可以从红头档案重开。

「审批局 → 默认印章」收着 **20 枚章**，分公文典藏、传统雅印、职场财务、萌趣整活四个系列。点任意一枚放大，切换朱砂或墨绿看印样。点底部「确认使用」才会换章，直接关闭会保留原来的选择。法庭里的「换章」只影响当前折子。

**发图问朋友**　请示图和批复图右下角自带小码。从相册「识图收折」或「识图收批复」，确认后长按盖章。对方没装应用也可以「手动记下决定」。断网时仍可本地秒批或面对面批阅，已选搭子的折子会先存入本机，联网后可重试送达。

**整理心愿罐**　左右滑动切换心愿。想换一笔入账的归属，点「驳回入账」贴纸下方的罐名，选好新罐就能看到两边余额更新。

## 数据与版本边界

- **免手机号。** 连接服务后自动分配局内工号，换机恢复码只在签发时展示一次，请单独保存。凭它找回原工号、好友和终身编制，原设备登录与旧恢复码随即失效。私人账本换机另用 JSON 备份。
- **账本留在本机。** 工资、时薪、心愿罐和私人账本不上传。联网会同步工号、昵称、好友关系、备注、兑换与权益状态。主动发给搭子的商品名、价格、分类、理由、时间及批复会经服务器传递，配图需另行勾选。心愿罐只做消费模拟，应用不划转资金。
- **分享前看一眼。** 图中小码和文字口令不含薪资和配图，但能读出折子内容，校验和不证明对方身份。备份 JSON 包含薪资，不含图片或权益，请自行妥善保管。
- **尚未接入收款。** 公文方章、圆月官印、一个心愿罐、四位审批官、无限递交和带署名导出都能直接使用。另 18 枚章、多心愿罐、自定义批语、深夜纸色及无署名导出属于正式编制。
- **一次性兑换。** V2 在「审批局 → 终身正式编制」联网核销。一枚码只能绑定一个账号，凭证验证后可离线使用。换机先找回原工号，再恢复权益。旧版离线码已下线，历史核销记录不会自动授权，需由发行方核验并补发新码。[发行方发码操作](RELEASE_ANDROID.md#一次性赠码)

## 在 Windows 上运行

准备 Node.js 24、npm、Android SDK Platform Tools 和支持 SDK 58 的 Expo Go。手机开启 USB 调试并确认授权，在项目根目录打开三个 PowerShell 窗口。

**窗口一**安装锁定依赖并启动协同服务。

```powershell
npm ci
npm --prefix server ci
npm run server:dev
```

**窗口二**启动 Expo。开发版默认连接 `http://127.0.0.1:8787`。

```powershell
npx expo start --go --localhost --port 8093
```

**窗口三**连接手机。以下命令适用于一台在线设备，多设备时在每条设备命令中加 `-s 设备序列号`。

```powershell
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
& $adb devices
& $adb reverse tcp:8787 tcp:8787
& $adb reverse tcp:8093 tcp:8093
& $adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8093 -p host.exp.exponent
```

第一次进应用可跳过薪资设置，试盖华夫饼机那一单。仅开发版可在「审批局 → 演示折子」载入三件样品。正式版刷新账本时会清理残留的演示折。

真机和模拟器双机联调见 [协同服务指南](SERVER_DEPLOY.md)。2.0.1 使用 [腾讯云服务及新码](server-tcb/README.md)，原有 DS2 码由 [Cloudflare D1](server-cf/DEPLOY_CLOUDFLARE.md) 核销。两个发码入口都默认把明码写入本机的 `正式赠码/`，请勿分享该目录。联网版构建前设置 HTTPS 服务地址 `EXPO_PUBLIC_API_URL` 和权益验签公钥 `EXPO_PUBLIC_ENTITLEMENT_KEY`。

## 验证与构建

先按上文安装根项目和本地服务依赖，再安装两个云端工程的依赖。`references/` 下的预检工具需另行准备。

```powershell
npm --prefix server-cf ci
npm --prefix server-tcb ci
npm --prefix server-tcb test
npm --prefix server-tcb run typecheck
npm --prefix server-tcb run build:mobile
npm --prefix server-cf test
npm --prefix server-cf run typecheck
npm test
npx tsc --noEmit
npm --prefix server run typecheck
npm run check:ui
python references/stringer-preflight.py . --strict
npx expo export --platform android
python scripts/check-release.py dist
```

导出命令生成 Hermes 资源。要安装独立版，请按 [Windows 正式签发步骤](RELEASE_ANDROID.md) 在独立短路径副本运行预构建、配置外部签名、执行 `assembleRelease` 并验签。项目还提供 EAS 的 `preview` APK 与 `production` AAB 两种配置。

| 工程部分 | 实现 |
| --- | --- |
| 页面和存储 | Expo SDK 58、React Native 0.88、Expo Router、TypeScript 严格模式、SQLite |
| 协同服务 | Hono、腾讯云 CloudBase 与 PostgreSQL，旧码由 Cloudflare Workers 与 D1 核销，本地联调使用 Node.js 24 与 node:sqlite |
| 动效和声音 | Reanimated、Gesture Handler、SVG、Expo Audio、Haptics |
| 分享 | View Shot、Image Manipulator、Media Library、Sharing |
| 本地生成 | `node scripts/gen-icons.mjs` 重建图标和启动图，`node scripts/gen-audio.mjs` 合成三段音效 |

## 致谢

感谢 [komako-workshop/stringers](https://github.com/komako-workshop/stringers) 的移动端设计与工程参考。项目沿用 Butter Hatch 的奶油纸色和手绘语言，用本地矢量图、印泥和音效完成审批体验。参考素材与原始动效示例不随仓库分发。
