// ===================================================================
// 隱倉咖啡 線上點餐(2026-12-22)
// 前台:HIHI 農場網站 cafe.html(掃桌上 QR 內用、外帶、事先預訂取貨)
// 後台:yincang.html(cafe-admin.js)—— 今日蛋糕、商品管理、出單畫面
// 資料在 D1:cafe_items 商品、cafe_orders 訂單、cafe_photos 後台上傳的照片、cafe_settings 蛋糕供應
// 付款一律到櫃台(內用／外帶先結帳、預訂取貨時付),所以這裡不碰金流。
// 後台密碼沿用農場訂單的 FARM_KEY(沒設就用 LEADS_KEY)。
// ===================================================================

import { cleanSub, pushAll, vapid } from './_push.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const json = o => new Response(JSON.stringify(o), {
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS },
});
const fail = (error, more) => json({ ok: false, error, ...more });
const tw = (ms = Date.now()) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
const today = () => tw().slice(0, 10);
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
const phoneOf = v => String(v ?? '').replace(/\D/g, '').replace(/^886/, '0');

// 營業時間(0=週日)。預訂取貨只能選這些時段。農場 farm.js 的 PICKUP 文字也寫了一份,改的時候一起改
const HOURS = { 0: ['10:00', '17:00'], 1: ['12:00', '17:00'], 2: ['12:00', '17:00'], 6: ['10:00', '17:00'] };
const PRE_MIN_DAYS = 1;    // 預訂最快明天取
const PRE_MAX_DAYS = 30;
const SLOT_MIN = 30;       // 取貨時段每 30 分鐘一格
const MAX_QTY = 20, MAX_LINES = 30;

// 2026-12-31 加上架上商品的分類(名稱在 cafe-admin.js 的 CAFE_CAT_NAME、前台 cafe.js 的 CATS,三處一起改)
const CATS = ['cake', 'whole', 'gift', 'pizza', 'drink', 'snack', 'farm', 'care', 'craft', 'etc'];
const SUPPLY = ['cake', 'pizza', 'drink'];   // 店內供應可以在後台切 有／沒有／售完 的分類(禮盒只能預訂,不管)
const WHERES = ['both', 'shop', 'pre', 'staff'];   // both = 店內和預訂都可以、shop = 只在店內(內用／現場外帶)、pre = 只能預訂、staff = 只給店員(架上商品;客人菜單看不到也點不到)
const KINDS = { dine: '內用', take: '外帶', pre: '預訂' };
const FLOW = {
  dine: ['待結帳', '製作中', '已出餐'],
  take: ['待結帳', '製作中', '已出餐'],
  pre: ['待確認', '已確認', '已取貨'],
};
const CANCELLED = '已取消';

// 第一次建表時放進去的商品(照 2026-09 新版菜單,價格以新版為準)。之後都在後台改,這裡不會再覆蓋
// price 是 null 的 = 菜單上沒寫價格,先下架,後台填了價格再上架
const T = (n, c) => ({ n, c });
const HOT = [{ n: '一杯', p: 110 }, { n: '一壺', p: 160, f: ['熱'] }];
const SEED = [
  ['cake', 'both', '黑芝麻巴斯克', 'Sesame Basque', 150, '蛋奶素', 'sesame'],
  ['cake', 'both', '台57黃金地瓜巴斯克', 'Sweet Potato Basque', 150, '蛋奶素', 'sweetpotato'],
  ['cake', 'both', '客家擂茶巴斯克', 'Hakka Lei-Cha Basque', 150, '蛋奶素', 'leicha'],
  ['cake', 'both', '大甲芋頭巴斯克', 'Taro Basque', 145, '蛋奶素', 'taro'],
  ['cake', 'both', '萬丹紅豆麻糬巴斯克', 'Red Bean Mochi Basque', 150, '蛋奶素', 'redbean'],
  ['cake', 'both', '藍莓巴斯克', 'Blueberry Basque', null, '人氣推薦', 'blueberry'],
  ['cake', 'both', '貓裏紅蘋果生乳酪', 'Mao-Li Black Tea Apple Raw Cheesecake', 160, '非素食', 'apple'],
  ['cake', 'both', '洋香瓜生乳酪', 'Cantaloupe Raw Cheesecake', 160, '非素食,季節限定', 'melon'],
  ['cake', 'both', '草莓生乳酪', 'Strawberry Raw Cheesecake', 160, '非素食,季節限定', 'strawberry'],
  ['cake', 'both', '芒果生乳酪', 'Mango Raw Cheesecake', 160, '非素食,季節限定', 'mango'],
  ['cake', 'both', '莓果生乳酪', 'Mixed Berries Raw Cheesecake', 165, '非素食', 'berries'],
  ['cake', 'both', '抹茶柑橘生乳酪', 'Matcha Citrus Raw Cheesecake', 165, '非素食', 'matcha'],
  ['cake', 'both', '焦糖海鹽生乳酪', 'Salted Caramel Raw Cheesecake', 150, '非素食', 'caramel'],
  ['cake', 'both', '經典紐約起司重乳酪', 'Classic New York Cheesecake', 145, '蛋奶素', 'newyork'],
  ['cake', 'both', '巧克力莓果生乳酪', 'Chocolate Cranberry Raw Cheesecake', 160, '非素食', 'choco'],
  ['gift', 'pre', '六吋綜合乳酪蛋糕禮盒', '6" Assorted Cheesecake Gift Box', null, '限外帶', 'gift6', null, null, '三款店內人氣口味組合，價格 $830–920'],
  ['pizza', 'both', '瑪格莉特披薩', 'Margherita Pizza', 260, '人氣推薦', 'pizza', null, null, '六吋'],
  ['pizza', 'both', '招牌蜂蜜起司披薩', 'Honey Cheese Pizza', 220, '', 'pizza', null, null, '六吋・使用在地蜂農蜂蜜'],
  ['drink', 'shop', '美式咖啡', 'Americano', 100, '', 'americano', null, [T('溫度', ['冰', '熱'])]],
  ['drink', 'shop', '拿鐵', 'Caffè Latte', 120, '', 'latte', null, [T('溫度', ['冰', '熱'])]],
  ['drink', 'shop', '抹茶鮮奶', 'Matcha Latte', 130, '人氣推薦', 'matcha-latte', null, [T('溫度', ['冰', '熱'])]],
  ['drink', 'shop', '貓裏紅茶', 'Mao-Li Black Tea', 110, '', 'tea', HOT, [T('溫度', ['冰', '熱'])]],
  ['drink', 'shop', '金萱紅茶', 'Jin-Shyuan Black Tea', 110, '', 'tea', HOT, [T('溫度', ['冰', '熱'])]],
  ['drink', 'shop', '有機金盞花紫蘇柑橘茶', 'Organic Calendula Perilla Citrus Tea', null, '人氣推薦', 'teapot', null, [T('溫度', ['熱'])]],
  ['drink', 'shop', '莓果氣泡飲', 'Mixed Berries Soda', 120, '', '', null, [T('溫度', ['冰'])]],
  ['drink', 'shop', '藍莓氣泡飲', 'Blueberry Fizz', 120, '', '', null, [T('溫度', ['冰'])]],
];

export async function onRequestOptions() {
  return new Response(null, { headers: CORS });
}

// 後台上傳的照片:GET /cafe?photo=12&v=時間 。網址帶版本,可以快取很久
export async function onRequestGet({ request, env }) {
  const id = Number(new URL(request.url).searchParams.get('photo'));
  if (!env.DB || !id) return new Response('not found', { status: 404 });
  await ensureTable(env.DB);
  const r = await env.DB.prepare('SELECT "類型" AS t, "資料" AS d FROM cafe_photos WHERE id = ?').bind(id).first();
  if (!r) return new Response('not found', { status: 404 });
  const bin = Uint8Array.from(atob(r.d), c => c.charCodeAt(0));
  return new Response(bin, { headers: { 'Content-Type': r.t, 'Cache-Control': 'public, max-age=31536000, immutable', ...CORS } });
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  let body;
  try { body = JSON.parse(await request.text()); } catch (_) { return fail('資料格式不對'); }
  if (!body || typeof body !== 'object') return fail('資料格式不對');
  try {
    if (!env.DB) throw new Error('D1 尚未綁定(DB)');
    await ensureTable(env.DB);
    const DB = env.DB;
    switch (body.action) {
      case 'menu': return await menu(DB, !!body.staff && body.staff === await staffPass(env));
      case 'create': return await create(DB, body, request.headers.get('CF-Connecting-IP') || '', p => ctx.waitUntil(p), !!body.staff && body.staff === await staffPass(env));
      case 'mine': return await mine(DB, body);
      case 'admin': case 'news': case 'status': case 'discount': case 'edit': case 'pay': case 'today': case 'item': case 'item-del': case 'photo': case 'sort': case 'history': case 'push-key': case 'push-on': case 'push-off': {
        const want = String(env.FARM_KEY || env.LEADS_KEY || '');
        if (!want) return fail('還沒設定密碼(Cloudflare Pages 環境變數 FARM_KEY)');
        if (String(body.key || '') !== want) return fail('密碼不對', { badKey: true });
        if (body.action === 'admin') return await admin(DB, await staffPass(env));
        if (body.action === 'news') return await news(DB);
        if (body.action === 'status') return await setStatus(DB, body);
        if (body.action === 'discount') return await setDiscount(DB, body);
        if (body.action === 'pay') return await setPay(DB, body);
        if (body.action === 'edit') return await editItems(DB, body);
        if (body.action === 'today') return await setToday(DB, body);
        if (body.action === 'item') return await saveItem(DB, body);
        if (body.action === 'item-del') return await removeItem(DB, body);
        if (body.action === 'photo') return await savePhoto(DB, body);
        if (body.action === 'sort') return await saveSort(DB, body);
        if (body.action === 'push-key') return json({ ok: true, pub: (await vapid(DB)).pub });
        if (body.action === 'push-on') return await pushOn(DB, body);
        if (body.action === 'push-off') return await pushOff(DB, body);
        return await history(DB, body);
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
  await DB.batch([
    DB.prepare('CREATE TABLE IF NOT EXISTS cafe_items (' +
      'id INTEGER PRIMARY KEY AUTOINCREMENT, "分類" TEXT NOT NULL, "販售" TEXT NOT NULL, "名稱" TEXT NOT NULL, "英文" TEXT, ' +
      '"價格" INTEGER, "標記" TEXT, "說明" TEXT, "照片" TEXT, "規格" TEXT, "選項" TEXT, ' +
      '"排序" INTEGER NOT NULL DEFAULT 0, "上架" INTEGER NOT NULL DEFAULT 1, "更新時間" TEXT NOT NULL)'),
    DB.prepare('CREATE TABLE IF NOT EXISTS cafe_orders (' +
      'id INTEGER PRIMARY KEY AUTOINCREMENT, "單號" TEXT NOT NULL, "類型" TEXT NOT NULL, "桌號" TEXT, "人數" INTEGER, "後三碼" TEXT, ' +
      '"姓名" TEXT, "電話" TEXT, "取貨時間" TEXT, "品項" TEXT NOT NULL, "總額" INTEGER NOT NULL, "備註" TEXT, ' +
      '"狀態" TEXT NOT NULL, "建立時間" TEXT NOT NULL, "更新時間" TEXT NOT NULL, "IP" TEXT)'),
    DB.prepare('CREATE INDEX IF NOT EXISTS cafe_orders_time ON cafe_orders ("建立時間")'),
    DB.prepare('CREATE INDEX IF NOT EXISTS cafe_orders_pickup ON cafe_orders ("取貨時間")'),
    DB.prepare('CREATE TABLE IF NOT EXISTS cafe_photos (id INTEGER PRIMARY KEY AUTOINCREMENT, "類型" TEXT NOT NULL, "資料" TEXT NOT NULL, "建立時間" TEXT NOT NULL)'),
    DB.prepare('CREATE TABLE IF NOT EXISTS cafe_push (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, "建立時間" TEXT NOT NULL)'),
    DB.prepare('CREATE TABLE IF NOT EXISTS cafe_settings ("名稱" TEXT PRIMARY KEY, "內容" TEXT NOT NULL)'),
  ]);
  // 2026-12-29 加的欄位:折扣 = 折掉多少錢。「總額」一律是實收(已扣折扣),原價 = 總額 + 折扣
  // 2026-12-31 加的:付款 = 現金／全支付、收款時間 = 收到錢的時間(每日對帳看這個,不看下單時間)
  const cols = await DB.prepare(`SELECT name FROM pragma_table_info('cafe_orders')`).all(), had = (cols.results || []).map(c => c.name);
  for (const [name, type] of [['折扣', 'INTEGER NOT NULL DEFAULT 0'], ['付款', 'TEXT'], ['收款時間', 'TEXT']]) {
    if (!had.includes(name)) try { await DB.prepare(`ALTER TABLE cafe_orders ADD COLUMN "${name}" ${type}`).run(); } catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
  const has = await DB.prepare('SELECT id FROM cafe_items LIMIT 1').first();
  if (!has) {
    const now = tw();
    await DB.batch(SEED.map(([cat, where, name, en, price, tags, photo, sizes, opts, desc], i) => DB.prepare(
      'INSERT INTO cafe_items ("分類","販售","名稱","英文","價格","標記","說明","照片","規格","選項","排序","上架","更新時間") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
    ).bind(cat, where, name, en, price, tags, desc || '', photo ? `img/cafe/${photo}.webp` : '', JSON.stringify(sizes || []), JSON.stringify(opts || []), (i + 1) * 10, price == null ? 0 : 1, now)));
  }
  tableReady = true;
}

const itemOf = r => ({
  id: r.id, cat: r['分類'], where: r['販售'], name: r['名稱'], en: r['英文'] || '', price: r['價格'],
  tags: (r['標記'] || '').split(',').map(s => s.trim()).filter(Boolean), desc: r['說明'] || '', photo: r['照片'] || '',
  sizes: JSON.parse(r['規格'] || '[]'), opts: JSON.parse(r['選項'] || '[]'), sort: r['排序'], on: !!r['上架'], at: r['更新時間'],
});

// 店內供應(2026-12-22 使用者改,同日加上飲品、披薩):預設上架的品項「全部都有」,沒有的再關掉;設定一直保留,隔天不會自動重置,全部手動調。
// 存的是「關掉的」off 和「售完的」sold,所以新增的蛋糕上架後預設就是有。舊的「今日蛋糕」設定不再使用
async function getToday(DB) {
  const [r, cakes] = await Promise.all([
    DB.prepare('SELECT "內容" AS v FROM cafe_settings WHERE "名稱" = \'蛋糕供應\'').first(),
    DB.prepare(`SELECT id FROM cafe_items WHERE "分類" IN (${SUPPLY.map(c => `'${c}'`).join(',')}) AND "上架" = 1 AND "價格" IS NOT NULL`).all(),
  ]);
  const v = r ? JSON.parse(r.v) : {};
  const off = v.off || [], sold = v.sold || [];
  const ids = (cakes.results || []).map(c => c.id).filter(id => !off.includes(id));
  return { set: true, ids, off, sold: sold.filter(id => ids.includes(id)) };
}

// ---------- 前台 ----------

async function menu(DB, staff) {
  const rs = await DB.prepare('SELECT * FROM cafe_items WHERE "上架" = 1 AND "價格" IS NOT NULL ORDER BY "排序", id').all();
  return json({ ok: true, items: (rs.results || []).map(itemOf).filter(i => staff || i.where !== 'staff'), today: await getToday(DB), hours: HOURS, pre: { min: PRE_MIN_DAYS, max: PRE_MAX_DAYS, slot: SLOT_MIN }, now: tw() });
}

// 某一天(YYYY-MM-DD)的取貨時段
function slotsOf(date) {
  const h = HOURS[new Date(date + 'T00:00:00Z').getUTCDay()];
  if (!h) return [];
  const toMin = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const out = [];
  for (let m = toMin(h[0]); m <= toMin(h[1]) - SLOT_MIN; m += SLOT_MIN) out.push(`${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return out;
}
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// 把「哪個品項、規格、選項、幾份」變成訂單上的品項;供應中、售完、規格都在這裡檢查。客人送單和店員加品項共用
async function buildLines(DB, lines, kind, staff) {
  const bad = error => ({ error });
  // 價格一律以資料庫為準,不信前台送來的
  const ids = [...new Set(lines.map(l => Number(l.id)))];
  const rs = await DB.prepare(`SELECT * FROM cafe_items WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const items = new Map((rs.results || []).map(r => [r.id, itemOf(r)]));
  const shopNow = kind !== 'pre';
  const t = shopNow ? await getToday(DB) : null;
  const out = [];
  for (const l of lines) {
    const it = items.get(Number(l.id));
    if (!it || !it.on || it.price == null) return bad(`「${it ? it.name : '這個品項'}」目前沒有供應，請重新整理再點一次`);
    if (it.where === 'staff' && !staff) return bad(`「${it.name}」請到櫃台購買`);
    if (shopNow && it.where === 'pre') return bad(`「${it.name}」要事先預訂喔`);
    if (!shopNow && it.where === 'shop') return bad(`「${it.name}」只能在店內點`);
    if (shopNow && SUPPLY.includes(it.cat)) {
      if (!t.ids.includes(it.id)) return bad(`今天沒有「${it.name}」，請重新整理看最新菜單`);
      if (t.sold.includes(it.id)) return bad(`「${it.name}」今天賣完了`);
    }
    const qty = Math.floor(Number(l.qty));
    if (!(qty >= 1 && qty <= MAX_QTY)) return bad(`「${it.name}」數量不對`);
    let price = it.price, size = '', forced = [];
    if (it.sizes.length) {
      const s = it.sizes.find(x => x.n === l.size);
      if (!s) return bad(`請選「${it.name}」的規格`);
      price = s.p; size = s.n; forced = s.f || [];
    }
    // 規格可以鎖住選項(例:一壺只有熱的)
    const opts = [];
    for (const o of it.opts) {
      const fixed = forced.find(c => o.c.includes(c));
      const v = fixed || (o.c.length === 1 ? o.c[0] : l.opts?.[o.n]);
      if (!o.c.includes(v)) return bad(`請選「${it.name}」的${o.n}`);
      opts.push(v);
    }
    out.push({ id: it.id, name: it.name, size, opts, qty, price });
  }
  return { out };
}

async function create(DB, b, ip, later, staff) {
  if (staff) ip = '';   // 店員幫點:不算進洗單限制,也不吃掉店裡 Wi-Fi 客人的額度
  const kind = b.kind;
  if (!KINDS[kind]) return fail('請選擇內用、外帶或預訂');
  const lines = Array.isArray(b.items) ? b.items.slice(0, MAX_LINES + 1) : [];
  if (!lines.length) return fail('還沒有選餐點喔');
  if (lines.length > MAX_LINES) return fail('品項太多了，請分兩張單');

  // 同一個網路 10 分鐘內最多 8 張單,擋惡作劇洗單(店裡大家連同一個 Wi-Fi,所以不要設太嚴)
  if (ip) {
    const n = await DB.prepare('SELECT COUNT(*) AS n FROM cafe_orders WHERE "IP" = ? AND "建立時間" > ?').bind(ip, tw(Date.now() - 600000)).first();
    if (n.n >= 8) return fail('送單太頻繁了，請直接到櫃台點餐，謝謝！');
  }

  const order = { '類型': kind, '備註': text(b.note, 200) };
  if (kind === 'dine') {
    order['桌號'] = text(b.table, 10);
    order['人數'] = Math.floor(Number(b.people));
    if (!order['桌號']) return fail('請填桌號');
    if (!(order['人數'] >= 1 && order['人數'] <= 50)) return fail('請填內用人數');
  } else if (kind === 'take') {
    order['後三碼'] = String(b.tail || '').replace(/\D/g, '');
    if (order['後三碼'].length !== 3) return fail('請填手機後三碼');
  } else {
    order['姓名'] = text(b.name, 20);
    order['電話'] = phoneOf(b.phone);
    if (!order['姓名']) return fail('請填取貨人姓名');
    if (!/^09\d{8}$/.test(order['電話'])) return fail('請填正確的手機號碼(09 開頭共 10 碼)');
    const date = String(b.date || ''), time = String(b.time || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < addDays(today(), PRE_MIN_DAYS) || date > addDays(today(), PRE_MAX_DAYS)) return fail('取貨日期不在可預訂的範圍內');
    if (!slotsOf(date).includes(time)) return fail('這個時段沒有營業，請換一個取貨時間');
    order['取貨時間'] = `${date} ${time}`;
  }

  const { error, out } = await buildLines(DB, lines, kind, staff);
  if (error) return fail(error);
  const total = out.reduce((n, l) => n + l.price * l.qty, 0);

  const now = tw();
  order['品項'] = JSON.stringify(out);
  order['總額'] = total;
  order['狀態'] = FLOW[kind][0];
  order['建立時間'] = order['更新時間'] = now;
  order['IP'] = ip;
  order['單號'] = '';
  const cols = Object.keys(order);
  const res = await DB.prepare(`INSERT INTO cafe_orders (${cols.map(c => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...cols.map(c => order[c] ?? null)).run();
  const id = res.meta.last_row_id;
  // 店內單號 = 今天第幾張(好叫號);預訂 = P + 今天第幾張預訂
  const day = now.slice(0, 10);
  const n = await DB.prepare(`SELECT COUNT(*) AS n FROM cafe_orders WHERE "建立時間" >= ? AND id <= ? AND ${kind === 'pre' ? '"類型" = \'pre\'' : '"類型" <> \'pre\''}`).bind(day, id).first();
  const no = (kind === 'pre' ? 'P' : '') + String(n.n).padStart(3, '0');
  await DB.prepare('UPDATE cafe_orders SET "單號" = ? WHERE id = ?').bind(no, id).run();
  // 通知在背景送,客人不用等;店員自己點的不推;推播壞掉也不影響收單
  if (!staff) later(pushAll(DB, pushText({ id, no, kind, table: order['桌號'], people: order['人數'], tail: order['後三碼'], pickup: order['取貨時間'], items: out, total, note: order['備註'] })).catch(e => console.error('推播失敗', e.message)));
  return json({ ok: true, order: { id, no, kind, status: order['狀態'], total, items: out, pickup: order['取貨時間'] || '', at: now } });
}

// 通知會出現在鎖定畫面,所以不放姓名、電話
function pushText(o) {
  const who = o.kind === 'dine' ? `第 ${o.table} 桌・${o.people} 位` : o.kind === 'take' ? `後三碼 ${o.tail}` : `取貨 ${Number(o.pickup.slice(5, 7))}/${Number(o.pickup.slice(8, 10))} ${o.pickup.slice(11)}`;
  const items = o.items.map(l => `${l.name}×${l.qty}`).join('、');
  return {
    title: `新${KINDS[o.kind]}單 ${o.no}・${who}`, tag: `cafe-${o.id}`,
    body: `${items.length > 200 ? items.slice(0, 200) + '…' : items}\n合計 $${o.total.toLocaleString('en-US')}${o.note ? `\n備註：${o.note}` : ''}`,
  };
}

// 客人看自己剛點的單現在到哪一步(前台存了 id 跟單號,兩個都對才給看)
async function mine(DB, b) {
  const list = (Array.isArray(b.orders) ? b.orders : []).slice(0, 10).filter(o => Number(o.id) && o.no);
  if (!list.length) return json({ ok: true, orders: [] });
  const rs = await DB.prepare(`SELECT id, "單號", "狀態", "品項", "總額" FROM cafe_orders WHERE id IN (${list.map(() => '?').join(',')})`).bind(...list.map(o => Number(o.id))).all();
  return json({ ok: true, orders: (rs.results || []).filter(r => list.some(o => Number(o.id) === r.id && o.no === r['單號'])).map(r => ({ id: r.id, status: r['狀態'], total: r['總額'], items: JSON.parse(r['品項'] || '[]') })) });
}

// ---------- 後台 ----------

const orderOf = r => ({
  id: r.id, no: r['單號'], kind: r['類型'], table: r['桌號'] || '', people: r['人數'] || 0, tail: r['後三碼'] || '',
  name: r['姓名'] || '', phone: r['電話'] || '', pickup: r['取貨時間'] || '', items: JSON.parse(r['品項'] || '[]'),
  total: r['總額'], off: r['折扣'] || 0, pay: r['付款'] || '', paid: r['收款時間'] || '', note: r['備註'] || '', status: r['狀態'], at: r['建立時間'], updated: r['更新時間'],
});

// 店員幫點餐用的當日通行碼:由後台密碼算出來,每天換,不用把密碼帶到前台網址
async function staffPass(env) {
  const want = String(env.FARM_KEY || env.LEADS_KEY || '');
  if (!want) return '';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`cafe-staff|${today()}|${want}`));
  return [...new Uint8Array(h)].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join('');
}

async function admin(DB, staff) {
  const [items, orders, last] = await Promise.all([
    DB.prepare('SELECT * FROM cafe_items ORDER BY "排序", id').all(),
    // 今天的單 + 還沒結束的預訂 + 今天以後要取的預訂
    DB.prepare('SELECT * FROM cafe_orders WHERE "建立時間" >= ?1 OR ("類型" = \'pre\' AND ("取貨時間" >= ?1 OR "狀態" NOT IN (\'已取貨\', \'已取消\'))) ORDER BY id DESC LIMIT 400').bind(today()).all(),
    DB.prepare('SELECT MAX(id) AS id FROM cafe_orders').first(),
  ]);
  return json({ ok: true, items: (items.results || []).map(itemOf), orders: (orders.results || []).map(orderOf), today: await getToday(DB), last: last.id || 0, staff, flow: FLOW, now: tw() });
}

// 平板每幾秒問一次:有沒有新單。只讀一列,幾乎不花額度
async function news(DB) {
  const r = await DB.prepare('SELECT MAX(id) AS id FROM cafe_orders').first();
  return json({ ok: true, last: r.id || 0 });
}

// 開啟這台裝置的推播。test = 剛按下開啟,馬上推一則確認真的收得到;平常開後台時也會靜靜登記一次(網址偶爾會換)
async function pushOn(DB, b) {
  const s = cleanSub(b.sub);
  if (!s) return fail('這個瀏覽器的通知格式不支援');
  await DB.prepare('INSERT INTO cafe_push (endpoint, p256dh, auth, "建立時間") VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth').bind(s.endpoint, s.p256dh, s.auth, tw()).run();
  if (b.test && !await pushAll(DB, { title: '隱倉咖啡 通知已開啟', body: '有新訂單會像這樣跳出來', tag: 'cafe-test' }, s)) return fail('已登記,但測試通知送不出去');
  return json({ ok: true });
}
async function pushOff(DB, b) {
  await DB.prepare('DELETE FROM cafe_push WHERE endpoint = ?').bind(String(b.endpoint || '')).run();
  return json({ ok: true });
}

async function history(DB, b) {
  let from = String(b.from || b.date || today()), to = String(b.to || from);
  if (![from, to].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)))) return fail('日期不對');
  if (from > to) [from, to] = [to, from];
  if (to > addDays(from, 366)) return fail('一次最多查一年');
  const rs = await DB.prepare('SELECT * FROM cafe_orders WHERE ("建立時間" >= ?1 AND "建立時間" < ?2) OR ("取貨時間" >= ?1 AND "取貨時間" < ?2) OR ("收款時間" >= ?1 AND "收款時間" < ?2) ORDER BY id').bind(from, addDays(to, 1)).all();
  return json({ ok: true, date: from, from, to, orders: (rs.results || []).map(orderOf) });
}

// from = 畫面上看到的狀態,對不起來(別台已經按過)就不改
async function setStatus(DB, b) {
  const r = await DB.prepare('SELECT * FROM cafe_orders WHERE id = ?').bind(Number(b.id)).first();
  if (!r) return fail('找不到這張單');
  const to = String(b.to || '');
  if (![...FLOW[r['類型']], CANCELLED].includes(to)) return fail('沒有這個狀態');
  if (b.from && b.from !== r['狀態']) return fail(`這張單已經是「${r['狀態']}」了`, { order: orderOf(r) });
  const now = tw();
  // 從還沒收錢變成收過錢的那一下,記付款方式和收款時間
  const paying = !r['收款時間'] && to !== CANCELLED && !UNPAID.includes(to);
  if (paying && b.pay && !PAYS.includes(b.pay)) return fail('沒有這種付款方式');
  const pay = paying ? b.pay || '' : r['付款'], paid = paying ? now : r['收款時間'];
  await DB.prepare('UPDATE cafe_orders SET "狀態" = ?, "付款" = ?, "收款時間" = ?, "更新時間" = ? WHERE id = ?').bind(to, pay ?? null, paid ?? null, now, r.id).run();
  return json({ ok: true, order: orderOf({ ...r, '狀態': to, '付款': pay, '收款時間': paid, '更新時間': now }) });
}

// 按錯付款方式時改回來(只有收過錢的單)
const PAYS = ['現金', '全支付'];
async function setPay(DB, b) {
  if (!PAYS.includes(b.pay)) return fail('沒有這種付款方式');
  const r = await DB.prepare('SELECT * FROM cafe_orders WHERE id = ?').bind(Number(b.id)).first();
  if (!r) return fail('找不到這張單');
  if (!r['收款時間']) return fail('這張單還沒收錢', { order: orderOf(r) });
  await DB.prepare('UPDATE cafe_orders SET "付款" = ? WHERE id = ?').bind(b.pay, r.id).run();
  return json({ ok: true, order: orderOf({ ...r, '付款': b.pay }) });
}

// 店員結帳時按的 9 折:整張單打折、四捨五入到元。只有還沒收錢的單可以改,重按是取消
const UNPAID = ['待結帳', '待確認', '已確認'];
async function setDiscount(DB, b) {
  const r = await DB.prepare('SELECT * FROM cafe_orders WHERE id = ?').bind(Number(b.id)).first();
  if (!r) return fail('找不到這張單');
  if (!UNPAID.includes(r['狀態'])) return fail(`這張單已經是「${r['狀態']}」，不能改折扣`, { order: orderOf(r) });
  const full = JSON.parse(r['品項'] || '[]').reduce((s, l) => s + l.price * l.qty, 0);
  const total = b.on ? Math.round(full * 9 / 10) : full, now = tw();
  const res = await DB.prepare('UPDATE cafe_orders SET "總額" = ?, "折扣" = ?, "更新時間" = ? WHERE id = ? AND "狀態" = ? AND "品項" = ?').bind(total, full - total, now, r.id, r['狀態'], r['品項']).run();
  if (!res.meta.changes) return fail('這張單剛剛被改過，請重新整理再按一次');
  return json({ ok: true, order: orderOf({ ...r, '總額': total, '折扣': full - total, '更新時間': now }) });
}

// 客人臨時不要某一項、或想多點:店員直接改這張單的數量(0 = 刪掉)、加品項(add),不用重下。只有還沒收錢的單可以改。
// was = 店員畫面上原本的數量,對不起來(別台剛改過)就不改。有打 9 折的照新的金額重算
async function editItems(DB, b) {
  const r = await DB.prepare('SELECT * FROM cafe_orders WHERE id = ?').bind(Number(b.id)).first();
  if (!r) return fail('找不到這張單');
  if (!UNPAID.includes(r['狀態'])) return fail(`這張單已經是「${r['狀態']}」，不能改品項`, { order: orderOf(r) });
  const items = JSON.parse(r['品項'] || '[]'), was = Array.isArray(b.was) ? b.was : [], qty = Array.isArray(b.qty) ? b.qty : [];
  if (was.length !== items.length || qty.length !== items.length || items.some((l, i) => l.qty !== was[i])) return fail('這張單剛剛被改過，請看一下新的內容再改', { order: orderOf(r) });
  if (qty.some(q => !Number.isInteger(q) || q < 0 || q > MAX_QTY)) return fail('數量不對');
  const left = items.map((l, i) => ({ ...l, qty: qty[i] })).filter(l => l.qty);
  const add = Array.isArray(b.add) ? b.add : [];
  if (left.length + add.length > MAX_LINES) return fail('品項太多了,請分兩張單');
  if (add.length) {
    const { error, out } = await buildLines(DB, add, r['類型'], true);
    if (error) return fail(error);
    left.push(...out);
  }
  if (!left.length) return fail('全部都不要的話，請按「取消」這張單');
  const full = left.reduce((s, l) => s + l.price * l.qty, 0), total = r['折扣'] ? Math.round(full * 9 / 10) : full;
  const now = tw(), json2 = JSON.stringify(left);
  const res = await DB.prepare('UPDATE cafe_orders SET "品項" = ?, "總額" = ?, "折扣" = ?, "更新時間" = ? WHERE id = ? AND "狀態" = ? AND "品項" = ? AND "折扣" = ?')
    .bind(json2, total, full - total, now, r.id, r['狀態'], r['品項'], r['折扣'] || 0).run();
  if (!res.meta.changes) return fail('這張單剛剛被改過，請重新整理再改一次');
  return json({ ok: true, order: orderOf({ ...r, '品項': json2, '總額': total, '折扣': full - total, '更新時間': now }) });
}

async function setToday(DB, b) {
  const nums = a => (Array.isArray(a) ? a : []).map(Number).filter(Boolean).slice(0, 200);
  const v = { off: nums(b.off), sold: nums(b.sold) };
  await DB.prepare('INSERT INTO cafe_settings ("名稱", "內容") VALUES (\'蛋糕供應\', ?) ON CONFLICT("名稱") DO UPDATE SET "內容" = excluded."內容"').bind(JSON.stringify(v)).run();
  return json({ ok: true, today: await getToday(DB) });
}

function cleanItem(b) {
  const it = b.item || {};
  const cat = CATS.includes(it.cat) ? it.cat : null;
  const where = WHERES.includes(it.where) ? it.where : null;
  const name = text(it.name, 40);
  if (!cat || !where || !name) throw new Error('bad');
  const price = it.price === '' || it.price == null ? null : Math.round(Number(it.price));
  if (price != null && !(price >= 0 && price <= 100000)) throw new Error('bad');
  const sizes = (Array.isArray(it.sizes) ? it.sizes : []).slice(0, 8).map(s => ({ n: text(s.n, 12), p: Math.round(Number(s.p)), ...(Array.isArray(s.f) && s.f.length ? { f: s.f.map(x => text(x, 8)).filter(Boolean).slice(0, 4) } : {}) }))
    .filter(s => s.n && s.p >= 0);
  const opts = (Array.isArray(it.opts) ? it.opts : []).slice(0, 6).map(o => ({ n: text(o.n, 10), c: (Array.isArray(o.c) ? o.c : []).map(x => text(x, 10)).filter(Boolean).slice(0, 8) }))
    .filter(o => o.n && o.c.length);
  return {
    '分類': cat, '販售': where, '名稱': name, '英文': text(it.en, 80), '價格': sizes.length ? Math.min(...sizes.map(s => s.p)) : price,
    '標記': (Array.isArray(it.tags) ? it.tags : []).map(x => text(x, 8)).filter(Boolean).slice(0, 6).join(','),
    '說明': text(it.desc, 120), '照片': text(it.photo, 200), '規格': JSON.stringify(sizes), '選項': JSON.stringify(opts),
    '上架': it.on ? 1 : 0,
  };
}

async function saveItem(DB, b) {
  let v;
  try { v = cleanItem(b); } catch (_) { return fail('名稱、分類、價格要填對'); }
  if (v['上架'] && v['價格'] == null) return fail('還沒填價格，不能上架');
  v['更新時間'] = tw();
  const id = Number(b.item?.id);
  if (id) {
    const cols = Object.keys(v);
    await DB.prepare(`UPDATE cafe_items SET ${cols.map(c => `"${c}" = ?`).join(',')} WHERE id = ?`).bind(...cols.map(c => v[c]), id).run();
  } else {
    const m = await DB.prepare('SELECT MAX("排序") AS s FROM cafe_items').first();
    v['排序'] = (m.s || 0) + 10;
    const cols = Object.keys(v);
    await DB.prepare(`INSERT INTO cafe_items (${cols.map(c => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...cols.map(c => v[c])).run();
  }
  return await admin(DB);
}

async function removeItem(DB, b) {
  await DB.prepare('DELETE FROM cafe_items WHERE id = ?').bind(Number(b.id)).run();
  return await admin(DB);
}

async function saveSort(DB, b) {
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 300);
  if (ids.length) await DB.batch(ids.map((id, i) => DB.prepare('UPDATE cafe_items SET "排序" = ? WHERE id = ?').bind((i + 1) * 10, id)));
  return json({ ok: true });
}

// 後台在瀏覽器先縮成 800px 的 webp/jpeg 再傳,這裡只擋太大的
async function savePhoto(DB, b) {
  const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ''));
  if (!m) return fail('照片格式不對');
  if (m[2].length > 600000) return fail('照片太大了(請小於 450KB)');
  const now = tw();
  const r = await DB.prepare('INSERT INTO cafe_photos ("類型", "資料", "建立時間") VALUES (?, ?, ?)').bind(m[1], m[2], now).run();
  return json({ ok: true, photo: `p:${r.meta.last_row_id}` });
}
