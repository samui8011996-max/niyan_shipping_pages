/**
 * HIHI 農場 採果預約 — 由 functions/farm.js 呼叫(同一個 /farm 網址)
 * 預約頁 hihifarmhoulong.com/booking.html 用：bk-days(每天剩幾組) / bk-create / bk-find(電話查預約) / bk-cancel
 * 出貨幫手「HIHI農場訂單 → 採果預約」用(要密碼)：名單跟著 list 一起回，bk-off 取消、bk-del 刪除
 * 寄信(2026-12-29)：預約成功、客人取消、農場取消各寄一封；2026-12-29 前的預約沒有信箱就不寄
 *
 * 規則(使用者 2026-12-17)：2 月到 5 月(暫定)，平日每天 5 組、假日 10 組；包團不開放入園採果；沒預約或預約滿可以現場排隊。
 * 改日期、組數只改這裡，預約頁會跟著變。
 */
import { json, fail, tw, text, phoneOf, mailOf, isMail, orderNo, addEvent, postMail } from './farm.js';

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
  // 2026-12-29 加信箱：既有的表補欄位，已經有了會報 duplicate column，略過
  try { await DB.prepare('ALTER TABLE farm_bookings ADD COLUMN "信箱" TEXT').run(); }
  catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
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

export async function book(DB, b, mail) {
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
  const name = text(b.name, 30), phone = phoneOf(b.phone), email = mailOf(b.email);
  if (!name) return fail('請填寫您的姓名');
  if (!/^0\d{8,9}$/.test(phone)) return fail('電話號碼好像不太對，麻煩您再確認一次');
  if (!isMail(email)) return fail('信箱格式好像不太對，麻煩您再確認一次');

  const mine = await DB.prepare('SELECT SUM("日期" = ?2 AND "狀態" = \'已預約\') AS day, SUM("建立時間" > ?3) AS recent FROM farm_bookings WHERE "電話" = ?1')
    .bind(phone, date, tw(Date.now() - 10 * 60000)).first();
  if (mine.day) return fail('這支電話當天已經有預約了，可以在下方「查詢或取消預約」查看');
  if (mine.recent >= 5) return fail('不好意思，短時間內預約次數較多，請您 10 分鐘後再試');

  const t = tw();
  for (let i = 0; i < 3; i++) {
    // 名額在同一句 SQL 裡檢查，兩個人同時搶最後一組也不會超收
    const row = await DB.prepare(
      'INSERT INTO farm_bookings ("預約編號","送單碼","日期","時段","姓名","電話","大人","小孩","備註","狀態","建立時間","更新時間","信箱") ' +
      'SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,\'已預約\',?10,?10,?12 WHERE (SELECT COUNT(*) FROM farm_bookings WHERE "日期" = ?3 AND "狀態" = \'已預約\') < ?11 ON CONFLICT DO NOTHING RETURNING *'
    ).bind(orderNo('PK'), token, date, slot, name, phone, adults, kids, text(b.note, 200), t, capOf(date), email).first();
    if (row) {
      await addEvent(DB, row['預約編號'], '新採果預約');
      return json({ ok: true, mailed: mail(row, 'booked'), booking: pub(row) });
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

export async function cancelBooking(DB, b, mail) {
  const row = await DB.prepare('UPDATE farm_bookings SET "狀態" = \'已取消\', "更新時間" = ?3 WHERE "預約編號" = ?1 AND "電話" = ?2 AND "狀態" = \'已預約\' AND "日期" >= ?4 RETURNING *')
    .bind(text(b.no, 20).toUpperCase(), phoneOf(b.phone), tw(), tw().slice(0, 10)).first();
  if (!row) return fail('不好意思，這筆預約沒辦法取消，請重新查詢一次');
  await addEvent(DB, row['預約編號'], '取消採果預約');
  return json({ ok: true, mailed: mail(row, 'cancelled'), booking: pub(row) });
}

export async function offBooking(DB, b, mail) {
  const row = await DB.prepare('UPDATE farm_bookings SET "狀態" = \'已取消\', "更新時間" = ?2 WHERE id = ?1 AND "狀態" = \'已預約\' RETURNING *').bind(Number(b.id), tw()).first();
  return row ? json({ ok: true, mailed: mail(row, 'farmoff') }) : fail('找不到這筆預約，或已經取消了');
}
const MAP = 'https://www.google.com/maps/search/?api=1&query=HiHi%E8%BE%B2%E5%A0%B4-%E8%97%8D%E8%8E%93%E5%9C%92';
const BOOK_PAGE = 'https://hihifarmhoulong.com/booking.html';
const PLACE = '356 苗栗縣後龍鎮大山里東西七路';
const BK_MAILS = {
  booked: ['採果預約成功', '謝謝您預約 HIHI 農場藍莓採果樂，期待與您相見！當天請直接到果園，報上預約編號或電話就可以了。'],
  cancelled: ['採果預約已取消', '您的採果預約已經取消。歡迎您再挑選其他日期預約，或當天直接到現場排隊。'],
  farmoff: ['採果預約已取消', '不好意思，因為天候或果況，這次的採果預約由農場取消了，我們也會打電話跟您說明。造成不便，還請您見諒。'],
};
const TIPS = [
  ['天候與果況', '採果依天氣和果實成熟度開放，若需要調整，我們會打電話與您聯絡。'],
  ['穿著與隨身物品', '請穿方便走動的包鞋，並準備飲用水、防曬和防蚊用品。'],
  ['費用', '入園費與採果計價，以農場公告為準。'],
  ['不能來了嗎', '麻煩您點下方「查詢或取消預約」，把名額留給其他朋友。'],
];

export async function sendBookingMail(env, r, event) {
  const [title, say] = BK_MAILS[event], booked = event === 'booked';
  const who = `大人 ${r['大人']} 位${r['小孩'] ? `、小孩 ${r['小孩']} 位` : ''}`;
  const rows = [['日期', dayText(r['日期'])], ['時段', `${r['時段']}到`], ['人數', who]];
  const row = (a, b) => `<tr><td style="padding:5px 16px 5px 0;white-space:nowrap;vertical-align:top">${a}</td><td style="padding:5px 0;text-align:right">${b}</td></tr>`;
  const html = `<div style="max-width:520px;margin:0 auto;padding:28px 24px;background:#f3f0e8;color:#4d4a55;font:16px/1.8 'Noto Sans TC','Microsoft JhengHei',sans-serif">
<p style="margin:0;color:#706793;font-weight:bold">HIHI 農場</p>
<h1 style="margin:4px 0 12px;font-size:24px;color:#3a3550">${title}</h1>
<p style="margin:0 0 12px">預約編號 <b style="color:#40385f;font-size:19px">${r['預約編號']}</b></p>
<p style="margin:0 0 16px">${say}</p>
<table style="width:100%;padding:12px 16px;background:#fff;border-radius:12px">${rows.map(x => row(x[0], `<b>${x[1]}</b>`)).join('')}${booked ? row('果園位置', `${PLACE}<br><a href="${MAP}" style="color:#706793">看地圖</a>`) : ''}</table>
${booked ? `<table style="width:100%;margin:16px 0 0;padding:12px 16px;background:#fff;border-radius:12px">${TIPS.map(x => `<tr><td style="padding:6px 0"><b style="color:#40385f">${x[0]}</b><br>${x[1]}</td></tr>`).join('')}</table>` : ''}
<p style="margin:22px 0"><a href="${BOOK_PAGE}${booked ? '#find' : ''}" style="display:inline-block;padding:11px 26px;background:#605980;color:#fff;border-radius:99px;text-decoration:none">${booked ? '查詢或取消預約' : '重新預約'}</a></p>
<p style="margin:0;font-size:14px">${booked ? '查詢或取消時，請輸入預約時填的電話。<br>' : ''}不是您預約的嗎？請忽略這封信。</p></div>`;
  const plain = [title, `預約編號 ${r['預約編號']}`, say, ...rows.map(x => x.join('：')), ...(booked ? [`果園位置：${PLACE}`, `地圖：${MAP}`, ...TIPS.map(x => `${x[0]}：${x[1]}`)] : []), `${booked ? '查詢或取消預約' : '重新預約'}：${BOOK_PAGE}${booked ? '#find' : ''}`].join('\n');
  await postMail(env, r['信箱'], `【HIHI 農場】${title} ${r['預約編號']}`, html, plain);
}

export async function removeBooking(DB, b) {
  const rs = await DB.prepare('DELETE FROM farm_bookings WHERE id = ?1').bind(Number(b.id)).run();
  return rs.meta.changes ? json({ ok: true }) : fail('找不到這筆預約');
}
