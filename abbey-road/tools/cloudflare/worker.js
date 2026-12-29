/**
 * Abbey Road · 云同步 Worker（Cloudflare D1）
 *
 * 职责非常窄：只当一个「带版本号的保险箱」。
 *   · 不解析业务，看不到明文（envelope 是客户端 AES-GCM 加密后的整包）
 *   · 只做三件事：读当前版本 / 条件写新版本 / 读历史版本
 *
 * 绑定（在 Cloudflare 控制台设置，不在本文件里）：
 *   DB        → D1 数据库（变量名必须叫 DB）
 *   SYNC_TOKEN → Secret，客户端请求头 Authorization: Bearer <它>
 *
 * 路由：
 *   GET  /health              健康检查（不需要 token，只回 ok/时间/是否有库）
 *   GET  /state               读当前版本  → {rev, updatedAt, envelope}
 *   PUT  /state               条件写      → 需 If-Match: <rev>；成功 {rev}；落后 409 + 当前版本
 *   GET  /state/rev/<n>       读某个历史版本（回滚用）
 *   GET  /history?limit=20    历史版本列表（不含密文，只有版本号/大小/时间）
 *   GET  /blob/:ns            读命名空间密文（ns 白名单：whisper） → {ns, rev, updatedAt, envelope}
 *   PUT  /blob/:ns            条件写命名空间密文 → If-Match: <rev>；冲突 409
 *   GET  /blob/:ns/history    命名空间历史版本列表
 *   GET  /blob/:ns/rev/<n>    读命名空间某个历史版本
 *
 * 安全：
 *   · token 用长度固定 + 逐字节异或的常数时间比较
 *   · 只允许来自 App 自己的源（https://abbeyroad.local）跨域访问
 *   · 请求体上限 2MB（约合 1.5MB 明文，够几百门课）
 */

const ALLOWED_ORIGIN = 'https://abbeyroad.local';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const HISTORY_KEEP = 20;
const BLOB_NS = ['whisper', 'pocket'];
const BLOB_MAX_BYTES = 5 * 1024 * 1024;
const MEDIA_MAX_BYTES = 1024 * 1024;
const POCKET_R2_CHUNK_MAX = 6 * 1024 * 1024;
const POCKET_D1_CHUNK_MAX = 1600 * 1024;
const POCKET_R2_FILE_MAX = 200 * 1024 * 1024;
const POCKET_D1_FILE_MAX = 15 * 1024 * 1024;
const TEXT_ENC = new TextEncoder();

function utf8Bytes(str) {
  return TEXT_ENC.encode(String(str || '')).length;
}

function parseIfMatch(request) {
  const raw = request.headers.get('If-Match');
  if (raw == null) { return { error: 'missing If-Match (expected current rev)', status: 428 }; }
  const cleaned = String(raw).trim().replace(/^"+|"+$/g, '').trim();
  if (!/^\d+$/.test(cleaned)) { return { error: 'bad If-Match', status: 400 }; }
  const n = Number(cleaned);
  if (!Number.isSafeInteger(n) || n < 0) { return { error: 'bad If-Match', status: 400 }; }
  return { rev: n };
}

function parseIfNoneMatch(request) {
  const raw = request.headers.get('If-None-Match');
  if (raw == null) { return null; }
  const cleaned = String(raw).trim().replace(/^W\//i, '').replace(/^"+|"+$/g, '').trim();
  if (!/^\d+$/.test(cleaned)) { return null; }
  const n = Number(cleaned);
  if (!Number.isSafeInteger(n) || n < 0) { return null; }
  return n;
}

async function ensureMediaTable(env) {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS whisper_media (id TEXT PRIMARY KEY, envelope TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)'
  ).run();
}

async function withMediaTable(env, fn) {
  try {
    return await fn();
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/no such table/i.test(msg)) {
      await ensureMediaTable(env);
      return await fn();
    }
    throw err;
  }
}

async function ensurePocketChunksTable(env) {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS pocket_chunks (id TEXT NOT NULL, idx INTEGER NOT NULL, envelope TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (id, idx))'
  ).run();
}

async function withPocketChunksTable(env, fn) {
  try {
    return await fn();
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/no such table/i.test(msg)) {
      await ensurePocketChunksTable(env);
      return await fn();
    }
    throw err;
  }
}

async function readCheckedBody(request, maxBytes) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) { return { error: 'payload too large', status: 413 }; }
  const rawText = await request.text();
  if (utf8Bytes(rawText) > maxBytes) { return { error: 'payload too large', status: 413 }; }
  let body;
  try { body = JSON.parse(rawText); } catch (e) { return { error: 'invalid json', status: 400 }; }
  const envelope = body && body.envelope;
  if (typeof envelope !== 'string' || envelope.length === 0) {
    return { error: 'missing envelope', status: 400 };
  }
  if (utf8Bytes(envelope) > maxBytes) { return { error: 'envelope too large', status: 413 }; }
  let parsed;
  try { parsed = JSON.parse(envelope); } catch (e) { return { error: 'envelope is not json', status: 400 }; }
  return { envelope, parsed };
}

async function runStatements(env, stmts) {
  if (typeof env.DB.batch === 'function') {
    return env.DB.batch(stmts);
  }
  for (const s of stmts) { await s.run(); }
}

function allowedNs(ns) {
  return BLOB_NS.indexOf(ns) >= 0;
}

async function readBlob(env, ns) {
  const row = await env.DB.prepare('SELECT rev, envelope, updated_at FROM blob_state WHERE ns = ?').bind(ns).first();
  return row || { rev: 0, envelope: null, updated_at: 0 };
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allow = origin === ALLOWED_ORIGIN ? origin : '';
  const h = {
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, If-Match, If-None-Match, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (allow) { h['Access-Control-Allow-Origin'] = allow; }
  return h;
}

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {})
  });
}

/** 常数时间比较：长度不同直接 false（长度本身不算秘密） */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') { return false; }
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) { return false; }
  let diff = 0;
  for (let i = 0; i < ea.length; i++) { diff |= ea[i] ^ eb[i]; }
  return diff === 0;
}

function authed(request, env) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  if (!m || !env.SYNC_TOKEN) { return false; }
  return safeEqual(m[1].trim(), env.SYNC_TOKEN);
}

async function readState(env) {
  const row = await env.DB.prepare('SELECT rev, envelope, updated_at FROM state WHERE id = 1').first();
  return row || { rev: 0, envelope: null, updated_at: 0 };
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    // 健康检查故意不要求 token：方便你在浏览器里确认「Worker 活了、库绑上了」
    if (path === '/health') {
      let hasDb = false;
      try { await env.DB.prepare('SELECT 1').first(); hasDb = true; } catch (e) { hasDb = false; }
      return json({ ok: hasDb, db: hasDb, now: Date.now() }, hasDb ? 200 : 500, cors);
    }

    if (!authed(request, env)) {
      return json({ error: 'unauthorized' }, 401, cors);
    }

    try {
      if (path === '/state' && request.method === 'GET') {
        const inm = parseIfNoneMatch(request);
        if (inm !== null) {
          const meta = await env.DB.prepare('SELECT rev, updated_at FROM state WHERE id = 1').first();
          const curRev = meta ? (Number(meta.rev) || 0) : 0;
          if (curRev === inm) {
            return new Response(null, {
              status: 304,
              headers: Object.assign({ 'Cache-Control': 'no-store', 'ETag': '"' + curRev + '"' }, cors)
            });
          }
        }
        const row = await readState(env);
        return json(
          { rev: row.rev, updatedAt: row.updated_at, envelope: row.envelope },
          200,
          Object.assign({ 'ETag': '"' + row.rev + '"' }, cors)
        );
      }

      if (path === '/state' && request.method === 'PUT') {
        const im = parseIfMatch(request);
        if (im.error) { return json({ error: im.error }, im.status, cors); }
        const ifMatch = im.rev;

        const checked = await readCheckedBody(request, MAX_BODY_BYTES);
        if (checked.error) { return json({ error: checked.error }, checked.status, cors); }
        const { envelope, parsed } = checked;
        // 只做粗校验：必须是「本 App 加密出来的信封」，别把库里塞进任意垃圾
        if (!parsed || parsed.v !== 1 || typeof parsed.ct !== 'string' || !parsed.ct || (parsed.iv !== undefined && (typeof parsed.iv !== 'string' || !parsed.iv)) || (parsed.salt !== undefined && (typeof parsed.salt !== 'string' || !parsed.salt))) {
          return json({ error: 'unsupported envelope' }, 400, cors);
        }

        const now = Date.now();
        const next = ifMatch + 1;
        if (parsed.rev !== undefined && Number(parsed.rev) !== next) {
          return json({ error: 'envelope rev mismatch' }, 400, cors);
        }
        // 兜底：种子行不在时（新库 / 手动清理过）先补出来。
        // 少了这一行，下面的 CAS UPDATE 永远 0 行受影响 → 客户端永远 409，第一次上传就卡死。
        await env.DB.prepare(
          'INSERT OR IGNORE INTO state (id, rev, envelope, updated_at) VALUES (1, 0, NULL, 0)'
        ).run();
        // CAS：版本对不上就是 0 行受影响 —— 两台设备同时推不会互相覆盖
        const res = await env.DB.prepare(
          'UPDATE state SET rev = ?, envelope = ?, updated_at = ? WHERE id = 1 AND rev = ?'
        ).bind(next, envelope, now, ifMatch).run();

        const changes = res && res.meta ? res.meta.changes : 0;
        if (!changes) {
          // 落后了：把当前版本一起返回，客户端可以立刻合并再重推，省一次往返
          const cur = await readState(env);
          return json({ error: 'conflict', rev: cur.rev, updatedAt: cur.updated_at, envelope: cur.envelope }, 409, cors);
        }

        await runStatements(env, [
          env.DB.prepare(
            'INSERT OR REPLACE INTO history (rev, envelope, updated_at) VALUES (?, ?, ?)'
          ).bind(next, envelope, now),
          // 只留最近 HISTORY_KEEP 版
          env.DB.prepare(
            'DELETE FROM history WHERE rev NOT IN (SELECT rev FROM history ORDER BY rev DESC LIMIT ?)'
          ).bind(HISTORY_KEEP)
        ]);

        return json({ rev: next }, 200, cors);
      }

      if (path === '/pocket/info' && request.method === 'GET') {
        const hasR2 = !!(env.POCKET_R2 && typeof env.POCKET_R2.get === 'function' && typeof env.POCKET_R2.put === 'function');
        return json({
          ok: true,
          r2: hasR2,
          backend: hasR2 ? 'r2' : 'd1',
          chunkBytes: hasR2 ? 4 * 1024 * 1024 : 960 * 1024,
          maxFileBytes: hasR2 ? POCKET_R2_FILE_MAX : POCKET_D1_FILE_MAX
        }, 200, cors);
      }

      const mPocketChunk = /^\/pocket\/chunks\/([A-Za-z0-9_-]{4,64})\/(\d+)$/.exec(path);
      if (mPocketChunk) {
        const fid = mPocketChunk[1];
        const idx = Number(mPocketChunk[2]);
        const hasR2 = !!(env.POCKET_R2 && typeof env.POCKET_R2.get === 'function' && typeof env.POCKET_R2.put === 'function');
        if (!Number.isSafeInteger(idx) || idx < 0 || idx > 500) {
          return json({ error: 'bad chunk index' }, 400, cors);
        }
        const r2Key = 'pocket/' + fid + '/' + idx;
        if (hasR2) {
          if (request.method === 'GET') {
            const obj = await env.POCKET_R2.get(r2Key);
            if (!obj) { return json({ error: 'chunk not found' }, 404, cors); }
            const envelope = await obj.text();
            return json({ id: fid, idx: idx, envelope: envelope, size: utf8Bytes(envelope), backend: 'r2' }, 200, cors);
          }
          if (request.method === 'PUT') {
            const checked = await readCheckedBody(request, POCKET_R2_CHUNK_MAX);
            if (checked.error) { return json({ error: checked.error }, checked.status, cors); }
            const { envelope, parsed } = checked;
            if (!parsed || parsed.v !== 1 || parsed.ns !== 'pocket-chunk' || parsed.id !== fid || parsed.idx !== idx || !parsed.ct || !parsed.iv || !parsed.salt) {
              return json({ error: 'unsupported pocket chunk' }, 400, cors);
            }
            const now = Date.now();
            const size = utf8Bytes(envelope);
            await env.POCKET_R2.put(r2Key, envelope, { httpMetadata: { contentType: 'application/json' } });
            return json({ id: fid, idx: idx, size: size, updatedAt: now, backend: 'r2' }, 200, cors);
          }
          if (request.method === 'DELETE') {
            if (typeof env.POCKET_R2.delete === 'function') { await env.POCKET_R2.delete(r2Key); }
            return json({ id: fid, idx: idx, deleted: true, backend: 'r2' }, 200, cors);
          }
          return json({ error: 'method not allowed' }, 405, cors);
        }
        return await withPocketChunksTable(env, async () => {
          if (request.method === 'GET') {
            const row = await env.DB.prepare('SELECT id, idx, envelope, size, updated_at FROM pocket_chunks WHERE id = ? AND idx = ?').bind(fid, idx).first();
            if (!row) { return json({ error: 'chunk not found' }, 404, cors); }
            return json({ id: row.id, idx: row.idx, envelope: row.envelope, size: row.size, updatedAt: row.updated_at, backend: 'd1' }, 200, cors);
          }
          if (request.method === 'PUT') {
            const checked = await readCheckedBody(request, POCKET_D1_CHUNK_MAX);
            if (checked.error) { return json({ error: checked.error }, checked.status, cors); }
            const { envelope, parsed } = checked;
            if (!parsed || parsed.v !== 1 || parsed.ns !== 'pocket-chunk' || parsed.id !== fid || parsed.idx !== idx || !parsed.ct || !parsed.iv || !parsed.salt) {
              return json({ error: 'unsupported pocket chunk' }, 400, cors);
            }
            const size = utf8Bytes(envelope);
            const sumRow = await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM pocket_chunks WHERE id = ? AND idx != ?').bind(fid, idx).first();
            const existingOther = sumRow ? (Number(sumRow.total) || 0) : 0;
            if (existingOther + size > POCKET_D1_FILE_MAX) {
              return json({ error: 'file exceeds d1 limit' }, 413, cors);
            }
            const prevRow = await env.DB.prepare('SELECT envelope, size, updated_at FROM pocket_chunks WHERE id = ? AND idx = ?').bind(fid, idx).first();
            const now = Date.now();
            await env.DB.prepare(
              'INSERT OR REPLACE INTO pocket_chunks (id, idx, envelope, size, updated_at) VALUES (?, ?, ?, ?, ?)'
            ).bind(fid, idx, envelope, size, now).run();
            const postSumRow = await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM pocket_chunks WHERE id = ?').bind(fid).first();
            const postTotal = postSumRow ? (Number(postSumRow.total) || 0) : 0;
            if (postTotal > POCKET_D1_FILE_MAX) {
              if (prevRow) {
                await env.DB.prepare(
                  'INSERT OR REPLACE INTO pocket_chunks (id, idx, envelope, size, updated_at) VALUES (?, ?, ?, ?, ?)'
                ).bind(fid, idx, prevRow.envelope, prevRow.size, prevRow.updated_at).run();
              } else {
                await env.DB.prepare('DELETE FROM pocket_chunks WHERE id = ? AND idx = ?').bind(fid, idx).run();
              }
              return json({ error: 'file exceeds d1 limit' }, 413, cors);
            }
            return json({ id: fid, idx: idx, size: size, updatedAt: now, backend: 'd1' }, 200, cors);
          }
          if (request.method === 'DELETE') {
            await env.DB.prepare('DELETE FROM pocket_chunks WHERE id = ? AND idx = ?').bind(fid, idx).run();
            return json({ id: fid, idx: idx, deleted: true, backend: 'd1' }, 200, cors);
          }
          return json({ error: 'method not allowed' }, 405, cors);
        });
      }

      const mPocketFileDel = /^\/pocket\/chunks\/([A-Za-z0-9_-]{4,64})$/.exec(path);
      if (mPocketFileDel) {
        const fid = mPocketFileDel[1];
        if (request.method !== 'DELETE') { return json({ error: 'method not allowed' }, 405, cors); }
        const hasR2 = !!(env.POCKET_R2 && typeof env.POCKET_R2.list === 'function' && typeof env.POCKET_R2.delete === 'function');
        if (hasR2) {
          const prefix = 'pocket/' + fid + '/';
          let cursor;
          let count = 0;
          do {
            const listed = await env.POCKET_R2.list(cursor ? { prefix: prefix, cursor: cursor } : { prefix: prefix });
            const keys = (listed && listed.objects) ? listed.objects.map((o) => o.key) : [];
            if (keys.length) {
              await env.POCKET_R2.delete(keys);
              count += keys.length;
            }
            cursor = (listed && listed.truncated) ? listed.cursor : undefined;
          } while (cursor);
          return json({ id: fid, deleted: true, count: count, backend: 'r2' }, 200, cors);
        }
        return await withPocketChunksTable(env, async () => {
          await env.DB.prepare('DELETE FROM pocket_chunks WHERE id = ?').bind(fid).run();
          return json({ id: fid, deleted: true, backend: 'd1' }, 200, cors);
        });
      }

      if (path === '/blob/whisper/media') {
        return await withMediaTable(env, async () => {
          if (request.method === 'GET') {
            const rows = await env.DB.prepare('SELECT id, size, updated_at FROM whisper_media ORDER BY updated_at DESC').all();
            const items = (rows && rows.results) ? rows.results : [];
            return json({ ids: items.map((r) => r.id), items: items }, 200, cors);
          }
          if (request.method === 'DELETE') {
            await env.DB.prepare('DELETE FROM whisper_media').run();
            return json({ cleared: true }, 200, cors);
          }
          return json({ error: 'method not allowed' }, 405, cors);
        });
      }

      const mMedia = /^\/blob\/whisper\/media\/([A-Za-z0-9_-]{4,64})$/.exec(path);
      if (mMedia) {
        const mid = mMedia[1];
        return await withMediaTable(env, async () => {
          if (request.method === 'GET') {
            const row = await env.DB.prepare('SELECT id, envelope, size, updated_at FROM whisper_media WHERE id = ?').bind(mid).first();
            if (!row) { return json({ error: 'media not found' }, 404, cors); }
            return json({ id: row.id, envelope: row.envelope, size: row.size, updatedAt: row.updated_at }, 200, cors);
          }
          if (request.method === 'PUT') {
            const checked = await readCheckedBody(request, MEDIA_MAX_BYTES);
            if (checked.error) { return json({ error: checked.error }, checked.status, cors); }
            const { envelope, parsed } = checked;
            if (!parsed || parsed.v !== 1 || parsed.ns !== 'whisper-media' || parsed.id !== mid || !parsed.ct || !parsed.iv || !parsed.salt) {
              return json({ error: 'unsupported media envelope' }, 400, cors);
            }
            const now = Date.now();
            const size = utf8Bytes(envelope);
            await env.DB.prepare(
              'INSERT OR REPLACE INTO whisper_media (id, envelope, size, updated_at) VALUES (?, ?, ?, ?)'
            ).bind(mid, envelope, size, now).run();
            return json({ id: mid, size: size, updatedAt: now }, 200, cors);
          }
          if (request.method === 'DELETE') {
            await env.DB.prepare('DELETE FROM whisper_media WHERE id = ?').bind(mid).run();
            return json({ id: mid, deleted: true }, 200, cors);
          }
          return json({ error: 'method not allowed' }, 405, cors);
        });
      }

      const mBlobHist = /^\/blob\/([a-z0-9_-]{1,24})\/history$/.exec(path);
      if (mBlobHist) {
        const ns = mBlobHist[1];
        if (!allowedNs(ns)) { return json({ error: 'unknown namespace' }, 404, cors); }
        if (request.method !== 'GET') { return json({ error: 'method not allowed' }, 405, cors); }
        const rawLimParam = url.searchParams.get('limit');
        const rawLim = (rawLimParam == null || rawLimParam === '') ? 20 : Number(rawLimParam);
        const limit = Math.min(50, Math.max(1, Number.isFinite(rawLim) ? Math.floor(rawLim) : 20));
        const rows = await env.DB.prepare(
          'SELECT rev, updated_at, LENGTH(envelope) AS size FROM blob_history WHERE ns = ? ORDER BY rev DESC LIMIT ?'
        ).bind(ns, limit).all();
        const list = (rows && rows.results) ? rows.results : [];
        const cur = await env.DB.prepare('SELECT rev FROM blob_state WHERE ns = ?').bind(ns).first();
        return json({ ns: ns, current: cur ? cur.rev : 0, items: list }, 200, cors);
      }

      const mBlobRev = /^\/blob\/([a-z0-9_-]{1,24})\/rev\/(\d+)$/.exec(path);
      if (mBlobRev) {
        const ns = mBlobRev[1];
        if (!allowedNs(ns)) { return json({ error: 'unknown namespace' }, 404, cors); }
        if (request.method !== 'GET') { return json({ error: 'method not allowed' }, 405, cors); }
        const row = await env.DB.prepare('SELECT rev, envelope, updated_at FROM blob_history WHERE ns = ? AND rev = ?')
          .bind(ns, Number(mBlobRev[2])).first();
        if (!row) { return json({ error: 'rev not found' }, 404, cors); }
        return json({ ns: ns, rev: row.rev, updatedAt: row.updated_at, envelope: row.envelope }, 200, cors);
      }

      const mBlob = /^\/blob\/([a-z0-9_-]{1,24})$/.exec(path);
      if (mBlob) {
        const ns = mBlob[1];
        if (!allowedNs(ns)) { return json({ error: 'unknown namespace' }, 404, cors); }

        if (request.method === 'GET') {
          const inm = parseIfNoneMatch(request);
          if (inm !== null) {
            const meta = await env.DB.prepare('SELECT rev, updated_at FROM blob_state WHERE ns = ?').bind(ns).first();
            if (meta) {
              const curRev = Number(meta.rev) || 0;
              if (curRev === inm) {
                return new Response(null, {
                  status: 304,
                  headers: Object.assign({ 'Cache-Control': 'no-store', 'ETag': '"' + curRev + '"' }, cors)
                });
              }
            }
          }
          const row = await readBlob(env, ns);
          return json(
            { ns: ns, rev: row.rev, updatedAt: row.updated_at, envelope: row.envelope },
            200,
            Object.assign({ 'ETag': '"' + row.rev + '"' }, cors)
          );
        }

        if (request.method === 'PUT') {
          const im = parseIfMatch(request);
          if (im.error) { return json({ error: im.error }, im.status, cors); }
          const ifMatch = im.rev;

          const checked = await readCheckedBody(request, BLOB_MAX_BYTES);
          if (checked.error) { return json({ error: checked.error }, checked.status, cors); }
          const { envelope, parsed } = checked;
          if (!parsed || parsed.v !== 1 || !parsed.ct || !parsed.iv || !parsed.salt || !parsed.ns || parsed.ns !== ns) {
            return json({ error: 'unsupported envelope' }, 400, cors);
          }

          const now = Date.now();
          const next = ifMatch + 1;
          if (parsed.rev !== undefined && Number(parsed.rev) !== next) {
            return json({ error: 'envelope rev mismatch' }, 400, cors);
          }
          // 同 /state：命名空间第一次上传时表里还没有这一行，先补 rev 0 的种子行
          await env.DB.prepare(
            'INSERT OR IGNORE INTO blob_state (ns, rev, envelope, updated_at) VALUES (?, 0, NULL, 0)'
          ).bind(ns).run();
          const res = await env.DB.prepare(
            'UPDATE blob_state SET rev = ?, envelope = ?, updated_at = ? WHERE ns = ? AND rev = ?'
          ).bind(next, envelope, now, ns, ifMatch).run();

          const changes = res && res.meta ? res.meta.changes : 0;
          if (!changes) {
            const cur = await readBlob(env, ns);
            return json({ error: 'conflict', ns: ns, rev: cur.rev, updatedAt: cur.updated_at, envelope: cur.envelope }, 409, cors);
          }

          await runStatements(env, [
            env.DB.prepare(
              'INSERT OR REPLACE INTO blob_history (ns, rev, envelope, updated_at) VALUES (?, ?, ?, ?)'
            ).bind(ns, next, envelope, now),
            env.DB.prepare(
              'DELETE FROM blob_history WHERE ns = ? AND rev NOT IN (SELECT rev FROM blob_history WHERE ns = ? ORDER BY rev DESC LIMIT ?)'
            ).bind(ns, ns, HISTORY_KEEP)
          ]);

          return json({ ns: ns, rev: next }, 200, cors);
        }

        return json({ error: 'method not allowed' }, 405, cors);
      }

      const mRev = /^\/state\/rev\/(\d+)$/.exec(path);
      if (mRev && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT rev, envelope, updated_at FROM history WHERE rev = ?')
          .bind(Number(mRev[1])).first();
        if (!row) { return json({ error: 'rev not found' }, 404, cors); }
        return json({ rev: row.rev, updatedAt: row.updated_at, envelope: row.envelope }, 200, cors);
      }

      if (path === '/history' && request.method === 'GET') {
        const rawLimParam = url.searchParams.get('limit');
        const rawLim = (rawLimParam == null || rawLimParam === '') ? 20 : Number(rawLimParam);
        const limit = Math.min(50, Math.max(1, Number.isFinite(rawLim) ? Math.floor(rawLim) : 20));
        const rows = await env.DB.prepare(
          'SELECT rev, updated_at, LENGTH(envelope) AS size FROM history ORDER BY rev DESC LIMIT ?'
        ).bind(limit).all();
        const list = (rows && rows.results) ? rows.results : [];
        const cur = await readState(env);
        return json({ current: cur.rev, items: list }, 200, cors);
      }

      return json({ error: 'not found' }, 404, cors);
    } catch (e) {
      console.error('worker internal error', e);
      return json({ error: 'internal' }, 500, cors);
    }
  }
};
