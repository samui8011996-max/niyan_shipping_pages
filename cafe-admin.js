// ===================================================================
// 隱倉咖啡 後台(2026-12-22)
// 客人在 HIHI 農場網站 cafe.html 點餐 → functions/cafe.js 存 D1 → 這裡看單、改狀態、設今日蛋糕、管商品。
// 畫面是獨立一頁 yincang.html(出貨幫手表頭有「隱倉咖啡」連結),不放在出貨幫手的平台分頁裡。
// 密碼跟農場訂單同一組(FARM_KEY),也記在同一個地方(farm-orders.js 的 niyan-farm-key)。
// 「出單畫面」= 店裡平板用的全螢幕大字畫面:有新單會響、螢幕不會自己關。
// 新單偵測:只問「最新一張單的 id」(news),有變才重讀整包(admin),很省 D1 額度。
// ===================================================================
const CAFE_SITE = location.hostname === "127.0.0.1" ? "http://localhost:8800/" : "https://hihifarmhoulong.com/";   // 本機測試時農場網站跑在 8800
const CAFE_KEY_STORE = "niyan-farm-key";
const CAFE_CAT_NAME = { cake: "蛋糕", whole: "六吋蛋糕", gift: "禮盒", pizza: "披薩", drink: "飲品", snack: "伴手禮", farm: "農產", care: "洗沐用品", craft: "公仔小物", etc: "加購" };
const CAFE_WHERE_NAME = { both: "店內＋預訂", shop: "只在店內", pre: "只能預訂", staff: "只給店員" };
const CAFE_KIND_NAME = { dine: "內用", take: "外帶", pre: "預訂" };
const CAFE_TAGS = ["蛋奶素", "非素食", "季節限定", "人氣推薦", "限外帶"];
const CAFE_DONE = ["已出餐", "已取貨", "已取消"];
const CAFE_NEXT = { "待結帳": ["製作中", "已結帳"], "製作中": ["已出餐", "已出餐"], "待確認": ["已確認", "已打電話確認"], "已確認": ["已取貨", "客人已取貨"] };

let cafe = null;            // admin 回來的整包
let cafeSub = "orders";
let cafeLast = null;        // 看到的最新訂單 id
let cafeTimer = null, cafeBusy = false;
let cafeKds = false, cafeWake = null, cafeAudio = null;
let cafeFresh = new Set();  // 剛進來的單(閃一下)

const cafeKey = () => { try { return localStorage.getItem(CAFE_KEY_STORE) || ""; } catch (e) { return ""; } };
const cafeEsc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cafeMoney = n => "$" + Number(n || 0).toLocaleString("en-US");
const cafePhoto = p => !p ? "" : p.startsWith("p:") ? `/cafe?photo=${p.slice(2)}` : CAFE_SITE + p;
// 商品圖:沒有照片、或照片讀不到,都顯示灰色方塊,不要出現破圖
const cafeImg = p => p ? `<img src="${cafeEsc(cafePhoto(p))}" alt="" loading="lazy" onerror="this.outerHTML='<span class=noimg></span>'">` : '<span class="noimg"></span>';
const cafeToday = () => cafe?.now?.slice(0, 10) || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);

async function cafeCall(body) {
  const res = await fetch("/cafe", { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ key: cafeKey(), ...body }) });
  const d = await res.json();
  if (!d.ok) {
    if (d.badKey) try { localStorage.removeItem(CAFE_KEY_STORE); } catch (e) {}
    throw Object.assign(new Error(d.error || "未知錯誤"), { data: d });
  }
  return d;
}

async function loadCafe(quiet) {
  if (!cafeKey()) {
    if (quiet) return;
    const k = (prompt("隱倉咖啡後台密碼(跟農場訂單同一組):") || "").trim();
    if (!k) return;
    try { localStorage.setItem(CAFE_KEY_STORE, k); } catch (e) {}
  }
  if (!quiet) setStatus("cafeStatus", "loading", "讀取中…");
  try {
    const d = await cafeCall({ action: "admin" });
    if (cafeLast !== null && d.last > cafeLast) d.orders.filter(o => o.id > cafeLast).forEach(o => cafeFresh.add(o.id));
    cafe = d; cafeLast = d.last;
    renderCafe();
    if (!quiet) setStatus("cafeStatus", "success", `✓ 已更新 ${d.now.slice(11, 16)}`);
    cafeStartPoll();
  } catch (e) {
    if (!quiet) setStatus("cafeStatus", "error", "✗ " + e.message);
    else console.warn("隱倉咖啡:", e.message);
  }
}

// 這一頁開著(yincang.html)就 8 秒問一次;瀏覽器分頁在背景就不問
function cafeStartPoll() {
  if (cafeTimer) return;
  cafeTimer = setInterval(cafeNews, 8000);
}
function cafeStopPoll() { clearInterval(cafeTimer); cafeTimer = null; }
async function cafeNews() {
  const onTab = document.getElementById("tab-cafe")?.classList.contains("active");
  if (cafeBusy || document.hidden || !(onTab || cafeKds)) return;
  cafeBusy = true;
  try {
    const { last } = await cafeCall({ action: "news" });
    if (last > cafeLast) {
      const before = cafeLast;
      await loadCafe(true);
      const fresh = cafe.orders.filter(o => o.id > before);
      if (fresh.length) cafeDing(fresh);
    }
  } catch (e) { console.warn("隱倉咖啡新單:", e.message); }
  finally { cafeBusy = false; }
}

// 新單:響三聲 + 分頁標題閃
function cafeDing(fresh) {
  try {
    const ctx = cafeAudio || (cafeAudio = new (window.AudioContext || window.webkitAudioContext)());
    const t0 = ctx.currentTime;
    [0, .22, .44].forEach((d, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = [880, 1175, 1568][i];
      g.gain.setValueAtTime(0, t0 + d); g.gain.linearRampToValueAtTime(.35, t0 + d + .02); g.gain.exponentialRampToValueAtTime(.001, t0 + d + .5);
      o.connect(g).connect(ctx.destination); o.start(t0 + d); o.stop(t0 + d + .55);
    });
  } catch (e) {}
  const old = document.title.replace(/^【.*?】/, "");
  document.title = `【隱倉新單 ${fresh.length}】` + old;
  setTimeout(() => { document.title = document.title.replace(/^【隱倉新單 \d+】/, ""); }, 15000);
}

// ---------- 畫面 ----------

function cafeSwitch(s) { cafeSub = s; renderCafe(); }

function renderCafe() {
  const pills = [["orders", "出單"], ["cakes", "今日供應"], ["items", "商品管理"], ["log", "營業紀錄"]];
  const openShop = cafe ? cafe.orders.filter(o => o.kind !== "pre" && !CAFE_DONE.includes(o.status)).length : 0;
  const waitPre = cafe ? cafe.orders.filter(o => o.kind === "pre" && o.status === "待確認").length : 0;
  document.getElementById("cafePills").innerHTML = pills.map(([id, name]) => {
    const n = id === "orders" ? openShop + waitPre : 0;
    return `<button type="button" class="fmt-pill${id === cafeSub ? " active" : ""}" onclick="cafeSwitch('${id}')">${name}${n ? ` <b class="cafe-n">${n}</b>` : ""}</button>`;
  }).join("");
  const c = document.getElementById("cafeCount");
  c.hidden = !(openShop + waitPre); c.textContent = openShop + waitPre;
  const box = document.getElementById("cafeBody");
  if (!cafe) { box.innerHTML = ""; return; }
  box.innerHTML = { orders: cafeOrdersHtml, cakes: cafeCakesHtml, items: cafeItemsHtml, qr: cafeQrHtml, log: cafeLogHtml }[cafeSub]();
  if (cafeKds) renderKds();
}

// 幫客人點餐:開前台的店員模式(同一套菜單),同一個分頁切過去,那邊有「返回後台」
function cafeHelpOrder() {
  location.href = `${CAFE_SITE}cafe.html?staff=1&m=dine${cafe?.staff ? `#s=${cafe.staff}` : ""}`;
}

// ----- 設定(右上角齒輪):都是「這台裝置」自己的開關 -----
function cafeSettings() {
  renderSettings();
  const dlg = document.getElementById("cafeSetDlg");
  if (!dlg.open) dlg.showModal();
}
function renderSettings() {
  const row = (name, on, fn) => `<button type="button" class="set-row" role="switch" aria-checked="${on}" onclick="${fn}()"><span><b>${name}</b></span><i></i></button>`;
  document.getElementById("cafeSetRows").innerHTML =
    `<button type="button" class="set-row" onclick="this.closest('dialog').close();cafeOpenKds()"><span><b>出單畫面</b></span><em>開啟 →</em></button>` +
    `<button type="button" class="set-row" onclick="this.closest('dialog').close();cafeSwitch('qr')"><span><b>桌號 QR</b></span><em>開啟 →</em></button>` +
    row("新單通知", cafePush, "cafePushToggle") +
    (CAFE_ANDROID ? row("一鍵列印", cafeDirect(), "cafeDirectToggle") : "");
}

// ----- 出單 -----
// 付款方式:按「收現金／收全支付」就等於結帳(預訂是取貨時)。要加別種,這裡和 functions/cafe.js 的 PAYS 一起改
const CAFE_PAYS = ["現金", "全支付"];
const cafeSum = l => l.reduce((s, o) => s + o.total, 0);
const cafePayNow = o => o.status === "待結帳" || o.status === "已確認";
const cafeWho = o => o.kind === "dine" ? `第 ${cafeEsc(o.table)} 桌・${o.people} 位` : o.kind === "take" ? `外帶・後三碼 <b>${cafeEsc(o.tail)}</b>` : `${cafeEsc(o.name)}　<a href="tel:${cafeEsc(o.phone)}">${cafeEsc(o.phone)}</a>`;
const cafePickup = p => { if (!p) return ""; const d = new Date(p.slice(0, 10) + "T00:00:00Z"); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"日一二三四五六"[d.getUTCDay()]}) ${p.slice(11)}`; };
const cafeUnpaid = o => ["待結帳", "待確認", "已確認"].includes(o.status);   // 還沒收錢,可以按 9 折
const cafeSpec = l => [l.size, ...(l.opts || [])].filter(Boolean).join("・");
// 組合的內容(六吋禮盒):寫在品項的「說明」,格式「六吋綜合乳酪蛋糕:A×2、B×2」,冒號後面用頓號分開
const cafeSetOf = it => it?.cat === "gift" && /[:\uff1a]/.test(it.desc) ? it.desc.replace(/^[^:\uff1a]*[:\uff1a]/, "").split("、").map(s => s.trim()).filter(Boolean) : [];
const cafeSubs = l => [cafeSpec(l), ...cafeSetOf(cafe.items.find(i => i.id === l.id))].filter(Boolean);   // 品名下面的小字,一行一個
const cafeSubHtml = l => { const s = cafeSubs(l); return s.length ? `<small>${s.map(cafeEsc).join("<br>")}</small>` : ""; };

function cafeOrderCard(o, big) {
  const next = CAFE_NEXT[o.status];
  const fresh = cafeFresh.has(o.id) ? " fresh" : "";
  return `<article class="cafe-order${fresh}" data-s="${cafeEsc(o.status)}" data-k="${o.kind}">
    <header><span class="no">${cafeEsc(o.no)}</span><span class="kind">${CAFE_KIND_NAME[o.kind]}</span><span class="who">${cafeWho(o)}</span>
      <span class="st">${cafeEsc(o.status)}</span></header>
    ${o.kind === "pre" ? `<div class="pk">取貨 <b>${cafePickup(o.pickup)}</b></div>` : ""}
    <ul class="its">${o.items.map(l => `<li><span class="q">${l.qty}</span><span class="n">${cafeEsc(l.name)}${cafeSubHtml(l)}</span><span class="p">${cafeMoney(l.price * l.qty)}${l.qty > 1 ? `<small>單價 ${cafeMoney(l.price)}</small>` : ""}</span></li>`).join("")}</ul>
    ${o.note ? `<div class="note">備註:${cafeEsc(o.note)}</div>` : ""}
    <div class="pay"><div><span class="tt">${o.off ? `<s>${cafeMoney(o.total + o.off)}</s> ` : ""}${cafeMoney(o.total)}</span><span class="at">${o.at.slice(5, 16)}</span></div>
      ${cafeUnpaid(o) ? `<span class="acts"><button type="button" class="chg" title="刪掉不要的、改數量、加品項" onclick="cafeChange(${o.id})">改品項</button><select class="disc${o.off ? " on" : ""}" aria-label="折扣" onchange="cafeDiscount(${o.id}, this.value)"><option value="">${o.off ? "不打折" : "折扣"}</option>${CAFE_OFFS.map(([v, name]) => `<option value="${v}" ${o.off ? "selected" : ""}>${name}</option>`).join("")}</select></span>` : `<span class="acts">${o.off ? "<em>9 折</em>" : ""}${o.paid && o.status !== "已取消" ? `<select class="how" aria-label="付款方式" title="按錯可以改" onchange="cafeSetPay(${o.id}, this.value)">${o.pay ? "" : "<option value=''>未記錄</option>"}${CAFE_PAYS.map(p => `<option ${p === o.pay ? "selected" : ""}>${p}</option>`).join("")}</select>` : ""}</span>`}</div>
    <footer>
      ${cafePayNow(o) ? `<span class="paybtns">${CAFE_PAYS.map((p, i) => `<button class="btn btn-primary p${i}" onclick="cafeSetStatus(${o.id},'${next[0]}','${p}')">收${p}</button>`).join("")}</span>`
        : next ? `<button class="btn btn-primary" onclick="cafeSetStatus(${o.id},'${next[0]}')">${next[1]}</button>` : ""}
      <button class="btn btn-secondary print" onclick="cafePrint(${o.id})">印明細</button>
      ${!CAFE_DONE.includes(o.status) && !big ? `<button class="btn btn-secondary" onclick="cafeSetStatus(${o.id},'已取消')">取消</button>` : ""}
    </footer></article>`;
}

function cafeOrdersHtml() {
  const os = cafe.orders;
  const shop = os.filter(o => o.kind !== "pre" && !CAFE_DONE.includes(o.status)).sort((a, b) => a.id - b.id);
  const pre = os.filter(o => o.kind === "pre" && !CAFE_DONE.includes(o.status)).sort((a, b) => a.pickup.localeCompare(b.pickup));
  const done = os.filter(o => o.at.slice(0, 10) === cafeToday() && CAFE_DONE.includes(o.status) && o.kind !== "pre");
  const got = os.filter(o => o.paid.slice(0, 10) === cafeToday() && o.status !== "已取消");
  return `<div class="cafe-bar">
      <span class="cafe-sales">今天已收 <b>${cafeMoney(cafeSum(got))}</b> <small>${CAFE_PAYS.map(p => `${p} ${cafeMoney(cafeSum(got.filter(o => o.pay === p)))}`).join("・")}</small></span></div>
    <h3 class="cafe-h">店內進行中 <small>${shop.length} 張</small></h3>
    <div class="cafe-grid">${shop.map(o => cafeOrderCard(o)).join("") || `<p class="cafe-empty">目前沒有單</p>`}</div>
    <h3 class="cafe-h">預訂 <small>${pre.length} 張未完成</small></h3>
    <div class="cafe-grid">${pre.map(o => cafeOrderCard(o)).join("") || `<p class="cafe-empty">沒有預訂</p>`}</div>
    ${done.length ? `<details class="cafe-done"><summary>今天已完成 ${done.length} 張</summary><div class="cafe-grid">${done.map(o => cafeOrderCard(o)).join("")}</div></details>` : ""}`;
}

async function cafeSetPay(id, pay) {
  const l = [...cafe.orders, ...(cafeLog?.orders || [])].filter(x => x.id === id);
  try { const { order } = await cafeCall({ action: "pay", id, pay }); l.forEach(x => Object.assign(x, order)); }
  catch (e) { alert(e.message); }
  renderCafe();
}
async function cafeSetStatus(id, to, pay) {
  const o = cafe.orders.find(x => x.id === id) || cafeLog?.orders.find(x => x.id === id);
  if (!o || o.busy) return;
  if (to === "已取消" && !confirm(`確定取消 ${o.no}?${o.paid ? `\n這張已經收了 ${cafeMoney(o.total)}(${o.pay || "未記錄"}),記得退錢給客人` : ""}`)) return;
  o.busy = true;
  try {
    const { order } = await cafeCall({ action: "status", id, from: o.status, to, pay });
    Object.assign(o, order);
    cafeFresh.delete(id);
  } catch (e) {
    if (e.data?.order) Object.assign(o, e.data.order);
    alert(e.message);
  }
  o.busy = false;
  renderCafe();
}

// 折扣選單。目前只有 9 折;之後要加別的折數,這裡和 functions/cafe.js 的 setDiscount、editItems、明細上的「9 折優惠」要一起改
const CAFE_OFFS = [["9", "9 折"]];
async function cafeDiscount(id, v) {
  const o = cafe.orders.find(x => x.id === id) || cafeLog?.orders.find(x => x.id === id);
  if (!o || o.busy) return;
  o.busy = true;   // 還在存的時候不重複送
  try { Object.assign(o, (await cafeCall({ action: "discount", id, on: !!v })).order); }
  catch (e) { if (e.data?.order) Object.assign(o, e.data.order); alert(e.message); }
  o.busy = false;
  renderCafe();
}

// ----- 改品項(還沒收錢的單):刪掉、改數量、加品項,按「儲存」才會真的改 -----
let cafeChg = null;   // { id, kind, items 原本的, qty 改後數量, add 新加的, pick 正在挑的 }
function cafeChange(id) {
  const o = cafe.orders.find(x => x.id === id) || cafeLog?.orders.find(x => x.id === id);
  if (!o) return;
  cafeChg = { id, kind: o.kind, items: o.items, off: !!o.off, title: `${o.no} ${CAFE_KIND_NAME[o.kind]}`, qty: o.items.map(l => l.qty), add: [], pick: null };
  drawChange();
  document.getElementById("cafeChgDlg").showModal();
}
function cafeChgQty(i, q) { cafeChg.qty[i] = Math.min(20, Math.max(0, q)); drawChange(); }
function cafeAddQty(i, q) { if (q < 1) cafeChg.add.splice(i, 1); else cafeChg.add[i].qty = Math.min(20, q); drawChange(); }
function drawChange(err) {
  if (cafeChg.pick) return drawPickItem();
  const { items, qty, add, off, title } = cafeChg;
  const full = items.reduce((s, l, i) => s + l.price * qty[i], 0) + add.reduce((s, l) => s + l.price * l.qty, 0), total = off ? Math.round(full * 9 / 10) : full;
  const same = !add.length && items.every((l, i) => l.qty === qty[i]);
  const row = (l, q, fn, i, isNew) => `<div class="chg-row${q ? "" : " gone"}"><span class="n">${isNew ? "<em>新加</em>" : ""}${cafeEsc(l.name)}<small>${[cafeEsc(cafeSpec(l)), cafeMoney(l.price)].filter(Boolean).join("・")}</small></span>
      ${q ? `<span class="step"><button type="button" aria-label="少一份" ${q < 2 ? "disabled" : ""} onclick="${fn}(${i},${q - 1})">−</button><b>${q}</b><button type="button" aria-label="多一份" onclick="${fn}(${i},${q + 1})">+</button></span>
      <button type="button" class="del" onclick="${fn}(${i},0)">刪除</button>` : `<button type="button" class="undo" onclick="${fn}(${i},${l.qty})">復原</button>`}</div>`;
  document.getElementById("cafeChgDlg").innerHTML = `<h3>改品項 <small>${cafeEsc(title)}</small></h3>
    ${items.map((l, i) => row(l, qty[i], "cafeChgQty", i)).join("")}${add.map((l, i) => row(l, l.qty, "cafeAddQty", i, true)).join("")}
    <button type="button" class="chg-add" onclick="cafePick({})">＋ 加品項</button>
    <div class="chg-sum"><span>改完合計${off ? "（9 折後）" : ""}</span><b>${cafeMoney(total)}</b></div>
    ${err ? `<div class="status error">${cafeEsc(err)}</div>` : full ? "" : `<div class="status">整張不要請按單子上的「取消」</div>`}
    <div class="chg-foot"><button type="button" class="btn btn-secondary" onclick="this.closest('dialog').close()">返回</button>
      <button type="button" class="btn btn-primary" ${same || !full ? "disabled" : ""} onclick="cafeChgSave(this)">儲存</button></div>`;
}
// 挑品項:先選哪一樣,有規格／選項的再選(規則跟客人點餐頁一樣)。只列這種單現在點得到的
function cafePick(p) { cafeChg.pick = p; drawChange(); document.getElementById("cafeChgDlg").scrollTop = 0; }
const cafeCanAdd = i => i.on && i.price != null && (cafeChg.kind === "pre" ? i.where !== "shop" : i.where !== "pre" && (!CAFE_SUPPLY.includes(i.cat) || cafe.today.ids.includes(i.id)));
const cafeSoldNow = i => cafeChg.kind !== "pre" && CAFE_SUPPLY.includes(i.cat) && cafe.today.sold.includes(i.id);
function cafePickItem(id) {
  const it = cafe.items.find(i => i.id === id), opts = {};
  for (const o of it.opts) if (o.c.length === 1) opts[o.n] = o.c[0];
  cafeChg.pick = { it, size: it.sizes[0]?.n || "", opts };
  if (it.sizes.length < 2 && it.opts.every(o => opts[o.n])) return cafePickAdd();   // 沒東西要選就直接加
  cafePick(cafeChg.pick);
}
function cafePickSet(k, i, j) {
  const p = cafeChg.pick;
  if (k === "size") p.size = p.it.sizes[i].n; else p.opts[p.it.opts[i].n] = p.it.opts[i].c[j];
  drawChange();
}
function cafePickAdd() {
  const { it, size, opts } = cafeChg.pick, s = it.sizes.find(x => x.n === size);
  const l = { id: it.id, name: it.name, size, opts: it.opts.map(o => opts[o.n]), price: s ? s.p : it.price, qty: 1, send: opts };
  const same = x => x.id === l.id && (x.size || "") === size && x.price === l.price && (x.opts || []).join() === l.opts.join();
  const i = cafeChg.items.findIndex(same), a = cafeChg.add.find(same);   // 單子上已經有一樣的就加一份,不另外多一行
  if (i >= 0 && cafeChg.qty[i] < 20) cafeChg.qty[i]++; else if (a) a.qty = Math.min(20, a.qty + 1); else cafeChg.add.push(l);
  cafePick(null);
}
function drawPickItem() {
  const { it, size, opts } = cafeChg.pick, dlg = document.getElementById("cafeChgDlg");
  if (!it) {
    const list = cafe.items.filter(cafeCanAdd);
    dlg.innerHTML = `<h3>加品項 <small>${cafeEsc(cafeChg.title)}</small></h3>
      ${Object.keys(CAFE_CAT_NAME).map(cat => { const l = list.filter(i => i.cat === cat); return l.length ? `<h4 class="chg-cat">${CAFE_CAT_NAME[cat]}</h4><div class="chg-menu">${l.map(i => `<button type="button" ${cafeSoldNow(i) ? "disabled" : ""} onclick="cafePickItem(${i.id})"><b>${cafeEsc(i.name)}</b><small>${cafeSoldNow(i) ? "售完" : cafeMoney(i.price) + (i.sizes.length > 1 ? " 起" : "")}</small>${cafeSetOf(i).length ? `<small>${cafeSetOf(i).map(cafeEsc).join("<br>")}</small>` : ""}</button>`).join("")}</div>` : ""; }).join("") || `<div class="status">目前沒有可以加的品項</div>`}
      <div class="chg-foot stick"><button type="button" class="btn btn-secondary" onclick="cafePick(null)">← 返回</button></div>`;
    return;
  }
  const forced = it.sizes.find(s => s.n === size)?.f || [];   // 規格鎖住的選項(例:一壺只有熱的)
  for (const o of it.opts) { const f = forced.find(c => o.c.includes(c)); if (f) opts[o.n] = f; }
  const miss = it.opts.filter(o => !o.c.includes(opts[o.n])).map(o => o.n);
  const chip = (on, lock, fn, name) => `<button type="button" aria-pressed="${on}" ${lock ? "disabled" : ""} onclick="${fn}">${name}</button>`;
  dlg.innerHTML = `<h3>${cafeEsc(it.name)}</h3>
    ${it.sizes.length ? `<h4 class="chg-cat">規格</h4><div class="chg-chips">${it.sizes.map((s, i) => chip(s.n === size, false, `cafePickSet('size',${i})`, `${cafeEsc(s.n)} ${cafeMoney(s.p)}`)).join("")}</div>` : ""}
    ${it.opts.map((o, i) => `<h4 class="chg-cat">${cafeEsc(o.n)}</h4><div class="chg-chips">${o.c.map((c, j) => chip(opts[o.n] === c, forced.some(f => o.c.includes(f)) && !forced.includes(c), `cafePickSet('opt',${i},${j})`, cafeEsc(c))).join("")}</div>`).join("")}
    <div class="chg-foot"><button type="button" class="btn btn-secondary" onclick="cafePick({})">← 返回</button>
      <button type="button" class="btn btn-primary" ${miss.length ? "disabled" : ""} onclick="cafePickAdd()">${miss.length ? `請選${cafeEsc(miss.join("、"))}` : "加入"}</button></div>`;
}
async function cafeChgSave(btn) {
  btn.disabled = true;
  const { id, items, qty, add } = cafeChg;
  const put = o => [...cafe.orders, ...(cafeLog?.orders || [])].filter(x => x.id === id).forEach(x => Object.assign(x, o));
  try {
    put((await cafeCall({ action: "edit", id, was: items.map(l => l.qty), qty, add: add.map(l => ({ id: l.id, size: l.size, opts: l.send, qty: l.qty })) })).order);
    document.getElementById("cafeChgDlg").close();
  } catch (e) {
    if (e.data?.order) { const o = e.data.order; put(o); cafeChg = { ...cafeChg, items: o.items, off: !!o.off, qty: o.items.map(l => l.qty) }; }
    drawChange(e.message);
  }
  renderCafe();
}

// ----- 印明細(隱倉專用出單機:紙 58mm、可印 48mm = 384 點,沒有切刀用手撕) -----
// 尺寸在三個地方要一起改:這裡、cafeReceiptCanvas(iPhone 的 PDF、安卓一鍵列印)、cafe-admin.css 的 #cafeReceipt
const CAFE_PAPER = 48;
// 直接印這一頁(列印時只留 #cafeReceipt),不開新視窗,全螢幕出單畫面也能印。
// 紙張高度照內容量出來,印完就切,不會拖一長條白紙。
const cafePayText = o => o.status === "已取消" ? "已取消" : o.kind === "pre" ? (o.status === "已取貨" ? `已付款${o.pay ? `・${o.pay}` : ""}` : "取貨時付款") : o.status === "待結帳" ? "未結帳" : `已結帳${o.pay ? `・${o.pay}` : ""}`;
function cafeReceiptHtml(o) {
  const row = (k, v) => v ? `<div class="kv"><span>${k}</span><b>${v}</b></div>` : "";
  const n = o.items.reduce((s, l) => s + l.qty, 0);
  return `<div class="shop">隱倉咖啡</div><div class="sub">${o.kind === "pre" ? "預訂明細" : "點餐明細"}</div>
    <div class="top"><span class="kind">${CAFE_KIND_NAME[o.kind]}</span><span class="no">${cafeEsc(o.no)}</span></div>
    ${o.kind === "dine" ? row("桌號", `第 ${cafeEsc(o.table)} 桌`) + row("人數", `${cafeEsc(o.people)} 位`) : ""}
    ${o.kind === "take" ? row("手機後三碼", cafeEsc(o.tail)) : ""}
    ${o.kind === "pre" ? row("取貨", cafePickup(o.pickup)) + row("姓名", cafeEsc(o.name)) + row("電話", cafeEsc(o.phone)) : ""}
    ${row("下單時間", cafeEsc(o.at.slice(5, 16)))}
    <div class="its">${o.items.map(l => `<div class="it"><span class="n">${cafeEsc(l.name)}</span><span class="q">×${l.qty}</span><span class="p">${cafeMoney(l.price * l.qty)}</span>${cafeSubHtml(l)}</div>`).join("")}</div>
    ${o.note ? `<div class="memo">備註：${cafeEsc(o.note)}</div>` : ""}
    ${o.off ? `<div class="kv offs"><span>小計</span><b>${cafeMoney(o.total + o.off)}</b></div><div class="kv"><span>9 折優惠</span><b>-${cafeMoney(o.off)}</b></div>` : ""}
    <div class="sum"><span>合計 ${n} 項</span><b>${cafeMoney(o.total)}</b></div>
    <div class="pay">${cafePayText(o)}</div>
    <div class="foot">本明細非統一發票</div>`;
}
// iPhone / iPad 專用:出單機不支援 AirPrint,window.print() 印不到(還會跳「已阻擋自動列印」),
// 改成產一張 48mm 寬的 PDF 直接丟到分享選單(不用下載),由出單機的 App 印。安卓、電腦照舊直接列印。
// 明細畫成圖再包進 PDF:不用載字型,中文不會掉字。iPadOS 的 UA 會假裝成 Mac,要另外看觸控點數。
const CAFE_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
function cafeReceiptCanvas(o) {
  const MM = 16, PT = MM * 25.4 / 72, W = CAFE_PAPER * MM, L = 1.5 * MM, R = W - 1.5 * MM;   // 16 點/mm = 出單機 203dpi 的兩倍
  const cv = document.createElement("canvas"), c = cv.getContext("2d");
  const font = (pt, w = 500) => { c.font = `${w} ${pt * PT}px "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`; };
  const wrap = (t, max) => {
    const out = []; let s = "";
    for (const ch of String(t)) {
      if (ch === "\n") { out.push(s); s = ""; }
      else if (s && c.measureText(s + ch).width > max) { out.push(s); s = ch.trim(); }
      else s += ch;
    }
    return [...out, s];
  };
  const draw = () => {
    let y = 3 * MM;
    c.fillStyle = c.strokeStyle = "#000"; c.textBaseline = "middle";
    const put = (t, x, h, align = "left") => { c.textAlign = align; c.fillText(t, x, y + h / 2); };   // 畫在 y ~ y+h 的中間
    const line = (w, dash) => { c.lineWidth = w * MM; c.setLineDash(dash ? [MM, MM * .7] : []); c.beginPath(); c.moveTo(L, y); c.lineTo(R, y); c.stroke(); c.setLineDash([]); };
    const row = (k, v) => {
      if (!v) return;
      font(10.5); const kw = c.measureText(k).width, h = 5.4 * MM; put(k, L, h);
      font(10.5, 700); for (const t of wrap(v, R - L - kw - 2 * MM)) { put(t, R, h, "right"); y += h; }
    };
    font(16, 700); put("隱倉咖啡", W / 2, 7.5 * MM, "center"); y += 7.5 * MM;
    font(10.5); put(o.kind === "pre" ? "預訂明細" : "點餐明細", W / 2, 6 * MM, "center"); y += 8 * MM;
    line(.5); font(16, 700); put(CAFE_KIND_NAME[o.kind], L, 11 * MM); font(24, 700); put(o.no, R, 11 * MM, "right"); y += 11 * MM; line(.5); y += 2 * MM;
    if (o.kind === "dine") { row("桌號", `第 ${o.table} 桌`); row("人數", `${o.people} 位`); }
    if (o.kind === "take") row("手機後三碼", o.tail);
    if (o.kind === "pre") { row("取貨", cafePickup(o.pickup)); row("姓名", o.name); row("電話", o.phone); }
    row("下單時間", o.at.slice(5, 16));
    y += 2 * MM; line(.3, true);
    for (const l of o.items) {
      y += 1.2 * MM; font(10.5, 700);
      const price = cafeMoney(l.price * l.qty), qty = `×${l.qty}`;
      const qx = R - Math.max(10.5 * MM, c.measureText(price).width) - MM, max = qx - c.measureText(qty).width - MM - L;   // 金額長就往左讓
      put(price, R, 5.4 * MM, "right"); put(qty, qx, 5.4 * MM, "right"); c.textAlign = "left";
      font(10, 700);   // 品名小一點,「招牌經典組合 1」才排得進一行
      for (const t of wrap(l.name, max)) { put(t, L, 5.4 * MM); y += 5.4 * MM; }
      for (const sub of cafeSubs(l)) { font(9.5); for (const t of wrap(sub, R - L)) { put(t, L, 4.8 * MM); y += 4.8 * MM; } }
      y += 1.2 * MM; line(.3, true);
    }
    if (o.note) {
      y += 2 * MM; font(10.5, 700);
      const ls = wrap(`備註：${o.note}`, R - L - 4 * MM), h = (ls.length * 6 + 3) * MM;
      c.lineWidth = .4 * MM; c.strokeRect(L, y, R - L, h); y += 1.5 * MM;
      for (const t of ls) { put(t, L + 2 * MM, 6 * MM); y += 6 * MM; }
      y += 1.5 * MM;
    }
    if (o.off) { y += 2 * MM; row("小計", cafeMoney(o.total + o.off)); row("9 折優惠", "-" + cafeMoney(o.off)); }
    y += 2 * MM; font(10.5, 700); put(`合計 ${o.items.reduce((s, l) => s + l.qty, 0)} 項`, L, 9 * MM);
    font(18, 700); put(cafeMoney(o.total), R, 9 * MM, "right"); y += 9 * MM;
    font(10.5, 700); put(cafePayText(o), R, 6 * MM, "right"); y += 9 * MM;
    font(9); put("本明細非統一發票", W / 2, 5 * MM, "center");
    return y + 13 * MM;   // 最後留白到撕紙的地方
  };
  cv.width = W; cv.height = 10;
  const h = Math.max(80 * MM, Math.ceil(draw()));   // 先跑一次量高度,再真的畫
  cv.height = h; c.fillStyle = "#fff"; c.fillRect(0, 0, W, h); draw();
  return cv;
}
function cafeReceiptPdf(o) {
  const cv = cafeReceiptCanvas(o), jpg = atob(cv.toDataURL("image/jpeg", .92).split(",")[1]);
  const w = (CAFE_PAPER * 72 / 25.4).toFixed(2), h = (CAFE_PAPER * 72 / 25.4 * cv.height / cv.width).toFixed(2), paint = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
  let s = "%PDF-1.4\n"; const at = [];
  ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>`,
    `<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n${jpg}\nendstream`,
    `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`,
  ].forEach((b, i) => { at.push(s.length); s += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${at.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return new File([Uint8Array.from(s, ch => ch.charCodeAt(0))], `隱倉明細_${o.no}.pdf`, { type: "application/pdf" });
}
// 從按下去到 share() 全程同步:iOS 只准在按的當下叫分享選單
function cafeSharePdf(o) {
  const f = cafeReceiptPdf(o);
  const open = () => { const u = URL.createObjectURL(f); if (!window.open(u, "_blank")) location.href = u; setTimeout(() => URL.revokeObjectURL(u), 60000); };
  if (!navigator.canShare?.({ files: [f] })) return open();
  navigator.share({ files: [f] }).catch(e => { if (e.name !== "AbortError") open(); });   // AbortError = 使用者自己關掉
}
// 安卓平板:明細轉成點陣圖直接交給 RawBT 這個 App 印,不跳列印設定(網頁自己不能略過列印畫面)。
// 網址格式照 RawBT 作者的範例 github.com/402d/rawbt.402d.ru;內容是出單機指令(ESC/POS)。
// 平板的 Chrome 預設「電腦版網站」時 UA 沒有 Android,要另外看 Linux + 觸控。每台裝置可在齒輪(設定)開關。
const CAFE_ANDROID = /Android/.test(navigator.userAgent) || (/Linux/.test(navigator.userAgent) && navigator.maxTouchPoints > 0);
const cafeDirect = () => CAFE_ANDROID && localStorage.getItem("cafe_direct_print") !== "off";
function cafeDirectToggle() {
  localStorage.setItem("cafe_direct_print", cafeDirect() ? "off" : "on");
  renderSettings();
}
function cafeRawBytes(o) {
  const src = cafeReceiptCanvas(o), W = CAFE_PAPER * 8, H = Math.round(src.height * W / src.width), B = W / 8;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const c = cv.getContext("2d"); c.imageSmoothingQuality = "high"; c.drawImage(src, 0, 0, W, H);
  const px = c.getImageData(0, 0, W, H).data, bits = new Uint8Array(B * H);
  let last = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4] < 160) { bits[y * B + (x >> 3)] |= 128 >> (x & 7); last = y; }
  const out = [27, 64];   // 重設
  for (let y = 0; y <= last; y += 128) {   // 分段送,一次太長小台出單機會吃不下
    const n = Math.min(128, last + 1 - y);
    out.push(29, 118, 48, 0, B, 0, n, 0, ...bits.subarray(y * B, (y + n) * B));
  }
  out.push(27, 74, 104);   // 走紙 13mm 到撕紙的地方
  return out;
}
function cafeRawPrint(o) {
  const b64 = btoa(cafeRawBytes(o).map(n => String.fromCharCode(n)).join(""));
  location.href = `intent:base64,${b64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}
function cafePrint(id) {
  const o = cafe.orders.find(x => x.id === id) || cafeLog?.orders.find(x => x.id === id);
  if (!o) return;
  if (CAFE_IOS) return cafeSharePdf(o);
  if (cafeDirect()) return cafeRawPrint(o);
  let el = document.getElementById("cafeReceipt"), page = document.getElementById("cafeReceiptPage");
  if (!el) {
    el = document.createElement("div"); el.id = "cafeReceipt"; el.setAttribute("aria-hidden", "true"); document.body.append(el);
    page = document.createElement("style"); page.id = "cafeReceiptPage"; document.head.append(page);
  }
  el.innerHTML = cafeReceiptHtml(o);
  // 高度至少 80mm:比寬度短的話瀏覽器會當成橫式轉 90 度
  const mm = Math.max(80, Math.ceil(el.getBoundingClientRect().height * 25.4 / 96) + 2);
  page.textContent = `@page { size: ${CAFE_PAPER}mm ${mm}mm; margin: 0; }`;
  window.print();
}

// ----- 出單畫面(平板) -----
async function cafeOpenKds() {
  cafeKds = true;
  try { cafeAudio = cafeAudio || new (window.AudioContext || window.webkitAudioContext)(); cafeAudio.resume(); } catch (e) {}   // 要有人按一下才能出聲,就是這一下
  document.body.classList.add("cafe-kds-on");
  document.getElementById("cafeKds").hidden = false;
  try { await document.documentElement.requestFullscreen?.(); } catch (e) {}
  try { cafeWake = await navigator.wakeLock?.request("screen"); } catch (e) {}
  cafeStartPoll();
  renderKds();
}
function cafeCloseKds() {
  cafeKds = false;
  document.body.classList.remove("cafe-kds-on");
  document.getElementById("cafeKds").hidden = true;
  try { document.fullscreenElement && document.exitFullscreen(); } catch (e) {}
  try { cafeWake?.release(); } catch (e) {}
  cafeWake = null;
}
// 螢幕鎖在切回來時會被系統放掉,要再要一次
document.addEventListener("visibilitychange", async () => {
  if (cafeKds && !document.hidden) { try { cafeWake = await navigator.wakeLock?.request("screen"); } catch (e) {} cafeNews(); }
});
function renderKds() {
  if (!cafe) return;
  const shop = cafe.orders.filter(o => o.kind !== "pre" && !CAFE_DONE.includes(o.status)).sort((a, b) => a.id - b.id);
  const pre = cafe.orders.filter(o => o.kind === "pre" && (o.status === "待確認" || (o.status === "已確認" && o.pickup.slice(0, 10) === cafeToday())));
  document.getElementById("cafeKdsBody").innerHTML = `
    <div class="kds-head"><b>隱倉 出單</b><span>${cafe.now.slice(11, 16)} 更新</span>
      <button class="btn btn-secondary" onclick="loadCafe(true)">↻</button><button class="btn btn-secondary" onclick="cafeCloseKds()">關閉</button></div>
    <div class="kds-grid">${shop.map(o => cafeOrderCard(o, true)).join("") || `<p class="kds-empty">目前沒有單</p>`}</div>
    ${pre.length ? `<h3 class="kds-h">預訂(待確認／今天取貨)</h3><div class="kds-grid">${pre.map(o => cafeOrderCard(o, true)).join("")}</div>` : ""}`;
}
// 新單通知(推播):開了之後平板鎖著、後台沒開也會跳。接收在 yincang-sw.js,發送在 functions/_push.js
let cafePush = false;
const CAFE_PUSH_OK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const cafeSub64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function cafePushSub() {
  const reg = await navigator.serviceWorker.getRegistration("/yincang");
  return reg ? reg.pushManager.getSubscription() : null;
}
async function cafePushInit() {   // 開後台時:這台之前開過就重新登記一次
  if (!CAFE_PUSH_OK || !cafeKey()) return;
  try {
    const sub = await cafePushSub();
    if (!sub || Notification.permission !== "granted") return;
    await cafeCall({ action: "push-on", sub });
    cafePush = true; renderSettings();
  } catch (e) { console.warn("新單通知:", e.message); }
}
async function cafePushToggle() {
  if (!CAFE_PUSH_OK) return alert("這個瀏覽器不支援新單通知，請用 Chrome 開");
  try {
    if (cafePush) {
      const sub = await cafePushSub();
      if (sub) { await cafeCall({ action: "push-off", endpoint: sub.endpoint }); await sub.unsubscribe(); }
      cafePush = false;
      setStatus("cafeSetMsg", "success", "✓ 新單通知已關閉");
    } else {
      if (await Notification.requestPermission() !== "granted") return alert("通知被擋住了。\n請按網址左邊的圖示 → 權限 → 通知 → 允許，再按一次。");
      setStatus("cafeSetMsg", "loading", "開啟通知中…");
      const { pub } = await cafeCall({ action: "push-key" });
      await navigator.serviceWorker.register("/yincang-sw.js", { scope: "/yincang" });
      const reg = await new Promise((ok, no) => {   // 等到真的啟用才能訂閱
        const t0 = Date.now(), look = async () => { const r = await navigator.serviceWorker.getRegistration("/yincang"); r?.active ? ok(r) : Date.now() - t0 > 10000 ? no(new Error("通知啟動逾時，請再按一次")) : setTimeout(look, 100); };
        look();
      });
      const old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cafeSub64(pub) });
      await cafeCall({ action: "push-on", sub, test: true });
      cafePush = true;
      setStatus("cafeSetMsg", "success", "✓ 新單通知已開啟");
    }
  } catch (e) { setStatus("cafeSetMsg", "error", "✗ " + e.message); }
  renderSettings();
}

// ----- 今日供應(蛋糕、披薩、飲品) -----
// 預設全部都有,沒有的點一下關掉;設定一直保留,隔天不會自動重置(使用者 2026-12-22 要求)
const CAFE_SUPPLY = ["cake", "pizza", "drink"];
const cafeSupplyItems = () => cafe.items.filter(i => CAFE_SUPPLY.includes(i.cat) && i.on && i.price != null);
function cafeCakesHtml() {
  const t = cafe.today;
  const all = cafeSupplyItems();
  const card = i => {
    const on = t.ids.includes(i.id), sold = t.sold.includes(i.id);
    return `<div class="cafe-cake${on ? " on" : ""}${sold ? " sold" : ""}">
      <button type="button" class="pick" onclick="cafeToggleCake(${i.id})">${cafeImg(i.photo)}<span class="nm">${cafeEsc(i.name)}</span><span class="mk">${on ? (sold ? "售完" : "✓ 有") : "沒有"}</span></button>
      ${on ? `<button type="button" class="btn btn-secondary sold-btn" onclick="cafeToggleSold(${i.id})">${sold ? "取消售完" : "售完"}</button>` : ""}
    </div>`;
  };
  return `${CAFE_SUPPLY.map(cat => {
      const list = all.filter(i => i.cat === cat);
      if (!list.length) return "";
      const ids = list.map(i => i.id), offNow = ids.filter(id => t.off.includes(id));
      const n = ids.filter(id => t.ids.includes(id)).length;
      return `<h3 class="cafe-h">${CAFE_CAT_NAME[cat]} <small>有 ${n}／${ids.length} 款${t.sold.some(id => ids.includes(id)) ? `,售完 ${t.sold.filter(id => ids.includes(id)).length}` : ""}</small></h3>
        <div class="cafe-bar">
          <button class="btn btn-secondary" onclick="cafeSaveToday(${JSON.stringify(t.off.filter(id => !ids.includes(id)))},${JSON.stringify(t.sold.filter(id => !ids.includes(id)))})">${CAFE_CAT_NAME[cat]}全部都有</button>
          <button class="btn btn-secondary" onclick="cafeSaveToday(${JSON.stringify([...new Set([...t.off, ...ids])])},${JSON.stringify(t.sold.filter(id => !ids.includes(id)))})">${CAFE_CAT_NAME[cat]}全部沒有</button></div>
        <div class="cafe-cakes">${list.map(card).join("")}</div>`;
    }).join("")}`;
}
function cafeToggleCake(id) {
  const t = cafe.today;
  const off = t.off.includes(id) ? t.off.filter(x => x !== id) : [...t.off, id];
  cafeSaveToday(off, t.sold.filter(x => x !== id || !off.includes(id)));
}
function cafeToggleSold(id) {
  const t = cafe.today;
  cafeSaveToday(t.off, t.sold.includes(id) ? t.sold.filter(x => x !== id) : [...t.sold, id]);
}
async function cafeSaveToday(off, sold) {
  const before = cafe.today;
  const all = cafeSupplyItems().map(i => i.id);
  const ids = all.filter(id => !off.includes(id));
  cafe.today = { ...before, off, ids, sold: sold.filter(id => ids.includes(id)) };
  renderCafe();
  try { cafe.today = (await cafeCall({ action: "today", off, sold })).today; setStatus("cafeStatus", "success", "✓ 供應已更新"); }
  catch (e) { cafe.today = before; setStatus("cafeStatus", "error", "✗ " + e.message); }
  renderCafe();
}

// ----- 商品管理 -----
function cafeItemsHtml() {
  return `<div class="cafe-bar"><button class="btn btn-primary" onclick="cafeEdit()">+ 新增品項</button></div>
    ${Object.keys(CAFE_CAT_NAME).map(cat => {
      const list = cafe.items.filter(i => i.cat === cat);
      if (!list.length) return "";
      return `<h3 class="cafe-h">${CAFE_CAT_NAME[cat]} <small>${list.length}</small></h3><div class="cafe-items">${list.map((i, k) => `
        <div class="cafe-item${i.on ? "" : " off"}">
          ${cafeImg(i.photo)}
          <div class="tx"><b>${cafeEsc(i.name)}</b><small>${i.price == null ? '<span class="warn">未定價</span>' : cafeMoney(i.price) + (i.sizes.length > 1 ? " 起" : "")}・${CAFE_WHERE_NAME[i.where]}${i.tags.length ? "・" + i.tags.map(cafeEsc).join("、") : ""}</small>${cafeSetOf(i).length ? `<small class="set">${cafeEsc(cafeSetOf(i).join("、"))}</small>` : ""}</div>
          <div class="ops">
            <button class="btn btn-secondary" title="往上" ${k ? "" : "disabled"} onclick="cafeMove(${i.id},-1)">↑</button>
            <button class="btn btn-secondary" title="往下" ${k < list.length - 1 ? "" : "disabled"} onclick="cafeMove(${i.id},1)">↓</button>
            <button class="btn btn-secondary" onclick="cafeQuickOn(${i.id})">${i.on ? "下架" : "上架"}</button>
            <button class="btn btn-secondary" onclick="cafeEdit(${i.id})">編輯</button>
          </div></div>`).join("")}</div>`;
    }).join("")}`;
}

async function cafeQuickOn(id) {
  const it = cafe.items.find(i => i.id === id);
  await cafeSaveItem({ ...it, on: !it.on });
}
async function cafeMove(id, d) {
  const it = cafe.items.find(i => i.id === id);
  const list = cafe.items.filter(i => i.cat === it.cat);
  const k = list.indexOf(it);
  [list[k], list[k + d]] = [list[k + d], list[k]];
  const order = Object.keys(CAFE_CAT_NAME).flatMap(c => c === it.cat ? list : cafe.items.filter(i => i.cat === c));
  cafe.items = order;
  renderCafe();
  try { await cafeCall({ action: "sort", ids: order.map(i => i.id) }); } catch (e) { setStatus("cafeStatus", "error", "✗ " + e.message); }
}
async function cafeSaveItem(item) {
  try {
    const d = await cafeCall({ action: "item", item });
    cafe.items = d.items;
    setStatus("cafeStatus", "success", `✓ 「${item.name}」已儲存`);
    renderCafe();
    return true;
  } catch (e) { alert(e.message); return false; }
}

// 規格、選項用文字編輯:一行一個
// 規格:「一杯 110」「一壺 160 熱」(最後面的字 = 選這個規格時鎖住的選項)
// 選項:「溫度:冰,熱」
const cafeSizesText = s => s.map(x => [x.n, x.p, ...(x.f || [])].join(" ")).join("\n");
const cafeOptsText = o => o.map(x => `${x.n}:${x.c.join(",")}`).join("\n");
function cafeParseSizes(t) {
  return t.split("\n").map(l => l.trim().split(/\s+/)).filter(a => a[0]).map(([n, p, ...f]) => {
    if (!/^\d+$/.test(p || "")) throw new Error(`規格「${n}」後面要寫價格,例如:一杯 110`);
    return { n, p: Number(p), ...(f.length ? { f } : {}) };
  });
}
function cafeParseOpts(t) {
  return t.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.split(/[::]/);
    if (m.length < 2) throw new Error(`選項要寫成「溫度:冰,熱」`);
    return { n: m[0].trim(), c: m.slice(1).join(":").split(/[,,、]/).map(s => s.trim()).filter(Boolean) };
  });
}

let cafeEditing = null;
function cafeEdit(id) {
  const it = id ? cafe.items.find(i => i.id === id) : { cat: "cake", where: "both", name: "", en: "", price: "", tags: [], desc: "", photo: "", sizes: [], opts: [], on: true };
  cafeEditing = { ...it };
  const dlg = document.getElementById("cafeEditDlg");
  const extra = it.tags.filter(t => !CAFE_TAGS.includes(t));
  dlg.querySelector("form").innerHTML = `
    <h3>${id ? "編輯品項" : "新增品項"}</h3>
    <div class="cafe-form">
      <label>分類<select name="cat">${Object.entries(CAFE_CAT_NAME).map(([k, v]) => `<option value="${k}" ${k === it.cat ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label>販售方式<select name="where">${Object.entries(CAFE_WHERE_NAME).map(([k, v]) => `<option value="${k}" ${k === it.where ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="wide">名稱<input name="name" maxlength="40" value="${cafeEsc(it.name)}" required></label>
      <label class="wide">英文名稱<input name="en" maxlength="80" value="${cafeEsc(it.en)}"></label>
      <label>價格<input name="price" inputmode="numeric" value="${it.price ?? ""}" placeholder="有規格的可不填"></label>
      <label class="chk"><input type="checkbox" name="on" ${it.on ? "checked" : ""}> 上架</label>
      <fieldset class="wide"><legend>標記</legend>${CAFE_TAGS.map(t => `<label class="chk"><input type="checkbox" name="tag" value="${t}" ${it.tags.includes(t) ? "checked" : ""}> ${t}</label>`).join("")}
        <input name="tagx" placeholder="其他，用逗號分開" value="${cafeEsc(extra.join(","))}"></fieldset>
      <label class="wide">說明<input name="desc" maxlength="120" value="${cafeEsc(it.desc)}" placeholder="例如:六吋・使用在地蜂農蜂蜜"></label>
      <label>規格(一行一個,選填)<textarea name="sizes" rows="3" placeholder="一杯 110&#10;一壺 160 熱">${cafeEsc(cafeSizesText(it.sizes))}</textarea></label>
      <label>選項(一行一個,選填)<textarea name="opts" rows="3" placeholder="溫度:冰,熱&#10;甜度:半糖,全糖">${cafeEsc(cafeOptsText(it.opts))}</textarea></label>
      <div class="wide photo"><img id="cafeEditImg" src="${cafeEsc(cafePhoto(it.photo))}" alt="" ${it.photo ? "" : "hidden"}>
        <label class="btn btn-secondary">上傳照片<input type="file" accept="image/*" hidden onchange="cafeUpload(this)"></label>
        ${it.photo ? `<button type="button" class="btn btn-secondary" onclick="cafeEditing.photo='';document.getElementById('cafeEditImg').hidden=true">拿掉照片</button>` : ""}</div>
    </div>
    <p id="cafeEditErr" class="cafe-err" hidden></p>
    <div class="cafe-form-foot">
      ${id ? `<button type="button" class="btn btn-secondary danger" onclick="cafeDelete(${id})">刪除</button>` : ""}
      <span style="flex:1"></span>
      <button type="button" class="btn btn-secondary" onclick="this.closest('dialog').close()">取消</button>
      <button class="btn btn-primary" value="ok">儲存</button>
    </div>`;
  dlg.showModal();
}
async function cafeEditSubmit(e) {
  e.preventDefault();
  const f = e.target, err = document.getElementById("cafeEditErr");
  try {
    const tags = [...f.querySelectorAll('[name="tag"]:checked')].map(x => x.value).concat(f.tagx.value.split(/[,,、]/).map(s => s.trim()).filter(Boolean));
    const item = { ...cafeEditing, cat: f.cat.value, where: f.where.value, name: f.name.value.trim(), en: f.en.value.trim(), price: f.price.value.trim(), tags, desc: f.desc.value.trim(),
      sizes: cafeParseSizes(f.sizes.value), opts: cafeParseOpts(f.opts.value), on: f.on.checked };
    if (!item.name) throw new Error("請填名稱");
    if (item.price !== "" && !/^\d+$/.test(item.price)) throw new Error("價格只能填數字");
    if (item.on && item.price === "" && !item.sizes.length) throw new Error("還沒填價格，不能上架");
    if (await cafeSaveItem(item)) f.closest("dialog").close();
  } catch (ex) { err.textContent = ex.message; err.hidden = false; }
}
async function cafeDelete(id) {
  const it = cafe.items.find(i => i.id === id);
  if (!confirm(`確定刪除「${it.name}」?\n暫時不賣用「下架」就好`)) return;
  try { cafe.items = (await cafeCall({ action: "item-del", id })).items; document.getElementById("cafeEditDlg").close(); renderCafe(); }
  catch (e) { alert(e.message); }
}
// 照片在瀏覽器先縮成 900px 寬的 webp(不支援就 jpeg),再傳上去
async function cafeUpload(input) {
  const file = input.files[0];
  if (!file) return;
  try {
    const img = await createImageBitmap(file);
    const s = Math.min(1, 900 / img.width);
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let data = c.toDataURL("image/webp", .8);
    if (!data.startsWith("data:image/webp")) data = c.toDataURL("image/jpeg", .82);
    const { photo } = await cafeCall({ action: "photo", data });
    cafeEditing.photo = photo;
    const el = document.getElementById("cafeEditImg");
    el.src = cafePhoto(photo); el.hidden = false;
  } catch (e) { alert("照片上傳失敗:" + e.message); }
  input.value = "";
}

// ----- 桌號 QR -----
function cafeQrHtml() {
  return `<div class="cafe-bar"><label>桌號 <input id="cafeQrTables" value="${cafeEsc(localStorage.getItem("cafeQrTables") || "1-10")}" size="14" placeholder="1-10 或 1,2,A1"></label>
      <button class="btn btn-primary" onclick="cafePrintQr()">產生並列印</button></div>`;
}
function cafeTables(s) {
  return s.split(/[,,\s]+/).flatMap(x => { const m = /^(\d+)-(\d+)$/.exec(x); return m ? Array.from({ length: Math.max(0, m[2] - m[1] + 1) }, (_, i) => String(+m[1] + i)) : x ? [x] : []; }).slice(0, 60);
}
async function cafePrintQr() {
  const v = document.getElementById("cafeQrTables").value;
  try { localStorage.setItem("cafeQrTables", v); } catch (e) {}
  if (!window.qrcode) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js"; s.onload = ok; s.onerror = () => no(new Error("QR 產生器載入失敗")); document.head.append(s); });
  const svg = url => { const q = qrcode(0, "M"); q.addData(url); q.make(); return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }); };
  const cards = [...cafeTables(v).map(t => ({ big: t, small: "內用桌號", sub: "掃描點餐・點好再到櫃台結帳", url: `${CAFE_SITE}cafe.html?t=${encodeURIComponent(t)}` })),
    { big: "外帶", small: "", sub: "掃描點餐・填手機後三碼", url: `${CAFE_SITE}cafe.html?m=take` },
    { big: "預訂", small: "", sub: "事先預訂・指定時間取貨", url: `${CAFE_SITE}cafe.html?m=pre` }];
  const w = window.open("", "_blank");
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>隱倉 桌號 QR</title><style>
    @page { size: A4; margin: 10mm; } body { margin: 0; font-family: "Noto Serif TC", serif; }
    .g { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
    .c { border: 1.5px solid #111; border-radius: 4mm; padding: 6mm; text-align: center; break-inside: avoid; height: 122mm; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .c img.l { width: 16mm; } .c small { font-size: 11pt; letter-spacing: .2em; } .c b { font-size: 40pt; line-height: 1.1; }
    .c .q { width: 58mm; height: 58mm; margin: 3mm 0; } .c .q svg { width: 100%; height: 100%; } .c p { margin: 0; font-size: 11pt; }
  </style></head><body><div class="g">${cards.map(c => `<div class="c"><img class="l" src="${CAFE_SITE}img/cafe/logo.png" alt=""><small>${c.small}</small><b>${cafeEsc(c.big)}</b><div class="q">${svg(c.url)}</div><p>${c.sub}</p></div>`).join("")}</div>
    <script>window.onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

// ----- 營業紀錄 -----
let cafeLog = null, cafeLogAt = null;   // cafeLogAt = 畫面上選的起訖日(還沒按查詢也要記住,新單進來重畫才不會跳掉)
const cafeDayAdd = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
function cafeLogRanges() {
  const t = cafeToday(), wd = (new Date(t).getUTCDay() + 6) % 7, m1 = t.slice(0, 8) + "01", pe = cafeDayAdd(m1, -1);   // 一週從週一開始
  return [["今天", t, t], ["昨天", cafeDayAdd(t, -1), cafeDayAdd(t, -1)], ["本週", cafeDayAdd(t, -wd), t], ["本月", m1, t], ["上個月", pe.slice(0, 8) + "01", pe]];
}
function cafeLogHtml() {
  const at = cafeLogAt || { from: cafeToday(), to: cafeToday() };
  let body = `<p class="cafe-empty">請選日期</p>`;
  if (cafeLog) {
    const { from, to } = cafeLog, many = from !== to, md = d => `${+d.slice(5, 7)}/${+d.slice(8)}(${"日一二三四五六"[new Date(d).getUTCDay()]})`;
    const ok = cafeLog.orders.filter(o => o.paid && o.paid.slice(0, 10) >= from && o.paid.slice(0, 10) <= to && o.status !== "已取消");   // 這段時間真的收到錢的單
    const days = many ? [...new Set(ok.map(o => o.paid.slice(0, 10)))].sort() : [];
    const all = cafeLog.orders.slice(-100).reverse();   // 單子太多畫面會卡,只列最近 100 張(金額是全部都算)
    const sum = {};
    ok.forEach(o => o.items.forEach(l => { const k = l.name + (l.size ? `(${l.size})` : ""); sum[k] = sum[k] || { n: 0, $: 0 }; sum[k].n += l.qty; sum[k].$ += l.qty * l.price; }));
    const offs = ok.reduce((s, o) => s + (o.off || 0), 0);
    const by = k => cafeSum(ok.filter(o => (k === "pre") === (o.kind === "pre")));
    const pays = [...CAFE_PAYS, ""].map(p => [p || "未記錄", ok.filter(o => o.pay === p)]).filter(([p, l]) => l.length || p !== "未記錄");
    body = `<h3 class="cafe-log-t">${from.slice(0, 4)}/${md(from)}${many ? ` ～ ${to.slice(0, 4) === from.slice(0, 4) ? "" : to.slice(0, 4) + "/"}${md(to)}` : ""}</h3>
      <table class="cafe-table cafe-day"><thead><tr><th>收款</th><th>張數</th><th>金額</th></tr></thead><tbody>${pays.map(([p, l]) => `<tr><td>${p}</td><td>${l.length}</td><td>${cafeMoney(cafeSum(l))}</td></tr>`).join("")}<tr class="all"><td>合計</td><td>${ok.length}</td><td>${cafeMoney(cafeSum(ok))}</td></tr></tbody></table>
      <div class="cafe-bar"><span>店內 <b>${cafeMoney(by("shop"))}</b></span><span>預訂 <b>${cafeMoney(by("pre"))}</b></span>${offs ? `<span>9 折共折 <b>${cafeMoney(offs)}</b></span>` : ""}</div>
      ${days.length ? `<table class="cafe-table cafe-days"><thead><tr><th>日期</th><th>張數</th>${pays.map(([p]) => `<th>${p}</th>`).join("")}<th>合計</th></tr></thead><tbody>${days.map(d => { const l = ok.filter(o => o.paid.slice(0, 10) === d); return `<tr><td>${md(d)}</td><td>${l.length}</td>${pays.map(([, q]) => `<td>${cafeMoney(cafeSum(q.filter(o => l.includes(o))))}</td>`).join("")}<td><b>${cafeMoney(cafeSum(l))}</b></td></tr>`; }).join("")}</tbody></table>` : ""}
      <table class="cafe-table"><thead><tr><th>品項</th><th>數量</th><th>${offs ? "原價" : "金額"}</th></tr></thead><tbody>${Object.entries(sum).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<tr><td>${cafeEsc(k)}</td><td>${v.n}</td><td>${cafeMoney(v.$)}</td></tr>`).join("") || `<tr><td colspan="3">沒有資料</td></tr>`}</tbody></table>
      <details class="cafe-done"><summary>全部單子 ${cafeLog.orders.length} 張${cafeLog.orders.length > 100 ? "，只列最近 100 張" : ""}</summary><div class="cafe-grid">${all.map(o => cafeOrderCard(o, true)).join("")}</div></details>`;
  }
  return `<div class="cafe-bar cafe-quick">${cafeLogRanges().map(([n, f, t]) => `<button class="btn ${cafeLog && f === cafeLog.from && t === cafeLog.to ? "btn-primary" : "btn-secondary"}" onclick="cafeLoadLog('${f}','${t}')">${n}</button>`).join("")}</div>
    <div class="cafe-bar cafe-range"><input type="date" id="cafeLogFrom" aria-label="從哪一天" value="${at.from}" onchange="cafeLogPick()"><span>到</span><input type="date" id="cafeLogTo" aria-label="到哪一天" value="${at.to}" onchange="cafeLogPick()"><button class="btn btn-secondary" onclick="cafeLoadLog()">查詢</button></div>${body}`;
}
function cafeLogPick() { cafeLogAt = { from: document.getElementById("cafeLogFrom").value, to: document.getElementById("cafeLogTo").value }; }
async function cafeLoadLog(from, to) {
  if (from) cafeLogAt = { from, to }; else cafeLogPick();
  try { cafeLog = await cafeCall({ action: "history", ...cafeLogAt }); cafeLogAt = { from: cafeLog.from, to: cafeLog.to }; renderCafe(); }
  catch (e) { setStatus("cafeStatus", "error", "✗ " + e.message); }
}
