#!/usr/bin/env node
/**
 * 打包云同步一键部署工具包：abbey-road/dist/Allegro-CloudSync-v<APP_VERSION>.zip
 *
 * 包含当前版本最新的 worker.js + schema.sql + deploy.js + Win/Mac 双击入口 + README.txt。
 * 不含任何私有密钥或个人账号信息。
 *
 * 用法：node tools/make-cloudsync-zip.js
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const corePath = path.join(root, 'app', 'js', 'core.js');
const coreSrc = fs.readFileSync(corePath, 'utf8');
const m = /APP_VERSION\s*=\s*'([^']+)'/.exec(coreSrc);
if (!m) {
  throw new Error('无法从 app/js/core.js 读取 APP_VERSION');
}
const ver = m[1];
const pkgName = 'Allegro-CloudSync-v' + ver;
const outZip = path.join(root, 'dist', pkgName + '.zip');

const cfDir = path.join(root, 'tools', 'cloudflare');
const deploySrcPath = path.join(cfDir, 'deploy-cloudsync.js');
const workerSrcPath = path.join(cfDir, 'worker.js');
const schemaSrcPath = path.join(cfDir, 'schema.sql');

const stageBase = fs.mkdtempSync(path.join(os.tmpdir(), 'allegro-cs-'));
const stageDir = path.join(stageBase, pkgName);
fs.mkdirSync(stageDir, { recursive: true });

try {
  fs.copyFileSync(deploySrcPath, path.join(stageDir, 'deploy.js'));
  fs.copyFileSync(workerSrcPath, path.join(stageDir, 'worker.js'));
  fs.copyFileSync(schemaSrcPath, path.join(stageDir, 'schema.sql'));

  const batContent = [
    '@echo off',
    'chcp 65001 >nul',
    'cd /d "%~dp0"',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo [ERROR] 未检测到 Node.js，请先前往 https://nodejs.org 安装 LTS 版本后再运行。',
    '  pause',
    '  exit /b 1',
    ')',
    'node "%~dp0deploy.js" %*',
    'echo.',
    'pause',
    ''
  ].join('\r\n');
  fs.writeFileSync(path.join(stageDir, 'deploy-win.bat'), batContent, 'utf8');

  const cmdContent = [
    '#!/bin/bash',
    'cd "$(dirname "$0")" || exit 1',
    'if ! command -v node >/dev/null 2>&1; then',
    '  echo "[错误] 未检测到 Node.js，请先安装 Node.js（https://nodejs.org）后再运行。"',
    '  read -r -p "按回车键退出..."',
    '  exit 1',
    'fi',
    'node "./deploy.js" "$@"',
    'echo ""',
    'read -r -p "按回车键关闭..."',
    ''
  ].join('\n');
  const cmdOut = path.join(stageDir, 'deploy-mac.command');
  fs.writeFileSync(cmdOut, cmdContent, 'utf8');
  fs.chmodSync(cmdOut, 0o755);

  const readmeContent = [
    'Allegro 云同步后端一键部署工具包 (v' + ver + ')',
    '================================================',
    '',
    '一、运行环境',
    '  需要本机已安装 Node.js（推荐 18 LTS 或更高版本，https://nodejs.org）。',
    '  脚本零第三方依赖，仅调用 Cloudflare 官方 REST API，不会将你的 API Token 写入任何文件。',
    '',
    '二、准备 Cloudflare API Token（最小权限）',
    '  1. 登录 https://dash.cloudflare.com/profile/api-tokens',
    '  2. 点 Create Token → Create Custom Token',
    '  3. 添加以下 Account 权限：',
    '       - Account Settings : Read',
    '       - D1               : Edit',
    '       - Cloudflare Pages : Edit   （若改用 --target workers 则改为 Workers Scripts : Edit）',
    '  4. 创建并复制生成的 Token。',
    '',
    '三、开始部署（首次部署 & 无损升级通用）',
    '  - Windows：双击 deploy-win.bat，按提示粘贴 API Token。',
    '  - macOS  ：双击 deploy-mac.command（首次如提示未签名，右键 -> 打开），按提示粘贴 API Token。',
    '  - 命令行 ：CF_TOKEN=你的Token node deploy.js',
    '',
    '  脚本会自动完成：',
    '  1. 自动识别或新建 D1 数据库并执行幂等 schema.sql 建表；',
    '  2. 检查 Pages 项目（*.pages.dev，国内网络直连稳定）：',
    '     - 若账号内已有绑定好数据库与 SYNC_TOKEN 的项目：自动无损升级，仅更新 _worker.js，绝不覆盖现有令牌；',
    '     - 若为全新账号：自动创建唯一名称的 Pages 项目（allegro-sync-xxxx）、生成随机 64 位 SYNC_TOKEN 并完成绑定；',
    '  3. 部署完成后自动探测 /health 与 /state 401 鉴权，确认可用。',
    '',
    '四、安全提示',
    '  部署完成后，建议回到 Cloudflare 控制台删除这次创建的临时 API Token。',
    '  数据在客户端通过 AES-256-GCM 端到端加密后上传，Cloudflare 与服务端均无法读取明文。',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(stageDir, 'README.txt'), readmeContent, 'utf8');

  fs.mkdirSync(path.dirname(outZip), { recursive: true });
  if (fs.existsSync(outZip)) { fs.unlinkSync(outZip); }
  execFileSync('zip', ['-rq', outZip, pkgName], { cwd: stageBase });

  const stat = fs.statSync(outZip);
  console.log('已生成云同步自动部署包：' + outZip + ' (' + Math.round(stat.size / 1024) + ' KB)');
} finally {
  fs.rmSync(stageBase, { recursive: true, force: true });
}
