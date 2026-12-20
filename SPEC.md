# 剁手审批局 · Veto Bureau

**V2 轻量协同**　SDK 58、Android 优先、免手机号。四个主页面沿用本地 SQLite 账本。搭子、好友审批和一次性赠码使用独立服务。正式商户未开通。视觉以 [DESIGN.md](DESIGN.md) 项目覆盖项为准。

**国内首发语言**　面向用户的标题、按钮、空态、错误、读屏提示、引导和分享图均使用简体中文。品牌署名「剁手审批局」，印章仅用「驳回」「准奏」「远程代批章」等中文，工时写「小时」或「分钟」。不加英文副标、双语印文或英文版水印。内部标识、机器口令与渠道码保持协议原样，用户输入原样保留。

## 1. 目录与运行

```text
app.config.ts                       Expo 配置、权限、备份开关
package.json / package-lock.json    脚本、精确安装树
tsconfig.json                       strict，@/ 指向 src/
src/
  app/
    _layout.tsx                     手势根、SQLiteProvider、主题、Stack
    +not-found.tsx                  未识别的链接回到批阅台
    friends.tsx                     工号名片、搭子关系、好友来折和账号恢复
    (tabs)/
      _layout.tsx                   expo-router/js-tabs，墨线底栏
      index.tsx                     批阅台 /
      vault.tsx                     心愿罐 /vault
      archive.tsx                   红头档案 /archive
      bureau.tsx                    审批局 /bureau
  components/SealCabinet.tsx       默认章和单折用章共用的四系列、二十枚印章预览与确认
  components/paper/
    index.tsx                       Paper、Sheet、Sticker、PicturePlate、Squiggle、NumberText、CapsuleButton
    Journal.tsx / Sketch.tsx        标题、分隔行、金额格式与手绘插画
  theme/tokens.ts / theme/theme.ts  双主题令牌与 React 上下文
  db/
    cloud.ts                        账号与好友缓存、发件队列、增量裁决写回
    migrations.ts / types.ts        版本化 DDL、映射类型
    summary.ts / context.ts         到期处理、聚合、只读快照
tests/storage.test.mjs              Node 内置 SQLite 回归
src/cloud/                          网络契约、鉴权、同步与离线权益验证
server/                             独立 Hono 服务、SQLite、发码工具和接口测试
SPEC.md / GROWTH_NOTES.md           实现契约与发行清单
assets/images/ / assets/audio/      自绘图标与合成音效
scripts/                           素材重建、静态检查、签名和产物核验
DESIGN.md                          设计规范，本地参考素材不随仓库分发
```

另有 `src/app/{onboarding,new-slip,chamber}.tsx`，递折子、法庭和好友页由 Stack 以模态打开。预览属于法庭或档案的子视图。换算、人格和口令逻辑放 `src/domain/`，事务在 `src/db/`，四套动效在 `src/components/motion/`，音效在 `assets/audio/`。运行步骤见 [项目说明](README.md)，构建与验签见 [Android 签发](RELEASE_ANDROID.md)。

Windows 用 Node 24 LTS 和 npm。首次运行 `npm ci` 和 `npm --prefix server ci`。USB 连接授权设备或模拟器，安装 [Expo Go SDK 58](https://expo.dev/go)，在项目根目录分三个 PowerShell 窗口运行以下命令。多设备时给 adb 加 `-s <设备号>`。

```powershell
# 窗口 A
npm run server:dev
# 窗口 B
npx expo start --go --localhost --port 8093
# 窗口 C
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
& $adb devices
& $adb reverse tcp:8787 tcp:8787
& $adb reverse tcp:8093 tcp:8093
& $adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8093 -p host.exp.exponent
```

验收运行 `npm test`、`npx tsc --noEmit`、`npm --prefix server run typecheck`、`npm run check:ui`、`python references/stringer-preflight.py . --strict`、`npx expo export --platform android`。导出为 Hermes 资源包。包名 `app.vetobureau.mobile`，开发配置版本 1.0.1，版本码 2。Router 采用自绘底栏以精确控制墨线，保留 tabPress、返回栈和安全区。Lucide 用 `lucide-react-native/icons/<name>` 直接导入。禁止引入 Skia。

## 2. 状态与业务不变量

| 对象 | 状态转移和约束 |
| --- | --- |
| 首次使用 | `intro_step` 1 设薪资或跳过 → 2 选首罐 → 3 长按驳回凌晨 ¥299 小家电 → 4 进主界面。中断续上一步。体验只演示入账，跳过预览与索权。 |
| 递折子 | 草稿在内存。价格合法、本人已有目标后保存为 `pending`。切换本地、面对面、远程属于 `method`，不复制折子。本地秒批只给批语，终局仍由人确认。 |
| 好友审批 | 选择搭子后按 `method='remote'` 入队，`queued → waiting → synced`。已送达的折子只等指定好友落章，不允许自行盖章、代批或转入冷静柜。批阅台的未读数按尚未打开的待批来折计算。好友来折不占本人的编号，不计入账本。 |
| 冷静柜 | `pending → cooling → pending`。到期条件 `now >= cooled_ms + 172800000`，到期不裁决。启动、前台恢复时重算。最近到期和跨月都安排一次刷新，盖章与收取回执前也重查。端侧改时钟可影响到期。 |
| 法庭 | `idle → holding → committing → settled → preview`。取消回 idle。锁住另一键、冷静和返回。终态只允许 `pending → vetoed / approved`。按键回调、远程回执与代批竞争同一条件更新，只有写入一行者触发成功副作用。 |
| 心愿与档案 | 本人折子被驳回后记入原罐，可点贴纸下的罐名改记。滑动查看不改变默认罐。超额保留，进度尺最多 100%。汇总按结案月，洞察按递交时刻。档案全部 = 驳回 + 准奏 + 仍在冷静柜。柜中只看请示，结案才可重导。 |
| 分享 | `ready → capturing → saved / shared / cancelled / failed`。失败可重试，不回滚裁决。系统分享返回只表示发起或退出，无法证明送达。 |

- 钱用整数分，时间用 UTC 毫秒。日期、编号年、月界和深夜统一北京时间，区间左闭右开，深夜为 22:00 至次日 03:00。月薪除以月工时，首版暂用可改的 174 小时，时薪默认 ¥50，奶茶默认 ¥18。月薪模式先算 `round(月薪分×60/月分钟)`，分母和结果都须正。工时、杯数、目标占比由价格分别除以时薪、杯价、目标，工时保留一位，分钟四舍五入。无目标隐藏占比。
- 冷静会计官、毒舌闺蜜、十年后的你、佛系哲学家分别按价格档、工时档、时段、品类及连续判决选池。内置 88 条模板，按折子 ID 和人格稳定选取，跳过最近同人格三条，池空再放宽。冻结最终批语、角度、章型和换算快照，改薪资或模板不改变旧单。时段样本不足 10 件不报峰值，有样本按相邻两小时分桶显示件数与占比。
- 导出指定 1080×1440 或 1080×1920 **像素**，固定画布按 PixelRatio 换算，系统字体排版完成后截图，回读尺寸。若单边最大误差为 1–2 像素，用 ImageManipulator 指定宽高重采样为 PNG 并复验。已达标的原图直接使用，严重偏差和校正失败时停止保存与分享。大判词、单个金额与工时、红横线及编号、斜章、一句批语、右下品牌。准奏写成本，不能称省下。无水印仍标个人消费模拟。相册配图最长边压至 1440 像素以内，仅当用户另选「附上配图」才为好友生成 ≤180 KiB 的 JPEG。请示图、批复单和口令均不带原始照片。

## 3. 端侧 SQLite v5

真值见 [migrations.ts](src/db/migrations.ts) 与 [types.ts](src/db/types.ts)。`veto-bureau.db` 启用 WAL、外键、5 秒忙等待。Provider 暴露连接前同连接 `BEGIN IMMEDIATE`，读取 `user_version`，逐版建表与写版本同事务，失败回滚，高版本拒绝打开，绝不重建覆盖。业务使用绑定参数。仅静态 DDL 走批量执行。

| STRICT 表 / 视图 | 键与数据 |
| --- | --- |
| settings | 单行 id=1。salary_mode、hourly_fen、monthly_fen、month_minutes、tea_fen、officer、seal、theme、muted、intro_step、active_vault_id → vaults。 |
| vaults | id 主键、name、target_fen、created_ms、archived_ms。已被引用的罐归档保留。 |
| slips | id 主键、origin（own / guest / demo）、title、price_fen、category、reason、image_path、created_ms、vault_id → vaults、hourly_fen、tea_fen、target_fen。单笔 1 至 9,999,999,999 分。 |
| slips 审批列 | method、request_id 唯一、request_crc、officer、status、cooled_ms、due_ms 生成列、decided_ms、case_year + case_no 联合唯一、comment、angle_deg、seal。v7 结案后只允许本人驳回折子的 `vault_id` 改指其他未归档罐，其余字段锁定。冷静中须先退回待批再盖章。 |
| savings | 只读视图。仅 own 且 vetoed，返回 slip_id、vault_id、price_fen、decided_ms。月汇总与罐额均从这里求和，无双写。状态、到期、驳回时间有索引。 |
| custom_comments | id 主键、officer + body 唯一。 |
| redemptions | 兼容旧账本保留。v3 增加可空签名列。静态离线码及历史记录不再作为 V2 授权依据。 |
| account | 当前账号的 user_id、工号、昵称、头像底色、收发件同步游标和权益签名。 |
| friends | 按 owner_id 缓存好友、收到和发出的申请，含关系 ID、对方资料、验证语与备注。 |
| slips 协同列 | v5 原表追加 cloud_user_id、cloud_id、guest_client_id、friend_id、friend_name、photo_data_url、read_ms、sync_state。旧单均为 NULL。队列中保留发送所需的配图，送达后清除发件副本。 |

盖章在排他事务里分配本库当年下一个序号，执行 `UPDATE slips SET … WHERE id=? AND origin='own' AND status='pending'`，异地回执额外比对请求 ID、CRC 和 method。0 行则重读，终态不重放。提交后再刷新快照。编号如「剁审字〔2026〕第 042 号」，至少三位，不截断。演示和访客无本机正式号。跨设备编号可重复，清库后重新起算。

开发版可在审批局载入演示折。正式版关闭载入入口并拒绝写入演示折，启动和刷新时清除 `origin='demo'` 的残留记录。首次引导的练习不写入折子表。

v2 新增 `settings.seal`，默认 `standard`。v4 在同一事务重建设置表，保留原来的 7 个印章键、全部偏好和心愿罐外键，放开到 20 枚章。公文方章和圆月官印免费。权益失效时，使用扩展章的偏好临时回退到公文方章，历史批复仍读取 `slips.seal`。

陈列柜允许放大试赏全部印章。切换朱砂、墨绿只影响预览，落章印色由判决决定。点底部确认后，审批局保存默认章，法庭仅更换当前折子的用章。关闭或返回放弃草稿。试赏未解锁的章时，只有底部按钮可进入正式编制页。

JSON 备份 v2 包含默认章，读取 v1 时补公文方章。恢复到免费版时保留两枚免费章的偏好，扩展章默认值回退为公文方章。按版本导出设置、目标、本人折子、批语，排除生成列、权益、兑换记录、临时口令与私有绝对路径。只备份文字，最大 10 兆，导出前明示。导入后旧的异地请求失效，需重新生成。校验大小、枚举、金额、主外键与快照，确认覆盖后事务替换，外键检查失败全部回滚。清空要分清账本、兑换权益与外部副本，见 [发行边界](GROWTH_NOTES.md)。

## 4. 好友审批和离线互批

### 4.1 联网协同

服务端在 `server/`，运行时为 Node 24、Hono 与 `node:sqlite`。开发版默认连接 `http://127.0.0.1:8787`。正式版需在打包前指定 HTTPS 地址 `EXPO_PUBLIC_API_URL`，未配置时保留离线体验。联调、部署及环境变量见 [服务指南](SERVER_DEPLOY.md)。

1. 首次联网通过 `POST /v1/auth/bootstrap` 获取工号、昵称、头像底色、Bearer 令牌和一次性展示的换机恢复码。服务端仅保存令牌和恢复码的 SHA-256 摘要。使用 `POST /v1/auth/recover` 后换发两项凭证，原设备登录和旧恢复码失效。切换工号时清掉上一账号的好友和来折缓存，原账号发出的待批折子保留在本地。
2. 工号形如 `DS-482926`，六位后缀排除 0、O、1、I。精确匹配只返回遮蔽的工号、昵称和头像底色。申请可附 20 字验证语，禁止自加或重复申请。收到的申请可同意或拒绝，双方可解除，备注按各自账号保存。
3. 发送范围限申请人本机折子 ID、指定好友 ID、商品名、整数分价格、分类、理由、递交时间和经用户勾选的 JPEG。服务端按申请人和本机折子 ID 去重。断网时待发记录留在本机，重试复用同一个 ID。工资、时薪、心愿罐和本机私人账本不参与同步。
4. 只有指定好友能对 `pending` 来折提交裁决、批语、印章键、角度和时间。落章后等待服务器确认，失败可重发。服务端拒绝修改终态，来件与发件分别拉取增量。应用前台每 5 秒轮询，回前台立即刷新。等待页可下拉或点按重试。
5. 收到结果时核对账号、双方 ID、本机 ID、云端 ID 和原始内容，在事务内写入对应折子和游标。驳回按原罐汇总，重复消息不再入账。换机找回工号不自动恢复申请人的私人账本，缺少原单时不会补造消费或心愿罐。JSON 备份排除账号、好友缓存、云端标识、同步游标、配图和凭证。

### 4.2 双人短口令 v1

外壳为 `【剁手请示折】v1:<payload>.<crc>` 或 `【剁手批复单】v1:<payload>.<crc>`。payload 为紧凑 JSON 数组的 UTF-8 字节转 Base64URL，去掉尾部等号。CRC-32/ISO-HDLC 对 ASCII `Q1:` 或 `R1:` 拼接原 JSON 字节计算，反射多项式 0xEDB88320，初值和终异或均 0xFFFFFFFF，输出 8 位小写十六进制。

| 方向 | 字段顺序 |
| --- | --- |
| Q 请示 | `[requestId,createdMs,title,priceFen,category,reason]`。ID 取 12 个安全随机字节编码成 16 个 Base64URL 字符。品类为 home / tech / food / wear / hobby / other。 |
| R 批复 | `[requestId,requestCrc,decision,comment]`。V 驳回、A 准奏。回复不接受新价格、罐 ID、权益或文件路径。 |

同一笔请示与批复的联调向量

```text
["ABEiM0RVZneImaq7",1797686400000,"华夫饼机",29900,"home","打折等于赚钱"]
【剁手请示折】v1:WyJBQkVpTTBSVlpuZUltYXE3IiwxNzk3Njg2NDAwMDAwLCLljY7lpKvppbzmnLoiLDI5OTAwLCJob21lIiwi5omT5oqY562J5LqO6LWa6ZKxIl0.a6c9e7a1
["ABEiM0RVZneImaq7","a6c9e7a1","V","先借一台试试。"]
【剁手批复单】v1:WyJBQkVpTTBSVlpuZUltYXE3IiwiYTZjOWU3YTEiLCJWIiwi5YWI5YCf5LiA5Y-w6K-V6K-V44CCIl0.9548fafa
```

1. 仅主动粘贴时识别。限制输入 8 KiB，容忍外部文案和口令内空白。多条要求选择。先校验版本、字母表、解码长度（≤1 KiB）和 CRC，再严格解 UTF-8 与 JSON，检查数组长度、整数范围、枚举、标题 1–60 字、理由和批语 ≤120 字，拒绝控制字符。分开提示版本过新、内容残缺、未匹配和已结案。
2. 发出时冻结请求，重发复用 ID。改价、改理由或撤回须作废旧请求。接收方用 guest 处理，重复请求只预览原回复。本人核对商品、批语及判决后确认，冷静中不提前批。CRC 只查传输损坏，Base64URL 可读，双方身份无法认证。口令不含薪资、工时、目标和图片。
3. 同屏交手机走 face，手填批语，不展示申请人的工时。对方没安装时分享请示图，申请人录入回复并标识 proxy「远程代批章」。带工时的图能反推时薪，导出默认显示递交时奶茶单价折算的杯数。本人主动取消隐藏才展示工时，访客只显示奶茶。任何路径都不自动发送微信。

## 5. 一次性赠码与权益

发行方在服务端运行 [发码命令](RELEASE_ANDROID.md#一次性赠码)。渠道为 XHS、KOL 或 GIFT。明码仅导出到仓库外指定目录，服务器 `redemption_codes` 保存 SHA-256 摘要、渠道、批次、状态、绑定账号和核销时刻。

鉴权后调用 `POST /v1/redeem`。在同一写事务中，只有 `status='unused'` 的行能变为已用并绑定工号，同时写入 `entitlements`。首次成功返回 `granted`，本人重试返回 `already_owned` 并同步权益，他人重用返回 `code_used_by_other`，无效或作废返回 `invalid`。全网核销必须指向同一份服务端数据库。

客户端通过 `GET /v1/entitlements` 刷新当前账号权益，校验签名后缓存，断网仍可用。签名私钥只在服务端，客户端可通过 `EXPO_PUBLIC_ENTITLEMENT_KEY` 固定公钥。换机先用恢复码找回工号，再恢复权益。历史离线赠码机制下线，旧用户权益需发行方核验后补发新码。

商户未开通时不展示收款按钮。免费保留无限折子、一个罐、四人格、两枚免费章及带品牌导出。终身正式编制包含多罐、18 枚扩展章、自定义批语、无品牌高清导出与深夜主题。渠道与发行边界见 [GROWTH_NOTES.md](GROWTH_NOTES.md)。

## 6. 四套动效移植映射

Expo 58 下用 RNGH 3 识别手势，Reanimated 4 在 UI 线程驱动变换和 SVG 属性。参数归入 `src/theme/tokens.ts`，停用演示循环、逐帧 React 更新、渐变、辉光与 Skia。弹簧按响应时间 T（秒）和阻尼比 ζ 换算，`m=1, k=(2π/T)², c=4πζ/T`。

| 参考源（references/motions/） | 落点 | 保留与改造 |
| --- | --- | --- |
| `hold-to-confirm-fill-button.tsx` | 法庭双键 | 原 1850 ms 二次缓动改为 650 ms 线性。固定胶囊裁切平移填充层。取消时 320 ms 三次缓出，纸面回弹用 k=220、c=18。 |
| `anvil-impact-shake.tsx` | 落章与印泥 | 保留 260 ms 平方加速、回弹、震屏与弹道。只变换法庭内容层，底纸固定。朱砂、墨绿各预置一层 SVG，圆点和短线各自使用静态墨色，按判决显示对应层，仅更新当前层的 16 颗粒子。 |
| `3d-drum-balance-pop-in.tsx` | 罐余额与月拦截额 | 去掉 Skia 图表，初次挂载显示当前额，整数元不带小数，非整元保留两位。按分拆位、右对齐、模 10 走最短路，等距随金额方向。每位错开 45 ms，T=0.66、ζ=0.58。面间角 80°，半径 0.6 倍字格高，透视为 2 倍格高。 |
| `wallet-stack-card-peek.tsx` | 待批折子 | 按下抬升 12 dp，已展开缩至 0.985。双轴位移均小于 8 dp 算轻点，上拉超过 18 dp 展开，下拉超过 18 dp 收回。阻力位移 `sign(y)·110·(1−1/(1+0.6·abs(y)/110))`。按压、归位弹簧分别取 (0.30,0.70)、(0.56,0.80)，其余卡按序延迟 35 ms。 |

设碰撞后经过 τ 秒，`U=min(宽,0.6×高)`，`E=exp(−7.5τ)`。震屏位移为 `0.05U·E·(0.55sin(83τ+0.6), cos(61τ))`，缩放 `1+0.045exp(−9τ)`，偏转 `0.012E·sin(47τ)` 弧度。最后 40 ms 平滑归零。章体前 220 ms 回弹高度 `7sin(πτ/0.22)exp(−6τ)` dp，碰撞形变取 `q=exp(−16τ)cos(38τ)`，横纵缩放为 `(1+0.06q, 1−0.10q)`。墨滴飞行取 `s=(1−exp(−1.6τ))/1.6`，位移 `(vx·s, 1.6U·τ²−vy·s)`，落回纸面即停。

朱砂只用于驳回章、驳回蓄力、印泥和红头横线。准奏键以墨绿章形呈现充能，飞墨沿用章色，其他绿色仅用于心愿增量和进度尺。章角每次确认随机取 −8° 至 +6°，随批复保存。

## 7. 声画触感时间轴与性能预算

| 自按下起 | 目标事件 |
| --- | --- |
| 0–650 ms | 单指锁定一侧，纸面 1→0.965。0、140、280 ms 轻触感，420、560 ms 中触感。390 ms 起预落章，按 `p²` 从 1.45 缩至 1，满格前不留印。 |
| 650 ms | 满格只提交一次。同帧撞纸、重触感一次、`stamp_thud.wav` 峰值，飞墨扩散，震屏至 910 ms。 |
| 950 ms | 自己的折子被驳回且写库成功后滚数，播放一次 `coin_tick.wav`。引导只演示跳动，随后进主界面。 |
| 1250 ms | 落章后 600 ms 滑出批复预览，配 `paper_flip.wav`。写库慢则推迟成功反馈与预览，失败则撤印、重读并提示重试。 |

提前松手、移出、第二指、失焦或转后台均取消未满格手势。提交后离屏只停反馈，返回以库为准。用单调时钟判定长按，`useReducedMotion()` 下去掉震屏、粒子和位移，保留确认时长及静态结果，读屏提供二次确认。用 `expo-audio` 预载 44.1 kHz、16 位单声道 PCM。`scripts/gen-audio.mjs` 用软饱和处理后归一化，木章、入账和翻纸的峰值分别为 0.96、0.88、0.84。三段有效声音分别为 235、270、275 毫秒，末尾补零至一秒，避免短片段在预加载阶段提前耗尽。音量测试按有效段核算 RMS，另验静音段全零。根布局启用混音。木章双槽轮换，计数声单槽。按下及播放完成后预归零，以首次加载与 seek 完成为准，不依赖滞后的进度读数。就绪时同步触发，200 毫秒内允许补播一次，取消和失焦清除待播请求。静音跳过音轨。触感与音频按越阈事件调度，丢弃过期节拍，硬件缺失不阻断提交。

低端 Android 发布构建连续试盖 20 次，目标 60 Hz 下 UI 帧耗时 P95 ≤16.7 ms。记录声画偏差、取消误触和重复入账次数。超预算先减墨滴（16→8→0），再限制叠卡仅挂载前三张。导出避开撞击帧，两种尺寸串行截图并释放临时位图。
