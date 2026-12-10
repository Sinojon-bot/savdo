#!/usr/bin/env node
/** PIN brute-force guard + movements window. node tools/security-test.mjs [baseUrl] */
const BASE = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '');
let tok = '';
async function api(path, body) {
  const r = await fetch(`${BASE}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json', 'X-Savdo-Lang': 'tg', ...(tok ? {Authorization: 'Bearer ' + tok} : {})},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const j = await r.json();
  if (j.token) tok = j.token;
  return {status: r.status, ...j};
}
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✓', m); } else { fail++; console.log('✗', m); } };
const phone = `92${String(Date.now()).slice(-7)}`;
await api('register', {phone, pin: '4321', name: 'Sec Shop'});
tok = '';
for (let i = 0; i < 5; i++) await api('login', {phone, pin: '0000'});
let r = await api('login', {phone, pin: '4321'});
ok(r.status === 429 && /дақиқа/.test(r.error || ''), 'correct PIN blocked after 5 wrong tries — ' + r.error);
// other account from another "client" is not blocked by this account's lock
const phone2 = `93${String(Date.now()).slice(-7)}`;
r = await api('register', {phone: phone2, pin: '5555', name: 'Other'});
ok(r.status === 200, 'other account still works');
// app-unlock guard
for (let i = 0; i < 5; i++) await api('app-unlock', {pin: '0000'});
r = await api('app-unlock', {pin: '5555'});
ok(r.status === 429, 'app-unlock locked after 5 wrong');
// health has no local paths for internet requests
const h = await fetch(`${BASE}/api/health`, {headers: {'X-Forwarded-For': '8.8.8.8'}}).then(x => x.json());
ok(!('data_dir' in h) && !('safebox' in h), 'public health hides folder paths');
// movements window
const s = await api('state');
ok(/^\d{4}-\d{2}-\d{2}$/.test(s.movements_since || ''), 'state has movements_since ' + s.movements_since);
const m = await api('movements?from=0000-00-00');
ok(m.ok && Array.isArray(m.movements), 'full history endpoint works');
console.log(`\n=== SECURITY RESULT === passed=${pass} failed=${fail}`);
process.exit(fail ? 1 : 0);
