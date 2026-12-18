/* AutoDoc Tracker — интерфейс Mini App.
 * Логика денег и дат — в core.js, здесь только состояние, сеть и отрисовка.
 * Никаких inline-обработчиков: всё через data-act и делегирование (строгая CSP).
 */
(() => {
'use strict';

const C = window.Core, CFG = window.APP_CONFIG;
const APP_VERSION = '20261218.0626';                                  // ставит tools/bump_version.py
// Скрипт Telegram создаёт WebApp и в обычном браузере — тогда это пустышка
// версии 6.0. Работаем с ним только внутри Telegram, где есть подписанный initData.
const TG_RAW = window.Telegram && window.Telegram.WebApp;
const IN_TG = !!(TG_RAW && TG_RAW.initData);
const TG = IN_TG ? TG_RAW : null;
const tgv = v => !!(TG && TG.isVersionAtLeast && TG.isVersionAtLeast(v));
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => (Number(n) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = n => Math.round(Number(n) || 0).toLocaleString('ru-RU');
const h1 = n => { const v = Math.round((Number(n) || 0) * 10) / 10; return v.toLocaleString('ru-RU'); };
const fmtD = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}.${m}.${y}`; };
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
// ── язык: русский и польский ──
// Каждый текст в коде — парой T('по-русски', 'po polsku'). Статичный HTML
// переводится по data-pl (см. applyLangStatic). Язык хранится в DB.lang.
const LANGS = ['ru', 'pl'];
let LANG = 'ru';
const T = (ru, pl) => (LANG === 'pl' ? pl : ru);
const DATES = {
  ru: { m: ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'],
        g: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
        p: ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'],
        w: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'] },
  pl: { m: ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'],
        g: ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'],
        p: ['styczniu', 'lutym', 'marcu', 'kwietniu', 'maju', 'czerwcu', 'lipcu', 'sierpniu', 'wrześniu', 'październiku', 'listopadzie', 'grudniu'],
        w: ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'] },
};
// MONTHS — именительный (октябрь), MONTHS_GEN — родительный для дат (9 октября),
// MONTHS_IN — «в октябре». Переназначаются при смене языка.
let MONTHS = DATES.ru.m, MONTHS_GEN = DATES.ru.g, MONTHS_IN = DATES.ru.p, WD = DATES.ru.w;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const mLabel = mk => { const [y, m] = mk.split('-').map(Number); return `${cap(MONTHS[m - 1])} ${y}`; };
// Склонение по числу. Формы — через «|»: P(n, 'смена|смены|смен', 'zmiana|zmiany|zmian').
// В польском 21, 31… — «zmian», а не «zmiana»: единственное число только у 1.
const pluralRu = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
const pluralPl = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return n === 1 ? a : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? b : c; };
const P = (n, ru, pl) => { n = Math.abs(Math.round(+n || 0)); return LANG === 'pl' ? pluralPl(n, ...pl.split('|')) : pluralRu(n, ...ru.split('|')); };
function setLang(l) {
  LANG = LANGS.includes(l) ? l : 'ru';
  ({ m: MONTHS, g: MONTHS_GEN, p: MONTHS_IN, w: WD } = DATES[LANG]);
  document.documentElement.lang = LANG;
  C.setLang && C.setLang(LANG);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const hf = () => tgv('6.1') ? TG.HapticFeedback : null;
const haptic = {
  tap: () => { try { hf()?.impactOccurred('light'); } catch {} },
  ok: () => { try { hf()?.notificationOccurred('success'); } catch {} },
  err: () => { try { hf()?.notificationOccurred('error'); } catch {} },
  pick: () => { try { hf()?.selectionChanged(); } catch {} },
};

// ═════════════════════ ХРАНЕНИЕ ═════════════════════
const KEY = 'adx2', LEGACY = 'ad_db', SCHED_KEY = 'adx_sched';
const RE_DAY = /^\d{4}-\d{2}-\d{2}$/, RE_MK = /^\d{4}-\d{2}$/, RE_HM = /^\d{2}:\d{2}$/;
const fin = (v, lo, hi, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, max) => String(v ?? '').slice(0, max);

// Склады AUTODOC в Щецине. Трекер пока работает только на M13 — остальные
// видны с плашкой «скоро» и откроются, когда для них появятся графики и ставки.
const WAREHOUSES = [
  { id: 'm13', name: 'M13', sub: 'Outbound', open: true },
  { id: 'm10', name: 'M10', sub: '', open: false },
  { id: 'm40', name: 'M40', sub: () => T('центральный склад', 'magazyn centralny'), open: false },
];
const whOf = id => WAREHOUSES.find(w => w.id === id) || WAREHOUSES[0];
const whSub = w => typeof w.sub === 'function' ? w.sub() : w.sub;

// Свои станции на вкладке «Пики»: 3–5 штук, остальные — под «Дополнительно».
const MAIN_ST = ['os', 'pa', 'sio', 'pc', 'plc'], MAIN_MIN = 3, MAIN_MAX = 5;
function cleanMain(v) {
  const a = [...new Set((Array.isArray(v) ? v : []).filter(k => C.ST[k]))].slice(0, MAIN_MAX);
  return a.length >= MAIN_MIN ? a : MAIN_ST.slice();
}

function defaults() {
  return {
    v: 2, uid: '', name: '', emoji: '👷', photo: '', team: 'dark', group: 'A', teamAt: 0, wh: '',
    ws: 'mon', theme: 'auto', lang: '', consent: null, mainSt: MAIN_ST.slice(),
    entries: [], archive: {}, notes: [], urlop: {}, absent: {}, ovt: [], slips: [], indirect: [], cross: [],
    profile: { birth: '', birthOk: false, rateMode: '33.00', rate: 33.00, kup: 'local', pit2: true, ppk: false, nightBasis: 'min', extra: 0,
      dark: 300, ekw: 22.95, deduct: 0 },
    wallet: { cur: null, draft: null, hist: [] },
    notify: { h2: true, h1: true, peaks: true, pay: true },
    ui: { open: [], zoom: 0.9 },
  };
}

// Всё, что пришло из localStorage или облака, — недоверенные данные:
// проверяем типы и диапазоны, лишнее выбрасываем.
function sanitize(raw) {
  const d = defaults(); if (!raw || typeof raw !== 'object') return d;
  d.uid = str(raw.uid, 20).replace(/\D/g, '');
  d.name = str(raw.name, 40); d.emoji = str(raw.emoji, 8) || '👷';
  d.photo = /^https:\/\/([a-z0-9-]+\.)*(t\.me|telegram\.org)\//i.test(raw.photo || '') ? str(raw.photo, 300) : '';
  d.team = ['dark', 'orange', 'green'].includes(raw.team) ? raw.team : 'dark';
  d.group = /^[A-F]$/.test(raw.group) ? raw.group : 'A';
  d.teamAt = fin(raw.teamAt, 0, 9e15);
  // кто уже выбрал смену до появления выбора склада — работает на M13
  d.wh = WAREHOUSES.some(w => w.id === raw.wh && w.open) ? raw.wh : d.teamAt ? 'm13' : '';
  d.ws = raw.ws === 'sun' ? 'sun' : 'mon';
  d.lang = LANGS.includes(raw.lang) ? raw.lang : '';
  d.mainSt = cleanMain(raw.mainSt);
  d.theme = ['auto', 'dark', 'light'].includes(raw.theme) ? raw.theme : 'auto';
  d.consent = raw.consent && typeof raw.consent.v === 'string' ? { v: str(raw.consent.v, 10), at: str(raw.consent.at, 40) } : null;
  d.entries = (Array.isArray(raw.entries) ? raw.entries : []).filter(e => e && C.ST[e.station] && RE_DAY.test(e.shiftDate)).slice(-2000).map(e => ({
    id: fin(e.id, 0, 9e15, Date.now()), station: e.station, shiftDate: e.shiftDate,
    peaks: Math.round(fin(e.peaks, 0, 100000)), hours: fin(e.hours, 0, 24),
    from: RE_HM.test(e.from) ? e.from : '', to: RE_HM.test(e.to) ? e.to : '', addedAt: str(e.addedAt, 8),
    ...(e.src === 'sheet' ? { src: 'sheet' } : {}),                 // дописано сверкой с таблицей Uli Bonus
  })).filter(e => e.hours > 0);
  for (const [k, v] of Object.entries(raw.archive || {})) if (RE_MK.test(k) && v && typeof v === 'object')
    d.archive[k] = { bonus: fin(v.bonus, 0, 1e6), peaks: fin(v.peaks, 0, 1e7), hours: fin(v.hours, 0, 1e4), shifts: fin(v.shifts, 0, 62), ppc: fin(v.ppc, 0, 1e4) };
  d.notes = (Array.isArray(raw.notes) ? raw.notes : []).slice(-200).map(n => ({ id: fin(n.id, 0, 9e15), text: str(n.text, 500), at: str(n.at || n.date, 40) })).filter(n => n.text);
  for (const key of ['urlop', 'absent'])
    for (const [k, v] of Object.entries(raw[key] || {})) if (RE_MK.test(k) && v && typeof v === 'object') {
      const days = {}; Object.keys(v).forEach(x => { const n = +x; if (n >= 1 && n <= 31) days[n] = 1; }); d[key][k] = days;
    }
  d.ovt = (Array.isArray(raw.ovt) ? raw.ovt : []).filter(o => o && RE_DAY.test(o.date)).slice(-500).map(o => ({
    id: fin(o.id, 0, 9e15, Date.now()), date: o.date, hours: fin(o.hours, 0, 16), pct: o.pct === 50 ? 50 : 100, night: !!o.night,
  })).filter(o => o.hours > 0);
  d.slips = (Array.isArray(raw.slips) ? raw.slips : []).map(cleanSlip).filter(Boolean).slice(-36);
  // Indirect и Cross Training: по месяцу одна запись — сумма из pasku и часы
  const monthly = arr => { const seen = new Set(); return (Array.isArray(arr) ? arr : []).filter(x => x && RE_MK.test(x.month)).reverse()
    .filter(x => !seen.has(x.month) && seen.add(x.month))
    .map(x => ({ month: x.month, amount: fin(x.amount, 0, 20000), hours: fin(x.hours, 0, 400), at: str(x.at, 40) }))
    .filter(x => x.amount > 0 && x.hours > 0).reverse().slice(-24); };
  d.indirect = monthly(raw.indirect); d.cross = monthly(raw.cross);
  const p = raw.profile || {};
  d.profile = {
    birth: RE_DAY.test(p.birth) ? p.birth : '', birthOk: !!p.birthOk && RE_DAY.test(p.birth),
    // старые пресеты 32,00 и 33,50 переносим в «свою ставку», чтобы не потерять число
    rateMode: ['31.40', '33.00', '35.00', 'own'].includes(p.rateMode) ? p.rateMode : ['32.00', '33.50'].includes(p.rateMode) ? 'own' : '33.00',
    rate: ['32.00', '33.50'].includes(p.rateMode) ? Number(p.rateMode) : fin(p.rate, 0, 500, 33.00), kup: p.kup === 'commute' ? 'commute' : 'local',
    pit2: p.pit2 !== false, ppk: !!p.ppk, nightBasis: p.nightBasis === 'own' ? 'own' : 'min', extra: fin(p.extra, 0, 1e5),
    dark: fin(p.dark ?? 300, 0, 5000), ekw: fin(p.ekw ?? 22.95, 0, 1000), deduct: fin(p.deduct, 0, 5000),
    // личное, только на телефоне (и в своём облаке Telegram): номер работника и дата начала работы
    empId: str(p.empId, 12).replace(/[^\dA-Za-z-]/g, ''), started: RE_DAY.test(p.started) ? p.started : '',
  };
  const w = raw.wallet || {};
  const cleanInp = i => i && RE_MK.test(i.month) ? {
    month: i.month, hours: fin(i.hours, 0, 744), nightHours: fin(i.nightHours, 0, 744), urlopHours: fin(i.urlopHours, 0, 744),
    ovt50: fin(i.ovt50, 0, 300), ovt100: fin(i.ovt100, 0, 300), ovtNight: fin(i.ovtNight, 0, 300),
    ...(Number.isFinite(+i.urlopVar) && i.urlopVar !== null && i.urlopVar !== '' ? { urlopVar: fin(i.urlopVar, 0, 200) } : {}),
    ...(Number.isFinite(+i.ytd) && i.ytd !== null && i.ytd !== '' ? { ytd: fin(i.ytd, 0, 1e6) } : {}),
    ...(Number.isFinite(+i.absences) && i.absences !== null && i.absences !== '' ? { absences: Math.round(fin(i.absences, 0, 31)) } : {}),
  } : null;
  d.wallet.cur = w.cur && cleanInp(w.cur.inp) ? { month: w.cur.inp.month, inp: cleanInp(w.cur.inp), savedAt: str(w.cur.savedAt, 40) } : null;
  d.wallet.draft = cleanInp(w.draft);
  d.wallet.hist = (Array.isArray(w.hist) ? w.hist : []).filter(h => h && RE_MK.test(h.month)).slice(-36).map(h => ({
    month: h.month, netto: fin(h.netto, 0, 1e6), brutto: fin(h.brutto, 0, 1e6), bonus: fin(h.bonus, 0, 1e6), savedAt: str(h.savedAt, 40),
    ...(Number.isFinite(+h.var) && +h.hours > 0 ? { var: fin(h.var, 0, 1e5), hours: fin(h.hours, 0, 744) } : {}),
    ...(h.slip ? { slip: true } : {}),
    ...(h.calc && Number.isFinite(+h.calc.netto) ? { calc: { netto: fin(h.calc.netto, 0, 1e6), brutto: fin(h.calc.brutto, 0, 1e6), bonus: fin(h.calc.bonus, 0, 1e6) } } : {}),
  }));
  if (Number.isFinite(+w.lastBonus)) d.wallet.lastBonus = fin(w.lastBonus, 0, 1e6);
  const nt = raw.notify || {};
  d.notify = { h2: (nt.h2 ?? nt.h12) !== false, h1: nt.h1 !== false, peaks: nt.peaks !== false, pay: nt.pay !== false };
  d.ui = { open: (Array.isArray(raw.ui?.open) ? raw.ui.open : []).filter(k => ACC_KEYS.includes(k)),
    zoom: ZOOMS.includes(+raw.ui?.zoom) ? +raw.ui.zoom : 0.9 };
  return d;
}

// Разобранный odcinek: только известные поля и числа (см. slip.js).
const SLIP_F = ['rate', 'hours', 'base', 'bonus', 'nightHours', 'night', 'dark', 'urlopHours', 'urlop', 'ovtTotal', 'brutto', 'zusBase',
  'zus', 'zusEm', 'zusRent', 'zusChor', 'pitBase', 'pitPct', 'healthBase', 'health', 'pit', 'benefit', 'ekw', 'ppk', 'transfer', 'netto'];
const numOr = (v, lo, hi) => v !== null && v !== '' && v !== undefined && Number.isFinite(+v) ? fin(v, lo, hi) : undefined;
function cleanSlip(s) {
  if (!s || !RE_MK.test(s.month)) return null;
  const f = {}; SLIP_F.forEach(k => { const v = numOr(s.f?.[k], -1e6, 1e6); if (v !== undefined) f[k] = v; });
  if (f.netto === undefined || f.brutto === undefined) return null;
  const ovt = {};
  [50, 100].forEach(p => { const o = s.ovt?.[p]; if (o && typeof o === 'object') ovt[p] = { hours: numOr(o.hours, 0, 744), amount: numOr(o.amount, 0, 1e6) }; });
  return { id: str(s.id, 40) || `${s.month}#${s.kind}`, month: s.month, list: str(s.list, 30), listName: str(s.listName, 40), kind: s.kind === 'kor' ? 'kor' : 'main',
    payDate: RE_DAY.test(s.payDate) ? s.payDate : '', gotOn: RE_DAY.test(s.gotOn) ? s.gotOn : '', f, ovt,
    other: (Array.isArray(s.other) ? s.other : []).slice(0, 20).map(o => ({ label: str(o && o.label, 40), value: fin(o && o.value, -1e6, 1e6) })).filter(o => o.label),
    at: str(s.at, 40) };
}

// Перенос из прежней версии трекера (ключ ad_db).
function fromLegacy(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    uid: o.uid, name: o.name, emoji: o.emoji, photo: o.photoUrl, team: o.team, group: o.group,
    entries: o.entries, archive: o.archive, urlop: o.urlop,
    notes: (o.notes || []).map(n => ({ id: n.id, text: n.text, at: `${n.date || ''} ${n.time || ''}`.trim() })),
    ovt: (o.ovt || []).map(x => ({ id: x.id, date: x.date, hours: x.hours, pct: x.pct === 50 ? 50 : 100 })),
  };
}

let DB = defaults();
function loadLocal() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  if (!raw) { try { raw = fromLegacy(JSON.parse(localStorage.getItem(LEGACY) || 'null')); } catch {} }
  return raw ? sanitize(raw) : null;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch {}
  cloudBackupSoon();
}

// ── резервная копия в облаке Telegram (CloudStorage) ──
// Хранится у Telegram под аккаунтом пользователя: переживает смену телефона
// и очистку кэша. Значение ≤ 4096 символов — режем на куски.
const CS = tgv('6.9') && TG.CloudStorage ? TG.CloudStorage : null;
const csCall = (fn, ...a) => new Promise(res => { try { CS[fn](...a, (err, v) => res(err ? null : v)); } catch { res(null); } });
let _cbT = null;
function cloudBackupSoon() { if (!CS) return; clearTimeout(_cbT); _cbT = setTimeout(cloudBackup, 2500); }
async function cloudBackup() {
  const body = JSON.stringify({ ...DB, photo: '' });
  const parts = body.match(/[\s\S]{1,3800}/g) || [];
  if (parts.length > 60) return;                                   // разумный предел
  for (let i = 0; i < parts.length; i++) await csCall('setItem', 'b' + i, parts[i]);
  await csCall('setItem', 'bn', JSON.stringify({ n: parts.length, at: Date.now() }));
}
async function cloudRestore() {
  if (!CS) return null;
  const meta = await csCall('getItem', 'bn');
  let m; try { m = JSON.parse(meta || 'null'); } catch { return null; }
  if (!m || !(m.n > 0) || m.n > 60) return null;
  const keys = Array.from({ length: m.n }, (_, i) => 'b' + i);
  const got = await csCall('getItems', keys);
  if (!got) return null;
  try { return sanitize(JSON.parse(keys.map(k => got[k] || '').join(''))); } catch { return null; }
}

// ═════════════════════ СЕТЬ ═════════════════════
const STATE = { verified: false, uid: '', server: false, sched: null, tab: 'home', stack: [], curSt: 'os', calY: 0, calM: 0, rankMonth: null, schedTab: 'cal', indStats: null, indAt: 0, paydays: null, paydaysAt: 0, slipView: null, slipErr: '' };

async function api(action, payload = {}, timeout = 9000) {
  if (!IN_TG) throw new Error('no-tg');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(`${CFG.SB_URL}/functions/v1/${CFG.API_FN}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', apikey: CFG.SB_KEY, Authorization: 'Bearer ' + CFG.SB_KEY },
      body: JSON.stringify({ initData: TG.initData, action, ...payload }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'http ' + r.status); e.status = r.status; e.reason = j.reason || ''; throw e; }
    return j;
  } finally { clearTimeout(t); }
}

const _rankT = {};
function pushRank(m = C.monthKey(new Date())) {
  if (!STATE.verified) return;
  clearTimeout(_rankT[m]);
  _rankT[m] = setTimeout(async () => {
    // записи пиков месяца — админ смотрит их в боте (/peaks) и может исправить:
    // исправления приходят в ответе и заменяют свои записи на телефоне
    const entries = DB.entries.filter(e => e.shiftDate.slice(0, 7) === m)
      .map(e => ({ id: e.id, station: e.station, day: e.shiftDate, peaks: e.peaks, hours: e.hours, from: e.from, to: e.to, added: e.addedAt }));
    const r = await api('peaks', { month: m, entries }).catch(() => null);
    if (r && Array.isArray(r.fixes) && applyFixes(r.fixes)) {
      save(); renderAll();
      toast(T('Администратор исправил твои записи пиков', 'Administrator poprawił twoje wpisy pików'));
    }
    const s = C.monthSnapshot(DB.entries, m);
    // В рейтинг — вся премия, как на главной: (пики + Indirect + Cross Training) × обецность.
    // По станциям — штуки и часы: из них роль (упаковщик, пикер…) и окно человека в рейтинге.
    const pf = C.premiumFactor(autoHours(m).absences), indirect = indAmount(m), cross = ctAmount(m), bonus = C.r2((s.bonus + indirect + cross) * pf);
    const st = Object.fromEntries(Object.entries(s.st).map(([k, v]) => [k, { p: v.peaks, h: v.hours }]));
    api('rank', { row: { month: m, name: DB.name || T('Аноним', 'Anonim'), emoji: DB.emoji, team: DB.team, group: DB.group, bonus, indirect, cross, pf, peaks: s.peaks, hours: s.hours, shifts: s.shifts, ppc: s.ppc, st } }).catch(() => {});
  }, 1500);
}

// Исправления админа: та же запись по id с новыми станцией, пиками и часами,
// или снятие записи. Возвращает, сколько записей поменялось.
function applyFixes(fixes) {
  let n = 0;
  for (const f of fixes) {
    const i = DB.entries.findIndex(e => e.id === f.id);
    if (f.deleted) { if (i >= 0) { DB.entries.splice(i, 1); n++; } continue; }
    if (!C.ST[f.station] || !RE_DAY.test(f.day) || !(f.peaks > 0) || !(f.hours > 0 && f.hours <= 24)) continue;
    const cur = i >= 0 ? DB.entries[i] : null;
    if (cur && cur.station === f.station && cur.peaks === f.peaks && cur.hours === f.hours && cur.shiftDate === f.day) continue;
    const next = { id: f.id, station: f.station, shiftDate: f.day, peaks: Math.round(f.peaks), hours: f.hours,
      from: RE_HM.test(f.from) ? f.from : cur?.from || '', to: RE_HM.test(f.to) ? f.to : cur?.to || '', addedAt: cur?.addedAt || '',
      ...(cur?.src ? { src: cur.src } : {}) };
    if (cur) DB.entries[i] = next; else DB.entries.push(next);
    n++;
  }
  return n;
}
let _profT = null;
function pushProfile() {
  if (!STATE.verified) return;
  clearTimeout(_profT);
  const today = C.iso(new Date());
  const off = [DB.urlop, DB.absent].flatMap(src => Object.entries(src).flatMap(([mk, days]) => Object.keys(days).map(d => `${mk}-${String(d).padStart(2, '0')}`))).filter(d => d >= today).sort().slice(0, 120);
  _profT = setTimeout(() => api('profile', { team: DB.team, group: DB.group, notify: DB.notify, name: DB.name, off }).catch(() => toast(T('Не удалось сохранить настройки оповещений — проверь связь', 'Nie udało się zapisać powiadomień — sprawdź internet'))), 900);
}

// ═════════════════════ ЗАГРУЗЧИК ═════════════════════
function step(k, state, note) {
  const li = document.querySelector(`#boot-checks li[data-k="${k}"]`); if (!li) return;
  li.className = state; li.querySelector('small')?.remove();
  if (note) { const s = document.createElement('small'); s.textContent = note; li.appendChild(s); }
}

// Telegram кэширует файлы приложения. Если на сервере уже новая версия —
// перезагружаемся с новой меткой ?v=, тогда браузер берёт свежие файлы.
async function checkVersion() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return false;
    const { v } = await r.json();
    if (!v || v === APP_VERSION) return false;
    if (sessionStorage.getItem('adx_reloaded') === v) return false;   // не уходим в цикл
    sessionStorage.setItem('adx_reloaded', v);
    location.replace(location.pathname + '?v=' + encodeURIComponent(v) + location.hash);
    return true;
  } catch { return false; }
}

// Язык до загрузки данных: сохранённый выбор → язык Telegram → язык телефона.
function guessLang() {
  try { const l = JSON.parse(localStorage.getItem(KEY) || 'null')?.lang; if (LANGS.includes(l)) return l; } catch {}
  const code = String(TG_RAW?.initDataUnsafe?.user?.language_code || navigator.language || '').toLowerCase();
  return code.startsWith('pl') ? 'pl' : 'ru';
}

async function boot() {
  if (await checkVersion()) return;
  const t0 = Date.now();
  setLang(guessLang()); applyLangStatic();
  applyTheme();

  // 1. Среда: открыто ли из Telegram и есть ли подписанные данные
  step('env', 'run');
  if (TG) {
    try { TG.ready(); TG.expand(); if (tgv('7.7')) TG.disableVerticalSwipes(); } catch {}
  }
  await sleep(250);
  step('env', IN_TG ? 'ok' : 'warn', IN_TG ? '' : T('браузер', 'przeglądarka'));

  // 2. Подпись: сервер проверяет HMAC initData и возвращает доверенный id
  step('sign', 'run');
  const hello = await verifyAccount();
  step('sign', STATE.verified ? 'ok' : 'warn', STATE.verified ? '' : VERIFY()[STATE.verifyState].short);

  // 3. Данные: локальная копия → облачная копия Telegram → чистый старт
  step('data', 'run');
  let local = loadLocal();
  if (!local || (!local.entries.length && !local.wallet.cur && !local.consent)) {
    const cloud = await cloudRestore();
    if (cloud) { local = cloud; toastLater(T('Данные восстановлены из облака Telegram', 'Dane przywrócone z chmury Telegrama')); }
  }
  DB = local || defaults();
  const u = TG?.initDataUnsafe?.user;
  if (u) {
    if (!DB.name) DB.name = [u.first_name, u.last_name].filter(Boolean).join(' ').slice(0, 40);
    if (u.photo_url && /^https:\/\//.test(u.photo_url)) DB.photo = u.photo_url;
  }
  if (STATE.verified) {
    if (DB.uid && DB.uid !== STATE.uid) { DB = defaults(); DB.name = u ? [u.first_name, u.last_name].filter(Boolean).join(' ') : ''; } // чужие данные на устройстве не показываем
    DB.uid = STATE.uid;
    const p = hello && hello.profile;
    if (p && p.team && (+new Date(p.team_at || 0)) > DB.teamAt) { DB.team = p.team; DB.group = p.grp || DB.group; DB.teamAt = +new Date(p.team_at); }
    if (p && p.notify) DB.notify = { ...DB.notify, ...p.notify };
  }
  if (!DB.lang) DB.lang = LANG; else if (DB.lang !== LANG) { setLang(DB.lang); applyLangStatic(); }
  pruneOldMonths();
  walletRollover();
  save();
  step('data', 'ok', DB.entries.length ? `${DB.entries.length} ${P(DB.entries.length, 'запись|записи|записей', 'wpis|wpisy|wpisów')}` : '');

  // 4. График смен — один файл для приложения и бота
  step('sched', 'run');
  STATE.sched = await loadSchedule();
  step('sched', STATE.sched ? 'ok' : 'warn', STATE.sched ? '' : T('нет файла', 'brak pliku'));

  if (!IN_TG) note(T('Открыто вне Telegram: всё считается, но рейтинг и оповещения работают только из бота.', 'Otwarte poza Telegramem: wszystko się liczy, ale ranking i powiadomienia działają tylko z bota.'));
  else if (!STATE.verified) note(T('Сервер не подтвердил аккаунт. Пики и зарплата работают, рейтинг и оповещения — после переоткрытия из бота.', 'Serwer nie potwierdził konta. Piki i wypłata działają, ranking i powiadomienia — po ponownym otwarciu z bota.'));

  const wait = Math.max(0, 1900 - (Date.now() - t0));
  await sleep(REDUCED ? 0 : wait);
  $('boot').classList.add('out');
  setTimeout(() => $('boot').remove(), 500);

  const n = new Date(); STATE.calY = n.getFullYear(); STATE.calM = n.getMonth();
  $('app').hidden = false;
  renderVerify();
  renderAll();
  // Telegram дописывает к адресу свои параметры: #wallet&tgWebAppData=… — берём только вкладку
  const hashTab = (location.hash.slice(1).split('&')[0] || '').split('=').length === 1 ? location.hash.slice(1).split('&')[0] : '';
  if (TABS.includes(hashTab) || RENDER[hashTab]) go(hashTab);
  if (!DB.consent || DB.consent.v !== CFG.CONSENT_VERSION) $('consent').hidden = false;
  else if (!DB.teamAt) onboard();                          // первый вход: сразу выбираем смену
  else if (STATE.verified) {
    pushRank();
    const sp = hello && hello.profile;                    // сервер не знает нашу смену — сообщим боту
    if (!sp || sp.team !== DB.team || sp.grp !== DB.group) pushProfile();
  }
  if (tgv('6.1')) TG.BackButton.onClick(back);
  loadPaydays();
  flushToast();
}
// Первый вход: без смены и группы не стартуем — от них зависят график,
// кошелёк (часы из графика) и оповещения бота.
function onboard() {
  const teams = STATE.sched ? Object.keys(STATE.sched.teams) : ['dark', 'orange', 'green'];
  const t = STATE.obTeam, g = STATE.obGroup, card = document.querySelector('#consent .gate-card');
  $('consent').hidden = false;
  // шаг 1: склад. Открыт только M13, остальные — «скоро»
  if (!STATE.obWh && !DB.wh) {
    card.innerHTML = `<div class="tape" aria-hidden="true"></div>
      <h1 class="gate-h">${T('Твой склад', 'Twój magazyn')}</h1>
      <p>${T('AUTODOC, Szczecin. Выбери склад, на котором работаешь: от него зависят графики смен, станции и ставки.', 'AUTODOC, Szczecin. Wybierz magazyn, na którym pracujesz: od niego zależą grafiki zmian, stanowiska i stawki.')}</p>
      <div class="wh-list">${WAREHOUSES.map(w => `<button class="wh-b${w.open ? '' : ' soon'}" data-act="ob-wh" data-v="${w.id}"${w.open ? '' : ' aria-disabled="true"'}>
        <span class="wh-ic" aria-hidden="true">🏭</span><span class="wh-t"><b>${w.name}</b>${whSub(w) ? `<small>${esc(whSub(w))}</small>` : ''}</span>
        ${w.open ? `<span class="wh-go" aria-hidden="true">›</span>` : `<span class="wh-soon">${T('скоро', 'wkrótce')}</span>`}</button>`).join('')}</div>`;
    return;
  }
  card.innerHTML = `<div class="tape" aria-hidden="true"></div>
    <div class="wh-chip">🏭 ${T('Склад', 'Magazyn')} <b>${whOf(STATE.obWh || DB.wh).name}</b></div>
    <h1 class="gate-h">${T('Твоя смена', 'Twoja zmiana')}</h1>
    <p>${T('Выбери бригаду и группу, как в графике на складе. По ним строятся календарь, часы в кошельке и напоминания в Telegram. Поменять можно в любой момент.', 'Wybierz brygadę i grupę jak w grafiku na magazynie. Na tej podstawie powstaje kalendarz, godziny w portfelu i przypomnienia w Telegramie. Zmienisz to w każdej chwili.')}</p>
    <div class="teams" style="margin-top:14px">${teams.map(k => { const m = teamMeta(k); return `<button class="team-b${k === t ? ' on' : ''}" style="--tc:${TEAM_COL[k] || 'var(--acc)'}" data-act="ob-team" data-v="${k}"><b>${esc(m.label)}</b><small>${esc((LANG === 'pl' && m.legend_pl) || m.legend || '')}</small></button>`; }).join('')}</div>
    ${t ? `<div class="field" style="margin-top:14px"><span>${T('Группа', 'Grupa')}</span><div class="chips">${teamMeta(t).groups.map(x => `<button class="chip${x === g ? ' on' : ''}" data-act="ob-group" data-v="${x}">${x}</button>`).join('')}</div></div>` : ''}
    <button class="btn btn-acc btn-wide" style="margin-top:18px" data-act="ob-done" ${t && g ? '' : 'disabled'}>${t && g ? `${T('Готово', 'Gotowe')}: ${esc(teamMeta(t).label)} ${g}` : T('Выбери смену и группу', 'Wybierz zmianę i grupę')}</button>`;
}
// ── подтверждение аккаунта ──
// Сервер проверяет подпись Telegram и возвращает доверенный id. Без этого
// пики и кошелёк работают, но рейтинг и оповещения — нет: писать в общую
// базу от чужого имени нельзя.
const VERIFY = () => ({
  ok:       { short: '', title: T('Аккаунт подтверждён', 'Konto potwierdzone'), text: T('Telegram подтвердил, что это ты. Рейтинг и оповещения работают.', 'Telegram potwierdził, że to ty. Ranking i powiadomienia działają.') },
  browser:  { short: T('браузер', 'przeglądarka'), title: T('Открыто не из Telegram', 'Otwarte poza Telegramem'), text: T('Пики и кошелёк считаются, но рейтинг и оповещения работают, только если открыть трекер кнопкой «Трекер» в боте.', 'Piki i portfel się liczą, ale ranking i powiadomienia działają tylko po otwarciu trackera przyciskiem «Tracker» w bocie.') },
  signature:{ short: T('не принята', 'odrzucony'), title: T('Сервер не узнал бота', 'Serwer nie rozpoznał bota'), text: T('Пики и кошелёк работают. Рейтинг и оповещения включатся после подтверждения — администратор уже видит это в боте. Попробуй позже.', 'Piki i portfel działają. Ranking i powiadomienia włączą się po potwierdzeniu — administrator już to widzi w bocie. Spróbuj później.') },
  expired:  { short: T('устарела', 'wygasła'), title: T('Сессия Telegram устарела', 'Sesja Telegrama wygasła'), text: T('Закрой трекер и открой его снова кнопкой в боте — подтверждение пройдёт само.', 'Zamknij tracker i otwórz go ponownie przyciskiem w bocie — potwierdzenie przejdzie samo.') },
  mismatch: { short: T('не совпала', 'niezgodne'), title: T('Аккаунт не совпал', 'Konto się nie zgadza'), text: T('Telegram прислал данные другого аккаунта. Закрой трекер и открой снова.', 'Telegram przysłał dane innego konta. Zamknij tracker i otwórz ponownie.') },
  offline:  { short: T('нет связи', 'brak sieci'), title: T('Нет связи с сервером', 'Brak połączenia z serwerem'), text: T('Проверь интернет и нажми «Проверить снова». Записи сохраняются на телефоне.', 'Sprawdź internet i naciśnij «Sprawdź ponownie». Wpisy zapisują się w telefonie.') },
});
async function verifyAccount() {
  if (!IN_TG) { STATE.verifyState = 'browser'; return null; }
  try {
    const hello = await api('hello', {});
    const unsafeId = String(TG.initDataUnsafe?.user?.id || '');
    if (hello.uid && (!unsafeId || unsafeId === String(hello.uid))) {
      STATE.verified = true; STATE.uid = String(hello.uid); STATE.pub = String(hello.pub || ''); STATE.server = true;
      STATE.admin = hello.admin === true;
      STATE.verifyState = 'ok';
    } else STATE.verifyState = 'mismatch';
    return hello;
  } catch (e) {
    STATE.verifyState = e.status === 401 ? (e.reason === 'expired' ? 'expired' : 'signature') : 'offline';
    return null;
  }
}
function verifyBanner() {
  const V = VERIFY(), v = V[STATE.verifyState] || V.offline;
  const bot = STATE.verifyState === 'browser' || STATE.verifyState === 'expired';
  return `<div class="vf-h"><span class="vf-ic">!</span><b>${v.title}</b></div><p>${v.text}</p>
    <div class="vf-act">${STATE.verifyState === 'browser' ? '' : `<button class="btn btn-acc" data-act="reverify">${T('Проверить снова', 'Sprawdź ponownie')}</button>`}
    ${bot ? `<button class="btn btn-ghost" data-act="open-bot">${T('Открыть бота', 'Otwórz bota')}</button>` : ''}</div>`;
}
function renderVerify() {
  $('more-boxadm').hidden = !STATE.admin;
  const o = $('offline');
  if (STATE.verified) { o.hidden = true; o.innerHTML = ''; }
  else { o.hidden = false; o.innerHTML = verifyBanner(); }
  const b = $('vf-badge');
  if (b) { b.className = 'vf-badge ' + (STATE.verified ? 'ok' : 'no'); b.title = STATE.verified ? T('Аккаунт подтверждён Telegram', 'Konto potwierdzone przez Telegram') : T('Аккаунт не подтверждён', 'Konto niepotwierdzone'); }
}
async function reverify(btn) {
  if (btn) { btn.disabled = true; btn.textContent = T('Проверяю…', 'Sprawdzam…'); }
  const hello = await verifyAccount();
  if (STATE.verified) {
    DB.uid = STATE.uid; save(); haptic.ok(); toast(T('Аккаунт подтверждён', 'Konto potwierdzone'));
    pushRank(); if (!hello?.profile || hello.profile.team !== DB.team) pushProfile();
  } else { haptic.err(); toast(VERIFY()[STATE.verifyState].title); }
  renderVerify(); renderAll();
}
function note(t) { const n = $('boot-note'); n.hidden = false; n.textContent = t; }

async function loadSchedule() {
  const ok = s => s && s.teams && typeof s.teams === 'object' && s.dark;
  try {
    const r = await fetch('schedule.json', { cache: 'no-cache' });
    if (r.ok) { const s = await r.json(); if (ok(s)) { try { localStorage.setItem(SCHED_KEY, JSON.stringify(s)); } catch {} return s; } }
  } catch {}
  try { const s = JSON.parse(localStorage.getItem(SCHED_KEY) || 'null'); if (ok(s)) return s; } catch {}
  return null;
}

// Прошлые месяцы: итог — в архив, а сами записи по дням храним год,
// чтобы в «Итогах месяцев» открыть любой день и (за прошлый месяц) исправить.
const KEEP_MONTHS = 12;
function pruneOldMonths() {
  const cm = C.monthKey(new Date()), cut = C.addMonths(cm, -KEEP_MONTHS);
  const old = DB.entries.filter(e => e.shiftDate.slice(0, 7) < cm);
  if (!old.length) return;
  [...new Set(old.map(e => e.shiftDate.slice(0, 7)))].forEach(m => { DB.archive[m] = C.monthSnapshot(DB.entries, m); });
  DB.entries = DB.entries.filter(e => e.shiftDate.slice(0, 7) >= cut);
}

// ═════════════════════ ТЕМА ═════════════════════
function applyTheme() {
  applyZoom();
  const root = document.documentElement;
  if (DB.theme === 'auto') {
    if (IN_TG && TG.colorScheme) root.dataset.theme = TG.colorScheme; else delete root.dataset.theme;
  } else root.dataset.theme = DB.theme;
  document.body.dataset.team = DB.team;
  try {
    const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim();
    if (bg && tgv('6.1')) { TG.setHeaderColor(bg); TG.setBackgroundColor(bg); }
    if (bg && tgv('7.10')) TG.setBottomBarColor(bg);
  } catch {}
}
TG?.onEvent?.('themeChanged', () => { if (DB.theme === 'auto') applyTheme(); });

// ═════════════════════ МЕЛОЧИ UI ═════════════════════
let _toastT = null, _toastQ = null;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(_toastT); _toastT = setTimeout(() => el.classList.remove('on'), 2600); }
function toastLater(t) { _toastQ = t; }
function flushToast() { const t = _toastQ; _toastQ = null; if (t) setTimeout(() => toast(t), 500); }

function countUp(el, to, fmt = money) {
  const from = Number(el.dataset.v || 0); el.dataset.v = to;
  if (REDUCED || Math.abs(to - from) < 0.005) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 700;
  // k зажат в 0…1: время кадра бывает раньше t0 — иначе число на миг уходит в минус
  const tick = now => { const k = Math.max(0, Math.min(1, (now - t0) / dur)), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(from + (to - from) * e); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

function sheet(html, onOpen) {
  $('sheet-body').innerHTML = html; const bg = $('sheet-bg'); bg.hidden = false; bg.classList.remove('closing');
  onOpen && onOpen($('sheet-body'));
}
function closeSheet() { const bg = $('sheet-bg'); if (bg.hidden) return; bg.classList.add('closing'); setTimeout(() => { bg.hidden = true; bg.classList.remove('closing'); }, 200); }
function confirmSheet(title, text, okLabel, fn) {
  sheet(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="stack"><button class="btn btn-bad btn-wide" data-act="sheet-ok">${esc(okLabel)}</button><button class="btn btn-ghost btn-wide" data-act="sheet-close">${T('Отмена', 'Anuluj')}</button></div>`);
  STATE.sheetOk = fn;
}

// Статичный HTML: у элемента data-pl — польский текст, русский запоминаем в
// data-ru при первом переключении. data-pl-ph / data-pl-aria — для placeholder
// и aria-label.
function applyLangStatic() {
  document.querySelectorAll('[data-pl]').forEach(el => {
    if (el.dataset.ru === undefined) el.dataset.ru = el.textContent;
    el.textContent = LANG === 'pl' ? el.dataset.pl : el.dataset.ru;
  });
  document.querySelectorAll('[data-pl-ph]').forEach(el => {
    if (el.dataset.ruPh === undefined) el.dataset.ruPh = el.placeholder;
    el.placeholder = LANG === 'pl' ? el.dataset.plPh : el.dataset.ruPh;
  });
  document.querySelectorAll('[data-pl-aria]').forEach(el => {
    if (el.dataset.ruAria === undefined) el.dataset.ruAria = el.getAttribute('aria-label') || '';
    el.setAttribute('aria-label', LANG === 'pl' ? el.dataset.plAria : el.dataset.ruAria);
  });
}
// Переключатель в шапке и в профиле: всё перерисовывается на новом языке.
function switchLang(l) {
  if (!LANGS.includes(l) || l === LANG) return;
  setLang(l); DB.lang = l; save(); haptic.pick();
  applyLangStatic(); closeSheet(); renderVerify(); renderAll();
  if (!$('consent').hidden && DB.consent) onboard();
  toast(T('Язык: русский', 'Język: polski'));
}

// ═════════════════════ НАВИГАЦИЯ ═════════════════════
const TABS = ['home', 'peaks', 'sched', 'wallet', 'more'];
function go(to) {
  const isTab = TABS.includes(to);
  if (isTab) { STATE.stack = []; STATE.tab = to; }
  else if (STATE.stack[STATE.stack.length - 1] !== to) STATE.stack.push(to);
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.id === 'p-' + to));
  document.body.dataset.page = to;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.to === (isTab ? to : STATE.tab)));
  if (tgv('6.1')) { STATE.stack.length ? TG.BackButton.show() : TG.BackButton.hide(); }
  window.scrollTo(0, 0);
  RENDER[to] && RENDER[to]();
}
function back() { if (!$('sheet-bg').hidden) return closeSheet(); STATE.stack.pop(); go(STATE.stack.length ? STATE.stack[STATE.stack.length - 1] : STATE.tab); }

// ═════════════════════ ГРАФИК: ВСПОМОГАТЕЛЬНОЕ ═════════════════════
const TEAM_COL = { dark: '#F2C230', orange: '#F27A1A', green: '#1FA463' };
const plan = mk => STATE.sched ? C.monthPlan(STATE.sched, DB.team, DB.group, mk) : null;
const teamMeta = t => (STATE.sched && STATE.sched.teams[t]) || { label: t.toUpperCase(), groups: ['A', 'B', 'C', 'D'], legend: '' };

// Ближайшая смена: текущая (если не кончилась) или следующая по графику.
function nextShift(now = new Date()) {
  for (let i = -1; i < 62; i++) {
    const day = C.addDays(C.iso(now), i), mk = day.slice(0, 7), p = plan(mk);
    if (!p) continue;
    const d = +day.slice(8), span = p.days[d];
    if (!span || DB.urlop[mk]?.[d] || DB.absent[mk]?.[d]) continue;
    const b = C.shiftBounds(day, span.from, span.to);
    if (b.en > now) return { day, span, b, label: p.label };
  }
  return null;
}
function leftText(ms) {
  const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60), mm = m % 60;
  if (h >= 24) { const d = Math.floor(h / 24); return `${T('через', 'za')} ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`; }
  return h ? T(`через ${h} ч ${mm} мин`, `za ${h} h ${mm} min`) : T(`через ${mm} мин`, `za ${mm} min`);
}
function dayName(day) { const [y, m, d] = day.split('-').map(Number); const dt = new Date(y, m - 1, d); return `${d} ${MONTHS_GEN[m - 1]}, ${WD[dt.getDay()]}`; }

// ═════════════════════ ГЛАВНАЯ ═════════════════════
function renderHeader() {
  $('me-name').textContent = DB.name || T('Сотрудник', 'Pracownik');
  $('me-sub').innerHTML = `<span id="vf-badge" class="vf-badge ${STATE.verified ? 'ok' : 'no'}"></span>${STATE.verified ? T('подтверждён', 'potwierdzony') : T('не подтверждён', 'niepotwierdzony')}, M13 Outbound`;
  document.querySelectorAll('#lang-chip [data-l]').forEach(x => x.classList.toggle('on', x.dataset.l === LANG));
  const av = $('av');
  if (DB.photo) { av.innerHTML = ''; const img = new Image(); img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = DB.photo; img.onerror = () => { av.innerHTML = `<span>${esc(DB.emoji)}</span>`; }; av.appendChild(img); }
  else av.innerHTML = `<span>${esc(DB.emoji)}</span>`;
  $('shift-chip-t').textContent = `${teamMeta(DB.team).label} ${DB.group}`;
  document.body.dataset.team = DB.team;
  applyZoom();
  renderFest();
}

// ═════════════════════ ПРАЗДНИКИ ═════════════════════
// Оформление появляется само и у всех: крупные праздники — за месяц и неделю
// после, мелкие — на 2–3 дня (окна — C.holidayNow). На всех вкладках: гирлянда
// под шапкой и над меню, значок у заголовка, «снег»; на главной ещё плашка.
const FEST = () => ({
  xmas:        { ic: '🎄', c: ['#EF5B4C', '#1E9E5A', '#F2C230', '#2F6FE0'], fx: ['❄', '❅', '✦'], on: d => d > 0 ? T(`До Рождества ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Do Świąt ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : d === 0 ? T('Сегодня Wigilia — тёплого вечера!', 'Dziś Wigilia — ciepłego wieczoru!') : T('С Рождеством! Wesołych Świąt', 'Wesołych Świąt!') },
  newyear:     { ic: '🎆', c: ['#F2C230', '#B07CF2', '#2F6FE0', '#ECF0F3'], fx: ['✦', '❄', '✧'], on: d => d > 0 ? T(`До Нового года ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Do Nowego Roku ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('С Новым годом! Szczęśliwego Nowego Roku', 'Szczęśliwego Nowego Roku!') },
  halloween:   { ic: '🎃', c: ['#F27A1A', '#7A3FC9'], fx: ['🦇', '🍂', '✦'], on: d => d > 0 ? T(`До Хэллоуина ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Do Halloween ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('Счастливого Хэллоуина!', 'Wesołego Halloween!') },
  easter:      { ic: '🐣', c: ['#F2C230', '#9BD47A', '#F29BC9'], fx: ['🌷', '✿', '✦'], on: d => d > 0 ? T(`До Пасхи ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Do Wielkanocy ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('Wesołych Świąt Wielkanocnych!', 'Wesołych Świąt Wielkanocnych!') },
  women:       { ic: '🌷', c: ['#F29BC9', '#E85D75'], fx: ['🌷', '✿'], on: d => d > 0 ? T(`8 марта через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Dzień Kobiet za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('С 8 марта! Dzień Kobiet', 'Wszystkiego najlepszego z okazji Dnia Kobiet!') },
  valentine:   { ic: '❤️', c: ['#E85D75', '#F29BC9'], fx: ['❤', '♡'], on: d => d > 0 ? T(`День святого Валентина через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Walentynki za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('С Днём святого Валентина!', 'Szczęśliwych Walentynek!') },
  fatthu:      { ic: '🍩', c: ['#C98B5A', '#F29BC9'], fx: ['✦'], on: d => d > 0 ? T(`Tłusty czwartek через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')} — пончики!`, `Tłusty czwartek za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}!`) : T('Tłusty czwartek — время пончиков!', 'Tłusty czwartek — czas na pączki!') },
  mother:      { ic: '💐', c: ['#F29BC9', '#B07CF2'], fx: ['✿'], on: d => d > 0 ? T(`Dzień Matki через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Dzień Matki za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('Сегодня Dzień Matki — позвони маме', 'Dziś Dzień Matki — zadzwoń do mamy') },
  child:       { ic: '🎈', c: ['#4C8DF6', '#F2C230', '#E85D75'], fx: ['✦'], on: d => d > 0 ? T(`Dzień Dziecka через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Dzień Dziecka za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('С Днём ребёнка!', 'Wesołego Dnia Dziecka!') },
  boy:         { ic: '🧢', c: ['#4C8DF6', '#2EC4B6'], fx: ['✦'], on: d => d > 0 ? T(`Dzień Chłopaka через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Dzień Chłopaka za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('С Dzień Chłopaka!', 'Wszystkiego najlepszego z okazji Dnia Chłopaka!') },
  independence:{ ic: '🇵🇱', c: ['#ECF0F3', '#DC143C'], fx: ['✦'], on: d => d > 0 ? T(`11 ноября — Święto Niepodległości через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')}`, `Święto Niepodległości za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('Сегодня Święto Niepodległości', 'Dziś Narodowe Święto Niepodległości') },
  andrzejki:   { ic: '🕯️', c: ['#B07CF2', '#F2C230'], fx: ['✦', '✧'], on: d => d > 0 ? T(`Andrzejki через ${d} ${P(d, 'день|дня|дней', 'dzień|dni|dni')} — гадания на воске`, `Andrzejki za ${d} ${P(d, 'dzień|dni|dni', 'dzień|dni|dni')}`) : T('Andrzejki — вечер гаданий', 'Andrzejki — wieczór wróżb') },
});
function renderFest() {
  const h = C.holidayNow(), f = h && FEST()[h.id], bar = $('fest-bar'), fx = $('fest-fx'), plate = $('home-plate'), b = document.body;
  b.dataset.fest = f ? h.id : '';
  // цвета гирлянды и значок у заголовков — через CSS-переменные, на всех вкладках
  if (f) { const c = f.c, stops = c.map((x, i) => `${x} ${i * 100 / c.length}% ${(i + 1) * 100 / c.length}%`).join(','); b.style.setProperty('--fest-ic', `"${f.ic}"`); b.style.setProperty('--fest-line', `linear-gradient(90deg,${stops})`); }
  else { b.style.removeProperty('--fest-ic'); b.style.removeProperty('--fest-line'); }
  if (plate) plate.dataset.festIc = f ? f.ic : '';
  if (bar) { bar.hidden = !f; bar.innerHTML = f ? `<span class="fest-ic" aria-hidden="true">${f.ic}</span><b>${esc(f.on(h.left))}</b>` : ''; }
  if (!fx) return;
  const key = f ? h.id + LANG : '';
  if (fx.dataset.k === key) return;
  fx.dataset.k = key;
  // крупный праздник — больше «снега», мелкий — несколько штук; без анимации — ничего
  const n = !f || REDUCED ? 0 : h.tier === 'major' ? 16 : 7;
  fx.innerHTML = Array.from({ length: n }, (_, i) => `<i style="left:${(i * 61 + 7) % 100}%;animation-delay:-${(i * 1.7) % 11}s;animation-duration:${9 + (i * 3) % 7}s;font-size:${12 + (i * 5) % 12}px">${f.fx[i % f.fx.length]}</i>`).join('');
}

function renderHome() {
  const now = new Date(), mk = C.monthKey(now);
  // склад — смена — группа — номер работника (его вписывают сами в профиле)
  const pc = $('plate-code'), id = DB.profile.empId;
  pc.textContent = `${whOf(DB.wh).name}-${teamMeta(DB.team).label}-${DB.group}-${id || 'ID?'}`;
  if (id) { delete pc.dataset.act; pc.removeAttribute('role'); } else { pc.dataset.act = 'go'; pc.dataset.to = 'profile'; pc.setAttribute('role', 'button'); }
  $('plate-month').textContent = mLabel(mk);
  renderPlateCheck();
  renderIndirect();
  renderFest();
  const base = C.monthBonus(DB.entries, mk), absN = autoHours(mk).absences, pf = C.premiumFactor(absN), ind = indAmount(mk), ct = ctAmount(mk);
  // На главной вся премия: (пики + Indirect + Cross Training) × обецность (без пропусков ×1,25).
  countUp($('plate-bonus'), C.r2((base + ind + ct) * pf));
  $('plate-cap').textContent = !base && !ind && !ct ? T('премия за пики, Indirect и Cross Training в этом месяце', 'premia za piki, Indirect i Cross Training w tym miesiącu')
    : pf ? `${T('премия', 'premia')}: ${premHow(base, ind, ct, pf)}${absN ? T(`, пропусков ${absN}`, `, nieobecności ${absN}`) : T(', без пропусков', ', bez nieobecności')}`
    : `${T('премии нет', 'premii brak')}: ${absN} ${P(absN, 'пропуск|пропуска|пропусков', 'nieobecność|nieobecności|nieobecności')} (${T('без них было бы', 'bez nich byłoby')} ${money((base + ind + ct) * 1.25)} zł)`;

  const ns = nextShift(now), box = $('next-shift');
  if (!STATE.sched) box.innerHTML = `<div class="next-ic">📅</div><div><b>${T('График не загрузился', 'Grafik się nie wczytał')}</b><small>${T('Проверь интернет и открой приложение снова.', 'Sprawdź internet i otwórz aplikację ponownie.')}</small></div>`;
  else if (!ns) box.innerHTML = `<div class="next-ic">📅</div><div><b>${T('Смен в графике нет', 'Brak zmian w grafiku')}</b><small>${DB.team === 'green' ? T('График GREEN ещё не внесён.', 'Grafik GREEN nie jest jeszcze dodany.') : T('Проверь смену и группу в шапке.', 'Sprawdź zmianę i grupę u góry.')}</small></div>`;
  else {
    const running = ns.b.st <= now;
    const when = running ? T(`идёт сейчас, до ${ns.span.to}`, `trwa teraz, do ${ns.span.to}`) : leftText(ns.b.st - now);
    const today = ns.day === C.shiftToday(now);
    box.innerHTML = `<div class="next-ic">${ns.span.from >= '20:00' || ns.span.from < '05:00' ? '🌙' : '☀️'}</div>
      <div><b>${today ? T('Сегодня', 'Dziś') : esc(dayName(ns.day))}, ${ns.span.from}–${ns.span.to}</b><small>${esc(when)}</small></div>
      <button class="go" data-act="go" data-to="sched">${T('График', 'Grafik')}</button>`;
  }

  const es = DB.entries.filter(e => e.shiftDate.slice(0, 7) === mk);
  $('h-hours').textContent = h1(es.reduce((s, e) => s + e.hours, 0));
  $('h-peaks').textContent = int(es.reduce((s, e) => s + e.peaks, 0));
  $('h-shifts').textContent = new Set(es.map(e => e.shiftDate)).size;

  const total = Math.max(1, C.monthBonus(DB.entries, mk));
  const pfH = C.premiumFactor(autoHours(mk).absences);
  const rows = Object.keys(C.ST).map(st => ({ st, a: C.monthAgg(DB.entries, st, mk) })).filter(r => r.a.n);
  $('home-st').innerHTML = rows.length ? rows.map(({ st, a }) => `
    <button class="strow" data-act="station" data-st="${st}">
      <span class="st-tag" style="background:${C.ST[st].col}">${C.ST[st].name}</span>
      <span class="strow-b"><b>${C.ST[st].full}</b><small>${int(a.P)} ${T('шт за', 'szt. w')} ${h1(a.H)} ${T('ч, темп', 'h, tempo')} ${h1(a.pph)}</small>
        <span class="meter"><i style="width:${Math.round(a.bonus / total * 100)}%;background:${C.ST[st].col}"></i></span></span>
      <span class="strow-r">${money(a.bonus * pfH)}<small>zł × ${fx(pfH)}</small></span>
    </button>`).join('')
    : `<div class="empty"><b>${T('В этом месяце ещё нет записей', 'W tym miesiącu nie ma jeszcze wpisów')}</b>${T('После смены запиши пики — премия посчитается сама.', 'Po zmianie zapisz piki — premia policzy się sama.')}</div>`;

  const w = walletView();
  $('home-wallet-sub').textContent = w.saved ? `${money(w.res.netto)} zł ${T('на руки', 'na rękę')}` : T('посчитать зарплату', 'policz wypłatę');
  homeRank();
}

// Место в рейтинге за месяц на главной. Таблицу берём раз в минуту, не чаще.
async function homeRank() {
  const sub = $('home-rank-sub'), place = $('home-rank-place');
  const mk = C.monthKey(new Date()), c = STATE.rankCache;
  let rows = c && c.mk === mk && Date.now() - c.at < 60000 ? c.rows : null;
  if (!rows) {
    try {
      const r = await fetch(`${CFG.SB_URL}/rest/v1/leaderboard?month=eq.${mk}&order=bonus.desc&limit=300&select=pub,bonus`,
        { headers: { apikey: CFG.SB_KEY, Authorization: 'Bearer ' + CFG.SB_KEY } });
      if (!r.ok) throw 0;
      rows = await r.json();
      STATE.rankCache = { mk, rows, at: Date.now() };
    } catch { sub.textContent = T('кто сколько заработал за месяц', 'kto ile zarobił w miesiącu'); place.innerHTML = ''; return; }
  }
  const i = STATE.pub ? rows.findIndex(x => x.pub === STATE.pub) : -1;
  if (i >= 0) {
    sub.textContent = T(`ты на ${i + 1}-м месте из ${rows.length}`, `jesteś na ${i + 1}. miejscu z ${rows.length}`);
    place.innerHTML = `#${i + 1}<small>${i === 0 ? T('лидер', 'lider') : `${T('до', 'do')} #${i}: ${money(Math.max(0, rows[i - 1].bonus - rows[i].bonus))} zł`}</small>`;
  } else {
    sub.textContent = rows.length ? `${rows.length} ${P(rows.length, 'участник|участника|участников', 'uczestnik|uczestników|uczestników')} ${T('в этом месяце', 'w tym miesiącu')}` : T('стань первым в этом месяце', 'bądź pierwszy w tym miesiącu');
    place.innerHTML = rows.length ? `${money(rows[0].bonus)}<small>${T('zł у лидера', 'zł u lidera')}</small>` : '';
  }
}

// ═════════════════════ ПИКИ ═════════════════════
// Состояние формы живёт здесь, а не в DOM: форма перерисовывается при каждом
// входе на вкладку и возврате в приложение, и введённое не должно теряться.
// f/o/p === null — поле не трогали, берём из графика.
// ok — ключ записи, которую уже подтвердили вторым нажатием, несмотря на предупреждения.
// h — часы в сумме, если вписаны руками: важнее, чем разница начала и конца.
const qa = { mode: 'today', day: '', f: null, o: null, p: '', h: '', ok: '' };
const qaReset = () => { qa.f = qa.o = null; qa.p = qa.h = ''; qa.ok = ''; };
// «8», «7,5», «7.5», «7:30» → часы; пусто — null, мусор — NaN.
function qaHours(v) {
  v = String(v || '').trim().replace(',', '.');
  if (!v) return null;
  const m = v.match(/^(\d{1,2}):([0-5]?\d)?$/);
  if (m) return +m[1] + (+m[2] || 0) / 60;
  return /^\d{1,2}(\.\d{0,2})?$/.test(v) ? parseFloat(v) : NaN;   // «7,» пока печатаешь — уже 7
}
const spanOf = day => { const p = plan(day.slice(0, 7)); return (p && p.days[+day.slice(8)]) || null; };
// «Сегодняшняя» — последняя смена с таким началом, которая уже началась; «Вчерашняя» — сутками раньше.
const qaAuto = f => C.startedShiftDay(f, new Date(), qa.mode === 'yesterday' ? 1 : 0);
function qaPick() {
  if (qa.mode === 'custom') { const s = spanOf(qa.day); return { day: qa.day, f: qa.f ?? (s ? s.from : ''), o: qa.o ?? (s ? s.to : '') }; }
  let day = qaAuto(qa.f), s = spanOf(day);
  if (qa.f == null) {                       // время из графика: сначала сегодня, иначе вчера
    s = s || spanOf(C.addDays(day, -1));
    if (s) { day = qaAuto(s.from); s = spanOf(day) || s; }
  }
  return { day, f: qa.f ?? (s ? s.from : ''), o: qa.o ?? (s ? s.to : '') };
}

// Сверка с реальным днём: смена не в будущем, рабочий день по графику, не дубль.
// block — сохранять нельзя, warn — можно, но только вторым нажатием.
function qaCheck(day, f, o, now = new Date()) {
  const b = RE_DAY.test(day) && C.shiftBounds(day, f, o);
  if (!b) return null;
  const end = C.iso(b.en);
  const when = end === day ? `${dayName(day)}, ${f}–${o}` : `${dayName(day)} ${f} → ${dayName(end)} ${o}`;
  if (b.st > now) return { when, block: T('Эта смена ещё не началась. Проверь дату', 'Ta zmiana jeszcze się nie zaczęła. Sprawdź datę'), warn: [] };
  const warn = [], mk = day.slice(0, 7), d = +day.slice(8), s = spanOf(day), alt = [];
  if (DB.urlop[mk]?.[d]) warn.push(T('В графике на этот день отпуск', 'W grafiku na ten dzień jest urlop'));
  else if (DB.absent[mk]?.[d]) warn.push(T('В графике на этот день пропуск', 'W grafiku na ten dzień jest nieobecność'));
  else if (plan(mk) && !s && !DB.ovt.some(x => x.date === day)) {
    warn.push(T('По графику это выходной', 'Według grafiku to dzień wolny'));
    [-1, 1].forEach(n => { const x = C.addDays(day, n), sx = spanOf(x); if (sx && sx.from === f && C.shiftBounds(x, f, o).st <= now) alt.push(x); });
  } else if (s && s.from !== f) warn.push(T(`По графику смена ${s.from}–${s.to}`, `Według grafiku zmiana ${s.from}–${s.to}`));
  const dup = DB.entries.find(e => e.shiftDate === day && (e.from && e.to
    ? (x => x.st < b.en && x.en > b.st)(C.shiftBounds(day, e.from, e.to)) : e.station === STATE.curSt));
  if (dup) warn.push(T(`Уже записано: ${C.ST[dup.station].name} ${int(dup.peaks)} шт${dup.from ? `, ${dup.from}–${dup.to}` : ''}`,
    `Już zapisano: ${C.ST[dup.station].name} ${int(dup.peaks)} szt.${dup.from ? `, ${dup.from}–${dup.to}` : ''}`));
  return { when, block: '', warn, alt };
}
// Ставка ступени: у почасовых станций — zł за час, у остальных — zł за штуку.
const rateTxt = (st, r) => C.ST[st].hourly ? `${money(r)} ${T('zł/ч', 'zł/h')}` : `${r.toFixed(3).replace('.', ',')} zł`;
const stKeys = extra => extra ? Object.keys(C.ST).filter(k => !DB.mainSt.includes(k)) : DB.mainSt;
const isExtra = k => !DB.mainSt.includes(k);
// Конструктор: человек сам выбирает 3–5 станций, которые висят сверху на «Пиках».
function stSheet() {
  const a = STATE.stPick, n = a.length;
  sheet(`<h3>${T('Свои станции', 'Moje stanowiska')}</h3><p>${T(`Выбери ${MAIN_MIN}–${MAIN_MAX} рабочих мест, где ты работаешь чаще всего. Они встанут кнопками на вкладке «Пики», остальные — под «Дополнительно». Порядок — как нажимаешь.`, `Wybierz ${MAIN_MIN}–${MAIN_MAX} stanowisk, na których pracujesz najczęściej. Staną się przyciskami w zakładce «Piki», reszta trafi do «Więcej». Kolejność — w jakiej klikasz.`)}</p>
    <div class="st-pick">${Object.keys(C.ST).map(k => { const i = a.indexOf(k); return `<button class="st-pb${i >= 0 ? ' on' : ''}" style="--stc:${C.ST[k].col}" data-act="st-pick" data-st="${k}" aria-pressed="${i >= 0}">
      <span class="st-tag" style="background:${C.ST[k].col}">${C.ST[k].name}</span><span class="st-pb-b"><b>${esc(C.ST[k].full)}</b><small>${T('норма', 'norma')} ${C.ST[k].norm}${C.ST[k].hourly ? T(', ставка за час', ', stawka za godzinę') : ''}</small></span><i>${i >= 0 ? i + 1 : ''}</i></button>`; }).join('')}</div>
    <div class="stack"><button class="btn btn-acc btn-wide" data-act="st-save" ${n >= MAIN_MIN ? '' : 'disabled'}>${n >= MAIN_MIN ? `${T('Сохранить', 'Zapisz')}: ${n} ${P(n, 'станция|станции|станций', 'stanowisko|stanowiska|stanowisk')}` : T(`Выбери ещё ${MAIN_MIN - n}`, `Wybierz jeszcze ${MAIN_MIN - n}`)}</button>
    <button class="btn btn-ghost btn-wide" data-act="st-default">${T('Как было', 'Domyślne')}: ${MAIN_ST.map(k => C.ST[k].name).join(', ')}</button></div>`);
}

function renderPeaks() {
  const st = STATE.curSt, cfg = C.ST[st];
  document.getElementById('p-peaks').style.setProperty('--stc', cfg.col);
  const segB = k => `<button class="seg-b${k === st ? ' on' : ''}" role="tab" aria-selected="${k === st}" data-act="station" data-st="${k}">${C.ST[k].name}</button>`;
  $('st-seg').innerHTML = stKeys(false).map(segB).join('');
  $('st-more').innerHTML = `<button class="more-b${STATE.stMore ? ' open' : ''}${isExtra(st) ? ' has' : ''}" data-act="st-more" aria-expanded="${!!STATE.stMore}">
      <span>${T('Дополнительно', 'Więcej')}</span><small>${isExtra(st) ? `${esc(cfg.name)}, ${esc(cfg.full)}` : stKeys(true).map(k => C.ST[k].name).join(' · ')}</small><i aria-hidden="true">${STATE.stMore ? '−' : '+'}</i></button>
    ${STATE.stMore ? `<div class="seg st-seg st-extra" role="tablist">${stKeys(true).map(k => `<button class="seg-b${k === st ? ' on' : ''}" role="tab" aria-selected="${k === st}" data-act="station" data-st="${k}"><b>${C.ST[k].name}</b><small>${esc(C.ST[k].full)}</small></button>`).join('')}</div>
      <button class="link st-edit" data-act="st-edit">${T('Настроить свои станции', 'Ustaw swoje stanowiska')}</button>` : ''}`;

  const now = new Date(), mk = C.monthKey(now), today = C.shiftToday(now);
  const tEs = DB.entries.filter(e => e.station === st && e.shiftDate === today);
  const tp = tEs.reduce((s, e) => s + e.peaks, 0), th = tEs.reduce((s, e) => s + e.hours, 0), tc = C.calc(st, tp, th);
  const pfP = C.premiumFactor(autoHours(mk).absences);
  const a = C.monthAgg(DB.entries, st, mk), tier = cfg.tr.findIndex(([lo, hi]) => Math.round(a.pph) >= lo && Math.round(a.pph) <= hi);
  const maxR = cfg.tr[cfg.tr.length - 1][2];
  $('gauge').innerHTML = `
    <div class="gauge-h"><b>${cfg.name}, ${cfg.full}</b><small>${T('норма', 'norma')} ${cfg.norm} ${T('в час', 'na godzinę')}</small></div>
    <div class="kpi">
      <div><b>${tp ? int(tp) : '—'}</b><span>${T('пики сегодня', 'piki dziś')}</span></div>
      <div><b>${th ? h1(tc.pph) : '—'}</b><span>${T('темп', 'tempo')}</span></div>
      <div><b>${th ? int(tc.above) : '—'}</b><span>${T('сверх нормы', 'ponad normę')}</span></div>
      <div><b>${th ? h1(th) : '—'}</b><span>${T('часов', 'godzin')}</span></div>
    </div>
    <div class="steps" aria-label="${T('Ступени ставки по темпу месяца', 'Progi stawki według tempa miesiąca')}">${cfg.tr.map(([lo, hi, r], i) => `<i class="${i < tier ? 'hit' : i === tier && a.H ? 'cur' : ''}" style="height:${18 + Math.round(r / maxR * 82)}%" title="${lo}–${hi === 999 ? '∞' : hi}: ${rateTxt(st, r)}"></i>`).join('')}</div>
    <div class="steps-l"><span>0</span><span>${T('норма', 'norma')} ${cfg.norm}</span><span>${cfg.tr[cfg.tr.length - 1][0]}+</span></div>
    ${cfg.hourly ? `<p class="hint" style="margin:8px 0 0">${T(`Ставка за каждый час на станции, если средний темп месяца выше нормы ${cfg.norm} пачек в час.`, `Stawka za każdą godzinę na stanowisku, jeśli średnie tempo miesiąca przekracza normę ${cfg.norm} paczek na godzinę.`)}</p>` : ''}
    <div class="gauge-f"><div><small style="color:var(--sub)">${T('Премия за месяц, с обецностью', 'Premia za miesiąc, z obecnością')}</small><br><span style="font-size:13px;color:var(--sub)">${cfg.hourly ? `${h1(a.H)} ${T('ч', 'h')} × ${rateTxt(st, a.rate)}` : `${int(a.above)} ${T('шт', 'szt.')} × ${rateTxt(st, a.rate)}`} × ${fx(pfP)}, ${T('темп', 'tempo')} ${h1(a.pph)}</span></div><b>${money(a.bonus * pfP)} zł</b></div>`;
  renderForm();
  renderPeaksMonth();
}

function renderForm() {
  const st = STATE.curSt;
  const { day, f, o } = qaPick();
  $('qa').innerHTML = `
    <div class="form-h">${T('Записать смену на', 'Zapisz zmianę na')} ${C.ST[st].name}</div>
    <div class="chips" style="margin-bottom:10px">
      <button class="chip${qa.mode === 'today' ? ' on' : ''}" data-act="qa-mode" data-v="today">${T('Сегодняшняя', 'Dzisiejsza')}</button>
      <button class="chip${qa.mode === 'yesterday' ? ' on' : ''}" data-act="qa-mode" data-v="yesterday">${T('Вчерашняя', 'Wczorajsza')}</button>
    </div>
    <label class="field" style="margin-bottom:10px"><span>${T('Дата начала смены', 'Data początku zmiany')}</span><input class="in" type="date" id="qa-d" value="${day}" max="${C.iso(new Date())}" data-in="qa"></label>
    <div class="grid2">
      <label class="field"><span>${T('Начало', 'Początek')}</span><input class="in" type="time" id="qa-f" value="${f}" data-in="qa"></label>
      <label class="field"><span>${T('Конец', 'Koniec')}</span><input class="in" type="time" id="qa-o" value="${o}" data-in="qa"></label>
    </div>
    <div class="qa-when" id="qa-when" aria-live="polite"></div>
    <label class="dur"><span class="dur-t"><b>${T('Часов в сумме', 'Godzin łącznie')}</b><small id="qa-dur"></small></span>
      <input class="in in-h" type="text" inputmode="decimal" autocomplete="off" maxlength="5" id="qa-h" value="${esc(qa.h)}" placeholder="0" data-in="qa" aria-label="${T('Часов в сумме', 'Godzin łącznie')}"></label>
    <label class="field"><span>${T('Пики, штук', 'Piki, sztuk')}</span><input class="in" type="number" inputmode="numeric" min="1" max="100000" id="qa-p" value="${esc(qa.p)}" placeholder="380" data-in="qa"></label>
    <div class="preview" id="qa-prev" hidden></div>
    <button class="btn btn-acc btn-wide" id="qa-save" data-act="qa-save">${T('Сохранить смену', 'Zapisz zmianę')}</button>`;
  qaUpdate();
}

function qaUpdate(ev) {
  const f = $('qa-f').value, o = $('qa-o').value, d = $('qa-d');
  const id = ev && ev.target.id;
  if (ev && qa.ok) { qa.ok = ''; const btn = $('qa-save'); btn.textContent = T('Сохранить смену', 'Zapisz zmianę'); btn.classList.remove('warn'); }
  if (id === 'qa-d') { qa.mode = 'custom'; qa.day = d.value; document.querySelectorAll('[data-act="qa-mode"]').forEach(b => b.classList.remove('on')); }
  if (id === 'qa-f') qa.f = f;
  if (id === 'qa-o') qa.o = o;
  if (id === 'qa-p') qa.p = $('qa-p').value;
  if (id === 'qa-h') { const el = $('qa-h'), v = el.value.replace(/[^\d.,:]/g, ''); if (v !== el.value) el.value = v; qa.h = v; }
  if (qa.mode !== 'custom') { const fix = qaAuto(f || null); if (fix !== d.value) d.value = fix; }
  const chk = f && o ? qaCheck(d.value, f, o) : null;
  $('qa-when').innerHTML = chk ? `<b>${T('Смена', 'Zmiana')}: ${esc(chk.when)}</b>${chk.block ? `<p class="bad">${esc(chk.block)}</p>` : ''}${chk.warn.map(w => `<p>${esc(w)}</p>`).join('')}${(chk.alt || []).map(x => `<button class="link" data-act="qa-day" data-v="${x}">${T('Записать на', 'Zapisz na')} ${esc(dayName(x))}</button>`).join('')}` : '';
  $('qa-when').className = `qa-when${chk && (chk.block || chk.warn.length) ? ' warn' : ''}`;
  const min = C.minutesBetween(f, o), hh = qaHours(qa.h), p = Number($('qa-p').value);
  const span = min ? `${Math.floor(min / 60)} ${T('ч', 'h')} ${String(min % 60).padStart(2, '0')} min` : '';
  const hOk = hh > 0 && hh <= 16, hrs = hOk ? hh : min / 60;
  $('qa-h').classList.toggle('bad', hh !== null && !hOk);
  $('qa-dur').textContent = hh !== null && !hOk ? T('больше 0 и до 16, например 7,5', 'więcej niż 0 i do 16, np. 7,5')
    : hOk ? (span ? T(`вписано вручную, по времени ${span}`, `wpisane ręcznie, wg godzin ${span}`) : T('вписано вручную', 'wpisane ręcznie'))
    : span ? T(`по времени ${span}`, `wg godzin ${span}`) : T('или впиши сам', 'albo wpisz sam');
  const box = $('qa-prev');
  if (!p || !hrs) { box.hidden = true; return; }
  const c = C.calc(STATE.curSt, p, hrs);
  box.hidden = false;
  box.innerHTML = `<div><span>${T('Темп', 'Tempo')}</span><b>${h1(c.pph)}</b></div><div><span>${T('Норма', 'Norma')}</span><b>${int(c.norm)}</b></div><div><span>${T('Сверх', 'Ponad')}</span><b>${int(c.above)}</b></div>
    <div><span>${T('Ставка', 'Stawka')}</span><b>${C.ST[STATE.curSt].hourly ? `${money(c.rate)}/${T('ч', 'h')}` : c.rate.toFixed(3).replace('.', ',')}</b></div><div class="bn" style="grid-column:span 2"><span>${T('Премия за эту смену, если темп такой весь месяц', 'Premia za tę zmianę, jeśli takie tempo utrzyma się cały miesiąc')}</span><b>${money(c.bonus)} zł</b></div>`;
}

function qaSave() {
  const f = $('qa-f').value, o = $('qa-o').value, p = Math.round(Number($('qa-p').value)), btn = $('qa-save');
  const day = qa.mode === 'custom' ? $('qa-d').value : qaAuto(f);
  const min = C.minutesBetween(f, o), hh = qaHours($('qa-h').value);
  const fail = t => { btn.textContent = t; btn.classList.add('err'); haptic.err(); setTimeout(() => { btn.textContent = T('Сохранить смену', 'Zapisz zmianę'); btn.classList.remove('err'); }, 1400); };
  if (!RE_DAY.test(day)) return fail(T('Укажи дату', 'Podaj datę'));
  if (hh !== null ? !(hh > 0 && hh <= 16) : !min || min > 16 * 60) return fail(T(hh !== null ? 'Проверь часы' : 'Укажи время или часы', hh !== null ? 'Sprawdź godziny' : 'Podaj godziny zmiany'));
  const hours = Math.round((hh !== null ? hh : min / 60) * 100) / 100;
  if (!(p > 0 && p <= 100000)) return fail(T('Укажи пики', 'Podaj piki'));
  const chk = qaCheck(day, f, o), key = [day, f, o, hours, p, STATE.curSt].join('|');
  if (chk && chk.block) return fail(T('Смена ещё не началась', 'Zmiana jeszcze się nie zaczęła'));
  if (chk && chk.warn.length && qa.ok !== key) {
    qa.ok = key; haptic.err();
    btn.textContent = T(`${dayName(day)} — верно? Нажми ещё раз`, `${dayName(day)} — dobrze? Naciśnij jeszcze raz`);
    btn.classList.add('warn');
    return;
  }
  qaReset();
  const now = new Date();
  DB.entries.push({ id: Date.now(), station: STATE.curSt, shiftDate: day, peaks: p, hours, from: min ? f : '', to: min ? o : '',
    addedAt: now.toTimeString().slice(0, 5) });
  save(); haptic.ok();
  btn.textContent = T('Сохранено', 'Zapisano'); btn.classList.add('ok');
  setTimeout(() => { renderPeaks(); }, 700);
  entriesChanged(day.slice(0, 7));
  toast(`${T('Записано', 'Zapisano')}: ${p} ${T('шт', 'szt.')}, ${C.ST[STATE.curSt].name} · ${dayName(day)}`);
}

function renderPeaksMonth() {
  const mk = C.monthKey(new Date());
  const es = DB.entries.filter(e => e.shiftDate.slice(0, 7) === mk);
  if (!es.length) { $('peaks-month').innerHTML = `<div class="empty"><b>${T('Записей пока нет', 'Brak wpisów')}</b>${T('Первая смена появится здесь.', 'Pierwsza zmiana pojawi się tutaj.')}</div>`; return; }
  const by = {}; es.forEach(e => (by[e.shiftDate] = by[e.shiftDate] || []).push(e));
  $('peaks-month').innerHTML = Object.keys(by).sort().reverse().map(d => {
    const list = by[d], p = list.reduce((s, e) => s + e.peaks, 0), h = list.reduce((s, e) => s + e.hours, 0);
    return `<div class="day"><div class="day-h"><b>${esc(dayName(d))}</b><span>${int(p)} ${T('шт', 'szt.')}, ${h1(h)} ${T('ч', 'h')}</span></div>
      ${list.map(e => `<div class="ent"><span class="st-tag" style="background:${C.ST[e.station].col}">${C.ST[e.station].name}</span>
        <span class="ent-b"><b>${int(e.peaks)}</b>${T('шт', 'szt.')}${e.from ? `, ${e.from}–${e.to}` : ''}, ${T('темп', 'tempo')} ${h1(e.hours ? e.peaks / e.hours : 0)}${e.src === 'sheet' ? `, ${T('из таблицы', 'z tabeli')}` : ''}</span>
        <button class="x" data-act="del-entry" data-id="${e.id}" aria-label="${T('Удалить запись', 'Usuń wpis')}">×</button></div>`).join('')}</div>`;
  }).join('');
}

// ═════════════════════ ГРАФИК ═════════════════════
function renderSched() {
  $('sched-cal').hidden = STATE.schedTab !== 'cal';
  $('sched-bus').hidden = STATE.schedTab !== 'bus';
  document.querySelectorAll('[data-act="sched-tab"]').forEach(b => b.classList.toggle('on', b.dataset.v === STATE.schedTab));
  if (STATE.schedTab === 'bus') return renderBus();

  const teams = STATE.sched ? Object.keys(STATE.sched.teams) : ['dark', 'orange', 'green'];
  const meta = teamMeta(DB.team);
  $('team-pick').innerHTML = `<div class="teams">${teams.map(t => { const m = teamMeta(t); return `<button class="team-b${t === DB.team ? ' on' : ''}" style="--tc:${TEAM_COL[t] || 'var(--acc)'}" data-act="team" data-v="${t}"><b>${esc(m.label)}</b><small>${esc((LANG === 'pl' && m.legend_pl) || m.legend || '')}</small></button>`; }).join('')}</div>
    <div class="chips" aria-label="${T('Группа', 'Grupa')}">${meta.groups.map(g => `<button class="chip${g === DB.group ? ' on' : ''}" data-act="group" data-v="${g}">${g}</button>`).join('')}</div>`;
  renderCal();
  renderNotify();
}

// Корона сверхурочных: сидит на верхнем краю клетки дня.
const CROWN = '<svg viewBox="0 0 24 16" aria-hidden="true"><path d="M2.5 12.5 1 3.2l6 4.4L12 .8l5 6.8 6-4.4-1.5 9.3z"/><rect x="2.5" y="13.4" width="19" height="2.6" rx="1.2"/></svg>';

function renderCal() {
  const y = STATE.calY, m = STATE.calM, mk = `${y}-${String(m + 1).padStart(2, '0')}`;
  $('cal-title').textContent = mLabel(mk);
  const p = plan(mk) || C.plainPlan(mk), dim = C.daysInMonth(mk), today = C.iso(new Date());
  const dows = DB.ws === 'mon' ? [...WD.slice(1), WD[0]] : WD;
  let h = dows.map(d => `<div class="dow">${d}</div>`).join('');
  if (!p) { $('cal-grid').innerHTML = h + `<div class="cal-none">${DB.team === 'green' ? T('График GREEN ещё не внесён. Как только появится — смены и оповещения включатся сами.', 'Grafik GREEN nie jest jeszcze dodany. Gdy się pojawi, zmiany i powiadomienia włączą się same.') : T('На этот месяц графика нет.', 'Na ten miesiąc nie ma grafiku.')}</div>`; $('cal-legend').innerHTML = ''; return; }
  const first = new Date(y, m, 1).getDay(), off = DB.ws === 'mon' ? (first + 6) % 7 : first;
  for (let i = 0; i < off; i++) h += '<div class="cd e"></div>';
  const ovtDays = {}; DB.ovt.filter(o => o.date.slice(0, 7) === mk).forEach(o => { ovtDays[+o.date.slice(8)] = (ovtDays[+o.date.slice(8)] || 0) + o.hours; });
  let work = 0, hol = 0, url = 0, abs = 0, ovDone = 0, ovPlan = 0;
  const pays = payMarks(mk);
  for (let d = 1; d <= dim; d++) {
    const day = `${mk}-${String(d).padStart(2, '0')}`, span = p.days[d], isU = DB.urlop[mk]?.[d], isA = DB.absent[mk]?.[d], isH = p.holidays[String(d)];
    let cls = 'cd', sub = '';
    if (isA) { cls += ' a'; sub = T('пропуск', 'nieob.'); abs++; }
    else if (isU) { cls += ' u'; sub = T('отпуск', 'urlop'); url++; }
    else if (isH) { cls += ' h'; sub = 'święto'; hol++; }
    else if (span) { cls += ' w'; sub = `${span.from.slice(0, 2)}–${span.to.slice(0, 2)}`; work++; }
    if (day === today) cls += ' t'; else if (day < today) cls += ' past';
    const pay = pays.days[d], ov = ovtDays[d], ovP = ov && day > today;
    if (ov) { cls += ovP ? ' ov plan' : ' ov'; if (ovP) ovPlan += ov; else ovDone += ov; if (STATE.ovPop === day) cls += ' pop'; }
    const ovA = ov ? (ovP ? T(`, запланированы сверхурочные ${h1(ov)} ч`, `, zaplanowane nadgodziny ${h1(ov)} h`) : T(`, сверхурочные ${h1(ov)} ч`, `, nadgodziny ${h1(ov)} h`)) : '';
    h += `<button class="${cls}" data-act="day" data-d="${d}" aria-label="${d} ${MONTHS_GEN[m]}${sub ? ', ' + sub : ''}${ovA}${pay ? T(', зарплата', ', wypłata') : ''}">${d}${sub ? `<small>${sub}</small>` : ''}${ov ? `<span class="ovc">${CROWN}<b>${h1(ov)}</b></span>` : ''}${pay ? `<span class="payc${pay === 'got' ? ' got' : ''}">zł</span>` : ''}</button>`;
  }
  $('cal-grid').innerHTML = h;
  STATE.ovPop = null;
  const hU = T('ч', 'h');
  $('cal-legend').innerHTML = `${p.plain ? `<span class="cal-plain">${T('Графика на этот месяц ещё нет — обычный календарь. Смены появятся, когда график внесут.', 'Grafiku na ten miesiąc jeszcze nie ma — zwykły kalendarz. Zmiany pojawią się po dodaniu grafiku.')}</span>` : `<span><i style="background:var(--acc)"></i>${T('смена', 'zmiana')} ${work}</span>`}<span><i style="background:var(--bad)"></i>${T('праздник', 'święto')} ${hol}</span><span><i style="background:#B07CF2"></i>${T('отпуск', 'urlop')} ${url}</span>${abs ? `<span><i style="background:repeating-linear-gradient(-45deg,var(--warn) 0 2px,transparent 2px 4px);box-shadow:inset 0 0 0 1px var(--warn)"></i>${T('пропуск', 'nieobecność')} ${abs}</span>` : ''}<span><i class="lg-ov">${CROWN}</i>${T('сверхурочные', 'nadgodziny')}${ovDone ? ` ${h1(ovDone)} ${hU}` : ''}</span>${ovPlan ? `<span><i class="lg-ov plan">${CROWN}</i>${T('будут', 'będą')} ${h1(ovPlan)} ${hU}</span>` : ''}${pays.label ? `<span><i class="lg-pay"></i>${esc(pays.label)}</span>` : ''}`;
}

// Зарплата за прошлый месяц в календаре месяца mk: пришла или прогноз.
function payMarks(mk) {
  const W = C.addMonths(mk, -1), p = paydayFor(W), days = {}, name = MONTHS[+W.slice(5) - 1];
  if (p.actual && p.actual.slice(0, 7) === mk) { days[+p.actual.slice(8)] = 'got'; return { days, p, label: T(`зарплата за ${name} пришла`, `wypłata za ${name} przyszła`) }; }
  p.days.filter(x => x.day.slice(0, 7) === mk).forEach(x => { days[+x.day.slice(8)] = x.p; });
  const l = likely(p);
  return { days, p, label: Object.keys(days).length ? `${T('зарплата за', 'wypłata za')} ${name} ${l.day === p.deadline ? T('до', 'do') : '≈'} ${+l.day.slice(8)}${T('-го', '.')}` : '' };
}

// Отпуск и пропуск в один день не бывают — отметка одного снимает другое.
function markDay(kind, other, day) {
  const mk = day.slice(0, 7), d = +day.slice(8);
  DB[kind][mk] = DB[kind][mk] || {};
  if (DB[kind][mk][d]) delete DB[kind][mk][d];
  else { DB[kind][mk][d] = 1; if (DB[other][mk]) delete DB[other][mk][d]; }
  save(); haptic.ok(); closeSheet(); renderCal(); pushProfile();
  if (kind === 'absent') { pushRank(); const n = Object.keys(DB.absent[mk] || {}).length; toast(`${T('Пропусков в месяце', 'Nieobecności w miesiącu')}: ${n}, ${T('премия', 'premia')} ×${fx(C.premiumFactor(n))}`); }
}

function payLine(mk, d) {
  const pm = payMarks(mk), v = pm.days[d]; if (!v) return '';
  const name = MONTHS[+pm.p.month.slice(5) - 1];
  return `<button class="pay-line" data-act="go" data-to="odcinek"><span>zł</span><b>${v === 'got' ? T(`Зарплата за ${name} пришла в этот день`, `Wypłata za ${name} przyszła tego dnia`) : v === 1 ? T(`Зарплата за ${name}: крайний срок`, `Wypłata za ${name}: ostateczny termin`) : T(`Зарплата за ${name}: ${Math.round(v * 100)}%, что придёт к этому дню`, `Wypłata za ${name}: ${Math.round(v * 100)}%, że przyjdzie do tego dnia`)}</b><small>${v === 'got' ? T('по отметкам людей', 'według zgłoszeń ludzi') : T('прогноз по правилу «до 10-го» и датам людей', 'prognoza: reguła «do 10.» i daty od ludzi')} ›</small></button>`;
}

function daySheet(d) {
  const mk = `${STATE.calY}-${String(STATE.calM + 1).padStart(2, '0')}`, day = `${mk}-${String(d).padStart(2, '0')}`;
  const p = plan(mk) || C.plainPlan(mk), span = p && p.days[d], hol = p && p.holidays[String(d)], isU = DB.urlop[mk]?.[d], isA = DB.absent[mk]?.[d];
  const ov = DB.ovt.filter(o => o.date === day);
  const absN = Object.keys(DB.absent[mk] || {}).length;
  sheet(`<h3>${esc(dayName(day))}</h3>
    <p>${hol ? `${T('Праздник', 'Święto')}: ${esc(hol)}` : span ? `${T('Смена', 'Zmiana')} ${p.label} ${span.from}–${span.to}` : p && p.plain ? T('Графика на этот месяц ещё нет.', 'Grafiku na ten miesiąc jeszcze nie ma.') : T('Выходной по графику', 'Wolne według grafiku')}${isU ? T('. Отмечен отпуск.', '. Zaznaczony urlop.') : ''}${isA ? T('. Отмечен пропуск.', '. Zaznaczona nieobecność.') : ''}</p>
    ${payLine(mk, d)}
    <div class="grid2">
      <button class="btn ${isU ? 'btn-ghost' : 'btn-acc'}" data-act="urlop" data-day="${day}">${isU ? T('Снять отпуск', 'Usuń urlop') : T('Отпуск', 'Urlop')}</button>
      ${span ? `<button class="btn ${isA ? 'btn-ghost' : 'btn-warn'}" data-act="absent" data-day="${day}">${isA ? T('Снять пропуск', 'Usuń nieobecność') : T('Пропуск', 'Nieobecność')}</button>` : '<span></span>'}
    </div>
    ${span ? `<p class="hint" style="margin-top:8px">${T(`Пропуск — смена не отработана без отпуска (L4, прогул). Без пропусков премия ×1,25, с одним ×0,80, с двумя и больше премии нет. Сейчас в месяце ${absN} → ×${fx(C.premiumFactor(absN))}.`, `Nieobecność — zmiana nieprzepracowana bez urlopu (L4, nieusprawiedliwiona). Bez nieobecności premia ×1,25, z jedną ×0,80, z dwiema i więcej premii brak. Teraz w miesiącu ${absN} → ×${fx(C.premiumFactor(absN))}.`)}</p>` : ''}
    <div class="ov-h">${CROWN}<span>${T('Сверхурочные', 'Nadgodziny')}</span>${ov.length ? (day > C.iso(new Date()) ? `<small class="ov-st plan">${T('будут', 'będą')}</small>` : `<small class="ov-st">${T('добавлены', 'dodane')}</small>`) : ''}</div>
    ${ov.map(o => `<div class="ent"><span class="ent-b"><b>${h1(o.hours)} ${T('ч', 'h')}</b>+${o.pct}%${o.night ? T(', ночью', ', w nocy') : ''}</span><button class="x" data-act="del-ovt" data-id="${o.id}" aria-label="${T('Удалить', 'Usuń')}">×</button></div>`).join('')}
    <div class="grid2" style="margin-top:10px">
      <label class="field"><span>${T('Часов', 'Godzin')}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0.5" max="16" id="ov-h" placeholder="2"></label>
      <div class="field"><span>${T('Доплата', 'Dodatek')}</span><div class="chips" id="ov-pct"><button class="chip on" data-act="ov-pct" data-v="50">50%</button><button class="chip" data-act="ov-pct" data-v="100">100%</button></div></div>
    </div>
    <label class="switch" style="margin-top:6px"><span><b>${T('Часы в 22:00–06:00', 'Godziny 22:00–06:00')}</b><small>${T('добавится ночная доплата', 'doliczy się dodatek nocny')}</small></span><span class="tg"><input type="checkbox" id="ov-n" ${span && C.nightMinutes(span.from, span.to) ? 'checked' : ''}><i></i></span></label>
    <div class="stack"><button class="btn btn-acc btn-wide" data-act="add-ovt" data-day="${day}">${T('Добавить сверхурочные', 'Dodaj nadgodziny')}</button><button class="btn btn-ghost btn-wide" data-act="sheet-close">${T('Готово', 'Gotowe')}</button></div>`);
  STATE.ovPct = 50;
}

function renderNotify() {
  const card = $('notify-card');
  if (!STATE.verified) {
    card.innerHTML = `<p style="color:var(--sub);font-size:14px">${T('Оповещения присылает бот. Открой трекер кнопкой из бота — тогда здесь появятся настройки.', 'Powiadomienia wysyła bot. Otwórz tracker przyciskiem z bota — wtedy pojawią się tu ustawienia.')}</p>
      <button class="btn btn-acc btn-wide" style="margin-top:12px" data-act="open-bot">${T('Открыть бота', 'Otwórz bota')}</button>`;
    return;
  }
  const row = (k, t, s) => `<label class="switch"><span><b>${t}</b><small>${s}</small></span><span class="tg"><input type="checkbox" data-act="notify" data-k="${k}" ${DB.notify[k] ? 'checked' : ''}><i></i></span></label>`;
  card.innerHTML = row('h2', T('За 2 часа до смены', '2 godziny przed zmianą'), T('чтобы спокойно собраться', 'żeby spokojnie się przygotować')) +
    row('h1', T('За час до смены', 'Godzinę przed zmianą'), T('пора выходить к автобусу', 'czas wychodzić na autobus')) +
    row('peaks', T('После смены', 'Po zmianie'), T('напомнить записать пики', 'przypomnieć o zapisaniu pików')) +
    row('pay', T('10-го числа', '10. dnia miesiąca'), T('кошелёк обновился, пора посчитать новый месяц', 'portfel się odświeżył, czas policzyć nowy miesiąc')) +
    `<button class="btn btn-ghost btn-wide" style="margin-top:6px" data-act="ics">${T('Добавить смены в календарь телефона', 'Dodaj zmiany do kalendarza w telefonie')}</button>`;
}

const BUS = [
  { t: 'А|A', s: 'Hoża, Jana z Czarnolasu', since: '27.10.2025', c: '#EF5B4C', shifts: [
    { n: 'Zmiana 1', go: ['04:40', [['Hoża 21', '04:43'], ['Jana z Czarnolasu 11', '04:46'], ['Pasterska 11', '04:48'], ['Łabędzia 32', '04:50'], ['Krasińskiego 11', '04:52'], ['Kołłątaja 22', '04:54'], ['Sczanieckiej 21', '04:54'], ['Wyszyńskiego 11', '05:00'], ['AUTODOC Kablowa 1', '05:40', 'work']]],
      back: ['14:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Sczanieckiej 22', 'Kołłątaja 21', 'Krasińskiego 12', 'Łabędzia 31', 'Pasterska 12', 'Jana z Czarnolasu 12', 'Hoża 22']] },
    { n: 'Zmiana 2', go: ['12:40', [['Hoża 21', '12:40'], ['Jana z Czarnolasu 11', '12:43'], ['Pasterska 11', '12:46'], ['Łabędzia 32', '12:48'], ['Krasińskiego 11', '12:51'], ['Kołłątaja 22', '12:55'], ['Sczanieckiej 21', '12:55'], ['Wyszyńskiego 11', '13:03'], ['AUTODOC Kablowa 1', '13:40', 'work']]],
      back: ['22:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Sczanieckiej 22', 'Kołłątaja 21', 'Krasińskiego 12', 'Łabędzia 31', 'Pasterska 12', 'Jana z Czarnolasu 12', 'Hoża 22']] },
    { n: 'Zmiana 3, DARK', dark: 1, go: ['20:50', [['Hoża 21', '20:50'], ['Jana z Czarnolasu 11', '20:53'], ['Pasterska 11', '20:56'], ['Łabędzia 32', '20:58'], ['Krasińskiego 11', '21:00'], ['Kołłątaja 22', '21:02'], ['Sczanieckiej 21', '21:05'], ['Wyszyńskiego 11', '21:10'], ['Basen Górniczy (przy drodze głównej)', '21:17'], ['AUTODOC Kablowa 1', '21:40', 'work']]],
      back: ['06:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Basen Górniczy (przy drodze głównej)', '*Wyszyńskiego 22', 'Sczanieckiej 22', 'Kołłątaja 21', 'Krasińskiego 12', 'Łabędzia 31', 'Pasterska 12', 'Jana z Czarnolasu 12', 'Hoża 22']] }] },
  { t: 'Б|B', s: 'Kleeberga, Osiedle Kaliny', since: '02.09.2024', c: '#F2C230', shifts: [
    { n: 'Zmiana 1', go: ['04:40', [['Kleeberga 11', '04:45'], ['Osiedle Kaliny 11', '04:47'], ['Osiedle Przyjaźni 11', '04:51'], ['Ku Słońcu 11', '05:00'], ['Plac Kościuszki 33', '05:05'], ['Wyszyńskiego 11', '05:05'], ['AUTODOC Kablowa 1', '05:40', 'work']]],
      back: ['14:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Plac Kościuszki', 'Ku Słońcu', 'Osiedle Przyjaźni', 'Osiedle Kaliny', 'Kleeberga']] },
    { n: 'Zmiana 2', go: ['12:35', [['Kleeberga 11', '12:35'], ['Osiedle Kaliny 11', '12:40'], ['Osiedle Przyjaźni 11', '12:42'], ['Ku Słońcu 11', '12:46'], ['Plac Kościuszki 33', '12:55'], ['Wyszyńskiego 11', '13:00'], ['AUTODOC Kablowa 1', '13:40', 'work']]],
      back: ['22:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Plac Kościuszki', 'Ku Słońcu', 'Osiedle Przyjaźni', 'Osiedle Kaliny', 'Kleeberga']] },
    { n: 'Zmiana 3, DARK', dark: 1, go: ['20:45', [['Kleeberga 11', '20:45'], ['Osiedle Kaliny 11', '20:48'], ['Osiedle Przyjaźni 11', '20:50'], ['Ku Słońcu 11', '20:54'], ['Reda 21', '20:59'], ['Mieszka I 12', '21:01', 'hi'], ['Plac Kościuszki 33', '21:05'], ['Wyszyńskiego 11', '21:10'], ['AUTODOC Kablowa 1', '21:40', 'work']]],
      back: ['06:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Wyszyńskiego 16', 'Plac Kościuszki 35', '*Mieszka I', 'Reda 11', 'Ku Słońcu 31', 'Osiedle Przyjaźni 12', 'Derdowskiego 21', 'Kleeberga 12']] }] },
  { t: 'В|C', s: 'Centrum, Wyszyńskiego', since: '02.09.2024', c: '#4C8DF6', shifts: [
    { n: 'Zmiana 1', go: ['05:15', [['Wyszyńskiego 11', '05:15'], ['Basen Górniczy (przy drodze głównej)', '05:20'], ['Plac Słowiański 12', '05:26'], ['AUTODOC Kablowa 1', '05:40', 'work']]],
      back: ['14:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Basen Górniczy (przy drodze głównej)', 'Wyszyńskiego 16']] },
    { n: 'Zmiana 2', go: ['13:03', [['Wyszyńskiego 11', '13:03'], ['Basen Górniczy (przy drodze głównej)', '13:08'], ['Plac Słowiański 12', '13:15'], ['AUTODOC Kablowa 1', '13:40', 'work']]],
      back: ['22:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Basen Górniczy (przy drodze głównej)', 'Wyszyńskiego 16']] },
    { n: 'Zmiana 3, DARK', dark: 1, go: ['21:20', [['Wyszyńskiego 11', '21:20'], ['Basen Górniczy (przy drodze głównej)', '21:25'], ['Plac Słowiański 12', '21:33'], ['AUTODOC Kablowa 1', '21:40', 'work']]],
      back: ['06:20', ['AUTODOC Kablowa 1', 'Plac Słowiański 11', 'Basen Górniczy (przy drodze głównej)', 'Wyszyńskiego 16']] }] },
];
function renderBus() {
  const open = STATE.bus;
  $('sched-bus').innerHTML = BUS.map((r, i) => `<div class="card" style="margin-bottom:8px">
    <button class="bus-b" data-act="bus" data-i="${i}" aria-expanded="${open === i}"><span class="bus-c" style="background:${r.c}"></span>
      <span style="flex:1"><b style="font:700 19px var(--f-num)">${T('Маршрут', 'Trasa')} ${r.t.split('|')[LANG === 'pl' ? 1 : 0]}</b><br><small style="color:var(--sub)">${esc(r.s)}, ${T('с', 'od')} ${r.since}</small></span><span style="color:var(--sub);font-size:20px">${open === i ? '−' : '+'}</span></button>
    ${open === i ? r.shifts.filter(s => STATE.busAll || DB.team !== 'dark' || s.dark).map(s => `
      <div class="leg-h"><span>${s.dark ? '🌙 ' : ''}${esc(s.n)}, ${T('туда', 'tam')}</span><small>${T('выезд', 'odjazd')} ${s.go[0]}</small></div>
      <ul class="stops">${s.go[1].map(([n, t, k]) => `<li class="${k || ''}"><span>${esc(n)}</span>${t ? `<b>${t}</b>` : ''}</li>`).join('')}</ul>
      <div class="leg-h"><span>${T('Обратно', 'Powrót')}</span><small>${T('отъезд', 'odjazd')} ${s.back[0]}</small></div>
      <ul class="stops">${s.back[1].map((n, j) => `<li class="${j === 0 ? 'work' : n[0] === '*' ? 'hi' : ''}"><span>${esc(n.replace(/^\*/, ''))}</span></li>`).join('')}</ul>`).join('')
      + (DB.team === 'dark' && !STATE.busAll ? `<button class="link" style="margin-top:10px" data-act="bus-all">${T('Показать дневные смены', 'Pokaż zmiany dzienne')}</button>` : '') : ''}
  </div>`).join('');
}

// ═════════════════════ КОШЕЛЁК ═════════════════════
// Расчёт за месяц W виден до 10-го следующего месяца. Потом уходит в историю.
function walletRollover(now = new Date()) {
  const W = C.walletMonth(now), cur = DB.wallet.cur;
  if (cur && cur.month < W) {
    const r = C.salary(salaryInput(cur.inp));
    const v = C.variableOf(r, cur.inp);              // пригодится для отпускных следующих месяцев
    const ex = DB.wallet.hist.find(h => h.month === cur.month);
    if (ex && ex.slip) ex.calc = ex.calc || { netto: r.netto, brutto: r.brutto, bonus: r.parts.bonus };   // odcinek уже в истории — он главнее
    else DB.wallet.hist.unshift({ month: cur.month, netto: r.netto, brutto: r.brutto, bonus: r.parts.bonus, savedAt: cur.savedAt, var: v.var, hours: v.hours });
    DB.wallet.hist = DB.wallet.hist.slice(0, 36);
    DB.wallet.cur = null; DB.wallet.draft = null;
    toastLater(T(`Кошелёк обновлён: ${MONTHS[+cur.month.slice(5) - 1]} ушёл в историю, считаем ${MONTHS[+W.slice(5) - 1]}`, `Portfel odświeżony: ${MONTHS[+cur.month.slice(5) - 1]} trafił do historii, liczymy ${MONTHS[+W.slice(5) - 1]}`));
  }
  if (DB.wallet.draft && DB.wallet.draft.month !== W) DB.wallet.draft = null;
}

// Премия за месяц W: текущий месяц — из живых записей, прошлый — из архива.
function bonusFor(mk) {
  const live = DB.entries.some(e => e.shiftDate.slice(0, 7) === mk);
  if (live) return C.monthBonus(DB.entries, mk);
  return DB.archive[mk] ? DB.archive[mk].bonus : 0;
}

function autoHours(mk) {
  const p = plan(mk); let hours = 0, night = 0, shifts = 0, urlop = 0;
  const marked = Object.keys(DB.urlop[mk] || {});
  const absences = Object.keys(DB.absent[mk] || {}).length;
  if (p) for (const [d, span] of Object.entries(p.days)) {
    if (!span) continue;
    const len = C.minutesBetween(span.from, span.to) / 60;
    if (DB.absent[mk]?.[d]) continue;                     // пропуск — смена не оплачивается
    if (DB.urlop[mk]?.[d]) { urlop += len; continue; }   // отпуск в день смены — столько часов, сколько длится смена
    shifts++; hours += len; night += C.nightMinutes(span.from, span.to) / 60;
  }
  else urlop = marked.length * 8;                         // графика нет — считаем по 8 ч
  const ov = DB.ovt.filter(o => o.date.slice(0, 7) === mk);
  return { shifts, hours, night, urlop, absences, has: !!p,
    o50: ov.filter(o => o.pct === 50).reduce((s, o) => s + o.hours, 0),
    o100: ov.filter(o => o.pct === 100).reduce((s, o) => s + o.hours, 0),
    oN: ov.filter(o => o.night).reduce((s, o) => s + o.hours, 0) };
}

function currentRate() { const p = DB.profile; return p.rateMode === 'own' ? p.rate : Number(p.rateMode); }
function youngFor(mk) { const p = DB.profile; if (!p.birthOk) return { status: 'unknown' }; return C.youngStatus(p.birth, mk); }

// Переменная часть за прошедший месяц: из сохранённого расчёта, а если его нет —
// оценка по графику, ночным часам, сверхурочным из календаря и премии из архива.
function monthVariable(mk) {
  const h = DB.wallet.hist.find(x => x.month === mk && x.hours > 0);
  if (h) return { var: h.var, hours: h.hours, src: 'calc' };
  const a = autoHours(mk);
  if (!a.has || !a.hours) return null;
  const inp = { month: mk, hours: a.hours, nightHours: a.night, ovt50: a.o50, ovt100: a.o100, ovtNight: a.oN, absences: a.absences };
  const r = C.salary({ ...inp, rate: currentRate(), bonus: bonusFor(mk), indirect: indAmount(mk), cross: ctAmount(mk), dark: darkFor(), nightBasis: DB.profile.nightBasis });
  return { ...C.variableOf(r, inp), src: 'est' };
}
// Средняя доплата к часу отпуска: 3 месяца по дате выплаты (работа W-4…W-2).
function urlopAuto(W) {
  const ms = C.urlopWindow(W);
  const rows = ms.map(m => ({ m, v: monthVariable(m) })).filter(x => x.v);
  const avg = C.urlopAverage(rows.map(x => x.v));
  return { ...avg, from: rows[0]?.m, to: rows[rows.length - 1]?.m, est: rows.some(x => x.v.src === 'est') };
}

// Dodatek DARK — только у ночной бригады.
const darkFor = () => DB.team === 'dark' ? DB.profile.dark : 0;
// Брутто с начала года до месяца W — для лимита ulga dla młodych. Из прошлых выплат кошелька.
const ytdAuto = W => r2s(DB.wallet.hist.filter(h => h.month.slice(0, 4) === W.slice(0, 4) && h.month < W).reduce((s, h) => s + h.brutto, 0));
const r2s = n => Math.round(n * 100) / 100;

function salaryInput(inp) {
  const p = DB.profile, ys = youngFor(inp.month);
  return { ...inp, urlopVar: inp.urlopVar ?? urlopAuto(inp.month).perHour,
    rate: currentRate(), bonus: bonusFor(inp.month), indirect: indAmount(inp.month), cross: ctAmount(inp.month), extra: p.extra, dark: darkFor(), ekw: p.ekw, deduct: p.deduct,
    ytd: inp.ytd ?? ytdAuto(inp.month),
    absences: inp.absences ?? autoHours(inp.month).absences,
    young: ys.status === 'yes' || ys.status === 'partial', kup: p.kup, pit2: p.pit2, ppk: p.ppk, nightBasis: p.nightBasis };
}

function autoInp(W) {
  const a = autoHours(W), r1 = x => Math.round(x * 10) / 10;
  return { month: W, hours: r1(a.hours), nightHours: r1(a.night), urlopHours: r1(a.urlop), ovt50: r1(a.o50), ovt100: r1(a.o100), ovtNight: r1(a.oN),
    urlopVar: urlopAuto(W).perHour, absences: a.absences };
}
// Что показываем: несохранённые правки → сохранённый расчёт → часы из графика.
function walletView(now = new Date()) {
  const W = C.walletMonth(now), saved = !!(DB.wallet.cur && DB.wallet.cur.month === W);
  const draft = DB.wallet.draft && DB.wallet.draft.month === W ? DB.wallet.draft : null;
  const inp = draft || (saved ? DB.wallet.cur.inp : autoInp(W));
  return { W, saved, dirty: saved && !!draft, inp, res: C.salary(salaryInput(inp)) };
}

function renderWallet(fresh = true) {
  walletRollover();
  const v = walletView(), until = C.walletUntil(v.W), left = C.daysLeft(until);
  const prevBonus = DB.wallet.lastBonus;
  const bonusChanged = fresh && prevBonus !== undefined && Math.abs(prevBonus - v.res.parts.bonus) > .004;
  DB.wallet.lastBonus = v.res.parts.bonus;
  renderSlip(v, until, left, bonusChanged);
  renderWalletForm(v);
  renderBreakdown(v.res);
  const histHtml = DB.wallet.hist.length ? DB.wallet.hist.map(h => { const lv = h.slip ? slipLevel(h.month) : null; return `<${h.slip ? 'button data-act="slip-view" data-m="' + h.month + '"' : 'div'} class="whist"><div><b>${mLabel(h.month)}${lv ? ` <span class="oc-chip ${lv}">odcinek ${LV[lv].ic}</span>` : ''}</b><small>${T('брутто', 'brutto')} ${money(h.brutto)} zł, ${T('премия', 'premia')} ${money(h.bonus)} zł${h.calc ? `, ${T('трекер насчитал', 'tracker policzył')} ${money(h.calc.netto)}` : ''}</small>${lv ? slipShort(h.month) : ''}</div><div class="v">${money(h.netto)}<small>${T('zł на руки', 'zł na rękę')}</small></div></${h.slip ? 'button' : 'div'}>`; }).join('')
    : `<div class="empty">${T('Здесь появятся прошлые месяцы. Расчёт переходит сюда 10-го числа.', 'Tu pojawią się poprzednie miesiące. Wyliczenie trafia tutaj 10. dnia miesiąca.')}</div>`;
  $('wallet-histw').innerHTML = acc('hist', 0, T('Прошлые выплаты', 'Poprzednie wypłaty'), accSums(v).hist, `<div id="wallet-hist" class="list">${histHtml}</div>`, 'acc-plain');
  if (bonusChanged) toast(`${T('Премия обновлена', 'Premia zaktualizowana')}: ${money(v.res.parts.bonus)} zł`);
}

function renderSlip(v, until, left, flash) {
  const [, um, ud] = until.split('-');
  $('slip').innerHTML = `
    <div class="slip-top"><span>Wypłata ${T('за', 'za')} ${MONTHS[+v.W.slice(5) - 1]} ${v.W.slice(0, 4)}</span><span class="slip-due">${T('до', 'do')} ${ud}.${um}, ${left} ${P(left, 'день|дня|дней', 'dzień|dni|dni')}</span></div>
    <div class="slip-num"><span class="num" id="slip-netto" data-v="${STATE.slipV || 0}">0</span><small>zł</small></div>
    <div class="slip-sub">${v.dirty ? T('есть несохранённые правки, нажми «Обновить расчёт»', 'są niezapisane zmiany, naciśnij «Zaktualizuj wyliczenie»') : v.saved ? `${T('на руки, расчёт сохранён', 'na rękę, wyliczenie zapisane')} ${esc(fmtD((DB.wallet.cur.savedAt || '').slice(0, 10)))}` : T('черновик: проверь часы и нажми «Сохранить расчёт»', 'szkic: sprawdź godziny i naciśnij «Zapisz wyliczenie»')}</div>
    <div class="slip-bonus${flash ? ' fresh' : ''}"><span>${T('Премия, брутто', 'Premia, brutto')}<br><small style="opacity:.75">${premHow(v.res.bonusBase, v.res.indirect, v.res.cross, v.res.premiumFactor)} — ${absText(v.res.premiumFactor, salaryInput(v.inp).absences)}</small></span><b>${money(v.res.parts.bonus)} zł</b></div>`;
  countUp($('slip-netto'), v.res.netto); STATE.slipV = v.res.netto;
}

const fx = f => f.toFixed(2).replace('.', ',');           // множитель премии: 1,25 / 0,80 / 0
const absText = (f, n) => n ? `${n} ${P(n, 'пропуск|пропуска|пропусков', 'nieobecność|nieobecności|nieobecności')}${f ? '' : T(', премии нет', ', bez premii')}` : T('без пропусков +25%', 'bez nieobecności +25%');

// ── раскрывающиеся разделы кошелька ──
// Все разделы свёрнуты; в заголовке — суть одной строкой и стрелка (вниз —
// свёрнут, вверх — открыт). Что открыто, помним между запусками.
// Масштаб содержимого вкладок и нижних окон: расположение то же, помещается
// больше данных. По умолчанию 90%; шапка и меню снизу не масштабируются.
const ZOOMS = [0.8, 0.9, 1, 1.1];
const applyZoom = () => document.documentElement.style.setProperty('--ui-zoom', String(DB.ui.zoom || 0.9));
const ACC_KEYS = ['age', 'rate', 'hours', 'ovt', 'tax', 'break', 'hist'];
const accOpen = k => DB.ui.open.includes(k);
function acc(k, num, title, sub, body, cls = 'wstep') {
  const on = accOpen(k);
  return `<div class="card ${cls} acc${on ? ' open' : ''}" data-acc="${k}">
    <button class="wstep-h acc-h" data-act="acc" data-k="${k}" aria-expanded="${on}">${num ? `<i>${num}</i>` : ''}<b>${title}</b><small id="acc-s-${k}">${sub}</small><span class="chev" aria-hidden="true"></span></button>
    <div class="acc-b"><div class="acc-in">${body}</div></div></div>`;
}
function accSums(v, r = v.res) {
  const p = DB.profile, ys = youngFor(v.W), i = v.inp, zh = T('ч', 'h');
  return {
    age: !p.birthOk ? T('не подтверждён', 'niepotwierdzony') : `${ys.age} ${T('лет', 'lat')}${ys.status === 'yes' ? ' · PIT 0%' : ''}`,
    rate: `${money(currentRate())} ${T('zł/ч', 'zł/h')}`,
    hours: `${h1(i.hours)} ${zh} · ${T('ночь', 'noc')} ${h1(i.nightHours)}${+i.urlopHours ? ` · urlop ${h1(i.urlopHours)}` : ''}`,
    ovt: +i.ovt50 + +i.ovt100 ? `${h1(+i.ovt50 + +i.ovt100)} ${zh}` : T('нет', 'brak'),
    tax: `KUP ${p.kup === 'commute' ? 300 : 250}${p.pit2 ? ' · PIT-2' : ''}${p.ppk ? ' · PPK' : ''}`,
    break: `${T('брутто', 'brutto')} ${money(r.brutto)}`,
    hist: DB.wallet.hist.length ? `${DB.wallet.hist.length} ${P(DB.wallet.hist.length, 'месяц|месяца|месяцев', 'miesiąc|miesiące|miesięcy')}` : T('пока пусто', 'na razie pusto'),
  };
}
function accSumsLive(v, r) { const s = accSums(v, r); for (const [k, t] of Object.entries(s)) { const el = $('acc-s-' + k); if (el) el.textContent = t; } }

function renderWalletForm(v) {
  const p = DB.profile, ys = youngFor(v.W), a = autoHours(v.W), i = v.inp;
  const ageLine = !p.birthOk ? `<div class="age-ok n">${T('Пока возраст не подтверждён, PIT считается как для 26+.', 'Dopóki wiek nie jest potwierdzony, PIT liczy się jak dla 26+.')}</div>`
    : ys.status === 'yes' ? `<div class="age-ok y"><b>${ys.age}</b> ${T('лет', 'lat')}: ulga dla młodych, PIT 0% ${T('до лимита', 'do limitu')} ${int(C.TAX.YOUNG_LIMIT)} ${T('zł в год', 'zł rocznie')}.</div>`
    : ys.status === 'partial' ? `<div class="age-ok p">${T(`В этом месяце тебе исполняется 26 (${fmtD(ys.b26)}). Ulga действует на выплаты до дня рождения — итог в pasku может отличаться.`, `W tym miesiącu kończysz 26 lat (${fmtD(ys.b26)}). Ulga obejmuje wypłaty do dnia urodzin — kwota w pasku może się różnić.`)}</div>`
    : `<div class="age-ok n"><b>${ys.age}</b> ${T('лет', 'lat')}: PIT 12%, kwota zmniejszająca ${p.pit2 ? '300 zł' : T('не применяется', 'nie jest stosowana')}.</div>`;
  const rateChip = (m, t) => `<button class="chip${p.rateMode === m ? ' on' : ''}" data-act="rate" data-v="${m}">${t}</button>`;
  const sm = accSums(v);
  $('wallet-form').innerHTML = `
    ${acc('age', 1, T('Возраст', 'Wiek'), sm.age, `
      <label class="field"><span>${T('Дата рождения', 'Data urodzenia')}</span><input class="in" type="date" id="w-birth" value="${p.birth}" max="${C.iso(new Date())}" data-in="birth"></label>
      <label class="check" style="margin:12px 0 0"><input type="checkbox" id="w-birth-ok" data-act="birth-ok" ${p.birthOk ? 'checked' : ''} ${p.birth ? '' : 'disabled'}><span>${T('Подтверждаю, что дата рождения верна', 'Potwierdzam, że data urodzenia jest poprawna')}</span></label>
      ${ageLine}${ys.status === 'yes' || ys.status === 'partial' ? ytdBlock(v) : ''}`)}

    ${acc('rate', 2, T('Ставка в час', 'Stawka za godzinę'), sm.rate, `
      <div class="chips">${rateChip('33.00', '33,00 AutoDoc')}${rateChip('31.40', T('31,40 мин.', '31,40 min.'))}${rateChip('35.00', '35,00')}${rateChip('own', T('Своя', 'Własna'))}</div>
      ${p.rateMode === 'own' ? `<label class="field" style="margin-top:10px"><span>${T('Своя ставка, zł/ч', 'Własna stawka, zł/h')}</span><input class="in" type="number" inputmode="decimal" step="0.01" min="0" max="500" id="w-rate" value="${p.rate}" data-in="w"></label>` : ''}`)}

    ${acc('hours', 3, `${T('Часы за', 'Godziny za')} ${MONTHS[+v.W.slice(5) - 1]}`, sm.hours, `
      ${a.has ? `<div class="auto"><span>${T('По графику', 'Według grafiku')} ${esc(teamMeta(DB.team).label)} ${DB.group}: ${a.shifts} ${P(a.shifts, 'смена|смены|смен', 'zmiana|zmiany|zmian')}, ${h1(a.hours)} ${T('ч, ночных', 'h, nocnych')} ${h1(a.night)}</span><button class="link" data-act="w-auto">${T('Подставить', 'Wstaw')}</button></div>` : ''}
      <div class="grid3">
        <label class="field"><span>${T('Отработано', 'Przepracowano')}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0" id="w-hours" value="${i.hours}" data-in="w"></label>
        <label class="field"><span>${T('Из них ночью', 'W tym w nocy')}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0" id="w-night" value="${i.nightHours}" data-in="w"></label>
        <label class="field"><span>${T('Отпуск, ч', 'Urlop, h')}</span><input class="in" type="number" inputmode="decimal" step="1" min="0" id="w-urlop" value="${i.urlopHours}" data-in="w"></label>
      </div>
      ${urlopBlock(v.W, i)}${absBlock(v)}`)}

    ${acc('ovt', 4, T('Сверхурочные', 'Nadgodziny'), sm.ovt, `
      <p class="hint" style="margin:0 0 8px">${T('В календаре отмечено', 'W kalendarzu zaznaczono')}: ${h1(a.o50 + a.o100)} ${T('ч', 'h')}</p>
      <div class="grid3">
        <label class="field"><span>+50%, ${T('ч', 'h')}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0" id="w-o50" value="${i.ovt50}" data-in="w"></label>
        <label class="field"><span>+100%, ${T('ч', 'h')}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0" id="w-o100" value="${i.ovt100}" data-in="w"></label>
        <label class="field"><span>${T('Из них ночью', 'W tym w nocy')}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0" id="w-on" value="${i.ovtNight}" data-in="w"></label>
      </div>`)}

    ${acc('tax', 5, T('Налоги и доплаты', 'Podatki i dodatki'), sm.tax, `
      <div class="field"><span>Koszty uzyskania przychodu</span><div class="chips"><button class="chip${p.kup === 'local' ? ' on' : ''}" data-act="kup" data-v="local">${T('250 zł, живу в Щецине', '250 zł, mieszkam w Szczecinie')}</button><button class="chip${p.kup === 'commute' ? ' on' : ''}" data-act="kup" data-v="commute">${T('300 zł, езжу из другого города', '300 zł, dojeżdżam z innego miasta')}</button></div></div>
      <div class="field" style="margin-top:10px"><span>${T('Ночная доплата 20%', 'Dodatek nocny 20%')}</span><div class="chips"><button class="chip${p.nightBasis === 'min' ? ' on' : ''}" data-act="nb" data-v="min">${T('от минималки', 'od minimalnej')}, ${money(C.salary({ month: v.W, rate: 0 }).minHourly)} ${T('zł/ч', 'zł/h')}</button><button class="chip${p.nightBasis === 'own' ? ' on' : ''}" data-act="nb" data-v="own">${T('от моей ставки', 'od mojej stawki')}</button></div></div>
      <label class="switch" style="margin-top:8px"><span><b>${T('PIT-2 подан', 'PIT-2 złożony')}</b><small>${T('минус 300 zł налога каждый месяц', 'minus 300 zł podatku co miesiąc')}</small></span><span class="tg"><input type="checkbox" data-act="pit2" ${p.pit2 ? 'checked' : ''}><i></i></span></label>
      <label class="switch"><span><b>${T('Участвую в PPK', 'Uczestniczę w PPK')}</b><small>${T('2% с меня, 1,5% от работодателя', '2% ode mnie, 1,5% od pracodawcy')}</small></span><span class="tg"><input type="checkbox" data-act="ppk" ${p.ppk ? 'checked' : ''}><i></i></span></label>
      ${DB.team === 'dark' ? `<label class="field" style="margin-top:6px"><span>Dodatek DARK, zł</span><input class="in" type="number" inputmode="decimal" step="1" min="0" id="w-dark" value="${p.dark}" data-in="w"></label>
      <p class="hint" style="margin-top:6px">${T('300 zł, если отработаны все смены по графику; отпуск не мешает. При пропусках доплату могут уменьшить.', '300 zł, jeśli przepracowane są wszystkie zmiany z grafiku; urlop nie przeszkadza. Przy nieobecnościach dodatek mogą zmniejszyć.')}</p>` : ''}
      <div class="grid2" style="margin-top:10px">
        <label class="field"><span>${T('Эквивалент за одежду и стирку', 'Ekwiwalent za odzież i pranie')}</span><input class="in" type="number" inputmode="decimal" step="0.01" min="0" id="w-ekw" value="${p.ekw}" data-in="w"></label>
        <label class="field"><span>${T('Удержания (benefit и т.п.)', 'Potrącenia (benefit itp.)')}</span><input class="in" type="number" inputmode="decimal" step="0.01" min="0" id="w-ded" value="${p.deduct || ''}" placeholder="0" data-in="w"></label>
      </div>
      <p class="hint" style="margin-top:6px">${T('Эквивалент (12,00 + 10,95 zł) идёт без налога прямо в «на руки». Удержания — например, карта Multisport, если она есть в pasku.', 'Ekwiwalent (12,00 + 10,95 zł) idzie bez podatku prosto do kwoty «na rękę». Potrącenia — np. karta Multisport, jeśli jest w pasku.')}</p>
      <label class="field" style="margin-top:10px"><span>${T('Другие доплаты брутто, zł', 'Inne dodatki brutto, zł')}</span><input class="in" type="number" inputmode="decimal" step="0.01" min="0" id="w-extra" value="${p.extra || ''}" placeholder="0" data-in="w"></label>`)}
    <div class="save-row"><button class="btn btn-acc" data-act="w-save">${v.saved ? T('Обновить расчёт', 'Zaktualizuj wyliczenie') : T('Сохранить расчёт', 'Zapisz wyliczenie')}</button><button class="btn btn-ghost" data-act="w-reset" aria-label="${T('Сбросить к графику', 'Przywróć z grafiku')}">${T('Сбросить', 'Resetuj')}</button></div>`;
}

// Пропуски и множитель премии за обецность.
function absBlock(v) {
  const auto = autoHours(v.W).absences, n = v.inp.absences ?? auto, f = C.premiumFactor(n);
  const chip = (k, t) => `<button class="chip${Math.min(n, 2) === k ? ' on' : ''}" data-act="w-abs" data-v="${k}">${t}</button>`;
  return `<div class="urlop-box">
    <div class="field"><span>${T('Пропуски в', 'Nieobecności w')} ${MONTHS_IN[+v.W.slice(5) - 1]}</span>
      <div class="chips">${chip(0, '0 · ×1,25')}${chip(1, '1 · ×0,80')}${chip(2, '2+ · 0')}</div></div>
    <p>${T('Без пропусков премия ×1,25, с одним пропуском ×0,80, с двумя и больше премии нет.', 'Bez nieobecności premia ×1,25, z jedną ×0,80, z dwiema i więcej premii brak.')} ${auto ? T(`В календаре отмечено ${auto}.`, `W kalendarzu zaznaczono ${auto}.`) : T('Отмечай пропуски в календаре — посчитается само.', 'Zaznaczaj nieobecności w kalendarzu — policzy się samo.')}${n !== auto ? ` <button class="link" data-act="w-abs-auto">${T('Взять из календаря', 'Weź z kalendarza')} (${auto})</button>` : ''} ${T('Сейчас премия', 'Teraz premia')} ×${fx(f)}.</p>
  </div>`;
}

// Отпускные: ставка + средняя доплата за час. Показываем, откуда взялось число.
function urlopBlock(W, i) {
  const ua = urlopAuto(W), uv = i.urlopVar ?? ua.perHour;
  const span = ua.months ? (ua.from === ua.to ? MONTHS[+ua.from.slice(5) - 1] : `${MONTHS[+ua.from.slice(5) - 1]}–${MONTHS[+ua.to.slice(5) - 1]}`) : '';
  const note = ua.months
    ? T(`Среднее за ${span} (3 месяца по дате выплаты): премия, сверхурочные, ночные${DB.team === 'dark' ? ' и Dodatek DARK' : ''} делятся на отработанные часы — ${money(ua.perHour)} zł/ч${ua.est ? ', оценка по графику и архиву' : ''}.`,
        `Średnia za ${span} (3 miesiące według daty wypłaty): premia, nadgodziny, nocne${DB.team === 'dark' ? ' i Dodatek DARK' : ''} dzielone przez przepracowane godziny — ${money(ua.perHour)} zł/h${ua.est ? ', szacunek z grafiku i archiwum' : ''}.`)
    : T('Нет данных за прошлые месяцы. Впиши среднюю доплату из pasku или оставь 0.', 'Brak danych z poprzednich miesięcy. Wpisz średni dodatek z paska albo zostaw 0.');
  const differs = ua.months && Math.abs(uv - ua.perHour) > 0.004;
  return `<div class="urlop-box">
    <label class="field"><span>${T('Доплата к часу отпуска, zł/ч', 'Dodatek do godziny urlopu, zł/h')}</span><input class="in" type="number" inputmode="decimal" step="0.01" min="0" max="200" id="w-uvar" value="${uv}" data-in="w"></label>
    <p>${note} ${T('Час отпуска = ставка + доплата.', 'Godzina urlopu = stawka + dodatek.')}${differs ? ` <button class="link" data-act="w-uvar-auto">${T('Вернуть', 'Przywróć')} ${money(ua.perHour)}</button>` : ''}</p>
  </div>`;
}

// Лимит ulga dla młodych: сколько дохода с начала года уже набрано.
function ytdBlock(v) {
  const ytd = v.inp.ytd ?? ytdAuto(v.W), left = Math.max(0, C.TAX.YOUNG_LIMIT - ytd);
  return `<label class="field" style="margin-top:12px"><span>${T('Брутто с января до', 'Brutto od stycznia do')} ${MONTHS_GEN[+v.W.slice(5) - 1]}, zł</span>
    <input class="in" type="number" inputmode="decimal" step="0.01" min="0" id="w-ytd" value="${ytd}" data-in="w"></label>
    <p class="hint" style="margin-top:6px">${left > 0 ? T(`Без PIT осталось ${money(left)} zł из ${int(C.TAX.YOUNG_LIMIT)}.`, `Bez PIT zostało ${money(left)} zł z ${int(C.TAX.YOUNG_LIMIT)}.`) : T('Лимит ulga исчерпан — PIT удерживается.', 'Limit ulgi wyczerpany — PIT jest potrącany.')} ${T('Сумма берётся из прошлых выплат кошелька, впиши точную из последнего pasku.', 'Kwota pochodzi z poprzednich wypłat w portfelu, wpisz dokładną z ostatniego paska.')}</p>`;
}

function renderBreakdown(r) {
  const row = (k, v, cls = '', sub = '') => v || cls ? `<tr class="${cls}"><td>${k}${sub ? `<small>${sub}</small>` : ''}</td><td>${cls === 'minus' ? '−' : ''}${money(v)}</td></tr>` : '';
  const zh = T('zł/ч', 'zł/h');
  $('wallet-break').innerHTML = acc('break', 0, T('Из чего складывается', 'Z czego się składa'), `${T('брутто', 'brutto')} ${money(r.brutto)}`, `<table class="tbl">
    ${row(T('Основные часы', 'Godziny podstawowe'), r.parts.base, '', `${money(r.rate)} ${zh}`)}${row(T('Отпуск (urlop)', 'Urlop'), r.parts.urlop, '', r.urlopVar ? `${money(r.rate)} + ${money(r.urlopVar)} ${T('средних доплат', 'średnich dodatków')} = ${money(r.urlopRate)} ${zh}` : `${money(r.rate)} ${zh}`)}
    ${row(T('Ночная доплата', 'Dodatek nocny'), r.parts.night, '', `${money(r.nightRate)} ${T('zł за ночной час', 'zł za godzinę nocną')}`)}${row(T('Сверхурочные +50%', 'Nadgodziny +50%'), r.parts.ovt50)}${row(T('Сверхурочные +100%', 'Nadgodziny +100%'), r.parts.ovt100)}
    ${r.parts.bonus ? row(T('Премия (zadaniowa)', 'Premia zadaniowa'), r.parts.bonus, '', `${premHow(r.bonusBase, r.indirect, r.cross, r.premiumFactor)} ${T('за обецность', 'za obecność')}`) : ''}${row('Dodatek DARK', r.parts.dark)}${row(T('Другие доплаты', 'Inne dodatki'), r.parts.extra)}
    <tr class="tot"><td>${T('Брутто', 'Brutto')}</td><td>${money(r.brutto)}</td></tr>
    ${row(T('ZUS: пенсионный, рентовый, больничный', 'ZUS: emerytalne, rentowe, chorobowe'), r.zus, 'minus', T('13,71% от брутто', '13,71% od brutto'))}
    ${row('Składka zdrowotna', r.health, 'minus', T('9% от брутто без ZUS', '9% od brutto bez ZUS'))}
    ${row('PIT', r.pit, 'minus', r.young && !r.pit ? 'ulga dla młodych' : `12% ${T('от', 'od')} ${int(r.pitBase)} zł${DB.profile.pit2 ? T(' минус 300', ' minus 300') : ''}${r.young ? T(', сверх лимита ulga', ', ponad limit ulgi') : ''}`)}
    ${r.ppkEmp ? row('PPK', r.ppkEmp, 'minus', '2%') : ''}
    ${r.ekw ? `<tr><td>${T('Эквивалент: одежда и стирка', 'Ekwiwalent: odzież i pranie')}<small>${T('без налога', 'bez podatku')}</small></td><td>+${money(r.ekw)}</td></tr>` : ''}
    ${r.deduct ? row(T('Удержания', 'Potrącenia'), r.deduct, 'minus', T('benefit и т.п.', 'benefit itp.')) : ''}
    <tr class="tot net"><td>${T('На руки', 'Na rękę')}</td><td>${money(r.netto)}</td></tr></table>
    <p class="hint">${T('Ориентир по ставкам 2026 года. Точная сумма — в pasku płacowym.', 'Orientacyjnie według stawek na 2026 rok. Dokładna kwota — w pasku płacowym.')}</p>`, 'acc-plain');
}

function readWalletInputs() {
  const n = id => { const el = $(id); return el ? Math.max(0, Number(String(el.value).replace(',', '.')) || 0) : 0; };
  const W = C.walletMonth();
  if ($('w-rate')) DB.profile.rate = Math.min(500, n('w-rate'));
  DB.profile.extra = Math.min(1e5, n('w-extra'));
  if ($('w-dark')) DB.profile.dark = Math.min(5000, n('w-dark'));
  if ($('w-ekw')) DB.profile.ekw = Math.min(1000, n('w-ekw'));
  if ($('w-ded')) DB.profile.deduct = Math.min(5000, n('w-ded'));
  const inp = { month: W, hours: n('w-hours'), nightHours: n('w-night'), urlopHours: n('w-urlop'), ovt50: n('w-o50'), ovt100: n('w-o100'), ovtNight: n('w-on') };
  if ($('w-uvar')) inp.urlopVar = Math.min(200, n('w-uvar'));
  if ($('w-ytd')) inp.ytd = Math.min(1e6, n('w-ytd'));
  DB.wallet.draft = inp;
  return inp;
}
function walletLive() {
  const inp = readWalletInputs(); save();
  const r = C.salary(salaryInput(inp));
  countUp($('slip-netto'), r.netto); STATE.slipV = r.netto;
  renderBreakdown(r);
  accSumsLive({ W: inp.month, inp }, r);
}

// ═════════════════════ INDIRECT ═════════════════════
// Премия Indirect (процессы поддержки: Doki, Migracja, Operator wózka…) не
// считается по пикам: человек вписывает сумму из pasku и часы на Indirect.
// Сумма и часы без имени уходят на сервер — из них складывается средняя
// ставка Indirect за час по складу.
const indirectFor = mk => DB.indirect.find(x => x.month === mk) || null;
const indAmount = mk => (indirectFor(mk) || {}).amount || 0;
// Cross Training — обучение на другой станции; платится как Indirect и так же
// входит в премию под множитель обецности. Хранится только на телефоне.
const crossFor = mk => DB.cross.find(x => x.month === mk) || null;
const ctAmount = mk => (crossFor(mk) || {}).amount || 0;
const addOnAmount = mk => indAmount(mk) + ctAmount(mk);
// «(пики 400 + Indirect 450 + Cross Training 150) × 1,25» — откуда премия
function premHow(base, ind, ct, pf) {
  const xs = [base ? `${T('пики', 'piki')} ${money(base)}` : '', ind ? `Indirect ${money(ind)}` : '', ct ? `Cross Training ${money(ct)}` : ''].filter(Boolean);
  if (!xs.length) return `${T('пики', 'piki')} 0 × ${fx(pf)}`;
  return `${xs.length > 1 ? `(${xs.join(' + ')})` : xs[0]} × ${fx(pf)}`;
}
const indRate = x => x && x.hours > 0 ? C.r2(x.amount / x.hours) : 0;
// Месяц по умолчанию: текущий, а до 10-го — прошлый (премию узнают из pasku).
const indMonthDefault = () => C.walletMonth();

async function loadIndStats(force) {
  if (!STATE.verified || STATE.indBusy || (!force && STATE.indStats && Date.now() - STATE.indAt < 600000)) return;
  STATE.indBusy = true;
  try {
    const j = await api('indirect_stats', {});
    if (j && j.months && typeof j.months === 'object') {
      STATE.indStats = j.months; STATE.indAt = Date.now();
      if ((STATE.stack[STATE.stack.length - 1] || STATE.tab) === 'home') renderIndirect();
    }
  } catch {} finally { STATE.indBusy = false; }
}
// Свежий месяц, где у склада есть данные: сначала выбранный, потом назад.
function indCommunity(mk) {
  const st = STATE.indStats || {};
  for (let i = 0; i < 4; i++) { const m = C.addMonths(mk, -i), x = st[m]; if (x && x.n > 0 && x.rate > 0) return { ...x, month: m }; }
  return null;
}

function renderIndirect() {
  const el = $('ind-bar'); if (!el) return;
  const mk = indMonthDefault(), mine = indirectFor(mk), ct = crossFor(mk), com = indCommunity(mk);
  const parts = [mine ? `Indirect ${money(mine.amount)}` : '', ct ? `Cross Training ${money(ct.amount)}` : ''].filter(Boolean);
  el.innerHTML = `<span class="ind-ic" aria-hidden="true">${mine || ct ? 'ID' : '＋'}</span>
    <span class="ind-b"><b>Indirect · Cross Training${parts.length ? ` · ${MONTHS[+mk.slice(5) - 1]}` : ''}</b><small>${parts.length ? `${parts.join(' · ')} zł` : T('добавь премию и часы на Indirect или Cross Training', 'dodaj premię i godziny na Indirect lub Cross Training')}</small></span>
    <span class="ind-r">${com ? `${money(com.rate)}<small>${T('zł/ч Indirect, склад', 'zł/h Indirect, magazyn')} · ${com.n}</small>` : `<small>${T('ставка склада<br>появится скоро', 'stawka magazynu<br>pojawi się wkrótce')}</small>`}</span>`;
  loadIndStats();
}

const IND_KIND = () => ({
  ind: { list: 'indirect', name: 'Indirect', hint: T('Процессы поддержки: Doki, Migracja, Odpady, Operator wózka, Problem Solver и др.', 'Procesy wsparcia: Doki, Migracja, Odpady, Operator wózka, Problem Solver itd.'), hrs: T('Часов на Indirect', 'Godzin na Indirect') },
  ct:  { list: 'cross', name: 'Cross Training', hint: T('Обучение на другой станции или процессе (Cross Training).', 'Szkolenie na innym stanowisku lub procesie (Cross Training).'), hrs: T('Часов на Cross Training', 'Godzin na Cross Training') },
});
const kindRec = (kind, mk) => kind === 'ct' ? crossFor(mk) : indirectFor(mk);
function indSheet(mk, kind = STATE.indKind || 'ind') {
  STATE.indMonth = mk; STATE.indKind = kind;
  const K = IND_KIND()[kind], cur = kindRec(kind, mk), com = kind === 'ind' ? indCommunity(mk) : null, opts = [C.addMonths(C.monthKey(new Date()), -1), C.monthKey(new Date())];
  sheet(`<h3>${T('Indirect и Cross Training', 'Indirect i Cross Training')}</h3>
    <div class="seg ind-seg" role="tablist">${['ind', 'ct'].map(k => `<button class="seg-b${k === kind ? ' on' : ''}" role="tab" aria-selected="${k === kind}" data-act="ind-kind" data-v="${k}">${IND_KIND()[k].name}${kindRec(k, mk) ? ' ✓' : ''}</button>`).join('')}</div>
    <p>${K.hint} ${T('Впиши сумму премии из pasku и часы. Премия сложится с пиками и вместе с ними умножится на обецность: без пропусков ×1,25, с одним ×0,80.', 'Wpisz kwotę premii z paska i godziny. Premia doda się do pików i razem z nimi pomnoży przez obecność: bez nieobecności ×1,25, z jedną ×0,80.')}</p>
    <div class="chips" style="margin:4px 0 12px">${opts.map(m => `<button class="chip${m === mk ? ' on' : ''}" data-act="ind-month" data-v="${m}">${cap(MONTHS[+m.slice(5) - 1])}${kindRec(kind, m) ? ' ✓' : ''}</button>`).join('')}</div>
    <div class="grid2">
      <label class="field"><span>${T('Премия, zł брутто', 'Premia, zł brutto')}</span><input class="in" type="number" inputmode="decimal" step="0.01" min="0" max="20000" id="ind-a" value="${cur ? cur.amount : ''}" placeholder="${kind === 'ct' ? '200' : '850'}" data-in="ind"></label>
      <label class="field"><span>${K.hrs}</span><input class="in" type="number" inputmode="decimal" step="0.5" min="0" max="400" id="ind-h" value="${cur ? cur.hours : ''}" placeholder="${kind === 'ct' ? '16' : '96'}" data-in="ind"></label>
    </div>
    <div class="ind-prev" id="ind-prev"></div>
    <p class="hint">${kind === 'ind' ? `${T('Сумма и часы без имени попадут в общую статистику — так считается средняя ставка Indirect за час по складу', 'Kwota i godziny bez imienia trafią do wspólnej statystyki — tak liczy się średnia stawka Indirect za godzinę na magazynie')}${com ? `: ${T('сейчас', 'teraz')} ${money(com.rate)} ${T('zł/ч у', 'zł/h u')} ${com.n} ${P(com.n, 'человека|человек|человек', 'osoby|osób|osób')} (${MONTHS[+com.month.slice(5) - 1]})` : ''}.` : T('Cross Training хранится только на этом телефоне.', 'Cross Training jest zapisany tylko w tym telefonie.')}</p>
    <div class="stack"><button class="btn btn-acc btn-wide" data-act="ind-save">${T('Сохранить', 'Zapisz')} ${K.name}</button>
    ${cur ? `<button class="btn btn-ghost btn-wide" data-act="ind-del">${T('Удалить за этот месяц', 'Usuń za ten miesiąc')}</button>` : `<button class="btn btn-ghost btn-wide" data-act="sheet-close">${T('Отмена', 'Anuluj')}</button>`}</div>`);
  indPreview();
}
function indPreview() {
  const box = $('ind-prev'); if (!box) return;
  const a = Number(String($('ind-a').value).replace(',', '.')) || 0, h = Number(String($('ind-h').value).replace(',', '.')) || 0;
  const com = STATE.indKind === 'ind' ? indCommunity(STATE.indMonth) : null;
  if (!(a > 0 && h > 0)) { box.innerHTML = ''; return; }
  const r = C.r2(a / h), d = com ? C.r2(r - com.rate) : 0, pf = C.premiumFactor(autoHours(STATE.indMonth).absences);
  box.innerHTML = `<div><span>${T('Твоя ставка', 'Twoja stawka')}</span><b>${money(r)} ${T('zł/ч', 'zł/h')}</b></div>${com ? `<div><span>${T('Склад в среднем', 'Średnia magazynu')}</span><b>${money(com.rate)} ${T('zł/ч', 'zł/h')}</b></div><div><span>${T('Разница', 'Różnica')}</span><b class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : '−'}${money(Math.abs(d))}</b></div>` : ''}<div><span>${T('В премию', 'Do premii')} × ${fx(pf)}</span><b>${money(a * pf)} zł</b></div>`;
}
function indSave(del) {
  const mk = STATE.indMonth, kind = STATE.indKind || 'ind', K = IND_KIND()[kind], num = id => Number(String($(id)?.value || '').replace(',', '.')) || 0;
  const amount = del ? 0 : Math.min(20000, Math.max(0, num('ind-a'))), hours = del ? 0 : Math.min(400, Math.max(0, num('ind-h')));
  if (!del && !(amount > 0 && hours > 0)) { haptic.err(); toast(T('Впиши сумму и часы', 'Wpisz kwotę i godziny')); return; }
  if (!del && amount / hours > 80) { haptic.err(); toast(T('Больше 80 zł за час — проверь сумму и часы', 'Ponad 80 zł za godzinę — sprawdź kwotę i godziny')); return; }
  let list = DB[K.list].filter(x => x.month !== mk);
  if (!del) list.push({ month: mk, amount: C.r2(amount), hours: Math.round(hours * 10) / 10, at: new Date().toISOString() });
  DB[K.list] = list.sort((a, b) => (a.month < b.month ? -1 : 1)).slice(-24);
  save(); haptic.ok(); closeSheet();
  if (kind === 'ind' && STATE.verified) api('indirect', { month: mk, amount: del ? 0 : amount, hours: del ? 0 : hours }).then(() => loadIndStats(true)).catch(() => {});
  pushRank(); renderHome();
  toast(del ? `${K.name}: ${T('за месяц удалено', 'za miesiąc usunięto')}` : `${K.name}: ${money(amount)} zł, ${money(C.r2(amount / hours))} ${T('zł/ч — добавлено в премию', 'zł/h — dodano do premii')}`);
  renderIndirect();
}

// ═════════════════════ ODCINEK ═════════════════════
// Odcinek płacowy разбирается на телефоне (slip.js), проверка — в core.js.
// Наружу уходит только дата, когда пришли деньги: из дат всех людей
// складывается прогноз следующей зарплаты.
const LVS = () => ({
  ok:   { ic: '✓', title: T('Odcinek верный', 'Odcinek poprawny') },
  warn: { ic: '!', title: T('Налоги верные, есть вопросы', 'Podatki się zgadzają, są pytania') },
  bad:  { ic: '✕', title: T('В odcinku ошибка', 'W odcinku jest błąd') },
});
const LV = new Proxy({}, { get: (_, k) => LVS()[k] });
const ITEM_IC = { ok: '✓', info: 'i', warn: '!', bad: '✕' };
const slipsOf = mk => DB.slips.filter(s => s.month === mk).sort((a, b) => (a.kind === 'main' ? 0 : 1) - (b.kind === 'main' ? 0 : 1) || (a.list < b.list ? -1 : 1));
const dayLong = day => { const [, m, d] = day.split('-').map(Number); return `${d} ${MONTHS_GEN[m - 1]}`; };

// Что насчитал сам трекер за месяц — с этим сверяем odcinek.
function trackerNetto(mk) {
  const h = DB.wallet.hist.find(x => x.month === mk);
  if (h && h.calc) return h.calc.netto;
  if (h && !h.slip) return h.netto;
  if (DB.wallet.cur && DB.wallet.cur.month === mk) return C.salary(salaryInput(DB.wallet.cur.inp)).netto;
  return autoHours(mk).has ? C.salary(salaryInput(autoInp(mk))).netto : 0;
}
function slipCtx(mk) {
  const a = autoHours(mk), base = bonusFor(mk), pf = C.premiumFactor(a.absences), ys = youngFor(mk), ind = indAmount(mk), ct = ctAmount(mk);
  return { young: ys.status === 'yes' || ys.status === 'partial' ? true : ys.status === 'no' ? false : null, team: DB.team,
    tracker: { bonusBase: C.r2(base), bonus: C.r2((base + ind + ct) * pf), pf, indirect: ind, cross: ct, has: a.has, hours: a.hours, urlopHours: a.urlop, netto: trackerNetto(mk) } };
}
const slipResultOf = mk => { const ss = slipsOf(mk); return ss.length ? C.slipCheck(ss, slipCtx(mk)) : null; };
const slipLevel = mk => (slipResultOf(mk) || {}).level || null;
const slipIc = mk => (LV[slipLevel(mk)] || LV.ok).ic;
// Одна строка для истории: недоплата премии или «всё сходится».
function slipShort(mk) {
  const r = slipResultOf(mk); if (!r) return '';
  const bad = r.items.find(i => i.level === 'bad');
  return `<small class="oc-note ${r.level}">${bad ? esc(`${bad.title}: ${bad.text.split('. ')[0]}`) : r.level === 'ok' ? T('по odcinku всё сходится', 'w odcinku wszystko się zgadza') : T('есть вопросы — открой проверку', 'są pytania — otwórz sprawdzenie')}</small>`;
}

// Сумма odcinków месяца → «Прошлые выплаты». Прежний расчёт трекера — в calc.
function syncSlipHist(mk) {
  const ss = slipsOf(mk), hist = DB.wallet.hist, i = hist.findIndex(h => h.month === mk), h = i >= 0 ? hist[i] : null;
  if (!ss.length) {
    if (h && h.slip) { if (h.calc) { const { calc, slip, ...rest } = h; hist[i] = { ...rest, ...calc }; } else hist.splice(i, 1); }
    return;
  }
  const sum = fn => C.r2(ss.reduce((t, x) => t + fn(x), 0));
  const ovtOf = x => Object.values(x.ovt || {});
  const v = sum(x => (x.f.bonus || 0) + (x.f.night || 0) + (x.f.dark || 0) + (x.f.ovtTotal ?? ovtOf(x).reduce((a, o) => a + (o.amount || 0), 0)));
  const hrs = sum(x => (x.f.hours || 0) + ovtOf(x).reduce((a, o) => a + (o.hours || 0), 0));
  const calc = h && !h.slip ? { netto: h.netto, brutto: h.brutto, bonus: h.bonus } : h && h.calc;
  const row = { month: mk, netto: sum(x => x.f.netto), brutto: sum(x => x.f.brutto), bonus: sum(x => x.f.bonus || 0), savedAt: (h && h.savedAt) || new Date().toISOString(), slip: true,
    ...(calc ? { calc } : {}), ...(hrs > 0 ? { var: v, hours: hrs } : h && h.hours ? { var: h.var, hours: h.hours } : {}) };
  if (h) hist[i] = row; else { hist.push(row); hist.sort((a, b) => (a.month < b.month ? 1 : -1)); }
  DB.wallet.hist = hist.slice(0, 36);
}

// ── дата зарплаты: правило + даты, которые отметили люди ──
function payReports() {
  if (STATE.paydays) return STATE.paydays;
  const r = {};                                            // сервер недоступен — хотя бы свои отметки
  DB.slips.filter(s => s.kind === 'main' && s.gotOn).forEach(s => { (r[s.month] = r[s.month] || {})[s.gotOn] = 1; });
  return r;
}
async function loadPaydays(force) {
  if (!STATE.verified || (!force && STATE.paydays && Date.now() - STATE.paydaysAt < 600000)) return;
  if (STATE.paydaysBusy) return;
  STATE.paydaysBusy = true;
  try {
    const j = await api('paydays', {});
    if (j && j.reports && typeof j.reports === 'object') {
      STATE.paydays = j.reports; STATE.paydaysAt = Date.now();
      const top = STATE.stack[STATE.stack.length - 1] || STATE.tab;
      if (top === 'home') renderPlateCheck(); else if (top === 'odcinek') renderOdcinek(); else if (top === 'sched' && STATE.schedTab === 'cal') renderCal();
    }
  } catch {} finally { STATE.paydaysBusy = false; }
}
function reportPay(s) {
  if (!STATE.verified) return;
  api('payday', { month: s.month, kind: s.kind, paid_on: s.gotOn || '' }).then(() => loadPaydays(true)).catch(() => {});
}
// Своя отметка о приходе денег сильнее прогноза.
function paydayFor(W) {
  const p = C.payday(W, payReports()), own = DB.slips.find(s => s.month === W && s.kind === 'main' && s.gotOn);
  return own ? { ...p, actual: own.gotOn, own: true } : p;
}
// Ближайшая зарплата: за прошлый месяц, пока она не пришла и срок не прошёл, иначе — за текущий.
function nextPay(now = new Date()) {
  const today = C.iso(now), mk = C.monthKey(now), W = C.addMonths(mk, -1), p = paydayFor(W);
  const came = p.actual && p.actual <= today;
  return { last: came ? p : null, next: came || today > p.deadline ? paydayFor(mk) : p };
}
const likely = p => (p.days.find(x => x.p >= .5) || p.days[p.days.length - 1] || { day: p.deadline, p: 1 });
function payText(p) {
  const l = likely(p);
  return l.day === p.deadline ? `${T('до', 'do')} ${dayLong(p.deadline)}` : `≈ ${dayLong(l.day)} (${Math.round(l.p * 100)}%), ${T('точно до', 'na pewno do')} ${dayLong(p.deadline)}`;
}

function renderPlateCheck() {
  const el = $('plate-check-sub'); if (!el) return;
  const last = [...new Set(DB.slips.map(s => s.month))].sort().pop(), np = nextPay(), l = likely(np.next);
  const lv = last ? slipLevel(last) : null;
  el.textContent = `${lv ? `${MONTHS[+last.slice(5) - 1]}: ${lv === 'ok' ? T('верно ✓', 'poprawny ✓') : lv === 'bad' ? T('ошибка ✕', 'błąd ✕') : T('есть вопросы', 'są pytania')} · ` : ''}${T('зарплата', 'wypłata')} ${l.day === np.next.deadline ? T('до', 'do') : '≈'} ${dayLong(l.day)}`;
  loadPaydays();
}

function renderOdcinek() {
  loadPaydays();
  const months = [...new Set(DB.slips.map(s => s.month))].sort().reverse();
  const view = months.includes(STATE.slipView) ? STATE.slipView : months[0];
  const np = nextPay(), nW = np.next.month;
  const ppl = Object.values(payReports()[nW] || {}).reduce((a, b) => a + b, 0);
  $('odcinek').innerHTML = `
    <div class="card oc-up">
      <p>${T('Загрузи odcinek płacowy — PDF из письма или портала. Трекер прочитает его прямо на телефоне, файл никуда не уходит. Проверим налоги, премию, часы, ночные и отпускные.', 'Wgraj odcinek płacowy — PDF z maila lub portalu. Tracker odczyta go w telefonie, plik nigdzie nie wychodzi. Sprawdzimy podatki, premię, godziny, nocne i urlop.')}</p>
      ${STATE.slipErr ? `<div class="oc-err">${esc(STATE.slipErr)}</div>` : ''}
      <button class="btn btn-acc btn-wide" data-act="slip-pick" id="slip-pick">${T('Загрузить odcinek, PDF', 'Wgraj odcinek, PDF')}</button>
    </div>
    <div class="card pay-card">
      <div class="pay-ic" aria-hidden="true">zł</div>
      <div class="pay-b">
        ${np.last ? `<small class="pay-last">${T('За', 'Za')} ${MONTHS[+np.last.month.slice(5) - 1]} ${T('пришла', 'przyszła')} ${dayLong(np.last.actual)}${np.last.own ? '' : `, ${T('отметили', 'zgłosiło')} ${np.last.actualN}`}</small>` : ''}
        <b>${T('Зарплата за', 'Wypłata za')} ${MONTHS[+nW.slice(5) - 1]}</b>
        <span>${np.next.actual ? `${T('пришла', 'przyszła')} ${dayLong(np.next.actual)}${np.next.own ? T(', твоя отметка', ', twoje zgłoszenie') : `, ${T('отметили', 'zgłosiło')} ${np.next.actualN}`}` : esc(payText(np.next))}</span>
        ${np.next.actual ? '' : `<div class="pay-bar">${np.next.days.map((x, i, a) => `<i style="flex:${Math.max(.2, x.p - (i ? a[i - 1].p : 0))}"><b>${+x.day.slice(8)}</b><small>${Math.round(x.p * 100)}%</small></i>`).join('')}</div>`}
      </div>
    </div>
    <p class="hint">${T('Зарплата — до 10-го. Если 10-е выпадает на выходной или праздник, деньги приходят в последний рабочий день перед ним, а часто на день раньше срока.', 'Wypłata — do 10. Jeśli 10. wypada w weekend lub święto, pieniądze przychodzą w ostatni dzień roboczy przed nim, a często dzień przed terminem.')} ${np.next.src === 'data' ? `${T('Прогноз уточнён по датам людей за', 'Prognoza poprawiona według dat od ludzi z')} ${np.next.months} ${P(np.next.months, 'месяц|месяца|месяцев', 'miesiąca|miesięcy|miesięcy')}.` : T('Отмечай, когда пришли деньги, — прогноз станет точнее для всех.', 'Zaznaczaj, kiedy przyszły pieniądze — prognoza będzie dokładniejsza dla wszystkich.')}${ppl && !np.next.actual ? ` ${T('Уже отметили', 'Już zgłosiło')}: ${ppl}.` : ''}</p>
    ${view ? slipCard(view) : ''}
    ${months.length > 1 ? `<h2 class="sec">${T('Проверенные месяцы', 'Sprawdzone miesiące')}</h2><div class="list">${months.map(m => slipRow(m, m === view)).join('')}</div>` : ''}`;
}

function slipRow(mk, on) {
  const ss = slipsOf(mk), r = slipResultOf(mk), lv = LV[r.level];
  return `<button class="strow${on ? ' me-row' : ''}" data-act="slip-view" data-m="${mk}"><span class="st-tag oc-tag ${r.level}">${lv.ic}</span>
    <span class="strow-b"><b>${mLabel(mk)}</b><small>${ss.length > 1 ? `${ss.length} ${T('листа', 'listy')}, ` : ''}${T('выплата', 'wypłata')} ${ss[0].payDate ? fmtD(ss[0].payDate) : '—'}</small></span>
    <span class="strow-r">${money(r.netto)}<small>${T('zł на руки', 'zł na rękę')}</small></span></button>`;
}

function slipCard(mk) {
  const ss = slipsOf(mk), r = slipResultOf(mk), lv = LV[r.level], today = C.iso(new Date());
  return `<div class="card oc-res ${r.level}" id="oc-res">
    <div class="oc-v"><span class="oc-ic">${lv.ic}</span><div><b>${lv.title}</b><small>${mLabel(mk)}: ${ss.map(s => esc(s.kind === 'kor' ? `korekta ${s.list}` : `lista ${s.list || 'główna'}`)).join(' + ')}</small></div></div>
    <div class="oc-sum"><div><span>${T('На руки', 'Na rękę')}</span><b>${money(r.netto)}</b></div><div><span>${T('Брутто', 'Brutto')}</span><b>${money(r.brutto)}</b></div><div><span>${T('Премия', 'Premia')}</span><b>${money(r.bonus)}</b></div></div>
    <ul class="oc-list">${r.items.map(i => `<li class="${i.level}"><i aria-hidden="true">${ITEM_IC[i.level]}</i><div><b>${esc(i.title)}</b><small>${esc(i.text)}</small></div></li>`).join('')}</ul>
    ${ss.map(s => `<div class="oc-got">
      <label class="field"><span>${s.kind === 'kor' ? T('Korekta пришла на счёт', 'Korekta wpłynęła na konto') : T('Деньги пришли на счёт', 'Pieniądze wpłynęły na konto')}</span><input class="in" type="date" value="${s.gotOn}" max="${today}" data-in="slip-got" data-id="${esc(s.id)}"></label>
      <button class="chip" data-act="slip-today" data-id="${esc(s.id)}">${T('Сегодня', 'Dziś')}</button></div>
      <small class="oc-hint">${T('В odcinku дата выплаты', 'W odcinku data wypłaty')} ${s.payDate ? fmtD(s.payDate) : '—'}. ${T('Дата прихода без сумм и имени попадёт в общий прогноз зарплаты.', 'Data wpływu bez kwot i imienia trafi do wspólnej prognozy wypłaty.')}</small>`).join('')}
    ${slipSuggest(mk, r.profile)}
    <button class="btn btn-ghost btn-wide" style="margin-top:12px" data-act="slip-del" data-m="${mk}">${T('Удалить odcinek за', 'Usuń odcinek za')} ${MONTHS[+mk.slice(5) - 1]}</button>
  </div>`;
}

// Что из odcinka стоит перенести в настройки кошелька.
function slipChanges(pr) {
  const p = DB.profile, out = [];
  if (pr.rate && Math.abs(pr.rate - currentRate()) > .004) out.push(['rate', `${T('ставка', 'stawka')} ${money(pr.rate)} ${T('zł/ч', 'zł/h')}`]);
  if (pr.ekw !== undefined && Math.abs(pr.ekw - p.ekw) > .004) out.push(['ekw', `${T('эквиваленты', 'ekwiwalenty')} ${money(pr.ekw)} zł`]);
  if (Math.abs((pr.deduct || 0) - p.deduct) > .004) out.push(['deduct', `${T('удержания', 'potrącenia')} (benefit) ${money(pr.deduct || 0)} zł`]);
  if (pr.kup && pr.kup !== p.kup) out.push(['kup', `KUP ${pr.kup === 'commute' ? 300 : 250} zł`]);
  if (pr.ppk !== p.ppk) out.push(['ppk', pr.ppk ? T('PPK включён', 'PPK włączone') : T('PPK выключен', 'PPK wyłączone')]);
  return out;
}
function slipSuggest(mk, pr) {
  const ch = slipChanges(pr);
  const young = pr.youngLikely && !DB.profile.birthOk ? `<p class="hint" style="margin-top:10px">${T('PIT 0 zł — похоже, у тебя ulga dla młodych. Подтверди дату рождения в кошельке, чтобы расчёт совпадал.', 'PIT 0 zł — wygląda na to, że masz ulgę dla młodych. Potwierdź datę urodzenia w portfelu, żeby wyliczenie się zgadzało.')}</p>` : '';
  if (!ch.length) return young;
  return `${young}<div class="oc-apply"><b>${T('В кошельке другие цифры', 'W portfelu są inne liczby')}</b><small>${ch.map(c => c[1]).join(', ')}</small>
    <button class="btn btn-acc btn-wide" data-act="slip-apply" data-m="${mk}">${T('Взять из odcinka', 'Weź z odcinka')}</button></div>`;
}

async function slipUpload(file) {
  const btn = $('slip-pick'); if (btn) { btn.disabled = true; btn.textContent = T('Читаю odcinek…', 'Czytam odcinek…'); }
  STATE.slipErr = '';
  try {
    const parsed = await window.Slip.readFile(file);
    const id = `${parsed.month}#${parsed.list || parsed.kind}`;
    const prev = DB.slips.find(x => x.id === id);
    const rec = cleanSlip({ ...parsed, id, gotOn: prev ? prev.gotOn : '', at: new Date().toISOString() });
    if (!rec) throw new Error('not-odcinek');
    DB.slips = [...DB.slips.filter(x => x.id !== id), rec].slice(-36);
    syncSlipHist(rec.month); save(); haptic.ok();
    STATE.slipView = rec.month;
    renderOdcinek();
    const r = slipResultOf(rec.month);
    toast(r.level === 'ok' ? `Odcinek ${T('за', 'za')} ${MONTHS[+rec.month.slice(5) - 1]}: ${T('всё верно', 'wszystko się zgadza')}` : r.level === 'bad' ? T('В odcinku есть ошибка', 'W odcinku jest błąd') : T('Odcinek прочитан, есть вопросы', 'Odcinek odczytany, są pytania'));
    $('oc-res')?.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    haptic.err();
    STATE.slipErr = ({ 'no-inflate': T('Телефон не умеет распаковывать PDF. Обнови Telegram или систему.', 'Telefon nie umie rozpakować PDF. Zaktualizuj Telegram lub system.'), 'not-pdf': T('Это не PDF. Нужен файл odcinka из письма или портала.', 'To nie jest PDF. Potrzebny plik odcinka z maila lub portalu.'),
      'too-big': T('Файл больше 3 МБ — это точно odcinek?', 'Plik ma ponad 3 MB — to na pewno odcinek?'), 'not-odcinek': T('В файле нет odcinka AutoDoc: не нашёл брутто и сумму к выплате.', 'W pliku nie ma odcinka AutoDoc: brak brutto i kwoty do wypłaty.'),
      'no-text': T('В PDF нет текста — похоже, это скан или фото. Нужен PDF из письма.', 'W PDF nie ma tekstu — to chyba skan lub zdjęcie. Potrzebny PDF z maila.') })[e && e.message] || T('Не получилось прочитать файл. Нужен PDF odcinka из письма.', 'Nie udało się odczytać pliku. Potrzebny PDF odcinka z maila.');
    renderOdcinek();
  } finally { const fi = $('slip-file'); if (fi) fi.value = ''; }
}

// ═════════════════════ СВЕРКА СТАТИСТИКИ ═════════════════════
// Таблица Uli Bonus (лист W1…W6) против записей трекера за тот же период.
// Станции, которые уже записаны, не трогаем — только показываем разницу.
// Станции без записей дописываем итогами таблицы, разложив по сменам периода.
const sv = { from: '', to: '', rows: {}, inc: '', ind: '', ct: '', sum: '', more: false, busy: false, err: '', photo: null, paste: false };
const SV_MAIN = 6;                                   // первые строки таблицы видны сразу
const hms = h => { const s = Math.round((+h || 0) * 3600); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const hm = h => hms(h).slice(0, -3);
const svName = st => { const n = C.SHEET_ST.find(x => x[0] === st)[1]; return n === C.ST[st].name ? n : `${n} · ${C.ST[st].name}`; };
function svInit() {
  if (sv.from) return;
  const today = C.iso(new Date()); sv.from = today.slice(0, 8) + '01'; sv.to = today;
}
// Период таблицы: «OD 6:00» — первая смена, «DO 6:00» — граница, её смена не входит.
function svPeriod(now = new Date()) {
  const cm = C.monthKey(now), today = C.iso(now);
  if (!RE_DAY.test(sv.from) || !RE_DAY.test(sv.to)) return { err: T('Укажи даты периода, как в таблице', 'Podaj daty okresu jak w tabeli') };
  const last = C.addDays(sv.to, -1);
  if (last < sv.from) return { err: T('Дата «до» должна быть позже даты «с»', 'Data «do» musi być po dacie «od»') };
  if (sv.from.slice(0, 7) !== cm || last.slice(0, 7) !== cm) return { err: T(`Сверка — только за ${MONTHS[+cm.slice(5) - 1]}: прошлые месяцы уже в итогах`, `Sprawdzenie — tylko za ${MONTHS[+cm.slice(5) - 1]}: poprzednie miesiące są już w podsumowaniach`) };
  if (sv.to > C.addDays(today, 1)) return { err: T('Период ещё не закончился', 'Okres jeszcze się nie skończył') };
  return { from: sv.from, last, mk: cm };
}
function svData() {
  const per = svPeriod(), res = [];
  if (per.err) return { per, res };
  for (const [st] of C.SHEET_ST) {
    const r = sv.rows[st] || {}, p = C.parseNum(r.p), h = C.parseDur(r.h), b = C.parseNum(r.b);
    const es = DB.entries.filter(e => e.station === st && e.shiftDate >= per.from && e.shiftDate <= per.last);
    const has = p > 0 && h > 0;
    if (!has && !es.length) continue;
    const tp = es.reduce((s, e) => s + e.peaks, 0), th = es.reduce((s, e) => s + e.hours, 0);
    res.push({ st, p, h, b, tp, th, n: es.length, c: has ? C.calc(st, p, h) : null, t: es.length ? C.calc(st, tp, th) : null,
      mode: !has ? 'only' : es.length ? 'keep' : 'add', bad: (r.p && p === null) || (r.h && h === null) || (r.b && b === null) });
  }
  return { per, res };
}

function renderStats() {
  svInit();
  const rows = C.SHEET_ST.map(([st], i) => {
    const r = sv.rows[st] || {};
    if (i >= SV_MAIN && !sv.more && !r.p && !r.h) return '';
    const inp = (f, ph, mode) => `<input class="in" inputmode="${mode}" autocomplete="off" placeholder="${ph}" value="${esc(r[f] || '')}" data-in="sv" data-st="${st}" data-f="${f}" aria-label="${esc(svName(st))}">`;
    return `<div class="sv-g sv-row"><span class="sv-st"><i style="background:${C.ST[st].col}"></i><b>${esc(svName(st))}</b></span>
      ${inp('p', '0', 'numeric')}${inp('h', '0:00:00', 'text')}${inp('b', '0,00', 'decimal')}</div>`;
  }).join('');
  const hidden = C.SHEET_ST.slice(SV_MAIN).filter(([st]) => !(sv.rows[st]?.p || sv.rows[st]?.h)).length;
  const num = (k, label, ph) => `<label class="field"><span>${label}</span><input class="in" inputmode="decimal" autocomplete="off" placeholder="${ph}" value="${esc(sv[k])}" data-in="sv" data-k="${k}"></label>`;
  $('stats').innerHTML = `
    <div class="card">
      <p>${T('Сверь трекер с отчётом Uli Bonus. Сфотографируй отчёт — трекер найдёт станции, которые ты не записывал, и допишет их. Что уже записано, не трогаем: только покажем разницу.', 'Porównaj tracker z raportem Uli Bonus. Zrób zdjęcie raportu — tracker znajdzie stanowiska, których nie zapisałeś, i je dopisze. Tego, co już zapisane, nie ruszamy: pokażemy tylko różnicę.')}</p>
      <div class="sv-per">
        <label class="field"><span>${T('С (OD 6:00)', 'Od (OD 6:00)')}</span><input class="in" type="date" value="${esc(sv.from)}" data-in="sv" data-k="from"></label>
        <label class="field"><span>${T('До (DO 6:00)', 'Do (DO 6:00)')}</span><input class="in" type="date" value="${esc(sv.to)}" data-in="sv" data-k="to"></label>
      </div>
      <button class="btn btn-acc btn-wide" data-act="sv-photo" ${sv.busy ? 'disabled' : ''}>${sv.busy ? esc(sv.busy) : `📷 ${T('Фото отчёта Uli Bonus', 'Zdjęcie raportu Uli Bonus')}`}</button>
      <p class="hint">${T('Сфотографируй таблицу ровно и близко, чтобы она заняла кадр: слева панель с премией и OKRES PREMII, справа DIRECT. Фото читается прямо на телефоне и никуда не отправляется. Цифры встанут в поля ниже — сверь их с экраном.', 'Zrób zdjęcie tabeli prosto i z bliska, żeby wypełniła kadr: po lewej panel z premią i OKRES PREMII, po prawej DIRECT. Zdjęcie jest czytane w telefonie i nigdzie nie wychodzi. Liczby trafią do pól poniżej — porównaj je z ekranem.')}</p>
      ${sv.err ? `<div class="oc-err" style="margin:10px 0 0">${esc(sv.err)}</div>` : ''}
      ${sv.photo ? `<div class="oc-err sv-note warn" style="margin:10px 0 0">${T(`С фото: ${sv.photo.n} ${P(sv.photo.n, 'станция|станции|станций', 'stanowisko|stanowiska|stanowisk')}. Сверь числа с экраном, прежде чем дописывать.`, `Ze zdjęcia: ${sv.photo.n} ${P(sv.photo.n, 'stanowisko|stanowiska|stanowisk', 'stanowisko|stanowiska|stanowisk')}. Porównaj liczby z ekranem, zanim dopiszesz.`)}
        ${sv.photo.ok.length ? `<span class="sv-why">✓ ${T('сошлись по столбцам таблицы', 'zgadzają się z kolumnami tabeli')}: ${esc(sv.photo.ok.join(', '))}</span>` : ''}
        ${sv.photo.check.length ? `<span class="sv-why">⚠ ${T('проверь глазами', 'sprawdź wzrokiem')}: ${esc(sv.photo.check.join(', '))}</span>` : ''}
        ${sv.photo.skip.length ? `<span class="sv-why">${T('Таких станций в трекере нет', 'Takich stanowisk nie ma w trackerze')}: ${esc(sv.photo.skip.join(', '))}</span>` : ''}
        ${sv.photo.period ? '' : `<span class="sv-why">${T('Период (OD/DO) не прочитался — проверь даты выше.', 'Okres (OD/DO) nie odczytał się — sprawdź daty wyżej.')}</span>`}</div>` : ''}
      <button class="sv-more" data-act="sv-paste-tg">${sv.paste ? T('Скрыть вставку текстом', 'Ukryj wklejanie tekstu') : T('Нет фото? Вставь строки текстом из Google Таблиц', 'Brak zdjęcia? Wklej wiersze tekstem z Arkuszy Google')}</button>
      ${sv.paste ? `<textarea class="bx-in sv-paste" rows="3" data-in="sv-paste" placeholder="${esc(T('Выдели в Google Таблицах от «DIRECT» до «Premia», скопируй и вставь сюда', 'Zaznacz w Arkuszach Google od «DIRECT» do «Premia», skopiuj i wklej tutaj'))}"></textarea>` : ''}
    </div>
    <h2 class="sec">${T('Станции из таблицы', 'Stanowiska z tabeli')}</h2>
    <div class="card sv-tab">
      <div class="sv-g sv-hd"><span>${T('Станция', 'Stanowisko')}</span><span>${T('Штуки', 'Sztuki')}</span><span>Czas + dolicz.</span><span>${T('Премия, zł', 'Premia, zł')}</span></div>
      ${rows}
      ${hidden ? `<button class="sv-more" data-act="sv-more">${sv.more ? T('Скрыть пустые станции', 'Ukryj puste stanowiska') : `${T('Ещё станции', 'Więcej stanowisk')}: ${C.SHEET_ST.slice(SV_MAIN).filter(([st]) => !(sv.rows[st]?.p || sv.rows[st]?.h)).map(x => x[1]).join(', ')}`}</button>` : ''}
      <p class="hint">${T('Часы — из колонки «Czas + doliczony»: по ней таблица считает темп и норму.', 'Godziny — z kolumny «Czas + doliczony»: według niej tabela liczy tempo i normę.')}</p>
    </div>
    <h2 class="sec">${T('Frekwencja и итог', 'Frekwencja i suma')}</h2>
    <div class="card"><div class="grid3">
      ${num('inc', 'Suma incydentów', '0')}${num('ind', 'Premia indirect', '0,00')}${num('ct', 'Cross Training', '0,00')}${num('sum', 'Suma Premii', '0,00')}
    </div><p class="hint">${T('Mnożnik frekwencji трекер считает сам: 0 инцидентов — ×1,25, 1 — ×0,8, 2 и больше — премии нет.', 'Mnożnik frekwencji tracker liczy sam: 0 incydentów — ×1,25, 1 — ×0,8, 2 i więcej — brak premii.')}</p></div>
    <div id="sv-res"></div>`;
  renderSvRes();
}

function renderSvRes() {
  const el = $('sv-res'); if (!el) return;
  const { per, res } = svData();
  if (per.err) { el.innerHTML = `<div class="oc-err" style="margin-top:14px">${esc(per.err)}</div>`; return; }
  const sheet = res.filter(r => r.c), add = res.filter(r => r.mode === 'add');
  if (!sheet.length) { el.innerHTML = `<p class="hint" style="margin-top:14px">${T('Заполни строки таблицы — сверка появится здесь.', 'Wypełnij wiersze tabeli — porównanie pojawi się tutaj.')}</p>${svUndoBtn()}`; return; }
  const per2 = `${fmtD(per.from).slice(0, 5)}–${fmtD(per.last).slice(0, 5)}`;
  const line = r => {
    const tag = { add: ['add', T('не записано — допишу', 'nie zapisane — dopiszę')], keep: ['keep', T('записано, не трогаю', 'zapisane, nie ruszam')], only: ['only', T('в таблице нет', 'brak w tabeli')] }[r.mode];
    const bits = [];
    if (r.c) bits.push(`${T('таблица', 'tabela')}: <b>${int(r.p)}</b> ${T('шт', 'szt.')} · ${hm(r.h)} · ${T('темп', 'tempo')} ${h1(r.c.pph)}`);
    if (r.mode !== 'add') {
      const dp = r.tp - (r.p || 0), dh = r.th - (r.h || 0), same = r.c && Math.abs(dp) < 1 && Math.abs(dh) < 1 / 60;
      bits.push(`${T('трекер', 'tracker')}: <b>${int(r.tp)}</b> ${T('шт', 'szt.')} · ${hm(r.th)}${same ? ' <span class="oc-chip">✓</span>' : r.c ? ` <span class="oc-chip warn">${dp > 0 ? '+' : dp < 0 ? '−' : ''}${int(Math.abs(dp))} ${T('шт', 'szt.')}, ${dh >= 0 ? '+' : '−'}${hm(Math.abs(dh))}</span>` : ''}`);
    }
    if (r.c) {
      const reg = C.r2(r.c.bonus);
      bits.push(r.b === null ? `${T('премия по регламенту', 'premia wg regulaminu')}: <b>${money(reg)} zł</b>`
        : Math.abs(reg - r.b) < 0.015 ? `${T('премия', 'premia')} <b>${money(r.b)} zł</b> <span class="oc-chip">${T('совпадает', 'zgadza się')} ✓</span>`
        : `${T('премия в таблице', 'premia w tabeli')} <b>${money(r.b)} zł</b>, ${T('по регламенту', 'wg regulaminu')} <b>${money(reg)} zł</b> <span class="oc-chip bad">${reg > r.b ? '+' : '−'}${money(Math.abs(reg - r.b))}</span><small class="sv-why">${T(`Норма ${r.c.norm} шт = ${C.ST[r.st].norm} × ${hm(r.h)}, сверх нормы ${int(r.c.above)} × ${String(r.c.rate).replace('.', ',')} zł. Проверь норму в таблице.`, `Norma ${r.c.norm} szt. = ${C.ST[r.st].norm} × ${hm(r.h)}, ponad normę ${int(r.c.above)} × ${String(r.c.rate).replace('.', ',')} zł. Sprawdź normę w tabeli.`)}</small>`);
    }
    return `<div class="sv-r${r.bad ? ' bad' : ''}"><div class="sv-rh"><span class="st-tag" style="background:${C.ST[r.st].col}">${C.ST[r.st].name}</span><b>${esc(svName(r.st))}</b><span class="sv-badge ${tag[0]}">${tag[1]}</span></div>${bits.map(b => `<div class="sv-l">${b}</div>`).join('')}</div>`;
  };
  // Итог: пики по регламенту × множитель + Indirect — так считает трекер.
  const base = C.r2(sheet.reduce((s, r) => s + C.r2(r.c.bonus), 0)), bSum = sheet.every(r => r.b !== null) ? C.r2(sheet.reduce((s, r) => s + r.b, 0)) : null;
  const inc = C.parseNum(sv.inc), ind = C.parseNum(sv.ind) || 0, ct = C.parseNum(sv.ct) || 0, sum = C.parseNum(sv.sum);
  const pf = inc === null ? null : C.premiumFactor(inc), absT = autoHours(per.mk).absences;
  // как в Uli Bonus: (пики + Indirect + Cross Training) × Mnożnik frekwencji
  const total = pf === null ? null : C.r2((base + ind + ct) * pf);
  const tBase = C.r2(res.filter(r => r.t).reduce((s, r) => s + r.t.bonus, 0));
  const fxs = v => String(v).replace('.', ',');
  el.innerHTML = `
    <h2 class="sec">${T('Сверка', 'Porównanie')} <small class="sv-per-l">${per2}</small></h2>
    <div class="card sv-res">${res.map(line).join('')}</div>
    <div class="card sv-total">
      <div class="sv-kv"><span>${T('Пики по таблице, по регламенту', 'Piki z tabeli, wg regulaminu')}</span><b>${money(base)} zł</b></div>
      ${bSum !== null ? `<div class="sv-kv"><span>Premia sztuki ${T('в таблице', 'w tabeli')}</span><b>${money(bSum)} zł${Math.abs(bSum - base) < 0.015 ? ' ✓' : ''}</b></div>` : ''}
      <div class="sv-kv"><span>${T('Пики в трекере за период', 'Piki w trackerze za okres')}</span><b>${money(tBase)} zł</b></div>
      ${pf === null ? `<p class="hint">${T('Впиши Suma incydentów — посчитаю итог с множителем.', 'Wpisz Suma incydentów — policzę sumę z mnożnikiem.')}</p>` : `
      <div class="sv-kv"><span>${T('Инцидентов', 'Incydentów')}: ${inc} → Mnożnik</span><b>×${fxs(pf)}</b></div>
      ${inc !== absT ? `<div class="oc-err sv-note warn">${T(`В трекере за ${MONTHS[+per.mk.slice(5) - 1]} отмечено пропусков: ${absT} (×${fxs(C.premiumFactor(absT))}). Отметь пропуск в календаре, чтобы премия на главной совпала с таблицей.`, `W trackerze za ${MONTHS[+per.mk.slice(5) - 1]} zaznaczono nieobecności: ${absT} (×${fxs(C.premiumFactor(absT))}). Zaznacz nieobecność w kalendarzu, żeby premia na głównej zgadzała się z tabelą.`)}</div>` : ''}
      <div class="sv-kv big"><span>${T('Итог', 'Suma')}: ${premHow(base, ind, ct, pf)}</span><b>${money(total)} zł</b></div>
      ${sum !== null ? Math.abs(sum - total) < 0.015 ? `<p class="hint">Suma Premii ${T('в таблице', 'w tabeli')} ${money(sum)} zł ✓</p>`
        : `<div class="oc-err sv-note">Suma Premii ${T('в таблице', 'w tabeli')}: <b>${money(sum)} zł</b>, ${T('трекер', 'tracker')}: <b>${money(total)} zł</b>.${svWhy(sum, base, bSum, ind + ct, pf).map(x => `<span class="sv-why">• ${x}</span>`).join('')}</div>` : ''}`}
    </div>
    ${add.length ? `<div class="card sv-act"><p>${T(`Не записаны в трекере: <b>${add.map(r => esc(svName(r.st))).join(', ')}</b>. Допишу итоги таблицы, разложив по сменам ${per2} по графику — куски до 8 ч, в самые свободные дни. Записанные станции не трогаю.`, `Brak w trackerze: <b>${add.map(r => esc(svName(r.st))).join(', ')}</b>. Dopiszę sumy z tabeli, rozkładając na zmiany ${per2} według grafiku — po maks. 8 h, w najluźniejsze dni. Zapisanych stanowisk nie ruszam.`)}</p>
      <button class="btn btn-acc btn-wide" data-act="sv-add">${T('Дописать', 'Dopisz')} ${add.length} ${P(add.length, 'станцию|станции|станций', 'stanowisko|stanowiska|stanowisk')}</button></div>`
      : `<p class="hint" style="margin-top:12px">${T('Все станции из таблицы уже есть в трекере — дописывать нечего.', 'Wszystkie stanowiska z tabeli są już w trackerze — nie ma czego dopisywać.')}</p>`}
    ${svUndoBtn()}`;
}
// Почему Suma Premii таблицы не равна итогу трекера: премия по станциям
// (норма в таблице) и множитель, который таблица применяет и к Indirect.
// Почему Suma Premii таблицы не равна итогу трекера: премия по станциям
// (норма в таблице) или пропуски / Indirect / Cross Training вписаны не те.
function svWhy(sum, base, bSum, add, pf) {
  const why = [], b0 = bSum ?? base, eq = (a, b) => Math.abs(a - b) < 0.015;
  if (bSum !== null && !eq(bSum, base)) why.push(T(`премия по станциям: в таблице ${money(bSum)}, по регламенту ${money(base)} (${base > bSum ? '+' : '−'}${money(Math.abs(base - bSum))}) — см. станции выше`, `premia za stanowiska: w tabeli ${money(bSum)}, wg regulaminu ${money(base)} (${base > bSum ? '+' : '−'}${money(Math.abs(base - bSum))}) — patrz wyżej`));
  if (!eq(sum, (b0 + add) * pf)) why.push(T('с премией таблицы по станциям тоже не сходится — проверь Suma incydentów, Indirect и Cross Training', 'z premią tabeli za stanowiska też się nie zgadza — sprawdź Suma incydentów, Indirect i Cross Training'));
  return why;
}
function svUndoBtn() {
  const mk = C.monthKey(new Date()), n = DB.entries.filter(e => e.src === 'sheet' && e.shiftDate.slice(0, 7) === mk).length;
  return n ? `<button class="btn btn-ghost btn-wide" style="margin-top:12px" data-act="sv-undo">${T('Убрать дописанное из таблицы', 'Usuń dopisane z tabeli')} (${n} ${P(n, 'запись|записи|записей', 'wpis|wpisy|wpisów')})</button>` : '';
}
function svInput(el) {
  if (el.dataset.k) sv[el.dataset.k] = el.value.trim();
  else { const r = sv.rows[el.dataset.st] = sv.rows[el.dataset.st] || {}; r[el.dataset.f] = el.value.trim(); }
  const f = el.dataset.f, v = el.value.trim();
  el.classList.toggle('bad', !!v && (f === 'h' ? C.parseDur(v) === null && !/^\d{1,3}(:\d{0,2}){0,2}$|^\d{1,3}[.,]$/.test(v) : (f === 'p' || f === 'b' || ['inc', 'ind', 'ct', 'sum'].includes(el.dataset.k)) && C.parseNum(v) === null && !/^\d[\d\s]*[.,]?$/.test(v)));
  renderSvRes();
}
function svPaste(el, e) {
  const r = C.parseSheet(el.value), n = Object.keys(r.rows).length;
  if (!n && !r.from && r.incidents === null) { if (e.inputType === 'insertFromPaste') toast(T('Не нашёл строк таблицы: нужны названия станций (AT, SIO, OS…) и часы', 'Nie znalazłem wierszy tabeli: potrzebne nazwy stanowisk (AT, SIO, OS…) i godziny')); return; }
  if (n) { sv.rows = {}; for (const [st, x] of Object.entries(r.rows)) sv.rows[st] = { p: String(x.peaks), h: hms(x.hours), b: x.bonus === null ? '' : money(x.bonus).replace(/\s/g, '') }; }
  if (r.from) sv.from = r.from;
  if (r.to) sv.to = r.to;
  if (r.incidents !== null) sv.inc = String(r.incidents);
  if (r.indirect !== null) sv.ind = money(r.indirect).replace(/\s/g, '');
  if (r.cross !== null) sv.ct = money(r.cross).replace(/\s/g, '');
  if (r.total !== null) sv.sum = money(r.total).replace(/\s/g, '');
  if (C.SHEET_ST.slice(SV_MAIN).some(([st]) => r.rows[st])) sv.more = true;
  haptic.ok(); renderStats();
  toast(`${T('Взял из таблицы', 'Wzięte z tabeli')}: ${n} ${P(n, 'станция|станции|станций', 'stanowisko|stanowiska|stanowisk')}${r.from && r.to ? `, ${fmtD(r.from).slice(0, 5)}–${fmtD(r.to).slice(0, 5)}` : ''}`);
}
// Фото отчёта распознаём прямо на телефоне: Tesseract (WASM) лежит в
// assets/vendor/tesseract, грузится при первом фото (~7 МБ, дальше из кэша).
// Фото никуда не уходит. Два прохода — серое и бинаризованное изображение
// (там видны подписи на цветных и тёмных ячейках), слова сливаются, строки
// таблицы собирает C.ocrSheet и сверяет по связям столбцов.
const OCR_DIR = 'assets/vendor/tesseract/';
let ocrLib = null;
function ocrLoad() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!ocrLib) ocrLib = new Promise((res, rej) => {
    const el = document.createElement('script'); el.src = `${OCR_DIR}tesseract.min.js?v=${APP_VERSION}`;
    el.onload = () => window.Tesseract ? res(window.Tesseract) : rej(new Error('ocr-load'));
    el.onerror = () => { ocrLib = null; rej(new Error('ocr-load')); };
    document.head.appendChild(el);
  });
  return ocrLib;
}
// SIMD быстрее в 2–3 раза; старые телефоны без него получают обычное ядро.
const wasmSimd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };
// Снимок → два холста: серый с растянутым контрастом и бинаризованный.
// Длинная сторона ~3200 px: мелкий текст Tesseract читает плохо, крупнее — долго.
async function ocrCanvases(file) {
  const bmp = await createImageBitmap(file);
  const k = 3200 / Math.max(bmp.width, bmp.height), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const mk = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const a = mk(), ctx = a.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, w, h); if (bmp.close) bmp.close();
  const img = ctx.getImageData(0, 0, w, h), d = img.data, g = new Uint8ClampedArray(w * h), hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) { const v = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000; g[i] = v; hist[g[i]]++; }
  let lo = 0, hi = 255, acc = 0; const cut = g.length * 0.01;
  while (lo < 254 && (acc += hist[lo]) < cut) lo++; acc = 0;
  while (hi > lo + 1 && (acc += hist[hi]) < cut) hi--;
  for (let i = 0; i < g.length; i++) g[i] = (g[i] - lo) * 255 / (hi - lo);
  const put = (c, px) => { const o = c.getContext('2d').createImageData(w, h); for (let i = 0; i < px.length; i++) { const j = i * 4; o.data[j] = o.data[j + 1] = o.data[j + 2] = px[i]; o.data[j + 3] = 255; } c.getContext('2d').putImageData(o, 0, 0); return c; };
  return [put(a, g), put(mk(), C.ocrBinarize(g, w, h))];
}
async function ocrRead(file, step) {
  const T_ = await ocrLoad();
  step(T('Готовлю фото…', 'Przygotowuję zdjęcie…'));
  const [gray, bin] = await ocrCanvases(file);
  let pass = 1;
  const worker = await T_.createWorker('eng', 1, {
    workerPath: `${OCR_DIR}worker.min.js?v=${APP_VERSION}`, corePath: OCR_DIR + (wasmSimd() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
    langPath: OCR_DIR.replace(/\/$/, ''), gzip: true, workerBlobURL: false,
    logger: m => { if (m.status === 'recognizing text') step(`${T('Читаю фото', 'Czytam zdjęcie')} ${pass}/2 · ${Math.round(m.progress * 100)}%`); else if (/load/.test(m.status)) step(T('Загружаю распознавание — один раз, ~7 МБ…', 'Ładuję rozpoznawanie — raz, ~7 MB…')); },
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1', user_defined_dpi: '300' });
    const words = r => { const out = []; for (const b of r.data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) out.push({ t: w.text, c: w.confidence, ...w.bbox }); return out; };
    const r1 = await worker.recognize(gray, { rotateAuto: true }, { blocks: true });
    pass = 2;
    const r2 = await worker.recognize(bin, { rotateRadians: r1.data.rotateRadians || 0 }, { blocks: true });
    return C.ocrSheet(C.ocrMerge(words(r1), words(r2)));
  } finally { worker.terminate(); }
}
// Фото проверяем по содержимому, а не по расширению: JPEG, PNG, WebP, HEIC; до 25 МБ.
async function imageKind(file) {
  if (!file || file.size > 25e6 || file.size < 100) return '';
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer()), ascii = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
  if (b[0] === 0x89 && ascii(1, 3) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
  if (ascii(4, 4) === 'ftyp' && /^(heic|heix|hevc|heif|mif1|msf1|avif)$/.test(ascii(8, 4))) return 'heic';
  return '';
}
async function svPhoto(file) {
  sv.err = ''; sv.photo = null;
  if (!(await imageKind(file))) { haptic.err(); sv.err = file && file.size > 25e6 ? T('Фото больше 25 МБ — сделай снимок поменьше.', 'Zdjęcie ma ponad 25 MB — zrób mniejsze.') : T('Это не фото (нужен JPEG, PNG, WebP или HEIC).', 'To nie jest zdjęcie (potrzebny JPEG, PNG, WebP lub HEIC).'); const fi = $('sv-file'); if (fi) fi.value = ''; return renderStats(); }
  sv.busy = T('Загружаю распознавание…', 'Ładuję rozpoznawanie…'); renderStats();
  const step = t => { sv.busy = t; const b = document.querySelector('[data-act="sv-photo"]'); if (b) b.textContent = t; };
  try {
    const r = await ocrRead(file, step);
    const sts = Object.keys(r.rows);
    if (!sts.length) { sv.err = T('Не разобрал таблицу. Сними ближе и ровнее, чтобы таблица заняла весь кадр, без бликов.', 'Nie odczytałem tabeli. Zrób zdjęcie bliżej i prosto, żeby tabela wypełniła kadr, bez odblasków.'); haptic.err(); return; }
    sv.rows = {};
    for (const [st, x] of Object.entries(r.rows)) sv.rows[st] = { p: String(x.peaks), h: hms(x.hours), b: x.bonus === null ? '' : money(x.bonus).replace(/\s/g, '') };
    if (r.from) sv.from = r.from;
    if (r.to) sv.to = r.to;
    if (r.incidents !== null) sv.inc = String(r.incidents);
    if (r.indirect !== null) sv.ind = money(r.indirect).replace(/\s/g, '');
    if (r.cross !== null) sv.ct = money(r.cross).replace(/\s/g, '');
    if (r.total !== null) sv.sum = money(r.total).replace(/\s/g, '');
    if (C.SHEET_ST.slice(SV_MAIN).some(([st]) => sv.rows[st])) sv.more = true;
    const name = st => C.SHEET_ST.find(x => x[0] === st)[1];
    sv.photo = { n: sts.length, ok: sts.filter(st => r.rows[st].ok).map(name),
      check: sts.filter(st => !r.rows[st].ok).map(st => r.rows[st].why === 'norm' ? `${name(st)} (${T('норма в таблице', 'norma w tabeli')} ${r.rows[st].normSheet})` : name(st)),
      skip: r.skipped, period: !!(r.from && r.to) };
    haptic.ok();
  } catch (e) {
    console.error('ocr', e); haptic.err();
    sv.err = e && e.message === 'ocr-load' ? T('Не загрузилось распознавание — проверь интернет и попробуй ещё раз.', 'Nie załadowało się rozpoznawanie — sprawdź internet i spróbuj ponownie.')
      : T('Не получилось прочитать фото. Попробуй другой снимок или впиши числа руками.', 'Nie udało się odczytać zdjęcia. Spróbuj innego zdjęcia albo wpisz liczby ręcznie.');
  } finally { sv.busy = false; renderStats(); const fi = $('sv-file'); if (fi) fi.value = ''; }
}

// Дни для раскладки: смены по графику (без отпуска и пропусков), иначе дни
// с записями, иначе все дни периода. Будущие дни не берём.
function svDays(per) {
  const today = C.iso(new Date()), days = [];
  for (let d = per.from; d <= per.last && d <= today; d = C.addDays(d, 1)) days.push(d);
  const work = days.filter(d => { const mk = d.slice(0, 7), n = +d.slice(8), p = plan(mk); return p && p.days[n] && !DB.urlop[mk]?.[n] && !DB.absent[mk]?.[n]; });
  const withE = days.filter(d => DB.entries.some(e => e.shiftDate === d));
  return work.length ? work : withE.length ? withE : days;
}
function svAdd() {
  const { per, res } = svData(); if (per.err) return toast(per.err);
  const add = res.filter(r => r.mode === 'add'); if (!add.length) return;
  const days = svDays(per);
  if (!days.length) return toast(T('В периоде нет прошедших дней', 'W okresie nie ma minionych dni'));
  const over = add.find(r => r.h > days.length * 16);
  if (over) return toast(T(`${svName(over.st)}: ${hm(over.h)} — больше, чем ${days.length} ${P(days.length, 'смена|смены|смен', 'zmiana|zmiany|zmian')} в периоде. Проверь даты.`, `${svName(over.st)}: ${hm(over.h)} — więcej niż ${days.length} ${P(days.length, 'zmiana|zmiany|zmian', 'zmiana|zmiany|zmian')} w okresie. Sprawdź daty.`));
  const load = {}; DB.entries.forEach(e => { if (days.includes(e.shiftDate)) load[e.shiftDate] = (load[e.shiftDate] || 0) + e.hours; });
  const parts = C.sheetSpread(add.map(r => ({ st: r.st, peaks: Math.round(r.p), hours: r.h })), days, 8, load);
  const ids = new Set(DB.entries.map(e => e.id)), at = new Date().toTimeString().slice(0, 5);
  let id = Date.now();
  parts.forEach(x => { while (ids.has(id)) id++; ids.add(id);
    DB.entries.push({ id, station: x.station, shiftDate: x.day, peaks: x.peaks, hours: x.hours, from: '', to: '', addedAt: at, src: 'sheet' }); });
  save(); haptic.ok(); pushRank(); renderStats();
  toast(`${T('Дописано', 'Dopisano')}: ${add.map(r => C.ST[r.st].name).join(', ')} — ${parts.length} ${P(parts.length, 'запись|записи|записей', 'wpis|wpisy|wpisów')}`);
}

function setSlipGot(id, day) {
  const s = DB.slips.find(x => x.id === id); if (!s) return;
  s.gotOn = RE_DAY.test(day) && day <= C.iso(new Date()) ? day : '';
  save(); reportPay(s); haptic.pick();
  if (s.gotOn) toast(`${T('Отмечено: пришла', 'Zaznaczono: wpłynęła')} ${dayLong(s.gotOn)}`);
  renderOdcinek();
}

// ═════════════════════ ЕЩЁ ═════════════════════
async function renderRating() {
  const m = STATE.rankMonth || C.monthKey(new Date());
  $('rank-month').textContent = mLabel(m);
  const wrap = $('rank-list'); wrap.innerHTML = `<div class="empty">${T('Загружаю…', 'Wczytuję…')}</div>`;
  try {
    const q = cols => fetch(`${CFG.SB_URL}/rest/v1/leaderboard?month=eq.${m}&order=bonus.desc&limit=100&select=${cols}`,
      { headers: { apikey: CFG.SB_KEY, Authorization: 'Bearer ' + CFG.SB_KEY } });
    let r = await q('pub,name,emoji,bonus,peaks,shifts,ppc,team,grp,st');
    if (r.status === 400 || r.status === 401) r = await q('pub,name,emoji,bonus,peaks,shifts,ppc,team,grp');   // база ещё без станций
    if (r.status === 400 || r.status === 401) r = await q('pub,name,emoji,bonus,peaks,shifts,ppc');            // и без колонок смены
    if (!r.ok) throw 0;
    const rows = await r.json();
    if (!rows.length) { wrap.innerHTML = `<div class="empty"><b>${T('Пока никого', 'Na razie nikogo')}</b>${T('Запиши смену — и окажешься в таблице.', 'Zapisz zmianę — i trafisz do tabeli.')}</div>`; return; }
    const medal = ['🥇', '🥈', '🥉'];
    STATE.rankRows = rows;
    // админ: фильтр по смене и сводка — сколько человек и сумма премий
    const tf = STATE.admin && TEAM_COL[STATE.rankTeam] ? STATE.rankTeam : '';
    const shown = rows.map((x, i) => [x, i]).filter(([x]) => !tf || x.team === tf);
    const adm = STATE.admin ? `<div class="rk-adm"><div class="chips">${['', 'dark', 'orange', 'green'].map(k => `<button class="chip${tf === k ? ' on' : ''}" data-act="rank-team" data-v="${k}">${k ? esc(teamMeta(k).label) : T('Все', 'Wszyscy')}</button>`).join('')}</div>
      <small>🛡 ${shown.length} ${P(shown.length, 'человек|человека|человек', 'osoba|osoby|osób')} · ${money(shown.reduce((s, [x]) => s + (+x.bonus || 0), 0))} zł · ${T('нажми на человека — ник, аккаунт, записи', 'kliknij osobę — nick, konto, wpisy')}</small></div>` : '';
    wrap.innerHTML = adm + shown.map(([x, i]) => { const me = !!STATE.pub && x.pub === STATE.pub, ro = roleOf(x.st); return `
      <button class="strow rk-row${me ? ' me-row' : ''}" data-act="rank-who" data-i="${i}"><span class="rk">${i < 3 ? medal[i] : i + 1}</span>
        <span class="strow-b"><span class="rk-name"><b>${esc(x.emoji || '👷')} ${esc(x.name || T('Аноним', 'Anonim'))}${me ? T(' (ты)', ' (ty)') : ''}</b>${teamTag(x.team, x.grp)}</span>${ro ? `<span class="rk-role">${ro.ic} ${ro.name} · ${ro.st.map(k => C.ST[k].name).join(', ')}</span>` : ''}<small>${int(x.peaks)} ${T('шт', 'szt.')}, ${int(x.shifts)} ${P(+x.shifts || 0, 'смена|смены|смен', 'zmiana|zmiany|zmian')}, ${T('темп', 'tempo')} ${h1(x.ppc)}</small></span>
        <span class="strow-r">${money(x.bonus)}<small>zł</small></span></button>`; }).join('');
  } catch { wrap.innerHTML = `<div class="empty"><b>${T('Нет связи с базой', 'Brak połączenia z bazą')}</b>${T('Проверь интернет и открой раздел снова.', 'Sprawdź internet i otwórz sekcję ponownie.')}</div>`; }
}

// Роль по записям: где больше часов, тот и есть. Не полное название станции,
// а общее слово: OS, AT (PA), SIO — упаковщик; Consolidation place (PLC), OS PLC —
// плейсер; Picking (PC, PI) — пикер; приёмка и загрузка — отдельно.
const ROLES = () => [
  { id: 'pack', ic: '📦', name: T('Упаковщик', 'Pakowacz'), st: ['os', 'pa', 'sio'] },
  { id: 'place', ic: '🗄', name: T('Плейсер', 'Placer'), st: ['plc', 'op'] },
  { id: 'pick', ic: '🛒', name: T('Пикер', 'Picker'), st: ['pc', 'pi'] },
  { id: 'recv', ic: '📥', name: T('Приёмка', 'Przyjęcie'), st: ['hr', 'dp', 'rod', 'pod'] },
  { id: 'load', ic: '🚛', name: T('Загрузка', 'Załadunek'), st: ['zk'] },
];
function roleOf(st) {
  if (!st || typeof st !== 'object') return null;
  const hrs = k => +(st[k] && st[k].h) || 0;
  const best = ROLES().map(r => ({ ...r, h: r.st.reduce((s, k) => s + hrs(k), 0) })).sort((a, b) => b.h - a.h)[0];
  if (!best || !(best.h > 0)) return null;
  return { ...best, st: best.st.filter(k => hrs(k) > 0).sort((a, b) => hrs(b) - hrs(a)).slice(0, 2) };
}
// Окно человека: по станциям — доля часов и темп; штуки примерно (до сотен),
// премию по станциям не показываем — видно, кто как работает, но не всё.
function rankWho(x) {
  const st = x.st && typeof x.st === 'object' ? x.st : null, ro = roleOf(st);
  const rows = st ? Object.entries(st).filter(([k, v]) => C.ST[k] && v && v.h > 0).sort((a, b) => b[1].h - a[1].h) : [];
  const H = rows.reduce((s, [, v]) => s + v.h, 0) || 1, about = n => n < 100 ? T('до 100', 'do 100') : `~${int(Math.round(n / 100) * 100)}`;
  sheet(`<div class="who-h"><span class="who-av">${esc(x.emoji || '👷')}</span><div><h3>${esc(x.name || T('Аноним', 'Anonim'))}</h3>
      <small>${ro ? `${ro.ic} ${ro.name}` : T('роль пока не видна', 'rola jeszcze niewidoczna')}${x.team ? ` · ${esc(teamMeta(x.team).label)}${x.grp ? ' ' + esc(x.grp) : ''}` : ''}</small></div></div>
    ${rows.length ? `<div class="who-st">${rows.map(([k, v]) => `<div class="who-r"><span class="st-tag" style="background:${C.ST[k].col}">${C.ST[k].name}</span>
        <div class="who-b"><div class="who-l"><b>${esc(C.ST[k].full)}</b><span>${T('темп', 'tempo')} <b>${h1(v.p / v.h)}</b>/${T('ч', 'h')}</span></div>
        <div class="who-bar"><i style="width:${Math.max(4, Math.round(v.h / H * 100))}%"></i></div>
        <small>${Math.round(v.h / H * 100)}% ${T('времени', 'czasu')} · ${about(v.p)} ${T('шт', 'szt.')} · ${T('норма', 'norma')} ${C.ST[k].norm}</small></div></div>`).join('')}</div>
      <p class="hint">${T('Видно не всё: штуки округлены до сотен, премия по станциям скрыта.', 'Nie widać wszystkiego: sztuki zaokrąglone do setek, premia za stanowiska ukryta.')}</p>`
      : `<p>${T('Человек ещё не обновил трекер — станции появятся, когда он откроет приложение.', 'Ta osoba jeszcze nie zaktualizowała trackera — stanowiska pojawią się, gdy otworzy aplikację.')}</p>`}
    ${STATE.admin ? `<div class="who-adm" id="who-adm">${x.pub ? `<p class="hint">${T('Загружаю данные для админа…', 'Wczytuję dane dla admina…')}</p>` : `<p class="hint">${T('У строки нет id — человек давно не открывал трекер.', 'Wiersz nie ma id — osoba dawno nie otwierała trackera.')}</p>`}</div>` : ''}
    <div class="stack"><button class="btn btn-ghost btn-wide" data-act="sheet-close">${T('Закрыть', 'Zamknij')}</button></div>`);
  if (STATE.admin && x.pub) whoAdmin(x);
}

// ── только для админа: кто стоит за строкой рейтинга ──
// Сервер отвечает лишь админу (403 остальным). Здесь — ник и ссылка на аккаунт,
// Telegram ID, склад и смена из бота, точные числа месяца, записи по дням и
// прошлые месяцы. Номер работника и дата начала работы остаются на телефоне человека.
async function whoAdmin(x) {
  const box = () => $('who-adm');
  const m = STATE.rankMonth || C.monthKey(new Date());
  let j;
  try { j = await api('rank_who', { month: m, pub: x.pub }); }
  catch (e) { if (box()) box().innerHTML = `<p class="hint">${e.status === 403 ? T('Только для администраторов.', 'Tylko dla administratorów.') : e.status === 404 ? T('Строка не найдена — рейтинг обновился, открой раздел снова.', 'Nie znaleziono wiersza — ranking się zmienił, otwórz sekcję ponownie.') : T('Нет связи с сервером.', 'Brak połączenia z serwerem.')}</p>`; return; }
  if (!box()) return;
  const u = j.user || {}, r = j.row || {}, uname = /^[A-Za-z0-9_]{4,40}$/.test(u.username || '') ? u.username : /^[A-Za-z0-9_]{4,40}$/.test(j.consent?.tg_username || '') ? j.consent.tg_username : '';
  const dt = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? `${d.getDate()} ${MONTHS_GEN[d.getMonth()]} ${d.getFullYear()}` : '—'; };
  const wh = WAREHOUSES.find(w => w.id === u.warehouse);
  const kv = (k, v) => `<div class="adm-kv"><span>${k}</span><b>${v}</b></div>`;
  const hU = T('ч', 'h'), sU = T('шт', 'szt.');
  const st = r.st && typeof r.st === 'object' ? Object.entries(r.st).filter(([k, v]) => C.ST[k] && v && v.h > 0).sort((a, b) => b[1].h - a[1].h) : [];
  const by = {}; (Array.isArray(j.entries) ? j.entries : []).forEach(e => { if (C.ST[e.station] && RE_DAY.test(e.day)) (by[e.day] = by[e.day] || []).push(e); });
  const days = Object.keys(by).sort().reverse();
  const months = Array.isArray(j.months) ? j.months.filter(z => RE_MK.test(z.month)) : [];
  box().innerHTML = `<h4>🛡 ${T('Видно только админу', 'Widoczne tylko dla admina')}</h4>
    <div class="adm-card">
      ${kv('Telegram', `${esc(u.name || r.name || '—')}${uname ? ` · @${esc(uname)}` : ''}`)}
      ${kv('ID', `<span class="adm-id">${esc(j.uid)}</span>`)}
      ${kv(T('Склад, смена', 'Magazyn, zmiana'), `${wh ? esc(wh.name) : '—'} · ${u.team ? esc(teamMeta(u.team).label) + (u.grp ? ' ' + esc(u.grp) : '') : '—'}`)}
      ${kv(T('В боте с', 'W bocie od'), `${dt(u.started_at)}${u.active === false ? ` · <span class="bad">${T('заблокировал бота', 'zablokował bota')}</span>` : ''}`)}
      ${kv(T('Согласие', 'Zgoda'), j.consent ? `v${esc(j.consent.version)} · ${dt(j.consent.accepted_at)}` : '—')}
      ${kv(T('Трекер обновлён', 'Tracker zaktualizowany'), dt(r.updated_at))}
      <div class="adm-btns">
        ${uname ? `<button class="btn btn-acc" data-act="open-tg" data-u="${esc(uname)}">✈️ ${T('Открыть аккаунт', 'Otwórz konto')}</button>` : ''}
        <button class="btn btn-ghost" data-act="copy-txt" data-v="${esc(j.uid)}">📋 ${T('Скопировать ID', 'Kopiuj ID')}</button>
      </div>
      <p class="hint">${uname ? '' : T('Ника в Telegram нет — ссылку на аккаунт не построить. ', 'Brak nicku w Telegramie — nie da się zbudować linku. ')}${T(`Написать через бота: /msg ${esc(j.uid)} текст`, `Napisz przez bota: /msg ${esc(j.uid)} tekst`)}</p>
    </div>
    <h4>${T('Точно за', 'Dokładnie za')} ${mLabel(m)}</h4>
    <div class="ms-grid">
      <div class="ms-c"><span>⭐ ${T('Премия', 'Premia')}</span><b>${money(r.bonus)}</b><small>${r.pf ? '×' + fx(+r.pf) : ''}</small></div>
      <div class="ms-c"><span>📦 ${T('Пики', 'Piki')}</span><b>${int(r.peaks)}</b><small>${T('темп', 'tempo')} ${h1(r.ppc)}</small></div>
      <div class="ms-c"><span>🗓 ${T('Смен', 'Zmian')}</span><b>${int(r.shifts)}</b><small>${h1(r.hours)} ${hU}</small></div>
      ${j.indirect ? `<div class="ms-c"><span>🧭 Indirect</span><b>${money(j.indirect.amount)}</b><small>${h1(j.indirect.hours)} ${hU}</small></div>` : ''}
    </div>
    ${st.length ? `<div class="adm-st">${st.map(([k, v]) => `<div class="ent"><span class="st-tag" style="background:${C.ST[k].col}">${C.ST[k].name}</span><span class="ent-b"><b>${int(v.p)}</b>${sU}, ${h1(v.h)} ${hU}, ${T('темп', 'tempo')} ${h1(v.p / v.h)}</span></div>`).join('')}</div>` : ''}
    <h4>${T('Записи по дням', 'Wpisy według dni')}</h4>
    ${days.length ? days.map(d => { const l = by[d]; return `<div class="day"><div class="day-h"><b>${esc(dayName(d))}</b><span>${int(l.reduce((s, e) => s + +e.peaks, 0))} ${sU}, ${h1(l.reduce((s, e) => s + +e.hours, 0))} ${hU}</span></div>
      ${l.map(e => `<div class="ent"><span class="st-tag" style="background:${C.ST[e.station].col}">${C.ST[e.station].name}</span><span class="ent-b"><b>${int(e.peaks)}</b>${sU}, ${h1(e.hours)} ${hU}${RE_HM.test(e.t_from || '') && RE_HM.test(e.t_to || '') ? `, ${e.t_from}–${e.t_to}` : ''}${e.admin_at ? ` · ✎ ${T('исправлено админом', 'poprawione przez admina')}` : ''}</span></div>`).join('')}</div>`; }).join('')
      : `<p class="hint">${T('Записей за месяц на сервере нет.', 'Brak wpisów za miesiąc na serwerze.')}</p>`}
    ${months.length > 1 ? `<h4>${T('По месяцам', 'Według miesięcy')}</h4><div class="adm-months">${months.map(z => `<div class="adm-kv"><span>${mLabel(z.month)}</span><b>${money(z.bonus)} zł · ${int(z.peaks)} ${sU} · ${int(z.shifts)} ${T('смен', 'zmian')}</b></div>`).join('')}</div>` : ''}`;
}

// Маленький бейдж смены в рейтинге: точка цвета смены + «DARK A». Не переносится,
// имя рядом обрезается многоточием — строка не разъезжается на узком экране.
function teamTag(team, grp) {
  if (!TEAM_COL[team]) return '';
  const label = teamMeta(team).label + (/^[A-F]$/.test(grp || '') ? ' ' + grp : '');
  return `<span class="tm-tag" style="--tc:${TEAM_COL[team]}" title="${T('Смена', 'Zmiana')} ${esc(label)}">${esc(label)}</span>`;
}

// Итоги месяца: всё, что влияет на деньги, — смены, отпуск, пропуски,
// праздники, сверхурочные, ночные, пики и премия с обецностью.
function monthStats(mk) {
  const p = plan(mk), a = autoHours(mk), cur = mk === C.monthKey(new Date());
  let scheduled = 0, urlopDays = 0;
  if (p) for (const [d, span] of Object.entries(p.days)) if (span) { scheduled++; if (DB.urlop[mk]?.[d]) urlopDays++; }
  const urlopMarked = Object.keys(DB.urlop[mk] || {}).length;
  const live = DB.entries.some(e => e.shiftDate.slice(0, 7) === mk);
  const snap = live ? C.monthSnapshot(DB.entries, mk) : DB.archive[mk] || null;
  const base = snap ? snap.bonus : 0, pf = C.premiumFactor(a.absences), ind = indAmount(mk), ct = ctAmount(mk);
  const ov = DB.ovt.filter(o => o.date.slice(0, 7) === mk);
  // Вся сумма за месяц: сохранённый расчёт кошелька, иначе расчёт по графику и отметкам
  const saved = DB.wallet.hist.find(h => h.month === mk);
  let pay;
  if (saved) pay = { netto: saved.netto, brutto: saved.brutto, src: saved.slip ? 'slip' : 'saved' };
  else {
    const inp = DB.wallet.cur && DB.wallet.cur.month === mk ? DB.wallet.cur.inp : (DB.wallet.draft && DB.wallet.draft.month === mk ? DB.wallet.draft : autoInp(mk));
    const r = C.salary(salaryInput(inp));
    pay = { netto: r.netto, brutto: r.brutto, src: DB.wallet.cur && DB.wallet.cur.month === mk ? 'saved' : 'est' };
  }
  return { mk, cur, has: !!p, scheduled, worked: a.shifts, hours: a.hours, night: a.night,
    urlopDays: p ? urlopDays : urlopMarked, urlopHours: a.urlop, absences: a.absences,
    holidays: p ? Object.keys(p.holidays).length : 0,
    ovtHours: ov.reduce((s, o) => s + o.hours, 0), ovt50: a.o50, ovt100: a.o100,
    peaks: snap ? snap.peaks : 0, ppc: snap ? snap.ppc : 0, base, pf, ind, ct, premium: C.r2((base + ind + ct) * pf), pay };
}

function renderArchive() {
  const now = C.monthKey(new Date());
  const keys = new Set([now, ...Object.keys(DB.archive), ...Object.keys(DB.urlop), ...Object.keys(DB.absent),
    ...DB.ovt.map(o => o.date.slice(0, 7)), ...DB.wallet.hist.map(h => h.month)]);
  const ms = [...keys].filter(m => RE_MK.test(m) && m <= now).sort().reverse().slice(0, 12);
  const hU = T('ч', 'h');
  const cell = (ic, label, val, note = '') => `<div class="ms-c"><span>${ic} ${label}</span><b>${val}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  $('archive-list').innerHTML = ms.map(m => {
    const t = monthStats(m);
    return `<div class="card mcard">
      <div class="mcard-h"><div><b>${mLabel(m)}</b>${t.cur ? `<span class="ms-live">${T('идёт', 'trwa')}</span>` : ''}</div>
        <div class="mcard-v">${money(t.pay.netto)}<small>${T('zł на руки', 'zł na rękę')}${t.pay.src === 'est' ? T(', расчёт', ', wyliczenie') : t.pay.src === 'slip' ? `, odcinek ${slipIc(m)}` : ''}</small><small>${T('брутто', 'brutto')} ${money(t.pay.brutto)}</small></div></div>
      <div class="ms-grid">
        ${cell('🗓', T('Смен', 'Zmian'), t.has ? `${t.worked}` : '—', t.has ? `${T('по графику', 'w grafiku')} ${t.scheduled}, ${h1(t.hours)} ${hU}` : T('графика нет', 'brak grafiku'))}
        ${cell('🏖', T('Отпуск', 'Urlop'), t.urlopDays ? `${t.urlopDays} ${P(t.urlopDays, 'день|дня|дней', 'dzień|dni|dni')}` : '—', t.urlopHours ? `${h1(t.urlopHours)} ${hU}` : '')}
        ${cell('⚠️', T('Пропуски', 'Nieobecności'), `${t.absences}`, `${T('премия', 'premia')} ×${fx(t.pf)}`)}
        ${cell('⏱', T('Доп. часы', 'Nadgodziny'), t.ovtHours ? `${h1(t.ovtHours)} ${hU}` : '—', t.ovtHours ? [t.ovt50 ? `+50% ${h1(t.ovt50)} ${hU}` : '', t.ovt100 ? `+100% ${h1(t.ovt100)} ${hU}` : ''].filter(Boolean).join(', ') : '')}
        ${cell('🌙', T('Ночных', 'Nocnych'), t.night ? `${h1(t.night)} ${hU}` : '—')}
        ${cell('🎉', T('Праздники', 'Święta'), t.holidays ? `${t.holidays}` : '—')}
        ${cell('📦', T('Пики', 'Piki'), t.peaks ? int(t.peaks) : '—', t.peaks ? `${T('темп', 'tempo')} ${h1(t.ppc)}` : '')}
        ${cell('⭐', T('Премия', 'Premia'), t.premium ? money(t.premium) : '—', premHow(t.base, t.ind, t.ct, t.pf))}
        ${cell('🧾', T('Вычеты', 'Potrącenia'), money(Math.max(0, t.pay.brutto - t.pay.netto)), T('ZUS, здоровье, PIT', 'ZUS, zdrowotna, PIT'))}
      </div>
      <button class="arch-open" data-act="arch-month" data-m="${m}"><span>📅 ${T('Записи по дням', 'Wpisy według dni')}</span><small>${archCount(m)}${archEditable(m) ? T(' · можно исправить', ' · można poprawić') : ''}</small><i aria-hidden="true">›</i></button></div>`;
  }).join('') || `<div class="empty"><b>${T('Пока пусто', 'Na razie pusto')}</b>${T('Итоги появятся, когда начнёшь записывать смены.', 'Podsumowania pojawią się, gdy zaczniesz zapisywać zmiany.')}</div>`;
}

// ── архив по дням ──
// Месяц открывается списком дней; день — записями: станция, штуки, часы, время.
// Текущий и прошлый месяц можно исправить: поменять, удалить, дописать.
// Старше — только смотреть. Если на телефоне от месяца остался только итог
// (записи удалялись до этого обновления), берём свои записи с сервера.
const archEditable = mk => { const cm = C.monthKey(new Date()); return mk <= cm && mk >= C.addMonths(cm, -1); };
const monthEntries = mk => DB.entries.filter(e => e.shiftDate.slice(0, 7) === mk);
function archCount(mk) {
  const es = monthEntries(mk), n = new Set(es.map(e => e.shiftDate)).size;
  return n ? `${n} ${P(n, 'день|дня|дней', 'dzień|dni|dni')}, ${es.length} ${P(es.length, 'запись|записи|записей', 'wpis|wpisy|wpisów')}` : DB.archive[mk]?.shifts ? T('дни загрузятся с сервера', 'dni pobiorą się z serwera') : T('нет записей', 'brak wpisów');
}
// Записи месяца поменялись: итог в архиве, рейтинг и записи на сервере — за тот же месяц.
function entriesChanged(mk) {
  if (mk < C.monthKey(new Date())) DB.archive[mk] = C.monthSnapshot(DB.entries, mk);
  save(); pushRank(mk);
}
// Свои записи месяца с сервера. Только если на телефоне их нет — иначе телефон главный.
async function archFetch(mk) {
  STATE.archGot = STATE.archGot || {};
  if (monthEntries(mk).length || STATE.archGot[mk] === 'ok') return 'ok';
  if (!STATE.verified) return 'off';
  try {
    const j = await api('peaks_mine', { month: mk });
    const ids = new Set(DB.entries.map(e => e.id));
    (Array.isArray(j.entries) ? j.entries : []).forEach(x => {
      const id = Number(x.id), h = Number(x.hours), p = Math.round(Number(x.peaks));
      if (!Number.isSafeInteger(id) || ids.has(id) || !C.ST[x.station] || !RE_DAY.test(x.day) || x.day.slice(0, 7) !== mk || !(p > 0 && p <= 100000) || !(h > 0 && h <= 24)) return;
      ids.add(id);
      DB.entries.push({ id, station: x.station, shiftDate: x.day, peaks: p, hours: h, from: RE_HM.test(x.from) ? x.from : '', to: RE_HM.test(x.to) ? x.to : '', addedAt: RE_HM.test(x.added) ? x.added : '' });
    });
    if (monthEntries(mk).length && mk < C.monthKey(new Date())) DB.archive[mk] = C.monthSnapshot(DB.entries, mk);
    save(); STATE.archGot[mk] = 'ok'; return 'ok';
  } catch { return 'err'; }
}
// Править прошлый месяц можно, только когда его записи есть на телефоне или
// сервер ответил: иначе отправка месяца затёрла бы на сервере то, чего телефон не видел.
const archCanEdit = mk => archEditable(mk) && (monthEntries(mk).length > 0 || mk === C.monthKey(new Date()) || STATE.archGot?.[mk] === 'ok');

async function archMonth(mk) {
  STATE.archMk = mk;
  const draw = (note = '') => {
    const es = monthEntries(mk), by = {};
    es.forEach(e => (by[e.shiftDate] = by[e.shiftDate] || []).push(e));
    const days = Object.keys(by).sort(), t = monthStats(mk), can = archCanEdit(mk), hU = T('ч', 'h'), sU = T('шт', 'szt.');
    sheet(`<h3>${mLabel(mk)}</h3>
      <div class="ms-grid">
        <div class="ms-c"><span>📦 ${T('Пики', 'Piki')}</span><b>${t.peaks ? int(t.peaks) : '—'}</b><small>${t.peaks ? `${T('темп', 'tempo')} ${h1(t.ppc)}` : ''}</small></div>
        <div class="ms-c"><span>🗓 ${T('Дней', 'Dni')}</span><b>${days.length || '—'}</b><small>${es.length ? `${h1(es.reduce((s, e) => s + e.hours, 0))} ${hU}` : ''}</small></div>
        <div class="ms-c"><span>⭐ ${T('Премия', 'Premia')}</span><b>${t.premium ? money(t.premium) : '—'}</b><small>×${fx(t.pf)}</small></div>
      </div>
      ${note}
      ${days.length ? `<div class="arch-days">${days.map(d => { const l = by[d]; return `<button class="strow arch-day" data-act="arch-day" data-d="${d}">
          <span class="arch-dn"><b>${+d.slice(8)}</b><small>${WD[new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8)).getDay()]}</small></span>
          <span class="strow-b"><span class="arch-tags">${[...new Set(l.map(e => e.station))].map(k => `<span class="st-tag" style="background:${C.ST[k].col}">${C.ST[k].name}</span>`).join('')}</span>
            <small>${int(l.reduce((s, e) => s + e.peaks, 0))} ${sU}, ${h1(l.reduce((s, e) => s + e.hours, 0))} ${hU}${l.some(e => e.src === 'sheet') ? T(', из таблицы', ', z tabeli') : ''}</small></span><i class="arch-go" aria-hidden="true">›</i></button>`; }).join('')}</div>`
        : `<p class="hint">${DB.archive[mk] ? T('Записей по дням за этот месяц нет — сохранился только итог.', 'Brak wpisów według dni za ten miesiąc — zachowało się tylko podsumowanie.') : T('За этот месяц записей нет.', 'Brak wpisów za ten miesiąc.')}</p>`}
      <div class="stack">${can ? `<button class="btn btn-acc btn-wide" data-act="arch-edit" data-m="${mk}">+ ${T('Дописать день', 'Dopisz dzień')}</button>` : ''}
        <button class="btn btn-ghost btn-wide" data-act="sheet-close">${T('Закрыть', 'Zamknij')}</button></div>
      <p class="hint">${can ? T('Нажми на день — увидишь станции и сможешь исправить. Премия, итоги и рейтинг за месяц пересчитаются.', 'Kliknij dzień — zobaczysz stanowiska i poprawisz. Premia, podsumowanie i ranking za miesiąc się przeliczą.')
        : archEditable(mk) ? T('Исправить можно, когда трекер подтверждён и есть связь: сначала заберём записи с сервера.', 'Poprawić można, gdy tracker jest potwierdzony i jest internet: najpierw pobierzemy wpisy z serwera.')
        : T('Исправлять можно текущий и прошлый месяц, этот — только смотреть.', 'Poprawiać można bieżący i poprzedni miesiąc, ten — tylko podgląd.')}</p>`);
  };
  if (!monthEntries(mk).length && (DB.archive[mk] || archEditable(mk)) && STATE.archGot?.[mk] !== 'ok') {
    draw(`<p class="hint">${T('Ищу свои записи на сервере…', 'Szukam swoich wpisów na serwerze…')}</p>`);
    const r = await archFetch(mk);
    if (STATE.archMk !== mk || $('sheet-bg').hidden) return;
    draw(r === 'err' ? `<p class="hint bad">${T('Сервер не ответил — попробуй позже.', 'Serwer nie odpowiedział — spróbuj później.')}</p>` : '');
  } else draw();
}

function archDay(d) {
  const mk = d.slice(0, 7), es = DB.entries.filter(e => e.shiftDate === d), can = archCanEdit(mk), hU = T('ч', 'h'), sU = T('шт', 'szt.');
  sheet(`<button class="link arch-back" data-act="arch-month" data-m="${mk}">‹ ${mLabel(mk)}</button>
    <h3>${esc(dayName(d))}</h3>
    ${es.length ? `<div class="day">${es.map(e => { const c = C.calc(e.station, e.peaks, e.hours); return `<div class="ent"><span class="st-tag" style="background:${C.ST[e.station].col}">${C.ST[e.station].name}</span>
        <span class="ent-b"><b>${int(e.peaks)}</b>${sU}, ${h1(e.hours)} ${hU}${e.from ? `, ${e.from}–${e.to}` : ''}<br>${esc(C.ST[e.station].full)} · ${T('темп', 'tempo')} ${h1(c.pph)} · ${T('сверх нормы', 'ponad normę')} ${int(c.above)}${e.src === 'sheet' ? ` · ${T('из таблицы', 'z tabeli')}` : ''}</span>
        ${can ? `<button class="x arch-ed" data-act="arch-edit" data-id="${e.id}" aria-label="${T('Изменить', 'Zmień')}">✎</button><button class="x" data-act="arch-del" data-id="${e.id}" aria-label="${T('Удалить запись', 'Usuń wpis')}">×</button>` : ''}</div>`; }).join('')}</div>`
      : `<p class="hint">${T('Записей за этот день нет.', 'Brak wpisów za ten dzień.')}</p>`}
    <div class="stack">${can ? `<button class="btn btn-acc btn-wide" data-act="arch-edit" data-d="${d}">+ ${T('Добавить станцию в этот день', 'Dodaj stanowisko w tym dniu')}</button>` : ''}
      <button class="btn btn-ghost btn-wide" data-act="arch-month" data-m="${mk}">${T('К месяцу', 'Do miesiąca')}</button></div>`);
}

// Форма записи: изменить (id) или новая (день или весь месяц на выбор).
function archEdit(o) {
  const e = o.id ? DB.entries.find(x => x.id === +o.id) : null;
  const mk = e ? e.shiftDate.slice(0, 7) : o.d ? o.d.slice(0, 7) : o.m;
  if (!mk || !archCanEdit(mk)) return;
  const today = C.iso(new Date()), last = `${mk}-${String(C.daysInMonth(mk)).padStart(2, '0')}`;
  const day = e ? e.shiftDate : o.d || (today.slice(0, 7) === mk ? today : last);
  const stSel = e ? e.station : STATE.curSt;
  STATE.archForm = { id: e ? e.id : 0, mk };
  sheet(`<button class="link arch-back" data-act="${e || o.d ? 'arch-day' : 'arch-month'}" data-d="${day}" data-m="${mk}">‹ ${T('Назад', 'Wstecz')}</button>
    <h3>${e ? T('Исправить запись', 'Popraw wpis') : T('Новая запись', 'Nowy wpis')}</h3>
    <div class="arch-form">
      <label class="field"><span>${T('День смены', 'Dzień zmiany')}</span><input class="in" type="date" id="ae-d" value="${day}" min="${mk}-01" max="${last < today ? last : today}"></label>
      <label class="field"><span>${T('Станция', 'Stanowisko')}</span><select class="in" id="ae-st">${Object.keys(C.ST).map(k => `<option value="${k}"${k === stSel ? ' selected' : ''}>${C.ST[k].name} — ${esc(C.ST[k].full)}</option>`).join('')}</select></label>
      <div class="grid2">
        <label class="field"><span>${T('Пики, штук', 'Piki, sztuk')}</span><input class="in" type="number" inputmode="numeric" min="1" max="100000" id="ae-p" value="${e ? e.peaks : ''}" placeholder="380"></label>
        <label class="field"><span>${T('Часов', 'Godzin')}</span><input class="in" type="text" inputmode="decimal" maxlength="5" id="ae-h" value="${e ? String(e.hours).replace('.', ',') : ''}" placeholder="7,5"></label>
      </div>
      <div class="grid2">
        <label class="field"><span>${T('Начало (необязательно)', 'Początek (opcjonalnie)')}</span><input class="in" type="time" id="ae-f" value="${e ? e.from : ''}"></label>
        <label class="field"><span>${T('Конец', 'Koniec')}</span><input class="in" type="time" id="ae-o" value="${e ? e.to : ''}"></label>
      </div>
      <p class="hint bad" id="ae-err" hidden></p>
    </div>
    <div class="stack"><button class="btn btn-acc btn-wide" data-act="arch-save">${T('Сохранить', 'Zapisz')}</button></div>`);
}
function archSave() {
  const f = STATE.archForm; if (!f || !archCanEdit(f.mk)) return;
  const err = t => { const el = $('ae-err'); el.textContent = t; el.hidden = false; haptic.err(); };
  const d = $('ae-d').value, st = $('ae-st').value, p = Math.round(Number($('ae-p').value)), h = qaHours($('ae-h').value);
  const from = $('ae-f').value, to = $('ae-o').value, today = C.iso(new Date());
  if (!RE_DAY.test(d) || d.slice(0, 7) !== f.mk || d > today) { const mi = `${MONTHS_IN[+f.mk.slice(5) - 1]} ${f.mk.slice(0, 4)}`; return err(T(`Дата — только в ${mi} и не в будущем`, `Data — tylko w ${mi} i nie w przyszłości`)); }
  if (!C.ST[st]) return err(T('Выбери станцию', 'Wybierz stanowisko'));
  if (!(p > 0 && p <= 100000)) return err(T('Пики: от 1 до 100 000', 'Piki: od 1 do 100 000'));
  if (!(h > 0 && h <= 16)) return err(T('Часы: больше 0 и до 16, например 7,5', 'Godziny: więcej niż 0 i do 16, np. 7,5'));
  const both = RE_HM.test(from) && RE_HM.test(to);
  if ((from || to) && !both) return err(T('Впиши и начало, и конец — или оставь оба пустыми', 'Wpisz początek i koniec — albo zostaw oba puste'));
  const next = { station: st, shiftDate: d, peaks: p, hours: Math.round(h * 100) / 100, from: both ? from : '', to: both ? to : '' };
  if (f.id) {
    const i = DB.entries.findIndex(x => x.id === f.id); if (i < 0) return closeSheet();
    const was = DB.entries[i]; DB.entries[i] = { ...was, ...next }; delete DB.entries[i].src;     // исправлено руками — уже не «из таблицы»
  } else {
    let id = Date.now(); while (DB.entries.some(x => x.id === id)) id++;
    DB.entries.push({ id, ...next, addedAt: new Date().toTimeString().slice(0, 5) });
  }
  entriesChanged(f.mk); haptic.ok(); STATE.archForm = null;
  toast(T('Сохранено — премия за месяц пересчитана', 'Zapisano — premia za miesiąc przeliczona'));
  renderAll(); archDay(d);
}

function renderRates() {
  const mk = C.monthKey(new Date());
  const card = ([st, cfg]) => {
    const a = C.monthAgg(DB.entries, st, mk), cur = Math.round(a.pph), maxR = cfg.tr[cfg.tr.length - 1][2];
    return `<div class="card rate-card" style="--stc:${cfg.col}"><div class="gauge-h"><b>${cfg.name}, ${esc(cfg.full)}</b><small>${T('норма', 'norma')} ${cfg.norm} ${T('в час', 'na godzinę')}${cfg.hourly ? T(', ставка за час', ', stawka za godzinę') : ''}</small></div>
      ${cfg.tr.map(([lo, hi, r]) => { const on = a.H && cur >= lo && cur <= hi; return `<div class="rate-row${on ? ' cur' : ''}"><div>${lo === 0 ? `${T('до', 'do')} ${hi}` : hi === 999 ? `${T('от', 'od')} ${lo}` : `${lo}–${hi}`} ${T('в час', 'na godz.')}${on ? T(', твой темп', ', twoje tempo') : ''}<div class="rate-bar"><i style="width:${Math.round(r / maxR * 100)}%"></i></div></div><b>${rateTxt(st, r)}</b></div>`; }).join('')}</div>`;
  };
  const all = Object.entries(C.ST);
  $('rates-list').innerHTML = `<h2 class="sec" style="margin-top:0">${T('Мои станции', 'Moje stanowiska')} <button class="link" data-act="st-edit">${T('изменить', 'zmień')}</button></h2>`
    + DB.mainSt.map(k => card([k, C.ST[k]])).join('')
    + `<h2 class="sec">${T('Дополнительно', 'Więcej')}</h2>` + all.filter(([k]) => isExtra(k)).map(card).join('')
    + `<p class="hint">${T('Премия = штуки сверх нормы × ставка по среднему темпу месяца. У ZK (Załadunek) — часы на станции × ставка за час, по Aneksowi 2/2026 с 01.06.2026.', 'Premia = sztuki ponad normę × stawka według średniego tempa miesiąca. Przy ZK (Załadunek) — godziny na stanowisku × stawka za godzinę, wg Aneksu 2/2026 od 01.06.2026.')}</p>`;
}

// Каждое правило: [значок, по-русски, пояснение, po polsku, wyjaśnienie].
const BHP = [
  { h: 'Безопасный нож', pl: 'Bezpieczna obsługa noża bezpiecznego', r: [
    ['✅', 'Только ножи от работодателя', 'Не приноси личные ножи и не используй недопущенные.', 'Tylko noże od pracodawcy', 'Nie przynoś własnych noży i nie używaj niedopuszczonych.'],
    ['✅', 'Проверь нож перед работой', 'Механизм выдвижения, лезвие, блокировка. Повреждённым не работай.', 'Sprawdź nóż przed pracą', 'Mechanizm wysuwania, ostrze, blokada. Uszkodzonym nie pracuj.'],
    ['✅', 'Режь от себя', 'Держи руку на расстоянии от лезвия, без резких движений.', 'Tnij od siebie', 'Trzymaj rękę z dala od ostrza, bez gwałtownych ruchów.'],
    ['🚫', 'Не переделывай нож', 'Не обматывай лентой, не сверли. Сломался — прекрати работу и скажи руководителю.', 'Nie przerabiaj noża', 'Nie owijaj taśmą, nie wierć. Zepsuł się — przerwij pracę i powiedz przełożonemu.']],
    warn: 'О любой травме или порезе сразу сообщи руководителю. При грубом нарушении BHP (без СИЗ, чужой нож) можно потерять право на доплату больничного до 100% и единовременную компенсацию.',
    warnPl: 'O każdym urazie lub skaleczeniu od razu powiedz przełożonemu. Przy rażącym naruszeniu BHP (bez ŚOI, cudzy nóż) można stracić prawo do dopłaty do 100% chorobowego i jednorazowe odszkodowanie.' },
  { h: 'Химия на складе', pl: 'Produkty chemiczne na magazynie', r: [
    ['1', 'Любое повреждение — сразу руководителю', 'Порванная упаковка, утечка, сильный запах.', 'Każde uszkodzenie — od razu do przełożonego', 'Rozdarte opakowanie, wyciek, silny zapach.'],
    ['2', 'Ничего не делай без решения руководителя', 'Не трогай, не переноси, не вытирай повреждённый продукт.', 'Nic nie rób bez decyzji przełożonego', 'Nie dotykaj, nie przenoś, nie wycieraj uszkodzonego produktu.'],
    ['3', 'Изолируй место', 'Прекрати работу с продуктом и жди инструкций.', 'Odizoluj miejsce', 'Przerwij pracę z produktem i czekaj na instrukcje.'],
    ['4', 'Работай в перчатках', 'Даже с целыми упаковками химии.', 'Pracuj w rękawicach', 'Nawet z całymi opakowaniami chemii.'],
    ['5', 'Не вставляй ёмкости одна в другую', 'Это повреждает товар и вызывает утечки.', 'Nie wkładaj pojemników jeden w drugi', 'To uszkadza towar i powoduje wycieki.']],
    warn: 'Алгоритм: увидел, не трогай, огради, сообщи.', warnPl: 'Schemat: zauważ, nie dotykaj, odgrodź, zgłoś.' },
  { h: 'Основные правила BHP', pl: 'Podstawowe zasady BHP', r: [
    ['🦺', 'Жилет всегда застёгнут', 'Kamizelka musi być zawsze zapięta.', 'Kamizelka zawsze zapięta', ''],
    ['👟', 'Рабочая обувь BHP', 'Na terenie magazynu obowiązuje obuwie ochronne.', 'Obuwie ochronne BHP', 'Na terenie magazynu obowiązuje obuwie ochronne.'],
    ['💇', 'Длинные волосы собраны', 'Długie włosy muszą być spięte.', 'Długie włosy spięte', ''],
    ['🪪', 'Бейдж на шнурке с клипсой', 'Identyfikator na smyczy z klipsem bezpieczeństwa.', 'Identyfikator na smyczy', 'Smycz z klipsem bezpieczeństwa.']] },
  { h: 'Одежда: можно', pl: 'Zasady prawidłowego ubioru', r: [
    ['👕', 'Футболка с закрытыми плечами, спиной и животом', '', 'Koszulka zakrywająca ramiona, plecy i brzuch', ''], ['👖', 'Рабочие брюки узкие, целые, без цепочек', 'Шорты — минимум до колена.', 'Spodnie robocze wąskie, całe, bez łańcuszków', 'Szorty — co najmniej do kolan.'],
    ['🧥', 'Кофта застёгнута по всей длине', 'Манжеты застёгнуты, шнурки из кофты убраны.', 'Bluza zapięta na całej długości', 'Mankiety zapięte, sznurki z bluzy schowane.'], ['💍', 'Небольшие серьги без подвесок', '', 'Małe kolczyki bez wisiorków', ''],
    ['👜', 'Маленькая сумочка до A5', 'На выходе показать охране.', 'Mała torebka do A5', 'Przy wyjściu pokaż ochronie.']] },
  { h: 'Нельзя носить и вносить', pl: 'Zakazy', r: [
    ['🧢', 'Кепки, капюшоны, солнечные очки', '', 'Czapki, kaptury, okulary przeciwsłoneczne', ''], ['🧣', 'Шарфы, платки, толстые цепи, юбки и платья', '', 'Szaliki, chusty, grube łańcuchy, spódnice i sukienki', ''],
    ['🔥', 'Зажигалки, сигареты, вейпы', '', 'Zapalniczki, papierosy, e-papierosy', ''], ['🎧', 'Наушники, колонки, зарядки, чайники', '', 'Słuchawki, głośniki, ładowarki, czajniki', ''],
    ['💊', 'Лекарства и косметику', 'Ингалятор, инсулин — только сообщив руководителю.', 'Leki i kosmetyki', 'Inhalator, insulina — tylko po zgłoszeniu przełożonemu.'], ['🎒', 'Рюкзаки и большие сумки', '', 'Plecaki i duże torby', '']],
    warn: 'По просьбе охраны покажи вещи и бейдж. Выносить имущество AutoDoc Logistics запрещено.', warnPl: 'Na prośbę ochrony pokaż rzeczy i identyfikator. Wynoszenie mienia AutoDoc Logistics jest zabronione.' },
];
function renderBhp() {
  const pl = LANG === 'pl';
  $('bhp').innerHTML = BHP.map(b => `<div class="card bhp-card"><h3>${pl ? b.pl : b.h}</h3>${pl ? '' : `<div class="pl">${b.pl}</div>`}
    ${b.r.map(([i, t, s, tp, sp]) => { const tt = pl ? tp : t, ss = pl ? sp : s; return `<div class="rule"><span>${i}</span><div><b>${tt}</b>${ss ? `<p>${ss}</p>` : ''}</div></div>`; }).join('')}
    ${b.warn ? `<div class="bhp-warn">${pl ? b.warnPl : b.warn}</div>` : ''}</div>`).join('');
}

function renderNotes() {
  $('notes-list').innerHTML = DB.notes.length ? [...DB.notes].reverse().map(n => `<div class="note"><p>${esc(n.text)}<small>${esc(n.at)}</small></p><button class="x" data-act="del-note" data-id="${n.id}" aria-label="${T('Удалить заметку', 'Usuń notatkę')}">×</button></div>`).join('')
    : `<div class="empty">${T('Заметок нет.', 'Brak notatek.')}</div>`;
}

// ═════════════════════ СКРИНЬКА ═════════════════════
// Работник пишет идею, чего не хватает, ошибку или жалобу — запись уходит в базу,
// админам приходит сообщение от бота. Статус и ответ админа видны здесь же.
const BOX_KIND = () => ({
  idea:      ['💡', T('Идея', 'Pomysł'),         T('Что добавить в трекер или бота?', 'Co dodać do trackera albo bota?')],
  missing:   ['🧩', T('Не хватает', 'Brakuje'),   T('Чего не хватает в работе с трекером?', 'Czego brakuje w trackerze?')],
  bug:       ['🐞', T('Ошибка', 'Błąd'),          T('Что сломалось или считает неправильно? Где и когда?', 'Co nie działa albo liczy źle? Gdzie i kiedy?')],
  complaint: ['⚠️', T('Жалоба', 'Skarga'),        T('Что случилось? Подробности помогут разобраться.', 'Co się stało? Szczegóły pomogą to wyjaśnić.')],
});
const BOX_STATUS = () => ({ new: T('Новое', 'Nowe'), work: T('В работе', 'W realizacji'), done: T('Выполнено', 'Zrobione'), rejected: T('Отклонено', 'Odrzucone') });
const BOX_REACT = ['👍', '❤️', '🔥', '🤝', '🤔', '👀'];
const BOX_MAX = 1000;
const box = { kind: 'idea', text: '', anon: false, items: null, err: '', busy: false };
const boxAdm = { filter: 'new', items: null, counts: null, err: '', notify: true, drafts: {}, delAsk: 0 };
const boxWhen = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${fmtD(C.iso(d))} ${d.toTimeString().slice(0, 5)}`; };
const boxTag = k => { const x = BOX_KIND()[k] || BOX_KIND().idea; return `<span class="bx-kind">${x[0]} ${esc(x[1])}</span>`; };
const boxSt = s => `<span class="bx-st ${s}">${esc(BOX_STATUS()[s] || s)}</span>`;

function renderBox() {
  const K = BOX_KIND(), n = box.text.trim().length;
  if (!STATE.verified) {
    $('box').innerHTML = `<div class="empty"><b>${T('Нужно подтверждение Telegram', 'Potrzebne potwierdzenie Telegrama')}</b>${T('Открой трекер кнопкой «Трекер» в боте — тогда запись дойдёт до администраторов.', 'Otwórz tracker przyciskiem «Tracker» w bocie — wtedy wpis trafi do administratorów.')}</div>`;
    return;
  }
  $('box').innerHTML = `<div class="card bx-form">
      <p class="hint" style="margin:0 0 12px">${T('Что добавить, чего не хватает, что сломалось. Администраторы читают каждую запись, ответ придёт сюда и сообщением от бота.', 'Co dodać, czego brakuje, co nie działa. Administratorzy czytają każdy wpis, odpowiedź przyjdzie tutaj i wiadomością od bota.')}</p>
      <div class="chips bx-kinds">${Object.entries(K).map(([k, [i, t]]) => `<button class="chip${box.kind === k ? ' on' : ''}" data-act="box-kind" data-v="${k}">${i} ${esc(t)}</button>`).join('')}</div>
      <textarea class="bx-in" id="box-in" rows="4" maxlength="${BOX_MAX}" placeholder="${esc(K[box.kind][2])}" data-in="box">${esc(box.text)}</textarea>
      <div class="bx-meta"><label class="check"><input type="checkbox" data-act="box-anon" ${box.anon ? 'checked' : ''}><span>${T('Не показывать моё имя', 'Nie pokazuj mojego imienia')}</span></label><small id="box-cnt">${box.text.length}/${BOX_MAX}</small></div>
      <button class="btn btn-acc btn-wide" id="box-send" data-act="box-send" ${n >= 3 && !box.busy ? '' : 'disabled'}>${box.busy ? T('Отправляю…', 'Wysyłam…') : T('Отправить', 'Wyślij')}</button>
    </div>
    <h2 class="sec">${T('Мои записи', 'Moje wpisy')}</h2>
    <div class="list" id="box-mine">${boxMineHtml()}</div>`;
  if (box.items === null) loadBoxMine();
}
function boxMineHtml() {
  if (box.err) return `<div class="empty">${esc(box.err)}</div>`;
  if (box.items === null) return `<div class="empty">${T('Загружаю…', 'Ładuję…')}</div>`;
  if (!box.items.length) return `<div class="empty"><b>${T('Пока пусто', 'Na razie pusto')}</b>${T('Твои идеи и жалобы появятся здесь вместе с ответом.', 'Twoje pomysły i skargi pojawią się tu razem z odpowiedzią.')}</div>`;
  return box.items.map(x => `<div class="bx-item">
      <div class="bx-h">${boxTag(x.kind)}${boxSt(x.status)}</div>
      <p class="bx-body">${esc(x.body)}</p>
      <small class="bx-date">${boxWhen(x.created_at)}${x.anon ? ` · ${T('без имени', 'bez imienia')}` : ''}</small>
      ${x.reaction || x.reply ? `<div class="bx-ans">${x.reaction ? `<span class="bx-re">${esc(x.reaction)}</span>` : ''}${x.reply ? `<p><b>${T('Ответ администратора', 'Odpowiedź administratora')}</b>${esc(x.reply)}</p>` : ''}</div>` : ''}
    </div>`).join('');
}
async function loadBoxMine() {
  try { const r = await api('box_mine'); box.items = r.items || []; box.err = ''; }
  catch { box.items = box.items || []; box.err = T('Нет связи с сервером. Попробуй позже.', 'Brak połączenia z serwerem. Spróbuj później.'); }
  if ($('box-mine')) $('box-mine').innerHTML = boxMineHtml();
}
function boxInput() {
  box.text = $('box-in').value.slice(0, BOX_MAX);
  $('box-cnt').textContent = `${box.text.length}/${BOX_MAX}`;
  $('box-send').disabled = box.busy || box.text.trim().length < 3;
}
async function boxSend() {
  const text = box.text.trim();
  if (text.length < 3 || box.busy) return;
  box.busy = true; renderBox();
  try {
    const r = await api('box_add', { kind: box.kind, text, anon: box.anon });
    box.text = ''; box.anon = false; box.err = '';
    box.items = [r.item, ...(box.items || [])];
    haptic.ok(); toast(T('Отправлено. Ответ придёт сюда и в бот', 'Wysłano. Odpowiedź przyjdzie tutaj i do bota'));
  } catch (e) {
    haptic.err();
    toast(e.status === 429 && e.message === 'limit' ? T('Не больше 5 записей в сутки', 'Najwyżej 5 wpisów na dobę') : T('Не отправилось, текст сохранён. Попробуй ещё раз', 'Nie wysłano, tekst zapisany. Spróbuj ponownie'));
  }
  box.busy = false; renderBox();
}

// ── администратор ──
function renderBoxAdm() {
  if (!STATE.admin) { $('boxadm').innerHTML = `<div class="empty">${T('Только для администраторов.', 'Tylko dla administratorów.')}</div>`; return; }
  const c = boxAdm.counts || {}, S = BOX_STATUS();
  const f = (k, t) => `<button class="chip${boxAdm.filter === k ? ' on' : ''}" data-act="ba-filter" data-v="${k}">${esc(t)}${c[k] ? ` <i class="bx-n">${c[k]}</i>` : ''}</button>`;
  $('boxadm').innerHTML = `<div class="chips bx-filter">${f('new', S.new)}${f('work', S.work)}${f('done', S.done)}${f('rejected', S.rejected)}${f('all', T('Все', 'Wszystkie'))}</div>
    <label class="check bx-notify"><input type="checkbox" data-act="ba-notify" ${boxAdm.notify ? 'checked' : ''}><span>${T('Сообщать автору в бот о статусе и ответе', 'Powiadamiaj autora w bocie o statusie i odpowiedzi')}</span></label>
    <div class="list" id="ba-list">${boxAdmListHtml()}</div>`;
  if (boxAdm.items === null) loadBoxAdm();
}
function boxAdmListHtml() {
  if (boxAdm.err) return `<div class="empty">${esc(boxAdm.err)}</div>`;
  if (boxAdm.items === null) return `<div class="empty">${T('Загружаю…', 'Ładuję…')}</div>`;
  if (!boxAdm.items.length) return `<div class="empty"><b>${T('Здесь пусто', 'Tu pusto')}</b>${T('Новые записи появятся здесь, бот пришлёт сообщение.', 'Nowe wpisy pojawią się tutaj, bot wyśle wiadomość.')}</div>`;
  const S = BOX_STATUS();
  return boxAdm.items.map(x => {
    const who = x.anon ? `🕶 ${T('Аноним', 'Anonim')}` : `${esc(x.name || T('без имени', 'bez imienia'))}${x.username ? ` <span class="bx-u">@${esc(x.username)}</span>` : ''}${x.team ? ` · ${esc(String(x.team).toUpperCase())} ${esc(x.grp || '')}` : ''}`;
    const draft = boxAdm.drafts[x.id] ?? '';
    return `<div class="bx-item adm${x.seen ? '' : ' fresh'}" id="ba-${x.id}">
      <div class="bx-h">${boxTag(x.kind)}<small>#${x.id} · ${boxWhen(x.created_at)}</small></div>
      <div class="bx-who">${who}${x.anon ? '' : ` <small>ID <code>${esc(x.uid)}</code></small>`}</div>
      <p class="bx-body">${esc(x.body)}</p>
      <div class="bx-row">${Object.keys(S).map(k => `<button class="bx-sb ${k}${x.status === k ? ' on' : ''}" data-act="ba-status" data-id="${x.id}" data-v="${k}">${esc(S[k])}</button>`).join('')}</div>
      <div class="bx-row bx-reacts">${BOX_REACT.map(e => `<button class="${x.reaction === e ? 'on' : ''}" data-act="ba-react" data-id="${x.id}" data-v="${e}" aria-label="${T('Реакция', 'Reakcja')} ${e}">${e}</button>`).join('')}</div>
      ${x.reply ? `<div class="bx-ans"><p><b>${T('Ответ', 'Odpowiedź')}${x.reply_by ? ` · ${esc(x.reply_by)}` : ''}</b>${esc(x.reply)}</p></div>` : ''}
      <div class="bx-reply"><textarea class="bx-in" rows="2" maxlength="${BOX_MAX}" placeholder="${x.reply ? T('Новый ответ заменит старый', 'Nowa odpowiedź zastąpi starą') : T('Ответить автору…', 'Odpowiedz autorowi…')}" data-in="ba" data-id="${x.id}">${esc(draft)}</textarea>
        <div class="bx-acts"><button class="btn btn-acc" data-act="ba-reply" data-id="${x.id}" ${draft.trim() ? '' : 'disabled'}>${T('Ответить', 'Odpowiedz')}</button>
        ${x.reply ? `<button class="btn btn-ghost" data-act="ba-unreply" data-id="${x.id}">${T('Убрать ответ', 'Usuń odpowiedź')}</button>` : ''}
        <button class="btn btn-bad" data-act="ba-del" data-id="${x.id}">${boxAdm.delAsk === x.id ? T('Точно удалить?', 'Na pewno usunąć?') : T('Удалить', 'Usuń')}</button></div></div>
    </div>`;
  }).join('');
}
async function loadBoxAdm() {
  try { const r = await api('box_list', { status: boxAdm.filter }); boxAdm.items = r.items || []; boxAdm.counts = r.counts || {}; boxAdm.err = ''; }
  catch (e) { boxAdm.items = []; boxAdm.err = e.status === 403 ? T('Только для администраторов.', 'Tylko dla administratorów.') : T('Нет связи с сервером.', 'Brak połączenia z serwerem.'); }
  if (STATE.stack[STATE.stack.length - 1] === 'boxadm') renderBoxAdm();
  boxAdmSub();
}
function boxAdmSub() {
  const c = boxAdm.counts; if (!c || !$('boxadm-sub')) return;
  $('boxadm-sub').textContent = c.new ? T(`новых: ${c.new}, всего ${c.all}`, `nowych: ${c.new}, razem ${c.all}`) : T(`всего записей: ${c.all}`, `wszystkich wpisów: ${c.all}`);
}
// Изменение записи: правим на месте и пересчитываем счётчики, чтобы карточка не прыгала из списка.
async function boxAdmSet(id, patch, okText) {
  const was = boxAdm.items.find(x => x.id === id); if (!was) return;
  try {
    const r = await api('box_set', { id, ...patch, quiet: !boxAdm.notify });
    if (r.item.status !== was.status && boxAdm.counts) { boxAdm.counts[was.status]--; boxAdm.counts[r.item.status] = (boxAdm.counts[r.item.status] || 0) + 1; }
    Object.assign(was, r.item);
    haptic.ok(); toast(okText + (r.told ? T(' · автору отправлено', ' · autor powiadomiony') : ''));
  } catch { haptic.err(); toast(T('Не сохранилось, попробуй ещё раз', 'Nie zapisano, spróbuj ponownie')); }
  renderBoxAdm(); boxAdmSub();
}

const EMOJI = ['👷', '📦', '🦺', '🚜', '⚡', '🔥', '🐺', '🦊', '🐻', '🌙', '☕', '🎧'];
// Стаж по дате начала работы: «1 год 3 месяца».
function stageText() {
  const st = DB.profile.started; if (!st) return T('Номер и дата никуда не отправляются: номер виден на главной, стаж — здесь.', 'Numer i data nigdzie nie są wysyłane: numer widać na głównej, staż — tutaj.');
  const [y, m, d] = st.split('-').map(Number), now = new Date();
  let mo = (now.getFullYear() - y) * 12 + now.getMonth() - (m - 1); if (now.getDate() < d) mo--;
  mo = Math.max(0, mo); const yy = Math.floor(mo / 12), mm = mo % 12;
  const txt = [yy ? `${yy} ${P(yy, 'год|года|лет', 'rok|lata|lat')}` : '', mm || !yy ? `${mm} ${P(mm, 'месяц|месяца|месяцев', 'miesiąc|miesiące|miesięcy')}` : ''].filter(Boolean).join(' ');
  return `${T('Стаж на складе', 'Staż na magazynie')}: <b>${txt}</b> (${T('с', 'od')} ${fmtD(st)}).`;
}
function renderProfile() {
  const th = (v, t) => `<button class="chip${DB.theme === v ? ' on' : ''}" data-act="theme" data-v="${v}">${t}</button>`;
  $('profile-form').innerHTML = `<div class="card">
    <div class="field"><span>${T('Язык', 'Język')}</span><div class="chips"><button class="chip${LANG === 'ru' ? ' on' : ''}" data-act="lang" data-v="ru">Русский</button><button class="chip${LANG === 'pl' ? ' on' : ''}" data-act="lang" data-v="pl">Polski</button></div></div>
    <label class="field" style="margin-top:12px"><span>${T('Имя в рейтинге', 'Imię w rankingu')}</span><input class="in txt" id="pf-name" maxlength="40" value="${esc(DB.name)}" data-in="pf"></label>
    <div class="field" style="margin-top:12px"><span>${T('Значок', 'Ikona')}</span><div class="emojis">${EMOJI.map(e => `<button class="${DB.emoji === e ? 'on' : ''}" data-act="emoji" data-v="${e}">${e}</button>`).join('')}</div></div>
    <div class="field" style="margin-top:12px"><span>${T('Размер', 'Rozmiar')}</span><div class="chips">${ZOOMS.map(z => `<button class="chip${DB.ui.zoom === z ? ' on' : ''}" data-act="zoom" data-v="${z}">${Math.round(z * 100)}%</button>`).join('')}</div></div>
    <div class="field" style="margin-top:12px"><span>${T('Тема', 'Motyw')}</span><div class="chips">${th('auto', T('Как в Telegram', 'Jak w Telegramie'))}${th('dark', T('Тёмная', 'Ciemny'))}${th('light', T('Светлая', 'Jasny'))}</div></div>

    <div class="field" style="margin-top:12px"><span>${T('Свои станции на «Пиках»', 'Moje stanowiska w «Pikach»')}</span><button class="more-b" style="margin:0" data-act="st-edit"><span>${DB.mainSt.map(k => C.ST[k].name).join(' · ')}</span><small>${T('изменить', 'zmień')}</small><i aria-hidden="true">›</i></button></div>
    <div class="field" style="margin-top:12px"><span>${T('Неделя в календаре начинается с', 'Tydzień w kalendarzu zaczyna się od')}</span><div class="chips"><button class="chip${DB.ws === 'mon' ? ' on' : ''}" data-act="ws" data-v="mon">${T('понедельника', 'poniedziałku')}</button><button class="chip${DB.ws === 'sun' ? ' on' : ''}" data-act="ws" data-v="sun">${T('воскресенья', 'niedzieli')}</button></div></div>
  </div>
  <h2 class="sec">${T('Личное', 'Prywatne')} <small class="sec-note">🔒 ${T('видно только тебе', 'widzisz tylko ty')}</small></h2>
  <div class="card">
    <div class="field"><span>${T('Склад', 'Magazyn')}</span><div class="chips">${WAREHOUSES.map(w => `<button class="chip${DB.wh === w.id ? ' on' : ''}${w.open ? '' : ' soon'}" data-act="ob-wh-pf" data-v="${w.id}">${w.name}${w.open ? '' : ` · ${T('скоро', 'wkrótce')}`}</button>`).join('')}</div></div>
    <div class="grid2" style="margin-top:12px">
      <label class="field"><span>${T('Номер работника (ID)', 'Numer pracownika (ID)')}</span><input class="in" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="9681" value="${esc(DB.profile.empId)}" data-in="pf-id"></label>
      <label class="field"><span>${T('Работаю с', 'Pracuję od')}</span><input class="in" type="date" max="${C.iso(new Date())}" value="${DB.profile.started}" data-in="pf-start"></label>
    </div>
    <p class="hint" id="pf-stage">${stageText()}</p>
  </div>
  <h2 class="sec">${T('Аккаунт', 'Konto')}</h2>
  <div class="card vf-card ${STATE.verified ? 'ok' : 'no'}">${STATE.verified
    ? `<div class="vf-h"><span class="vf-ic ok">✓</span><b>${VERIFY().ok.title}</b></div><p>${VERIFY().ok.text}</p>`
    : verifyBanner()}</div>
  <h2 class="sec">${T('Данные', 'Dane')}</h2>
  <div class="card"><p style="color:var(--sub);font-size:14px">${CS ? T('Копия данных хранится в облаке Telegram и восстановится на новом телефоне.', 'Kopia danych jest w chmurze Telegrama i wróci na nowym telefonie.') : T('Облачная копия недоступна в этом окружении.', 'Kopia w chmurze jest tu niedostępna.')}</p>
    <button class="btn btn-bad btn-wide" style="margin-top:12px" data-act="wipe">${T('Удалить все данные с устройства', 'Usuń wszystkie dane z urządzenia')}</button></div>`;
}

const RENDER = {
  home: renderHome, peaks: renderPeaks, sched: renderSched, wallet: renderWallet, more: () => {},
  rating: renderRating, archive: renderArchive, odcinek: renderOdcinek, rates: renderRates, bhp: renderBhp, notes: renderNotes, profile: renderProfile,
  box: renderBox, boxadm: renderBoxAdm, stats: renderStats,
};
function renderAll() { renderHeader(); (RENDER[STATE.stack[STATE.stack.length - 1] || STATE.tab] || renderHome)(); }

// ═════════════════════ СОБЫТИЯ ═════════════════════
const ACT = {
  'go': el => { haptic.pick(); if (!$('sheet-bg').hidden) closeSheet(); go(el.dataset.to); },
  'consent': () => {
    DB.consent = { v: CFG.CONSENT_VERSION, at: new Date().toISOString() }; save(); haptic.ok();
    if (STATE.verified) { api('consent', { version: CFG.CONSENT_VERSION, ua: navigator.userAgent.slice(0, 300) }).catch(() => {}); pushRank(); }
    if (!DB.teamAt) onboard(); else { $('consent').hidden = true; pushProfile(); }
  },
  'ob-team': el => { STATE.obTeam = el.dataset.v; STATE.obGroup = null; document.body.dataset.team = el.dataset.v; haptic.pick(); onboard(); },
  'ob-group': el => { STATE.obGroup = el.dataset.v; haptic.pick(); onboard(); },
  'ob-wh': el => {
    const w = whOf(el.dataset.v);
    if (!w.open || w.id !== el.dataset.v) { haptic.err(); el.classList.remove('nope'); void el.offsetWidth; el.classList.add('nope'); return toast(T(`Склад ${el.dataset.v.toUpperCase()} подключим скоро`, `Magazyn ${el.dataset.v.toUpperCase()} podłączymy wkrótce`)); }
    haptic.ok(); el.classList.add('picked'); STATE.obWh = w.id;
    // переход: выбранный склад подсвечивается, карточка уезжает к выбору смены
    const card = document.querySelector('#consent .gate-card');
    setTimeout(() => { card.classList.add('ob-next'); onboard(); setTimeout(() => card.classList.remove('ob-next'), 450); }, REDUCED ? 0 : 380);
  },
  'ob-wh-pf': el => { const w = WAREHOUSES.find(x => x.id === el.dataset.v);
    if (!w || !w.open) { haptic.err(); return toast(T(`Склад ${el.dataset.v.toUpperCase()} подключим скоро`, `Magazyn ${el.dataset.v.toUpperCase()} podłączymy wkrótce`)); }
    DB.wh = w.id; save(); haptic.pick(); renderProfile(); },
  'ob-done': () => {
    if (!STATE.obTeam || !STATE.obGroup) return;
    DB.wh = STATE.obWh || DB.wh || 'm13';
    DB.team = STATE.obTeam; DB.group = STATE.obGroup; DB.teamAt = Date.now(); save(); applyTheme(); haptic.ok();
    $('consent').hidden = true; renderAll(); pushProfile(); pushRank();
    toast(`${T('Смена', 'Zmiana')} ${teamMeta(DB.team).label} ${DB.group}: ${T('график и оповещения настроены', 'grafik i powiadomienia ustawione')}`);
  },
  'station': el => { STATE.curSt = el.dataset.st; if (isExtra(STATE.curSt)) STATE.stMore = true; haptic.pick(); if (STATE.tab !== 'peaks') go('peaks'); else renderPeaks(); },
  'st-more': () => { STATE.stMore = !STATE.stMore; haptic.pick(); renderPeaks(); },
  'st-edit': () => { STATE.stPick = DB.mainSt.slice(); stSheet(); },
  'st-pick': el => { const k = el.dataset.st, a = STATE.stPick, i = a.indexOf(k);
    if (i >= 0) a.splice(i, 1); else if (a.length < MAIN_MAX) a.push(k); else { haptic.err(); toast(T(`Не больше ${MAIN_MAX} станций`, `Nie więcej niż ${MAIN_MAX} stanowisk`)); return; }
    haptic.pick(); stSheet(); },
  'st-default': () => { STATE.stPick = MAIN_ST.slice(); haptic.pick(); stSheet(); },
  'st-save': () => { if (STATE.stPick.length < MAIN_MIN) return;
    DB.mainSt = cleanMain(STATE.stPick); save(); haptic.ok(); closeSheet();
    toast(`${T('Свои станции', 'Moje stanowiska')}: ${DB.mainSt.map(k => C.ST[k].name).join(', ')}`);
    const top = STATE.stack[STATE.stack.length - 1] || STATE.tab; (RENDER[top] || renderAll)(); },
  'qa-mode': el => { qa.mode = el.dataset.v; qa.f = qa.o = null; qa.ok = ''; haptic.pick(); renderForm(); },
  'qa-day': el => { qa.mode = 'custom'; qa.day = el.dataset.v; qa.ok = ''; haptic.pick(); renderForm(); },
  'qa-save': () => qaSave(),
  'del-entry': el => confirmSheet(T('Удалить запись?', 'Usunąć wpis?'), T('Премия за месяц пересчитается.', 'Premia za miesiąc się przeliczy.'), T('Удалить', 'Usuń'), () => {
    const e = DB.entries.find(x => x.id === +el.dataset.id); DB.entries = DB.entries.filter(x => x.id !== +el.dataset.id);
    save(); renderPeaks(); if (e) entriesChanged(e.shiftDate.slice(0, 7)); toast(T('Запись удалена', 'Wpis usunięty')); }),
  'team-sheet': () => { go('sched'); STATE.schedTab = 'cal'; renderSched(); document.getElementById('team-pick').scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' }); },
  'team': el => { DB.team = el.dataset.v; const g = teamMeta(DB.team).groups; if (!g.includes(DB.group)) DB.group = g[0]; DB.teamAt = Date.now(); save(); applyTheme(); haptic.ok(); renderHeader(); renderSched(); pushProfile(); pushRank(); },
  'group': el => { DB.group = el.dataset.v; DB.teamAt = Date.now(); save(); haptic.pick(); renderHeader(); renderSched(); pushProfile(); pushRank(); },
  'sched-tab': el => { STATE.schedTab = el.dataset.v; renderSched(); },
  'cal-move': el => { STATE.calM += +el.dataset.v; if (STATE.calM < 0) { STATE.calM = 11; STATE.calY--; } if (STATE.calM > 11) { STATE.calM = 0; STATE.calY++; } haptic.pick(); renderCal(); },
  'cal-now': () => { const n = new Date(); STATE.calY = n.getFullYear(); STATE.calM = n.getMonth(); renderCal(); },
  'day': el => daySheet(+el.dataset.d),
  'urlop': el => markDay('urlop', 'absent', el.dataset.day),
  'absent': el => markDay('absent', 'urlop', el.dataset.day),
  'ov-pct': el => { STATE.ovPct = +el.dataset.v; document.querySelectorAll('#ov-pct .chip').forEach(c => c.classList.toggle('on', c === el)); },
  'add-ovt': el => { const h = Number(String($('ov-h').value).replace(',', '.'));
    if (!(h > 0 && h <= 16)) { $('ov-h').focus(); haptic.err(); return; }
    DB.ovt.push({ id: Date.now(), date: el.dataset.day, hours: h, pct: STATE.ovPct === 100 ? 100 : 50, night: $('ov-n').checked }); save(); haptic.ok(); closeSheet(); STATE.ovPop = el.dataset.day; renderCal(); toast(T(`Добавлено ${h1(h)} ч сверхурочных`, `Dodano ${h1(h)} h nadgodzin`)); },
  'del-ovt': el => { DB.ovt = DB.ovt.filter(o => o.id !== +el.dataset.id); save(); closeSheet(); renderCal(); },
  'notify': el => { DB.notify[el.dataset.k] = el.checked; save(); haptic.pick(); pushProfile();
    if (el.checked && tgv('6.9')) { try { TG.requestWriteAccess(); } catch {} } },
  'ics': async () => {
    try { const r = await api('ics', {}); if (!r.url) throw 0;
      sheet(`<h3>${T('Смены в календаре', 'Zmiany w kalendarzu')}</h3><p>${T('Это подписка: календарь сам перечитывает ссылку и обновляет смены. Ссылка личная — не пересылай её.', 'To subskrypcja: kalendarz sam odczytuje link i aktualizuje zmiany. Link jest prywatny — nie przesyłaj go dalej.')}</p>
        <p>${T('<b>iPhone:</b> Настройки → Календарь → Учётные записи → Добавить → Другое → Подписной календарь.<br><b>Android:</b> calendar.google.com с компьютера → Другие календари → По URL.', '<b>iPhone:</b> Ustawienia → Kalendarz → Konta → Dodaj konto → Inne → Subskrybowany kalendarz.<br><b>Android:</b> calendar.google.com na komputerze → Inne kalendarze → Z adresu URL.')}</p>
        <input class="in txt" readonly value="${esc(r.url)}" id="ics-url"><div class="stack"><button class="btn btn-acc btn-wide" data-act="copy-ics">${T('Скопировать ссылку', 'Skopiuj link')}</button><button class="btn btn-ghost btn-wide" data-act="sheet-close">${T('Готово', 'Gotowe')}</button></div>`);
    } catch { toast(T('Ссылку не получить — проверь связь', 'Nie udało się pobrać linku — sprawdź internet')); } },
  'copy-ics': () => { const v = $('ics-url').value; navigator.clipboard?.writeText(v).then(() => toast(T('Ссылка скопирована', 'Link skopiowany')), () => { $('ics-url').select(); }); },
  'open-bot': () => { const u = `https://t.me/${CFG.BOT_USERNAME}`; TG?.openTelegramLink ? TG.openTelegramLink(u) : window.open(u, '_blank', 'noopener'); },
  'bus': el => { const i = +el.dataset.i; STATE.bus = STATE.bus === i ? null : i; STATE.busAll = false; renderBus(); },
  'bus-all': () => { STATE.busAll = true; renderBus(); },
  'rate': el => { DB.profile.rateMode = el.dataset.v; save(); haptic.pick(); renderWallet(false); },
  'kup': el => { DB.profile.kup = el.dataset.v; save(); renderWallet(false); },
  'nb': el => { DB.profile.nightBasis = el.dataset.v; save(); renderWallet(false); },
  'pit2': el => { DB.profile.pit2 = el.checked; save(); renderWallet(false); },
  'ppk': el => { DB.profile.ppk = el.checked; save(); renderWallet(false); },
  'birth-ok': el => { DB.profile.birthOk = el.checked && RE_DAY.test(DB.profile.birth); save(); haptic.ok(); renderWallet(false); },
  'w-auto': () => { const W = C.walletMonth(), cur = walletView().inp, a = autoInp(W);
    DB.wallet.draft = { ...cur, hours: a.hours, nightHours: a.nightHours, urlopHours: a.urlopHours, ovt50: a.ovt50, ovt100: a.ovt100, ovtNight: a.ovtNight, urlopVar: a.urlopVar };
    save(); renderWallet(false); toast(T('Часы и сверхурочные взяты из графика', 'Godziny i nadgodziny wzięte z grafiku')); },
  'w-abs': el => { const v = walletView(); DB.wallet.draft = { ...v.inp, absences: +el.dataset.v }; save(); haptic.pick(); renderWallet(false); },
  'w-abs-auto': () => { const v = walletView(); DB.wallet.draft = { ...v.inp, absences: autoHours(v.W).absences }; save(); renderWallet(false); },
  'w-uvar-auto': () => { const v = walletView(); DB.wallet.draft = { ...v.inp, urlopVar: urlopAuto(v.W).perHour }; save(); renderWallet(false); },
  'w-reset': () => confirmSheet(T('Сбросить расчёт?', 'Zresetować wyliczenie?'), T('Часы снова возьмутся из графика, сохранённый расчёт за этот месяц удалится.', 'Godziny znów zostaną wzięte z grafiku, zapisane wyliczenie za ten miesiąc zostanie usunięte.'), T('Сбросить', 'Resetuj'), () => { DB.wallet.cur = null; DB.wallet.draft = null; save(); renderWallet(false); }),
  'w-save': () => { const inp = readWalletInputs(); DB.wallet.cur = { month: inp.month, inp, savedAt: new Date().toISOString() }; DB.wallet.draft = null; save(); haptic.ok();
    const u = C.walletUntil(inp.month); toast(T(`Сохранено. Расчёт виден до ${u.slice(8)}.${u.slice(5, 7)}`, `Zapisano. Wyliczenie widoczne do ${u.slice(8)}.${u.slice(5, 7)}`)); renderWallet(false); },
  'rank-move': el => { STATE.rankMonth = C.addMonths(STATE.rankMonth || C.monthKey(new Date()), +el.dataset.v); renderRating(); },
  'note-add': () => { const t = $('note-in').value.trim().slice(0, 500); if (!t) return; const n = new Date();
    DB.notes.push({ id: Date.now(), text: t, at: `${fmtD(C.iso(n))} ${n.toTimeString().slice(0, 5)}` }); $('note-in').value = ''; save(); haptic.ok(); renderNotes(); },
  'box-kind': el => { box.kind = el.dataset.v; haptic.pick(); renderBox(); },
  'box-anon': el => { box.anon = el.checked; },
  'box-send': () => boxSend(),
  'ba-filter': el => { boxAdm.filter = el.dataset.v; boxAdm.items = null; boxAdm.delAsk = 0; haptic.pick(); renderBoxAdm(); },
  'ba-notify': el => { boxAdm.notify = el.checked; },
  'ba-status': el => { const id = +el.dataset.id, x = boxAdm.items.find(i => i.id === id); if (!x || x.status === el.dataset.v) return;
    boxAdmSet(id, { status: el.dataset.v }, `${T('Статус', 'Status')}: ${BOX_STATUS()[el.dataset.v]}`); },
  'ba-react': el => { const id = +el.dataset.id, x = boxAdm.items.find(i => i.id === id); if (!x) return;
    const v = x.reaction === el.dataset.v ? '' : el.dataset.v; boxAdmSet(id, { reaction: v }, v ? `${T('Реакция', 'Reakcja')} ${v}` : T('Реакция убрана', 'Reakcja usunięta')); },
  'ba-reply': el => { const id = +el.dataset.id, t = (boxAdm.drafts[id] || '').trim(); if (!t) return;
    delete boxAdm.drafts[id]; boxAdmSet(id, { reply: t }, T('Ответ сохранён', 'Odpowiedź zapisana')); },
  'ba-unreply': el => boxAdmSet(+el.dataset.id, { reply: '' }, T('Ответ убран', 'Odpowiedź usunięta')),
  'ba-del': async el => {
    const id = +el.dataset.id;
    if (boxAdm.delAsk !== id) { boxAdm.delAsk = id; haptic.err(); renderBoxAdm(); setTimeout(() => { if (boxAdm.delAsk === id) { boxAdm.delAsk = 0; renderBoxAdm(); } }, 3000); return; }
    boxAdm.delAsk = 0;
    try {
      await api('box_del', { id });
      const x = boxAdm.items.find(i => i.id === id);
      boxAdm.items = boxAdm.items.filter(i => i.id !== id);
      if (x && boxAdm.counts) { boxAdm.counts[x.status]--; boxAdm.counts.all--; }
      haptic.ok(); toast(T('Запись удалена', 'Wpis usunięty'));
    } catch { haptic.err(); toast(T('Не удалилось, попробуй ещё раз', 'Nie usunięto, spróbuj ponownie')); }
    renderBoxAdm(); boxAdmSub();
  },
  'del-note': el => { DB.notes = DB.notes.filter(n => n.id !== +el.dataset.id); save(); renderNotes(); },
  'emoji': el => { DB.emoji = el.dataset.v; save(); haptic.pick(); renderHeader(); renderProfile(); pushRank(); },
  'theme': el => { DB.theme = el.dataset.v; save(); applyTheme(); renderProfile(); },
  'ws': el => { DB.ws = el.dataset.v; save(); renderProfile(); },
  'lang': el => switchLang(el.dataset.v),
  'lang-toggle': () => switchLang(LANG === 'pl' ? 'ru' : 'pl'),
  'wipe': () => confirmSheet(T('Удалить все данные?', 'Usunąć wszystkie dane?'), T('Пики, расчёты, заметки и облачная копия будут стёрты с этого аккаунта. Рейтинг на сервере останется.', 'Piki, wyliczenia, notatki i kopia w chmurze zostaną usunięte z tego konta. Ranking na serwerze zostanie.'), T('Удалить всё', 'Usuń wszystko'), async () => {
    try { localStorage.removeItem(KEY); localStorage.removeItem(LEGACY); } catch {}
    if (CS) { const keys = ['bn', ...Array.from({ length: 60 }, (_, i) => 'b' + i)]; await csCall('removeItems', keys); }
    DB = defaults(); DB.uid = STATE.uid; DB.consent = { v: CFG.CONSENT_VERSION, at: new Date().toISOString() };
    try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch {}
    DB.lang = LANG; toast(T('Данные удалены', 'Dane usunięte')); go('home'); renderAll(); }),
  'reverify': el => reverify(el),
  'slip-pick': () => { $('slip-file').click(); },
  // «Проверка»: прежний odcinek или новая сверка статистики с таблицей Uli Bonus
  'check-pick': () => { haptic.pick(); sheet(`<h3>${T('Что проверяем?', 'Co sprawdzamy?')}</h3><div class="menu check-menu">
    <button data-act="go" data-to="odcinek"><span>🧾</span><b>${T('Проверка odcinek', 'Sprawdzenie odcinka')}</b><small>${T('налоги, премия и дата зарплаты — как раньше', 'podatki, premia i data wypłaty — jak dotąd')}</small></button>
    <button data-act="go" data-to="stats"><span>📊</span><b>${T('Проверка и сохранение статистики', 'Sprawdzenie i zapis statystyk')}<i class="new-tag">${T('новое', 'nowe')}</i></b><small>${T('таблица Uli Bonus против трекера: найду и допишу незаписанные станции', 'tabela Uli Bonus kontra tracker: znajdę i dopiszę brakujące stanowiska')}</small></button></div>`); },
  'sv-more': () => { sv.more = !sv.more; haptic.pick(); renderStats(); },
  'sv-photo': () => { if (!sv.busy) $('sv-file').click(); },
  'sv-paste-tg': () => { sv.paste = !sv.paste; haptic.pick(); renderStats(); },
  'sv-add': () => svAdd(),
  'sv-undo': () => { const mk = C.monthKey(new Date()), n = DB.entries.filter(e => e.src === 'sheet' && e.shiftDate.slice(0, 7) === mk).length;
    confirmSheet(T('Убрать дописанное?', 'Usunąć dopisane?'), T(`Удалю ${n} ${P(n, 'запись|записи|записей', 'wpis|wpisy|wpisów')}, добавленные сверкой с таблицей. Свои записи останутся.`, `Usunę ${n} ${P(n, 'wpis|wpisy|wpisów', 'wpis|wpisy|wpisów')} dodane z tabeli. Twoje wpisy zostaną.`), T('Убрать', 'Usuń'), () => {
      DB.entries = DB.entries.filter(e => !(e.src === 'sheet' && e.shiftDate.slice(0, 7) === mk)); save(); pushRank(); renderStats(); toast(T('Дописанное из таблицы убрано', 'Dopisane z tabeli usunięte')); }); },
  'acc': el => {
    const box = el.closest('.acc'), k = el.dataset.k, on = !box.classList.contains('open');
    box.classList.toggle('open', on); el.setAttribute('aria-expanded', on); haptic.pick();
    DB.ui.open = on ? [...new Set([...DB.ui.open, k])] : DB.ui.open.filter(x => x !== k); save();
  },
  'zoom': el => { const z = +el.dataset.v; if (!ZOOMS.includes(z)) return; DB.ui.zoom = z; save(); haptic.pick(); applyZoom(); renderProfile(); },
  'arch-month': el => { haptic.pick(); archMonth(el.dataset.m); },
  'arch-day': el => { haptic.pick(); archDay(el.dataset.d); },
  'arch-edit': el => { haptic.pick(); archEdit({ id: el.dataset.id, d: el.dataset.d, m: el.dataset.m }); },
  'arch-save': () => archSave(),
  'arch-del': el => { const e = DB.entries.find(x => x.id === +el.dataset.id); if (!e || !archCanEdit(e.shiftDate.slice(0, 7))) return;
    confirmSheet(T('Удалить запись?', 'Usunąć wpis?'), `${C.ST[e.station].name}, ${int(e.peaks)} ${T('шт', 'szt.')} · ${dayName(e.shiftDate)}. ${T('Премия за месяц пересчитается.', 'Premia za miesiąc się przeliczy.')}`, T('Удалить', 'Usuń'), () => {
      DB.entries = DB.entries.filter(x => x.id !== e.id); entriesChanged(e.shiftDate.slice(0, 7)); renderAll(); toast(T('Запись удалена', 'Wpis usunięty')); setTimeout(() => archDay(e.shiftDate), 260); }); },
  'rank-team': el => { STATE.rankTeam = el.dataset.v; haptic.pick(); renderRating(); },
  'open-tg': el => { const v = el.dataset.u; if (!/^[A-Za-z0-9_]{4,40}$/.test(v)) return; const u = `https://t.me/${v}`; TG?.openTelegramLink ? TG.openTelegramLink(u) : window.open(u, '_blank', 'noopener'); },
  'copy-txt': el => { const v = el.dataset.v; navigator.clipboard?.writeText(v).then(() => toast(T('Скопировано', 'Skopiowano')), () => toast(v)); },
  'rank-who': el => { const x = (STATE.rankRows || [])[+el.dataset.i]; if (x) { haptic.pick(); rankWho(x); } },
  'ind-open': () => { haptic.pick(); indSheet(indMonthDefault()); loadIndStats(); },
  'ind-month': el => { haptic.pick(); indSheet(el.dataset.v); },
  'ind-kind': el => { haptic.pick(); indSheet(STATE.indMonth || indMonthDefault(), el.dataset.v === 'ct' ? 'ct' : 'ind'); },
  'ind-save': () => indSave(false),
  'ind-del': () => indSave(true),
  'slip-view': el => { STATE.slipView = el.dataset.m; STATE.slipErr = ''; haptic.pick();
    if (STATE.stack[STATE.stack.length - 1] !== 'odcinek') go('odcinek');
    else renderOdcinek();
    $('oc-res')?.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' }); },
  'slip-today': el => setSlipGot(el.dataset.id, C.iso(new Date())),
  'slip-apply': el => { const r = slipResultOf(el.dataset.m); if (!r) return; const pr = r.profile, p = DB.profile;
    slipChanges(pr).forEach(([k]) => {
      if (k === 'rate') { const m = ['33.00', '31.40', '35.00'].find(x => Math.abs(+x - pr.rate) < .004); p.rateMode = m || 'own'; if (!m) p.rate = pr.rate; }
      else if (k === 'kup') p.kup = pr.kup; else if (k === 'ppk') p.ppk = pr.ppk; else p[k] = pr[k] || 0;
    });
    save(); haptic.ok(); toast(T('Кошелёк обновлён по odcinku', 'Portfel zaktualizowany według odcinka')); renderOdcinek(); },
  'slip-del': el => confirmSheet(T('Удалить odcinek?', 'Usunąć odcinek?'), T('Проверка и сумма из odcinka за этот месяц удалятся с телефона. В «Прошлых выплатах» вернётся расчёт трекера.', 'Sprawdzenie i kwota z odcinka za ten miesiąc zostaną usunięte z telefonu. W «Poprzednich wypłatach» wróci wyliczenie trackera.'), T('Удалить', 'Usuń'), () => {
    const mk = el.dataset.m; DB.slips.filter(s => s.month === mk && s.gotOn).forEach(s => reportPay({ ...s, gotOn: '' }));
    DB.slips = DB.slips.filter(s => s.month !== mk); syncSlipHist(mk); save(); STATE.slipView = null; renderOdcinek(); toast(T('Odcinek удалён', 'Odcinek usunięty')); }),
  'sheet-close': () => closeSheet(),
  'sheet-ok': () => { const f = STATE.sheetOk; STATE.sheetOk = null; closeSheet(); f && f(); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.type === 'checkbox') return;                       // чекбоксы — через change
  const fn = ACT[el.dataset.act]; if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'consent-cb') { $('consent-btn').disabled = !el.checked; return; }
  if (el.type === 'checkbox' && el.dataset.act && ACT[el.dataset.act]) ACT[el.dataset.act](el, e);
  if (el.id === 'slip-file') { if (el.files && el.files[0]) slipUpload(el.files[0]); return; }
  if (el.id === 'sv-file') { if (el.files && el.files[0]) svPhoto(el.files[0]); return; }
  if (el.dataset.in === 'slip-got') { setSlipGot(el.dataset.id, el.value); return; }
  if (el.dataset.in === 'sv' && el.type === 'date') { svInput(el); return; }
  if (el.dataset.in === 'pf-start') { DB.profile.started = RE_DAY.test(el.value) && el.value <= C.iso(new Date()) ? el.value : ''; save(); const s = $('pf-stage'); if (s) s.innerHTML = stageText(); return; }
  if (el.dataset.in === 'birth') { DB.profile.birth = RE_DAY.test(el.value) ? el.value : ''; DB.profile.birthOk = false; save(); renderWallet(false); }
});
document.addEventListener('input', e => {
  const k = e.target.dataset.in; if (!k) return;
  if (k === 'qa') qaUpdate(e);
  else if (k === 'w') walletLive();
  else if (k === 'ind') indPreview();
  else if (k === 'box') boxInput();
  else if (k === 'sv') svInput(e.target);
  else if (k === 'sv-paste') svPaste(e.target, e);
  else if (k === 'ba') { const id = +e.target.dataset.id; boxAdm.drafts[id] = e.target.value; const b = document.querySelector(`[data-act="ba-reply"][data-id="${id}"]`); if (b) b.disabled = !e.target.value.trim(); }
  else if (k === 'pf-id') { DB.profile.empId = e.target.value.replace(/[^\dA-Za-z-]/g, '').slice(0, 12); save(); }
  else if (k === 'pf') { DB.name = e.target.value.trim().slice(0, 40); save(); renderHeader(); pushRank(); pushProfile(); }
});
$('sheet-bg').addEventListener('click', e => { if (e.target.id === 'sheet-bg') closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') back(); });
// Вернулся в приложение — обновим «сегодня», премию и кошелёк (вдруг наступило 10-е)
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('app').hidden) { pruneOldMonths(); walletRollover(); save(); renderAll(); flushToast(); } });

document.addEventListener('DOMContentLoaded', boot);
})();
