#!/usr/bin/env node
/**
 * Abbey Road · 云同步后端自动部署脚本（零依赖，支持首次部署 & 无损升级）
 *
 * 默认部署到 Cloudflare Pages（*.pages.dev 国内网络可用），也支持 --target workers。
 * 自动检测已有 D1 / 项目与 SYNC_TOKEN：已部署过则走无损升级路径，绝不覆盖现有 SYNC_TOKEN。
 *
 * 用法：
 *   node deploy-cloudsync.js                  （交互式安全输入 API Token）
 *   CF_TOKEN=xxx node deploy-cloudsync.js     （从环境变量读取 Token）
 *
 * 可选参数 / 环境变量：
 *   --target pages|workers   部署目标（默认 pages）
 *   --project <name>         Pages 项目名或 Worker 脚本名（默认自动识别已有项目；新建自动生成唯一名）
 *   --db <name>              D1 数据库名（默认复用已有库，或新建 allegro-sync）
 *   --account <id|name>      多账号时指定 Cloudflare 账号（或设 CF_ACCOUNT）
 *   --subdomain <name>       Workers 模式下的 workers.dev 子域
 *   --dry                    仅预览计划，不发写请求（或设 DRY=1）
 *   SYNC_TOKEN=<hex>         仅在首次部署或刻意更换访问令牌时指定
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const readline = require('readline');

const API_HOST = 'api.cloudflare.com';
const API_BASE = '/client/v4';
const APP_ORIGIN = 'https://abbeyroad.local';
const REQUIRED_TABLES = ['state', 'history', 'blob_state', 'blob_history', 'whisper_media', 'pocket_chunks'];

class FatalError extends Error {}

function splitSqlStatements(sql) {
  const clean = String(sql || '')
    .split(/\r?\n/)
    .filter((l) => !/^\s*--/.test(l))
    .join('\n');
  return clean.split(';').map((s) => s.trim()).filter(Boolean);
}

function parseArgs(argv) {
  const opts = {
    target: (process.env.TARGET || 'pages').toLowerCase(),
    project: (process.env.PROJECT || '').trim(),
    db: (process.env.DB_NAME || '').trim(),
    account: process.env.CF_ACCOUNT || '',
    subdomain: (process.env.SUBDOMAIN || 'allegro').toLowerCase(),
    dry: process.env.DRY === '1',
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') { opts.help = true; }
    else if (a === '--dry') { opts.dry = true; }
    else if (a === '--target' && argv[i + 1]) { opts.target = String(argv[++i]).toLowerCase(); }
    else if (a === '--project' && argv[i + 1]) { opts.project = String(argv[++i]).trim(); }
    else if (a === '--db' && argv[i + 1]) { opts.db = String(argv[++i]).trim(); }
    else if (a === '--account' && argv[i + 1]) { opts.account = String(argv[++i]).trim(); }
    else if (a === '--subdomain' && argv[i + 1]) { opts.subdomain = String(argv[++i]).trim().toLowerCase(); }
  }
  return opts;
}

function promptHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new FatalError('非交互终端缺少 CF_TOKEN。请先设置环境变量 CF_TOKEN 或 CLOUDFLARE_API_TOKEN。'));
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    const origWrite = rl._writeToOutput;
    rl._writeToOutput = function (str) {
      if (muted) {
        if (str === '\r\n' || str === '\n' || str === '\r') { origWrite.call(rl, '\n'); }
        return;
      }
      origWrite.call(rl, str);
    };
    rl.question(question, (ans) => {
      muted = false;
      rl.close();
      resolve(String(ans || '').trim());
    });
    muted = true;
  });
}

function httpJson(token, method, p, body, headers, dry) {
  if (dry && method !== 'GET') {
    console.log('  [dry] ' + method + ' ' + p);
    return Promise.resolve({ status: 200, body: { success: true, result: null }, text: '' });
  }
  return new Promise((resolve, reject) => {
    const h = Object.assign({ Authorization: 'Bearer ' + token }, headers || {});
    let payload = null;
    if (body !== undefined && body !== null) {
      payload = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8');
      if (!h['Content-Type']) { h['Content-Type'] = 'application/json'; }
      h['Content-Length'] = payload.length;
    }
    const r = https.request({
      hostname: API_HOST,
      path: API_BASE + p,
      method: method,
      headers: h
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        let j = null;
        try { j = txt ? JSON.parse(txt) : null; } catch (e) { }
        resolve({ status: res.statusCode, body: j, text: txt });
      });
    });
    r.on('error', reject);
    r.setTimeout(30000, () => r.destroy(new Error('请求超时: ' + method + ' ' + p)));
    if (payload) { r.write(payload); }
    r.end();
  });
}

async function api(token, method, p, body, headers, dry) {
  const res = await httpJson(token, method, p, body, headers, dry);
  if (res.status < 200 || res.status >= 300 || (res.body && res.body.success === false)) {
    const errs = (res.body && res.body.errors) ? JSON.stringify(res.body.errors) : (res.text || '').slice(0, 300);
    let hint = '';
    if (res.status === 401 || res.status === 403) {
      hint = '（请确认 Cloudflare API Token 未过期且具备 Account Settings:Read、D1:Edit、Cloudflare Pages:Edit/Workers Scripts:Edit 权限）';
    }
    const err = new Error(method + ' ' + p + ' → HTTP ' + res.status + ' ' + errs + hint);
    err.status = res.status;
    err.data = res.body;
    throw err;
  }
  return res.body || {};
}

function httpProbe(targetUrl, method, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const r = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: method || 'GET',
      headers: headers || {}
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    r.on('error', reject);
    r.setTimeout(15000, () => r.destroy(new Error('探测超时: ' + targetUrl)));
    r.end();
  });
}

function multipart(parts) {
  const boundary = '----abbeyroad' + crypto.randomBytes(12).toString('hex');
  const chunks = [];
  for (const p of parts) {
    chunks.push(Buffer.from('--' + boundary + '\r\n'));
    let disp = 'Content-Disposition: form-data; name="' + p.name + '"';
    if (p.filename) { disp += '; filename="' + p.filename + '"'; }
    chunks.push(Buffer.from(disp + '\r\n'));
    if (p.contentType) { chunks.push(Buffer.from('Content-Type: ' + p.contentType + '\r\n')); }
    chunks.push(Buffer.from('\r\n'));
    chunks.push(Buffer.isBuffer(p.data) ? p.data : Buffer.from(String(p.data), 'utf8'));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from('--' + boundary + '--\r\n'));
  return { body: Buffer.concat(chunks), boundary };
}

function printTokenHelp(target) {
  console.log('\n首次获取 Cloudflare API Token 指引（仅需临时使用，部署完即可删除）：');
  console.log('  1. 打开 https://dash.cloudflare.com/profile/api-tokens → Create Token → Create Custom Token');
  console.log('  2. 勾选以下最小权限（Account 级别）：');
  console.log('     · Account Settings : Read');
  console.log('     · D1               : Edit');
  if (target === 'workers') {
    console.log('     · Workers Scripts  : Edit');
  } else {
    console.log('     · Cloudflare Pages : Edit');
  }
  console.log('  3. 创建后复制 Token 粘贴到下方（输入过程不会在屏幕显示）。\n');
}

async function resolveAccount(token, want) {
  const accs = await api(token, 'GET', '/accounts?per_page=50');
  const list = accs.result || [];
  if (!list.length) {
    throw new FatalError('当前 API Token 看不到任何 Cloudflare 账号，请检查 Token 权限及 Account Resources。');
  }
  if (want) {
    const q = want.toLowerCase();
    const matched = list.find((a) => String(a.id).toLowerCase() === q || String(a.name || '').toLowerCase().includes(q));
    if (!matched) {
      throw new FatalError('找不到指定账号：' + want + '（可用账号：' + list.map((a) => a.name + '[' + a.id + ']').join(', ') + '）');
    }
    return matched;
  }
  return list[0];
}

async function ensureDatabase(token, aid, wantDbName, schemaSql, dry) {
  const dbs = await api(token, 'GET', '/accounts/' + aid + '/d1/database?per_page=100');
  const list = dbs.result || [];
  let db = null;
  let targetDbName = wantDbName;
  if (wantDbName) {
    db = list.find((d) => d.name === wantDbName) || null;
  } else {
    db = list.find((d) => d.name === 'abbeyroad-sync') || list.find((d) => d.name === 'allegro-sync') || null;
    targetDbName = db ? db.name : 'allegro-sync';
  }
  let dbId = db ? (db.uuid || db.id) : '';
  if (dbId) {
    console.log('2) 复用已有 D1 数据库：' + targetDbName + ' (' + dbId + ')');
  } else {
    const created = await api(token, 'POST', '/accounts/' + aid + '/d1/database', { name: targetDbName }, null, dry);
    const r = created.result || {};
    dbId = r.uuid || r.id || 'dry-db-id';
    console.log('2) 已新建 D1 数据库：' + targetDbName + ' (' + dbId + ')');
  }

  const stmts = splitSqlStatements(schemaSql);
  console.log('3) 同步 D1 表结构（' + stmts.length + ' 条幂等 SQL）…');
  for (const sql of stmts) {
    await api(token, 'POST', '/accounts/' + aid + '/d1/database/' + dbId + '/query', { sql }, null, dry);
  }

  if (!dry) {
    const check = await api(token, 'POST', '/accounts/' + aid + '/d1/database/' + dbId + '/query',
      { sql: "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name" });
    const names = ((check.result && check.result[0] && check.result[0].results) || []).map((x) => x.name);
    for (const t of REQUIRED_TABLES) {
      if (names.indexOf(t) < 0) {
        throw new FatalError('建表后缺少必要表：' + t + '（现有：' + names.join(',') + '）');
      }
    }
    const seed = await api(token, 'POST', '/accounts/' + aid + '/d1/database/' + dbId + '/query',
      { sql: "SELECT rev FROM blob_state WHERE ns = 'whisper'" });
    const seedRows = (seed.result && seed.result[0] && seed.result[0].results) || [];
    if (!seedRows.length) {
      throw new FatalError("D1 缺少 blob_state['whisper'] 种子行");
    }
    console.log('   表与种子行校验通过：' + names.filter((n) => REQUIRED_TABLES.indexOf(n) >= 0).join(', '));
  }
  return dbId;
}

async function verifyLiveEndpoint(baseUrl) {
  console.log('\n6) 等待边缘节点生效并验收 ' + baseUrl + ' ...');
  let optOk = false;
  let healthOk = false;
  let allowMethods = '';
  let allowHeaders = '';
  let healthBody = '';

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const opt = await httpProbe(baseUrl + '/health', 'OPTIONS', { Origin: APP_ORIGIN });
      allowMethods = String(opt.headers['access-control-allow-methods'] || '');
      allowHeaders = String(opt.headers['access-control-allow-headers'] || '');
      const h = await httpProbe(baseUrl + '/health', 'GET', { Origin: APP_ORIGIN });
      healthBody = h.text;
      let hj = null;
      try { hj = JSON.parse(h.text); } catch (e) { }
      if (opt.status === 204
        && allowMethods.indexOf('DELETE') >= 0
        && /If-None-Match/i.test(allowHeaders)
        && h.status === 200 && hj && hj.ok === true && hj.db === true) {
        optOk = true;
        healthOk = true;
        break;
      }
      console.log('   等待生效 (' + (i + 1) + '/15): OPTIONS=' + opt.status + ' GET=' + h.status + ' ' + healthBody.slice(0, 80));
    } catch (e) {
      console.log('   等待生效 (' + (i + 1) + '/15): ' + e.message);
    }
  }

  if (!optOk || !healthOk) {
    throw new FatalError('线上验收未通过：Allow-Methods=' + allowMethods + ' Allow-Headers=' + allowHeaders + ' health=' + healthBody.slice(0, 160));
  }

  const pState = await httpProbe(baseUrl + '/state', 'GET', { Origin: APP_ORIGIN });
  const pMedia = await httpProbe(baseUrl + '/blob/whisper/media', 'GET', { Origin: APP_ORIGIN });
  if (pState.status !== 401 || pMedia.status !== 401) {
    throw new FatalError('鉴权检查未返回 401：/state=' + pState.status + ' /blob/whisper/media=' + pMedia.status);
  }
  return { allowMethods, allowHeaders, healthBody, unauthState: pState.status, unauthMedia: pMedia.status };
}

async function resolvePagesProject(token, aid, wantProject, dbId) {
  if (wantProject) { return wantProject; }
  const res = await api(token, 'GET', '/accounts/' + aid + '/pages/projects');
  const projs = res.result || [];
  const byDb = projs.find((p) => {
    const cfg = p && p.deployment_configs && p.deployment_configs.production;
    return cfg && cfg.d1_databases && cfg.d1_databases.DB && cfg.d1_databases.DB.id === dbId;
  });
  if (byDb && byDb.name) { return byDb.name; }
  const byName = projs.find((p) => p && (p.name === 'abbeyroad-sync' || /^allegro-sync/i.test(p.name)));
  if (byName && byName.name) { return byName.name; }
  return 'allegro-sync-' + crypto.randomBytes(2).toString('hex');
}

async function deployPages(token, aid, opts, dbId, workerSrc, customSyncToken) {
  const projectName = await resolvePagesProject(token, aid, opts.project, dbId);
  let proj = null;
  try {
    const got = await api(token, 'GET', '/accounts/' + aid + '/pages/projects/' + projectName);
    proj = got.result;
  } catch (e) {
    if (e.status !== 404) { throw e; }
  }

  const prodCfg = (proj && proj.deployment_configs && proj.deployment_configs.production) || {};
  const curDbId = prodCfg.d1_databases && prodCfg.d1_databases.DB && prodCfg.d1_databases.DB.id;
  const curTokType = prodCfg.env_vars && prodCfg.env_vars.SYNC_TOKEN && prodCfg.env_vars.SYNC_TOKEN.type;
  const hasBindings = (curDbId === dbId) && (curTokType === 'secret_text');
  const prodBranch = (proj && proj.production_branch) || 'main';

  let tokenAction = 'preserved';
  let shownToken = customSyncToken || '';

  if (!proj) {
    const made = await api(token, 'POST', '/accounts/' + aid + '/pages/projects',
      { name: projectName, production_branch: 'main' }, null, opts.dry);
    proj = made.result || { name: projectName, subdomain: projectName + '.pages.dev', production_branch: 'main' };
    console.log('4) 已新建 Pages 项目：' + projectName);
  } else {
    console.log('4) 检测到已有 Pages 项目：' + proj.name + ' (branch=' + prodBranch + ')');
  }

  if (hasBindings && !customSyncToken) {
    console.log('   已绑定 DB 与 SYNC_TOKEN，走无损升级模式（不触碰项目配置与已有 SYNC_TOKEN）');
  } else {
    const patchProd = { d1_databases: { DB: { id: dbId } } };
    if (customSyncToken) {
      patchProd.env_vars = { SYNC_TOKEN: { type: 'secret_text', value: customSyncToken } };
      tokenAction = 'provided';
    } else if (curTokType !== 'secret_text') {
      shownToken = crypto.randomBytes(32).toString('hex');
      patchProd.env_vars = { SYNC_TOKEN: { type: 'secret_text', value: shownToken } };
      tokenAction = 'generated';
    } else {
      console.log('   补齐 D1 绑定，保留现有 SYNC_TOKEN secret');
    }
    await api(token, 'PATCH', '/accounts/' + aid + '/pages/projects/' + projectName,
      { deployment_configs: { production: patchProd } }, null, opts.dry);
    console.log('   绑定已写入 production 配置');
  }

  const hash = crypto.createHash('sha256').update(workerSrc, 'utf8').digest('hex');
  const manifest = { '_worker.js': hash };
  const mp = multipart([
    { name: 'manifest', data: JSON.stringify(manifest), contentType: 'application/json' },
    { name: '_worker.js', filename: '_worker.js', data: workerSrc, contentType: 'application/javascript+module' },
    { name: 'branch', data: prodBranch }
  ]);
  const dep = await api(token, 'POST', '/accounts/' + aid + '/pages/projects/' + projectName + '/deployments',
    mp.body, { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary }, opts.dry);
  const depRes = dep.result || {};
  console.log('5) 已部署 _worker.js：id=' + (depRes.id || 'dry') + ' env=' + (depRes.environment || 'production'));

  const sub = (proj && proj.subdomain) || (projectName + '.pages.dev');
  const endpointUrl = sub.indexOf('http') === 0 ? sub : ('https://' + sub);
  if (opts.dry) { return { endpointUrl, tokenAction, shownToken }; }

  await verifyLiveEndpoint(endpointUrl);

  const after = await api(token, 'GET', '/accounts/' + aid + '/pages/projects/' + projectName);
  const latest = after.result && after.result.latest_deployment;
  const latestDb = latest && latest.d1_databases && latest.d1_databases.DB && latest.d1_databases.DB.id;
  const latestTok = latest && latest.env_vars && latest.env_vars.SYNC_TOKEN && latest.env_vars.SYNC_TOKEN.type;
  if (!latest || latest.environment !== 'production' || latestDb !== dbId || latestTok !== 'secret_text') {
    throw new FatalError('部署后回查绑定失败：env=' + (latest && latest.environment) + ' DB=' + latestDb + ' SYNC_TOKEN=' + latestTok);
  }
  console.log('   部署后绑定回查通过：DB=' + latestDb + ', SYNC_TOKEN=secret_text');
  return { endpointUrl, tokenAction, shownToken };
}

async function deployWorkers(token, aid, opts, dbId, workerSrc, customSyncToken) {
  const scriptName = opts.project || 'allegro-sync';
  let hasRemoteSecret = false;
  try {
    const st = await api(token, 'GET', '/accounts/' + aid + '/workers/scripts/' + scriptName + '/settings');
    const bindings = (st.result && st.result.bindings) || [];
    hasRemoteSecret = bindings.some((b) => b && b.name === 'SYNC_TOKEN' && b.type === 'secret_text');
  } catch (e) {
    hasRemoteSecret = false;
  }

  const meta = {
    main_module: 'worker.js',
    compatibility_date: '2024-11-01',
    keep_bindings: ['secret_text'],
    bindings: [{ type: 'd1', name: 'DB', id: dbId }]
  };
  const mp = multipart([
    { name: 'metadata', data: JSON.stringify(meta), contentType: 'application/json' },
    { name: 'worker.js', filename: 'worker.js', data: workerSrc, contentType: 'application/javascript+module' }
  ]);
  await api(token, 'PUT', '/accounts/' + aid + '/workers/scripts/' + scriptName,
    mp.body, { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary }, opts.dry);
  console.log('4) 已上传 Worker 脚本（keep_bindings 保留 secret_text）');

  let tokenAction = 'preserved';
  let shownToken = customSyncToken || '';
  if (customSyncToken || !hasRemoteSecret) {
    if (!shownToken) {
      shownToken = crypto.randomBytes(32).toString('hex');
      tokenAction = 'generated';
    } else {
      tokenAction = 'provided';
    }
    await api(token, 'PUT', '/accounts/' + aid + '/workers/scripts/' + scriptName + '/secrets',
      { name: 'SYNC_TOKEN', text: shownToken, type: 'secret_text' }, null, opts.dry);
    console.log('   已写入 Secret SYNC_TOKEN');
  } else {
    console.log('   已有 Secret SYNC_TOKEN，保持不变');
  }

  let sub = null;
  try {
    const curSub = await api(token, 'GET', '/accounts/' + aid + '/workers/subdomain');
    sub = (curSub.result && curSub.result.subdomain) || null;
  } catch (e) { }
  if (!sub && !opts.dry) {
    for (const cand of [opts.subdomain, opts.subdomain + '-' + crypto.randomBytes(2).toString('hex')]) {
      try {
        await api(token, 'PUT', '/accounts/' + aid + '/workers/subdomain', { subdomain: cand });
        sub = cand;
        break;
      } catch (e) { }
    }
  }
  if (!sub && !opts.dry) {
    throw new FatalError('无法获取 workers.dev 子域，请到 Cloudflare 控制台开启。');
  }
  try {
    await api(token, 'POST', '/accounts/' + aid + '/workers/scripts/' + scriptName + '/subdomain',
      { enabled: true }, null, opts.dry);
  } catch (e) { }

  const endpointUrl = 'https://' + scriptName + '.' + (sub || opts.subdomain) + '.workers.dev';
  console.log('5) 已启用路由：' + endpointUrl);

  if (opts.dry) { return { endpointUrl, tokenAction, shownToken }; }
  await verifyLiveEndpoint(endpointUrl);

  const afterSt = await api(token, 'GET', '/accounts/' + aid + '/workers/scripts/' + scriptName + '/settings');
  const afterBindings = ((afterSt.result && afterSt.result.bindings) || []).map((b) => b.name + ':' + b.type);
  if (afterBindings.indexOf('SYNC_TOKEN:secret_text') < 0) {
    throw new FatalError('部署后 SYNC_TOKEN 绑定丢失！当前绑定：' + afterBindings.join(', '));
  }
  console.log('   部署后绑定回查通过：' + afterBindings.join(', '));
  return { endpointUrl, tokenAction, shownToken };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('用法: node deploy-cloudsync.js [--target pages|workers] [--project abbeyroad-sync] [--db abbeyroad-sync] [--account id|name] [--dry]');
    return;
  }
  if (opts.target !== 'pages' && opts.target !== 'workers') {
    throw new FatalError('不支持的 --target: ' + opts.target + '（仅支持 pages 或 workers）');
  }

  const workerPath = path.join(__dirname, 'worker.js');
  const schemaPath = path.join(__dirname, 'schema.sql');
  if (!fs.existsSync(workerPath) || !fs.existsSync(schemaPath)) {
    throw new FatalError('当前目录缺少 worker.js 或 schema.sql，请确保压缩包文件完整。');
  }
  const workerSrc = fs.readFileSync(workerPath, 'utf8');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');

  let token = (process.env.CF_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!token) {
    printTokenHelp(opts.target);
    token = await promptHidden('请输入 Cloudflare API Token（不会写入任何文件）: ');
  }
  if (!token) { throw new FatalError('未提供 Cloudflare API Token。'); }

  console.log('== Allegro 云同步后端部署（' + opts.target.toUpperCase() + (opts.dry ? ' · DRY 模式' : '') + '）==');
  const acc = await resolveAccount(token, opts.account);
  console.log('1) 账号：' + acc.name + ' (' + acc.id + ')');

  const dbId = await ensureDatabase(token, acc.id, opts.db, schemaSql, opts.dry);
  const customSyncToken = (process.env.SYNC_TOKEN || '').trim();

  const result = (opts.target === 'workers')
    ? await deployWorkers(token, acc.id, opts, dbId, workerSrc, customSyncToken)
    : await deployPages(token, acc.id, opts, dbId, workerSrc, customSyncToken);

  console.log('\n==================== 部署完成 ====================');
  console.log('服务地址   : ' + result.endpointUrl);
  if (result.tokenAction === 'preserved') {
    console.log('同步令牌   : （无损升级，沿用云端已有 SYNC_TOKEN）');
  } else if (result.tokenAction === 'generated') {
    console.log('同步令牌   : ' + result.shownToken + '   ← 新生成，请妥善保存');
  } else {
    console.log('同步令牌   : ' + result.shownToken + '   ← 已按环境变量更新');
  }
  console.log('App 填写   : 设置 → 数据与同步 → 云同步 → 填入上方服务地址 + 同步令牌 + 自设加密口令');
  console.log('安全提醒   : 建议现在前往 Cloudflare 删除这次使用的临时 API Token（本地不会保存该密钥）。');
  console.log('==================================================');
}

module.exports = { splitSqlStatements, parseArgs };

if (require.main === module) {
  main().catch((e) => {
    console.error('\n✗ ' + (e && e.message ? e.message : String(e)));
    process.exitCode = 1;
  });
}
