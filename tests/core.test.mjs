// node tests/core.test.mjs — проверки денег и дат без браузера.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const C = require('../assets/js/core.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('нетто при минималке 4806 zł, старше 26', () => {
  const s = C.salary({ month: '2026-03', rate: 4806 / C.nominalHours('2026-03'), hours: C.nominalHours('2026-03') });
  assert.equal(s.brutto, 4806);
  assert.equal(s.zus, 658.91);
  assert.equal(s.health, 373.24);
  assert.equal(s.pit, 168);
  assert.equal(s.netto, 3605.85);
});

t('до 26 лет PIT = 0, ZUS и здоровье остаются', () => {
  const s = C.salary({ month: '2026-03', rate: 4806 / 176, hours: 176, young: true });
  assert.equal(s.pit, 0);
  assert.equal(s.netto, 3773.85);
});

t('премия входит в брутто и облагается', () => {
  const a = C.salary({ month: '2026-10', rate: 31.4, hours: 160 });
  const b = C.salary({ month: '2026-10', rate: 31.4, hours: 160, bonus: 300 });
  assert.equal(r(b.brutto - a.brutto), 300);
  assert.ok(b.netto - a.netto < 300 && b.netto - a.netto > 200);
});

t('ночная доплата: 20% от минимальной часовой', () => {
  const s = C.salary({ month: '2026-10', rate: 31.4, hours: 168, nightHours: 168 });
  const minH = 4806 / C.nominalHours('2026-10');
  assert.equal(s.parts.night, C.r2(168 * .2 * minH));
  const own = C.salary({ month: '2026-10', rate: 31.4, hours: 168, nightHours: 168, nightBasis: 'own' });
  assert.equal(own.parts.night, C.r2(168 * .2 * 31.4));
});

t('сверхурочные 50% и 100%', () => {
  const s = C.salary({ month: '2026-10', rate: 30, hours: 0, ovt50: 2, ovt100: 3 });
  assert.equal(s.parts.ovt50, 90);
  assert.equal(s.parts.ovt100, 180);
});

t('отпуск: ставка + средняя переменная часть за 3 месяца', () => {
  const avg = C.urlopAverage([{ var: 1200, hours: 168 }, { var: 900, hours: 160 }, { var: 1000, hours: 176 }, { var: 50, hours: 0 }]);
  assert.equal(avg.months, 3);
  assert.equal(avg.perHour, C.r2(3100 / 504));
  const plain = C.salary({ month: '2026-10', rate: 31.4, hours: 0, urlopHours: 16 });
  const urlop = C.salary({ month: '2026-10', rate: 31.4, hours: 0, urlopHours: 16, urlopVar: avg.perHour });
  assert.equal(plain.parts.urlop, C.r2(16 * 31.4));
  assert.equal(urlop.parts.urlop, C.r2(16 * (31.4 + avg.perHour)));
  assert.ok(urlop.parts.urlop > plain.parts.urlop);
  const s = C.salary({ month: '2026-09', rate: 31.4, hours: 160, nightHours: 160, ovt50: 4, bonus: 250 });
  const v = C.variableOf(s, { hours: 160, ovt50: 4 });
  assert.equal(v.hours, 164);
  assert.equal(v.var, C.r2(s.parts.night + s.parts.ovt50 + 250));
});

t('статьи AutoDoc: Dodatek DARK облагается, эквиваленты — нет, удержания из «на руки»', () => {
  const base = { month: '2026-10', rate: 30, hours: 100, young: true };
  const a = C.salary(base);
  const b = C.salary({ ...base, dark: 300 });
  assert.equal(C.r2(b.brutto - a.brutto), 300);
  assert.ok(b.zus > a.zus && b.health > a.health);           // dark входит в ZUS и здоровье
  const c = C.salary({ ...base, ekw: 20, deduct: 5 });
  assert.equal(c.brutto, a.brutto);                          // эквиваленты не в брутто
  assert.equal(C.r2(c.netto - a.netto), 15);
  const v = C.variableOf(b, { hours: 100 });
  assert.equal(v.var, 300);                                  // dark — переменная часть для отпускных
});

t('ulga dla młodych: сверх лимита 85 528 zł PIT считается', () => {
  const inp = { month: '2026-11', rate: 50, hours: 160, young: true };
  assert.equal(C.salary({ ...inp, ytd: 70000 }).pit, 0);              // до лимита
  const over = C.salary({ ...inp, ytd: 85528 });                      // лимит исчерпан
  const old = C.salary({ ...inp, young: false });
  assert.equal(over.pit, old.pit);
  const part = C.salary({ ...inp, ytd: 82528 });                      // 3000 из 8000 ещё без налога
  assert.equal(part.taxable, 5000);
  assert.ok(part.pit > 0 && part.pit < old.pit);
});

t('окно отпускных: 3 месяца по дате выплаты', () => {
  assert.deepEqual(C.urlopWindow('2026-08'), ['2026-04', '2026-05', '2026-06']);
  assert.deepEqual(C.urlopWindow('2026-01'), ['2025-09', '2025-10', '2025-11']);
});

t('премия за обецность: 0 пропусков ×1,25, 1 — ×0,8, с двух 0', () => {
  assert.deepEqual([0, 1, 2, 3, 5].map(C.premiumFactor), [1.25, 0.8, 0, 0, 0]);
  assert.equal(C.premiumFactor(undefined), 1);
  const base = { month: '2026-10', rate: 30, hours: 100, bonus: 400 };
  assert.equal(C.salary({ ...base, absences: 0 }).parts.bonus, 500);
  assert.equal(C.salary({ ...base, absences: 1 }).parts.bonus, 320);
  assert.equal(C.salary({ ...base, absences: 2 }).parts.bonus, 0);
  assert.equal(C.salary({ ...base, absences: 0 }).bonusBase, 400);
});

t('премия Indirect и Cross Training: вместе с пиками × обецность, облагается, переменная часть', () => {
  const base = { month: '2026-10', rate: 30, hours: 100 };
  const a = C.salary(base), b = C.salary({ ...base, indirect: 450 });
  assert.equal(b.parts.bonus, 450);                          // без данных о пропусках множитель 1
  const c = C.salary({ ...base, bonus: 400, indirect: 450, cross: 150, absences: 0 });
  assert.equal(c.parts.bonus, 1250); assert.equal(c.bonusPeaks, 500); assert.equal(c.indirect, 450); assert.equal(c.cross, 150);
  assert.equal(C.salary({ ...base, bonus: 400, indirect: 450, cross: 150, absences: 1 }).parts.bonus, 800);   // × 0,8
  assert.equal(C.salary({ ...base, indirect: 450, absences: 2 }).parts.bonus, 0);                             // 2 пропуска — премии нет
  assert.equal(C.r2(b.brutto - a.brutto), 450);
  assert.ok(b.zus > a.zus && b.pit > a.pit);
  assert.equal(C.variableOf(b, { hours: 100 }).var, 450);
});

t('номинальные часы 2026', () => {
  assert.equal(C.nominalHours('2026-01'), 160);   // 1 и 6 января — будни
  assert.equal(C.nominalHours('2026-10'), 176);
  assert.equal(C.nominalHours('2026-12'), 160);   // 24, 25 — будни, 26 — суббота
  assert.equal(C.iso(C.easter(2026)), '2026-04-05');
});

t('возраст и ulga', () => {
  assert.equal(C.youngStatus('2001-05-20', '2026-10').status, 'yes');   // 25 лет
  assert.equal(C.youngStatus('2000-10-20', '2026-10').status, 'partial'); // 26 в этом месяце
  assert.equal(C.youngStatus('2000-10-20', '2026-09').status, 'yes');
  assert.equal(C.youngStatus('1999-03-01', '2026-10').status, 'no');
  assert.equal(C.youngStatus('2001-10-20', '2026-10').status, 'yes');
  assert.equal(C.youngStatus('2001-10-20', '2027-10').status, 'partial');
  assert.equal(C.youngStatus('2001-10-20', '2027-09').status, 'yes');
  assert.equal(C.youngStatus('', '2026-10').status, 'unknown');
});

t('кошелёк: до 10-го прошлый месяц, с 10-го — текущий', () => {
  assert.equal(C.walletMonth(new Date(2026, 9, 8)), '2026-09');
  assert.equal(C.walletMonth(new Date(2026, 9, 9, 23, 59)), '2026-09');
  assert.equal(C.walletMonth(new Date(2026, 9, 10, 0, 1)), '2026-10');
  assert.equal(C.walletMonth(new Date(2026, 9, 13)), '2026-10');
  assert.equal(C.walletMonth(new Date(2026, 0, 3)), '2025-12');
  assert.equal(C.walletUntil('2026-09'), '2026-10-10');
  assert.equal(C.walletUntil('2026-12'), '2027-01-10');
  assert.equal(C.daysLeft('2026-10-10', new Date(2026, 9, 8, 20)), 2);
});

t('смена-день: ночная смена — день начала', () => {
  const now = new Date(2026, 9, 1, 7, 0);
  const at = (d, h, m = 0) => new Date(2026, 9, d, h, m);
  // ночная 22–06: записал утром, днём, посреди смены, после полуночи
  assert.equal(C.startedShiftDay('22:00', at(2, 6, 5)), '2026-10-01');
  assert.equal(C.startedShiftDay('22:00', at(2, 14)), '2026-10-01');
  assert.equal(C.startedShiftDay('22:00', at(2, 23)), '2026-10-02');
  assert.equal(C.startedShiftDay('22:00', at(3, 3)), '2026-10-02');
  assert.equal(C.startedShiftDay('22:00', at(2, 14), 1), '2026-09-30');
  // 00:00–06:00 — та же ночь, учётные сутки с 06:00
  assert.equal(C.startedShiftDay('00:00', at(2, 7)), '2026-10-01');
  // дневная 06–14: за 10 минут до конца — тот же день (раньше уезжало на вчера)
  assert.equal(C.startedShiftDay('06:00', at(1, 13, 50)), '2026-10-01');
  assert.equal(C.startedShiftDay('06:00', at(1, 15)), '2026-10-01');
  assert.equal(C.startedShiftDay('06:00', at(1, 5, 50)), '2026-09-30');
  assert.equal(C.startedShiftDay('14:00', at(1, 21, 55)), '2026-10-01');
  assert.equal(C.startedShiftDay('', at(1, 3)), '2026-09-30');
  assert.equal(C.shiftToday(new Date(2026, 9, 1, 2)), '2026-09-30');
  assert.equal(C.minutesBetween('22:00', '06:00'), 480);
  assert.equal(C.nightMinutes('22:00', '06:00'), 480);
  assert.equal(C.nightMinutes('14:00', '22:00'), 0);
  assert.equal(C.nightMinutes('20:00', '23:00'), 60);
});

t('премия за месяц — агрегатом', () => {
  const es = [
    { station: 'os', peaks: 400, hours: 8, shiftDate: '2026-10-01' },
    { station: 'os', peaks: 360, hours: 8, shiftDate: '2026-10-02' },
  ];
  const a = C.monthAgg(es, 'os', '2026-10');
  assert.equal(a.norm, 720);
  assert.equal(a.above, 40);
  assert.equal(a.rate, .61);                     // темп 47.5 → 48 → 46–52
  assert.equal(C.r2(a.bonus), 24.4);
});

t('график из schedule.json', () => {
  const sched = JSON.parse(readFileSync(new URL('../schedule.json', import.meta.url)));
  const p = C.monthPlan(sched, 'dark', 'A', '2026-10');
  assert.deepEqual(p.days[1], { from: '22:00', to: '06:00' });
  const o = C.monthPlan(sched, 'orange', 'A', '2026-09');
  assert.deepEqual(o.days[1], { from: '14:00', to: '22:00' });
  assert.deepEqual(o.days[7], { from: '06:00', to: '14:00' });
  assert.equal(C.monthPlan(sched, 'green', 'A', '2026-10'), null);
  const g = C.monthPlan(sched, 'green', 'D', '2026-11');
  assert.equal(Object.keys(g.days).length, 20);
  assert.deepEqual(g.days[9], { from: '06:00', to: '14:00' });
  assert.deepEqual(g.days[30], { from: '14:00', to: '22:00' });
  assert.equal(g.days[11], undefined);
  assert.equal(g.holidays[11], 'Święto Niepodległości');
});

t('обычный календарь без графика до конца 2027', () => {
  const sched = JSON.parse(readFileSync(new URL('../schedule.json', import.meta.url)));
  assert.equal(C.monthPlan(sched, 'orange', 'A', '2027-01'), null);
  const p = C.plainPlan('2027-01');
  assert.equal(p.plain, true);
  assert.deepEqual(p.days, {});
  assert.deepEqual(p.holidays, { 1: 'Nowy Rok', 6: 'Trzech Króli' });
  assert.deepEqual(C.plainPlan('2027-03').holidays, { 28: 'Wielkanoc', 29: 'Poniedziałek Wielkanocny' });
  assert.equal(C.plainPlan('2027-05').holidays[27], 'Boże Ciało');
  assert.equal(C.plainPlan('2027-12').holidays[24], 'Wigilia');
  assert.equal(C.plainPlan('2028-01'), null);
});

t('дополнительные станции: PI, OP, HR по штукам, ZK — за час', () => {
  assert.deepEqual(Object.keys(C.ST).filter(k => C.ST[k].extra), ['pi', 'op', 'hr', 'dp', 'rod', 'pod', 'zk']);
  assert.equal(C.calc('dp', 1600, 8).rate, .07);              // темп 200 → 197–208
  assert.equal(C.calc('rod', 1600, 8).rate, .11);
  assert.equal(C.calc('pod', 2000, 8).rate, .05);             // 250 → 236–251
  assert.equal(C.calc('rod', 2400, 8).rate, .19);             // 300 → от 290
  const pi = C.calc('pi', 1440, 8);                         // темп 180 → 179–189 → 0,10
  assert.equal(pi.norm, 1280); assert.equal(pi.rate, .10); assert.equal(C.r2(pi.bonus), 16);
  const hr = C.calc('hr', 1600, 8);                         // темп 200 → 191–205 → 0,096
  assert.equal(hr.rate, .096); assert.equal(C.r2(hr.bonus), C.r2((1600 - 1120) * .096));
  const zk = C.calc('zk', 960, 8);                          // 120 пачек/ч → 116–130 → 13,69 zł за час
  assert.equal(zk.rate, 13.69); assert.equal(C.r2(zk.bonus), C.r2(8 * 13.69));
  assert.equal(C.calc('zk', 800, 8).bonus, 0);              // темп 100 — норма, премии нет
  assert.equal(C.calc('zk', 1400, 8).rate, 20.83);          // 175 → от 161
  const es = [{ station: 'zk', peaks: 900, hours: 8, shiftDate: '2026-10-01' }, { station: 'zk', peaks: 1000, hours: 8, shiftDate: '2026-10-02' }];
  assert.equal(C.r2(C.monthAgg(es, 'zk', '2026-10').bonus), C.r2(16 * 13.69));   // месяц: 1900 / 16 ч = 118,75 → 119 → 13,69 zł/ч
});

t('odcinek: налоги сходятся, недоплата премии видна', () => {
  // выдуманный odcinek: 160 ч × 30 zł, премия 500, ночные, ulga dla młodych
  const night = C.r2(160 * .2 * 4806 / C.nominalHours('2026-10'));
  const brutto = C.r2(4800 + 500 + night), zus = C.r2(C.r2(brutto * .0976) + C.r2(brutto * .015) + C.r2(brutto * .0245));
  const hb = C.r2(brutto - zus), health = C.r2(hb * .09);
  const f = { rate: 30, hours: 160, base: 4800, bonus: 500, nightHours: 160, night, brutto, zusBase: brutto, zus, healthBase: hb, health,
    pitBase: Math.round(hb), pitPct: 12, ekw: 22.95, benefit: 10, netto: C.r2(brutto - zus - health - 10 + 22.95) };
  const ok = C.slipCheck([{ month: '2026-10', kind: 'main', f, ovt: {}, other: [] }], { young: true });
  assert.ok(['ok', 'warn'].includes(ok.level));
  assert.ok(ok.items.find(i => i.title === 'ZUS 13,71%').level === 'ok');
  assert.ok(ok.items.find(i => i.title === 'Składka zdrowotna 9%').level === 'ok');
  assert.equal(ok.pit, 0);
  assert.equal(ok.profile.deduct, 10); assert.equal(ok.profile.youngLikely, true);
  // ночные меньше 20% от минимальной — ошибка
  const lowNight = C.slipCheck([{ month: '2026-10', kind: 'main', f: { ...f, night: 100 }, ovt: {}, other: [] }], { young: true });
  assert.ok(lowNight.items.some(i => i.level === 'bad' && /Ночная/.test(i.title)));
  // премия меньше, чем по пикам в трекере
  const low = C.slipCheck([{ month: '2026-10', kind: 'main', f, ovt: {}, other: [] }], { young: true, tracker: { bonusBase: 480, bonus: 600, pf: 1.25 } });
  assert.equal(low.level, 'bad');
  assert.match(low.items.find(i => i.level === 'bad').text, /100,00 zł/);
  // Indirect тоже в премии: (480 + 100) × 1,25 = 725, в odcinku 500 — не хватает 225
  const ind = C.slipCheck([{ month: '2026-10', kind: 'main', f, ovt: {}, other: [] }], { young: true, tracker: { bonusBase: 480, bonus: 725, pf: 1.25, indirect: 100 } });
  assert.match(ind.items.find(i => i.level === 'bad').text, /\(пики 480,00 \+ Indirect 100,00\) × 1,25.*Не хватает 225,00 zł/);
  const onlyInd = C.slipCheck([{ month: '2026-10', kind: 'main', f, ovt: {}, other: [] }], { young: true, tracker: { bonusBase: 0, bonus: 500, pf: 1.25, indirect: 500 } });
  assert.equal(onlyInd.items.find(i => i.title === 'Премия').level, 'ok');
  // 26+: PIT = 12% от базы − 300; без PIT-2 — предупреждение
  const pb = Math.round(hb - 250), pit = Math.round(pb * .12 - 300);
  const old = { ...f, pitBase: pb, pit, netto: C.r2(brutto - zus - health - pit - 10 + 22.95) };
  const r = C.slipCheck([{ month: '2026-10', kind: 'main', f: old, ovt: {}, other: [] }], { young: false });
  assert.equal(r.items.find(i => i.title === 'PIT').level, 'ok'); assert.equal(r.profile.kup, 'local');
  const no2 = { ...old, pit: Math.round(pb * .12), netto: C.r2(brutto - zus - health - Math.round(pb * .12) - 10 + 22.95) };
  assert.equal(C.slipCheck([{ month: '2026-10', kind: 'main', f: no2, ovt: {}, other: [] }], { young: false }).items.find(i => /PIT/.test(i.title)).level, 'warn');
});

t('проверка odcinka по-польски', () => {
  const f = { brutto: 1000, zus: 137.1, netto: 862.9, bonus: 100 };
  C.setLang('pl');
  try {
    const r = C.slipCheck([{ month: '2026-10', kind: 'main', f, ovt: {}, other: [] }], { tracker: { bonusBase: 200, bonus: 250, pf: 1.25 } });
    const bad = r.items.find(i => i.level === 'bad');
    assert.equal(bad.title, 'Premia niedopłacona');
    assert.match(bad.text, /Brakuje 150,00 zł/);
    assert.ok(!/[А-Яа-яЁё]/.test(JSON.stringify(r.items)));
  } finally { C.setLang('ru'); }
});

t('дата зарплаты: до 10-го, выходные и опыт людей', () => {
  // 10.11.2026 — вторник: 80% в понедельник 9-го, 100% к 10-му
  assert.deepEqual(C.payday('2026-10').days, [{ day: '2026-11-09', p: .8 }, { day: '2026-11-10', p: 1 }]);
  // 9 и 10 мая 2026 — выходные: деньги 8-го, в пятницу
  assert.deepEqual(C.payday('2026-04').days, [{ day: '2026-05-08', p: 1 }]);
  // 10.08.2026 — понедельник, накануне выходные: только 10-е
  assert.deepEqual(C.payday('2026-07').days, [{ day: '2026-08-10', p: 1 }]);
  // 10.10.2026 — суббота: срок пятница 9-го, 80% в четверг 8-го
  assert.equal(C.payday('2026-09').deadline, '2026-10-09');
  assert.equal(C.payday('2026-09').days[0].day, '2026-10-08');
  // опыт: три месяца подряд в срок — вероятность «накануне» падает
  const rep = { '2026-06': { '2026-07-10': 5 }, '2026-07': { '2026-08-10': 4 }, '2026-08': { '2026-09-10': 6, '2026-09-09': 1 } };
  const p = C.payday('2026-10', rep);
  assert.equal(p.src, 'data'); assert.equal(p.months, 3);
  assert.ok(p.days[0].p < .5 && p.days[0].day === '2026-11-09');
  // отметка позже срока не учит прогноз
  assert.deepEqual(C.payday('2026-10', { '2026-09': { '2026-10-15': 1 } }).days, C.payday('2026-10').days);
  // отметки за сам месяц — факт
  assert.equal(C.payday('2026-09', { '2026-09': { '2026-10-08': 3, '2026-10-09': 1 } }).actual, '2026-10-08');
});

// Сверка с таблицей Uli Bonus. Числа выдуманные, формат — как при копировании
// из Google Таблиц (ячейки через Tab, пробел в тысячах, «zł» в деньгах).
t('таблица Uli Bonus: строки станций, frekwencja и период', () => {
  const row = (...c) => c.join('\t');
  const txt = [
    row('Jan Testowy', '1234', '', 'AT', '120', '3 000', '-', '15:50:00', '-', '40,0%', '0:10:00', '16:00:00', '187,5', '156%', '1 920', '1 080', '0,220 zł', '237,60 zł'),
    row('', '', '', 'OS', '45', '700', '-', '11:45:00', '-', '30,0%', '0:15:00', '12:00:00', '58,3', '130%', '540', '160', '0,631 zł', '100,96 zł'),
    row('Premia sztuki', '338,56 zł', '', 'INV PLC', '315', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '-', '- zł', '- zł'),
    row('Premia indirect', '10,00 zł', '', 'OS PLC', '144', '-', '-', '-'),
    row('Suma incydentów', '1'), row('Mnożnik frekwencji', '0,80'), row('Suma Premii', '278,85 zł'), row('Cross Training', '25,00 zł'),
    row('OD 6:00', '01.11.26'), row('DO 6:00', '08.11.26'),
  ].join('\n');
  const s = C.parseSheet(txt);
  assert.deepEqual(s.rows.pa, { peaks: 3000, hours: 16, bonus: 237.6 });
  assert.deepEqual(s.rows.os, { peaks: 700, hours: 12, bonus: 100.96 });
  assert.equal(Object.keys(s.rows).length, 2);                 // пустые OS PLC и INV PLC не берём
  assert.equal(s.from, '2026-11-01'); assert.equal(s.to, '2026-11-08');
  assert.equal(s.incidents, 1); assert.equal(s.mult, 0.8); assert.equal(s.indirect, 10); assert.equal(s.total, 278.85); assert.equal(s.sztuki, 338.56); assert.equal(s.cross, 25);
  // таблица считает так же, как трекер: норма и ставка по «Czas + doliczony»
  assert.equal(r(C.calc('pa', 3000, 16).bonus), 237.6);
  assert.equal(r(C.calc('os', 700, 12).bonus), 100.96);
  // руками набранная строка и время с секундами
  assert.deepEqual(C.parseSheet('CON PIC 1500 4:30:00 98,70').rows.pc, { peaks: 1500, hours: 4.5, bonus: 98.7 });
  assert.equal(C.parseSheet('HR PIC L\t120\t50\t1:00:00').rows.hr, undefined);    // не путаем с DIR REC H/R
  assert.equal(C.parseDur('33:40:25').toFixed(4), '33.6736');
  assert.equal(C.parseDur('7,5'), 7.5); assert.equal(C.parseDur('1:75'), null);
  assert.equal(C.parseNum('1 060,94 zł'), 1060.94); assert.equal(C.parseNum('41,3%'), null); assert.equal(C.parseNum('-'), null);
});

t('раскладка итогов таблицы по сменам: суммы точные, куски ≤ 8 ч', () => {
  const days = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
  const items = [{ st: 'pa', peaks: 3001, hours: 33.6736 }, { st: 'pc', peaks: 900, hours: 3.2783 }, { st: 'sio', peaks: 2, hours: 20 }];
  const out = C.sheetSpread(items, days);
  for (const it of items) {
    const es = out.filter(e => e.station === it.st);
    assert.equal(es.reduce((s, e) => s + e.peaks, 0), it.peaks);
    assert.ok(Math.abs(es.reduce((s, e) => s + e.hours, 0) - it.hours) < 1e-6);
    assert.equal(new Set(es.map(e => e.day)).size, es.length);   // станция — не дважды в один день
    assert.ok(es.every(e => e.peaks > 0 && e.hours > 0 && e.hours <= 16));
  }
  assert.equal(out.filter(e => e.station === 'pa').length, 5);
  assert.ok(out.filter(e => e.station === 'pa').every(e => e.hours <= 8));
  assert.equal(out.filter(e => e.station === 'sio').length, 2);  // 2 штуки — не больше 2 кусков
  const load = d => out.filter(e => e.day === d).reduce((s, e) => s + e.hours, 0);
  assert.ok(Math.max(...days.map(load)) - Math.min(...days.map(load)) <= Math.max(...out.map(e => e.hours)));   // дни загружены ровно
  // уже записанные часы дня тоже учитываются: занятый день получает меньше
  const busy = C.sheetSpread([{ st: 'pc', peaks: 100, hours: 3 }], days, 8, { '2026-11-02': 8 });
  assert.notEqual(busy[0].day, '2026-11-02');
  assert.equal(C.calc('pa', 3001, 33.6736).bonus, C.calc('pa', ...['peaks', 'hours'].map(k => out.filter(e => e.station === 'pa').reduce((s, e) => s + e[k], 0))).bonus);
  assert.deepEqual(C.sheetSpread(items, []), []);
});

// OCR: слова с рамками, как их отдаёт Tesseract. Числа выдуманные. Строки
// с наклоном, «3 000» разбито на два слова, у одной строки нет названия.
t('OCR: строки таблицы по словам с рамками, станция узнаётся и без названия', () => {
  const words = [];
  // «a|b» — два слова через узкий пробел (тысячи), остальное — отдельные ячейки
  const row = (y, cells, tilt = 0.02) => { let x = 100; for (const c of cells) { let cx = x; for (const part of c ? c.split('|') : []) { words.push({ t: part, c: 90, x0: cx, x1: cx + part.length * 9, y0: y + cx * tilt, y1: y + 16 + cx * tilt }); cx += part.length * 9 + 5; } x += c && c.length > 6 ? 110 : 80; } };
  row(100, ['Premia', 'sztuki', '338,56', 'zł', 'AT', '120', '3|000', '-', '15:50:00', '-', '40,0%', '0:10:00', '16:00:00', '187,5', '156%', '1920', '1080', '0,220', 'zł', '237,60', 'zł']);
  row(140, ['Premia', 'indirect', '10,00', 'zł', '', '45', '700', '-', '11:45:00', '-', '30,0%', '0:15:00', '12:00:00', '58,3', '130%', '540', '160', '0,631', 'zł', '100,96', 'zł']);
  row(180, ['Suma', 'Incydentów', '1', '', 'INV', 'PLC', '315', '-', '-', '-', '-', '-', '-', '-']);
  row(220, ['Mnożnik', 'frekwencji', '0,80']);
  row(240, ['Cross', 'Training', '25,00', 'zł']);
  row(260, ['OD', '6:00', '01.11.26']);
  row(300, ['DO', '6:00', '08.11.26']);
  const s = C.ocrSheet(words);
  assert.deepEqual(Object.keys(s.rows).sort(), ['os', 'pa']);
  assert.equal(s.rows.pa.peaks, 3000); assert.equal(s.rows.pa.hours, 16); assert.equal(s.rows.pa.bonus, 237.6); assert.equal(s.rows.pa.ok, true);
  assert.equal(s.rows.os.peaks, 700); assert.equal(s.rows.os.hours, 12); assert.equal(s.rows.os.ok, true);   // название не прочиталось
  assert.equal(s.from, '2026-11-01'); assert.equal(s.to, '2026-11-08');
  assert.equal(s.incidents, 1); assert.equal(s.mult, 0.8); assert.equal(s.indirect, 10); assert.equal(s.sztuki, 338.56); assert.equal(s.cross, 25);
});

t('OCR: норма в таблице не по регламенту — строка помечена, мусор не берём', () => {
  const words = [], put = (y, cells) => cells.forEach((c, i) => words.push({ t: c, x0: 100 + i * 90, x1: 150 + i * 90, y0: y, y1: y + 16 }));
  // 54 × 4:30 = 243 по регламенту, а в таблице норма 250 (250 + 50 = 300)
  put(100, ['SIO', '54', '300', '4:20:00', '0:10:00', '4:30:00', '66,7', '250', '50', '0,310', 'zł', '15,50', 'zł']);
  put(140, ['12', '0:02:00', '99999']);                        // темп неправдоподобный — не станция
  put(180, ['OD', '6:00', '31.13.26']);                         // 13-й месяц — не дата
  const s = C.ocrSheet(words);
  assert.deepEqual(Object.keys(s.rows), ['sio']);
  assert.equal(s.rows.sio.peaks, 300); assert.equal(s.rows.sio.hours, 4.5); assert.equal(s.rows.sio.bonus, 15.5);
  assert.equal(s.rows.sio.ok, false); assert.equal(s.rows.sio.why, 'norm'); assert.equal(s.rows.sio.normSheet, 250);
  assert.equal(s.from, '');
});

t('OCR: бинаризация делает текст на цветных и тёмных ячейках чёрным, фон белым', () => {
  const w = 60, h = 20, px = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = x < 30 ? 150 : 50;   // зелёная и тёмная ячейки
  px[10 * w + 10] = 20; px[10 * w + 45] = 240;                                                // тёмная точка на зелёном, белая на тёмном
  const b = C.ocrBinarize(px, w, h, 4, 28);
  assert.equal(b[10 * w + 10], 0); assert.equal(b[10 * w + 45], 0);
  assert.equal(b[3 * w + 5], 255); assert.equal(b[3 * w + 50], 255);
  const m = C.ocrMerge([{ t: '6', c: 40, x0: 0, x1: 10, y0: 0, y1: 10 }, { t: '837', c: 50, x0: 14, x1: 40, y0: 0, y1: 10 }], [{ t: '6837', c: 90, x0: 0, x1: 40, y0: 0, y1: 10 }]);
  assert.deepEqual(m.map(x => x.t), ['6837']);
});

t('праздники: крупные — за месяц и неделю после, мелкие — 2–3 дня', () => {
  const at = d => C.holidayNow(new Date(d + 'T10:00:00'));
  assert.equal(at('2026-11-23'), null);                                     // до зимнего окна
  assert.deepEqual(at('2026-11-24'), { id: 'xmas', tier: 'major', day: '2026-12-24', left: 30 });
  assert.equal(at('2026-12-26').id, 'xmas'); assert.equal(at('2026-12-27').id, 'newyear');
  assert.deepEqual(at('2027-01-07'), { id: 'newyear', tier: 'major', day: '2027-01-01', left: -6 });
  assert.equal(at('2027-01-08'), null);
  assert.equal(at('2026-11-28').id, 'andrzejki');                            // мелкий внутри зимнего окна важнее
  assert.equal(at('2026-03-05'), null); assert.equal(at('2026-03-06').id, 'women'); assert.equal(at('2026-03-08').left, 0); assert.equal(at('2026-03-09').id, 'easter');   // дальше — окно Пасхи (5.04)
  assert.equal(at('2026-10-01').id, 'halloween'); assert.equal(at('2026-11-07').id, 'halloween'); assert.equal(at('2026-11-08'), null);
  assert.equal(at('2026-04-05').id, 'easter');                               // Пасха 2026 — 5 апреля
  assert.equal(at('2026-02-12').id, 'fatthu'); assert.equal(at('2026-02-13').id, 'valentine');   // Tłusty czwartek (Пасха − 52) и Валентин рядом
});

function r(x) { return Math.round(x * 100) / 100; }
console.log(`\n${n} проверок пройдено`);
