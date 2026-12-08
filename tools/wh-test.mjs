#!/usr/bin/env node
/** Central warehouse → shop transfers + director-only delete. node tools/wh-test.mjs [baseUrl] */
const BASE = (process.argv[2] || 'http://127.0.0.1:4173').replace(/\/$/, '');
let tok = '';
const phone = `91${String(Date.now()).slice(-7)}`;
async function api(path, body) {
  const r = await fetch(`${BASE}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json', 'X-Savdo-Lang': 'tg', ...(tok ? {Authorization: 'Bearer ' + tok} : {})},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const j = await r.json();
  if (j.token) tok = j.token;
  if (!r.ok) { const e = Error(j.error || r.status); e.status = r.status; throw e; }
  return j;
}
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✓', m); } else { fail++; console.log('✗', m); } };
async function rejects(fn, m) { try { await fn(); ok(false, m + ' (should fail)'); } catch (e) { ok(true, m + ' — ' + e.message); } }
const st = () => api('state');
const prod = (s, name) => s.products.find(p => p.name === name);

await api('register', {phone, pin: '4321', name: 'Мағозаи 1', biz_mode: 'company'});
await api('biz-mode', {biz_mode: 'company'});
await api('app-unlock', {pin: '4321'});
let s = await st();
const shopId = s.user.active_shop_id;
ok(s.user.shop_type === 'shop', 'main is a shop');
const wh = await api('shops', {name: 'Анбори марказӣ', type: 'warehouse'});
ok(wh.shops.find(x => x.id === wh.id)?.type === 'warehouse', 'warehouse created with type');
await api('shops/switch', {id: wh.id});
s = await st();
ok(s.user.shop_type === 'warehouse' && s.user.active_shop_id === wh.id, 'switched into warehouse');
await api('product', {name: 'Лампа 12W', category: 'Лампа', cost: 9, price: 15, stock: 100, unit: 'pcs', barcode: '4600001'});
await api('product', {name: 'Кабель', category: 'Электрика', cost: 7, price: 11, stock: 50, unit: 'pcs'});
s = await st();
const lamp = prod(s, 'Лампа 12W'), cab = prod(s, 'Кабель');
await rejects(() => api('warehouse/send', {to: shopId, items: [{product: lamp.id, qty: 101}]}), 'cannot send more than stock');
const t1 = await api('warehouse/send', {to: shopId, items: [{product: lamp.id, qty: 30}, {product: cab.id, qty: 5}], note: 'тест'});
ok(t1.doc_no?.startsWith('T-') && t1.units === 35, 'transfer doc ' + t1.doc_no);
s = await st();
ok(prod(s, 'Лампа 12W').stock === 70 && prod(s, 'Кабель').stock === 45, 'warehouse stock decreased');
ok(s.movements.filter(m => m.kind === 'transfer_out').length === 2, 'transfer_out movements');
await api('shops/switch', {id: shopId});
s = await st();
ok(prod(s, 'Лампа 12W')?.stock === 30 && prod(s, 'Кабель')?.stock === 5, 'shop got products (auto-created)');
ok(prod(s, 'Лампа 12W')?.barcode === '4600001', 'barcode copied');
// second transfer merges into same product
await api('shops/switch', {id: wh.id});
await api('warehouse/send', {to: shopId, items: [{product: lamp.id, qty: 10}]});
await api('shops/switch', {id: shopId});
s = await st();
ok(s.products.filter(p => p.name === 'Лампа 12W').length === 1 && prod(s, 'Лампа 12W').stock === 40, 'second transfer merged (40)');
// delete transfer from shop side reverses both
const tin = s.movements.find(m => m.kind === 'transfer_in' && m.doc_no === t1.doc_no);
const del = await api('movement/delete', {id: tin.id});
ok(del.deleted === 4, 'transfer delete removed both sides (4 rows)');
s = await st();
ok(prod(s, 'Лампа 12W').stock === 10 && prod(s, 'Кабель').stock === 0, 'shop stock reverted');
await api('shops/switch', {id: wh.id});
s = await st();
ok(prod(s, 'Лампа 12W').stock === 90 && prod(s, 'Кабель').stock === 50, 'warehouse stock reverted');
// receipt + delete
await api('movement', {kind: 'receipt', product: cab.id, qty: 20, cost: 7, pay: 'cash'});
s = await st();
ok(prod(s, 'Кабель').stock === 70, 'receipt +20');
const rc = s.movements.find(m => m.kind === 'receipt');
await api('movement/delete', {id: rc.id});
s = await st();
ok(prod(s, 'Кабель').stock === 50 && !s.movements.find(m => m.id === rc.id), 'receipt deleted, stock back to 50');
// receipt into WH2 + delete
await api('movement', {kind: 'receipt', product: cab.id, qty: 4, cost: 7, pay: 'cash', warehouse: 2});
s = await st();
ok(Number(prod(s, 'Кабель').stock2) === 4, 'receipt into WH2');
await api('movement/delete', {id: s.movements.find(m => m.kind === 'receipt').id});
s = await st();
ok(Number(prod(s, 'Кабель').stock2) === 0 && prod(s, 'Кабель').stock === 50, 'WH2 receipt deleted correctly');
// expense + delete
await api('movement', {kind: 'expense', amount: 50, note: 'Иҷора'});
s = await st();
const ex = s.movements.find(m => m.kind === 'expense');
await api('movement/delete', {id: ex.id});
s = await st();
ok(!s.movements.find(m => m.kind === 'expense'), 'expense deleted');
// sale (cart) + delete
try { await api('shift/open', {cash: 0, pin: '4321'}); } catch {}
await api('cart/checkout', {items: [{product: lamp.id, qty: 3, price: 15}], pay_method: 'cash'});
s = await st();
ok(prod(s, 'Лампа 12W').stock === 87, 'sale -3');
const sale = s.movements.find(m => m.kind === 'sale');
await api('movement/delete', {id: sale.id});
s = await st();
ok(prod(s, 'Лампа 12W').stock === 90 && !s.movements.find(m => m.kind === 'sale'), 'sale deleted, stock 90');
// receipt whose goods were already sent → cannot delete
await api('movement', {kind: 'receipt', product: cab.id, qty: 10, cost: 7, pay: 'cash'});
s = await st();
const rc2 = s.movements.find(m => m.kind === 'receipt');
await api('warehouse/send', {to: shopId, items: [{product: cab.id, qty: 60}]});
await rejects(() => api('movement/delete', {id: rc2.id}), 'cannot delete receipt whose goods are gone');
// staff (not director) cannot delete
const staffPhone = `93${String(Date.now()).slice(-7)}`;
await api('staff', {name: 'Кассир', phone: staffPhone, role: 'cashier', pin: '5678', permissions: ['kassa', 'shift', 'stock']});
tok = '';
await api('login', {phone: staffPhone, pin: '5678'});
try { await api('app-unlock', {pin: '5678'}); } catch {}
await rejects(() => api('movement/delete', {id: rc2.id}), 'cashier cannot delete operation');
await rejects(() => api('payment/delete', {id: 1}), 'cashier cannot delete payment');
console.log(`\n=== WAREHOUSE/DELETE RESULT === passed=${pass} failed=${fail}`);
process.exit(fail ? 1 : 0);
