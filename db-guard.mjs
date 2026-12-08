/**
 * Ultra multi-layer DB protection — updates / redeploys must never wipe shops.
 *
 * Local PC locations (all written on every fortify):
 *   1) PRIMARY  — %LOCALAPPDATA%\Savdo\data
 *   2) SAFEBOX  — Documents\Savdo-Backup
 *   3) DESKTOP  — Desktop\Savdo-DB
 *   4) ONEDRIVE — OneDrive\Savdo-Backup (if folder exists)
 *   5) PROJECT  — <repo>/data  (hot mirror)
 */
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  existsSync,
  readdirSync,
  renameSync,
  unlinkSync,
  statSync
} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';

export function isEphemeralHost() {
  return !!(
    process.env.RENDER ||
    process.env.RENDER_SERVICE_ID ||
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.FLY_APP_NAME
  );
}

export function projectDataDir(root) {
  return path.join(root, 'data');
}

export function primaryDataDir(root) {
  const fromEnv = String(process.env.SAVDO_DATA_DIR || '').trim();
  if (fromEnv) return fromEnv;
  if (existsSync('/var/data')) return '/var/data';
  if (existsSync('/var/lib/savdo')) return '/var/lib/savdo';
  if (isEphemeralHost()) return projectDataDir(root);
  const win = process.env.LOCALAPPDATA || '';
  if (win) return path.join(win, 'Savdo', 'data');
  const home = process.env.HOME || process.env.USERPROFILE || '';
  if (home) {
    if (process.platform === 'darwin') {
      return path.join(home, 'Library', 'Application Support', 'Savdo', 'data');
    }
    return path.join(home, '.local', 'share', 'savdo', 'data');
  }
  return projectDataDir(root);
}

export function safeboxDir() {
  const fromEnv = String(process.env.SAVDO_SAFEBOX || '').trim();
  if (fromEnv) return fromEnv;
  if (isEphemeralHost()) return '';
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (!home) return '';
  if (process.platform === 'win32') return path.join(home, 'Documents', 'Savdo-Backup');
  return path.join(home, 'Savdo-Backup');
}

export function desktopBoxDir() {
  if (isEphemeralHost()) return '';
  const fromEnv = String(process.env.SAVDO_DESKTOP_BOX || '').trim();
  if (fromEnv) return fromEnv;
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (!home) return '';
  if (process.platform === 'win32') {
    const desk = process.env.OneDrive
      ? path.join(process.env.USERPROFILE || home, 'Desktop')
      : path.join(home, 'Desktop');
    // Prefer classic Desktop; fall back to OneDrive Desktop
    const candidates = [
      path.join(home, 'Desktop'),
      process.env.OneDrive ? path.join(process.env.OneDrive, 'Desktop') : '',
      desk
    ].filter(Boolean);
    for (const c of candidates) {
      if (existsSync(c)) return path.join(c, 'Savdo-DB');
    }
    return path.join(home, 'Desktop', 'Savdo-DB');
  }
  return path.join(home, 'Desktop', 'Savdo-DB');
}

export function oneDriveBoxDir() {
  if (isEphemeralHost()) return '';
  const od = process.env.OneDrive || process.env.OneDriveConsumer || '';
  if (od && existsSync(od)) return path.join(od, 'Savdo-Backup');
  return '';
}

/** Every independent folder we write to. */
export function allBackupDirs(dataDir, projectDir) {
  const list = [dataDir, safeboxDir(), desktopBoxDir(), oneDriveBoxDir(), projectDir]
    .filter(Boolean)
    .map(d => path.resolve(d));
  return [...new Set(list)];
}

export function copyDbBundle(srcDb, destDb, {overwrite = false} = {}) {
  if (!existsSync(srcDb)) return false;
  let srcSize = 0;
  try {
    srcSize = statSync(srcDb).size;
    if (srcSize < 100) return false;
  } catch {
    return false;
  }
  mkdirSync(path.dirname(destDb), {recursive: true});
  if (!overwrite && existsSync(destDb)) {
    try {
      if (statSync(destDb).size >= 100) return false;
    } catch {}
  }
  const tmp = destDb + '.tmp-copy';
  try {
    copyFileSync(srcDb, tmp);
    for (const suf of ['-wal', '-shm']) {
      const s = srcDb + suf;
      if (existsSync(s)) {
        try { copyFileSync(s, destDb + suf); } catch {}
      }
    }
    renameSync(tmp, destDb);
    return true;
  } catch (e) {
    try { unlinkSync(tmp); } catch {}
    try {
      copyFileSync(srcDb, destDb);
      return true;
    } catch {
      console.warn('copyDbBundle failed:', e.message || e);
      return false;
    }
  }
}

export function writeJsonAtomic(filePath, data) {
  mkdirSync(path.dirname(filePath), {recursive: true});
  const body = typeof data === 'string' ? data : JSON.stringify(data, null, 0);
  const tmp = filePath + '.tmp';
  writeFileSync(tmp, body, 'utf8');
  try {
    renameSync(tmp, filePath);
  } catch {
    copyFileSync(tmp, filePath);
    try { unlinkSync(tmp); } catch {}
  }
}

export function fileSha16(filePath) {
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

export function listSqliteCandidates(dirs) {
  const out = [];
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    const main = path.join(dir, 'savdo.sqlite');
    if (existsSync(main)) out.push(main);
    const mirrors = path.join(dir, 'mirrors');
    if (existsSync(mirrors)) {
      try {
        const dated = readdirSync(mirrors)
          .filter(f => /^savdo[-_].*\.sqlite$/i.test(f))
          .map(f => ({
            p: path.join(mirrors, f),
            t: (() => {
              try { return statSync(path.join(mirrors, f)).mtimeMs; } catch { return 0; }
            })()
          }))
          .sort((a, b) => b.t - a.t);
        for (const x of dated) out.push(x.p);
      } catch {}
    }
    // before-* emergency copies
    try {
      for (const f of readdirSync(dir)) {
        if (/^savdo-before-.*\.sqlite$/i.test(f)) out.push(path.join(dir, f));
      }
    } catch {}
    const json = path.join(dir, 'savdo-full-backup.json');
    if (existsSync(json)) out.push(json);
  }
  return [...new Set(out)];
}

/**
 * Mirror live sqlite + JSON into every safe location.
 * Also writes hour snapshots + guard manifest. Never deletes primary.
 */
export function fortifyMirrors({dbPath, dataDir, projectDir, dumpJson, checkpoint, stats}) {
  const uniq = allBackupDirs(dataDir, projectDir);
  try {
    if (typeof checkpoint === 'function') checkpoint();
  } catch {}

  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const hour = String(now.getHours()).padStart(2, '0');
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const sha = fileSha16(dbPath);
  const manifest = {
    app: 'Savdo',
    guard: 2,
    at: now.toISOString(),
    host: hostLabel(),
    sha16: sha,
    size: (() => { try { return statSync(dbPath).size; } catch { return 0; } })(),
    stats: stats || null,
    dirs: uniq
  };

  for (const dir of uniq) {
    try {
      mkdirSync(dir, {recursive: true});
      mkdirSync(path.join(dir, 'mirrors'), {recursive: true});
      const destMain = path.join(dir, 'savdo.sqlite');
      if (path.resolve(destMain) !== path.resolve(dbPath)) {
        copyDbBundle(dbPath, destMain, {overwrite: true});
      }
      copyDbBundle(dbPath, path.join(dir, 'mirrors', 'savdo-latest.sqlite'), {overwrite: true});
      copyDbBundle(dbPath, path.join(dir, 'mirrors', `savdo-${day}.sqlite`), {overwrite: true});
      copyDbBundle(dbPath, path.join(dir, 'mirrors', `savdo-hour-${hour}.sqlite`), {overwrite: true});
      // Rolling "last good" with timestamp every fortify (kept pruned)
      copyDbBundle(dbPath, path.join(dir, 'mirrors', `savdo-snap-${stamp}.sqlite`), {overwrite: true});

      if (typeof dumpJson === 'function') {
        const payload = dumpJson();
        writeJsonAtomic(path.join(dir, 'savdo-full-backup.json'), payload);
        writeJsonAtomic(path.join(dir, 'mirrors', `savdo-full-${day}.json`), payload);
      }
      writeJsonAtomic(path.join(dir, 'savdo-guard.json'), manifest);
      // README so humans know not to delete
      try {
        writeFileSync(
          path.join(dir, 'НЕ-НЕСТ-КУНЕД.txt'),
          'Ин папкаи нусхаи базаи Savdo аст.\nНест накунед / Do not delete.\n' +
            'Асосӣ: savdo.sqlite\nБарқарор: RESTORE-BAZA.bat дар папкаи Savdo\n',
          'utf8'
        );
      } catch {}
      pruneOld(path.join(dir, 'mirrors'), 60);
    } catch (e) {
      console.warn('fortify mirror', dir, e.message || e);
    }
  }
  return {dirs: uniq, sha, manifest};
}

function pruneOld(dir, keep) {
  if (!existsSync(dir)) return;
  try {
    const files = readdirSync(dir)
      .filter(f => /^(savdo-\d{4}-\d{2}-\d{2}|savdo-snap-|savdo-full-\d{4}|savdo-hour-)/i.test(f))
      .map(f => ({f, t: statSync(path.join(dir, f)).mtimeMs}))
      .sort((a, b) => b.t - a.t);
    // Always keep latest + day + hour names
    const keepNames = new Set(
      files.filter(x => /latest|savdo-\d{4}-\d{2}-\d{2}\.sqlite$|hour-/i.test(x.f)).map(x => x.f)
    );
    let kept = 0;
    for (const x of files) {
      if (keepNames.has(x.f)) continue;
      kept++;
      if (kept > keep) {
        try { unlinkSync(path.join(dir, x.f)); } catch {}
      }
    }
  } catch {}
}

export function safeUnlink(filePath, protectedPaths = []) {
  const abs = path.resolve(filePath);
  for (const p of protectedPaths) {
    if (p && path.resolve(p) === abs) {
      console.warn('BLOCKED delete of protected DB file:', abs);
      return false;
    }
    if (p && (abs === path.resolve(p + '-wal') || abs === path.resolve(p + '-shm'))) {
      console.warn('BLOCKED delete of protected WAL:', abs);
      return false;
    }
  }
  if (/savdo\.sqlite$/i.test(abs) && !/mirrors[\\/]/i.test(abs) && !/before-/i.test(abs)) {
    console.warn('BLOCKED delete of primary-looking sqlite:', abs);
    return false;
  }
  try {
    unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function hostLabel() {
  try {
    return os.hostname() || 'host';
  } catch {
    return 'host';
  }
}

export function guardStatus(dataDir, projectDir) {
  const dirs = allBackupDirs(dataDir, projectDir);
  return {
    dirs,
    copies: dirs.map(d => {
      const p = path.join(d, 'savdo.sqlite');
      let size = 0;
      let mtime = null;
      try {
        const st = statSync(p);
        size = st.size;
        mtime = st.mtime.toISOString();
      } catch {}
      return {dir: d, size, mtime, ok: size > 100};
    })
  };
}
