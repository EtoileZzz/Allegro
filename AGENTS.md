# AGENTS.md — 这个仓库给后续 agent 的硬规矩

代码在 `abbey-road/`。交付物（APK / EXE / src.zip）从 `abbey-road/dist/` 出，签名密钥在
`_build/allegro.keystore`（口令只在 `abbey-road/android/build.local.ps1`，**永远不要**让它进任何压缩包）。

## 交差前按改动范围分级验证（默认从快到慢）

1. **日常改动（必跑，约 2 秒）**：
   ```
   cd abbey-road
   node tools/verify-compat-static.js      # 主静态回归（249 条，含 ES5/CSS/三端契约）
   ```
2. **改动同步 / 云端 / 报告 / 提醒等逻辑时补跑（按需选跑）**：
   ```
   node tools/verify-sync.js               # 配置同步
   node tools/verify-whisper-sync.js       # 日记云同步
   ```
3. **改动界面与交互流程时补跑（约 35 秒）**：
   ```
   node tools/verify-whisper-e2e.js        # 真浏览器点一遍，控制台 0 error，截图写到 shots-whisper-e2e/
   ```
4. **仅发正式版或修改测试/核心回归保护逻辑时才按需跑**：
   ```
   node tools/verify-mutations.js          # 静态与同步变异测试（--e2e 仅在大幅改动 E2E 时使用）
   ```

所跑项必须全绿。

## 规则表

| 规则 | 由什么拦住 |
|---|---|
| 默认仅本地提交，**不要**主动推送 `main`（除非用户明确要求） | 提交前确认仅 `git commit`，不执行 `git push origin main` |
| 交差前跑通对应层级测试 | 上述分级命令；改动覆盖的那几项有任何非 0 就重做 |
| 改了用户看得见的流程，附真浏览器截图 | `verify-whisper-e2e.js` → `shots-whisper-e2e/*.png`（控制台 error 直接判失败） |
| 修改回归保护或发正式版时验证防退化 | `verify-mutations.js`（按需运行，不再作为每次小改的强制项） |
| 新表/新命名空间必须有 rev 0 种子行 | `schema.sql` 里 `INSERT OR IGNORE` + `verify-whisper-sync.js` R3/R19 |
| 浏览器端拼请求头，别自己拼对象 | `apiCall(method, path, body, ifMatch)` 第 4 个参数只传数字版本号；`verify-whisper-sync.js` R2 |
| 覆盖层（fixed overlay）自己吃返回键 | `AR.Whisper.handleBack()` + `boot.js` 里最先判断；`verify-whisper-e2e.js` 的两条返回用例 |
| 删重复函数前先确认没把隔壁函数一起删掉 | `verify-whisper-e2e.js` 第一步就查 `__whisper` 是否存在 |
| src.zip 只从 `make-src-zip.js` 的暂存目录压 | 该脚本会挡私人路径；不要直接压工作目录（曾经把 `build.local.ps1` 压进过公开 release） |

## 后台知识点（踩过的坑）

- 云端 D1 的 `blob_state` / `state` 靠 `UPDATE ... WHERE rev = ?` 做 CAS；表里没有那一行时永远 0 行受影响 → 客户端收到 409，第一次上传就死。补行在 Worker 里做（`INSERT OR IGNORE`），`schema.sql` 里也留种子行。
- 部署 Worker 用 `tools/cloudflare/update-worker.js`：它带 `keep_bindings: ['secret_text']`，不带的话 Cloudflare 会把 `SYNC_TOKEN` 绑定删掉，所有客户端立刻 401。部署后脚本会回头核对绑定。
- 线上 D1 运维：`tools/cloudflare/check-blob-state.js`（需要 `CF_TOKEN` 环境变量，只读核对 + 打印现状）。
- 版本号只用 `node tools/bump-version.js <version> <versionCode>` 改，别手改单处。
