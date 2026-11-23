// СБОРКА для вставки в редактор Supabase (index.ts + ics.ts). Генерируется из соседних файлов.
// Edge Function «api» — единственная точка записи для Mini App.
//
// Каждый POST несёт initData от Telegram. Проверяем HMAC по токену бота,
// берём uid ТОЛЬКО из подписанных данных и пишем service-ролью. Клиент не
// может ни подделать чужой id, ни писать в таблицы напрямую (RLS).
//
// POST {initData, action}:
//   hello    — проверка подписи, регистрация в bot_users, настройки оповещений
//   rank     — месячный итог в рейтинг (с проверкой правдоподобия)
//   consent  — фиксация согласия
//   profile  — смена/группа и какие оповещения слать (бот пересоберёт смены)
//   ics      — личная ссылка на календарь
//   payday   — когда пришла зарплата за месяц (только дата, без сумм)
//   paydays  — сколько человек отметили какую дату: из этого прогноз зарплаты
//   indirect — премия Indirect за месяц: сумма и часы (без имени в выдаче)
//   indirect_stats — средняя ставка Indirect за час по складу
//   box_add  — скринька: идея, «не хватает», ошибка или жалоба (админам уходит сообщение)
//   box_mine — свои записи скриньки со статусом и ответом
//   box_list, box_set, box_del — только админ: все записи, статус/реакция/ответ, удаление
//   stats_photo — фото отчёта Uli Bonus → строки таблицы (Claude читает картинку; фото не храним)
// GET ?ics=<token> — лента смен для календаря телефона.
//
// Deploy:  supabase functions deploy api --no-verify-jwt
// Secrets: BOT_TOKEN, PROJECT_URL, SERVICE_ROLE_KEY, [BOT_TOKENS], [PUB_SALT], [ALLOWED_ORIGINS],
//          [ADMIN_IDS] (через запятую; иначе берутся из таблицы admins, её заполняет бот), [APP_URL],
//          [ANTHROPIC_API_KEY] (без него распознавание фото отчётов выключено)

// ── ics.ts встроен сюда: редактор Supabase в браузере принимает один файл ──
// Календарная лента смен (iCalendar, RFC 5545). Чистая сборка текста без
// ввода-вывода: этот же модуль гоняется тестами под node и используется
// Edge Function.
//
// Зачем именно .ics, а не «интеграция с Google Calendar»: календарь на
// телефоне умеет подписываться на ссылку и сам её перечитывает, а логиниться
// он не умеет. Одна ссылка работает и в Google Calendar, и в Apple Calendar,
// и в Outlook — отдельная OAuth-интеграция ради этого не нужна.
//
// Время местное, по Щецину, и отдаётся с TZID: тогда смена 22:00–06:00
// остаётся ночной и после перевода часов, а не уезжает на час.

type IcsShift = {
  uid: string;
  day: string;                                      // YYYY-MM-DD
  starts: string;                                   // HH:MM:SS
  ends: string;                                     // HH:MM:SS, <= starts — через полночь
  kind?: string | null;
  note?: string | null;
  updated_at?: string | null;
};

const ICS_TZID = "Europe/Warsaw";
const ICS_PRODID = "-//AutoDoc Logistic//Shifts//RU";

// Текст в поле: запятые, точки с запятой, обратные слэши и переводы строк
// экранируются, иначе календарь разберёт строку не так.
function icsEsc(s: string): string {
  return String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

// Строка длиннее 75 октетов складывается: продолжение начинается с пробела.
// Считаем именно октеты — кириллица в UTF-8 по два байта, иначе строгие
// разборщики спотыкаются.
function icsFold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let len = 0;
  for (const ch of line) {                          // по символам, не по кодам
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;       // в продолжении первый байт — пробел
    if (len + n > limit) { out.push(cur); cur = ""; len = 0; }
    cur += ch; len += n;
  }
  if (cur) out.push(cur);
  return out[0] + out.slice(1).map(s => "\r\n " + s).join("");
}

const pad = (n: number) => String(n).padStart(2, "0");

function icsStamp(d: Date): string {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
         `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

// местные дата-время без пояса: пояс задаётся отдельно через TZID
function icsLocal(day: string, hms: string): string {
  return `${day.replace(/-/g, "")}T${String(hms).slice(0, 8).replace(/:/g, "")}`;
}

function icsNextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

const hms = (s: string) => String(s).slice(0, 8);

// Правила перевода часов в Польше — чтобы календарь считал время сам, а не
// полагался на то, что у него в базе поясов.
const ICS_VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  `TZID:${ICS_TZID}`,
  "X-LIC-LOCATION:Europe/Warsaw",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

function icsEvent(s: IcsShift, now: Date): string[] {
  const endDay = hms(s.ends) <= hms(s.starts) ? icsNextDay(s.day) : s.day;
  const kind = (s.kind || "Смена").trim();
  const from = hms(s.starts).slice(0, 5);
  const to = hms(s.ends).slice(0, 5);
  const out = [
    "BEGIN:VEVENT",
    `UID:autodoc-shift-${s.uid}-${s.day}@autodoc`,
    `DTSTAMP:${icsStamp(now)}`,
    `DTSTART;TZID=${ICS_TZID}:${icsLocal(s.day, s.starts)}`,
    `DTEND;TZID=${ICS_TZID}:${icsLocal(endDay, s.ends)}`,
    `SUMMARY:${icsEsc(`Смена ${kind} ${from}–${to}`)}`,
    `DESCRIPTION:${icsEsc(s.note ? `${kind} ${from}–${to} · ${s.note}` : `${kind} ${from}–${to}`)}`,
    "LOCATION:AutoDoc Logistic\\, Szczecin",
    "TRANSP:OPAQUE",
  ];
  if (s.updated_at) {
    const t = new Date(s.updated_at);
    if (!isNaN(+t)) out.push(`LAST-MODIFIED:${icsStamp(t)}`);
  }
  // те же два напоминания, что шлёт бот, — на случай если человек отключит бота
  for (const [trig, text] of [["-PT2H", "Смена через 2 часа"], ["-PT1H", "Смена через час"]]) {
    out.push("BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:${trig}`,
             `DESCRIPTION:${icsEsc(text)}`, "END:VALARM");
  }
  out.push("END:VEVENT");
  return out;
}

function icsCalendar(rows: IcsShift[], name = "Смены AutoDoc", now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${ICS_PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEsc(name)}`,
    `X-WR-TIMEZONE:${ICS_TZID}`,
    "X-PUBLISHED-TTL:PT1H",                         // намёк календарю: перечитывать раз в час
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    ...ICS_VTIMEZONE,
  ];
  for (const s of rows) lines.push(...icsEvent(s, now));
  lines.push("END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}


const BOT_TOKEN = Deno.env.get("BOT_TOKEN") ?? "";
// Mini App могут открывать из нескольких ботов (старый и новый). Каждый
// подписывает initData своим токеном, поэтому проверяем по всем:
// BOT_TOKEN и, через запятую, BOT_TOKENS.
const TOKENS = [...new Set([BOT_TOKEN, ...(Deno.env.get("BOT_TOKENS") ?? "").split(",")].map(s => s.trim()).filter(Boolean))];
const PROJECT_URL = Deno.env.get("PROJECT_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SERVICE_ROLE_KEY") ?? "";
const PUB_SALT = Deno.env.get("PUB_SALT") ?? SERVICE_KEY;          // соль для pub-id в рейтинге
const ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*").split(",").map(s => s.trim()).filter(Boolean);
const MAX_AGE_SEC = 24 * 60 * 60;
const TEAMS = ["dark", "orange", "green"];
const APP_URL = (Deno.env.get("APP_URL") ?? "https://ewgeen239-netizen.github.io/autodoc-tracker-v2/").replace(/\/?$/, "/");
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const ENV_ADMINS = (Deno.env.get("ADMIN_IDS") ?? "").split(",").map(s => s.trim()).filter(s => /^\d+$/.test(s));

const enc = new TextEncoder();

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = ORIGINS.includes("*") ? "*" : (ORIGINS.includes(origin) ? origin : ORIGINS[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization",
    "Vary": "Origin",
  };
}

async function hmac(key: Uint8Array, msg: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, msg));
}
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, "0")).join("");

// сравнение без утечки по времени
function safeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

type TgUser = { id: number; first_name?: string; last_name?: string; username?: string; photo_url?: string };

// Причина отказа уходит клиенту: по ней приложение объясняет человеку, что
// делать. Секретов в ней нет.
type Verdict = { user: TgUser | null; reason: "" | "no_data" | "bad_signature" | "expired" | "no_user" };

async function verifyInitData(initData: string): Promise<Verdict> {
  if (!TOKENS.length || !initData || initData.length > 4096) return { user: null, reason: "no_data" };
  const p = new URLSearchParams(initData);
  const hash = p.get("hash") ?? "";
  if (!/^[a-f0-9]{64}$/.test(hash)) return { user: null, reason: "no_data" };
  p.delete("hash");
  const dcs = [...p.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  let signed = false;
  for (const token of TOKENS) {
    const secret = await hmac(enc.encode("WebAppData"), enc.encode(token));
    if (safeEq(hex(await hmac(secret, enc.encode(dcs))), hash)) { signed = true; break; }
  }
  if (!signed) return { user: null, reason: "bad_signature" };
  const authDate = Number(p.get("auth_date") || 0);
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE_SEC) return { user: null, reason: "expired" };
  try {
    const u = JSON.parse(p.get("user") || "null");
    return u && Number.isSafeInteger(u.id) ? { user: u, reason: "" } : { user: null, reason: "no_user" };
  } catch { return { user: null, reason: "no_user" }; }
}

const H = () => ({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" });
const db = (path: string, init: RequestInit = {}) =>
  fetch(`${PROJECT_URL}/rest/v1/${path}`, { ...init, headers: { ...H(), ...(init.headers as Record<string, string> || {}) } });

const pubId = async (uid: string) => hex(await hmac(enc.encode(PUB_SALT), enc.encode("pub:" + uid))).slice(0, 16);

// Простая защита от частых запросов в пределах одного инстанса функции.
const lastHit = new Map<string, number>();
function tooFast(key: string, ms: number): boolean {
  const now = Date.now(), prev = lastHit.get(key) ?? 0;
  if (now - prev < ms) return true;
  lastHit.set(key, now);
  if (lastHit.size > 5000) lastHit.clear();
  return false;
}

// Админы: из секрета ADMIN_IDS и таблицы admins (бот кладёт туда ADMIN_TELEGRAM_IDS при старте).
let adminCache = { at: 0, ids: new Set<string>() };
async function adminIds(): Promise<Set<string>> {
  if (Date.now() - adminCache.at > 60_000 || !adminCache.ids.size) {   // пусто — бот ещё не записал, спросим снова
    const ids = new Set(ENV_ADMINS);
    try { const r = await db("admins?select=uid&limit=100"); if (r.ok) for (const x of await r.json()) ids.add(String(x.uid)); } catch { /* только секрет */ }
    adminCache = { at: Date.now(), ids };
  }
  return adminCache.ids;
}
const isAdmin = async (uid: string) => (await adminIds()).has(uid);

// Сообщение от бота. Не дошло — не страшно: запись уже в базе.
const escH = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function tgSend(chat: string, text: string, tab = ""): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST", signal: AbortSignal.timeout(4000), headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true,
        ...(tab ? { reply_markup: { inline_keyboard: [[{ text: "📱 Открыть в трекере", web_app: { url: APP_URL + "#" + tab } }]] } } : {}) }),
    });
    return r.ok;
  } catch { return false; }
}

// ── скринька ──
const BOX_KIND: Record<string, string> = { idea: "💡 Идея", missing: "🧩 Не хватает", bug: "🐞 Ошибка", complaint: "⚠️ Жалоба" };
const BOX_STATUS: Record<string, string> = { new: "🆕 Новое", work: "🔧 В работе", done: "✅ Выполнено", rejected: "🚫 Отклонено" };
const BOX_REACT = ["👍", "❤️", "🔥", "🤝", "🤔", "👀"];
const BOX_DAY_LIMIT = 5;
const BOX_COLS = "id,kind,body,anon,status,reaction,reply,created_at,updated_at";
// Текст с переносами строк: без управляющих символов, не больше двух пустых строк подряд.
const cleanText = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
  .replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const short = (t: string, n: number) => t.length > n ? t.slice(0, n - 1) + "…" : t;
type BoxRow = { id: number; uid: string; name: string | null; username: string | null; team: string | null; grp: string | null;
  kind: string; body: string; anon: boolean; status: string; reaction: string | null; reply: string | null;
  reply_by: string | null; seen: boolean; created_at: string; updated_at: string };
// Админу: у анонимных записей нет ни имени, ни id, ни смены.
const boxForAdmin = (r: BoxRow) => {
  const { uid, ...o } = r;
  return r.anon ? { ...o, name: null, username: null, team: null, grp: null } : { ...o, uid };
};

const num = (v: unknown, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);

function monthOk(m: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(m)) return false;
  const [y, mo] = m.split("-").map(Number);
  const idx = y * 12 + mo - 1, now = new Date(), cur = now.getUTCFullYear() * 12 + now.getUTCMonth();
  return mo >= 1 && mo <= 12 && idx <= cur + 1 && idx >= cur - 24;
}

// Зарплату за месяц W платят в начале W+1. Принимаем даты с 20-го числа W
// до конца W+2 (korekty приходят позже) и не из будущего.
function payDayOk(month: string, day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m] = month.split("-").map(Number);
  const t = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== day) return false;
  return t >= Date.UTC(y, m - 1, 20) && t < Date.UTC(y, m + 2, 1) && t <= Date.now() + 864e5;
}

// ── фото отчёта Uli Bonus ──
// Работник фотографирует экран с таблицей, Claude переписывает строки в JSON.
// Значения — строками, как на экране («6 837», «615,12», «33:40:25»): числа
// разбирает приложение тем же кодом, что и вставку текста. Ни фото, ни цифры
// не сохраняются — в photo_checks только uid и время, для лимита в сутки.
const PHOTO_DAY_LIMIT = 10;
const PHOTO_MAX_B64 = 3_000_000;
const PHOTO_MEDIA = ["image/jpeg", "image/png", "image/webp"];
const SHEET_NAMES = ["AT", "SIO", "OS", "CON PIC", "CON PLC", "INV PIC", "INV PLC", "HR PIC L", "HR PIC H", "OS PLC", "REC OD",
  "REC PO", "PW OD", "PW PO", "REC PAL", "DIS PAL", "DIR REC INV", "DIR REC H/R", "OB Load"];
const PHOTO_FIELDS = ["od", "do", "premia_sztuki", "premia_indirect", "suma_incydentow", "mnoznik", "suma_premii"] as const;
const STR = { type: "string" };
const PHOTO_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["readable", "note", "rows", ...PHOTO_FIELDS],
  properties: {
    readable: { type: "boolean" }, note: STR,
    ...Object.fromEntries(PHOTO_FIELDS.map(k => [k, STR])),
    rows: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "sztuki", "czas_doliczony", "premia"],
      properties: { name: { type: "string", enum: SHEET_NAMES }, sztuki: STR, czas_doliczony: STR, premia: STR } } },
  },
};
const PHOTO_PROMPT = `You read photos of the "Uli Bonus" Google Sheet: a Polish warehouse bonus calculator, often photographed from a monitor at an angle.
Copy values exactly as they are displayed. Never calculate, round, or guess a value; if a cell is unreadable, return "" for it.
DIRECT table: one entry per row that has data in the "Sztuki" column (skip rows where it is "-" or empty).
- name: the row label (first column of the table).
- sztuki: the "Sztuki" column, digits as shown (for example "6 837").
- czas_doliczony: the "Czas + doliczony" column, H:MM:SS. Not "Czas" and not "Czas doliczony".
- premia: the last column "Premia", the number without "zł" (for example "615,12").
Left panel: premia_sztuki ("Premia sztuki"), premia_indirect ("Premia indirect"), suma_premii ("Suma Premii"), suma_incydentow ("Suma Incydentów"), mnoznik ("Mnożnik frekwencji"); od and do: the two dates under "OKRES PREMII" (OD 6:00, DO 6:00) as DD.MM.YY. Numbers without "zł".
Do not return the worker's name or ID.
readable: false if the photo is not this sheet or the DIRECT table cannot be read. note: one short sentence in Russian about what made reading hard (glare, blur, cut off columns), or "".`;

type ClaudeMsg = { stop_reason: string | null; content: { type: string; text?: string }[] };
async function askClaude(params: Record<string, unknown>): Promise<ClaudeMsg> {
  const stub = (globalThis as Record<string, unknown>).__claudeStub as ((p: unknown) => Promise<ClaudeMsg>) | undefined;
  if (stub) return stub(params);                                    // тесты
  const { default: Anthropic } = await import("npm:@anthropic-ai/sdk@1.8.0");
  const client = new Anthropic({ apiKey: ANTHROPIC_KEY, timeout: 100_000, maxRetries: 1 });
  try {
    // запасная модель, если основная откажется по правилам безопасности
    return await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } as never) as unknown as ClaudeMsg;
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e;
    return await client.messages.create(params as never) as unknown as ClaudeMsg;
  }
}

async function readSheetPhoto(image: string, media: string) {
  const msg = await askClaude({
    model: "claude-opus-5-5", max_tokens: 16000, system: PHOTO_PROMPT,
    output_config: { format: { type: "json_schema", schema: PHOTO_SCHEMA } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: media, data: image } },
      { type: "text", text: "Перепиши таблицу с этого фото." },
    ] }],
  });
  if (msg.stop_reason === "refusal") return { error: "refusal" };
  if (msg.stop_reason === "max_tokens") return { error: "cut" };
  const raw = msg.content.filter(b => b.type === "text").map(b => b.text ?? "").join("");
  let d: Record<string, unknown>;
  try { d = JSON.parse(raw); } catch { return { error: "unreadable" }; }
  const cell = (v: unknown) => clean(v, 24);
  const seen = new Set<string>();
  const rows = (Array.isArray(d.rows) ? d.rows : []).filter((r: Record<string, unknown>) => r && SHEET_NAMES.includes(String(r.name)) && !seen.has(String(r.name)) && seen.add(String(r.name)))
    .slice(0, SHEET_NAMES.length)
    .map((r: Record<string, unknown>) => ({ name: String(r.name), sztuki: cell(r.sztuki), czas: cell(r.czas_doliczony), premia: cell(r.premia) }));
  return { data: { readable: d.readable === true, note: clean(d.note, 200), rows, ...Object.fromEntries(PHOTO_FIELDS.map(k => [k, cell(d[k])])) } };
}
// Лимит в сутки: по таблице photo_checks, а если её ещё нет — в памяти инстанса.
const photoMem = new Map<string, number[]>();
async function photoLimited(uid: string): Promise<boolean> {
  const since = Date.now() - 864e5;
  const r = await db(`photo_checks?uid=eq.${uid}&created_at=gte.${encodeURIComponent(new Date(since).toISOString())}&select=id&limit=${PHOTO_DAY_LIMIT}`).catch(() => null);
  if (r && r.ok) return (await r.json()).length >= PHOTO_DAY_LIMIT;
  const hits = (photoMem.get(uid) ?? []).filter(t => t > since);
  photoMem.set(uid, hits);
  return hits.length >= PHOTO_DAY_LIMIT;
}
function photoLog(uid: string, ok: boolean) {
  photoMem.set(uid, [...(photoMem.get(uid) ?? []), Date.now()]);
  return db("photo_checks", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ uid, ok }) }).catch(() => null);
}

Deno.serve(async (req) => {
  const C = cors(req);
  const json = (obj: unknown, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { ...C, "Content-Type": "application/json", "Cache-Control": "no-store" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: C });
  if (!TOKENS.length || !PROJECT_URL || !SERVICE_KEY) return json({ error: "not configured" }, 500);

  const url = new URL(req.url);
  if (req.method === "GET") {
    const t = url.searchParams.get("ics");
    return t ? icsFeed(t, C) : new Response("method", { status: 405, headers: C });
  }
  if (req.method !== "POST") return new Response("method", { status: 405, headers: C });

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > PHOTO_MAX_B64 + 8_192) return json({ error: "too large" }, 413);
    body = JSON.parse(raw);
    if (raw.length > 16_384 && body.action !== "stats_photo") return json({ error: "too large" }, 413);
  } catch { return json({ error: "bad json" }, 400); }

  const { user, reason } = await verifyInitData(String(body.initData ?? ""));
  if (!user) {
    console.warn("api: 401", reason, "tokens:", TOKENS.length);
    return json({ error: "unauthorized", reason }, 401);
  }
  const uid = String(user.id);
  const action = String(body.action ?? "");
  if (tooFast(`${uid}:${action}`, action === "hello" || action === "box_set" ? 300 : action === "stats_photo" ? 5000 : 1000)) return json({ error: "slow down" }, 429);

  try {
    switch (action) {
      case "ping":                                // самопроверка бота: подпись его токеном принята
        return json({ ok: true, uid, tokens: TOKENS.length });

      case "hello": {
        const name = clean([user.first_name, user.last_name].filter(Boolean).join(" "), 60);
        await db("bot_users", {
          method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ uid, name, username: clean(user.username, 40) || null, active: true }),
        });
        const r = await db(`bot_users?uid=eq.${uid}&select=team,grp,team_at,notify&limit=1`);
        const profile = r.ok ? (await r.json())[0] ?? null : null;
        return json({ ok: true, uid, pub: await pubId(uid), profile, admin: await isAdmin(uid) });
      }

      case "rank": {
        const r = (body.row ?? {}) as Record<string, unknown>;
        const month = String(r.month ?? "");
        if (!monthOk(month)) return json({ error: "bad month" }, 400);
        const peaks = Math.round(num(r.peaks, 0, 200_000));
        const hours = num(r.hours, 0, 400);
        const shifts = Math.round(num(r.shifts, 0, 31));
        const bonus = num(r.bonus, 0, 20_000);
        const ppc = hours > 0 ? peaks / hours : 0;
        const pf = [0, 0.8, 1, 1.25].includes(Number(r.pf)) ? Number(r.pf) : null;   // обецность, для пересчёта в боте
        // Премия в рейтинге = пики × обецность + Indirect. Indirect берём из своей
        // таблицы (его пишет action indirect), а не со слов клиента.
        let indirect = 0;
        if (Number(r.indirect) > 0) {
          const ir = await db(`indirect?uid=eq.${uid}&month=eq.${month}&select=amount&limit=1`);
          if (ir.ok) indirect = Number((await ir.json())[0]?.amount ?? 0) || 0;
        }
        // правдоподобие: самая щедрая ставка — 0,74 zł за штуку сверх нормы,
        // плюс 25% за обецность (премия в рейтинге — с этим множителем)
        if (bonus > peaks * 0.74 * 1.25 + indirect + 0.01 || ppc > 600 || hours > shifts * 16 + 0.01)
          return json({ error: "implausible" }, 422);
        const row = {
          uid, month, pub: await pubId(uid),
          name: clean(r.name, 40) || clean(user.first_name, 40) || "Аноним",
          emoji: clean(r.emoji, 8) || "👷",
          photo_url: user.photo_url && /^https:\/\//.test(user.photo_url) ? user.photo_url.slice(0, 300) : null,
          team: TEAMS.includes(String(r.team)) ? String(r.team) : null,
          grp: /^[A-F]$/.test(String(r.group ?? "")) ? String(r.group) : null,
          bonus: Math.round(bonus * 100) / 100, peaks, hours: Math.round(hours * 10) / 10, shifts,
          ppc: Math.round(ppc * 10) / 10, updated_at: new Date().toISOString(),
          ...(pf === null ? {} : { pf }),
        };
        const res = await db("leaderboard", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return res.ok ? json({ ok: true }) : json({ error: "db" }, 500);
      }

      case "peaks": {
        // Записи пиков за месяц целиком: станция, день, время, пики, часы.
        // Их видит админ в боте (/peaks) и может исправить (/pfix). Набор месяца
        // заменяется, но исправленные админом записи (admin_at) телефон не
        // перетирает: они уходят в ответе как fixes, и приложение берёт их себе.
        const month = String(body.month ?? "");
        if (!monthOk(month)) return json({ error: "bad month" }, 400);
        const hm = (v: unknown) => /^\d{2}:\d{2}$/.test(String(v ?? "")) ? String(v) : null;
        const rows = (Array.isArray(body.entries) ? body.entries : []).slice(0, 300).map(x => {
          const e = (x ?? {}) as Record<string, unknown>;
          const day = String(e.day ?? ""), peaks = Math.round(Number(e.peaks)), hours = Number(e.hours);
          if (!/^[a-z]{1,5}$/.test(String(e.station ?? "")) || day.slice(0, 7) !== month || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
          if (!(peaks > 0 && peaks <= 100_000 && hours > 0 && hours <= 16) || !Number.isSafeInteger(Number(e.id))) return null;
          return { uid, month, id: Number(e.id), day, station: String(e.station), peaks, hours: Math.round(hours * 100) / 100,
            t_from: hm(e.from), t_to: hm(e.to), added: clean(e.added, 5) || null, updated_at: new Date().toISOString() };
        }).filter(Boolean) as { id: number }[];
        const fr = await db(`peaks?uid=eq.${uid}&month=eq.${month}&admin_at=not.is.null&select=id,day,station,peaks,hours,t_from,t_to,deleted`);
        if (!fr.ok) return json({ error: "db" }, 500);
        const fixed = (await fr.json()) as { id: number; day: string; station: string; peaks: number; hours: number; t_from: string | null; t_to: string | null; deleted: boolean }[];
        const fixes = fixed.map(f => ({ id: Number(f.id), day: f.day, station: f.station, peaks: Number(f.peaks), hours: Number(f.hours),
          from: f.t_from, to: f.t_to, deleted: !!f.deleted }));
        const own = rows.filter(r => !fixes.some(f => f.id === r.id));
        const d = await db(`peaks?uid=eq.${uid}&month=eq.${month}&admin_at=is.null`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
        if (!d.ok) return json({ error: "db" }, 500);
        if (own.length) {
          const res = await db("peaks", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(own) });
          if (!res.ok) return json({ error: "db" }, 500);
        }
        return json({ ok: true, n: own.length, fixes });
      }

      case "consent": {
        const row = {
          uid, version: clean(body.version, 10) || "2.0",
          name: clean([user.first_name, user.last_name].filter(Boolean).join(" "), 60),
          tg_username: clean(user.username, 40) || null, ua: clean(body.ua, 300),
        };
        const res = await db("consents", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return res.ok ? json({ ok: true }) : json({ error: "db" }, 500);
      }

      case "profile": {
        const team = String(body.team ?? "");
        const grp = String(body.group ?? "");
        if (!TEAMS.includes(team) || !/^[A-F]$/.test(grp)) return json({ error: "bad team" }, 400);
        const n = (body.notify ?? {}) as Record<string, unknown>;
        const notify = { h2: (n.h2 ?? n.h12) !== false, h1: n.h1 !== false, peaks: n.peaks !== false, pay: n.pay !== false };
        const now = new Date().toISOString();
        // дни отпуска (YYYY-MM-DD) — бот не будет напоминать о смене в эти дни
        const off = (Array.isArray(body.off) ? body.off : []).map(String).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 120);
        const row: Record<string, unknown> = { uid, team, grp, notify, off, team_at: now, rebuild: true, active: true, updated_at: now };
        const name = clean(body.name, 60);
        if (name) row.name = name;
        const res = await db("bot_users", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return res.ok ? json({ ok: true }) : json({ error: "db" }, 500);
      }

      case "ics": {
        let token = "";
        const r = await db(`ics_tokens?uid=eq.${uid}&select=token&limit=1`);
        if (r.ok) token = (await r.json())[0]?.token ?? "";
        if (!token) {
          const b = crypto.getRandomValues(new Uint8Array(24));
          token = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
          const w = await db("ics_tokens", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ uid, token }) });
          if (!w.ok) return json({ error: "db" }, 500);
        }
        return json({ ok: true, url: `${PROJECT_URL}/functions/v1/api?ics=${token}` });
      }

      case "payday": {
        // month — месяц работы, paid_on — день, когда деньги пришли на счёт.
        // Пустая дата — отметку снять.
        const month = String(body.month ?? "");
        const kind = body.kind === "kor" ? "kor" : "main";
        const paid = String(body.paid_on ?? "");
        if (!monthOk(month)) return json({ error: "bad month" }, 400);
        const key = `uid=eq.${uid}&month=eq.${month}&kind=eq.${kind}`;
        if (!paid) {
          const d = await db(`paydays?${key}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
          return d.ok ? json({ ok: true }) : json({ error: "db" }, 500);
        }
        if (!payDayOk(month, paid)) return json({ error: "bad date" }, 400);
        const row = { uid, month, kind, paid_on: paid, updated_at: new Date().toISOString() };
        const res = await db("paydays", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return res.ok ? json({ ok: true }) : json({ error: "db" }, 500);
      }

      case "paydays": {
        // Только счётчики по датам: кто именно отметил, наружу не уходит.
        const now = new Date(), since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 14, 1)).toISOString().slice(0, 7);
        const r = await db(`paydays?kind=eq.main&month=gte.${since}&select=month,paid_on&limit=20000`);
        if (!r.ok) return json({ error: "db" }, 500);
        const reports: Record<string, Record<string, number>> = {};
        for (const x of (await r.json()) as { month: string; paid_on: string }[]) {
          const m = (reports[x.month] ??= {});
          m[x.paid_on] = (m[x.paid_on] ?? 0) + 1;
        }
        return json({ ok: true, reports });
      }

      case "indirect": {
        // Сумма премии Indirect из pasku и часы на Indirect. 0 и 0 — снять отметку.
        const month = String(body.month ?? "");
        if (!monthOk(month)) return json({ error: "bad month" }, 400);
        const amount = Math.round(num(body.amount, 0, 20_000) * 100) / 100;
        const hours = Math.round(num(body.hours, 0, 400) * 10) / 10;
        if (!amount && !hours) {
          const d = await db(`indirect?uid=eq.${uid}&month=eq.${month}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
          return d.ok ? json({ ok: true }) : json({ error: "db" }, 500);
        }
        // правдоподобие: от 1 часа и не дороже 80 zł за час
        if (hours < 1 || amount <= 0 || amount / hours > 80) return json({ error: "implausible" }, 422);
        const row = { uid, month, amount, hours, updated_at: new Date().toISOString() };
        const res = await db("indirect", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
        return res.ok ? json({ ok: true }) : json({ error: "db" }, 500);
      }

      case "indirect_stats": {
        // По месяцам: сколько человек, общая ставка (сумма ÷ часы) и медиана
        // личных ставок. Кто сколько получил — наружу не уходит.
        const now = new Date(), since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1)).toISOString().slice(0, 7);
        const r = await db(`indirect?month=gte.${since}&select=month,amount,hours&limit=20000`);
        if (!r.ok) return json({ error: "db" }, 500);
        const by: Record<string, { a: number; h: number; rates: number[] }> = {};
        for (const x of (await r.json()) as { month: string; amount: number; hours: number }[]) {
          const a = Number(x.amount), h = Number(x.hours);
          if (!(a > 0 && h > 0)) continue;
          const m = (by[x.month] ??= { a: 0, h: 0, rates: [] });
          m.a += a; m.h += h; m.rates.push(a / h);
        }
        const r2 = (n: number) => Math.round(n * 100) / 100;
        const months: Record<string, { n: number; rate: number; median: number; hours: number }> = {};
        for (const [m, v] of Object.entries(by)) {
          const s = v.rates.sort((x, y) => x - y), k = s.length;
          months[m] = { n: k, rate: r2(v.a / v.h), median: r2(k % 2 ? s[(k - 1) / 2] : (s[k / 2 - 1] + s[k / 2]) / 2), hours: Math.round(v.h) };
        }
        return json({ ok: true, months });
      }

      case "box_add": {
        const kind = String(body.kind ?? "");
        const text = cleanText(body.text, 1000);
        if (!BOX_KIND[kind] || text.length < 3) return json({ error: "bad input" }, 422);
        const since = new Date(Date.now() - 864e5).toISOString();
        const lr = await db(`feedback?uid=eq.${uid}&created_at=gte.${encodeURIComponent(since)}&select=id&limit=${BOX_DAY_LIMIT}`);
        if (lr.ok && (await lr.json()).length >= BOX_DAY_LIMIT) return json({ error: "limit", limit: BOX_DAY_LIMIT }, 429);
        const pr = await db(`bot_users?uid=eq.${uid}&select=team,grp&limit=1`);
        const prof = pr.ok ? (await pr.json())[0] ?? {} : {};
        const anon = body.anon === true;
        const row = { uid, kind, body: text, anon,
          name: clean([user.first_name, user.last_name].filter(Boolean).join(" "), 60) || null,
          username: clean(user.username, 40) || null, team: prof.team ?? null, grp: prof.grp ?? null };
        const ins = await db(`feedback?select=${BOX_COLS}`, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
        if (!ins.ok) return json({ error: "db" }, 500);
        const item = (await ins.json())[0];
        const who = anon ? "аноним" : `${escH(row.name || "без имени")}${row.username ? " @" + escH(row.username) : ""}${row.team ? ` · ${escH(String(row.team).toUpperCase())} ${escH(row.grp ?? "")}` : ""}`;
        const msg = `📮 <b>Скринька</b> · ${BOX_KIND[kind]} #${item.id}\nот ${who}\n\n${escH(short(text, 1500))}`;
        await Promise.all([...(await adminIds())].map(a => tgSend(a, msg, "boxadm")));
        return json({ ok: true, item });
      }

      case "box_mine": {
        const r = await db(`feedback?uid=eq.${uid}&select=${BOX_COLS}&order=created_at.desc&limit=50`);
        return r.ok ? json({ ok: true, items: await r.json(), limit: BOX_DAY_LIMIT }) : json({ error: "db" }, 500);
      }

      case "box_list": {
        if (!(await isAdmin(uid))) return json({ error: "forbidden" }, 403);
        const st = String(body.status ?? "all");
        const filt = BOX_STATUS[st] ? `&status=eq.${st}` : "";
        const [lr, cr] = await Promise.all([
          db(`feedback?select=*${filt}&order=created_at.desc&limit=200`),
          db(`feedback?select=status,seen&limit=10000`),
        ]);
        if (!lr.ok || !cr.ok) return json({ error: "db" }, 500);
        const counts: Record<string, number> = { all: 0, unseen: 0, new: 0, work: 0, done: 0, rejected: 0 };
        for (const x of (await cr.json()) as { status: string; seen: boolean }[]) { counts.all++; counts[x.status] = (counts[x.status] ?? 0) + 1; if (!x.seen) counts.unseen++; }
        const items = ((await lr.json()) as BoxRow[]).map(boxForAdmin);
        const fresh = items.filter(x => !x.seen).map(x => x.id);      // прочитанными — только те, что админ увидел
        if (fresh.length) await db(`feedback?id=in.(${fresh.join(",")})`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ seen: true }) });
        return json({ ok: true, items, counts });
      }

      case "box_set": {
        if (!(await isAdmin(uid))) return json({ error: "forbidden" }, 403);
        const id = Number(body.id);
        if (!Number.isSafeInteger(id) || id < 1) return json({ error: "bad input" }, 422);
        const gr = await db(`feedback?id=eq.${id}&select=*&limit=1`);
        const was = gr.ok ? ((await gr.json())[0] as BoxRow | undefined) : undefined;
        if (!was) return json({ error: "not found" }, 404);
        const patch: Record<string, unknown> = {};
        if (body.status !== undefined) { if (!BOX_STATUS[String(body.status)]) return json({ error: "bad input" }, 422); patch.status = String(body.status); }
        if (body.reaction !== undefined) { const e = String(body.reaction); if (e && !BOX_REACT.includes(e)) return json({ error: "bad input" }, 422); patch.reaction = e || null; }
        if (body.reply !== undefined) { const t = cleanText(body.reply, 1000); patch.reply = t || null; patch.reply_by = clean(user.first_name, 40) || null; }
        const changed = Object.keys(patch).filter(k => k !== "reply_by" && (patch[k] ?? null) !== ((was as Record<string, unknown>)[k] ?? null));
        if (!changed.length) return json({ ok: true, item: boxForAdmin(was), told: false });
        const ur = await db(`feedback?id=eq.${id}&select=*`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ ...patch, seen: true, updated_at: new Date().toISOString() }) });
        if (!ur.ok) return json({ error: "db" }, 500);
        const now = (await ur.json())[0] as BoxRow;
        let told = false;
        if (body.quiet !== true) {
          const lines = [`📮 <b>Ответ по скриньке</b> · ${BOX_KIND[now.kind] ?? ""}`, `<i>«${escH(short(now.body, 300))}»</i>`, ""];
          if (changed.includes("status")) lines.push(`Статус: <b>${BOX_STATUS[now.status]}</b>`);
          if (changed.includes("reaction") && now.reaction) lines.push(`Реакция администратора: ${now.reaction}`);
          if (changed.includes("reply") && now.reply) lines.push(`\n💬 ${escH(now.reply)}`);
          if (lines.length > 3) told = await tgSend(now.uid, lines.join("\n"), "box");
        }
        return json({ ok: true, item: boxForAdmin(now), told });
      }

      case "box_del": {
        if (!(await isAdmin(uid))) return json({ error: "forbidden" }, 403);
        const id = Number(body.id);
        if (!Number.isSafeInteger(id) || id < 1) return json({ error: "bad input" }, 422);
        const d = await db(`feedback?id=eq.${id}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
        return d.ok ? json({ ok: true }) : json({ error: "db" }, 500);
      }

      case "stats_photo": {
        if (!ANTHROPIC_KEY && !(globalThis as Record<string, unknown>).__claudeStub) return json({ error: "photo_off" }, 503);
        const media = String(body.media ?? ""), image = String(body.image ?? "");
        if (!PHOTO_MEDIA.includes(media) || image.length < 1000 || image.length > PHOTO_MAX_B64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image))
          return json({ error: "bad input" }, 422);
        if (await photoLimited(uid)) return json({ error: "limit", limit: PHOTO_DAY_LIMIT }, 429);
        let r: Awaited<ReturnType<typeof readSheetPhoto>>;
        try { r = await readSheetPhoto(image, media); }
        catch (e) { console.error("stats_photo:", e); await photoLog(uid, false); return json({ error: "photo_failed" }, 502); }
        await photoLog(uid, !r.error && !!r.data?.readable);
        return r.error ? json({ error: r.error }, 422) : json({ ok: true, ...r.data });
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    console.error("api:", action, e);
    return json({ error: "server" }, 500);
  }
});

// ── лента смен (.ics) ──
const ICS_BACK_DAYS = 30, ICS_AHEAD_DAYS = 120;
const dayShift = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);

async function icsFeed(token: string, C: Record<string, string>): Promise<Response> {
  const bad = (code: number, text: string) => new Response(text, { status: code, headers: { ...C, "Content-Type": "text/plain; charset=utf-8" } });
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return bad(400, "плохой токен");
  if (tooFast("ics:" + token, 2000)) return bad(429, "слишком часто");
  const tr = await db(`ics_tokens?token=eq.${encodeURIComponent(token)}&select=uid&limit=1`);
  if (!tr.ok) return bad(500, "база недоступна");
  const owner = (await tr.json())[0];
  if (!owner) return bad(404, "ссылка не найдена — получи новую в боте или приложении");
  const uid = String(owner.uid);
  const range = `(day.gte.${dayShift(-ICS_BACK_DAYS)},day.lte.${dayShift(ICS_AHEAD_DAYS)})`;
  const sr = await db(`shifts?uid=eq.${encodeURIComponent(uid)}&and=${encodeURIComponent(range)}&select=uid,day,starts,ends,kind,note,updated_at&order=day.asc&limit=500`);
  if (!sr.ok) return bad(500, "база недоступна");
  const rows = (await sr.json()) as IcsShift[];
  return new Response(icsCalendar(rows, "Смены AutoDoc"), {
    headers: { ...C, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="autodoc-shifts.ics"', "Cache-Control": "private, max-age=900" },
  });
}
