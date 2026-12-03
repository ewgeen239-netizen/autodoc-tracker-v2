// node tests/api.test.mjs — Edge Function «api» с заглушками Deno и базы.
// Проверяет главное в безопасности: без верной подписи Telegram записи нет.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const BOT_TOKEN = '123456:TEST';
const NEW_TOKEN = '777777:NEWBOT';
const env = { BOT_TOKEN, BOT_TOKENS: ' ' + NEW_TOKEN + ', ', PROJECT_URL: 'https://db.test', SERVICE_ROLE_KEY: 'svc' };
let handler; const calls = [];
globalThis.Deno = { env: { get: k => env[k] }, serve: fn => { handler = fn; } };
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
  return new Response(String(url).includes('select=') ? '[]' : '', { status: 201 });
};
await import('../supabase/functions/api/index.ts');

function initData(user, authDate = Math.floor(Date.now() / 1000), token = BOT_TOKEN) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: 'q1', user: JSON.stringify(user) });
  const dcs = [...p.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  return p.toString();
}
const post = (body) => handler(new Request('https://fn.test/api', { method: 'POST', body: JSON.stringify(body) }));
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const me = { id: 777, first_name: 'Ewa' };

await t('подпись чужим токеном — 401 с причиной', async () => {
  const r = await post({ initData: initData(me, undefined, '999:OTHER'), action: 'hello' });
  assert.equal(r.status, 401); assert.equal((await r.json()).reason, 'bad_signature');
});
await t('подпись вторым ботом из BOT_TOKENS принимается', async () => {
  const r = await post({ initData: initData({ ...me, id: 790 }, undefined, NEW_TOKEN), action: 'ping' });
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.uid, '790'); assert.equal(j.tokens, 2);
});
await t('просроченный initData — 401', async () => {
  const r = await post({ initData: initData(me, Math.floor(Date.now() / 1000) - 90000), action: 'hello' });
  assert.equal(r.status, 401); assert.equal((await r.json()).reason, 'expired');
});
await t('подменённый user после подписи — 401', async () => {
  const good = new URLSearchParams(initData(me));
  good.set('user', JSON.stringify({ id: 1, first_name: 'Hacker' }));
  const r = await post({ initData: good.toString(), action: 'hello' });
  assert.equal(r.status, 401);
});
await t('верная подпись — uid берётся из подписи', async () => {
  const r = await post({ initData: initData(me), action: 'hello' });
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.uid, '777'); assert.match(j.pub, /^[0-9a-f]{16}$/);
});
await t('rank: премия с обецностью ×1,25 проходит', async () => {
  const r = await post({ initData: initData({ ...me, id: 791 }), action: 'rank', row: { month: new Date().toISOString().slice(0, 7), peaks: 1000, hours: 16, shifts: 2, bonus: 1000 * 0.74 * 1.25 } });
  assert.equal(r.status, 200);
});
await t('rank: неправдоподобная премия — 422', async () => {
  const r = await post({ initData: initData({ ...me, id: 778 }), action: 'rank', row: { month: new Date().toISOString().slice(0, 7), peaks: 100, hours: 8, shifts: 1, bonus: 5000 } });
  assert.equal(r.status, 422);
});
await t('rank: пишет доверенный uid, а не присланный', async () => {
  calls.length = 0;
  const r = await post({ initData: initData({ ...me, id: 779 }), action: 'rank', row: { uid: '1', month: new Date().toISOString().slice(0, 7), peaks: 1000, hours: 16, shifts: 2, bonus: 100, name: '<b>x</b>', team: 'dark', group: 'B' } });
  assert.equal(r.status, 200);
  const w = calls.find(c => c.url.includes('/leaderboard'));
  assert.equal(w.body.uid, '779'); assert.equal(w.body.name, 'bx/b');
  assert.equal(w.body.team, 'dark'); assert.equal(w.body.grp, 'B');
});
await t('profile: плохая смена — 400, хорошая — rebuild', async () => {
  assert.equal((await post({ initData: initData({ ...me, id: 780 }), action: 'profile', team: 'red', group: 'A' })).status, 400);
  calls.length = 0;
  const r = await post({ initData: initData({ ...me, id: 781 }), action: 'profile', team: 'dark', group: 'B', off: ['2026-10-20', 'drop table'] });
  assert.equal(r.status, 200);
  const w = calls.find(c => c.url.includes('/bot_users'));
  assert.equal(w.body.rebuild, true); assert.deepEqual(w.body.off, ['2026-10-20']);
});
await t('частые запросы — 429', async () => {
  const d = initData({ ...me, id: 782 });
  await post({ initData: d, action: 'consent' });
  assert.equal((await post({ initData: d, action: 'consent' })).status, 429);
});
await t('payday: дата зарплаты пишется с доверенным uid, мусор — 400', async () => {
  const now = new Date(), W = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const day = now.toISOString().slice(0, 10);
  assert.equal((await post({ initData: initData({ ...me, id: 783 }), action: 'payday', month: W, paid_on: '2020-01-01' })).status, 400);
  assert.equal((await post({ initData: initData({ ...me, id: 784 }), action: 'payday', month: W, paid_on: '2026-02-31' })).status, 400);
  calls.length = 0;
  const r = await post({ initData: initData({ ...me, id: 785 }), action: 'payday', month: W, paid_on: day, uid: '1' });
  assert.equal(r.status, 200);
  const w = calls.find(c => c.url.includes('/paydays'));
  assert.equal(w.body.uid, '785'); assert.equal(w.body.paid_on, day); assert.equal(w.body.kind, 'main');
  calls.length = 0;
  assert.equal((await post({ initData: initData({ ...me, id: 786 }), action: 'payday', month: W, paid_on: '' })).status, 200);
  assert.equal(calls.find(c => c.url.includes('/paydays')).method, 'DELETE');
});
await t('paydays: наружу только счётчики по датам', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async url => new Response(JSON.stringify(String(url).includes('/paydays')
    ? [{ month: '2026-09', paid_on: '2026-10-09' }, { month: '2026-09', paid_on: '2026-10-09' }, { month: '2026-09', paid_on: '2026-10-08' }] : []), { status: 200 });
  try {
    const r = await post({ initData: initData({ ...me, id: 787 }), action: 'paydays' });
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.deepEqual(j.reports, { '2026-09': { '2026-10-09': 2, '2026-10-08': 1 } });
    assert.ok(!JSON.stringify(j).includes('uid'));
  } finally { globalThis.fetch = real; }
});
await t('indirect: сумма и часы с доверенным uid, неправдоподобное — 422', async () => {
  const M = new Date().toISOString().slice(0, 7);
  assert.equal((await post({ initData: initData({ ...me, id: 788 }), action: 'indirect', month: M, amount: 5000, hours: 10 })).status, 422);
  calls.length = 0;
  const r = await post({ initData: initData({ ...me, id: 789 }), action: 'indirect', month: M, amount: 900, hours: 60, uid: '1' });
  assert.equal(r.status, 200);
  const w = calls.find(c => c.url.includes('/indirect'));
  assert.equal(w.body.uid, '789'); assert.equal(w.body.amount, 900); assert.equal(w.body.hours, 60);
  calls.length = 0;
  assert.equal((await post({ initData: initData({ ...me, id: 792 }), action: 'indirect', month: M, amount: 0, hours: 0 })).status, 200);
  assert.equal(calls.find(c => c.url.includes('/indirect')).method, 'DELETE');
});
await t('indirect_stats: средняя ставка и медиана без uid', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async url => new Response(JSON.stringify(String(url).includes('/indirect')
    ? [{ month: '2026-09', amount: 600, hours: 60 }, { month: '2026-09', amount: 1200, hours: 80 }, { month: '2026-09', amount: 300, hours: 20 }] : []), { status: 200 });
  try {
    const j = await (await post({ initData: initData({ ...me, id: 793 }), action: 'indirect_stats' })).json();
    assert.deepEqual(j.months['2026-09'], { n: 3, rate: 13.13, median: 15, hours: 160 });   // 2100 / 160; ставки 10, 15, 15
    assert.ok(!JSON.stringify(j).includes('uid'));
  } finally { globalThis.fetch = real; }
});
await t('rank: Indirect в премии — только сколько записано на сервере', async () => {
  const M = new Date().toISOString().slice(0, 7), real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => new Response(String(url).includes('/indirect?') ? JSON.stringify([{ amount: 900 }]) : '', { status: 201 });
  try {
    const row = { month: M, peaks: 0, hours: 8, shifts: 1, indirect: 900 };
    assert.equal((await post({ initData: initData({ ...me, id: 794 }), action: 'rank', row: { ...row, bonus: 900 } })).status, 200);
    assert.equal((await post({ initData: initData({ ...me, id: 795 }), action: 'rank', row: { ...row, bonus: 5000, indirect: 5000 } })).status, 422);
    // (Indirect 900 + Cross Training 200) × 1,25 = 1375 — проходит, больше — нет
    await new Promise(r => setTimeout(r, 1010));
    assert.equal((await post({ initData: initData({ ...me, id: 794 }), action: 'rank', row: { ...row, bonus: 1375, cross: 200, pf: 1.25 } })).status, 200);
    await new Promise(r => setTimeout(r, 1010));
    assert.equal((await post({ initData: initData({ ...me, id: 794 }), action: 'rank', row: { ...row, bonus: 1400, cross: 200, pf: 1.25 } })).status, 422);
  } finally { globalThis.fetch = real; }
});
await t('rank: станции в строке — только известные и правдоподобные', async () => {
  const M = new Date().toISOString().slice(0, 7), real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, init = {}) => { if (String(url).endsWith('/leaderboard')) sent.push(JSON.parse(init.body)); return new Response('', { status: 201 }); };
  try {
    const st = { os: { p: 700, h: 12 }, pa: { p: 3000, h: 16 }, xx: { p: 5, h: 1 }, sio: { p: 99999, h: 1 }, pc: '<b>' };
    const r = await post({ initData: initData({ ...me, id: 797 }), action: 'rank', row: { month: M, peaks: 3700, hours: 28, shifts: 4, bonus: 0, st } });
    assert.equal(r.status, 200);
    assert.deepEqual(sent[0].st, { os: { p: 700, h: 12 }, pa: { p: 3000, h: 16 } });
  } finally { globalThis.fetch = real; }
});
await t('peaks: записи месяца с доверенным uid, мусор отбрасывается', async () => {
  const M = new Date().toISOString().slice(0, 7);
  calls.length = 0;
  const entries = [
    { id: 1730000000001, station: 'zk', day: `${M}-02`, peaks: 300, hours: 8, from: '22:00', to: '06:00', added: '06:10' },
    { id: 1730000000002, station: 'pa', day: '2020-01-01', peaks: 300, hours: 8 },          // чужой месяц
    { id: 1730000000003, station: '<b>', day: `${M}-03`, peaks: 300, hours: 8 },           // мусорная станция
    { id: 1730000000004, station: 'os', day: `${M}-03`, peaks: 300, hours: 40 },           // 40 часов
  ];
  const r = await post({ initData: initData({ ...me, id: 796 }), action: 'peaks', month: M, entries, uid: '1' });
  assert.equal(r.status, 200); assert.equal((await r.json()).n, 1);
  const del = calls.find(c => c.method === 'DELETE');
  assert.match(del.url, /peaks\?uid=eq\.796&month=eq\..*admin_at=is\.null/);
  const w = calls.find(c => c.method === 'POST');
  assert.equal(w.body.length, 1); assert.equal(w.body[0].uid, '796'); assert.equal(w.body[0].station, 'zk'); assert.equal(w.body[0].t_from, '22:00');
});
await t('peaks: правку админа телефон не перетирает и получает её в ответе', async () => {
  const M = new Date().toISOString().slice(0, 7), real = globalThis.fetch, seen = [];
  globalThis.fetch = async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (String(url).includes('admin_at=not.is.null')) return new Response(JSON.stringify([{ id: 11, day: `${M}-04`, station: 'sio', peaks: 500, hours: 8, t_from: null, t_to: null, deleted: false },
      { id: 12, day: `${M}-05`, station: 'pa', peaks: 10, hours: 1, deleted: true }]), { status: 200 });
    return new Response('', { status: 201 });
  };
  try {
    const entries = [11, 12, 13].map(id => ({ id, station: 'os', day: `${M}-04`, peaks: 500, hours: 8 }));
    const j = await (await post({ initData: initData({ ...me, id: 797 }), action: 'peaks', month: M, entries })).json();
    assert.deepEqual(j.fixes.map(f => [f.id, f.station, f.deleted]), [[11, 'sio', false], [12, 'pa', true]]);
    assert.deepEqual(seen.find(c => c.method === 'POST').body.map(r => r.id), [13]);   // своё — только 13
  } finally { globalThis.fetch = real; }
});
// Скринька: маленькая база в памяти + перехват сообщений Telegram.
function boxDb(adminIds = ['42']) {
  const rows = [], tg = []; let seq = 0;
  const pick = (url) => { const q = new URL(url).searchParams; let out = rows;
    for (const [k, v] of q) { if (['select', 'order', 'limit'].includes(k)) continue;
      const [op, val] = [v.slice(0, v.indexOf('.')), v.slice(v.indexOf('.') + 1)];
      out = out.filter(r => op === 'eq' ? String(r[k]) === val : op === 'gte' ? r[k] >= val : op === 'is' ? String(r[k]) === val : true); }
    return out; };
  const fetch = async (url, init = {}) => {
    url = String(url); const m = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null;
    if (url.startsWith('https://api.telegram.org/')) { tg.push(body); return new Response('{"ok":true}', { status: 200 }); }
    if (url.includes('/admins?')) return new Response(JSON.stringify(adminIds.map(uid => ({ uid }))), { status: 200 });
    if (url.includes('/bot_users?')) return new Response(m === 'GET' ? JSON.stringify([{ team: 'dark', grp: 'D' }]) : '', { status: 200 });
    if (!url.includes('/feedback')) return new Response('', { status: 201 });
    if (m === 'POST') { const r = { id: ++seq, status: 'new', reaction: null, reply: null, reply_by: null, seen: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...body }; rows.push(r); return new Response(JSON.stringify([r]), { status: 201 }); }
    if (m === 'PATCH') { const hit = pick(url); hit.forEach(r => Object.assign(r, body)); return new Response(JSON.stringify(hit), { status: 200 }); }
    if (m === 'DELETE') { const hit = new Set(pick(url)); rows.splice(0, rows.length, ...rows.filter(r => !hit.has(r))); return new Response(null, { status: 204 }); }
    return new Response(JSON.stringify([...pick(url)].reverse()), { status: 200 });
  };
  return { rows, tg, fetch };
}
await t('скринька: запись с доверенным uid, админам уходит сообщение, лимит в сутки', async () => {
  const real = globalThis.fetch, B = boxDb(['42', '43']); globalThis.fetch = B.fetch;
  try {
    const w = { ...me, id: 801, first_name: 'Ola', username: 'ola' };
    const r = await post({ initData: initData(w), action: 'box_add', kind: 'missing', text: '  Нет  кнопки\n\n\n\nсмены <b>x</b>\u0007 ', anon: false, uid: '1' });
    assert.equal(r.status, 200);
    assert.equal(B.rows[0].uid, '801'); assert.equal(B.rows[0].body, 'Нет  кнопки\n\nсмены <b>x</b>'); assert.equal(B.rows[0].team, 'dark');
    assert.deepEqual(B.tg.map(m => m.chat_id).sort(), ['42', '43']);
    assert.match(B.tg[0].text, /Не хватает #1[\s\S]*Ola @ola · DARK D[\s\S]*смены &lt;b&gt;x&lt;\/b&gt;/);
    assert.equal(B.tg[0].reply_markup.inline_keyboard[0][0].web_app.url.endsWith('#boxadm'), true);
    assert.equal((await post({ initData: initData({ ...w, id: 803 }), action: 'box_add', kind: 'nope', text: 'abc' })).status, 422);
    assert.equal((await post({ initData: initData({ ...w, id: 802 }), action: 'box_add', kind: 'idea', text: 'ab' })).status, 422);
    for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 1010)); assert.equal((await post({ initData: initData(w), action: 'box_add', kind: 'idea', text: 'идея ' + i })).status, 200); }
    await new Promise(r => setTimeout(r, 1010));
    assert.equal((await post({ initData: initData(w), action: 'box_add', kind: 'idea', text: 'шестая' })).status, 429);
    const mine = await (await post({ initData: initData(w), action: 'box_mine' })).json();
    assert.equal(mine.items.length, 5);
  } finally { globalThis.fetch = real; }
});
await t('скринька: аноним скрыт от админа; не админ — 403; статус, реакция, ответ доходят автору; удаление', async () => {
  const real = globalThis.fetch, B = boxDb(['42']); globalThis.fetch = B.fetch;
  try {
    await post({ initData: initData({ ...me, id: 811, first_name: 'Jan', username: 'jan' }), action: 'box_add', kind: 'complaint', text: 'Жалоба на автобус', anon: true });
    assert.match(B.tg[0].text, /от аноним/); assert.doesNotMatch(B.tg[0].text, /Jan|811/);
    assert.equal((await post({ initData: initData({ ...me, id: 812 }), action: 'box_list' })).status, 403);
    assert.equal((await post({ initData: initData({ ...me, id: 812 }), action: 'box_set', id: 1, status: 'done' })).status, 403);
    assert.equal((await post({ initData: initData({ ...me, id: 812 }), action: 'box_del', id: 1 })).status, 403);
    const admin = initData({ id: 42, first_name: 'Boss' });
    const l = await (await post({ initData: admin, action: 'box_list' })).json();
    assert.equal(l.items[0].uid, undefined); assert.equal(l.items[0].name, null); assert.equal(l.items[0].username, null);
    assert.equal(l.counts.new, 1); assert.equal(l.counts.unseen, 1); assert.equal(B.rows[0].seen, true);
    assert.equal((await post({ initData: admin, action: 'box_set', id: 1, status: 'maybe' })).status, 422);
    await new Promise(r => setTimeout(r, 1010)); B.tg.length = 0;
    const s1 = await (await post({ initData: admin, action: 'box_set', id: 1, status: 'work', reaction: '👍', reply: 'Разберёмся\nдо пятницы' })).json();
    assert.equal(s1.item.status, 'work'); assert.equal(s1.told, true); assert.equal(B.rows[0].reply_by, 'Boss');
    assert.equal(B.tg[0].chat_id, '811'); assert.match(B.tg[0].text, /В работе[\s\S]*👍[\s\S]*Разберёмся\nдо пятницы/);
    await new Promise(r => setTimeout(r, 1010)); B.tg.length = 0;
    const s2 = await (await post({ initData: admin, action: 'box_set', id: 1, status: 'work' })).json();
    assert.equal(s2.told, false); assert.equal(B.tg.length, 0);                  // ничего не поменялось — не пишем
    await new Promise(r => setTimeout(r, 1010));
    await post({ initData: admin, action: 'box_set', id: 1, status: 'done', quiet: true });
    assert.equal(B.rows[0].status, 'done'); assert.equal(B.tg.length, 0);
    assert.equal((await post({ initData: admin, action: 'box_del', id: 1 })).status, 200); assert.equal(B.rows.length, 0);
    const h = await (await post({ initData: initData({ id: 42, first_name: 'Boss' }), action: 'hello' })).json();
    assert.equal(h.admin, true);
  } finally { globalThis.fetch = real; }
});
await t('CORS: по умолчанию разрешён только сайт приложения', async () => {
  const req = origin => handler(new Request('https://fn.test/api', { method: 'OPTIONS', headers: { origin } }));
  assert.equal((await req('https://evil.example')).headers.get('Access-Control-Allow-Origin'), 'https://ewgeen239-netizen.github.io');
  assert.equal((await req('https://ewgeen239-netizen.github.io')).headers.get('Access-Control-Allow-Origin'), 'https://ewgeen239-netizen.github.io');
});
await t('чужие записи и админка: обычный пользователь получает 403, свои записи — только свои', async () => {
  for (const action of ['box_list', 'box_set', 'box_del']) {
    const r = await post({ initData: initData({ id: 880 + action.length }), action, id: 1, status: 'done' });
    assert.equal(r.status, 403, action);
  }
  calls.length = 0;
  await post({ initData: initData({ id: 899 }), action: 'box_mine', uid: '42' });
  assert.ok(calls.some(c => /feedback\?uid=eq\.899&/.test(c.url)) && !calls.some(c => /uid=eq\.42/.test(c.url)));
});
await t('rank_who: не админ — 403; админу — кто это по pub, без лишних запросов', async () => {
  const real = globalThis.fetch, seen = [];
  const month = new Date().toISOString().slice(0, 7);
  globalThis.fetch = async (url) => {
    url = String(url); seen.push(url);
    const J = v => new Response(JSON.stringify(v), { status: 200 });
    if (url.includes('/admins?')) return J([{ uid: '42' }]);
    if (url.includes('/leaderboard?pub=eq.')) return J([{ uid: '555', name: 'Ola', bonus: 120, peaks: 900, st: {} }]);
    if (url.includes('/bot_users?')) return J([{ name: 'Ola K', username: 'ola_k', warehouse: 'm13', team: 'dark', grp: 'D', active: true }]);
    if (url.includes('/leaderboard?uid=eq.555')) return J([{ month, bonus: 120 }]);
    if (url.includes('/peaks?uid=eq.555')) return J([{ day: month + '-02', station: 'os', peaks: 400, hours: 8 }]);
    return J([]);
  };
  try {
    assert.equal((await post({ initData: initData({ id: 901 }), action: 'rank_who', month, pub: '0123456789abcdef' })).status, 403);
    assert.ok(!seen.some(u => u.includes('/leaderboard?pub=')), 'не админ не трогает рейтинг');
    await new Promise(r => setTimeout(r, 1010));
    const admin = initData({ id: 42, first_name: 'Boss' });
    assert.equal((await post({ initData: admin, action: 'rank_who', month, pub: "x' or 1=1" })).status, 422);
    await new Promise(r => setTimeout(r, 1010));
    const j = await (await post({ initData: admin, action: 'rank_who', month, pub: '0123456789abcdef' })).json();
    assert.equal(j.uid, '555'); assert.equal(j.user.username, 'ola_k'); assert.equal(j.row.uid, undefined);
    assert.equal(j.entries.length, 1); assert.equal(j.months.length, 1);
  } finally { globalThis.fetch = real; }
});
await t('peaks_mine: только свои записи, uid из подписи', async () => {
  calls.length = 0;
  const r = await post({ initData: initData({ id: 902 }), action: 'peaks_mine', month: new Date().toISOString().slice(0, 7), uid: '42' });
  assert.equal(r.status, 200);
  assert.ok(calls.some(c => /peaks\?uid=eq\.902&/.test(c.url)) && !calls.some(c => /uid=eq\.42/.test(c.url)));
  assert.equal((await post({ initData: initData({ id: 903 }), action: 'peaks_mine', month: '1999-01' })).status, 400);
});
console.log(`\n${n} проверок пройдено`);
