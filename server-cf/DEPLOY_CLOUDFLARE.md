# 剁手审批局 V2 · Cloudflare 五分钟部署

以下命令使用 Windows PowerShell，建议安装最新的 Node.js 24 LTS（至少 24.4）。准备好 Cloudflare 免费账号。首次授权、域名接入和证书生效可能需要额外时间。

正式库与 `server/` 的 USB 联调库完全独立。接口和签名格式相同，数据不会自动迁移。测试账号、恢复码、兑换码也不会自动成为正式数据。所有正式客户端应连到同一套 Worker、同一个 D1 库。

## 1. 登录并创建正式库

```powershell
Set-Location -LiteralPath 'D:\veto-bureau\server-cf'
npm ci
npx wrangler login
npx wrangler whoami
npx wrangler d1 create veto-bureau-db --update-config=false
```

浏览器里同意登录后，核对账号。已有同名正式库就用 `npx wrangler d1 list` 查看它的 UUID。打开 `wrangler.toml`，去掉 `database_id` 行前面的 `#`，填入刚才的 UUID，保留一份 `[[d1_databases]]` 配置。

```toml
[[d1_databases]]
binding = "DB"
database_name = "veto-bureau-db"
database_id = "替换成创建结果里的 UUID"
migrations_dir = "migrations"
```

## 2. 建表

```powershell
npx wrangler d1 migrations apply veto-bureau-db --remote
npx wrangler d1 migrations list veto-bureau-db --remote
```

确认库名后输入 `y`。首次应看到 `0001_init.sql` 成功，第二条命令应显示没有待执行迁移。以后更新服务先应用新增迁移。详见 [Wrangler D1 命令](https://developers.cloudflare.com/workers/wrangler/commands/d1/)。

## 3. 首次设置签名密钥

先确认 `veto-bureau-api` 没有在用的正式签名密钥。**以下管道只在首次开局运行一次**。如果用的是 Windows PowerShell 5.1，可在 PowerShell 中运行同一行，保持标准错误与标准输出分开。

```powershell
node scripts/gen-key.mjs --pipe | npx wrangler secret put ENTITLEMENT_SIGNING_SEED
npx wrangler secret list
```

生成器用标准输出把 32 字节种子的 base64url 值直接交给 Wrangler，在终端单独显示 `EXPO_PUBLIC_ENTITLEMENT_KEY=…`。记下这行**公钥**，它是 Ed25519 JWK 的 `x`。首次提示创建同名 Worker 时确认创建。看到上传成功且列表有 `ENTITLEMENT_SIGNING_SEED` 后再继续。

不要用 `2>&1` 合并输出，不要记录管道、把种子写到文件或放进客户端。直接执行 `npm run keygen` 只会显示用法。重复生成会改变公钥，旧版 App 固定的公钥将无法验签。日常部署跳过本步。[Workers Secret 说明](https://developers.cloudflare.com/workers/configuration/secrets/)

## 4. 部署与绑定域名

```powershell
npx wrangler deploy
$api = 'https://veto-bureau-api.替换为你的子域.workers.dev'
Invoke-RestMethod "$api/health"
```

用实际输出的 HTTPS 地址替换示例。首次按提示设置 `workers.dev` 子域，探活应显示 `ok = True`。没有自有域名时可以继续用这个地址。

已有域名须在同一 Cloudflare 账号下启用。进入 **Workers & Pages → veto-bureau-api → Settings → Domains & Routes → Add → Custom Domain**，填写空闲的子域名，例如 `api.example.com`。等证书生效后重测。已有 CNAME 的主机名请另选空闲名称。详见 [自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)。

```powershell
$api = 'https://api.example.com'
Invoke-RestMethod "$api/health"
```

## 5. 配置 App

把 `$api` 设为最终使用的域名，末尾不加 `/v1`。在同一 PowerShell 窗口里设置两个公开变量。公钥为上一步记录的 43 个字符，不含等号前的变量名。

```powershell
$env:EXPO_PUBLIC_API_URL = $api
$env:EXPO_PUBLIC_ENTITLEMENT_KEY = '替换为生成器显示的公钥'
if ($env:EXPO_PUBLIC_ENTITLEMENT_KEY -notmatch '^[A-Za-z0-9_-]{43}$') { throw '请核对公钥' }
Set-Location -LiteralPath 'D:\veto-bureau'
npx expo start --clear
```

正式构建环境也要配置这两个公开变量。App 会按域名和公钥校验会话，建议上线前固定域名。可用两台测试设备注册、互加好友、递折并盖章，确认自动回传。`/health` 只检查路由存活，注册和领取权益才能覆盖 D1 与签名配置。

## 6. 正式发码

另开 PowerShell。选一个只有你可访问、位于仓库外的本机目录，每批用独立活动名。以下命令会写入**正式库**。

```powershell
Set-Location -LiteralPath 'D:\veto-bureau\server-cf'
$out = 'D:\审批局正式赠码'
New-Item -ItemType Directory -Path $out -Force | Out-Null
npm run gift -- --channel XHS --campaign launch_001 --count 20 --out "$out" --remote
npx wrangler d1 execute veto-bureau-db --remote --command "SELECT status,count(*) AS n FROM redemption_codes WHERE channel='XHS' AND campaign='launch_001' GROUP BY status"
```

- 渠道选 `XHS`、`KOL` 或 `GIFT`。活动名限 1–64 个字母、汉字、数字、点号、下划线或短横线。每批 1–10000 枚。`--out` 必须是已存在、可写的仓库外绝对目录。
- 省略目标开关时默认 `--local`，不能同时传 `--local` 与 `--remote`。本机 USB 版的发码脚本只写旧服务本机库。
- 脚本把 SHA-256 摘要和批次信息写入临时 SQL，Wrangler 执行后立即清理。收到成功回执后才写出明码文本，终端只显示数量和文件名。请妥善保管，无法从 D1 找回明码。大批量远程导入安排在低峰时段。
- 网络中断或磁盘写入失败时，先用上面的统计命令查批次，勿分发不完整文件。若已入库却丢失明码，核实活动名唯一并确认未分发后，按渠道和活动名将该批 `unused` 记录标为 `revoked`，再用新活动名签发。数据库和文件系统无法一起回滚。
- 验收可留一枚内部测试码。账号甲首次领取应为 `granted`，甲重试为 `already_owned`，乙使用同码为 `code_used_by_other`。甲换机恢复后仍应有权益。核销和授权使用同一个 [D1 批事务](https://developers.cloudflare.com/d1/worker-api/d1-database/)。

## 本地验证与免费额度

```powershell
Set-Location -LiteralPath 'D:\veto-bureau\server-cf'
npm test
npm run typecheck
npx wrangler deploy --dry-run
npx wrangler d1 migrations apply veto-bureau-db --local
```

契约测试会直接加载仓库内的客户端验签函数及 `server/` 的对照实现，要求根项目和 `server/` 已装各自的依赖。Worker 部署包独立。`npm run dev` 使用 `127.0.0.1:8788`，现有 USB 服务保持 `8787`。本地账号接口需要单独的测试种子，不能复用正式 Secret。自动化测试会临时生成种子，无需登录。

免费计划有配额。按 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)，每天 10 万请求，每次调用 10 毫秒 CPU。按 [D1 计费](https://developers.cloudflare.com/d1/platform/pricing/) 和 [数据库限制](https://developers.cloudflare.com/d1/platform/limits/)，每天读 500 万行、写 10 万行，单库 500 MB。轮询、索引和配图都消耗额度。上线后查看请求量、CPU、读写行数和存储，按需对注册、恢复和核销入口限流。免费额度内无需付费，自有域名注册费另计。
