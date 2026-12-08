/**
 * Full-database cloud backup so Render free restarts do not wipe shops/staff.
 * Uses GitHub Release assets (private via token). Keeps several generations —
 * never deletes the last good backup before a new one is uploaded.
 *
 * Render → Environment:
 *   SAVDO_BACKUP_TOKEN = GitHub PAT (contents:write or repo)
 *   SAVDO_BACKUP_REPO  = owner/savdo  (optional)
 *   SAVDO_BACKUP_TAG   = savdo-data   (optional)
 */
import {readFileSync, existsSync, mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {writeJsonAtomic} from './db-guard.mjs';

const TABLES = [
  'users',
  'products',
  'customers',
  'suppliers',
  'shifts',
  'movements',
  'payments',
  'supplier_payments',
  'cash_moves',
  'journal_entries',
  'branch_snapshots',
  'audit_log',
  'sync_ops'
];

const KEEP_CLOUD = 5;

function token() {
  return String(process.env.SAVDO_BACKUP_TOKEN || process.env.GITHUB_TOKEN || '').trim();
}
function repo() {
  return String(process.env.SAVDO_BACKUP_REPO || 'Sinojon-bot/savdo-baza').trim();
}
// Old (public) repo that may still hold the last backup — read-only fallback
// so moving backups to a PRIVATE repo never starts with an empty DB.
function legacyRepo() {
  return String(process.env.SAVDO_BACKUP_LEGACY_REPO || 'Sinojon-bot/savdo').trim();
}

/** Live status shown in /api/health so problems are visible, not silent. */
export const cloudState = {
  lastPushAt: null,
  lastPushError: null,
  lastPullAt: null,
  lastPullResult: null,
  lastPullError: null
};
let lastPushedHash = '';

function ghError(label, status, text) {
  const e = Error(
    label + ': ' + status + ' ' +
    (status === 401 ? 'TOKEN INVALID OR EXPIRED — make a new SAVDO_BACKUP_TOKEN' : String(text || '').slice(0, 200))
  );
  e.status = status;
  return e;
}

// GET with token; on 401 (expired token) retry without it (works for public repos).
async function ghGet(url, extra = {}) {
  let res = await fetch(url, {headers: ghHeaders(extra)});
  if (res.status === 401) {
    const {Authorization, ...anon} = ghHeaders(extra);
    res = await fetch(url, {headers: anon});
  }
  return res;
}
function tag() {
  return String(process.env.SAVDO_BACKUP_TAG || 'savdo-data').trim();
}
function configured() {
  return !!token();
}

function ghHeaders(extra = {}) {
  return {
    Authorization: 'Bearer ' + token(),
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Savdo-Cloud-Backup',
    ...extra
  };
}

export function dumpFullDb(all) {
  const tables = {};
  for (const name of TABLES) {
    try {
      tables[name] = all(`SELECT * FROM ${name}`);
    } catch {
      tables[name] = [];
    }
  }
  return {
    version: 3,
    app: 'Savdo',
    full: true,
    exportedAt: new Date().toISOString(),
    tables
  };
}

export function restoreFullDb(payload, {run, tx, all, one, liveCount, force = false}) {
  if (!payload || payload.full !== true || !payload.tables || typeof payload.tables !== 'object') {
    return false;
  }
  const tables = payload.tables;
  const users = Array.isArray(tables.users) ? tables.users : [];
  if (!users.length) return false;

  let current = 0;
  try {
    current = typeof liveCount === 'function'
      ? Number(liveCount()) || 0
      : Number(one(`SELECT COUNT(*) AS c FROM users WHERE IFNULL(role,'')!='branch'`)?.c || 0);
  } catch {}
  if (current > 0 && !force) {
    console.warn('Restore blocked: live DB has', current, 'account(s) — refusing wipe');
    return false;
  }

  const insertRow = (table, row) => {
    if (!row || typeof row !== 'object') return;
    const cols = Object.keys(row);
    if (!cols.length) return;
    const ph = cols.map(() => '?').join(',');
    run(
      `INSERT OR REPLACE INTO ${table}(${cols.join(',')}) VALUES(${ph})`,
      ...cols.map(c => row[c])
    );
  };

  tx(() => {
    run('PRAGMA foreign_keys=OFF');
    for (const name of [...TABLES].reverse()) {
      try { run(`DELETE FROM ${name}`); } catch {}
    }
    try { run('DELETE FROM sessions'); } catch {}
    for (const name of TABLES) {
      const rows = Array.isArray(tables[name]) ? tables[name] : [];
      for (const row of rows) insertRow(name, row);
    }
    run('PRAGMA foreign_keys=ON');
  });

  const n = one(`SELECT COUNT(*) AS c FROM users WHERE IFNULL(role,'')!='branch'`)?.c || 0;
  return Number(n) > 0;
}

async function ensureRelease() {
  const r = repo();
  const t = tag();
  const get = await fetch(`https://api.github.com/repos/${r}/releases/tags/${encodeURIComponent(t)}`, {
    headers: ghHeaders()
  });
  if (get.status === 200) return get.json();
  if (get.status !== 404) {
    throw ghError('GitHub release read', get.status, await get.text());
  }
  const create = await fetch(`https://api.github.com/repos/${r}/releases`, {
    method: 'POST',
    headers: ghHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({
      tag_name: t,
      name: 'Savdo database backup',
      body: 'Automatic Savdo full DB backup. Do not delete this release.',
      draft: false,
      prerelease: false
    })
  });
  if (!create.ok) {
    throw ghError('GitHub release create', create.status, await create.text());
  }
  return create.json();
}

async function deleteAssetById(id) {
  if (!id) return;
  await fetch(`https://api.github.com/repos/${repo()}/releases/assets/${id}`, {
    method: 'DELETE',
    headers: ghHeaders()
  });
}

function backupAssets(release) {
  return (release.assets || [])
    .filter(a => /^savdo-full-backup(\.json|-\d+\.json)$/i.test(a.name))
    .sort((a, b) => {
      const ta = Date.parse(a.updated_at || a.created_at || 0) || 0;
      const tb = Date.parse(b.updated_at || b.created_at || 0) || 0;
      return tb - ta;
    });
}

export async function pushCloudBackup({all, dataDir}) {
  const payload = dumpFullDb(all);
  const body = JSON.stringify(payload);
  mkdirSync(dataDir, {recursive: true});
  writeJsonAtomic(path.join(dataDir, 'savdo-full-backup.json'), body);
  if (!configured()) return {ok: false, skipped: true, reason: 'no_token', local: true};

  // Skip upload when nothing changed (ignore the timestamp).
  const sameHash = createHash('sha256').update(JSON.stringify(payload.tables)).digest('hex');
  if (sameHash === lastPushedHash) return {ok: false, skipped: true, reason: 'unchanged'};

  try {
    const res = await pushToGithub(body, payload);
    lastPushedHash = sameHash;
    cloudState.lastPushAt = new Date().toISOString();
    cloudState.lastPushError = null;
    return res;
  } catch (e) {
    cloudState.lastPushError = e.message || String(e);
    throw e;
  }
}

async function pushToGithub(body, payload) {
  const release = await ensureRelease();
  const stamp = Date.now();
  const fileName = `savdo-full-backup-${stamp}.json`;
  const uploadUrl = String(release.upload_url || '').replace(/\{.*\}$/, '');

  // Upload NEW first — never delete old until new succeeds.
  const up = await fetch(`${uploadUrl}?name=${encodeURIComponent(fileName)}`, {
    method: 'POST',
    headers: ghHeaders({
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body))
    }),
    body
  });
  if (!up.ok) {
    throw ghError('GitHub upload', up.status, await up.text());
  }

  // Also refresh classic name (best-effort) without removing others first.
  try {
    const classic = (release.assets || []).find(a => a.name === 'savdo-full-backup.json');
    if (classic) await deleteAssetById(classic.id);
    await fetch(`${uploadUrl}?name=${encodeURIComponent('savdo-full-backup.json')}`, {
      method: 'POST',
      headers: ghHeaders({
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(body))
      }),
      body
    });
  } catch (e) {
    console.warn('Classic cloud name refresh skipped:', e.message || e);
  }

  // Prune old generations — always keep at least one besides the new.
  try {
    const fresh = await ensureRelease();
    const assets = backupAssets(fresh);
    for (const a of assets.slice(KEEP_CLOUD)) {
      await deleteAssetById(a.id);
    }
  } catch {}

  return {ok: true, bytes: body.length, at: payload.exportedAt, file: fileName};
}

export async function pullCloudBackup({run, tx, all, one, dataDir, liveCount}) {
  const opts = {run, tx, all, one, liveCount, force: false};

  const localPath = path.join(dataDir, 'savdo-full-backup.json');
  if (existsSync(localPath)) {
    try {
      const payload = JSON.parse(readFileSync(localPath, 'utf8'));
      if (restoreFullDb(payload, opts)) {
        return {ok: true, source: 'local'};
      }
    } catch (e) {
      console.warn('Local backup restore failed:', e.message || e);
    }
  }

  // On a local PC without a token the cloud is not used at all — never block
  // first start (no internet / no backup). On Render we always try.
  const cloudHost = !!(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);
  if (!configured() && !cloudHost) return {ok: false, skipped: true, reason: 'no_token'};

  const repos = [repo(), legacyRepo()].filter((r, k, a) => r && a.indexOf(r) === k);
  let lastErr = null;
  let sawAsset = false;
  cloudState.lastPullAt = new Date().toISOString();
  for (const r of repos) {
    let release = null;
    try {
      const get = await ghGet(`https://api.github.com/repos/${r}/releases/tags/${encodeURIComponent(tag())}`);
      if (get.status === 404) continue;
      if (!get.ok) throw ghError('GitHub release read ' + r, get.status, await get.text());
      release = await get.json();
    } catch (e) {
      lastErr = e.message || String(e);
      // API refused (rate limit / bad token): a PUBLIC release file can still be
      // downloaded directly from github.com, which has no API rate limit.
      try {
        const direct = await fetch(`https://github.com/${r}/releases/download/${encodeURIComponent(tag())}/savdo-full-backup.json`, {
          headers: {'User-Agent': 'Savdo-Cloud-Backup'}, redirect: 'follow'
        });
        if (direct.ok) {
          const text = await direct.text();
          const payload = JSON.parse(text);
          try { mkdirSync(dataDir, {recursive: true}); writeJsonAtomic(localPath, text); } catch {}
          sawAsset = true;
          if (restoreFullDb(payload, opts)) {
            const source = 'github-direct:' + r;
            cloudState.lastPullResult = 'ok ' + source;
            cloudState.lastPullError = null;
            return {ok: true, source};
          }
        }
      } catch {}
      continue;
    }
    for (const asset of backupAssets(release)) {
      sawAsset = true;
      try {
        const dl = await ghGet(asset.url, {Accept: 'application/octet-stream'});
        if (!dl.ok) {
          lastErr = 'download ' + r + '/' + asset.name + ': ' + dl.status;
          continue;
        }
        const text = await dl.text();
        const payload = JSON.parse(text);
        try {
          mkdirSync(dataDir, {recursive: true});
          writeJsonAtomic(localPath, text);
        } catch {}
        if (restoreFullDb(payload, opts)) {
          const source = 'github:' + r + '/' + asset.name;
          cloudState.lastPullResult = 'ok ' + source;
          cloudState.lastPullError = null;
          return {ok: true, source};
        }
        lastErr = 'restore rejected ' + r + '/' + asset.name;
      } catch (e) {
        lastErr = e.message || String(e);
      }
    }
  }
  if (lastErr || sawAsset) {
    cloudState.lastPullResult = 'failed';
    cloudState.lastPullError = lastErr || 'restore_failed';
    // error:true → server enters SAFE MODE (never overwrite a good backup).
    return {ok: false, error: true, reason: cloudState.lastPullError};
  }
  cloudState.lastPullResult = 'no_backup_yet';
  return {ok: false, skipped: true, reason: 'no_asset'};
}

export function backupStatus() {
  return {
    configured: configured(),
    repo: repo(),
    legacy_repo: legacyRepo() !== repo() ? legacyRepo() : null,
    tag: tag()
  };
}
