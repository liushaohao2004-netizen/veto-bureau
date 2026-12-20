# 剁手审批局 V2 联调与部署

首次安装用 Node.js 24 和 npm。App 与 `server/` 各有一份锁文件。服务端使用 Hono、Node 原生 SQLite 和 Ed25519。**所有正式客户端与发码操作必须指向同一个服务、同一份持久化数据库。** 测试库独立，不合并核销历史。

## Windows 双机联调

准备支持 SDK 58 的 Expo Go，分别安装在 V2505A 和一台 Android 模拟器上。真机开启 USB 调试并允许本机连接。启动 Android Studio Device Manager 中的模拟器。以下三个 PowerShell 窗口都先进入项目根目录。

```powershell
Set-Location -LiteralPath 'D:\veto-bureau'
```

**窗口一**安装依赖并启动服务。以后直接运行最后一条即可。默认只监听本机，数据库为 `server/data/bureau.sqlite`。开发密钥在重启后变化，开发版下次联网会刷新权益签名。

```powershell
node --version
npm ci
npm --prefix server ci
npm run server:dev
```

**窗口二**启动 Metro。开发版默认地址与下例相同。切换地址需重启 Metro 并重新加载两端。

```powershell
$env:EXPO_PUBLIC_API_URL = 'http://127.0.0.1:8787'
npx expo start --go --localhost --port 8093
```

**窗口三**检查设备、转发两个端口、打开 App。仅选择状态为 `device` 的 V2505A 和一台模拟器。若有多台模拟器，保留目标设备在线或将 `$emu` 设为对应序列号。USB 重连后重做转发。

```powershell
$adb = (Get-Command adb.exe -ErrorAction SilentlyContinue).Source
if (!$adb) { $adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe' }
Invoke-RestMethod http://127.0.0.1:8787/health
& $adb devices -l
$ids = @(& $adb devices | ForEach-Object { if ($_ -match '^(\S+)\s+device$') { $Matches[1] } })
$phone = @($ids | Where-Object { $_ -notlike 'emulator-*' -and ((& $adb -s $_ shell getprop ro.product.model) -join '').Trim() -eq 'V2505A' })
$emu = @($ids | Where-Object { $_ -like 'emulator-*' })
if ($phone.Count -ne 1 -or $emu.Count -ne 1) { throw '请确认 V2505A 已授权，且只连接一台模拟器' }
foreach ($id in @($phone[0], $emu[0])) {
  & $adb -s $id reverse tcp:8787 tcp:8787
  & $adb -s $id reverse tcp:8093 tcp:8093
  & $adb -s $id shell am start -a android.intent.action.VIEW -d 'exp://127.0.0.1:8093' -p host.exp.exponent
}
```

### 两人互批与一次性核销

1. 两端完成引导，为两个测试工号分别保存仅出现一次的换机恢复码。A 点「好友」复制名片，B 在「好友」输入 A 的完整工号，核对脱敏结果后提交申请。A 下拉刷新并同意。点好友可设私有备注。
2. A 从批阅台递一张 12.88 元的测试折子，选「交给好友批」和 B，再点「发给 TA 审批」。配图需另行勾选。B 点「好友发来 1 张待批折子」，写批语、选印章、长按驳回。A 无需录入，前台约 5 秒内或回到前台后应出现结案提示。核对章、角度、批语和原罐增加的 12.88 元。下拉两次确认金额不变。再试一次准奏，余额应不变。
3. 只断开 A 的后端转发，保留 Metro。递交后应显示等待送达。恢复转发并点「重试同步」，B 只收到一张。审批方断网时不提前结案，联网后可重发。完全离线仍可使用本地、面对面或口令。

```powershell
& $adb -s $phone[0] reverse --remove tcp:8787
# 先在手机递交，确认等待送达后再执行下一行
& $adb -s $phone[0] reverse tcp:8787 tcp:8787
```

4. 窗口三生成一枚**本地测试码**。若自行指定过 `DB_PATH`，两个窗口必须使用同一个绝对路径。CLI 只打印数量和文件名，请在仓库外的私人目录查看文件，不在终端、截图或聊天中展示明码。

```powershell
$out = Join-Path $HOME '剁手审批局-联调赠码'
New-Item -ItemType Directory -Path $out -Force | Out-Null
npm run gift -- --channel GIFT --campaign local_test --count 1 --out "$out"
```

5. A 在「审批局 → 终身正式编制」兑换，B 输入同一枚码，应提示「这枚兑换码已被其他账号使用」。A 关闭服务后重开 App，已验证权益仍可用。重启服务，保存 B 的恢复码，再在 B 端用「好友 → 用恢复码找回账号」输入 A 的恢复码。核对原工号、好友、编制，保存新恢复码。原登录及旧恢复码失效。换机不迁移私人账本，须另行导出和恢复 JSON。旧版静态码已停用，历史权益需发行方核验补发。

## 国内轻量机快速部署

准备一台已安装 Docker Engine、Compose v2 和 OpenSSL 的 Linux 主机，域名解析到该机，开放 TCP 80、443。按需开放 UDP 443，禁止公网访问 8787。预先完成域名、备案和渠道要求。镜像与 npm 源可用时，下列步骤通常只需几分钟。证书签发和镜像下载时间取决于网络。[Caddy 反向代理说明](https://caddyserver.com/docs/quick-starts/reverse-proxy)

**上传最小服务包。** 在项目根目录的 PowerShell 运行，把 SSH 账号与主机替换为自己的。下例使用有管理权限的账号。打包清单不包含测试库、赠码、环境文件或密钥。

```powershell
$remote = 'root@your-server'
$bundle = Join-Path $env:TEMP 'bureau-server.tar.gz'
tar -czf $bundle -C server package.json package-lock.json Dockerfile .dockerignore compose.yaml Caddyfile src scripts/issue-codes.mjs
scp $bundle "${remote}:/tmp/bureau-server.tar.gz"
ssh $remote
```

**首次部署。** 在 Linux 管理员终端将域名改成自己的。签名私钥只生成一次，数据目录与私钥独立于镜像。容器以 UID 1000 运行。再次发布只需解包新版本并执行最后三行。

```bash
set -eu
umask 077
install -d -m 700 /srv/veto /srv/veto/server /srv/veto/keys
install -d -m 700 -o 1000 -g 1000 /srv/veto/data /srv/veto/out
cd /srv/veto/server
tar -xzf /tmp/bureau-server.tar.gz
if [ ! -e /srv/veto/keys/entitlement.pem ]; then
  openssl genpkey -algorithm Ed25519 -out /srv/veto/keys/entitlement.pem
fi
chown root:1000 /srv/veto/keys/entitlement.pem
chmod 440 /srv/veto/keys/entitlement.pem
cat > .env <<'ENV'
DOMAIN=api.example.cn
SERVER_DATA_DIR=/srv/veto/data
SERVER_SIGNING_KEY=/srv/veto/keys/entitlement.pem
ENV
docker compose up -d --build --wait
docker compose ps
curl -fsS --retry 8 --retry-all-errors --retry-delay 3 "https://$(sed -n 's/^DOMAIN=//p' .env)/health"
```

预期返回 `{"ok":true}`。Caddy 管理证书，应用仅在内部网络监听。独立运行也可在 `server/` 执行 `npm ci --omit=dev`，设置 `SIGNING_KEY_PATH`、`DB_PATH`、`HOST`、`PORT` 后执行 `npm start`，需自行提供 HTTPS 和守护进程。

**正式发码。** 在 `/srv/veto/server` 运行。渠道可选 XHS、KOL 或 GIFT，每批 1 至 10000 枚。明码只写入 `/srv/veto/out`，数据库只保存摘要。私下交付并妥善保管，勿提交仓库。不要用多个数据库副本并行核销。

```bash
docker compose run --rm --no-deps -v /srv/veto/out:/out app node scripts/issue-codes.mjs --channel XHS --campaign spring --count 20 --out /out
```

**客户端连接。** 在打包环境设置 `EXPO_PUBLIC_API_URL=https://你的域名`，无需附加 `/v1`。正式构建不接受 HTTP，留空仅单机可用。可额外把 `EXPO_PUBLIC_ENTITLEMENT_KEY` 固定为 Ed25519 公钥的 JWK `x` 值（32 字节 base64url，无填充）。以下命令只输出公钥。未固定时，客户端通过 HTTPS 初次获取并用 [SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/) 将公钥与登录令牌绑定到服务和工号。不要把私钥、登录令牌或恢复码放进任何 `EXPO_PUBLIC_*` 变量。重新构建见 [Android 发行说明](RELEASE_ANDROID.md)。

```bash
docker compose exec -T app node -e "const fs=require('node:fs'),c=require('node:crypto');console.log(c.createPublicKey(fs.readFileSync(process.env.SIGNING_KEY_PATH)).export({format:'jwk'}).x)"
```

**运维。** 单机持久库为 `/srv/veto/data/bureau.sqlite`。定期用 SQLite 的在线备份能力备份并加密保管，密钥单独备份。不要只复制正在写入的主文件或直接回滚到过期核销库，以免丢失已用状态。迁机时先停止旧服务写入，核对恢复后的工号和核销记录，再切换域名。上线前配置入口限流、磁盘告警和数据留存策略，关闭请求体、鉴权头与工号查询参数日志。
