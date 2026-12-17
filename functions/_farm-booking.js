/**
 * HIHI 農場 採果預約 — 由 functions/farm.js 呼叫(同一個 /farm 網址)
 * 預約頁 hihifarmhoulong.com/booking.html 用：bk-days(每天剩幾組) / bk-create / bk-find(電話查預約) / bk-cancel
 * 出貨幫手「HIHI農場訂單 → 採果預約」用(要密碼)：名單跟著 list 一起回，bk-off 取消、bk-del 刪除
 *
 * 規則(使用者 2026-12-17)：2 月到 5 月(暫定)，平日每天 5 組、假日 10 組；包團不開放入園採果；沒預約或預約滿可以現場排隊。
 * 改日期、組數只改這裡，預約頁會跟著變。
 */
import { json, fail, tw, text, phoneOf, orderNo, addEvent } from './farm.js';

const FROM = '2027-02-01', TO = '2027-05-31', WEEKDAY = 5, HOLIDAY = 10;
const MAX_PEOPLE = 10;                    // 一組最多幾人，超過就算包團
// 2027 落在週一到週五的國定假日／補假(人事行政總處日曆表)：春節、228 補假、清明、兒童節補假、勞動節補假
const HOLIDAYS = ['2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-03-01', '2027-04-05', '2027-04-06', '2027-04-30'];
const SLOTS = ['上午', '下午'];
const WEEK = '日一二三四五六';

const weekOf = d => new Date(d + 'T00:00:00Z').getUTCDay();
const isOff = d => [0, 6].includes(weekOf(d)) || HOLIDAYS.includes(d);
const capOf = d => isOff(d) ? HOLIDAY : WEEKDAY;
const inSeason = d => /^\d{4}-\d\d-\d\d$/.test(d) && d >= FROM && d <= TO && !isNaN(Date.parse(d)) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
export const dayText = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}（${WEEK[weekOf(d)]}）`;

export async function bookingTable(DB) {
  await DB.prepare('CREATE TABLE IF NOT EXISTS farm_bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, "預約編號" TEXT NOT NULL UNIQUE, "送單碼" TEXT UNIQUE, ' +
    '"日期" TEXT NOT NULL, "時段" TEXT NOT NULL, "姓名" TEXT NOT NULL, "電話" TEXT NOT NULL, "大人" INTEGER NOT NULL, "小孩" INTEGER NOT NULL, "備註" TEXT, ' +
    '"狀態" TEXT NOT NULL, "建立時間" TEXT NOT NULL, "更新時間" TEXT NOT NULL)').run();
  await DB.prepare('CREATE INDEX IF NOT EXISTS farm_bookings_day ON farm_bookings ("日期", "狀態")').run();
}

// 給客人看的，不含姓名
const pub = r => ({ no: r['預約編號'], date: r['日期'], day: dayText(r['日期']), slot: r['時段'], adults: r['大人'], kids: r['小孩'], status: r['狀態'], canCancel: r['狀態'] === '已預約' && r['日期'] >= tw().slice(0, 10) });

// 出貨幫手的名單：近 30 天和以後的
export async function bookings(DB) {
  const rs = await DB.prepare('SELECT * FROM farm_bookings WHERE "日期" >= ?1 ORDER BY "日期", "時段", id LIMIT 1500').bind(tw(Date.now() - 30 * 86400000).slice(0, 10)).all();
  return (rs.results || []).map(r => ({ ...pub(r), id: r.id, cap: capOf(r['日期']), name: r['姓名'], phone: r['電話'], note: r['備註'] || '', time: r['建立時間'] }));
}

export async function days(DB) {
  const rs = await DB.prepare('SELECT "日期" AS d, COUNT(*) AS n FROM farm_bookings WHERE "狀態" = \'已預約\' AND "日期" BETWEEN ?1 AND ?2 GROUP BY "日期"').bind(FROM, TO).all();
  const used = Object.fromEntries((rs.results || []).map(r => [r.d, r.n])), today = tw().slice(0, 10), out = {};
  for (let t = Date.parse(FROM); t <= Date.parse(TO); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (d > today) out[d] = { left: Math.max(0, capOf(d) - (used[d] || 0)), off: isOff(d) };   // 當天不收預約，直接現場排
  }
  return json({ ok: true, weekday: WEEKDAY, holiday: HOLIDAY, people: MAX_PEOPLE, days: out });
}

export async function book(DB, b) {
  if (b.website) return fail('不好意思，預約沒有送出成功，請重新整理頁面再試一次');
  const token = text(b.token, 60);
  if (token.length < 16) return fail('麻煩您重新整理頁面，再試一次');
  const find = () => DB.prepare('SELECT * FROM farm_bookings WHERE "送單碼" = ?1').bind(token).first();
  const same = await find();
  if (same) return json({ ok: true, booking: pub(same) });

  const date = String(b.date || ''), slot = String(b.slot || ''), adults = Number(b.adults), kids = Number(b.kids);
  if (!inSeason(date)) return fail('請選擇採果日期');
  if (date <= tw().slice(0, 10)) return fail('當天不開放線上預約，歡迎直接到現場排隊');
  if (!SLOTS.includes(slot)) return fail('請選擇上午或下午');
  if (!Number.isInteger(adults) || !Number.isInteger(kids) || adults < 1 || kids < 0) return fail('請選擇人數，至少要有 1 位大人');
  if (adults + kids > MAX_PEOPLE) return fail(`每組最多 ${MAX_PEOPLE} 人，包團不開放入園採果，還請您見諒`);
  const name = text(b.name, 30), phone = phoneOf(b.phone);
  if (!name) return fail('請填寫您的姓名');
  if (!/^0\d{8,9}$/.test(phone)) return fail('電話號碼好像不太對，麻煩您再確認一次');

  const mine = await DB.prepare('SELECT SUM("日期" = ?2 AND "狀態" = \'已預約\') AS day, SUM("建立時間" > ?3) AS recent FROM farm_bookings WHERE "電話" = ?1')
    .bind(phone, date, tw(Date.now() - 10 * 60000)).first();
  if (mine.day) return fail('這支電話當天已經有預約了，可以在下方「查詢或取消預約」查看');
  if (mine.recent >= 5) return fail('不好意思，短時間內預約次數較多，請您 10 分鐘後再試');

  const t = tw();
  for (let i = 0; i < 3; i++) {
    // 名額在同一句 SQL 裡檢查，兩個人同時搶最後一組也不會超收
    const row = await DB.prepare(
      'INSERT INTO farm_bookings ("預約編號","送單碼","日期","時段","姓名","電話","大人","小孩","備註","狀態","建立時間","更新時間") ' +
      'SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,\'已預約\',?10,?10 WHERE (SELECT COUNT(*) FROM farm_bookings WHERE "日期" = ?3 AND "狀態" = \'已預約\') < ?11 ON CONFLICT DO NOTHING RETURNING *'
    ).bind(orderNo('PK'), token, date, slot, name, phone, adults, kids, text(b.note, 200), t, capOf(date)).first();
    if (row) {
      await addEvent(DB, row['預約編號'], '新採果預約');
      return json({ ok: true, booking: pub(row) });
    }
    const dup = await find();
    if (dup) return json({ ok: true, booking: pub(dup) });
    const n = await DB.prepare('SELECT COUNT(*) AS n FROM farm_bookings WHERE "日期" = ?1 AND "狀態" = \'已預約\'').bind(date).first();
    if (n.n >= capOf(date)) return fail('不好意思，這一天剛剛額滿了，請改選其他日期，或當天到現場排隊', { full: true });
  }
  throw new Error('預約編號連續重複');
}

export async function findBookings(DB, b) {
  const phone = phoneOf(b.phone);
  if (!/^0\d{8,9}$/.test(phone)) return fail('麻煩您填寫預約時的電話');
  const rs = await DB.prepare('SELECT * FROM farm_bookings WHERE "電話" = ?1 ORDER BY "日期" DESC, id DESC LIMIT 20').bind(phone).all();
  return rs.results?.length ? json({ ok: true, bookings: rs.results.map(pub) }) : fail('不好意思，找不到預約，麻煩您確認電話是預約時填的那一支');
}

export async function cancelBooking(DB, b) {
  const row = await DB.prepare('UPDATE farm_bookings SET "狀態" = \'已取消\', "更新時間" = ?3 WHERE "預約編號" = ?1 AND "電話" = ?2 AND "狀態" = \'已預約\' AND "日期" >= ?4 RETURNING *')
    .bind(text(b.no, 20).toUpperCase(), phoneOf(b.phone), tw(), tw().slice(0, 10)).first();
  if (!row) return fail('不好意思，這筆預約沒辦法取消，請重新查詢一次');
  await addEvent(DB, row['預約編號'], '取消採果預約');
  return json({ ok: true, booking: pub(row) });
}

export async function offBooking(DB, b) {
  const rs = await DB.prepare('UPDATE farm_bookings SET "狀態" = \'已取消\', "更新時間" = ?2 WHERE id = ?1').bind(Number(b.id), tw()).run();
  return rs.meta.changes ? json({ ok: true }) : fail('找不到這筆預約');
}
export async function removeBooking(DB, b) {
  const rs = await DB.prepare('DELETE FROM farm_bookings WHERE id = ?1').bind(Number(b.id)).run();
  return rs.meta.changes ? json({ ok: true }) : fail('找不到這筆預約');
}
