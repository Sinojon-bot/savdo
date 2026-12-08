import {cpSync, mkdirSync, rmSync, existsSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const www = path.join(here, 'www');
if (existsSync(www)) rmSync(www, {recursive: true, force: true});
mkdirSync(www, {recursive: true});

for (const f of ['index.html', 'app.js', 'sw.js', 'manifest.webmanifest', 'download.html', 'invite.html', 'phone.html', 'privacy.html']) {
  cpSync(path.join(root, f), path.join(www, f));
}
cpSync(path.join(root, 'icons'), path.join(www, 'icons'), {recursive: true});

// The server builds /i18n.js on the fly — inside the APK there is no server,
// so write the same bundle as a real file (otherwise texts show as raw keys).
const {clientBundle} = await import(pathToFileURL(path.join(root, 'i18n.mjs')).href);
writeFileSync(path.join(www, 'i18n.js'), clientBundle(), 'utf8');

writeFileSync(
  path.join(www, 'README-SHELL.txt'),
  'Savdo mobile shell. Works offline; syncs with the cloud hub when online.\n',
  'utf8'
);
console.log('www synced for Capacitor (with i18n.js)');
