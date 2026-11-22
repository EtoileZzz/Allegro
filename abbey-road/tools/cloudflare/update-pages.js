/* 只更新 Pages 同步后端（_worker.js + D1 表结构）：绝不 PATCH 绑定，不动现有 SYNC_TOKEN secret */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const API = 'https://api.cloudflare.com/client/v4';
const TOKEN = process.env.CF_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '';
const PROJECT = 'abbeyroad-sync';
const DB_NAME = 'abbeyroad-sync';
const PAGES_URL = 'https://' + PROJECT + '.pages.dev';
const DIR = __dirname;

function splitSqlStatements(sql) {
  const clean = String(sql || '')
    .split(/\r?\n/)
    .filter((l) => !/^\s*--/.test(l))
    .join('\n');
  return clean.split(';').map((s) => s.trim()).filter(Boolean);
}

function req(method, p, body, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(API + p);
    const h = Object.assign({ Authorization: 'Bearer ' + TOKEN }, headers || {});
    let payload = null;
    if (body !== undefined && body !== null) {
      payload = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8');
      if (!h['Content-Type']) { h['Content-Type'] = 'application/json'; }
      h['Content-Length'] = payload.length;
    }
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const txt = Buffer.concat(chunks).toString('utf8');
        let j = null; try { j = JSON.parse(txt); } catch (e) { }
        resolve({ status: res.statusCode, body: j, text: txt });
      });
    });
    r.on('error', reject);
    r.setTimeout(30000, () => { r.destroy(new Error('Request timeout: ' + method + ' ' + p)); });
    if (payload) { r.write(payload); }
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
    r.setTimeout(15000, () => { r.destroy(new Error('Probe timeout: ' + targetUrl)); });
    r.end();
  });
}

async function main() {
  if (!TOKEN) { console.error('no CF_TOKEN'); process.exitCode = 1; return; }

  let aid = process.env.CF_ACCOUNT || '';
  if (aid) {
    console.log('account (from CF_ACCOUNT):', aid.slice(0, 6) + '…');
  } else {
    const acc = await req('GET', '/accounts?per_page=50');
    if (acc.status !== 200 || !acc.body || !acc.body.result || !acc.body.result.length) {
      throw new Error('accounts failed: ' + acc.status + ' ' + (acc.text || '').slice(0, 200));
    }
    aid = acc.body.result[0].id;
    console.log('account ok:', aid.slice(0, 6) + '…');
  }

  /* 1. 查找 D1 数据库 */
  const dbs = await req('GET', '/accounts/' + aid + '/d1/database?per_page=100');
  const list = (dbs.body && dbs.body.result) || [];
  const db = list.filter((d) => d.name === DB_NAME)[0];
  if (!db) {
    throw new Error('D1 db not found: ' + list.map((d) => d.name).join(','));
  }
  const dbId = db.uuid || db.id;
  console.log('D1 db:', db.name, dbId);

  /* 2. 应用 schema.sql（幂等）并校表与种子行 */
  const sql = fs.readFileSync(path.join(DIR, 'schema.sql'), 'utf8');
  const statements = splitSqlStatements(sql);
  for (const st of statements) {
    const r = await req('POST', '/accounts/' + aid + '/d1/database/' + dbId + '/query', { sql: st });
    if (r.status !== 200 || !r.body || r.body.success === false) {
      throw new Error('SQL failed: ' + st.slice(0, 40) + ' -> ' + r.status + ' ' + (r.text || '').slice(0, 200));
    }
  }
  console.log('schema applied');

  const check = await req('POST', '/accounts/' + aid + '/d1/database/' + dbId + '/query',
    { sql: "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name" });
  const names = ((check.body && check.body.result && check.body.result[0] && check.body.result[0].results) || []).map((x) => x.name);
  console.log('tables:', names.join(','));
  for (const reqTable of ['state', 'history', 'blob_state', 'blob_history', 'whisper_media']) {
    if (names.indexOf(reqTable) < 0) {
      throw new Error('missing required table after schema apply: ' + reqTable);
    }
  }
  const seedCheck = await req('POST', '/accounts/' + aid + '/d1/database/' + dbId + '/query',
    { sql: "SELECT rev FROM blob_state WHERE ns = 'whisper'" });
  const seedRows = (seedCheck.body && seedCheck.body.result && seedCheck.body.result[0] && seedCheck.body.result[0].results) || [];
  if (!seedRows.length) {
    throw new Error("missing blob_state seed row for ns='whisper'");
  }
  console.log('seed row blob_state[whisper] ok, rev =', seedRows[0].rev);

  /* 3. 读取现有 Pages 项目，确认已有 DB 与 SYNC_TOKEN（绝不 PATCH 项目配置） */
  const projRes = await req('GET', '/accounts/' + aid + '/pages/projects/' + PROJECT);
  if (projRes.status !== 200 || !projRes.body || projRes.body.success === false || !projRes.body.result) {
    throw new Error('get pages project failed: ' + projRes.status + ' ' + (projRes.text || '').slice(0, 300));
  }
  const proj = projRes.body.result;
  const prodCfg = (proj.deployment_configs && proj.deployment_configs.production) || {};
  const boundDbId = prodCfg.d1_databases && prodCfg.d1_databases.DB && prodCfg.d1_databases.DB.id;
  const tokenType = prodCfg.env_vars && prodCfg.env_vars.SYNC_TOKEN && prodCfg.env_vars.SYNC_TOKEN.type;
  if (boundDbId !== dbId) {
    throw new Error('production DB binding mismatch: expected ' + dbId + ', got ' + boundDbId);
  }
  if (tokenType !== 'secret_text') {
    throw new Error('production SYNC_TOKEN binding mismatch: expected secret_text, got ' + tokenType);
  }
  const prodBranch = proj.production_branch || 'main';
  console.log('pages bindings verified: DB=' + boundDbId + ', SYNC_TOKEN=secret_text, branch=' + prodBranch);

  /* 4. 仅部署 _worker.js（manifest 键绝不带前导斜杠） */
  const workerSrc = fs.readFileSync(path.join(DIR, 'worker.js'), 'utf8');
  const hash = crypto.createHash('sha256').update(workerSrc, 'utf8').digest('hex');
  const manifest = { '_worker.js': hash };
  const mp = multipart([
    { name: 'manifest', data: JSON.stringify(manifest), contentType: 'application/json' },
    { name: '_worker.js', filename: '_worker.js', data: workerSrc, contentType: 'application/javascript+module' },
    { name: 'branch', data: prodBranch }
  ]);
  const depRes = await req(
    'POST',
    '/accounts/' + aid + '/pages/projects/' + PROJECT + '/deployments',
    mp.body,
    { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary }
  );
  if (depRes.status < 200 || depRes.status >= 300 || !depRes.body || depRes.body.success === false || !depRes.body.result) {
    throw new Error('deploy failed: ' + depRes.status + ' ' + (depRes.text || '').slice(0, 400));
  }
  const dep = depRes.body.result;
  console.log('deployed:', 'id=' + dep.id, 'env=' + dep.environment, 'url=' + dep.url);

  /* 5. 轮询线上 endpoint 生效，校验 CORS（含 DELETE）和 /health */
  let optOk = false;
  let healthOk = false;
  let allowMethods = '';
  let healthBody = '';
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const opt = await httpProbe(PAGES_URL + '/health', 'OPTIONS', { Origin: 'https://abbeyroad.local' });
      allowMethods = String(opt.headers['access-control-allow-methods'] || '');
      const h = await httpProbe(PAGES_URL + '/health', 'GET', { Origin: 'https://abbeyroad.local' });
      healthBody = h.text;
      let hj = null;
      try { hj = JSON.parse(h.text); } catch (e) { }
      if (opt.status === 204 && allowMethods.indexOf('DELETE') >= 0 && h.status === 200 && hj && hj.ok === true && hj.db === true) {
        optOk = true;
        healthOk = true;
        break;
      }
      console.log('waiting rollout (' + (i + 1) + '/15):', 'OPTIONS=' + opt.status, 'methods=' + allowMethods, 'GET=' + h.status);
    } catch (e) {
      console.log('waiting rollout (' + (i + 1) + '/15):', e.message);
    }
  }
  if (!optOk || !healthOk) {
    throw new Error('rollout verification failed: allowMethods=' + allowMethods + ' health=' + healthBody.slice(0, 200));
  }
  console.log('OPTIONS /health -> 204, Allow-Methods:', allowMethods);
  console.log('GET /health -> 200:', healthBody);

  /* 6. 校验鉴权拦截未受影响 */
  const pState = await httpProbe(PAGES_URL + '/state', 'GET', { Origin: 'https://abbeyroad.local' });
  const pMedia = await httpProbe(PAGES_URL + '/blob/whisper/media', 'GET', { Origin: 'https://abbeyroad.local' });
  console.log('unauth GET /state ->', pState.status, pState.text);
  console.log('unauth GET /blob/whisper/media ->', pMedia.status, pMedia.text);
  if (pState.status !== 401) {
    throw new Error('expected 401 for unauth /state, got ' + pState.status);
  }
  if (pMedia.status !== 401) {
    throw new Error('expected 401 for unauth /blob/whisper/media, got ' + pMedia.status);
  }

  /* 7. 回查 Pages latest_deployment 确认环境与绑定完整 */
  const afterRes = await req('GET', '/accounts/' + aid + '/pages/projects/' + PROJECT);
  if (afterRes.status !== 200 || !afterRes.body || !afterRes.body.result || !afterRes.body.result.latest_deployment) {
    throw new Error('failed to re-check pages project after deploy');
  }
  const latest = afterRes.body.result.latest_deployment;
  const latestDb = latest.d1_databases && latest.d1_databases.DB && latest.d1_databases.DB.id;
  const latestTok = latest.env_vars && latest.env_vars.SYNC_TOKEN && latest.env_vars.SYNC_TOKEN.type;
  console.log('latest_deployment:', latest.id, 'env=' + latest.environment, 'DB=' + latestDb, 'SYNC_TOKEN=' + latestTok);
  if (latest.environment !== 'production' || latestDb !== dbId || latestTok !== 'secret_text') {
    throw new Error('post-deploy binding verification failed');
  }
  console.log('ALL CHECKS PASSED: Pages backend upgraded cleanly with bindings intact.');
}

module.exports = { splitSqlStatements };

if (require.main === module) {
  main().catch((e) => {
    console.error('ERR:', e && e.message ? e.message : String(e));
    process.exitCode = 1;
  });
}
