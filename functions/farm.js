/**
 * HIHI 農場訂單 — Cloudflare Pages Function
 * 路由：POST /farm（農場購買頁 hihifarmhoulong.com/shop.html 跨網域送來；出貨幫手「HIHI農場訂單」分頁也用這支）
 *
 * 客人用(不用密碼)：
 *   create  送出訂單。金額一律由這裡的 PRODUCTS 重算，不相信前端送來的價格
 *   lookup  電話或信箱 → 那支電話的所有訂單(最近 50 張)；有給訂單編號就只回那一張。都不回姓名地址
 *   paid    訂單編號 + 電話或信箱 → 回報匯款帳號後五碼
 *   cancel  同上 → 取消訂單；只要出貨幫手還沒按出貨／取貨都可以。轉帳單已付款的會變「待退款」
 * 自己人用(要密碼 FARM_KEY；沒設就沿用遊戲名單的 LEADS_KEY)：
 *   list / status / track(填黑貓託運單號) / sync(去黑貓查配送進度) / sender(存託運單的寄件人) / news(客人剛做了什麼，給通知用) / delete
 *
 * 配送進度：讀黑貓公開的包裹查詢頁(不是正式 API，黑貓改版就會讀不到，讀不到時訂單照常)。
 *   Pages 沒有排程，所以是客人查訂單、或出貨幫手載入農場訂單時才順便查，同一張 30 分鐘最多查一次；
 *   出貨幫手按「重新整理」1 分鐘、客人自己查 5 分鐘。
 *   待出貨、已出貨的單有填單號就會查：黑貓收到貨 → 已出貨，「順利送達」→ 已送達。填單號的當下也會馬上查一次。
 *
 * 訂單有客人姓名電話地址，兩把密碼都沒設時 list 一律拒絕，不會變成公開。
 * bk- 開頭的是採果預約，寫在 _farm-booking.js
 * 寄信：下單、出貨、取消、退款、採果預約／取消會寄信給客人。透過 NIYAN Gmail 的 Apps Script 寄，
 *   Pages 環境變數 FARM_MAIL_URL(網址)、FARM_MAIL_KEY(暗號)；沒設定就不寄，訂單照收。
 *
 * 改價錢：這裡的 PRODUCTS 和農場網站 shop.js 的 PRODUCTS 要一起改(對不起來時客人會被擋下並提示重新整理)。
 */
import { bookingTable, bookings, dayText, days, book, findBookings, cancelBooking, offBooking, removeBooking, sendBookingMail } from './_farm-booking.js';

// 宅配每張訂單加一次運費(使用者 2026-12-17)：有藍莓走黑貓冷藏 COLD_FEE；dry = 常溫商品(2026-12-23 起番茄也是)，整張單都是 dry 收 DRY_FEE；cvs = 可超商取貨(只有爆薏仁)。short = 出貨時看的簡寫
const PRODUCTS = {
  'HH-TM-01': { name: '陽光小番茄 1 盒', short: '番茄1盒', price: 250, dry: true },
  'HH-TM-02': { name: '陽光小番茄 2 盒', short: '番茄2盒', price: 400, dry: true },
  'HH-TM-04': { name: '陽光小番茄 4 盒', short: '番茄4盒', price: 750, dry: true },
  'HH-TM-20': { name: '陽光小番茄 20 盒（團購組）', short: '番茄20盒', price: 3000, dry: true },
  'HH-BB-01': { name: '台灣藍莓鮮果 125g', short: '藍莓1盒', price: 200 },
  'HH-BB-06': { name: '台灣藍莓鮮果 禮盒組（125g × 6 盒）', short: '【禮盒】藍莓6盒', price: 1200 },
  'HH-BL-01': { name: '台灣藍莓大果 18mm 125g', short: '藍莓(大果)1盒', price: 240 },
  'HH-BL-06': { name: '台灣藍莓大果 18mm 禮盒組（125g × 6 盒）', short: '【禮盒】藍莓(大果)6盒', price: 1440 },
  'HH-POP-02': { name: '藍莓爆薏仁 24g', short: '爆薏仁1包', price: 69, dry: true, cvs: true },   // HH-POP-01 是停賣的罐裝，舊訂單還會出現
  'HH-POP-05': { name: '藍莓爆薏仁 24g × 5 包', short: '爆薏仁5包', price: 300, dry: true, cvs: true },
};
const COLD_FEE = 200, DRY_FEE = 80, CVS_FEE = 60;   // 黑貓冷藏／黑貓常溫／超商店到店，每張訂單一次。 農場網站 shop.js 也有一份，改的時候兩邊一起改
const BANK = { code: '700', bank: '中華郵政', account: '03118280423438', holder: '陳志偉' };
// 農場網站 shop.js 也有一份，改的時候兩邊一起改
const PICKUP_ADDR = '苗栗縣後龍鎮田心路51號（後龍農會內）';
const PICKUP_MAP = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('苗栗縣後龍鎮田心路51號');
const PICKUP = '商品備好後，我們會打電話通知您，再麻煩您到隱倉咖啡取貨：苗栗縣後龍鎮田心路51號（後龍農會內）。取貨時間：週六、日 10:00–17:00，週一、二 12:00–17:00（週三、四、五公休）。';
// 黑貓託運單寄件人的預設值(使用者 2026-12-17 同意直接寫)；在出貨幫手改過的話以 farm_settings 那份為準
const SENDER = { name: 'HIHI 農場', phone: '0918556212', addr: '苗栗縣後龍鎮大山里5鄰80號' };
const MAX_QTY = 50;
const CVS = ['7-11', '全家'];              // 地址欄存「【7-11】門市名稱（店號或地址）」
const cvsOf = r => PAYS[r['付款方式']].cvs ? CVS.find(c => (r['地址'] || '').startsWith(`【${c}】`)) || '' : '';
const shipOf = p => p.home ? 'home' : p.cvs ? 'cvs' : 'pickup';
const shipNameOf = r => { const p = PAYS[r['付款方式']]; return p.home ? '黑貓宅配' : p.cvs ? (cvsOf(r) || '超商') + ' 取貨' : '現場取貨'; };

// 取貨 + 付款的組合。home = 黑貓宅配(false 是現場取貨)，atm = 要匯款對帳，first = 一開始的狀態
const PAYS = {
  transfer: { name: 'ATM 轉帳', home: true, atm: true, first: '待付款' },
  cod: { name: '貨到付款', home: true, first: '待出貨' },
  pickup: { name: '現場付款', home: false, first: '待取貨' },
  pickup_transfer: { name: 'ATM 轉帳', home: false, atm: true, first: '待付款' },
  cvs_transfer: { name: 'ATM 轉帳', cvs: true, atm: true, first: '待付款' },   // 超商取貨不付款：只收常溫商品、先轉帳，門市客人自己填，人工用交貨便／店到店寄
};
const STATUSES = ['待付款', '待對帳', '待出貨', '待取貨', '待退款', '已出貨', '已送達', '已取貨', '已取消'];
const CAN_CANCEL = ['待付款', '待對帳', '待出貨', '待取貨'];
const SHOP_PAGE = 'https://hihifarmhoulong.com/shop.html';
const DONE = ['已出貨', '已送達', '已取貨', '已取消'];
const NEED_TRACK = ['已出貨', '已送達'];   // 黑貓宅配的單要有託運單號才能是這些狀態(使用者 2026-12-17)
const TRACE_GAP = { auto: 30 * 60000, customer: 5 * 60000, button: 60000 };   // 同一張單隔多久才再問黑貓一次
const OLD_TRACK = '舊單號';                 // 貨態比訂單還早 = 貼到舊單號，不採用，後台會提醒
const TRACE_DAYS = 60;                    // 超過這麼久的單不再查

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
export const json = o => new Response(JSON.stringify(o), {
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS },
});
export const fail = (error, more) => json({ ok: false, error, ...more });
export const tw = (ms = Date.now()) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
export const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
export const phoneOf = v => String(v ?? '').replace(/\D/g, '').replace(/^886/, '0');

export const mailOf = v => String(v ?? '').trim().toLowerCase();
export const isMail = v => v.length <= 100 && /^[^\s@<>"',;:()\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v);

export async function onRequestOptions() {
  return new Response(null, { headers: CORS });
}

export async function onRequestPost({ request, env, waitUntil }) {
  let body;
  try { body = JSON.parse(await request.text()); } catch (_) { return fail('資料格式不對'); }
  if (!body || typeof body !== 'object') return fail('資料格式不對');
  try {
    if (!env.DB) throw new Error('D1 尚未綁定(DB)');
    await ensureTable(env.DB);
    // 寄信放背景做，信寄不出去也不影響訂單
    const mail = (row, event) => {
      if (!env.FARM_MAIL_URL || !env.FARM_MAIL_KEY) return false;
      waitUntil(sendMail(env, row, event).catch(e => console.error('寄信失敗', row['訂單編號'], e.message)));
      return true;
    };
    const bkMail = (row, event) => {
      if (!env.FARM_MAIL_URL || !env.FARM_MAIL_KEY || !row['信箱']) return false;
      waitUntil(sendBookingMail(env, row, event).catch(e => console.error('寄信失敗', row['預約編號'], e.message)));
      return true;
    };
    switch (body.action) {
      case 'create': return await create(env.DB, body, mail);
      case 'lookup': return await lookup(env.DB, body, waitUntil);
      case 'paid': return await paid(env.DB, body);
      case 'cancel': return await cancel(env.DB, body, mail);
      case 'bk-days': return await days(env.DB);
      case 'bk-create': return await book(env.DB, body, bkMail);
      case 'bk-find': return await findBookings(env.DB, body);
      case 'bk-cancel': return await cancelBooking(env.DB, body, bkMail);
      case 'bk-off': case 'bk-del':
      case 'list': case 'status': case 'track': case 'sync': case 'sender': case 'news': case 'delete': {
        const want = String(env.FARM_KEY || env.LEADS_KEY || '');
        if (!want) return fail('還沒設定密碼(Cloudflare Pages 環境變數 FARM_KEY)');
        if (String(body.key || '') !== want) return fail('密碼不對', { badKey: true });
        if (body.action === 'bk-off') return await offBooking(env.DB, body, bkMail);
        if (body.action === 'bk-del') return await removeBooking(env.DB, body);
        if (body.action === 'list') return await list(env.DB, body);
        if (body.action === 'status') return await setStatus(env.DB, body, mail);
        if (body.action === 'track') return await setTrack(env.DB, body, waitUntil);
        if (body.action === 'sync') return await sync(env.DB, body);
        if (body.action === 'news') return await news(env.DB, body);
        if (body.action === 'sender') return await saveSender(env.DB, body);
        return await remove(env.DB, body);
      }
      default: return fail('沒有這個功能');
    }
  } catch (err) {
    console.error(err);
    return fail('不好意思，系統忙碌中，請稍後再試');
  }
}

let tableReady = false;
async function ensureTable(DB) {
  if (tableReady) return;
  await DB.prepare(
    'CREATE TABLE IF NOT EXISTS farm_orders (' +
    'id INTEGER PRIMARY KEY AUTOINCREMENT, "訂單編號" TEXT NOT NULL UNIQUE, "送單碼" TEXT UNIQUE, ' +
    '"姓名" TEXT NOT NULL, "電話" TEXT NOT NULL, "信箱" TEXT NOT NULL, "地址" TEXT, "備註" TEXT, "付款方式" TEXT NOT NULL, ' +
    '"品項" TEXT NOT NULL, "總額" INTEGER NOT NULL, ' +
    '"後五碼" TEXT, "狀態" TEXT NOT NULL, "建立時間" TEXT NOT NULL, "更新時間" TEXT NOT NULL)'
  ).run();
  // 2026-12-17 加託運單號：既有的表補欄位，已經有了會報 duplicate column，略過
  for (const col of ['託運單號', '物流狀態', '物流時間', '物流查詢時間', '回報時間', '對帳時間', '運費']) {
    try { await DB.prepare(`ALTER TABLE farm_orders ADD COLUMN "${col}" TEXT`).run(); }
    catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
  await DB.prepare('CREATE INDEX IF NOT EXISTS farm_orders_phone ON farm_orders ("電話", "建立時間")').run();
  await DB.prepare('CREATE TABLE IF NOT EXISTS farm_settings ("名稱" TEXT PRIMARY KEY, "內容" TEXT NOT NULL)').run();
  // 客人的動作(新訂單／取消／回報後五碼)，出貨幫手每 20 秒問有沒有比上次更新的，沒有新的就幾乎不花 D1 額度
  await DB.prepare('CREATE TABLE IF NOT EXISTS farm_events (id INTEGER PRIMARY KEY AUTOINCREMENT, "訂單編號" TEXT NOT NULL, "動作" TEXT NOT NULL, "時間" TEXT NOT NULL)').run();
  await bookingTable(DB);
  tableReady = true;
}

// 不含 0/O、1/I/L，客人念電話或手抄才不會錯
export function orderNo(head = 'HH') {
  const abc = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const r = crypto.getRandomValues(new Uint8Array(5));
  return head + tw().slice(5, 10).replace('-', '') + [...r].map(n => abc[n % abc.length]).join('');
}

// 給後台的配送進度
const traceOf = r => ({
  status: r['狀態'], trace: r['物流狀態'] === OLD_TRACK ? '' : r['物流狀態'] || '', traceTime: r['物流時間'] || '', trackOld: r['物流狀態'] === OLD_TRACK,
});
const publicOrder = r => ({
  no: r['訂單編號'], pay: r['付款方式'], payName: PAYS[r['付款方式']].name, atm: !!PAYS[r['付款方式']].atm,
  ship: shipOf(PAYS[r['付款方式']]), shipName: shipNameOf(r), cvs: cvsOf(r), status: r['狀態'],
  items: JSON.parse(r['品項']), total: r['總額'], fee: Number(r['運費']) || 0,
  last5: r['後五碼'] || '', track: r['託運單號'] || '', trace: traceOf(r).trace, traceTime: traceOf(r).trace ? r['物流時間'] : '', time: r['建立時間'],
  bank: PAYS[r['付款方式']].atm && ['待付款', '待對帳'].includes(r['狀態']) ? BANK : null,
  canCancel: CAN_CANCEL.includes(r['狀態']),
});

// 記不進去只是少一則通知，不能害客人的訂單失敗
export async function addEvent(DB, no, type) {
  try { await DB.prepare('INSERT INTO farm_events ("訂單編號","動作","時間") VALUES (?1,?2,?3)').bind(no, type, tw()).run(); }
  catch (e) { console.error('通知記錄失敗', no, e.message); }
}

// after = 上次看到第幾則；沒帶(這台第一次用)就從現在開始，不補以前的
async function news(DB, b) {
  const after = Number(b.after);
  if (b.after == null || !Number.isInteger(after)) {
    const m = await DB.prepare('SELECT MAX(id) AS n FROM farm_events').first();
    return json({ ok: true, last: m.n || 0, events: [] });
  }
  const rs = await DB.prepare(
    'SELECT e.id, e."訂單編號" AS no, e."動作" AS type, o."品項" AS items, o."總額" AS total, o."付款方式" AS pay, b."日期" AS day, b."時段" AS slot, b."大人" + b."小孩" AS people FROM farm_events e ' +
    'LEFT JOIN farm_orders o ON o."訂單編號" = e."訂單編號" LEFT JOIN farm_bookings b ON b."預約編號" = e."訂單編號" WHERE e.id > ?1 ORDER BY e.id LIMIT 50').bind(after).all();
  const events = (rs.results || []).map(r => ({
    id: r.id, no: r.no, type: r.type, total: r.total,
    text: r.items ? JSON.parse(r.items).map(i => `${i.short} x${i.qty}`).join('、') : r.day ? `${dayText(r.day)}${r.slot} ${r.people} 人` : '',
    how: r.pay ? `${{ home: '黑貓宅配', cvs: '超商取貨', pickup: '現場取貨' }[shipOf(PAYS[r.pay])]}・${PAYS[r.pay].name}` : '',
  }));
  return json({ ok: true, last: events.length ? events[events.length - 1].id : after, events });
}

async function create(DB, b, mail) {
  if (b.website) return fail('不好意思，訂單沒有送出成功，請重新整理頁面再試一次');   // 隱藏欄位，只有機器人會填
  const token = text(b.token, 60);
  if (token.length < 16) return fail('麻煩您重新整理頁面，再試一次');

  // 同一張單連按兩次、或斷線重送 → 回原本那張，不會重複成立
  const same = await DB.prepare('SELECT * FROM farm_orders WHERE "送單碼" = ?1').bind(token).first();
  if (same) return json({ ok: true, order: publicOrder(same) });

  const pay = Object.hasOwn(PAYS, b.pay) ? PAYS[b.pay] : null;
  if (!pay) return fail('請選擇付款方式');
  const name = text(b.name, 30), phone = phoneOf(b.phone), email = mailOf(b.email), store = text(b.store, 30), storeNo = text(b.storeNo, 80);
  const addr = pay.home ? text(b.addr, 120) : pay.cvs ? `【${b.cvs}】${store}（${storeNo}）` : '';
  if (!name) return fail('請填寫您的姓名');
  if (!/^0\d{8,9}$/.test(phone)) return fail('電話號碼好像不太對，麻煩您再確認一次');
  if (!isMail(email)) return fail('信箱格式好像不太對，麻煩您再確認一次');
  if (pay.home && (addr.length < 8 || !/[縣市]/.test(addr))) return fail('麻煩您填寫完整地址（含縣市），我們才能順利寄達');
  if (pay.cvs) {
    if (!CVS.includes(b.cvs)) return fail('請選擇 7-11 或全家');
    if (store.length < 2 || storeNo.length < 4) return fail('麻煩您填寫取貨門市的名稱，和店號（或地址）');
    if (!/^09\d{8}$/.test(phone)) return fail('超商到貨會傳簡訊通知，麻煩您填寫手機號碼');
  }

  const qty = {};
  for (const it of Array.isArray(b.items) ? b.items.slice(0, 30) : []) {
    const sku = String(it?.sku || ''), n = Number(it?.qty);
    if (!Object.hasOwn(PRODUCTS, sku)) return fail('不好意思，有商品已經下架了，麻煩您重新整理頁面', { stale: true });
    if (!Number.isInteger(n) || n < 1) return fail('商品數量不正確');
    qty[sku] = (qty[sku] || 0) + n;
    if (qty[sku] > MAX_QTY) return fail(`每項商品一次最多 ${MAX_QTY} 組，需要大量訂購歡迎直接與我們聯絡`);
  }
  const skus = Object.keys(qty);
  if (!skus.length) return fail('購物車是空的');
  if (pay.cvs && skus.some(sku => !PRODUCTS[sku].cvs)) return fail('不好意思，超商取貨只能寄爆薏仁，水果麻煩您改選黑貓宅配或現場取貨');
  const items = skus.map(sku => ({ sku, name: PRODUCTS[sku].name, short: PRODUCTS[sku].short, price: PRODUCTS[sku].price, qty: qty[sku] }));
  const fee = pay.cvs ? CVS_FEE : !pay.home ? 0 : skus.some(sku => !PRODUCTS[sku].dry) ? COLD_FEE : DRY_FEE;
  const total = items.reduce((s, i) => s + i.price * i.qty, 0) + fee;   // 貨到付款黑貓代收的也是這個含運費的總額
  if (Number(b.total) !== total) return fail('不好意思，商品價格有更新，麻煩您重新整理頁面再送出', { stale: true });

  const recent = await DB.prepare('SELECT COUNT(*) AS n FROM farm_orders WHERE ("電話" = ?1 OR "信箱" = ?3) AND "建立時間" > ?2')
    .bind(phone, tw(Date.now() - 10 * 60 * 1000), email).first();
  if (recent.n >= 5) return fail('不好意思，短時間內下單次數較多，請您 10 分鐘後再試');

  const t = tw();
  for (let i = 0; i < 3; i++) {
    const row = await DB.prepare(
      'INSERT INTO farm_orders ("訂單編號","送單碼","姓名","電話","信箱","地址","備註","付款方式","品項","總額","狀態","建立時間","更新時間","運費") ' +
      'VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?12,?13) ON CONFLICT DO NOTHING RETURNING *'
    ).bind(orderNo(), token, name, phone, email, addr, text(b.note, 200), b.pay, JSON.stringify(items), total, pay.first, t, String(fee)).first();
    if (row) {
      await addEvent(DB, row['訂單編號'], '新訂單');
      return json({ ok: true, mailed: mail(row, 'created'), order: publicOrder(row) });
    }
    const dup = await DB.prepare('SELECT * FROM farm_orders WHERE "送單碼" = ?1').bind(token).first();
    if (dup) return json({ ok: true, order: publicOrder(dup) });
  }
  throw new Error('訂單編號連續重複');
}

// contact = 電話或信箱，對得上其中一個就是本人
const findOwn = (DB, b) => {
  const c = String(b.contact ?? ''), byMail = c.includes('@');
  return DB.prepare(`SELECT * FROM farm_orders WHERE "訂單編號" = ?1 AND "${byMail ? '信箱' : '電話'}" = ?2`)
    .bind(text(b.no, 20).toUpperCase(), byMail ? mailOf(c) : phoneOf(c)).first();
};
const NOT_FOUND = '不好意思，找不到這張訂單，麻煩您確認訂單編號和電話（或信箱）';

async function lookup(DB, b, waitUntil) {
  if (!text(b.no, 20)) return await lookupAll(DB, b, waitUntil);
  const r = await findOwn(DB, b);
  if (!r) return fail(NOT_FOUND);
  // 黑貓慢的時候客人最多等 2.5 秒，先看到原本的進度，剩下的在背景查完
  const job = refreshTrace(DB, TRACE_GAP.customer, 'id = ?3', [r.id]);
  waitUntil(job);
  const [fresh] = await Promise.race([job, new Promise(ok => setTimeout(ok, 2500, []))]);
  return json({ ok: true, order: publicOrder(fresh || r) });
}

// 只給電話或信箱 → 列出全部，新的在前
async function lookupAll(DB, b, waitUntil) {
  const c = String(b.contact ?? ''), byMail = c.includes('@'), who = byMail ? mailOf(c) : phoneOf(c);
  if (byMail ? !isMail(who) : !/^0\d{8,9}$/.test(who)) return fail('麻煩您填寫訂購時的電話或信箱');
  const col = byMail ? '信箱' : '電話';
  const all = (await DB.prepare(`SELECT * FROM farm_orders WHERE "${col}" = ?1 ORDER BY id DESC LIMIT 50`).bind(who).all()).results || [];
  if (!all.length) return fail('不好意思，找不到訂單，麻煩您確認電話（或信箱）是訂購時填的那一個');
  const job = refreshTrace(DB, TRACE_GAP.customer, `"${col}" = ?3`, [who]);
  waitUntil(job);
  const fresh = await Promise.race([job, new Promise(ok => setTimeout(ok, 2500, []))]);
  return json({ ok: true, orders: all.map(r => publicOrder(fresh.find(f => f.id === r.id) || r)) });
}

/* ---------- 黑貓配送進度 ---------- */
// 回最新一筆 { state, time }；查無資料回 null
async function readTcat(no) {
  const res = await fetch(`https://www.t-cat.com.tw/Inquire/TraceDetail.aspx?BillID=${no}&ReturnUrl=Trace.aspx`, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error('黑貓回應 ' + res.status);
  const html = await res.text();
  const at = html.indexOf('id="resultTable"');
  const table = at < 0 ? '' : html.slice(at, html.indexOf('</table>', at));
  if (!table.includes(`>${no}<`)) return null;
  // 最新的在最上面：單號後面第一格是貨態，接著是時間
  const cells = table.slice(table.indexOf(`>${no}<`)).split(/<td/i).slice(1, 3)
    .map(c => c.slice(c.indexOf('>') + 1).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
  return cells[0] && /^\d{4}\/\d\d\/\d\d \d\d:\d\d$/.test(cells[1]) ? { state: cells[0].slice(0, 30), time: cells[1] } : null;
}

// 待出貨／已出貨、有單號、隔夠久沒查的單才去問黑貓。先寫查詢時間佔住，兩個人同時開也只查一次。
// 回傳有更新到的訂單；黑貓連不上只記 log，不影響查訂單
async function refreshTrace(DB, gap, where, args) {
  try {
    const rs = await DB.prepare(
      'UPDATE farm_orders SET "物流查詢時間" = ?1 WHERE id IN (SELECT id FROM farm_orders WHERE "狀態" IN (\'待出貨\',\'已出貨\') AND "託運單號" <> \'\' AND "付款方式" <> \'cvs_transfer\' ' +
      `AND COALESCE("物流查詢時間", '') < ?2 AND ${where} ORDER BY COALESCE("物流查詢時間", ''), id LIMIT 10) RETURNING *`
    ).bind(tw(), tw(Date.now() - gap), ...args).all();
    const done = await Promise.all((rs.results || []).map(async r => {
      try {
        const t = await readTcat(r['託運單號']);
        if (!t) return null;
        const old = t.time.replace(/\//g, '-') < r['建立時間'].slice(0, 16);
        // 「未順利取件」之類的不算寄出
        const status = old ? r['狀態'] : t.state === '順利送達' ? '已送達' : /集貨|轉運|配送|送達/.test(t.state) ? '已出貨' : r['狀態'];
        return await DB.prepare(
          'UPDATE farm_orders SET "物流狀態" = ?3, "物流時間" = ?4, "狀態" = ?6, "更新時間" = ?5 ' +
          'WHERE id = ?1 AND "託運單號" = ?2 AND "狀態" = ?7 RETURNING *'
        ).bind(r.id, r['託運單號'], old ? OLD_TRACK : t.state, t.time, tw(), status, r['狀態']).first();
      } catch (e) {
        console.error('黑貓查詢失敗', r['訂單編號'], e.message);
        // 沒連上不算查過，馬上就能再試
        await DB.prepare('UPDATE farm_orders SET "物流查詢時間" = ?2 WHERE id = ?1').bind(r.id, tw(Date.now() - TRACE_GAP.auto)).run();
        return null;
      }
    }));
    return done.filter(Boolean);
  } catch (e) { console.error('配送進度更新失敗', e.message); return []; }
}

// force = 按了「重新整理」，不用等 30 分鐘
async function sync(DB, b) {
  const rows = await refreshTrace(DB, b.force ? TRACE_GAP.button : TRACE_GAP.auto, '"建立時間" > ?3', [tw(Date.now() - TRACE_DAYS * 86400000)]);
  return json({ ok: true, orders: rows.map(r => ({ id: r.id, ...traceOf(r) })) });
}

async function paid(DB, b) {
  const last5 = String(b.last5 || '').trim();
  if (!/^\d{5}$/.test(last5)) return fail('麻煩您填寫 5 位數字');
  const r = await findOwn(DB, b);
  if (!r) return fail(NOT_FOUND);
  if (!PAYS[r['付款方式']].atm) return fail('這張訂單不需要匯款喔');
  const row = await DB.prepare(
    'UPDATE farm_orders SET "後五碼" = ?2, "狀態" = \'待對帳\', "回報時間" = ?3, "更新時間" = ?3 ' +
    'WHERE id = ?1 AND "狀態" IN (\'待付款\',\'待對帳\') RETURNING *').bind(r.id, last5, tw()).first();
  if (!row) return fail('這張訂單已經處理好了，不用再回報喔');
  if (r['後五碼'] !== last5) await addEvent(DB, r['訂單編號'], '已回報匯款');
  return json({ ok: true, order: publicOrder(row) });
}

// 已經匯款(填過後五碼，或農場已對帳)的轉帳單 → 待退款，其他直接取消
async function cancel(DB, b, mail) {
  const r = await findOwn(DB, b);
  if (!r) return fail(NOT_FOUND);
  const row = await DB.prepare(
    `UPDATE farm_orders SET "狀態" = CASE WHEN "付款方式" IN ('transfer','pickup_transfer','cvs_transfer') AND "狀態" <> '待付款' THEN '待退款' ELSE '已取消' END, "更新時間" = ?2 ` +
    `WHERE id = ?1 AND "狀態" IN (${CAN_CANCEL.map(s => `'${s}'`).join(',')}) RETURNING *`).bind(r.id, tw()).first();
  if (!row) return fail(['已出貨', '已送達'].includes(r['狀態']) ? '不好意思，商品已經寄出，沒辦法取消了' : '不好意思，這張訂單沒辦法取消了');
  await addEvent(DB, row['訂單編號'], row['狀態'] === '待退款' ? '取消要退款' : '客人取消');
  return json({ ok: true, mailed: mail(row, row['狀態'] === '待退款' ? 'refunding' : 'cancelled'), order: publicOrder(row) });
}

// all = true 連已完成的也列(最近 300 筆)；平常只列還沒處理完的
async function list(DB, b) {
  const where = b.all ? '' : `WHERE "狀態" NOT IN (${DONE.map(s => `'${s}'`).join(',')})`;
  const rs = await DB.prepare(`SELECT * FROM farm_orders ${where} ORDER BY id DESC LIMIT 300`).all();
  const s = await DB.prepare('SELECT "內容" AS v FROM farm_settings WHERE "名稱" = \'寄件人\'').first();
  return json({
    ok: true, bookings: await bookings(DB), sender: s ? JSON.parse(s.v) : SENDER, orders: (rs.results || []).map(r => ({
      ...publicOrder(r), ...traceOf(r), bank: undefined, id: r.id, name: r['姓名'], phone: r['電話'], email: r['信箱'], addr: r['地址'] || '', note: r['備註'] || '',
      reportAt: r['回報時間'] || '', checkAt: r['對帳時間'] || '',
    })),
  });
}

// from = 畫面上看到的狀態。客人可能剛好取消了，對不起來就不改，免得把已取消的單寄出去
async function setStatus(DB, b, mail) {
  if (!STATUSES.includes(b.status)) return fail('沒有這個狀態');
  if (NEED_TRACK.includes(b.status)) {
    const o = await DB.prepare('SELECT * FROM farm_orders WHERE id = ?1').bind(Number(b.id)).first();
    if (o && shipOf(PAYS[o['付款方式']]) !== 'pickup' && !o['託運單號']) return fail(`還沒填${PAYS[o['付款方式']].cvs ? '寄件代碼' : '黑貓單號'}，不能標記${b.status}`);
  }
  const row = await DB.prepare('UPDATE farm_orders SET "狀態" = ?2, "更新時間" = ?3, ' +
    // 收到匯款(待付款／待對帳 → 待出貨／待取貨)記下對帳時間；改回去就清掉
    `"對帳時間" = CASE WHEN ?2 IN ('待付款','待對帳') THEN NULL WHEN "付款方式" IN ('transfer','pickup_transfer','cvs_transfer') AND "狀態" IN ('待付款','待對帳') AND ?2 IN ('待出貨','待取貨') THEN ?3 ELSE "對帳時間" END ` +
    'WHERE id = ?1 AND "狀態" = ?4 AND "狀態" <> ?2 RETURNING *')
    .bind(Number(b.id), b.status, tw(), String(b.from || '')).first();
  if (!row) {
    const cur = await DB.prepare('SELECT "狀態" AS s FROM farm_orders WHERE id = ?1').bind(Number(b.id)).first();
    return cur ? fail(`這張訂單已經變成「${cur.s}」，沒有更改`, { status: cur.s }) : fail('找不到這張訂單');
  }
  const event = b.status === '已出貨' ? 'shipped'
    : b.status === '已取消' ? (b.from === '待退款' ? 'refunded' : 'cancelled') : '';
  return json({ ok: true, checkAt: row['對帳時間'] || '', mailed: event ? mail(row, event) : false });
}

// 空白 = 清掉單號
async function setTrack(DB, b, waitUntil) {
  const no = String(b.track || '').replace(/[\s-]/g, '').toUpperCase();
  const o = await DB.prepare('SELECT * FROM farm_orders WHERE id = ?1').bind(Number(b.id)).first();
  if (!o) return fail('找不到這張訂單');
  const cvs = PAYS[o['付款方式']].cvs;
  if (no && cvs && !/^[A-Z0-9]{8,16}$/.test(no)) return fail('寄件代碼是 8～16 位英文或數字，請再確認一次');
  if (no && !cvs && !/^\d{10,12}$/.test(no)) return fail('黑貓託運單號是 10～12 位數字，請再確認一次');
  if (!no) {
    if (shipOf(PAYS[o['付款方式']]) !== 'pickup' && NEED_TRACK.includes(o['狀態'])) return fail('這張已經出貨，單號不能清空；要清空請先把狀態改回待出貨');
  }
  const row = await DB.prepare('UPDATE farm_orders SET "託運單號" = ?2, "物流狀態" = NULL, "物流時間" = NULL, "物流查詢時間" = NULL, "更新時間" = ?3 WHERE id = ?1 RETURNING *')
    .bind(Number(b.id), no || null, tw()).first();
  if (!row) return fail('找不到這張訂單');
  let now = row;
  if (no && !cvs) {                 // 馬上去黑貓查一次，最多等 4 秒
    const job = refreshTrace(DB, 0, 'id = ?3', [row.id]);
    waitUntil(job);
    now = (await Promise.race([job, new Promise(ok => setTimeout(ok, 4000, []))]))[0] || row;
  }
  return json({ ok: true, track: no, ...traceOf(now) });
}

// 託運單的寄件人。沒改過就用上面的 SENDER
async function saveSender(DB, b) {
  const sender = { name: text(b.name, 30), phone: phoneOf(b.phone), addr: text(b.addr, 120) };
  if (!sender.name) return fail('請填寄件人姓名');
  if (!/^0\d{8,9}$/.test(sender.phone)) return fail('寄件人電話不正確，請再確認一次');
  if (sender.addr.length < 8 || !/[縣市]/.test(sender.addr)) return fail('寄件人地址請填完整（含縣市）');
  await DB.prepare('INSERT INTO farm_settings ("名稱","內容") VALUES (\'寄件人\', ?1) ON CONFLICT("名稱") DO UPDATE SET "內容" = ?1')
    .bind(JSON.stringify(sender)).run();
  return json({ ok: true, sender });
}

async function remove(DB, b) {
  const rs = await DB.prepare('DELETE FROM farm_orders WHERE id = ?1').bind(Number(b.id)).run();
  return rs.meta.changes ? json({ ok: true }) : fail('找不到這張訂單');
}

/* ---------- 寄信 ----------
 * 信裡不放客人自己填的姓名、備註：任何人都能在下單頁填別人的信箱，不能讓人拿來夾帶文字寄給第三者。
 */
const CVS_TRACK = { '7-11': 'https://eservice.7-11.com.tw/e-tracking/search.aspx', '全家': 'https://fmec.famiport.com.tw/FP_Entrance/QueryBox' };
const MAILS = {
  created: ['訂單已收到', r => ({
    transfer: '謝謝您的訂購！請匯款到下面的帳號，匯款後點「查看訂單」填寫您的帳號後五碼，對帳完成就會安排出貨。',
    cod: '謝謝您的訂購！我們會儘快安排出貨，收到貨時再付款。',
    cvs_transfer: '謝謝您的訂購！請匯款到下面的帳號，匯款後點「查看訂單」填寫您的帳號後五碼，對帳完成就會寄到您指定的超商門市。',
    pickup: '謝謝您的訂購！取貨時現場付款就可以。' + PICKUP,
    pickup_transfer: '謝謝您的訂購！請匯款到下面的帳號，匯款後點「查看訂單」填寫您的帳號後五碼，對帳完成就可以取貨。' + PICKUP,
  }[r['付款方式']])],
  shipped: ['商品已寄出', r => PAYS[r['付款方式']].cvs ? '您訂購的商品已經寄往您指定的超商門市。到店後超商會傳簡訊通知，請帶身分證件去領取，取貨時不用再付款。' : '您訂購的商品已經由黑貓宅配寄出，請留意配送電話。收到後請儘快冷藏，若有損壞或短少，請拍照儘快聯絡我們。'],
  cancelled: ['訂單已取消', () => '這張訂單已經取消。'],
  refunding: ['訂單已取消，將為您退款', () => '這張訂單已經取消，我們會與您聯絡退款。'],
  refunded: ['退款完成', () => '這張訂單的款項已經退回，請確認帳戶。'],
};

async function sendMail(env, r, event) {
  const [title, say] = MAILS[event], money = n => '$' + n.toLocaleString('en-US');
  const link = `${SHOP_PAGE}?no=${r['訂單編號']}#order`;
  const items = JSON.parse(r['品項']);
  const track = event === 'shipped' && r['託運單號'];
  const cvs = cvsOf(r), trackName = cvs ? `${cvs} 寄件代碼` : '黑貓託運單號';
  const trackUrl = CVS_TRACK[cvs] || `https://www.t-cat.com.tw/Inquire/TraceDetail.aspx?BillID=${track}&ReturnUrl=Trace.aspx`;
  const bank = event === 'created' && PAYS[r['付款方式']].atm
    ? [['銀行', `${BANK.bank}（${BANK.code}）`], ['帳號', BANK.account], ['戶名', BANK.holder], ['金額', money(r['總額'])]] : [];
  const feeName = cvs ? '超商運費' : Number(r['運費']) === COLD_FEE ? '冷藏運費' : '常溫運費';
  const row = (a, b, st = '') => `<tr><td style="padding:5px 16px 5px 0;${st}">${a}</td><td style="padding:5px 0;text-align:right;${st}">${b}</td></tr>`;
  const html = `<div style="max-width:520px;margin:0 auto;padding:28px 24px;background:#f3f0e8;color:#4d4a55;font:16px/1.8 'Noto Sans TC','Microsoft JhengHei',sans-serif">
<p style="margin:0;color:#706793;font-weight:bold">HIHI 農場</p>
<h1 style="margin:4px 0 12px;font-size:24px;color:#3a3550">${title}</h1>
<p style="margin:0 0 12px">訂單編號 <b style="color:#40385f;font-size:19px">${r['訂單編號']}</b></p>
<p style="margin:0 0 16px">${say(r).replace(PICKUP_ADDR, `<a href="${PICKUP_MAP}" style="color:#706793">${PICKUP_ADDR}</a>`)}</p>
${track ? `<p style="margin:0 0 16px">${trackName} <b>${track}</b>　<a href="${trackUrl}" style="color:#706793">查配送進度</a></p>` : ''}
${bank.length ? `<table style="width:100%;margin:0 0 16px;padding:12px 16px;background:#fff;border-radius:12px">${bank.map(x => row(x[0], `<b>${x[1]}</b>`)).join('')}</table>` : ''}
<table style="width:100%;padding:12px 16px;background:#fff;border-radius:12px">${items.map(i => row(`${i.name} × ${i.qty}`, money(i.price * i.qty))).join('')}${Number(r['運費']) ? row(feeName, money(Number(r['運費']))) : ''}${row(`總金額（${shipNameOf(r)}・${PAYS[r['付款方式']].name}）`, money(r['總額']), 'font-weight:bold;border-top:1px solid #ebe6d9')}</table>
<p style="margin:22px 0"><a href="${link}" style="display:inline-block;padding:11px 26px;background:#605980;color:#fff;border-radius:99px;text-decoration:none">查看訂單</a></p>
<p style="margin:0;font-size:14px">${event === 'created' ? '查看訂單時請輸入訂購的電話或信箱。出貨前可以在那一頁取消訂單。<br>' : ''}不是您訂購的嗎？請忽略這封信。</p></div>`;
  const plain = [title, `訂單編號 ${r['訂單編號']}`, say(r), ...(track ? [`${trackName} ${track}`, `查配送進度：${trackUrl}`] : []), ...bank.map(x => x.join('：')), ...items.map(i => `${i.name} × ${i.qty}  ${money(i.price * i.qty)}`), ...(Number(r['運費']) ? [`${feeName} ${money(Number(r['運費']))}`] : []), `總金額 ${money(r['總額'])}`, `查看訂單：${link}`].join('\n');
  await postMail(env, r['信箱'], `【HIHI 農場】${title} ${r['訂單編號']}`, html, plain);
}

// 交給 NIYAN Gmail 的 Apps Script 寄(寄信程式_貼到GoogleAppsScript.txt)；回的不是 ok 就丟錯，記在 Cloudflare 記錄裡
export async function postMail(env, to, subject, html, plain) {
  const res = await fetch(env.FARM_MAIL_URL, { method: 'POST', body: JSON.stringify({ key: env.FARM_MAIL_KEY, to, subject, html, plain }) });
  const out = (await res.text()).trim();
  if (out !== 'ok') throw new Error(out.slice(0, 200));
}
