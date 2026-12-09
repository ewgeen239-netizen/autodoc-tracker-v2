/*  AutoDoc Tracker — чистая логика без DOM.
 *  Один файл и для приложения (window.Core), и для тестов под node (module.exports).
 *  Здесь всё, что считает деньги и даты: премия за пики, смена-день,
 *  график бригад, польская зарплата 2026, цикл «кошелька» до 10-го числа.
 */
(function (root) {
  'use strict';

  // ── станции и таблицы премий (M13 Outbound) ───────────────────────
  // tr: [от ppc/h, до ppc/h, zł за штуку сверх нормы]
  const ST = {
    os:  { name: 'OS',  full: 'Oversize',       norm: 45,  maxP: 86,  col: '#F2C230',
           tr: [[0,45,0],[46,52,.61],[53,59,.631],[60,67,.651],[68,74,.681],[75,81,.70],[82,85,.72],[86,999,.74]] },
    pa:  { name: 'PA',  full: 'Packing Auto',   norm: 120, maxP: 211, col: '#4C8DF6',
           tr: [[0,120,0],[121,133,.05],[134,142,.09],[143,151,.14],[152,167,.17],[168,182,.20],[183,210,.22],[211,999,.24]] },
    sio: { name: 'SIO', full: 'Single Item',    norm: 54,  maxP: 96,  col: '#B07CF2',
           tr: [[0,54,0],[55,60,.22],[61,64,.27],[65,68,.31],[69,75,.36],[76,82,.39],[83,95,.44],[96,999,.46]] },
    pc:  { name: 'PC',  full: 'Picking Consol', norm: 225, maxP: 395, col: '#F27A1A',
           tr: [[0,225,0],[226,250,.04],[251,267,.06],[268,283,.08],[284,313,.09],[314,342,.10],[343,394,.121],[395,999,.141]] },
    plc: { name: 'PLC', full: 'Placement Consol', norm: 180, maxP: 317, col: '#3DBE7A',
           tr: [[0,180,0],[181,200,.04],[201,214,.06],[215,227,.08],[228,250,.10],[251,274,.12],[275,316,.16],[317,999,.18]] },
    // Дополнительные станции (Regulamin § 6, пункты f, j, k, m, o, r, s). extra — по
    // умолчанию под кнопкой «Дополнительно»; свои 3–5 станций человек выбирает сам.
    // hourly — ставка не за штуку, а за час:
    // премия = часы × ставка ступени (Załadunek, Aneks 2/2026 с 01.06.2026).
    pi:  { name: 'PI',  full: 'Picking Inventory',  norm: 160, maxP: 282, col: '#2EC4B6', extra: true,
           tr: [[0,160,0],[161,178,.08],[179,189,.10],[190,202,.12],[203,222,.14],[223,243,.16],[244,281,.19],[282,999,.21]] },
    op:  { name: 'OP',  full: 'Oversize Placement', norm: 144, maxP: 253, col: '#E85D75', extra: true,
           tr: [[0,144,0],[145,160,.07],[161,170,.08],[171,181,.11],[182,200,.13],[201,218,.15],[219,252,.17],[253,999,.19]] },
    hr:  { name: 'HR',  full: 'Direct Receive HR',  norm: 140, maxP: 256, col: '#7FB241', extra: true,
           tr: [[0,140,0],[141,158,.03],[159,176,.061],[177,190,.076],[191,205,.096],[206,230,.11],[231,255,.132],[256,999,.146]] },
    dp:  { name: 'DP',  full: 'Disassembly Pallet', norm: 165, maxP: 290, col: '#5BB8F2', extra: true,
           tr: [[0,165,0],[166,183,.03],[184,196,.05],[197,208,.07],[209,229,.09],[230,251,.11],[252,289,.13],[290,999,.15]] },
    rod: { name: 'ROD', full: 'Receiving On Demand', norm: 165, maxP: 290, col: '#F29BC9', extra: true,
           tr: [[0,165,0],[166,183,.07],[184,196,.09],[197,208,.11],[209,229,.13],[230,250,.15],[251,289,.17],[290,999,.19]] },
    pod: { name: 'POD', full: 'Putwall On Demand', norm: 212, maxP: 372, col: '#A3D977', extra: true,
           tr: [[0,212,0],[213,235,.03],[236,251,.05],[252,267,.07],[268,295,.08],[296,322,.09],[323,371,.11],[372,999,.12]] },
    zk:  { name: 'ZK',  full: 'Załadunek kontenerów', norm: 100, maxP: 161, col: '#C98B5A', extra: true, hourly: true,
           tr: [[0,100,0],[101,110,8.92],[111,115,11.90],[116,130,13.69],[131,145,16.07],[146,160,17.85],[161,999,20.83]] },
  };

  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

  function rateFor(st, pph) {
    const tr = ST[st].tr;
    for (const [lo, hi, r] of tr) if (pph >= lo && pph <= hi) return r;
    return tr[tr.length - 1][2];
  }

  // Премия по одной записи (для предпросмотра). Ставка — по округлённому темпу.
  // У почасовых станций премия = часы × ставка, штуки сверх нормы только для справки.
  function calc(st, peaks, hours) {
    const pph = hours > 0 ? peaks / hours : 0;
    const norm = Math.round(ST[st].norm * hours);
    const above = Math.max(0, peaks - norm);
    const rate = rateFor(st, Math.round(pph));
    return { pph, norm, above, rate, bonus: ST[st].hourly ? hours * rate : above * rate };
  }

  // Премия за месяц считается агрегатом: все пики и часы станции за месяц →
  // средний темп → ставка → премия. Не сумма премий по дням.
  function monthAgg(entries, st, mk) {
    const es = entries.filter(e => e.station === st && String(e.shiftDate || '').slice(0, 7) === mk);
    const P = es.reduce((s, e) => s + (+e.peaks || 0), 0);
    const H = es.reduce((s, e) => s + (+e.hours || 0), 0);
    const c = calc(st, P, H);
    return { P, H, pph: c.pph, norm: c.norm, above: c.above, rate: c.rate, bonus: c.bonus,
             shifts: new Set(es.map(e => e.shiftDate)).size, n: es.length };
  }
  function monthBonus(entries, mk) {
    return Object.keys(ST).reduce((s, st) => s + monthAgg(entries, st, mk).bonus, 0);
  }
  function monthSnapshot(entries, mk) {
    const es = entries.filter(e => String(e.shiftDate || '').slice(0, 7) === mk);
    const peaks = es.reduce((s, e) => s + (+e.peaks || 0), 0);
    const hours = es.reduce((s, e) => s + (+e.hours || 0), 0);
    const st = {};
    Object.keys(ST).forEach(k => {
      const a = monthAgg(entries, k, mk);
      if (a.P) st[k] = { peaks: a.P, hours: r2(a.H), bonus: r2(a.bonus), ppc: r2(a.pph) };
    });
    return { bonus: r2(monthBonus(entries, mk)), peaks, hours: r2(hours),
             shifts: new Set(es.map(e => e.shiftDate)).size,
             ppc: r2(hours > 0 ? peaks / hours : 0), st };
  }

  // ── даты (всегда по местному времени, не через toISOString) ───────
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const monthKey = d => iso(d).slice(0, 7);
  const addDays = (dayISO, n) => { const [y, m, d] = dayISO.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
  const addMonths = (mk, n) => { const [y, m] = mk.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return monthKey(d); };
  const hmMin = t => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
  const daysInMonth = mk => { const [y, m] = mk.split('-').map(Number); return new Date(y, m, 0).getDate(); };

  // ── смена-день ────────────────────────────────────────────────────
  // Ночная смена 22:00–06:00 — одна смена; она принадлежит дню, в который
  // началась. Учётные сутки начинаются в 06:00. Так же считает bot.py.
  const SHIFT_CUT_H = 6;
  const shiftDayFrom = d => { const x = new Date(d); if (x.getHours() < SHIFT_CUT_H) x.setDate(x.getDate() - 1); return iso(x); };
  const shiftToday = (now = new Date()) => shiftDayFrom(now);
  const shiftYest = (now = new Date()) => { const d = new Date(now); d.setDate(d.getDate() - 1); return shiftDayFrom(d); };

  function shiftBounds(dayISO, from, to) {
    const a = hmMin(from), b = hmMin(to);
    if (a === null || b === null) return null;
    const [y, m, d] = dayISO.split('-').map(Number);
    const st = new Date(y, m - 1, d, Math.floor(a / 60), a % 60);
    const en = new Date(y, m - 1, d, Math.floor(b / 60), b % 60);
    if (b <= a) en.setDate(en.getDate() + 1);
    return { st, en };
  }

  // День смены по её началу: последний раз, когда часы показывали `from`, не позже now
  // (back=1 — смена сутками раньше). Конец смены не важен: запись посреди смены
  // или за минуту до её конца остаётся на дне начала, а не уезжает на день назад.
  function startedShiftDay(from, now = new Date(), back = 0) {
    const a = hmMin(from);
    const s = new Date(now);
    if (a !== null) {
      s.setHours(Math.floor(a / 60), a % 60, 0, 0);
      if (s > now) s.setDate(s.getDate() - 1);
    }
    s.setDate(s.getDate() - back);
    return shiftDayFrom(s);
  }

  function minutesBetween(from, to) {
    const a = hmMin(from), b = hmMin(to);
    if (a === null || b === null) return 0;
    let d = b - a;
    if (d <= 0) d += 1440;
    return d;
  }

  // Сколько минут промежутка from–to попадает в ночь 22:00–06:00 (pora nocna).
  function nightMinutes(from, to) {
    const a = hmMin(from); const len = minutesBetween(from, to);
    if (a === null || !len) return 0;
    let n = 0;
    for (let t = a; t < a + len; t++) { const m = t % 1440; if (m >= 1320 || m < 360) n++; }
    return n;
  }

  // ── график бригад (schedule.json) ─────────────────────────────────
  function parseSpan(s) {
    const txt = String(s || '');
    const sep = ['–', '—', '-'].find(x => txt.includes(x));
    if (!sep) return null;
    const [a, b] = txt.split(sep);
    const one = p => { const [h, m] = p.trim().split(':'); return `${pad(+h)}:${pad(+(m || 0))}`; };
    return { from: one(a), to: one(b) };
  }

  // {день: {from,to}} для бригады/подгруппы; праздники отдельно.
  function monthPlan(sched, team, group, mk) {
    const t = sched && sched.teams && sched.teams[team];
    if (!t) return null;
    const m = (sched[t.sch] || {})[mk];
    if (!m) return null;
    const days = m.groups ? (m.groups[group] || []) : (m.w || []);
    const times = m.t || {};
    const out = {};
    days.forEach(d => { out[d] = parseSpan(times[String(d)] || t.defT); });
    return { days: out, holidays: m.h || {}, label: t.label };
  }

  // ── польские праздники и номинальные часы ─────────────────────────
  function easter(y) {                                   // алгоритм Гаусса/Мееуса
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }
  function plHolidays(y) {
    const e = easter(y), plus = n => iso(new Date(y, e.getMonth(), e.getDate() + n));
    const fixed = ['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-25', '12-26'];
    if (y >= 2025) fixed.push('12-24');                  // Wigilia — wolna od 2025
    return new Set([...fixed.map(md => `${y}-${md}`), iso(e), plus(1), plus(49), plus(60)]);
  }
  // Названия праздников — для обычного календаря, когда графика на месяц нет.
  const PL_HOL = { '01-01': 'Nowy Rok', '01-06': 'Trzech Króli', '05-01': 'Święto Pracy', '05-03': 'Święto Konstytucji 3 Maja',
    '08-15': 'Wniebowzięcie NMP', '11-01': 'Wszystkich Świętych', '11-11': 'Święto Niepodległości', '12-24': 'Wigilia',
    '12-25': 'Boże Narodzenie', '12-26': 'Boże Narodzenie' };
  function plHolidayNames(y) {
    const e = easter(y), plus = n => iso(new Date(y, e.getMonth(), e.getDate() + n)), out = {};
    plHolidays(y).forEach(day => { out[day] = PL_HOL[day.slice(5)] || ''; });
    out[iso(e)] = 'Wielkanoc'; out[plus(1)] = 'Poniedziałek Wielkanocny';
    out[plus(49)] = 'Zielone Świątki'; out[plus(60)] = 'Boże Ciało';
    return out;
  }
  // Обычный календарь без смен — для месяцев без графика, до конца PLAIN_UNTIL.
  const PLAIN_UNTIL = '2027-12';
  function plainPlan(mk) {
    if (!/^\d{4}-\d{2}$/.test(mk) || mk > PLAIN_UNTIL) return null;
    const names = plHolidayNames(+mk.slice(0, 4)), holidays = {};
    Object.keys(names).filter(day => day.slice(0, 7) === mk).forEach(day => { holidays[String(+day.slice(8))] = names[day]; });
    return { days: {}, holidays, label: '', plain: true };
  }
  // Wymiar czasu pracy: 8 ч × (будни − праздники в будни − праздники в субботу).
  function nominalHours(mk) {
    const [y, m] = mk.split('-').map(Number), hol = plHolidays(y);
    let h = 0;
    for (let d = 1; d <= daysInMonth(mk); d++) {
      const dt = new Date(y, m - 1, d), dow = dt.getDay(), key = iso(dt);
      if (dow >= 1 && dow <= 5 && !hol.has(key)) h += 8;
      if (dow === 6 && hol.has(key)) h -= 8;
    }
    return h;
  }

  // ── зарплата: umowa o pracę, Польша 2026 ──────────────────────────
  const TAX = {
    MIN_WAGE: { 2025: 4666, 2026: 4806 },
    ZUS: { em: .0976, rent: .015, chor: .0245 },        // 13.71% всего
    HEALTH: .09,
    PIT: .12,
    PIT_REDUCE: 300,                                     // kwota zmniejszająca (PIT-2)
    KUP: { local: 250, commute: 300 },
    NIGHT: .20,
    YOUNG_LIMIT: 85528,
    PPK_EMP: .02, PPK_ER: .015,
  };
  const minWage = y => TAX.MIN_WAGE[y] || TAX.MIN_WAGE[Math.max(...Object.keys(TAX.MIN_WAGE).map(Number))];

  /*  in: {
   *    month:'YYYY-MM', rate, hours (всего отработано по графику, без сверхурочных),
   *    nightHours (из них в 22–6), urlopHours, ovt50, ovt100, ovtNight (сверхурочные в 22–6),
   *    urlopVar (средняя переменная часть за час отпуска, zł/ч — см. urlopAverage),
   *    absences (пропуски за месяц: премия ×1,25 / ×0,8 / 0 — см. premiumFactor),
   *    dark (Dodatek DARK, брутто), ekw (эквиваленты за одежду/стирку — без налога),
   *    deduct (удержания из «на руки»: benefit и т.п.), ytd (брутто с начала года до месяца — для лимита ulga),
   *    bonus (премия за пики, брутто), indirect (премия Indirect из pasku), cross (Cross Training) —
   *    всё это премия: (пики + Indirect + Cross Training) × множитель обецности (×1,25 / ×0,8 / 0),
 *    extra (прочие доплаты брутто),
   *    young:true|false, kup:'local'|'commute', pit2:true|false, ppk:true|false,
   *    nightBasis:'min'|'own'
   *  }  */
  function salary(inp) {
    const mk = inp.month, y = +mk.slice(0, 4);
    const rate = Math.max(0, +inp.rate || 0);
    const num = k => Math.max(0, +inp[k] || 0);
    const hours = num('hours'), nightH = Math.min(num('nightHours'), hours);
    const urlopH = num('urlopHours'), o50 = num('ovt50'), o100 = num('ovt100');
    const oNight = Math.min(num('ovtNight'), o50 + o100);
    const nom = nominalHours(mk);
    const minHourly = nom ? minWage(y) / nom : 0;
    const nightRate = TAX.NIGHT * (inp.nightBasis === 'own' ? rate : minHourly);
    // Отпускные = ставка + средняя переменная часть (ночные, сверхурочные, премии)
    // за 3 предыдущих месяца в пересчёте на час. Поэтому час отпуска обычно дороже.
    const urlopVar = Math.max(0, +inp.urlopVar || 0);
    const urlopRate = rate + urlopVar;

    const parts = {
      base: r2(hours * rate),
      urlop: r2(urlopH * urlopRate),
      night: r2((nightH + oNight) * nightRate),
      ovt50: r2(o50 * rate * 1.5),
      ovt100: r2(o100 * rate * 2),
      // премия = (пики + Indirect + Cross Training) × обецность — так считает и Uli Bonus
      bonus: r2((Math.max(0, +inp.bonus || 0) + Math.max(0, +inp.indirect || 0) + Math.max(0, +inp.cross || 0)) * premiumFactor(inp.absences)),
      dark: r2(Math.max(0, +inp.dark || 0)),
      extra: r2(Math.max(0, +inp.extra || 0)),
    };
    const brutto = r2(Object.values(parts).reduce((s, v) => s + v, 0));

    const zusParts = { em: r2(brutto * TAX.ZUS.em), rent: r2(brutto * TAX.ZUS.rent), chor: r2(brutto * TAX.ZUS.chor) };
    const zus = r2(zusParts.em + zusParts.rent + zusParts.chor);
    const health = r2((brutto - zus) * TAX.HEALTH);
    const ppkEmp = inp.ppk ? r2(brutto * TAX.PPK_EMP) : 0;
    const ppkEr = inp.ppk ? r2(brutto * TAX.PPK_ER) : 0;   // взнос работодателя — доход для PIT
    const kup = TAX.KUP[inp.kup === 'commute' ? 'commute' : 'local'];
    // Ulga dla młodych освобождает доход до 85 528 zł в год. Когда с начала года
    // набралось больше, PIT считается с той части, что вышла за лимит.
    const ytd = Math.max(0, +inp.ytd || 0);
    const exemptLeft = inp.young ? Math.max(0, TAX.YOUNG_LIMIT - ytd) : 0;
    const taxable = inp.young ? Math.max(0, brutto - exemptLeft) : brutto;
    const share = brutto > 0 ? taxable / brutto : 0;
    const pitBase = taxable > 0 ? Math.max(0, Math.round(taxable - zus * share - kup + ppkEr)) : 0;
    const pit = taxable > 0 ? Math.max(0, Math.round(pitBase * TAX.PIT - (inp.pit2 === false ? 0 : TAX.PIT_REDUCE))) : 0;
    const ekw = r2(Math.max(0, +inp.ekw || 0));            // эквиваленты: без ZUS и PIT
    const deduct = r2(Math.max(0, +inp.deduct || 0));
    const netto = r2(brutto - zus - health - pit - ppkEmp + ekw - deduct);

    return { month: mk, rate, nominal: nom, minHourly: r2(minHourly), nightRate: r2(nightRate),
             urlopVar: r2(urlopVar), urlopRate: r2(urlopRate),
             bonusBase: r2(Math.max(0, +inp.bonus || 0)), premiumFactor: premiumFactor(inp.absences),
             bonusPeaks: r2(Math.max(0, +inp.bonus || 0) * premiumFactor(inp.absences)), indirect: r2(Math.max(0, +inp.indirect || 0)),
             cross: r2(Math.max(0, +inp.cross || 0)),
             parts, brutto, zus, zusParts, health, ppkEmp, ppkEr, kup, pitBase, pit, ekw, deduct, netto,
             young: !!inp.young, taxable: r2(taxable), exemptLeft: r2(exemptLeft) };
  }

  // ── премия за обецность ───────────────────────────────────────────
  // Без пропусков премия ×1,25, с одним пропуском ×0,8, с двумя и больше
  // премии нет. absences не задан — множитель 1 (чистая премия).
  const ATTENDANCE = [1.25, 0.8];
  function premiumFactor(absences) {
    if (absences === undefined || absences === null || absences === '') return 1;
    const n = Math.max(0, Math.floor(+absences || 0));
    return n < ATTENDANCE.length ? ATTENDANCE[n] : 0;
  }

  // ── отпускные: средняя переменная часть за час ────────────────────
  // Kodeks pracy, rozporządzenie o urlopach (§ 9): składniki zmienne за 3 месяца
  // перед отпуском делятся на часы, реально отработанные в этих месяцах.
  // months: [{ var: сумма переменных выплат zł, hours: отработанные часы }]
  function urlopAverage(months) {
    const ok = (months || []).filter(m => m && m.hours > 0);
    const V = ok.reduce((s, m) => s + (+m.var || 0), 0), H = ok.reduce((s, m) => s + m.hours, 0);
    return { perHour: H > 0 ? r2(V / H) : 0, months: ok.length, var: r2(V), hours: H };
  }
  // Переменная часть одного месяца из результата salary(): премия, сверхурочные
  // целиком, ночные и Dodatek DARK (так считает AutoDoc).
  const variableOf = (res, inp) => ({
    var: r2(res.parts.night + res.parts.ovt50 + res.parts.ovt100 + res.parts.bonus + res.parts.dark + res.parts.extra),
    hours: (+inp.hours || 0) + (+inp.ovt50 || 0) + (+inp.ovt100 || 0),
  });

  // Окно для отпускных: 3 месяца по дате выплаты. Зарплату платят до 10-го
  // следующего месяца, поэтому для отпуска в месяце W берутся месяцы работы
  // W-4, W-3, W-2 (выплаченные в W-3…W-1).
  const urlopWindow = W => [4, 3, 2].map(k => addMonths(W, -k));

  // ── возраст и ulga dla młodych ────────────────────────────────────
  // Ulga действует на доход, полученный до дня 26-летия включительно.
  function youngStatus(birthISO, mk) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(birthISO || ''))) return { status: 'unknown' };
    const [by, bm, bd] = birthISO.split('-').map(Number);
    const b26 = iso(new Date(by + 26, bm - 1, bd));
    const first = `${mk}-01`, last = `${mk}-${pad(daysInMonth(mk))}`;
    const [y, m] = mk.split('-').map(Number);
    let age = y - by; if (m < bm || (m === bm && daysInMonth(mk) < bd)) age--;
    if (b26 > last) return { status: 'yes', age, b26 };
    if (b26 < first) return { status: 'no', age, b26 };
    return { status: 'partial', age, b26 };            // 26 исполняется в этом месяце
  }

  // ── кошелёк: цикл до 10-го ────────────────────────────────────────
  // До 10-го числа виден расчёт за прошлый месяц (его выплачивают до 10-го).
  // С 10-го — расчёт за текущий месяц, он висит до 10-го следующего.
  const PAY_DAY = 10;
  function walletMonth(now = new Date()) {
    const mk = monthKey(now);
    return now.getDate() >= PAY_DAY ? mk : addMonths(mk, -1);
  }
  const walletUntil = mk => `${addMonths(mk, 1)}-${pad(PAY_DAY)}`;
  function daysLeft(untilISO, now = new Date()) {
    const [y, m, d] = untilISO.split('-').map(Number);
    return Math.max(0, Math.ceil((new Date(y, m - 1, d) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5));
  }

  // ── проверка odcinka ──────────────────────────────────────────────
  // slips — все odcinki одного месяца работы (główna + korekty), разобранные
  // slip.js: { kind, f: {brutto, zus, health, …}, ovt, other }.
  // ctx: { young: true|false|null, team, rate, tracker: { bonus, bonusBase, pf, indirect,
  //        hours, urlopHours, netto, has } } — что насчитал сам трекер.
  // Возвращает пункты проверки (ok | info | warn | bad) и общий итог.
  // Язык текстов проверки: приложение зовёт setLang('pl'), по умолчанию русский.
  let LANG = 'ru';
  const T = (ru, pl) => (LANG === 'pl' ? pl : ru);
  const setLang = l => { LANG = l === 'pl' ? 'pl' : 'ru'; };
  const near = (a, b, tol = .02) => Math.abs(a - b) <= tol + 1e-9;
  const hU = () => T('ч', 'h');
  const isHoursLabel = l => /^ilo[sś][cć]/i.test(l);
  function slipTaxes(s, ctx, pre) {
    const f = s.f, out = [], add = (level, title, text) => out.push({ level, title: pre + title, text });
    const brutto = f.brutto || 0, zusBase = f.zusBase ?? brutto;
    // ZUS работника: 9,76% + 1,5% + 2,45% от podstawy ZUS, каждая часть округляется
    if (f.zus !== undefined) {
      const exp = r2(r2(zusBase * TAX.ZUS.em) + r2(zusBase * TAX.ZUS.rent) + r2(zusBase * TAX.ZUS.chor));
      near(f.zus, exp, .03) ? add('ok', 'ZUS 13,71%', T(`${fmt(f.zus)} zł с ${fmt(zusBase)} zł — верно`, `${fmt(f.zus)} zł od ${fmt(zusBase)} zł — poprawnie`))
        : add('bad', 'ZUS 13,71%', T(`удержано ${fmt(f.zus)} zł, по ставкам должно быть ${fmt(exp)} zł`, `potrącono ${fmt(f.zus)} zł, według stawek powinno być ${fmt(exp)} zł`));
    }
    const zus = f.zus || 0;
    if (f.health !== undefined) {
      const hb = f.healthBase ?? r2(zusBase - zus), exp = r2(hb * TAX.HEALTH);
      near(f.health, exp, .03) ? add('ok', 'Składka zdrowotna 9%', T(`${fmt(f.health)} zł с ${fmt(hb)} zł — верно`, `${fmt(f.health)} zł od ${fmt(hb)} zł — poprawnie`))
        : add('bad', 'Składka zdrowotna 9%', T(`удержано ${fmt(f.health)} zł, должно быть ${fmt(exp)} zł`, `potrącono ${fmt(f.health)} zł, powinno być ${fmt(exp)} zł`));
    }
    // PIT на odcinku может не печататься (при uldze его нет) — выводим из остатка
    const known = r2(brutto - zus - (f.health || 0) - (f.benefit || 0) - (f.ppk || 0) + (f.ekw || 0));
    const pit = f.pit !== undefined ? f.pit : r2(known - (f.netto || 0));
    if (f.pit !== undefined) {
      const exp = r2(known - f.pit);
      near(f.netto, exp, .03) ? add('ok', T('Арифметика «на руки»', 'Rachunek «na rękę»'), T(`брутто − ZUS − здоровье − PIT − удержания + эквиваленты = ${fmt(f.netto)} zł`, `brutto − ZUS − zdrowotna − PIT − potrącenia + ekwiwalenty = ${fmt(f.netto)} zł`))
        : add('bad', T('Арифметика «на руки»', 'Rachunek «na rękę»'), T(`по строкам odcinka выходит ${fmt(exp)} zł, а к выплате ${fmt(f.netto)} zł`, `z pozycji odcinka wychodzi ${fmt(exp)} zł, a do wypłaty ${fmt(f.netto)} zł`));
    } else if (Math.abs(pit - Math.round(pit)) > .02) {
      add('warn', T('Удержание без названия', 'Potrącenie bez nazwy'), T(`из «на руки» ушло ещё ${fmt(pit)} zł, которых нет в строках odcinka. Спроси в kadrach, что это.`, `z kwoty «na rękę» zeszło jeszcze ${fmt(pit)} zł, których nie ma w pozycjach odcinka. Zapytaj w kadrach, co to jest.`));
    }
    const pitR = Math.round(pit);
    const pct = (f.pitPct || TAX.PIT * 100) / 100;
    const pb = f.pitBase || 0;
    if (pitR <= 0) {
      ctx.young === false ? add('warn', T('PIT не удержан', 'PIT nie został pobrany'), T('Так бывает при uldze dla młodych (до 26 лет). Тебе 26+ — уточни в kadrach, иначе налог доплатишь в PIT-37.', 'Tak jest przy uldze dla młodych (do 26 lat). Masz 26+ — zapytaj w kadrach, inaczej dopłacisz podatek w PIT-37.'))
        : add(ctx.young ? 'ok' : 'info', 'PIT 0 zł', T('ulga dla młodych: доход до 26 лет без налога (до 85 528 zł в год)', 'ulga dla młodych: dochód do 26 lat bez podatku (do 85 528 zł rocznie)'));
    } else if (pb) {
      const with2 = Math.max(0, Math.round(pb * pct - TAX.PIT_REDUCE)), without = Math.round(pb * pct);
      const pc = Math.round(pct * 100);
      if (Math.abs(pitR - with2) <= 1) add('ok', 'PIT', T(`${fmt(pitR)} zł = ${pc}% от ${fmt(pb)} − 300 (PIT-2 учтён)`, `${fmt(pitR)} zł = ${pc}% od ${fmt(pb)} − 300 (PIT-2 uwzględniony)`));
      else if (Math.abs(pitR - without) <= 1) add('warn', T('PIT без PIT-2', 'PIT bez PIT-2'), T(`${fmt(pitR)} zł = ${pc}% от ${fmt(pb)} без вычета 300 zł. Подай PIT-2 в kadry — будешь получать на 300 zł больше в месяц.`, `${fmt(pitR)} zł = ${pc}% od ${fmt(pb)} bez odliczenia 300 zł. Złóż PIT-2 w kadrach — dostaniesz 300 zł więcej miesięcznie.`));
      else if (ctx.young) add('bad', T('PIT удержан', 'PIT pobrany'), T(`${fmt(pitR)} zł, хотя по возрасту положена ulga dla młodych. Проверь дату рождения в kadrach.`, `${fmt(pitR)} zł, choć ze względu na wiek przysługuje ulga dla młodych. Sprawdź datę urodzenia w kadrach.`));
      else add('warn', 'PIT', T(`${fmt(pitR)} zł не сходится с ${pc}% от ${fmt(pb)} − 300 (${fmt(with2)} zł)`, `${fmt(pitR)} zł nie zgadza się z ${pc}% od ${fmt(pb)} − 300 (${fmt(with2)} zł)`));
    }
    return { items: out, pit: Math.max(0, pitR) };
  }

  function slipCheck(slips, ctx = {}) {
    const items = [], add = (level, title, text) => items.push({ level, title, text });
    const main = slips.find(s => s.kind === 'main') || slips[0];
    const f = (main && main.f) || {};
    const mk = main && main.month, y = mk ? +mk.slice(0, 4) : 2026;
    const rate = f.rate || 0;
    if (f.hours !== undefined && rate && f.base !== undefined) {
      const exp = r2(f.hours * rate);
      near(f.base, exp) ? add('ok', T('Основные часы', 'Godziny podstawowe'), `${fmt(f.hours)} ${hU()} × ${fmt(rate)} zł = ${fmt(f.base)} zł`)
        : add('bad', T('Основные часы', 'Godziny podstawowe'), `${fmt(f.hours)} ${hU()} × ${fmt(rate)} zł = ${fmt(exp)} zł, ${T('а начислено', 'a naliczono')} ${fmt(f.base)} zł`);
    }
    if (f.nightHours && f.night !== undefined && mk) {
      const nom = nominalHours(mk), exp = r2(f.nightHours * TAX.NIGHT * minWage(y) / nom), own = r2(f.nightHours * TAX.NIGHT * rate);
      if (f.night + .05 >= exp) add('ok', T('Ночная доплата 20%', 'Dodatek nocny 20%'), `${fmt(f.nightHours)} ${hU()} × ${fmt(r2(TAX.NIGHT * minWage(y) / nom))} zł = ${fmt(f.night)} zł${near(f.night, own, .05) && !near(own, exp, .05) ? T(' (от твоей ставки)', ' (od twojej stawki)') : ''}`);
      else add('bad', T('Ночная доплата 20%', 'Dodatek nocny 20%'), T(`за ${fmt(f.nightHours)} ч положено ${fmt(exp)} zł (20% от минимальной часовой), начислено ${fmt(f.night)} zł`, `za ${fmt(f.nightHours)} h należy się ${fmt(exp)} zł (20% minimalnej stawki godzinowej), naliczono ${fmt(f.night)} zł`));
    }
    for (const [pct, o] of Object.entries((main && main.ovt) || {})) {
      if (!o.hours || o.amount === undefined || !rate) continue;
      const exp = r2(o.hours * rate * (pct === '50' ? 1.5 : 2));
      o.amount + .02 >= exp ? add('ok', `${T('Сверхурочные', 'Nadgodziny')} +${pct}%`, `${fmt(o.hours)} ${hU()} × ${fmt(rate)} × ${pct === '50' ? '1,5' : '2'} = ${fmt(o.amount)} zł`)
        : add('bad', `${T('Сверхурочные', 'Nadgodziny')} +${pct}%`, T(`за ${fmt(o.hours)} ч положено ${fmt(exp)} zł, начислено ${fmt(o.amount)} zł`, `za ${fmt(o.hours)} h należy się ${fmt(exp)} zł, naliczono ${fmt(o.amount)} zł`));
    }
    if (f.urlopHours && f.urlop !== undefined) {
      const ph = r2(f.urlop / f.urlopHours);
      ph + .01 >= rate ? add('ok', T('Отпуск', 'Urlop'), T(`${fmt(f.urlopHours)} ч по ${fmt(ph)} zł: ставка ${fmt(rate)} + ${fmt(r2(ph - rate))} средних доплат`, `${fmt(f.urlopHours)} h po ${fmt(ph)} zł: stawka ${fmt(rate)} + ${fmt(r2(ph - rate))} średnich dodatków`))
        : add('bad', T('Отпуск', 'Urlop'), T(`час отпуска ${fmt(ph)} zł — меньше ставки ${fmt(rate)} zł`, `godzina urlopu ${fmt(ph)} zł — mniej niż stawka ${fmt(rate)} zł`));
    }
    // Брутто = сумма начислений. Незнакомые статьи (siła wyższa, chorobowe) тоже деньги.
    if (main && f.brutto !== undefined) {
      const money = ['base', 'bonus', 'night', 'dark', 'urlop'].reduce((s, k) => s + (f[k] || 0), 0)
        + (f.ovtTotal ?? Object.values(main.ovt || {}).reduce((s, o) => s + (o.amount || 0), 0))
        + main.other.filter(o => !isHoursLabel(o.label)).reduce((s, o) => s + o.value, 0);
      const extra = main.other.filter(o => !isHoursLabel(o.label)).map(o => o.label);
      if (!near(r2(money), f.brutto, .05)) add('warn', 'Brutto', T(`статьи дают ${fmt(r2(money))} zł, а брутто ${fmt(f.brutto)} zł — в odcinku есть строки, которые трекер не узнал`, `pozycje dają ${fmt(r2(money))} zł, a brutto ${fmt(f.brutto)} zł — w odcinku są pozycje, których tracker nie rozpoznał`));
      else if (extra.length) add('info', T('Другие начисления', 'Inne składniki'), extra.join(', '));
    }
    let pitTotal = 0;
    slips.forEach(s => { const r = slipTaxes(s, ctx, s.kind === 'kor' ? 'Korekta: ' : ''); items.push(...r.items); pitTotal += r.pit; });

    // сравнение с тем, что насчитал трекер
    const sum = k => r2(slips.reduce((s, x) => s + (x.f[k] || 0), 0));
    const bonus = sum('bonus'), netto = sum('netto'), brutto = sum('brutto');
    const t = ctx.tracker || {};
    // премия трекера = (пики + Indirect + Cross Training) × обецность
    const how = () => { const xs = [t.bonusBase > 0 ? `${T('пики', 'piki')} ${fmt(t.bonusBase)}` : '', t.indirect > 0 ? `Indirect ${fmt(t.indirect)}` : '', t.cross > 0 ? `Cross Training ${fmt(t.cross)}` : ''].filter(Boolean);
      return xs.length ? `${xs.length > 1 ? `(${xs.join(' + ')})` : xs[0]} × ${String(t.pf ?? 1).replace('.', ',')}` : ''; };
    if (t.bonus > 0) {
      const diff = r2(bonus - t.bonus), tol = Math.max(1, t.bonus * .005);
      if (diff >= -tol) add('ok', T('Премия', 'Premia'), T(`${fmt(bonus)} zł, трекер насчитал ${fmt(t.bonus)} zł (${how()})${diff > tol ? `, выплатили на ${fmt(diff)} zł больше` : ''}`, `${fmt(bonus)} zł, tracker policzył ${fmt(t.bonus)} zł (${how()})${diff > tol ? `, wypłacono o ${fmt(diff)} zł więcej` : ''}`));
      else add('bad', T('Премия недоплачена', 'Premia niedopłacona'), T(`в odcinku ${fmt(bonus)} zł, по трекеру ${fmt(t.bonus)} zł (${how()}). Не хватает ${fmt(-diff)} zł — спроси у лидера или жди korektę.`, `w odcinku ${fmt(bonus)} zł, według trackera ${fmt(t.bonus)} zł (${how()}). Brakuje ${fmt(-diff)} zł — zapytaj lidera albo czekaj na korektę.`));
    } else if (bonus) add('info', T('Премия', 'Premia'), T(`${fmt(bonus)} zł. В трекере нет пиков и Indirect за этот месяц — сравнить не с чем.`, `${fmt(bonus)} zł. W trackerze nie ma pików ani Indirect za ten miesiąc — nie ma z czym porównać.`));
    if (t.has && f.hours !== undefined) {
      const sh = r2((f.hours || 0) + (f.urlopHours || 0)), th = r2((t.hours || 0) + (t.urlopHours || 0));
      Math.abs(sh - th) <= 1 ? add('ok', T('Часы по графику', 'Godziny według grafiku'), T(`${fmt(sh)} ч, как в графике трекера`, `${fmt(sh)} h, jak w grafiku trackera`))
        : add('warn', T('Часы по графику', 'Godziny według grafiku'), T(`в odcinku ${fmt(sh)} ч (работа + отпуск), по графику трекера ${fmt(th)} ч. Проверь отметки отпуска и пропусков в календаре.`, `w odcinku ${fmt(sh)} h (praca + urlop), według grafiku trackera ${fmt(th)} h. Sprawdź zaznaczenia urlopu i nieobecności w kalendarzu.`));
    }
    if (ctx.team === 'dark' && main && main.kind === 'main') {
      if (!f.dark) add('warn', 'Dodatek DARK', T('в odcinku его нет. Если весь месяц ты в ночной смене — спроси в kadrach.', 'nie ma go w odcinku. Jeśli cały miesiąc jesteś na nocnej zmianie — zapytaj w kadrach.'));
      else if (f.dark < 300) add('info', 'Dodatek DARK', T(`${fmt(f.dark)} из 300 zł — так бывает за неполный месяц смен`, `${fmt(f.dark)} z 300 zł — tak bywa za niepełny miesiąc zmian`));
    }
    if (t.netto > 0) add('info', T('Кошелёк трекера', 'Portfel trackera'), `${T('насчитал', 'policzył')} ${fmt(t.netto)} ${T('zł на руки, по odcinku', 'zł na rękę, według odcinka')} ${fmt(netto)} zł (${netto >= t.netto ? '+' : '−'}${fmt(Math.abs(r2(netto - t.netto)))})`);

    const level = items.some(i => i.level === 'bad') ? 'bad' : items.some(i => i.level === 'warn') ? 'warn' : 'ok';
    // что можно перенести в настройки кошелька
    const profile = {};
    if (rate) profile.rate = rate;
    if (f.ekw !== undefined) profile.ekw = f.ekw;
    profile.deduct = f.benefit || 0;
    profile.ppk = !!f.ppk;
    if (pitTotal === 0 && (f.pitBase || 0) > 0) profile.youngLikely = true;
    else if (f.pitBase && f.zusBase !== undefined) {
      const kup = Math.round((f.zusBase - (f.zus || 0)) - f.pitBase);
      if (Math.abs(kup - 250) <= 1) profile.kup = 'local'; else if (Math.abs(kup - 300) <= 1) profile.kup = 'commute';
    }
    return { level, items, netto, brutto, bonus, pit: pitTotal, profile };
  }
  const fmt = n => (Number(n) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

  // ── дата зарплаты ────────────────────────────────────────────────
  // Зарплату за месяц W платят до 10-го числа месяца W+1. Выпадает 10-е на
  // выходной или праздник — платят в последний рабочий день перед ним. Если
  // накануне тоже рабочий день и это не раньше 8-го, деньги чаще приходят
  // накануне: 80% — за день до срока, 100% — в срок. Так говорит опыт людей;
  // reports (даты от всех, кто отметил, когда пришли деньги) уточняют правило.
  const isWorkday = day => { const [y, m, d] = day.split('-').map(Number), w = new Date(y, m - 1, d).getDay(); return w > 0 && w < 6 && !plHolidays(y).has(day); };
  const prevWorkday = day => { let d = addDays(day, -1); while (!isWorkday(d)) d = addDays(d, -1); return d; };
  const workdaysBetween = (a, b) => { let n = 0, d = a; while (d < b) { d = addDays(d, 1); if (isWorkday(d)) n++; } return n; };
  function payDeadline(W) {
    let D = `${addMonths(W, 1)}-${pad(PAY_DAY)}`;
    while (!isWorkday(D)) D = addDays(D, -1);
    return D;
  }
  const payPrior = D => { const p = prevWorkday(D); return +p.slice(8) >= 8 ? { 1: .8, 0: .2 } : { 0: 1 }; };
  // reports: { 'YYYY-MM' (месяц работы): { 'YYYY-MM-DD': сколько человек } }
  function payday(W, reports = {}) {
    const D = payDeadline(W);
    const got = reports[W] || {};
    const top = Object.entries(got).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
    // опыт прошлых месяцев: на сколько рабочих дней раньше срока пришли деньги
    const seen = {}; let months = 0;
    for (const [m, days] of Object.entries(reports)) {
      if (m === W) continue;
      const best = Object.entries(days).sort((a, b) => b[1] - a[1])[0];
      if (!best) continue;
      const Dm = payDeadline(m);
      if (best[0] > Dm) continue;                         // отметили позже срока — это не день прихода
      const k = workdaysBetween(best[0], Dm);
      if (k > 3) continue;
      seen[k] = (seen[k] || 0) + 1; months++;
    }
    const prior = payPrior(D), W0 = 2, dist = {};
    new Set([...Object.keys(prior), ...Object.keys(seen)]).forEach(k => { dist[k] = (W0 * (prior[k] || 0) + (seen[k] || 0)) / (W0 + months); });
    let cum = 0;
    const days = Object.keys(dist).map(Number).sort((a, b) => b - a).map(k => {
      let d = D; for (let i = 0; i < k; i++) d = prevWorkday(d);
      return { day: d, p: dist[k] };
    }).filter(x => x.day.slice(0, 7) === addMonths(W, 1) && x.p >= .05)
      .map(x => { cum += x.p; return { day: x.day, p: Math.min(1, Math.round(cum * 100) / 100) }; });
    if (days.length) days[days.length - 1].p = 1;
    return { month: W, deadline: D, days, src: months ? 'data' : 'rule', months,
             actual: top ? top[0] : null, actualN: top ? top[1] : 0 };
  }

  // ── сверка с таблицей Uli Bonus ───────────────────────────────────
  // Строки таблицы «DIRECT» → станции трекера. Нормы совпадают с ST
  // (AT 120 = PA, CON PIC 225 = PC, INV PIC 160 = PI…). Строк без пары
  // (INV PLC, HR PIC, REC PO, PW PO, REC PAL, DIR REC INV) в трекере нет.
  const SHEET_ST = [
    ['pa', 'AT'], ['sio', 'SIO'], ['os', 'OS'], ['pc', 'CON PIC'], ['plc', 'CON PLC'], ['pi', 'INV PIC'],
    ['op', 'OS PLC'], ['hr', 'DIR REC H/R'], ['dp', 'DIS PAL'], ['rod', 'REC OD'], ['pod', 'PW OD'], ['zk', 'OB Load'],
  ];
  const r4 = n => Math.round((n + Number.EPSILON) * 1e4) / 1e4;
  // «33:40:25», «2:43», «7,5» → часы. Пусто или мусор → null.
  function parseDur(s) {
    const t = String(s ?? '').trim();
    let m = t.match(/^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/);
    if (m) return +m[1] + +m[2] / 60 + (+m[3] || 0) / 3600;
    m = t.replace(',', '.').match(/^\d{1,3}(\.\d+)?$/);
    return m ? +m[0] : null;
  }
  // «6 837», «615,12 zł», «0,80» → число. «-», «41,3%», время → null.
  function parseNum(s) {
    const t = String(s ?? '').replace(/[\s  ]/g, '').replace(/(zł|zl|pln)$/i, '');
    return /^-?\d+([.,]\d+)?$/.test(t) ? +t.replace(',', '.') : null;
  }
  const sheetDate = s => { const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\b/); if (!m) return '';
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return iso(new Date(y, +m[2] - 1, +m[1])); };
  // Текст, скопированный из таблицы (ячейки через Tab) или набранный руками
  // («AT 6837 33:40:25 615,12»). Берём штуки, «Czas + doliczony» (последнее
  // время в строке — по нему таблица считает темп и норму) и премию.
  const SHEET_LBL = [['incidents', /suma\s+incydent/i], ['mult', /mno[żz]nik\s+frekw/i], ['indirect', /premia\s+indirect/i], ['cross', /cross[\s-]*training/i],
    ['total', /suma\s+premii/i], ['sztuki', /premia\s+sztuki/i], ['from', /^od\b/i], ['to', /^do\b/i]];
  function parseSheet(text) {
    const out = { rows: {}, from: '', to: '', incidents: null, mult: null, indirect: null, cross: null, total: null, sztuki: null };
    const names = SHEET_ST.flatMap(([k, n]) => [[k, n], [k, ST[k].name]]).sort((a, b) => b[1].length - a[1].length);
    const isTime = c => /^\d{1,3}:\d{2}(:\d{2})?$/.test(String(c).trim());
    const take = (k, rest) => {
      const times = rest.filter(isTime), nums = rest.filter(c => !isTime(c)).map(parseNum);
      const zl = rest.filter(c => /zł|zl/i.test(c));
      const first = nums.findIndex(x => x !== null);
      if (first < 0 || !times.length) return;
      const peaks = nums[first] === ST[k].norm && rest.length > 3 ? nums[first + 1] : nums[first];
      const hours = parseDur(times[times.length - 1]);
      if (!(peaks > 0) || !(hours > 0)) return;
      let bonus = zl.length ? parseNum(zl[zl.length - 1]) : null;
      if (!zl.length) { const after = rest.slice(rest.lastIndexOf(times[times.length - 1]) + 1).map(parseNum).filter(x => x !== null && !Number.isInteger(x)); bonus = after.length ? after[after.length - 1] : null; }
      out.rows[k] = { peaks: Math.round(peaks), hours: r4(hours), bonus: bonus !== null && bonus >= 0 ? bonus : null };
    };
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.replace(/[  ]/g, ' ').trim(); if (!line) continue;
      if (line.includes('\t')) {
        const cells = raw.split('\t').map(c => c.replace(/[  ]/g, ' ').trim());
        cells.forEach((c, i) => {
          const lb = SHEET_LBL.find(([, re]) => re.test(c));
          if (lb) { const v = cells.slice(i + 1).find(x => x && x !== '-'); if (v !== undefined) setLbl(lb[0], v); }
        });
        const i = cells.findIndex(c => names.some(([, n]) => c.toUpperCase() === n.toUpperCase()));
        if (i >= 0) take(names.find(([, n]) => cells[i].toUpperCase() === n.toUpperCase())[0], cells.slice(i + 1));
        continue;
      }
      const lb = SHEET_LBL.find(([, re]) => re.test(line));
      if (lb) { setLbl(lb[0], line.replace(lb[1], '').replace(/^[^\d-]*?(\d{1,2}:\d{2}\s+)?(?=[\d-])/, '').trim()); continue; }
      const nm = names.find(([, n]) => new RegExp(`^${n.replace(/[/]/g, '\\/')}(?=\\s+[\\d-]|$)`, 'i').test(line));
      if (nm) take(nm[0], line.slice(nm[1].length).trim().split(/\s+/));
    }
    function setLbl(k, v) {
      if (k === 'from' || k === 'to') { const d = sheetDate(v); if (d) out[k] = d; return; }
      const n = parseNum(String(v).split(/\s{2,}|\t/)[0]); if (n === null) return;
      out[k] = k === 'incidents' ? Math.max(0, Math.round(n)) : n;
    }
    return out;
  }
  // Раскладка итогов станции по дням периода: куски до 8 ч, каждый — в самый
  // свободный день (меньше всего часов от уже разложенного), станция не дважды
  // в один день. Часы — с 4 знаками, чтобы сумма совпала с таблицей до секунды
  // (иначе норма округлится в другую сторону).
  function sheetSpread(items, days, chunk = 8, load = {}) {
    const out = [], ld = Object.fromEntries(days.map(d => [d, +load[d] || 0]));
    if (!days.length) return out;
    for (const it of items) {
      const n = Math.max(1, Math.min(days.length, it.peaks, Math.ceil(it.hours / chunk - 1e-9)));
      const used = new Set();
      let hLeft = it.hours, pLeft = it.peaks;
      for (let i = 0; i < n; i++) {
        const last = i === n - 1;
        const h = last ? r4(hLeft) : r4(it.hours / n), p = last ? pLeft : Math.floor(it.peaks / n);
        hLeft -= h; pLeft -= p;
        const day = days.filter(d => !used.has(d)).reduce((a, d) => ld[d] < ld[a] - 1e-9 ? d : a);
        used.add(day); ld[day] += h;
        out.push({ station: it.st, day, peaks: p, hours: h });
      }
    }
    return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  }

  // ── OCR фото отчёта: слова с рамками → строки таблицы ──────────────
  // Распознаёт Tesseract на телефоне; здесь только разбор, без картинок.
  // Строки собираем «цепочкой» слева направо (фото бывает с наклоном),
  // станцию узнаём по названию И норме (CON PIC 225 ≠ CON PLC 180), а
  // числа проверяем связями столбцов самой таблицы:
  //   Sztuki − Norma szt. = Ponad normę,  Norma szt. = round(Normy × Czas+dolicz.).
  const SHEET_OTHER = [['INV PLC', 315], ['HR PIC L', 120], ['HR PIC H', 30], ['REC PO', 405], ['PW PO', 700], ['REC PAL', 700], ['DIR REC INV', 250]];
  const OCR_NAMES = [...SHEET_ST.map(([k, n]) => [n, ST[k].norm, k]), ...SHEET_OTHER.map(([n, norm]) => [n, norm, ''])];
  const ocrKey = s => String(s).replace(/[0]/g, 'O').replace(/[1|l!]/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B')
    .toUpperCase().replace(/[^A-Z/]/g, '');
  const ocrDigits = s => /\d/.test(s) ? s.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1') : s;
  function ocrTime(s) {
    const t = ocrDigits(s).replace(/[;.,]/g, ':');
    if (/^\d{1,3}:\d{2}:\d{2}$/.test(t)) return parseDur(t);
    const m = t.match(/^(\d{1,3})(\d{2})(\d{2})$/);                // двоеточия пропали: 334025 → 33:40:25
    return m && +m[2] < 60 && +m[3] < 60 ? +m[1] + +m[2] / 60 + +m[3] / 3600 : null;
  }
  // Белые подписи на тёмных ячейках (станции, шапка, OD/DO) Tesseract в
  // обычном снимке не видит, поэтому распознаём дважды — как есть и в
  // негативе — и сливаем слова: где рамки перекрываются, берём более уверенное.
  function ocrMerge(a, b) {
    const ov = (p, q) => { const ix = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0), iy = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0);
      return ix > 0 && iy > 0 ? (ix * iy) / Math.min((p.x1 - p.x0) * (p.y1 - p.y0), (q.x1 - q.x0) * (q.y1 - q.y0)) : 0; };
    let out = a.filter(w => String(w.t).trim());
    for (const w of b) {
      if (!String(w.t).trim()) continue;
      const hit = out.filter(x => ov(x, w) > 0.4);
      if (!hit.length) out.push(w);
      else if ((+w.c || 0) > Math.max(...hit.map(x => +x.c || 0))) { out = out.filter(x => !hit.includes(x)); out.push(w); }
    }
    return out;
  }
  // Бинаризация для Tesseract (вход — серое 0–255, длина w×h). Ячейки отчёта
  // цветные и тёмные: и тёмный текст на зелёном, и белый на тёмно-сером
  // должен стать чёрным на белом. Пиксель — чернила, если он заметно темнее
  // ИЛИ светлее среднего по окну вокруг (интегральное изображение). Ровный
  // фон любого цвета уходит в белое.
  function ocrBinarize(px, w, h, win = Math.max(6, Math.round(Math.max(w, h) / 120)), delta = 28) {
    const W = w + 1, I = new Float64Array(W * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += px[y * w + x]; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row; } }
    const out = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - win), y1 = Math.min(h, y + win + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - win), x1 = Math.min(w, x + win + 1);
        const m = (I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) / ((y1 - y0) * (x1 - x0));
        const v = px[y * w + x];
        out[y * w + x] = v < m - delta || (m < 128 && v > m + delta) ? 0 : 255;
      }
    }
    return out;
  }
  function ocrRows(words) {
    const ws = words.map(w => ({ t: String(w.t || w.text || '').trim(), x0: +w.x0, x1: +w.x1, y0: +w.y0, y1: +w.y1 }))
      .filter(w => w.t && w.x1 > w.x0 && w.y1 > w.y0).map(w => ({ ...w, cy: (w.y0 + w.y1) / 2, h: w.y1 - w.y0 }));
    if (!ws.length) return [];
    const hs = ws.map(w => w.h).sort((a, b) => a - b), hMed = hs[hs.length >> 1];
    const rows = [];
    for (const w of ws.sort((a, b) => a.x0 - b.x0)) {
      let best = null, bd = hMed * 0.55;
      for (const r of rows) { const last = r[r.length - 1], d = Math.abs(last.cy - w.cy); if (d < bd && last.x1 <= w.x0 + w.h) { bd = d; best = r; } }
      if (best) best.push(w); else rows.push([w]);
    }
    // склейка: «6» «837» → «6837» (узкий пробел тысяч), «615,12» «zł» → «615,12 zł»
    return rows.map(r => r.reduce((a, w) => {
      const p = a[a.length - 1];
      if (p && /^\d{1,3}$/.test(ocrDigits(p.t)) && /^\d{3}([.,]\d+)?(zł)?$/.test(ocrDigits(w.t)) && w.x0 - p.x1 < 0.8 * hMed) { p.t = ocrDigits(p.t) + ocrDigits(w.t); p.x1 = w.x1; return a; }
      if (p && /^z[łl1t]$/i.test(w.t)) { p.t += ' zł'; p.x1 = w.x1; return a; }
      a.push({ ...w }); return a;
    }, [])).sort((a, b) => a[0].cy - b[0].cy);
  }
  // Разбор строки таблицы. Станцию узнаём по самой строке, даже если
  // название не прочиталось: за каждое совпадение — баллы.
  //   норма станции стоит прямо перед штуками          +3
  //   Norma szt. = round(Normy × Czas+dolicz.) (±1)     +3
  //   Sztuki − Norma szt. = Ponad normę                 +2
  //   PLN za PPC = ставка станции при этом темпе        +2
  //   премия = по регламенту или Ponad × PLN            +1
  //   название станции в начале строки                  +3
  function ocrTokens(row) {
    return row.map((w, i) => {
      const s = ocrDigits(String(w.t).replace(/\s*-?z[łl1t]$/i, ''));
      const tm = /[:;.]|^\d{5,6}$/.test(s) && !/%$/.test(s) ? ocrTime(s) : null;
      return { i, t: w.t, int: /^\d+$/.test(s) ? +s : null, dec: /^\d+,\d{1,3}$/.test(s) ? +s.replace(',', '.') : null,
        dp: (s.match(/,(\d+)$/) || ['', ''])[1].length, tm };
    });
  }
  function ocrSolve(toks, label) {
    const ints = toks.filter(t => t.int !== null), times = toks.filter(t => t.tm !== null && t.tm > 0);
    const pln = toks.filter(t => t.dec !== null && t.dp === 3), money = toks.filter(t => t.dec !== null && t.dp === 2);
    let best = null;
    for (const [st] of SHEET_ST) {
      const norm = ST[st].norm;
      for (const Sx of ints) {
        if (!(Sx.int > 0) || Sx.int === norm && ints.some(x => x.i > Sx.i && x.int > 0)) continue;
        for (const Hx of times.length ? times : [null]) {
          if (!Hx || Hx.i < Sx.i) continue;
          const S = Sx.int, H = Hx.tm;
          if (H < 0.25 || H > 300 || S / H > ST[st].maxP * 1.6 || S / H < 3) continue;   // неправдоподобный темп
          const c = calc(st, S, H), after = ints.filter(x => x.i > Hx.i);
          let sc = 0, N = null, P = null;
          if (label === st) sc += 3;
          const pv = toks[Sx.i - 1]; if (pv && pv.int === norm) sc += 3;
          const nFit = after.find(x => Math.abs(x.int - Math.round(norm * H)) <= 1); if (nFit) { sc += 3; N = nFit.int; }
          for (const n of after) { const p = after.find(x => x.i > n.i && x.int === S - n.int); if (p && S > n.int) { sc += 2; N = N ?? n.int; P = p.int; break; } }
          const rate = rateFor(st, Math.round(S / H)), plnHit = pln.find(x => Math.abs(x.dec - rate) < 0.0005);
          if (rate > 0 && plnHit) sc += 2;
          const exp = r2(c.bonus), bHit = money.find(x => x.i > Hx.i && (Math.abs(x.dec - exp) < 0.015 || P !== null && plnHit && Math.abs(x.dec - r2(P * plnHit.dec)) < 0.015));
          if (bHit) sc += 1;
          const fit = N !== null && Math.abs(N - Math.round(norm * H)) <= 1;
          // часы: если норма сходится с более поздним временем — берём его (Czas+dolicz. правее Czas)
          if (!best || sc > best.sc || sc === best.sc && Hx.i > best.hi) {
            const lastMoney = money.filter(x => x.i > Hx.i).pop();
            best = { sc, st, hi: Hx.i, peaks: S, hours: r4(H), bonus: bHit ? bHit.dec : lastMoney ? lastMoney.dec : null,
              ok: fit && P !== null, normSheet: N, why: fit ? '' : N !== null ? 'norm' : 'sum' };
          }
        }
      }
    }
    return best && best.sc >= 5 ? best : null;
  }
  const OCR_LBL = [
    ['incidents', (k, i) => (k[i] + (k[i + 1] || '')).startsWith('SUMAINCYD')],
    ['mult', (k, i) => k[i].startsWith('MNO') && (k[i + 1] || '').startsWith('FREK')],
    ['indirect', (k, i) => (k[i] + (k[i + 1] || '')).startsWith('PREMIAINDIR')],
    ['cross', (k, i) => (k[i] + (k[i + 1] || '') + (k[i + 2] || '')).replace(/^PREMIA/, '').startsWith('CROSSTRAIN')],
    ['total', (k, i) => (k[i] + (k[i + 1] || '')).startsWith('SUMAPREMI')],
    ['sztuki', (k, i) => (k[i] + (k[i + 1] || '')).startsWith('PREMIASZTUK')],
  ];
  const ocrDate = (t, strict) => { const m = ocrDigits(String(t)).match(strict ? /^(\d{2})[.,](\d{2})[.,](\d{2}|\d{4})$/ : /^(\d{2})[.,]?(\d{2})[.,]?(\d{2}|\d{4})$/);
    if (!m || +m[1] < 1 || +m[1] > 31 || +m[2] < 1 || +m[2] > 12) return '';
    const d = sheetDate(`${m[1]}.${m[2]}.${m[3]}`); return d >= '2024-01-01' && d < '2031-01-01' ? d : ''; };
  function ocrSheet(words) {
    const out = { rows: {}, from: '', to: '', incidents: null, mult: null, indirect: null, cross: null, total: null, sztuki: null, skipped: [] };
    const found = {}, dates = [];
    for (const row of ocrRows(words)) {
      const keys = row.map(w => ocrKey(w.t));
      for (let i = 0; i < row.length; i++) {
        // подписи левой панели: значение — первое подходящее число за подписью
        const lb = OCR_LBL.find(([f, test]) => out[f] === null && test(keys, i));
        if (lb) {
          // формат по полю: инциденты — целое, множитель — 0,80 / 1,25, деньги — с копейками
          const fmt = { incidents: /^(\d{1,2})$/, mult: /^([012][.,]\d{1,2})$/ }[lb[0]] || /^(\d{1,5},\d{2})\D{0,2}$/;
          const v = row.slice(i + 1, i + 6).map(w => ocrDigits(String(w.t).replace(/\s*z[łl1t]$/i, '').replace(/\s/g, '')).match(fmt)).filter(Boolean).map(m => parseNum(m[1]))[0];
          if (v !== undefined) out[lb[0]] = v;
        }
        const k = keys[i].replace(/^Q/, 'O');
        if ((k === 'OD' || k === 'DO') && !out[k === 'OD' ? 'from' : 'to']) {
          const d = row.slice(i + 1, i + 4).map(w => ocrDate(w.t)).find(Boolean);
          if (d) out[k === 'OD' ? 'from' : 'to'] = d;
        }
        const d = ocrDate(row[i].t, true); if (d) dates.push(d);
      }
      // название станции (если прочиталось) — как подсказка
      let label = '', skip = '';
      for (let i = 0; i < row.length && !label && !skip; i++) for (let k = 3; k >= 1; k--) {
        const key = keys.slice(i, i + k).join(''); if (i + k > row.length || key.length < 2) continue;
        const nm = OCR_NAMES.find(([n]) => ocrKey(n) === key);
        if (nm) { if (nm[2]) label = nm[2]; else skip = nm[0]; break; }
      }
      const toks = ocrTokens(row);
      if (!toks.some(t => t.tm !== null)) continue;
      const v = ocrSolve(toks, label);
      if (!v) { if (skip && toks.some(t => t.int > 0 && t.tm === null)) out.skipped.push(skip); continue; }
      if (!found[v.st] || found[v.st].sc < v.sc) found[v.st] = v;
    }
    for (const [st, v] of Object.entries(found)) out.rows[st] = { peaks: v.peaks, hours: v.hours, bonus: v.bonus, ok: v.ok, why: v.why, normSheet: v.normSheet };
    const ds = [...new Set(dates)].sort();
    if (!out.from && !out.to && ds.length === 2) { out.from = ds[0]; out.to = ds[1]; }
    // период премии — до ~месяца; иначе дата прочитана неверно
    if (out.from && out.to && (out.to <= out.from || (Date.parse(out.to) - Date.parse(out.from)) / 864e5 > 45)) { out.from = ''; out.to = ''; }
    if (out.incidents === null && out.mult !== null) { const n = ATTENDANCE.indexOf(out.mult); out.incidents = n >= 0 ? n : out.mult === 0 ? 2 : null; }
    return out;
  }

  // ── праздничное оформление ────────────────────────────────────────
  // Крупные праздники (их в магазинах и городе объявляют заранее) — за 30 дней
  // и ещё 7 дней после. Мелкие — 2 дня до и сам день. Мелкий важнее крупного,
  // если совпали (Andrzejki внутри зимнего окна).
  // → { id, tier: 'major'|'minor', day: 'YYYY-MM-DD', left: дней до дня (0 — сегодня, <0 — уже прошёл) } | null
  const daysDiff = (a, b) => Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / 864e5);
  function holidayNow(now = new Date()) {
    const today = iso(now), y = now.getFullYear(), D = (yy, m, d) => iso(new Date(yy, m - 1, d));
    const hit = (id, tier, day, before, after) => { const l = daysDiff(today, day); return l <= before && l >= -after ? { id, tier, day, left: l } : null; };
    const minor = [['valentine', D(y, 2, 14)], ['fatthu', addDays(iso(easter(y)), -52)], ['women', D(y, 3, 8)], ['mother', D(y, 5, 26)],
      ['child', D(y, 6, 1)], ['boy', D(y, 9, 30)], ['independence', D(y, 11, 11)], ['andrzejki', D(y, 11, 29)]];
    const near = minor.map(([id, day]) => hit(id, 'minor', day, 2, 0)).filter(Boolean).sort((a, b) => a.left - b.left)[0];
    if (near) return near;                                   // совпали два мелких — ближайший
    // зима: от Wigilii − 30 дней до 7 января; до 26.12 считаем к Рождеству, потом — к Новому году
    for (const yy of [y - 1, y]) {
      const start = addDays(D(yy, 12, 24), -30), end = D(yy + 1, 1, 7);
      if (today >= start && today <= end) {
        const xmas = today <= D(yy, 12, 26), day = xmas ? D(yy, 12, 24) : D(yy + 1, 1, 1);
        return { id: xmas ? 'xmas' : 'newyear', tier: 'major', day, left: daysDiff(today, day) };
      }
    }
    for (const [id, day] of [['halloween', D(y, 10, 31)], ['easter', iso(easter(y))]]) { const h = hit(id, 'major', day, 30, 7); if (h) return h; }
    return null;
  }

  const Core = {
    ST, r2, rateFor, calc, monthAgg, monthBonus, monthSnapshot,
    SHEET_ST, parseDur, parseNum, parseSheet, sheetSpread, sheetDate, ocrSheet, ocrRows, ocrMerge, ocrBinarize,
    slipCheck, isWorkday, payDeadline, payday, setLang,
    iso, monthKey, addDays, addMonths, hmMin, daysInMonth,
    SHIFT_CUT_H, shiftDayFrom, shiftToday, shiftYest, shiftBounds, startedShiftDay, minutesBetween, nightMinutes,
    parseSpan, monthPlan, easter, plHolidays, plHolidayNames, plainPlan, PLAIN_UNTIL, nominalHours, holidayNow,
    TAX, minWage, salary, ATTENDANCE, premiumFactor, urlopAverage, variableOf, urlopWindow, youngStatus, PAY_DAY, walletMonth, walletUntil, daysLeft,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  else root.Core = Core;
})(typeof globalThis !== 'undefined' ? globalThis : this);
