"""python3 tests/test_bot_admin.py — админ-команды бота: /users, /peaks, /pfix, /msg.

Без сети: Telegram и база подменены заглушками. Данные выдуманные.
"""
import os
import sys
from types import SimpleNamespace as NS

os.environ.update(TOKEN="123456:TEST-token-for-tests", ADMIN_TELEGRAM_IDS="42", SUPABASE_SERVICE_KEY="svc",
                  WEBAPP_URL="https://example.github.io/app/")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import bot as B  # noqa: E402

SENT = []
B.bot.send_message = lambda chat, text, **kw: SENT.append((int(chat), text)) or NS(message_id=1)
PHOTOS = []
B.bot.send_photo = lambda chat, photo, caption=None, **kw: PHOTOS.append((int(chat), photo, caption)) or NS(message_id=2)

M = "2026-11"
USERS = [{"uid": "5550001", "name": "Ola Test", "username": "ola", "active": True, "team": "dark", "grp": "A", "started_at": "2026-10-01"},
         {"uid": "5550002", "name": "Jan Probny", "username": None, "active": False, "team": None, "started_at": "2026-10-05"}]
PEAKS = [{"uid": "5550001", "month": M, "id": 1, "day": "2026-11-02", "station": "pa", "peaks": 1300, "hours": 8, "t_from": "22:00", "t_to": "06:00", "added": "06:05"},
         {"uid": "5550001", "month": M, "id": 2, "day": "2026-11-03", "station": "pa", "peaks": 1250, "hours": 8},
         {"uid": "5550001", "month": M, "id": 3, "day": "2026-11-04", "station": "zk", "peaks": 1000, "hours": 7.5},
         {"uid": "5550001", "month": M, "id": 4, "day": "2026-11-05", "station": "os", "peaks": 500, "hours": 8}]
LB = {"bonus": 518.46, "pf": 1.25, "shifts": 4, "updated_at": "2026-11-05T08:00:00+00:00"}
PATCHED = {}


class Store:
    def ok(self): return True
    def users(self, **flt): return [dict(u) for u in USERS]
    def get_user(self, uid): return next((dict(u) for u in USERS if u["uid"] == str(uid)), None)
    def peaks(self, uid, month): return [dict(r) for r in PEAKS if r["uid"] == uid and r["month"] == month]
    def month_row(self, table, uid, month, select="*"):
        return dict(LB) if table == "leaderboard" else {"amount": 120, "hours": 10} if table == "indirect" else None
    def patch_peak(self, uid, pid, patch):
        next(r for r in PEAKS if r["id"] == pid).update(patch)
    def patch_leaderboard(self, uid, month, patch):
        PATCHED.update(patch); LB.update(bonus=patch["bonus"])
    def feedback_counts(self): return {"all": 3, "unseen": 1, "new": 2, "work": 1, "done": 0, "rejected": 0}
    def feedback(self, status=None, limit=10):
        return [{"id": 7, "kind": "complaint", "body": "Автобус <опоздал>", "anon": True, "name": "Ola", "username": "ola", "seen": False},
                {"id": 5, "kind": "idea", "body": "Тёмная тема", "anon": False, "name": "Jan", "username": None, "seen": True}]


B.STORE = Store()
admin = NS(id=42, first_name="Admin")


def cmd(fn, text):
    SENT.clear()
    fn(NS(text=text, chat=NS(id=42), from_user=admin))
    return "\n".join(t for _, t in SENT)


n = 0
def ok(name):
    global n; n += 1; print("ok", name)


# /users: поиск по имени и нику, ID видно
out = cmd(B.cmd_users, "/users ola")
assert "<code>5550001</code>" in out and "5550002" not in out
out = cmd(B.cmd_users, "/users")
assert "В базе: 2" in out and "🔴" in out
ok("/users — люди и их ID, поиск")

# /peaks: станции, записи с номерами, премия как в core.js
out = cmd(B.cmd_peaks, f"/peaks 5550001 {M}")
assert "#1" in out and "#4" in out and "22:00–06:00" in out and "записал 06:05" in out
assert "Załadunek kontenerów" in out and "518.46 zł" in out, out
assert B.PK_CTX[42] == ("5550001", M)
ok("/peaks — куда записал, сколько, темп")

# снимок месяца совпадает с C.monthSnapshot (318,77 zł; ×1,25 + Indirect 120 = 518,46)
s = B.month_snapshot(PEAKS)
assert (s["bonus"], s["peaks"], s["hours"], s["shifts"]) == (318.77, 4050, 31.5, 4), s
ok("премия бота = core.js")

# /pfix 4 sio — станция исправлена, рейтинг пересчитан, человеку пришло уведомление
out = cmd(B.cmd_pfix, "/pfix 4 sio")
assert PEAKS[3]["station"] == "sio" and PEAKS[3]["admin_at"] and PEAKS[3]["orig"]["station"] == "os"
assert PATCHED["bonus"] == 427.49, PATCHED          # C.r2(245.99 × 1.25 + 120)
assert any(chat == 5550001 and "исправил" in t for chat, t in SENT)
assert "518.46 → <b>427.49 zł</b>" in out
ok("/pfix — станция, рейтинг, уведомление")

# пики и часы, тихо
out = cmd(B.cmd_pfix, "/pfix 2 1200 7.5 тихо")
assert (PEAKS[1]["peaks"], PEAKS[1]["hours"]) == (1200, 7.5) and not any(chat == 5550001 for chat, _ in SENT)
assert B.fix_values({"station": "pa", "peaks": 1, "hours": 8}, ["7ч"]) == {"station": "pa", "peaks": 1, "hours": 7.0}
assert isinstance(B.fix_values({"station": "pa", "peaks": 1, "hours": 8}, ["0"]), str)
assert isinstance(B.fix_values({"station": "pa", "peaks": 1, "hours": 8}, ["abc"]), str)
ok("/pfix — пики и часы, без уведомления")

# снять и вернуть
cmd(B.cmd_pfix, "/pfix 1 del тихо")
assert PEAKS[0]["deleted"] is True
out = cmd(B.cmd_peaks, f"/peaks 5550001 {M}")
assert "#4" not in out and "22:00" not in out
cmd(B.cmd_pfix, "/pfix 3 back тихо")             # после снятия #1 запись №3 — бывшая #4 (os → sio)
assert PEAKS[3]["station"] == "os"
out = cmd(B.cmd_pfix, "/pfix 9 pa")
assert "Записи #9 нет" in out
ok("/pfix — снять, вернуть как было, неверный номер")

# /msg: предпросмотр → подтверждение → доставка
out = cmd(B.cmd_msg, "/msg 5550001 Привет, проверь пики")
assert B.STATE[42] == ("msg", "5550001", {"text": "Привет, проверь пики"})
SENT.clear(); B.run_msg(42, "5550001", {"text": "Привет, проверь пики"})
assert SENT[0] == (5550001, "Привет, проверь пики") and "Доставлено" in SENT[1][1]
out = cmd(B.cmd_msg, "/msg ola")
assert B.STATE[42] == ("msg_wait", "5550001") and "текст или фото" in out
out = cmd(B.cmd_msg, "/msg nikt")
assert "Никого не нашёл" in out
ok("/msg — по ID и по нику, с предпросмотром")

# фото от админа: /msg без текста → фото с подписью → предпросмотр → доставка
photo = lambda cap="": NS(photo=[NS(file_id="small"), NS(file_id="BIG")], caption=cap, text=None, chat=NS(id=42), from_user=admin)
PHOTOS.clear(); SENT.clear()
B.on_photo(photo("Новое обновление"))
assert B.STATE[42] == ("msg", "5550001", {"photo": "BIG", "caption": "Новое обновление"}) and PHOTOS == [(42, "BIG", "Новое обновление")]
PHOTOS.clear(); B.run_msg(42, "5550001", B.STATE[42][2])
assert PHOTOS == [(5550001, "BIG", "Новое обновление")]
# подпись «/msg ola текст» сразу
B.STATE.pop(42, None); PHOTOS.clear()
B.on_photo(photo("/msg ola Глянь"))
assert B.STATE[42] == ("msg", "5550001", {"photo": "BIG", "caption": "Глянь"})
ok("/msg — фото с подписью одному человеку")

# /broadcast: без текста ждёт текст или фото; фото уходит всем активным
B.STATE.pop(42, None)
out = cmd(B.cmd_broadcast, "/broadcast")
assert B.STATE[42] == ("bc_wait",) and "текст или фото" in out
PHOTOS.clear(); SENT.clear()
B.on_photo(photo("<b>Обновление</b>"))
assert B.STATE[42] == ("bc", {"photo": "BIG", "caption": "<b>Обновление</b>"}) and PHOTOS[0] == (42, "BIG", "<b>Обновление</b>")
PHOTOS.clear(); SENT.clear(); B.run_broadcast(42, B.STATE[42][1])
assert [c for c, *_ in PHOTOS] == [5550001, 5550002] and "Доставлено: <b>2</b>" in SENT[-1][1]
# подпись «/broadcast текст»; текст после /broadcast без аргумента
B.STATE.pop(42, None); B.on_photo(photo("/broadcast Смотрите"))
assert B.STATE[42] == ("bc", {"photo": "BIG", "caption": "Смотрите"})
B.STATE[42] = ("bc_wait",); SENT.clear()
B.on_text(NS(text="Привет всем", chat=NS(id=42), from_user=admin, forward_from=None, forward_origin=None, forward_sender_name=None))
assert B.STATE[42] == ("bc", {"text": "Привет всем"})
# фото не от админа — молчим
B.STATE.pop(42, None); PHOTOS.clear(); SENT.clear()
B.on_photo(NS(photo=[NS(file_id="X")], caption="/broadcast hi", chat=NS(id=7), from_user=NS(id=7)))
assert not PHOTOS and not SENT and 7 not in B.STATE
ok("/broadcast — текст или фото с подписью, всем активным")

# /box: счётчики, новые записи, аноним без имени, кнопка во вкладку админа
out = cmd(B.cmd_box, "/box")
assert "новых 2, в работе 1" in out and "Не открыты: 1" in out
assert "#7 ⚠️ Жалоба · аноним" in out and "Ola" not in out and "&lt;опоздал&gt;" in out and "#5 💡 Идея · Jan" in out
ok("/box — скринька для админа")

# склад: при первом /start — выбор; закрытый склад — только подсказка; M13 — запись и меню
PATCH_U = []
Store.patch_user = lambda self, uid, patch: PATCH_U.append((uid, patch))
Store.upsert_user = lambda self, row: None
EDITS, ALERTS = [], []
B.bot.edit_message_text = lambda text, chat, mid, **kw: EDITS.append(text)
B.bot.answer_callback_query = lambda cid, text=None, show_alert=None, **kw: ALERTS.append(text)
B.time.sleep = lambda s: None
B.WH_MEM.clear(); SENT.clear()
B.cmd_start(NS(text="/start", chat=NS(id=5550001), from_user=NS(id=5550001, first_name="Ola", last_name=None, username="ola")))
assert "Выбери свой склад" in SENT[-1][1]
call = lambda d: NS(id="c1", data=d, from_user=NS(id=5550001, first_name="Ola", last_name=None, username="ola"),
                    message=NS(chat=NS(id=5550001), message_id=9))
B.handle_cb(call("wh_m40"), 5550001, "wh_m40")
assert "M40 подключим скоро" in ALERTS[-1] and not PATCH_U
SENT.clear(); B.handle_cb(call("wh_m13"), 5550001, "wh_m13")
assert PATCH_U == [("5550001", {"warehouse": "m13"})] and "Склад M13 подключён" in EDITS[-1] and "▰▰▰▰▰" in EDITS[-2]
assert B.user_wh(5550001) == "m13" and SENT                         # дальше — обычное меню
ok("склад: выбор при первом входе, M13 открыт, остальные «скоро»")

# токен бота и ключ базы не попадают в логи
import logging, io
assert B.redact(f"Max retries exceeded with url: /bot{B.TOKEN}/getUpdates") == "Max retries exceeded with url: /bot***/getUpdates"
buf = io.StringIO(); h = logging.StreamHandler(buf); h.setFormatter(B._RedactFormatter("%(message)s")); B.telebot.logger.addHandler(h)
B.telebot.logger.error("fail https://api.telegram.org/bot%s/sendMessage", B.TOKEN)
assert B.TOKEN not in buf.getvalue() and "bot***/sendMessage" in buf.getvalue()
B.telebot.logger.removeHandler(h)
ok("токен бота не пишется в логи")

# админы уходят в таблицу admins, лишние удаляются
import shifts as SH_
calls = []
class FakeS:
    def post(self, url, **kw): calls.append(("POST", url, kw.get("json"), kw.get("params"))); return NS(raise_for_status=lambda: None)
    def delete(self, url, **kw): calls.append(("DELETE", url, None, kw.get("params"))); return NS(raise_for_status=lambda: None)
st = SH_.Store("https://db.test", "svc"); st.s = FakeS()
st.sync_admins({42, 7})
assert calls[0][2] == [{"uid": "42"}, {"uid": "7"}] and calls[1][3] == {"uid": "not.in.(42,7)"}
ok("админы синхронизируются для Edge Function")

# не админ — отказ
SENT.clear(); B.cmd_peaks(NS(text="/peaks 5550001", chat=NS(id=7), from_user=NS(id=7)))
assert "только для администратора" in SENT[0][1]
ok("чужим — нельзя")

print(f"\n{n} проверок пройдено")
