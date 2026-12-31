/**
 * 泥研製所 出貨小幫手 — Cloudflare Pages Function
 * 路由：POST /api （前端 getGsUrl() 回傳 '/api'）
 *
 * 分工：
 *   1. 「包貨字卡」同步（Line禮物 / 離島•郵局 的平台件數）→ 這裡直接寫 D1 niyan-db，
 *      不再繞 Apps Script 的 UrlFetchApp，省掉一趟跨專案往返。
 *   2. 「問題訂單」→ 也直接讀寫 D1（shipping_problems），2026-09-17 起不再用試算表。
 *   3. 「包裹退貨」→ 也直接讀寫 D1（shipping_returns），2026-09-23 起不再用試算表。
 *   4. 「寫廠商試算表」（雷雕/黑熊/永生花/注意品項/盆景公仔組/離島包裹）
 *      → 原封不動轉送給現有的 Apps Script，同事看的那幾張表完全不受影響。
 *
 * D1 綁定名稱：DB（wrangler.toml 的 [[d1_databases]]，Pages Git 部署會自動綁）
 * Apps Script 網址：可用 Cloudflare Pages 環境變數 GS_URL 覆寫，沒設就用下面的預設值
 *   （Apps Script 重新部署拿到新的 /exec 網址時，改環境變數即可，不用動程式碼）
 */

const DEFAULT_GS_URL = 'https://script.google.com/macros/s/AKfycbzPB6LIU4BLk-c_B4eVEILuIYpFD_5jWPDUv34CBO3k3E8y_zYwsELHHL7797dWXkfs/exec';

// 出貨小幫手上傳後要填進包貨系統的兩張平台字卡
const LINE_REGULAR_PLATFORM = 'Line禮物';
const LINE_REGULAR_LOGI = '黑貓';
const OFFSHORE_PLATFORM = '離島•郵局';
const OFFSHORE_LOGI = '郵局';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function onRequestOptions() {
  return new Response(null, { headers: CORS });
}

export async function onRequestGet() {
  return json({ ok: true, message: '出貨小幫手接收端運作中(Cloudflare Pages)' });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  let body = {};
  try { body = JSON.parse(await request.text()); } catch (_) {}
  const action = body.action || 'append';

  try {
    switch (action) {
      // 一般訂單筆數 → 包貨系統「Line禮物(黑貓)」字卡：純 D1，不碰試算表
      case 'uploadLineRegular': return await handleUploadLineRegular(env, body);
      // 離島 2026-10-22 起不寫試算表了,改用這支直接填包貨「離島•郵局」字卡(只收訂單編號/品項/件數)
      case 'syncOffshore':      return await handleSyncOffshore(env, body);
      // 把今天的字卡歸零 + 清掉去重登記,讓同一份訂單表可以整批重算一次
      case 'resetTodayCards':   return await handleResetTodayCards(env, body);
      // 分類訂單 → 廠商試算表（Apps Script），離島那批順便填包貨「離島•郵局(郵局)」字卡
      case 'append':            return await handleAppend(env, body);
      // 這幾張單是不是已經在廠商試算表上了(黑熊防重複):載入訂單表時前端先問一次
      case 'checkVendorSent':   return await handleCheckVendorSent(env, body);
      // 只補「離島•郵局」字卡，完全不碰試算表：
      // 試算表已經寫好、但字卡沒進去時用這個重送，不會在試算表留下重複列。
      // body.rows = [{orderId, qty}]，body.items = [{訂單編號,品項,件數}]（可省略）
      case 'syncOffshoreCard':  return json({ ok: true, ...(await syncOffshoreToCard(env, body.rows || [], body.items)) });
      // 問題訂單：純 D1，不碰試算表
      case 'addProblem':        return await handleAddProblem(env, body);
      case 'getProblems':       return await handleGetProblems(env);
      case 'removeProblem':     return await handleRemoveProblem(env, body);
      // 包裹退貨：純 D1，不碰試算表
      case 'addReturn':         return await handleAddReturn(env, body);
      case 'getReturns':        return await handleGetReturns(env);
      case 'removeReturn':      return await handleRemoveReturn(env, body);
      // 雷雕訂單：純 D1，給雷雕網站(niyan-laser-pages)直接讀，2026-10-21 起不再寫雷雕試算表
      case 'addLaserOrders':    return await handleAddLaserOrders(env, body);
      case 'getLaserOrders':    return await handleGetLaserOrders(env);
      case 'updateLaserOrder':  return await handleUpdateLaserOrder(env, body);   // 雷雕網站的訂單列表改品項/刻印文字
      case 'deleteLaserOrder':  return await handleDeleteLaserOrder(env, body);   // 雷雕網站的訂單列表刪一筆
      // 星座貓X蛋糕(起士公爵出貨)：純 D1，出貨小幫手的統計字卡點開來看，2026-10-30 起
      case 'addCakeOrders':     return await handleAddCakeOrders(env, body);
      case 'getCakeOrders':     return await handleGetCakeOrders(env);
      case 'deleteCakeOrders':  return await handleDeleteCakeOrders(env, body);   // 字卡視窗勾選刪除
      case 'setCakeTracking':   return await handleSetCakeTracking(env, body);    // LINE 回填時記物流單號
      // 起士試算表貼上前的第二道檢查:D1 記錄哪些蛋糕單已經複製過(2026-12-02,絕對不能重複出單)
      case 'checkCakeCopied':   return await handleCheckCakeCopied(env, body);
      case 'markCakeCopied':    return await handleMarkCakeCopied(env, body);
      // 小遊戲留的 Email(game 資料庫 game_leads)：要密碼 LEADS_KEY，只讀不寫
      case 'getGameLeads':      return await handleGetGameLeads(env, body);
      // 2027 新年活動(game 資料庫)：喵神籤查詢／印卡、數羊每日排行。同一把 LEADS_KEY
      case 'getFortunes':       return await handleGetFortunes(env, body);
      case 'markFortunePrinted': return await handleMarkFortunePrinted(env, body);
      case 'getSheepDay':       return await handleGetSheepDay(env, body);
      case 'getLaserParams':    return await handleGetLaserParams(env);           // 雷雕網站的功率/速度參考表
      case 'saveLaserParams':   return await handleSaveLaserParams(env, body);
      // 其餘（分類訂單 → 廠商試算表）原樣轉送
      default:                  return json(await callGas(env, body));
    }
  } catch (err) {
    return json({ ok: false, error: err.message || String(err) });
  }
}

/* ---------- 工具 ---------- */
function json(o) {
  return new Response(JSON.stringify(o), {
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}
function tw(len) {                       // 台灣時間
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, len).replace('T', ' ');
}
const now = () => tw(19);                // yyyy-MM-dd HH:mm:ss
const todayTw = () => tw(10);            // yyyy-MM-dd
let _seq = 0;
function newId(prefix) {
  return prefix + Date.now() + ((_seq++ % 1000) * 1000 + Math.floor(Math.random() * 1000));
}
function requireDb(env) {
  if (!env || !env.DB) throw new Error('D1 尚未綁定(DB)');
  return env.DB;
}
function jparse(v) {
  if (typeof v === 'string' && v) { try { return JSON.parse(v); } catch (_) { return []; } }
  return Array.isArray(v) ? v : [];
}

/* ---------- 已同步列的去重表 ----------
 * 一張表管所有「已經算進包貨字卡」的列：日期 + 平台 + 這一列的唯一鍵。
 * 鍵值：離島用「訂單編號」（一張單就是一件）；Line禮物用「商品訂單編號」
 * （同一張訂單可能有好幾個品項列，每列各算一筆，跟字卡的筆數定義一致）。
 * 沒有它的話，重新下載出貨表補幾張新單再按一次上傳，整批都會被重複累加。
 * 用 CREATE TABLE IF NOT EXISTS 就地建表，不必另外跑 migration。
 */
let _tablesReady = false;
async function ensureSyncTables(DB) {
  if (_tablesReady) return;
  await DB.prepare(
    'CREATE TABLE IF NOT EXISTS shipping_card_synced (' +
    '"日期" TEXT NOT NULL, "平台" TEXT NOT NULL, "鍵值" TEXT NOT NULL, ' +
    '"數量" INTEGER NOT NULL DEFAULT 1, "建立時間" TEXT, ' +
    'PRIMARY KEY ("日期","平台","鍵值"))'
  ).run();
  _tablesReady = true;
}

// rows: [{ key, qty, item }] → 回報哪幾列是今天第一次出現（真的要加進字卡的）
async function claimFreshRows(DB, date, platform, rows) {
  await ensureSyncTables(DB);
  const fresh = [];
  let duplicated = 0;
  for (const r of rows) {
    if (!r.key) { fresh.push(r); continue; }     // 沒有唯一鍵就無從去重，照算
    // 離島 2026-09-23 當天是寫在舊的 shipping_offshore_synced，沿用著不搬家，
    // 只在這裡多查一次，免得當天那幾張單被重複加一次
    if (platform === OFFSHORE_PLATFORM) {
      const legacy = await DB.prepare(
        'SELECT 1 FROM shipping_offshore_synced WHERE "日期"=? AND "訂單編號"=?'
      ).bind(date, r.key).first().catch(() => null);
      if (legacy) { duplicated++; continue; }
    }
    const res = await DB.prepare(
      'INSERT OR IGNORE INTO shipping_card_synced ("日期","平台","鍵值","數量","建立時間") VALUES (?,?,?,?,?)'
    ).bind(date, platform, r.key, r.qty || 1, now()).run();
    if (res.meta && res.meta.changes) fresh.push(r); else duplicated++;
  }
  return { fresh, duplicated };
}

// 卡片被刪掉(或今天根本還沒有)→ 之前記的「已同步」就過期了,整組清掉重來。
// 2026-09-23 踩到:包貨那邊把當天的卡片刪掉重傳是日常操作,但去重紀錄還在,
// 56 筆全被當成重複,卡片再也加不回來,看起來就像「完全不會上傳了」。
// 去重的目的只是「同一張卡不要被同一批訂單灌兩次」,卡片不在了就沒有東西要保護。
async function resetClaimsIfCardMissing(DB, date, platform) {
  const row = await getCardRow(DB, date, platform);
  if (row) return false;
  await ensureSyncTables(DB);
  await DB.prepare('DELETE FROM shipping_card_synced WHERE "日期"=? AND "平台"=?')
    .bind(date, platform).run();
  if (platform === OFFSHORE_PLATFORM) {
    // 舊表(2026-09-23 當天的離島紀錄還在裡面)也要一起清,不然離島一樣加不回來
    await DB.prepare('DELETE FROM shipping_offshore_synced WHERE "日期"=?')
      .bind(date).run().catch(() => {});
  }
  return true;
}

async function countClaims(DB, date, platform) {
  await ensureSyncTables(DB);
  const r = await DB.prepare(
    'SELECT COUNT(*) AS n FROM shipping_card_synced WHERE "日期"=? AND "平台"=?'
  ).bind(date, platform).first();
  return (r && r.n) || 0;
}

async function getCardRow(DB, date, platform) {
  return await DB.prepare(
    'SELECT * FROM platform_orders WHERE "日期"=? AND "平台"=? LIMIT 1'
  ).bind(date, platform).first();
}

// [{item:{品項,數量}}] → [{品項,件數}]，同品項加總
function tallyItems(rows) {
  const merged = new Map();
  rows.forEach(r => {
    const it = r.item || {};
    const k = String(it['品項'] || '').trim();
    if (!k) return;
    merged.set(k, (merged.get(k) || 0) + (Number(it['數量']) || Number(r.qty) || 1));
  });
  return [...merged].map(([品項, 件數]) => ({ 品項, 件數 }));
}

/* ---------- 轉送 Apps Script（只負責寫 Google 試算表）---------- */
// Apps Script 的 /exec POST 會先回 302，轉到 script.googleusercontent.com 的一次性網址
// 才拿得到內容。2026-09-23 實測：同一個網址連打三次，一次 200、兩次那段轉址 404。
// 重點是 404 發生在「腳本已經跑完、列已經寫進試算表」之後 —— 所以不能無腦重試，
// 會把同一批訂單寫兩次。規則：
//   1. 還沒轉址就失敗(res.url 還在 script.google.com) → 腳本沒跑到，重試絕對安全
//   2. 已經轉址才失敗 → 只有 Apps Script 部署成 v7 以上(支援 requestId 去重)才敢重試
// v7 的 doGet 訊息裡有 requestId 這個字，拿它當特徵，探一次就記在 isolate 裡。
let _gasIdempotent = null;
async function gasSupportsRequestId(env) {
  if (_gasIdempotent !== null) return _gasIdempotent;
  try {
    const res = await fetch((env && env.GS_URL) || DEFAULT_GS_URL, { method: 'GET' });
    _gasIdempotent = /requestId/.test(await res.text());
  } catch (_) {
    _gasIdempotent = false;
  }
  return _gasIdempotent;
}

async function callGas(env, body) {
  const url = (env && env.GS_URL) || DEFAULT_GS_URL;
  // 重試時沿用同一個 requestId，v7 才認得出「這批我跑過了」，直接回上次的結果不重寫
  const payload = JSON.stringify({ ...body, requestId: body.requestId || newId('R') });
  const canRetryAfterRun = await gasSupportsRequestId(env);
  let last = null;

  for (let i = 1; i <= 3; i++) {
    let res, text;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: payload,
      });
      text = await res.text();
    } catch (err) {
      // 連不上：腳本一定沒跑到，直接重試
      last = { ok: false, error: `連不到 Apps Script：${err.message || String(err)}（試了 ${i} 次）` };
      continue;
    }

    try {
      const out = JSON.parse(text);
      // Google 的轉址偶爾會彈回 /exec 本身,於是跑的是 doGet,回來的是「運作中」那句版本訊息。
      // 它一樣是 ok:true 的 JSON,前端會當成上傳成功 —— 但根本沒寫任何東西。
      // 2026-09-23 實測 4 次就中 1 次。認出來當作這次失敗,能重試就重試。
      const isDoGet = out && typeof out.message === 'string' && out.message.indexOf('運作中') >= 0;
      if (!isDoGet) return out;
      last = { ok: false, error: `Apps Script 轉址彈回首頁沒真的執行(試了 ${i} 次)` };
      if (!canRetryAfterRun) break;
      continue;
    } catch (_) {
      // Apps Script 掛掉/沒授權/轉址 404 時會回 HTML，直接 JSON.parse 會炸在 "Unexpected token '<'"
      const redirected = /googleusercontent\.com/.test(res.url || '');
      last = {
        ok: false,
        error: `Apps Script 回傳非 JSON（HTTP ${res.status}，試了 ${i} 次）` +
               (redirected && !canRetryAfterRun
                 ? '。腳本可能已經寫進試算表了，請先確認試算表再決定要不要重送'
                 : '，請確認網址與部署權限'),
      };
      if (redirected && !canRetryAfterRun) break;   // 已經寫進去了又不能去重，不敢再送
    }
  }
  return last;
}

/* ---------- 分類訂單：寫試算表 + 離島字卡 ---------- */
// 這裡是兩件互相獨立的事：
//   1. 把分類訂單轉送給 Apps Script 寫 Google 試算表（同事看的那幾張表）
//   2. 把離島那批的件數填進包貨系統的「離島•郵局」平台字卡（D1）
// 以前第 2 件事綁在第 1 件成功之後才做，結果只要試算表那邊出一點狀況
// （權限、配額、被搬動的工作表…），Apps Script 回 results["離島•郵局"].ok=false，
// 包貨的離島字卡就整天空白沒人知道 —— 但那批貨明明已經出了。
// 現在改成兩邊各做各的，試算表失敗不影響字卡，前端會分開回報兩個結果。
/* ---------- 廠商試算表防重複(黑熊,使用者 2026-11-17) ----------
 * 同事把同一張黑熊單上傳兩次 → 試算表多一列 → 廠商出兩次貨。
 * 以「廠商實際在看的那張試算表」為準:訂單編號已經在上面就不再寫。
 * 好處是以前上傳過的都算數,真的要重送時把試算表那列刪掉就可以。
 * 只讀「日期 / 訂單編號」兩欄,不碰姓名地址電話。
 * 讀不到(試算表權限被改、Google 掛掉)就照舊上傳,但回報 error 讓前端提醒「這次沒檢查」
 * —— 寧可提醒人工對,也不要讓廠商整天沒收到單。
 */
const VENDOR_DEDUP_SHEETS = {
  '黑熊': { id: '1SVuzdacjbJrX82pIRkkdB7B1kD3pF9nggkynzxzUTII', sheet: '黑熊', dateCol: 'A', idCol: 'F' },
};

// gviz 回來的 CSV 一行 → 欄位陣列(欄位都有雙引號包著)
function parseCsvLine(line) {
  const cells = [];
  line.replace(/"((?:[^"]|"")*)"|([^,]+)/g, (_, q, bare) => {
    cells.push((q !== undefined ? q.replace(/""/g, '"') : bare).trim());
    return '';
  });
  return cells;
}

// 回傳 Map<訂單編號, 第一次上傳的日期>
async function fetchVendorSheetIds(category) {
  const cfg = VENDOR_DEDUP_SHEETS[category];
  if (!cfg) throw new Error(`未設定防重複的分類: ${category}`);
  const url = `https://docs.google.com/spreadsheets/d/${cfg.id}/gviz/tq?tqx=out:csv` +
    `&sheet=${encodeURIComponent(cfg.sheet)}&headers=1` +
    `&tq=${encodeURIComponent(`select ${cfg.dateCol},${cfg.idCol}`)}&_=${Date.now()}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`讀不到${category}試算表(HTTP ${res.status})`);
  const lines = (await res.text()).split(/\r?\n/).filter(Boolean).map(parseCsvLine);
  // 欄位被搬動的話這欄就不是訂單編號了:寧可說檢查不了,也不要假裝沒有重複
  // (試算表變成不公開時 Google 回的是登入頁 HTML,也會在這裡被擋下來)
  if (!lines.length || lines[0][1] !== '訂單編號') throw new Error(`讀不到${category}試算表的「訂單編號」欄`);
  const map = new Map();
  for (const [date, id] of lines.slice(1)) {
    if (id && !map.has(id)) map.set(id, date || '');
  }
  return map;
}

// body: { category: '黑熊', orderIds: [...] } → { ok, sent: { 訂單編號: 日期 } }
async function handleCheckVendorSent(env, body) {
  const category = String(body.category || '');
  const ids = (Array.isArray(body.orderIds) ? body.orderIds : []).map(x => String(x || '').trim()).filter(Boolean);
  const onSheet = await fetchVendorSheetIds(category);
  const sent = {};
  ids.forEach(id => { if (onSheet.has(id)) sent[id] = onSheet.get(id); });
  return json({ ok: true, sent });
}

// 把已經在廠商試算表上的訂單從 targets 拿掉。回傳 { targets, dedup }
// dedup[分類] = { skipped: [{orderId, date}] },讀不到試算表時多一個 error(這類沒檢查,照舊全送)
async function dropVendorDuplicates(allTargets) {
  const targets = { ...allTargets };
  const dedup = {};
  for (const category of Object.keys(VENDOR_DEDUP_SHEETS)) {
    const rows = targets[category];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    let onSheet;
    try {
      onSheet = await fetchVendorSheetIds(category);
    } catch (err) {
      dedup[category] = { skipped: [], error: err.message || String(err) };
      continue;
    }
    const skipped = new Map();
    const keep = rows.filter(r => {
      const id = String((r && r.orderId) || '').trim();
      if (!id || !onSheet.has(id)) return true;
      skipped.set(id, onSheet.get(id));
      return false;
    });
    dedup[category] = { skipped: [...skipped].map(([orderId, date]) => ({ orderId, date })) };
    if (keep.length) targets[category] = keep; else delete targets[category];
  }
  return { targets, dedup };
}

async function handleAppend(env, body) {
  const offshoreRows = (body.targets || {})[OFFSHORE_PLATFORM];
  const { targets, dedup } = await dropVendorDuplicates(body.targets || {});
  const hasRows = Object.values(targets).some(rows => Array.isArray(rows) && rows.length > 0);
  // Apps Script 連不上/逾時會 throw,不能讓它把下面的字卡同步一起拖下水
  let gas;
  if (!hasRows) {
    // 全部都是重複的:沒有東西要寫,就不用呼叫 Apps Script 了
    gas = { ok: true, totalWritten: 0, results: {} };
  } else {
    try {
      gas = await callGas(env, { ...body, targets });
    } catch (err) {
      gas = { ok: false, error: `試算表轉送失敗:${err.message || String(err)}` };
    }
  }

  let packingSync = null;
  if (Array.isArray(offshoreRows) && offshoreRows.length > 0) {
    // 舊版 Apps Script（v5）自己也會同步（回傳帶 packingSync），它成功時就不要重複加
    const gasResult = (gas && gas.results || {})[OFFSHORE_PLATFORM];
    const gasSyncedOk = !!(gasResult && gasResult.packingSync && gasResult.packingSync.ok);
    if (!gasSyncedOk) {
      try {
        packingSync = { ok: true, ...(await syncOffshoreToCard(env, offshoreRows, body.offshoreItems)) };
      } catch (err) {
        packingSync = { ok: false, error: err.message || String(err) };
      }
    }
  }

  const out = (gas && typeof gas === 'object') ? gas : { ok: false, error: '未知錯誤' };
  if (packingSync) {
    // 試算表整包失敗時 results 可能根本沒有這個分類，還是要讓前端看得到字卡的結果
    out.results = out.results || {};
    out.results[OFFSHORE_PLATFORM] = { ...(out.results[OFFSHORE_PLATFORM] || {}), packingSync };
    out.packingSync = packingSync;
  }
  if (Object.keys(dedup).length) out.dedup = dedup;
  return json(out);
}

// 離島件數 → 包貨「離島•郵局」字卡。
// 同一天同一張訂單只算一次：重新下載出貨表、補上幾張新單後再按一次一鍵上傳是日常操作，
// 舊的寫法是整批累加，按第二次就會變成雙倍（3 件按兩次 = 6 件）。所以先把訂單編號寫進
// shipping_offshore_synced，只有真的第一次出現的那幾張才加進字卡。
async function syncOffshoreToCard(env, rows, items) {
  const DB = requireDb(env);
  const date = todayTw();
  const byOrder = new Map();
  (Array.isArray(items) ? items : []).forEach(it => {
    const id = String(it['訂單編號'] || '').trim();
    if (id) byOrder.set(id, it);
  });

  await resetClaimsIfCardMissing(DB, date, OFFSHORE_PLATFORM);
  const claimed = await claimFreshRows(DB, date, OFFSHORE_PLATFORM, rows.map(r => {
    const key = String(r.orderId || '').trim();
    return { key, qty: parseInt(r.qty, 10) || 1, item: byOrder.get(key) };
  }));
  const fresh = claimed.fresh;
  const skipped = claimed.duplicated;

  // 離島一張單就是一件,件數照數量加總
  const qty = fresh.reduce((s, r) => s + r.qty, 0);
  if (qty <= 0) {
    const row = await getCardRow(DB, date, OFFSHORE_PLATFORM);
    return { skipped: true, duplicated: skipped, updated: false, total: (row && row['總件數']) || 0 };
  }

  // 明細只算這次真的加進去的那幾張單,跟件數用同一批,重複上傳不會只長明細不長件數
  const picking = tallyItems(fresh);

  const r = await upsertPlatform(DB, {
    日期: date, 平台: OFFSHORE_PLATFORM, 物流: OFFSHORE_LOGI, 件數: qty,
    撿貨明細: picking.length ? picking : null,
  });

  // 寫完立刻讀回來,並回報這個資料庫的指紋(總列數)。
  // 2026-09-23 遇到「回報寫入成功、但包貨系統跟 D1 查詢都看不到那一列」的狀況,
  // 這段是用來分辨:到底是根本沒寫進去、還是寫進了另一個 D1。
  let verify = null;
  try {
    const back = await getCardRow(DB, date, OFFSHORE_PLATFORM);
    const fp = await DB.prepare(
      'SELECT (SELECT COUNT(*) FROM platform_orders) AS pf, (SELECT COUNT(*) FROM shipping_card_synced) AS dedup'
    ).first();
    verify = {
      found: !!back,
      qty: back ? back['總件數'] : 0,
      id: back ? back.id : null,
      pf: fp ? fp.pf : null,
      dedup: fp ? fp.dedup : null,
    };
  } catch (err) {
    verify = { error: err.message || String(err) };
  }

  return { ...r, added: qty, duplicated: skipped, verify };
}

/* ---------- 重算今天的字卡 ---------- */
// 逐列去重是為了「同一批訂單不要被灌兩次」(2026-09-23 踩過:同事一天上傳兩次,
// 早上那批被重算,卡片變兩倍)。但測試完、或數字改錯要整批重來時,去重會擋住 ——
// 這支就是給那種時候用的:字卡的件數/明細歸零、今天的去重登記清掉,
// 然後再按一次上傳,整份訂單表會重新算一次。備註和完成狀態不動。
const RESET_PLATFORMS = [LINE_REGULAR_PLATFORM, OFFSHORE_PLATFORM];

async function handleResetTodayCards(env, body) {
  const DB = requireDb(env);
  const date = String(body.date || todayTw()).trim();
  await ensureSyncTables(DB);
  await ensureNoticeColumn(DB);
  const result = {};
  for (const platform of RESET_PLATFORMS) {
    const row = await getCardRow(DB, date, platform);
    if (row) {
      await DB.prepare(
        'UPDATE platform_orders SET "明細"=?,"總件數"=0,"撿貨明細"=NULL,"注意明細"=NULL,"更新時間"=? WHERE id=?'
      ).bind('[]', now(), row.id).run();
    }
    const del = await DB.prepare(
      'DELETE FROM shipping_card_synced WHERE "日期"=? AND "平台"=?'
    ).bind(date, platform).run();
    if (platform === OFFSHORE_PLATFORM) {
      await DB.prepare('DELETE FROM shipping_offshore_synced WHERE "日期"=?').bind(date).run().catch(() => {});
    }
    result[platform] = { 歸零: !!row, 清掉登記: (del.meta && del.meta.changes) || 0 };
  }
  await bumpPackingVersion(DB);
  return json({ ok: true, date, result });
}

/* ---------- 離島 → 包貨「離島•郵局」字卡(不經試算表) ---------- */
// 2026-10-22:離島訂單不再寫 Google 試算表,前端只送「訂單編號 / 品項 / 件數」過來,
// 姓名地址電話完全不出瀏覽器(郵局貼紙還是在前端自己做)。去重邏輯跟原本走 append 時一樣。
async function handleSyncOffshore(env, body) {
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return json({ ok: true, skipped: true, total: 0 });
  const rows = items.map(it => ({
    orderId: String(it['訂單編號'] || '').trim(),
    qty: Number(it['件數']) || 1,
  })).filter(r => r.orderId);
  if (!rows.length) return json({ ok: true, skipped: true, total: 0 });
  const r = await syncOffshoreToCard(env, rows, items);
  return json({ ok: true, ...r });
}

/* ---------- 一般訂單筆數 → 包貨「Line禮物」字卡 ---------- */
async function handleUploadLineRegular(env, body) {
  const date = String(body.date || '').trim();
  const count = parseInt(body.count, 10) || 0;
  if (!date) return json({ ok: false, error: '缺少日期' });

  const items = Array.isArray(body.items) ? body.items : null;

  // 舊版前端沒送逐列明細 → 維持原本「整批累加」的行為
  if (!items || items.length === 0) {
    if (count <= 0) return json({ ok: true, updated: false, total: 0, skipped: true });
    const r = await upsertPlatform(requireDb(env), {
      日期: date, 平台: LINE_REGULAR_PLATFORM, 物流: LINE_REGULAR_LOGI, 件數: count,
      撿貨明細: Array.isArray(body.picking) ? body.picking : null,
    });
    return json({ ok: true, updated: !!r.updated, total: r.total || 0 });
  }

  // 逐列去重:鍵值用「商品訂單編號」,同一天同一列只算一次,
  // 所以補了幾張新單之後再按一次上傳,字卡只會多那幾筆,不會整批變兩倍
  const DB = requireDb(env);
  await resetClaimsIfCardMissing(DB, date, LINE_REGULAR_PLATFORM);
  const hadClaims = (await countClaims(DB, date, LINE_REGULAR_PLATFORM)) > 0;
  const { fresh, duplicated } = await claimFreshRows(DB, date, LINE_REGULAR_PLATFORM, items.map(it => ({
    key: String(it['鍵值'] || '').trim(),
    qty: Number(it['數量']) || 1,
    item: it,
  })));

  // 字卡的件數一向是「筆數」(一列算一筆),撿貨明細才是照數量加總
  const qty = fresh.length;
  const existing = await getCardRow(DB, date, LINE_REGULAR_PLATFORM);

  // 轉換期:去重上線前這張卡就已經有數字了(同一份出貨表算出來的),
  // 第一次逐列上傳不累加,直接用這次算出來的覆蓋,不然會變兩倍
  const mode = (!hadClaims && existing) ? 'set' : 'add';

  if (qty <= 0) {
    return json({
      ok: true, updated: false, skipped: true, duplicated,
      total: (existing && existing['總件數']) || 0,
    });
  }

  const r = await upsertPlatform(DB, {
    日期: date, 平台: LINE_REGULAR_PLATFORM, 物流: LINE_REGULAR_LOGI, 件數: qty,
    撿貨明細: tallyItems(fresh),
    注意明細: noticeRows(fresh),
  }, mode);

  return json({ ok: true, updated: !!r.updated, total: r.total || 0, added: qty, duplicated, mode });
}

// 注意品項:前端在逐列明細上標 注意=1,這裡挑出來存進字卡的「注意明細」欄。
// 只留訂單編號 / 品項 / 件數 —— 包貨那邊用橘色標出來,不需要也不該拿到個資。
function noticeRows(fresh) {
  const out = [];
  (fresh || []).forEach(f => {
    const it = f.item || {};
    if (!it['注意']) return;
    const sn = String(it['訂單編號'] || '').trim();
    if (!sn) return;
    out.push({ 訂單編號: sn, 品項: String(it['品項'] || '').trim(), 件數: Number(it['數量']) || 1 });
  });
  return out;
}

// platform_orders 的「注意明細」是 2026-10-22 才加的,舊資料庫沒有這一欄就補上。
// (跟 shipping_returns 的「重寄託運單號」同一個做法,不另外跑 migration)
let _noticeColReady = false;
async function ensureNoticeColumn(DB) {
  if (_noticeColReady) return;
  const cols = await DB.prepare('PRAGMA table_info(platform_orders)').all();
  if (!(cols.results || []).some(c => c.name === '注意明細')) {
    await DB.prepare('ALTER TABLE platform_orders ADD COLUMN "注意明細" TEXT').run();
  }
  _noticeColReady = true;
}

/* ---------- 問題訂單（D1 shipping_problems）---------- */
// 同一張訂單只會有一筆問題紀錄：訂單編號已存在就更新，不新增重複列
// （沿用舊試算表版 handleAddProblem 的行為，前端流程不用改）
async function handleAddProblem(env, body) {
  const p = body.problem || {};
  const orderId = String(p.orderId || '').trim();
  const type = String(p.type || p.action || '').trim() || '其他';
  const note = String(p.note || '').trim();
  if (!orderId) return json({ ok: false, error: '缺少訂單編號' });

  const DB = requireDb(env);
  const stamp = tw(16).replace(/-/g, '/');   // yyyy/MM/dd HH:mm，跟舊試算表同格式
  const existing = await DB.prepare('SELECT id FROM shipping_problems WHERE "訂單編號"=? LIMIT 1')
    .bind(orderId).first();

  if (existing) {
    await DB.prepare('UPDATE shipping_problems SET "問題類別"=?,"備註"=?,"建立時間"=? WHERE id=?')
      .bind(type, note, stamp, existing.id).run();
    return json({ ok: true, updated: true, id: existing.id });
  }

  const r = await DB.prepare(
    'INSERT INTO shipping_problems ("訂單編號","問題類別","備註","建立時間") VALUES (?,?,?,?)'
  ).bind(orderId, type, note, stamp).run();
  return json({ ok: true, updated: false, id: (r.meta && r.meta.last_row_id) || null });
}

async function handleGetProblems(env) {
  const DB = requireDb(env);
  const rs = await DB.prepare(
    'SELECT id,"訂單編號","問題類別","備註","建立時間" FROM shipping_problems ORDER BY id'
  ).all();
  const problems = (rs.results || []).map(r => ({
    id: r.id,
    orderId: String(r['訂單編號'] || ''),
    type: String(r['問題類別'] || ''),
    note: String(r['備註'] || ''),
    createdAt: String(r['建立時間'] || ''),
  }));
  return json({ ok: true, problems });
}

// id 與訂單編號雙重確認後才刪，避免清單過期時刪錯一筆
async function handleRemoveProblem(env, body) {
  const DB = requireDb(env);
  const id = parseInt(body.id, 10);
  const orderId = String(body.orderId || '').trim();

  if (Number.isFinite(id) && id > 0) {
    const row = await DB.prepare('SELECT "訂單編號" FROM shipping_problems WHERE id=?').bind(id).first();
    if (row && (!orderId || String(row['訂單編號']) === orderId)) {
      await DB.prepare('DELETE FROM shipping_problems WHERE id=?').bind(id).run();
      return json({ ok: true, deletedId: id });
    }
  }
  if (orderId) {
    const row = await DB.prepare('SELECT id FROM shipping_problems WHERE "訂單編號"=? LIMIT 1')
      .bind(orderId).first();
    if (row) {
      await DB.prepare('DELETE FROM shipping_problems WHERE id=?').bind(row.id).run();
      return json({ ok: true, deletedId: row.id });
    }
  }
  return json({ ok: false, error: '找不到對應的問題訂單' });
}

/* ---------- 包裹退貨（D1 shipping_returns）---------- */
// 2026-09-23 從 Google 試算表搬過來。舊試算表是「同一張工作表橫向並排三個平台區塊」，
// 刪一筆要把底下整塊往上搬（不能 deleteRow，會錯開旁邊平台），列號還會跟著變動。
// 搬到 D1 之後一筆就是一列，平台只是一個欄位，那些位移邏輯全部不需要了。
// 前端原本認的 rowIndex 改成 D1 的 id。
// 2026-10-16 起所有平台都能記退貨(舊的 line禮物/蝦皮/mo 值不變,mo 畫面上顯示成 MO+)
const RETURN_PLATFORMS = ['line禮物', '蝦皮', 'Pinkoi', '官網', '瑪黑', 'mo', '博客來', '酷澎'];
// 蝦皮、mo 沒有電聯欄位，那四欄留空即可（欄位本身共用一張表）
const RETURN_FIELDS = [
  ['date', '日期'],
  ['orderId', '訂單編號'],
  ['trackingNo', '託運單號'],
  ['reason', '原因'],
  ['result', '結果'],
  ['contact1', '第一次電聯'],
  ['contact2', '第二次電聯'],
  ['contact3', '第三次電聯'],
  ['contact4', '第四次電聯'],
  ['resendNo', '重寄託運單號'],   // 2026-10-16 加:退貨後重新寄出的那張託運單
];

let _returnsReady = false;
async function ensureReturnsTable(DB) {
  if (_returnsReady) return;
  await DB.prepare(
    'CREATE TABLE IF NOT EXISTS shipping_returns (' +
    'id INTEGER PRIMARY KEY AUTOINCREMENT, "平台" TEXT NOT NULL, "日期" TEXT, ' +
    '"訂單編號" TEXT, "託運單號" TEXT, "原因" TEXT, "結果" TEXT, ' +
    '"第一次電聯" TEXT, "第二次電聯" TEXT, "第三次電聯" TEXT, "第四次電聯" TEXT, ' +
    '"建立時間" TEXT, "重寄託運單號" TEXT)'
  ).run();
  // 同平台同訂單編號只會有一筆（重送是更新）。舊試算表的蝦皮/mo 有幾列沒填訂單編號，
  // 所以是「訂單編號不是空的才唯一」的部分索引，不然那幾列會互相擋住匯不進來。
  // 舊表沒有「重寄託運單號」這欄 → 補上(加欄位不會動到既有資料,舊的那幾筆就是空的)
  const cols = await DB.prepare('PRAGMA table_info(shipping_returns)').all();
  if (!(cols.results || []).some(c => c.name === '重寄託運單號')) {
    await DB.prepare('ALTER TABLE shipping_returns ADD COLUMN "重寄託運單號" TEXT').run();
  }

  // 線上的索引如果不是部分索引(例如匯入資料時建成一般的唯一索引),沒填訂單編號的退貨
  // 同平台只能存一筆 —— 2026-10-16 訂單編號改選填後第二筆就撞到。發現不對就重建成部分索引。
  // (現有資料一定符合比較嚴的舊索引,所以重建不會失敗)
  const idx = await DB.prepare(
    "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_shipping_returns_key'"
  ).first();
  if (idx && !/WHERE/i.test(idx.sql || '')) {
    await DB.prepare('DROP INDEX idx_shipping_returns_key').run();
  }
  await DB.prepare(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_shipping_returns_key ' +
    `ON shipping_returns("平台","訂單編號") WHERE "訂單編號" <> ''`
  ).run();
  _returnsReady = true;
}

function returnValues(record) {
  return RETURN_FIELDS.map(([k]) => String(record[k] ?? '').trim());
}

// 同平台同訂單編號已經有一筆就更新那筆，不新增重複列（沿用舊試算表版 handleAddReturn 的行為）。
// 前端在「編輯」時會把那一筆的 id 一起送回來，改訂單編號才不會變成多出一筆新的。
async function handleAddReturn(env, body) {
  const platform = String(body.platform || '').trim();
  if (!RETURN_PLATFORMS.includes(platform)) return json({ ok: false, error: '未知平台: ' + platform });

  const record = body.record || {};
  const orderId = String(record.orderId || '').trim();
  const trackingNo = String(record.trackingNo || '').trim();
  // 訂單編號、託運單號擇一就好(2026-10-16 起兩個都是選填),兩個都空才擋
  if (!orderId && !trackingNo) return json({ ok: false, error: '訂單編號或託運單號至少要填一個' });

  const DB = requireDb(env);
  await ensureReturnsTable(DB);

  const values = returnValues({ ...record, orderId, trackingNo });
  const setSql = RETURN_FIELDS.map(([, col]) => `"${col}"=?`).join(',');

  // 編輯時把訂單編號改成「另一筆已經在用的」→ 講清楚是哪一筆,不要丟資料庫的英文錯誤
  const editId = parseInt(body.id, 10);
  if (orderId) {
    const dup = await DB.prepare(
      'SELECT id,"日期" FROM shipping_returns WHERE "平台"=? AND "訂單編號"=? AND id<>? LIMIT 1'
    ).bind(platform, orderId, Number.isFinite(editId) ? editId : -1).first();
    if (dup && Number.isFinite(editId) && editId > 0) {
      return json({ ok: false, error: `這個訂單編號已經有一筆了(日期 ${dup['日期'] || '沒填'}),請直接編輯那一筆` });
    }
  }

  // 編輯既有那一筆
  if (Number.isFinite(editId) && editId > 0) {
    const row = await DB.prepare('SELECT id FROM shipping_returns WHERE id=? AND "平台"=?')
      .bind(editId, platform).first();
    if (row) {
      await DB.prepare(`UPDATE shipping_returns SET ${setSql} WHERE id=?`).bind(...values, editId).run();
      return json({ ok: true, updated: true, id: editId });
    }
  }

  // 有訂單編號就用訂單編號找舊的那筆;只有託運單號的,用託運單號找(而且那筆也沒有訂單編號)
  const existing = orderId
    ? await DB.prepare(
        'SELECT id FROM shipping_returns WHERE "平台"=? AND "訂單編號"=? LIMIT 1'
      ).bind(platform, orderId).first()
    : await DB.prepare(
        'SELECT id FROM shipping_returns WHERE "平台"=? AND "訂單編號"=\'\' AND "託運單號"=? LIMIT 1'
      ).bind(platform, trackingNo).first();
  if (existing) {
    await DB.prepare(`UPDATE shipping_returns SET ${setSql} WHERE id=?`).bind(...values, existing.id).run();
    return json({ ok: true, updated: true, id: existing.id });
  }

  const cols = RETURN_FIELDS.map(([, col]) => `"${col}"`).join(',');
  const marks = RETURN_FIELDS.map(() => '?').join(',');
  const r = await DB.prepare(
    `INSERT INTO shipping_returns ("平台",${cols},"建立時間") VALUES (?,${marks},?)`
  ).bind(platform, ...values, now()).run();
  return json({ ok: true, updated: false, id: (r.meta && r.meta.last_row_id) || null });
}

async function handleGetReturns(env) {
  const DB = requireDb(env);
  await ensureReturnsTable(DB);
  const cols = RETURN_FIELDS.map(([, col]) => `"${col}"`).join(',');
  const rs = await DB.prepare(`SELECT id,"平台",${cols} FROM shipping_returns ORDER BY id`).all();

  const returns = {};
  RETURN_PLATFORMS.forEach(p => { returns[p] = []; });
  (rs.results || []).forEach(row => {
    const platform = String(row['平台'] || '').trim();
    if (!returns[platform]) returns[platform] = [];
    const rec = { id: row.id };
    RETURN_FIELDS.forEach(([k, col]) => { rec[k] = String(row[col] || ''); });
    returns[platform].push(rec);
  });
  return json({ ok: true, returns });
}

// id 與訂單編號雙重確認後才刪，避免清單過期時刪錯一筆
// （舊試算表那幾列沒有訂單編號，所以訂單編號是空的就只認 id）
async function handleRemoveReturn(env, body) {
  const platform = String(body.platform || '').trim();
  const DB = requireDb(env);
  await ensureReturnsTable(DB);

  const id = parseInt(body.id, 10);
  const orderId = String(body.orderId || '').trim();

  if (Number.isFinite(id) && id > 0) {
    const row = await DB.prepare('SELECT "訂單編號","平台" FROM shipping_returns WHERE id=?').bind(id).first();
    const okPlatform = !platform || String(row && row['平台']) === platform;
    const okOrder = !orderId || String((row && row['訂單編號']) || '') === orderId;
    if (row && okPlatform && okOrder) {
      await DB.prepare('DELETE FROM shipping_returns WHERE id=?').bind(id).run();
      return json({ ok: true, deletedId: id });
    }
  }
  if (orderId && platform) {
    const row = await DB.prepare(
      'SELECT id FROM shipping_returns WHERE "平台"=? AND "訂單編號"=? LIMIT 1'
    ).bind(platform, orderId).first();
    if (row) {
      await DB.prepare('DELETE FROM shipping_returns WHERE id=?').bind(row.id).run();
      return json({ ok: true, deletedId: row.id });
    }
  }
  return json({ ok: false, error: '找不到對應的退貨紀錄' });
}

/* ---------- 包貨系統 platform_orders 的 upsert ----------
 * 跟 niyan_packing 的 functions/api.js upsertPlatform 同一套邏輯：
 * 同一天同平台已有紀錄就把件數「累加」進對應物流，沒有才新增一筆，
 * 不整筆覆蓋（包貨系統當天可能已經手動送出同平台的表單）。
 */
async function upsertPlatform(DB, p, mode) {
  const date = String(p['日期'] || '').trim();
  const platform = String(p['平台'] || '').trim();
  const logi = String(p['物流'] || '').trim();
  const qty = Number(p['件數']) || 0;
  if (!DB) throw new Error('D1 尚未綁定(DB)');
  if (!date || !platform || qty <= 0) return { skipped: true, updated: false, total: 0 };

  const existing = await DB.prepare(
    'SELECT * FROM platform_orders WHERE "日期"=? AND "平台"=? LIMIT 1'
  ).bind(date, platform).first();

  // 撿貨分組明細(分區列印算出來的),給包貨系統點字卡時看。沒帶就整欄不動
  const picking = Array.isArray(p['撿貨明細']) ? p['撿貨明細'] : null;
  // 注意品項逐筆清單(2026-10-22 起),沒帶就整欄不動
  const notice = Array.isArray(p['注意明細']) ? p['注意明細'] : null;
  // 不管這次有沒有帶注意明細都要先確認欄位在 —— 下面的 INSERT 一律會寫到這一欄,
  // 只在「有帶」時才補欄位的話,離島(不帶注意明細)就會踩到
  // 「table platform_orders has no column named 注意明細」而整張卡沒進去(2026-10-22 實際踩到)
  await ensureNoticeColumn(DB);

  if (!existing) {
    const id = newId('L'), n = now();
    const detail = logi ? [{ 物流: logi, 件數: qty }] : [];
    await DB.prepare(
      'INSERT INTO platform_orders (id,"日期","平台","明細","總件數","已完成","完成日期","備註","建立時間","更新時間","來源平台","完成物流","撿貨明細","注意明細") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
    ).bind(id, date, platform, JSON.stringify(detail), qty, '', '', '', n, n, '', '',
           picking ? JSON.stringify(picking) : null,
           (notice && notice.length) ? JSON.stringify(notice) : null).run();
    await bumpPackingVersion(DB);
    return { updated: false, total: qty, id };
  }

  // mode 'set':把這個物流的件數直接設成 qty(不累加)、撿貨明細整欄換掉。
  // 只有「去重上線前就已經有字卡、這是第一次逐列上傳」那一次會用到 ——
  // 那張卡本來就是同一份出貨表算出來的,再累加一次會變兩倍。
  const setMode = mode === 'set';
  const detail = jparse(existing['明細']);
  let found = false;
  const newDetail = detail.map(d => {
    if (logi && d['物流'] === logi) {
      found = true;
      return { ...d, 件數: setMode ? qty : (Number(d['件數']) || 0) + qty };
    }
    return d;
  });
  if (!found) newDetail.push(logi ? { 物流: logi, 件數: qty } : { 件數: qty });
  const total = newDetail.reduce((s, d) => s + (Number(d['件數']) || 0), 0);

  // 撿貨明細跟件數一樣是累加的 —— 同一天上傳兩批,包貨那邊要看到兩批加起來的量。
  // 這次沒帶明細(算不出來)就整欄不動,不要把已經有的清掉。
  let pickingSql = '';
  const binds = [JSON.stringify(newDetail), total, now()];
  if (picking) {
    let list;
    if (setMode) {
      list = picking;                       // 整欄換掉
    } else {
      const merged = new Map();
      const prev = jparse(existing['撿貨明細']);
      (Array.isArray(prev) ? prev : []).concat(picking).forEach(d => {
        const k = String(d['品項'] || '').trim();
        if (!k) return;
        merged.set(k, (merged.get(k) || 0) + (Number(d['件數']) || 0));
      });
      list = [...merged].map(([品項, 件數]) => ({ 品項, 件數 }));
    }
    pickingSql = ',"撿貨明細"=?';
    binds.push(JSON.stringify(list));
  }
  // 注意明細:一筆訂單一列,照訂單編號+品項去重後接在後面(set 模式整欄換掉)
  let noticeSql = '';
  if (notice) {
    let list = notice;
    if (!setMode) {
      const seen = new Map();
      jparse(existing['注意明細']).concat(notice).forEach(d => {
        const k = String(d['訂單編號'] || '') + '|' + String(d['品項'] || '');
        if (!seen.has(k)) seen.set(k, d);
      });
      list = [...seen.values()];
    }
    noticeSql = ',"注意明細"=?';
    binds.push(JSON.stringify(list));
  }
  binds.push(existing.id);

  await DB.prepare(`UPDATE platform_orders SET "明細"=?,"總件數"=?,"更新時間"=?${pickingSql}${noticeSql} WHERE id=?`)
    .bind(...binds).run();
  await bumpPackingVersion(DB);
  return { updated: true, total, id: existing.id };
}

/* 包貨系統的輪詢只看 app_version 表裡 packing 的版本號(只讀 1 列,省 D1 額度),
 * 所以這裡改了 platform_orders 之後要把版本號 +1,包貨畫面才會在 10 秒內更新。
 * 失敗不影響寫入本身(包貨那邊每 5 分鐘還有一次保險整包重抓)。 */
async function bumpPackingVersion(DB) {
  try {
    await DB.prepare(
      "INSERT INTO app_version (app, v) VALUES ('packing', 1) ON CONFLICT(app) DO UPDATE SET v = v + 1"
    ).run();
  } catch (e) {
    console.error('bumpPackingVersion failed', e);
  }
}

/* ---------- 雷雕訂單（2026-10-21 起取代雷雕試算表）---------- */
// 出貨小幫手按「上傳」時寫進來，雷雕網站打開時讀出去做圖。
// 只存做圖需要的：訂單編號、品項(完整備註，雷雕網站從裡面抓星座/顏色/刻印圖案)、
// 類型(【一對小】【星座貓雷雕】…)、刻印文字。姓名、電話、地址都不存。
// 鍵值 = LINE 的「商品訂單編號」(一張訂單可能有好幾個品項)，重複按上傳是更新不是新增。
// 超過 14 天的資料，每次讀寫時順手刪掉(使用者 2026-10-21：每 14 天刪一次雷雕資料)。
const LASER_KEEP_DAYS = 14;
let _laserReady = false;

async function ensureLaserTable(DB) {
  if (_laserReady) return;
  await DB.prepare(
    'CREATE TABLE IF NOT EXISTS laser_orders (' +
    '"鍵值" TEXT PRIMARY KEY, "訂單編號" TEXT, "品項" TEXT, "類型" TEXT, "刻印文字" TEXT, ' +
    '"日期" TEXT, "建立時間" TEXT NOT NULL)'
  ).run();
  _laserReady = true;
}

async function purgeOldLaser(DB) {
  const r = await DB.prepare(
    `DELETE FROM laser_orders WHERE "建立時間" < datetime('now', '-${LASER_KEEP_DAYS} days')`
  ).run();
  return (r.meta && r.meta.changes) || 0;
}

async function handleAddLaserOrders(env, body) {
  const DB = requireDb(env);
  await ensureLaserTable(DB);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const stmts = [];
  for (const r of rows) {
    const key = String(r.key || '').trim();
    if (!key) continue;
    stmts.push(DB.prepare(
      'INSERT INTO laser_orders ("鍵值","訂單編號","品項","類型","刻印文字","日期","建立時間") ' +
      "VALUES (?,?,?,?,?,?,datetime('now')) " +
      'ON CONFLICT("鍵值") DO UPDATE SET "訂單編號"=excluded."訂單編號", "品項"=excluded."品項", ' +
      '"類型"=excluded."類型", "刻印文字"=excluded."刻印文字"'
    ).bind(key, String(r.orderId || ''), String(r.item || ''), String(r.type || ''), String(r.text || ''), String(r.date || '')));
  }
  if (stmts.length) await DB.batch(stmts);
  const purged = await purgeOldLaser(DB);
  return json({ ok: true, count: stmts.length, purged });
}

async function handleGetLaserOrders(env) {
  const DB = requireDb(env);
  await ensureLaserTable(DB);
  const purged = await purgeOldLaser(DB);
  const rs = await DB.prepare(
    'SELECT "鍵值","訂單編號","品項","類型","刻印文字","日期","建立時間" FROM laser_orders ORDER BY "建立時間", "鍵值"'
  ).all();
  const orders = (rs.results || []).map(row => ({
    key: row['鍵值'] || '', orderId: row['訂單編號'] || '', item: row['品項'] || '', type: row['類型'] || '',
    text: row['刻印文字'] || '', date: row['日期'] || '', created: row['建立時間'] || '',
  }));
  return json({ ok: true, orders, purged, keepDays: LASER_KEEP_DAYS });
}

// 雷雕網站在訂單列表上改一筆:品項(完整備註)、刻印文字、類型。
// 改過的那筆日期改成今天(使用者 2026-10-22:改過的日期變今天),檔名、日期篩選都用新日期;
// 14 天也從今天重新算,不然今天改的明天就可能被刪掉
async function handleUpdateLaserOrder(env, body) {
  const DB = requireDb(env);
  await ensureLaserTable(DB);
  const key = String(body.key || '').trim();
  if (!key) return json({ ok: false, error: '缺少鍵值' });
  const today = tw(10).replace(/-/g, '/');   // 台灣時間 2026/10/22,跟上傳時的日期格式一樣
  const r = await DB.prepare(
    `UPDATE laser_orders SET "品項"=?, "刻印文字"=?, "類型"=?, "日期"=?, "建立時間"=datetime('now') WHERE "鍵值"=?`
  ).bind(String(body.item || ''), String(body.text || ''), String(body.type || ''), today, key).run();
  const changed = (r.meta && r.meta.changes) || 0;
  return json(changed ? { ok: true, date: today } : { ok: false, error: '找不到這筆(可能已超過 14 天被刪掉了)' });
}

// 雷雕網站在訂單列表上刪一筆(使用者 2026-10-22)
async function handleDeleteLaserOrder(env, body) {
  const DB = requireDb(env);
  await ensureLaserTable(DB);
  const key = String(body.key || '').trim();
  if (!key) return json({ ok: false, error: '缺少鍵值' });
  await DB.prepare('DELETE FROM laser_orders WHERE "鍵值"=?').bind(key).run();
  return json({ ok: true });
}

/* ---------- 雷雕參數參考表(功率/速度，2026-10-28)---------- */
// 雷雕網站「雷雕模擬」頁的參考表，可新增/修改/刪除，存這裡讓每台電腦看到同一份。
// 一次整張覆蓋(前端按儲存送全部列)；表是空的時候先塞預設兩列，第一次打開就有東西可以改。
// 不會被 14 天清除(跟 laser_orders 不同表)。
const LASER_PARAM_DEFAULTS = [
  { name: '一對小 & 星座貓', power: '40', speed: '80' },
  { name: '辦公室系列', power: '30', speed: '50' },
];
let _laserParamReady = false;

async function ensureLaserParamTable(DB) {
  if (_laserParamReady) return;
  await DB.prepare(
    'CREATE TABLE IF NOT EXISTS laser_params (' +
    '"排序" INTEGER NOT NULL, "名稱" TEXT NOT NULL, "功率" TEXT, "速度" TEXT)'
  ).run();
  _laserParamReady = true;
}

async function handleGetLaserParams(env) {
  const DB = requireDb(env);
  await ensureLaserParamTable(DB);
  let rs = await DB.prepare('SELECT "名稱","功率","速度" FROM laser_params ORDER BY "排序"').all();
  if (!(rs.results || []).length) {
    await DB.batch(LASER_PARAM_DEFAULTS.map((r, i) =>
      DB.prepare('INSERT INTO laser_params ("排序","名稱","功率","速度") VALUES (?,?,?,?)').bind(i, r.name, r.power, r.speed)));
    rs = await DB.prepare('SELECT "名稱","功率","速度" FROM laser_params ORDER BY "排序"').all();
  }
  const rows = (rs.results || []).map(r => ({ name: r['名稱'] || '', power: r['功率'] || '', speed: r['速度'] || '' }));
  return json({ ok: true, rows });
}

async function handleSaveLaserParams(env, body) {
  const DB = requireDb(env);
  await ensureLaserParamTable(DB);
  const rows = (Array.isArray(body.rows) ? body.rows : [])
    .map(r => ({ name: String(r.name || '').trim().slice(0, 60), power: String(r.power || '').trim().slice(0, 20), speed: String(r.speed || '').trim().slice(0, 20) }))
    .filter(r => r.name)
    .slice(0, 50);
  const stmts = [DB.prepare('DELETE FROM laser_params')];
  rows.forEach((r, i) => stmts.push(
    DB.prepare('INSERT INTO laser_params ("排序","名稱","功率","速度") VALUES (?,?,?,?)').bind(i, r.name, r.power, r.speed)));
  await DB.batch(stmts);
  return json({ ok: true, count: rows.length });
}

/* ---------- 星座貓X蛋糕(起士公爵出貨) ----------
 * 2026-10-30 起：廠商直接出貨、不寫試算表，只存訂單編號 + 品項 + 數量給出貨小幫手的字卡點開來看。
 * 姓名、電話、地址都不存(那些在出貨小幫手的「廠商對照」複製，只在瀏覽器裡)。
 * 鍵值 = LINE「商品訂單編號」，重複按上傳是更新。資料不會自動刪(使用者 2026-10-30：不要刪)。
 */
let _cakeReady = false;

async function ensureCakeTable(DB) {
  if (_cakeReady) return;
  await DB.prepare(
    'CREATE TABLE IF NOT EXISTS cake_orders (' +
    '"鍵值" TEXT PRIMARY KEY, "訂單編號" TEXT, "品項" TEXT, "數量" INTEGER NOT NULL DEFAULT 1, ' +
    '"日期" TEXT, "建立時間" TEXT NOT NULL)'
  ).run();
  // 2026-11-18 加:物流單號(LINE 回填時順便記)。舊表沒有這兩欄就補上 —— 一律都跑,
  // 不能綁在「這次有沒有用到」上(注意明細那次的教訓:沒補到欄位,INSERT/SELECT 直接炸)
  // 2026-12-02 加:已複製時間(按「複製成試算表格式」貼給起士的時間,台灣時間),重複出單的第二道檢查
  for (const col of ['"物流單號" TEXT', '"回填時間" TEXT', '"已複製時間" TEXT']) {
    try { await DB.prepare('ALTER TABLE cake_orders ADD COLUMN ' + col).run(); }
    catch (e) { if (!/duplicate column/i.test(String(e.message || e))) throw e; }
  }
  await DB.prepare('CREATE INDEX IF NOT EXISTS cake_orders_oid ON cake_orders ("訂單編號")').run();
  _cakeReady = true;
}

async function handleAddCakeOrders(env, body) {
  const DB = requireDb(env);
  await ensureCakeTable(DB);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const stmts = [];
  for (const r of rows) {
    const key = String(r.key || '').trim();
    if (!key) continue;
    stmts.push(DB.prepare(
      'INSERT INTO cake_orders ("鍵值","訂單編號","品項","數量","日期","建立時間") ' +
      "VALUES (?,?,?,?,?,datetime('now')) " +
      'ON CONFLICT("鍵值") DO UPDATE SET "訂單編號"=excluded."訂單編號", "品項"=excluded."品項", "數量"=excluded."數量"'
    ).bind(key, String(r.orderId || ''), String(r.item || ''), parseInt(r.qty, 10) || 1, String(r.date || '')));
  }
  if (stmts.length) await DB.batch(stmts);
  return json({ ok: true, count: stmts.length });
}

// 新的在上面
async function handleGetCakeOrders(env) {
  const DB = requireDb(env);
  await ensureCakeTable(DB);
  const rs = await DB.prepare(
    'SELECT "鍵值","訂單編號","品項","數量","日期","物流單號" FROM cake_orders ORDER BY "建立時間" DESC, "鍵值"'
  ).all();
  const orders = (rs.results || []).map(row => ({
    key: row['鍵值'], orderId: row['訂單編號'], item: row['品項'], qty: row['數量'], date: row['日期'],
    tracking: row['物流單號'] || '',
  }));
  return json({ ok: true, orders });
}

// LINE 物流單號回填時,把起士給的單號記到我們的蛋糕單上(只更新已經存在的蛋糕單)
// body.items = [{ orderId, tracking }, ...]
async function handleSetCakeTracking(env, body) {
  const DB = requireDb(env);
  await ensureCakeTable(DB);
  const items = (Array.isArray(body.items) ? body.items : [])
    .map(x => ({ id: String(x.orderId || '').trim(), t: String(x.tracking || '').trim() }))
    .filter(x => x.id && x.t);
  if (!items.length) return json({ ok: true, count: 0 });
  const res = await DB.batch(items.map(x => DB.prepare(
    'UPDATE cake_orders SET "物流單號"=?, "回填時間"=datetime(' + "'now'" + ') WHERE "訂單編號"=?'
  ).bind(x.t, x.id)));
  const count = res.reduce((n, r) => n + ((r.meta && r.meta.changes) || 0), 0);
  return json({ ok: true, count });
}

// ---- 起士試算表重複檢查的第二道(2026-12-02)----
// 第一道是瀏覽器讀起士試算表的訂單編號;第二道是這裡:按「複製成試算表格式」複製成功就記「已複製時間」,
// 下次複製前先問 D1,記過的訂單整張不再複製(就算起士試算表讀不到、分頁名稱打錯也擋得住)。
// body.orderIds = [訂單編號…] → { ok, copied: [{ orderId, copiedAt }] }
async function handleCheckCakeCopied(env, body) {
  const DB = requireDb(env);
  await ensureCakeTable(DB);
  const ids = [...new Set((Array.isArray(body.orderIds) ? body.orderIds : []).map(x => String(x || '').trim()).filter(Boolean))];
  const copied = new Map();
  for (let i = 0; i < ids.length; i += 90) {   // D1 一句最多 100 個參數
    const part = ids.slice(i, i + 90);
    const rs = await DB.prepare(
      'SELECT "訂單編號", MIN("已複製時間") AS t FROM cake_orders WHERE "已複製時間" IS NOT NULL AND "訂單編號" IN (' +
      part.map(() => '?').join(',') + ') GROUP BY "訂單編號"'
    ).bind(...part).all();
    (rs.results || []).forEach(r => copied.set(r['訂單編號'], r.t));
  }
  return json({ ok: true, copied: [...copied].map(([orderId, copiedAt]) => ({ orderId, copiedAt })) });
}

// 複製成功後呼叫。body.orderIds = [訂單編號…]
// 蛋糕單資料只在「上傳」時存(使用者 2026-12-02),這裡只在已經上傳過的單補記複製時間,不新增資料;
// 還沒上傳就先複製的單不記也不擋,以起士試算表和 D1 為準;回傳 marked = 有記到的訂單編號
async function handleMarkCakeCopied(env, body) {
  const DB = requireDb(env);
  await ensureCakeTable(DB);
  const ids = [...new Set((Array.isArray(body.orderIds) ? body.orderIds : []).map(x => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) return json({ ok: true, marked: [] });
  const res = await DB.batch(ids.map(id => DB.prepare(
    'UPDATE cake_orders SET "已複製時間"=COALESCE("已複製時間", datetime(' + "'now','+8 hours'" + ')) WHERE "訂單編號"=?'
  ).bind(id)));
  return json({ ok: true, marked: ids.filter((_, i) => ((res[i].meta && res[i].meta.changes) || 0) > 0) });
}

// body.keys = [鍵值, ...]
async function handleDeleteCakeOrders(env, body) {
  const DB = requireDb(env);
  await ensureCakeTable(DB);
  const keys = (Array.isArray(body.keys) ? body.keys : []).map(k => String(k || '').trim()).filter(Boolean);
  if (!keys.length) return json({ ok: false, error: '沒有勾選要刪的訂單' });
  await DB.batch(keys.map(k => DB.prepare('DELETE FROM cake_orders WHERE "鍵值"=?').bind(k)));
  return json({ ok: true, count: keys.length });
}

/* ---------- 遊戲名單(官網分頁) ----------
 * niyan-game.pages.dev 領券留的 Email，存在另一個 D1(game)，wrangler.toml 綁成 GAME_DB。
 * 信箱是個資，這支 API 又誰都打得到，所以要帶密碼：Cloudflare Pages 環境變數 LEADS_KEY。
 * 沒設 LEADS_KEY 一律拒絕(不會因為忘了設就變成公開)。
 */
async function handleGetGameLeads(env, body) {
  const want = String((env && env.LEADS_KEY) || '');
  if (!want) return json({ ok: false, error: '還沒設定密碼(Cloudflare Pages 環境變數 LEADS_KEY)' });
  if (String(body.key || '') !== want) return json({ ok: false, badKey: true, error: '密碼不對' });
  if (!env.GAME_DB) return json({ ok: false, error: '遊戲資料庫尚未綁定(GAME_DB)' });
  // 遊玩紀錄 game_plays：每個 email 每款遊戲一筆(三款都玩就三筆)；表還沒建就退回 game_leads(一個 email 一筆)
  let rs;
  try {
    rs = await env.GAME_DB.prepare(
      `SELECT p.email, p.game, p.score, l.src, COALESCE(l.consent, 1) AS consent, p.created_at
       FROM game_plays p LEFT JOIN game_leads l ON l.email = p.email ORDER BY p.created_at DESC`
    ).all();
  } catch (e) {
    rs = await env.GAME_DB.prepare(
      'SELECT email, game, score, src, consent, created_at FROM game_leads ORDER BY created_at DESC'
    ).all();
  }
  // 同一把密碼順便帶排行榜(game_scores：每個 email 每款遊戲只留最高分)；表還沒建也不擋名單
  const scores = {};
  for (const g of ['xmas']) {
    try {
      const b = await env.GAME_DB.prepare(
        'SELECT player_id AS email, score, updated_at FROM game_scores WHERE game = ?1 ORDER BY score DESC, updated_at ASC LIMIT 200'
      ).bind(g).all();
      scores[g] = b.results || [];
    } catch (e) {
      scores[g] = [];
    }
  }
  // 新年數羊：sheep_daily 每天每個信箱一筆，取每個信箱 2027/1/1(正式開跑)以後的最高分，同分先達到的在前
  // 算法和遊戲裡的活動排行榜一致(niyan_Game functions/api/sheep.js)，前 3 名就是得獎的人
  try {
    const b = await env.GAME_DB.prepare(
      `SELECT email, score, MIN(updated_at) AS updated_at FROM sheep_daily d
       WHERE d.day >= '2027-01-01' AND score = (SELECT MAX(score) FROM sheep_daily x WHERE x.email = d.email AND x.day >= '2027-01-01')
       GROUP BY email ORDER BY score DESC, updated_at ASC LIMIT 200`
    ).all();
    scores.sheep = b.results || [];
  } catch (e) {
    scores.sheep = [];
  }
  return json({ ok: true, leads: rs.results || [], scores });
}

/* ---------- 2027 新年活動(官網分頁「喵神籤／數羊」) ----------
 * 喵神籤：fortune_draws 每個信箱最後一支籤(card 欄是組好的籤文 JSON)。印卡後填 printed_at，客人就不能再換籤。
 * 數羊：sheep_daily 每天每個信箱最高分。
 */
function gameAuth(env, body) {
  const want = String((env && env.LEADS_KEY) || '');
  if (!want) return '還沒設定密碼(Cloudflare Pages 環境變數 LEADS_KEY)';
  if (String(body.key || '') !== want) return 'badKey';
  if (!env.GAME_DB) return '遊戲資料庫尚未綁定(GAME_DB)';
  return '';
}
function gameAuthFail(err) {
  return json(err === 'badKey' ? { ok: false, badKey: true, error: '密碼不對' } : { ok: false, error: err });
}

// 雷雕網站印詩籤用：不用密碼也能查，但信箱只回遮一半的(ab***@gmail.com)；帶對 LEADS_KEY 才回完整信箱
function maskEmail(e) {
  const [u, d] = String(e || '').split('@');
  return d ? (u.slice(0, 2) + '***@' + d) : '***';
}
// body.emails = [信箱…](一次最多 200 個)；沒給就列最近 200 筆
async function handleGetFortunes(env, body) {
  if (!env.GAME_DB) return json({ ok: false, error: '遊戲資料庫尚未綁定(GAME_DB)' });
  const full = body.key && !gameAuth(env, body);
  const emails = [...new Set((body.emails || []).map(e => String(e).trim().toLowerCase()).filter(Boolean))].slice(0, 200);
  const cols = 'id, email, grade, card, draws, created_at, updated_at, printed_at, order_no';
  let rs;
  if (emails.length) {
    rs = await env.GAME_DB.prepare(`SELECT ${cols} FROM fortune_draws WHERE email IN (${emails.map((_, i) => '?' + (i + 1)).join(',')})`)
      .bind(...emails).all();
  } else {
    rs = await env.GAME_DB.prepare(`SELECT ${cols} FROM fortune_draws ORDER BY updated_at DESC LIMIT 200`).all();
  }
  const rows = (rs.results || []).map(r => ({ ...r, card: jsonOr(r.card) }));
  const found = new Set(rows.map(r => r.email));
  if (emails.length) rows.sort((a, b) => emails.indexOf(a.email) - emails.indexOf(b.email));
  if (!full) rows.forEach(r => { r.email = maskEmail(r.email); });
  return json({ ok: true, rows, masked: !full, missing: emails.filter(e => !found.has(e)) });
}
function jsonOr(s) { try { return JSON.parse(s); } catch (_) { return null; } }

// body.ids = [籤號…]，body.orderNos = {籤號: 訂單編號}(可省略)；body.undo = true 取消已印(印錯時用)
// 雷雕網站印完直接標記，不用密碼
async function handleMarkFortunePrinted(env, body) {
  if (!env.GAME_DB) return json({ ok: false, error: '遊戲資料庫尚未綁定(GAME_DB)' });
  const ids = (body.ids || []).map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 200);
  if (!ids.length) return json({ ok: false, error: '沒有要標記的籤' });
  const orderNos = body.orderNos || {};
  const stmts = ids.map(id => body.undo
    ? env.GAME_DB.prepare('UPDATE fortune_draws SET printed_at = NULL, order_no = NULL WHERE id = ?1').bind(id)
    : env.GAME_DB.prepare('UPDATE fortune_draws SET printed_at = COALESCE(printed_at, ?2), order_no = COALESCE(?3, order_no) WHERE id = ?1')
        .bind(id, Date.now(), orderNos[id] ? String(orderNos[id]).slice(0, 60) : null));
  await env.GAME_DB.batch(stmts);
  return json({ ok: true, count: ids.length });
}

// body.day = 'yyyy-mm-dd'(台灣日期)；回傳當天完整排行(含信箱)與抽獎券名單
async function handleGetSheepDay(env, body) {
  const err = gameAuth(env, body);
  if (err) return gameAuthFail(err);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || '')) ? body.day : todayTw();
  const ticket = Number(body.ticket) || 60;
  const rs = await env.GAME_DB.prepare(
    'SELECT email, score, w, g, k, wrong, secs, plays, updated_at FROM sheep_daily WHERE day = ?1 ORDER BY score DESC, updated_at ASC LIMIT 500'
  ).bind(day).all();
  const rows = rs.results || [];
  return json({ ok: true, day, rows, tickets: rows.filter(r => r.score >= ticket).map(r => r.email), ticket });
}
