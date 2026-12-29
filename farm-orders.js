// ===================================================================
// HIHI 農場訂單(2026-12-16)
// 農場購買頁 hihifarmhoulong.com/shop.html 的訂單,存在 D1 farm_orders,由 functions/farm.js 收單。
// 有客人姓名電話地址,所以要密碼(Cloudflare 的 FARM_KEY,沒設就沿用 LEADS_KEY),這台瀏覽器輸入過一次就記住,跟遊戲名單分開記。
// 打開出貨幫手、切到這個分頁、按「重新整理」時讀整份名單;平常每 20 秒只問一句「有沒有新動作」(farmNews),
// 有新訂單／取消／回報匯款才重讀名單並跳通知,所以很省 D1 額度。
// ===================================================================
const FARM_STATUSES = ["待付款", "待對帳", "待出貨", "待取貨", "待退款", "已出貨", "已送達", "已取貨", "已取消"];
const FARM_DONE = ["已出貨", "已送達", "已取貨", "已取消"];
// 現在的狀態 → 下一步按鈕
const FARM_NEXT = { "待付款": ["待出貨", "已收到款"], "待對帳": ["待出貨", "對帳完成"], "待出貨": ["已出貨", "標記已出貨"], "待取貨": ["已取貨", "標記已取貨"], "待退款": ["已取消", "已退款給客人"] };
const FARM_CVS_URL = { "7-11": "https://eservice.7-11.com.tw/e-tracking/search.aspx", "全家": "https://fmec.famiport.com.tw/FP_Entrance/QueryBox" };   // 超商要自己貼代碼查
const farmTrackName = o => o.ship === "cvs" ? "寄件代碼" : "黑貓單號";
const FARM_TRACK_URL = no => `https://www.t-cat.com.tw/Inquire/TraceDetail.aspx?BillID=${encodeURIComponent(no)}&ReturnUrl=Trace.aspx`;
let farmOrders = [];
let farmBookings = [];   // 採果預約(functions/_farm-booking.js)
let farmSender = null;   // 託運單寄件人 { name, phone, addr },預設值在 functions/farm.js,在這裡改過的存 D1
let farmFilter = "待處理";

const FARM_KEY_STORE = "niyan-farm-key";
function farmGetKey() { try { return localStorage.getItem(FARM_KEY_STORE) || ""; } catch (e) { return ""; } }
function farmSetKey(k) { try { k ? localStorage.setItem(FARM_KEY_STORE, k) : localStorage.removeItem(FARM_KEY_STORE); } catch (e) {} }

async function farmCall(body) {
  const res = await fetch("/farm", {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ key: farmGetKey(), ...body }),
  });
  const data = await res.json();
  if (!data.ok) {
    if (data.badKey) farmSetKey("");
    throw Object.assign(new Error(data.error || "未知錯誤"), { status: data.status });
  }
  return data;
}

// force = 按「重新整理」,黑貓進度馬上重查
async function loadFarmOrders(quiet, force) {
  let key = farmGetKey();
  if (!key) {
    if (quiet) return;
    key = (prompt("農場訂單密碼:") || "").trim();
    if (!key) return;
  }
  if (!quiet) setStatus("farmStatus", "loading", "讀取中…");
  try {
    const data = await farmCall({ action: "list", key, all: !quiet });
    farmSetKey(key);
    farmOrders = data.orders;
    farmBookings = data.bookings;
    farmSender = data.sender;
    showFarmSender();
    renderFarmOrders();
    if (!quiet) setStatus("farmStatus", "success", `✓ ${farmOpen().length} 張待處理`);
    syncFarmTrace(quiet, force);
  } catch (e) {
    if (quiet) console.warn("農場訂單:", e.message);
    else setStatus("farmStatus", "error", "✗ " + e.message);
  }
}

// 已出貨的單去黑貓查配送進度,送達的會自動變「已送達」。伺服器那邊同一張 30 分鐘最多查一次(按重新整理的話 1 分鐘)
async function syncFarmTrace(quiet, force) {
  try {
    const { orders } = await farmCall({ action: "sync", force: !!force });
    const typing = document.activeElement?.closest?.(".farm-track");
    let arrived = 0;
    for (const u of orders) {
      const o = farmOrders.find(x => x.id === u.id);
      if (!o) continue;
      if (u.status === "已送達" && o.status !== "已送達") arrived++;
      Object.assign(o, u);
    }
    if (!orders.length) return;
    if (!typing) renderFarmOrders();   // 正在打單號就先不重畫,免得打到一半的字不見
    if (arrived && !quiet) setStatus("farmStatus", "success", `✓ ${farmOpen().length} 張待處理;黑貓剛送達 ${arrived} 張`);
  } catch (e) { console.warn("黑貓配送進度:", e.message); }
}

const farmOpen = () => farmOrders.filter(o => !FARM_DONE.includes(o.status));
const farmItems = o => o.items.map(i => `${i.short} x${i.qty}`).join("、");
const farmMoney = n => "$" + Number(n).toLocaleString("en-US");

const farmOldTrack = o => `這個單號是 ${escapeHtml(o.traceTime.slice(5, 10))} 的舊包裹,比下單時間還早,請確認有沒有貼錯`;
// 現場取貨的收到款後是等客人來拿
const farmNext = o => {
  const n = FARM_NEXT[o.status];
  return n && n[0] === "待出貨" && o.ship === "pickup" ? ["待取貨", n[1]] : n;
};

// ---------- 對帳區:只看 ATM 轉帳的單,拿銀行明細來對 ----------
let farmReconQ = "";
function renderFarmRecon() {
  const atm = farmOrders.filter(o => o.atm), by = (...s) => atm.filter(o => s.includes(o.status));
  const t = s => s ? escapeHtml(s.slice(5, 16).replace("-", "/")) : "—";
  const groups = [
    ["待對帳", "客人已回報後五碼,查到款項就按「對帳完成」", by("待對帳").sort((a, b) => a.reportAt.localeCompare(b.reportAt))],
    ["待付款", "還沒回報後五碼,可以用金額找", by("待付款")],
    ["待退款", "客人取消了,退款前先確認有沒有收到錢", by("待退款")],
    ["已對帳", "", by("待出貨", "待取貨", "已出貨", "已送達", "已取貨").sort((a, b) => b.checkAt.localeCompare(a.checkAt))],
  ];
  // 對帳看客人填匯款的時間;還沒填的(待付款)才放下單時間
  const timeName = name => name === "待付款" ? "下單時間" : "填匯款時間";
  const btn = o => {
    const n = farmNext(o);
    if (["待對帳", "待付款", "待退款"].includes(o.status)) return `<button class="btn btn-primary" onclick="setFarmStatus(${o.id},'${n[0]}')">${n[1]}</button>`;
    return ["待出貨", "待取貨"].includes(o.status) ? `<button class="btn btn-secondary" onclick="setFarmStatus(${o.id},'${o.last5 ? "待對帳" : "待付款"}')">改回未對帳</button>` : "";
  };
  document.getElementById("farmList").innerHTML = `
    <input id="farmReconQ" class="farm-recon-q" type="search" autocomplete="off" aria-label="找款項" placeholder="輸入後五碼、金額、姓名或訂單編號" value="${escapeHtml(farmReconQ)}" oninput="filterFarmRecon(this.value)">
    ${groups.map(([name, tip, l]) => `<section class="farm-recon" data-s="${name === "已對帳" ? "已完成" : name}">
      <h3><span class="farm-state">${name}</span><span>${l.length} 筆　共 <b>${farmMoney(l.reduce((s, o) => s + o.total, 0))}</b></span>${tip ? `<small>${tip}</small>` : ""}</h3>
      ${l.length ? `<table><thead><tr><th>${timeName(name)}</th><th>後五碼</th><th>匯款金額</th><th>姓名</th><th>訂單</th><th>${name === "已對帳" ? "對帳時間" : ""}</th><th></th></tr></thead><tbody>
      ${l.map(o => `<tr data-q="${escapeHtml([o.last5, o.total, o.name, o.no].join(" ").toLowerCase())}">
        <td data-l="${timeName(name)}" class="when">${t(name === "待付款" ? o.time : o.reportAt)}</td><td data-l="後五碼" class="l5">${escapeHtml(o.last5) || "—"}</td><td data-l="匯款金額" class="amt">${farmMoney(o.total)}</td>
        <td data-l="姓名">${escapeHtml(o.name)}</td><td data-l="訂單">${escapeHtml(o.no)}</td>
        ${name === "已對帳" ? `<td data-l="對帳時間">${t(o.checkAt)}</td>` : `<td class="none"></td>`}<td class="do">${btn(o)}</td></tr>`).join("")}</tbody></table>` : ""}
    </section>`).join("")}`;
  filterFarmRecon(farmReconQ);
}
function filterFarmRecon(q) {
  farmReconQ = q;
  const k = q.trim().toLowerCase().replace(/[$,]/g, "");
  document.querySelectorAll(".farm-recon tbody tr").forEach(r => { r.hidden = !!k && !r.dataset.q.includes(k); });
}

// ---------- 採果預約:一天一張表 ----------
const farmComing = () => farmBookings.filter(b => b.status === "已預約" && b.date >= todayStr("-"));
function renderFarmBookings() {
  const coming = farmComing(), rest = farmBookings.filter(b => !coming.includes(b));
  const table = l => `<table><thead><tr><th>時段</th><th>姓名</th><th>電話</th><th>人數</th><th>備註</th><th></th></tr></thead><tbody>
    ${l.map(b => `<tr><td data-l="時段" class="when">${coming.includes(b) ? b.slot : `${b.day}${b.slot}`}</td><td data-l="姓名">${escapeHtml(b.name)}</td><td data-l="電話">${escapeHtml(b.phone)}</td>
      <td data-l="人數">大人 ${b.adults}${b.kids ? `、小孩 ${b.kids}` : ""}</td><td data-l="備註" class="note">${escapeHtml(b.note) || "—"}</td>
      <td class="do">${coming.includes(b) ? `<button class="btn btn-secondary" onclick="dropFarmBooking(${b.id},'bk-off')">取消預約</button>` : `${b.status === "已取消" ? "已取消　" : ""}<button class="btn btn-secondary" onclick="dropFarmBooking(${b.id},'bk-del')">刪除</button>`}</td></tr>`).join("")}</tbody></table>`;
  document.getElementById("farmList").innerHTML = [...new Set(coming.map(b => b.date))].map(d => {
    const l = coming.filter(b => b.date === d);
    return `<section class="farm-recon" data-s="${l.length >= l[0].cap ? "待退款" : "待出貨"}"><h3><span class="farm-state">${l[0].day}</span><span><b>${l.length}／${l[0].cap}</b> 組${l.length >= l[0].cap ? "　額滿" : ""}</span><span>共 ${l.reduce((s, b) => s + b.adults + b.kids, 0)} 人</span></h3>${table(l)}</section>`;
  }).join("") + (coming.length ? "" : `<div class="attn-empty">目前沒有採果預約</div>`)
    + (rest.length ? `<details class="farm-recon" data-s="已取消"><summary>已取消和已過的預約 ${rest.length} 筆(近 30 天)</summary>${table(rest)}</details>` : "");
}
async function dropFarmBooking(id, action) {
  const b = farmBookings.find(x => x.id === id), off = action === "bk-off";
  if (!confirm(off ? `取消 ${b.day}${b.slot} ${b.name} 的預約?系統會寄信通知客人(有留信箱的才會收到),也請記得打電話:${b.phone}` : `刪除 ${b.name} 的預約資料?刪掉不能復原。`)) return;
  try {
    await farmCall({ action, id });
    if (off) b.status = "已取消"; else farmBookings = farmBookings.filter(x => x.id !== id);
    setStatus("farmStatus", "success", off ? `✓ 已取消 ${b.name} 的預約,名額已經空出來` : "✓ 已刪除");
  } catch (e) { setStatus("farmStatus", "error", "✗ " + e.message); }
  renderFarmOrders();
}

function renderFarmOrders() {
  const findingPay = document.activeElement?.id === "farmReconQ";
  // 名單會自己更新,單號打到一半的字要留著
  const typing = document.activeElement?.closest?.(".farm-track") ? document.activeElement.id : "";
  const drafts = [...document.querySelectorAll(".farm-track input")].filter(i => i.value !== i.defaultValue).map(i => [i.id, i.value]);
  const open = farmOpen();
  const badge = document.getElementById("farmCount");
  badge.textContent = open.length;
  badge.hidden = !open.length;

  const groups = [["待處理", open], ...["待付款", "待對帳", "待出貨", "待取貨", "待退款"].map(s => [s, farmOrders.filter(o => o.status === s)]),
    ["已完成", farmOrders.filter(o => FARM_DONE.includes(o.status) && o.status !== "已取消")], ["已取消", farmOrders.filter(o => o.status === "已取消")]];
  const recon = farmFilter === "對帳區";
  document.getElementById("farmFilter").innerHTML = groups.map(([n, l]) =>
    `<button type="button" class="fmt-pill${n === farmFilter ? " active" : ""}"${n === "待處理" ? "" : ` data-s="${n}"`} onclick="farmFilter='${n}';renderFarmOrders()">${n} ${l.length}</button>`).join("");
  // 三個畫面:訂單、對帳區、採果預約。下載和狀態篩選只有訂單用得到
  const pick = farmFilter === "採果預約", isOrders = !recon && !pick;
  document.getElementById("farmViews").innerHTML = [["訂單", "待處理", open.length, isOrders], ["對帳區", "對帳區", farmOrders.filter(o => o.status === "待對帳").length, recon], ["採果預約", "採果預約", farmComing().length, pick]]
    .map(([name, f, n, on]) => `<button type="button" aria-pressed="${on}" onclick="farmFilter='${f}';renderFarmOrders()">${name}<b>${n}</b></button>`).join("");
  document.getElementById("farmFilter").hidden = document.getElementById("farmTools").hidden = !isOrders;
  showFarmSender(isOrders);
  if (pick) return renderFarmBookings();
  if (recon) {
    renderFarmRecon();
    if (findingPay) { const q = document.getElementById("farmReconQ"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    return;
  }

  const rows = (groups.find(g => g[0] === farmFilter) || groups[0])[1];
  document.getElementById("farmList").innerHTML = rows.map(o => {
    const next = farmNext(o);
    return `
    <div class="farm-order" data-s="${escapeHtml(o.status)}">
      <div class="farm-top">
        <span class="farm-state">${escapeHtml(o.status)}</span><b>${escapeHtml(o.no)}</b>
        <span>${escapeHtml(o.time.slice(5, 16).replace("-", "/"))}</span><span class="farm-ship">${escapeHtml(o.shipName)}</span><span>${escapeHtml(o.payName)}</span>
        <span class="farm-total">${o.fee ? `<small>含運費 ${farmMoney(o.fee)}</small>` : ""}${farmMoney(o.total)}</span>
      </div>
      <div class="farm-items">${o.items.some(i => /^HH-B[BL]/.test(i.sku)) && !["已出貨", "已送達", "已取貨", "已完成", "已取消", "待退款", "已退款"].includes(o.status) ? `<span class="farm-pre">預購</span>` : ""}${escapeHtml(farmItems(o))}</div>
      <div class="farm-who">${escapeHtml(o.name)}　${escapeHtml(o.phone)}　${escapeHtml(o.email)}${o.addr ? "<br>" + escapeHtml(o.addr) : ""}${o.note ? "<br>備註：" + escapeHtml(o.note) : ""}</div>
      ${o.last5 ? `<div class="farm-last5">匯款後五碼 <b>${escapeHtml(o.last5)}</b></div>` : ""}
      ${o.ship !== "pickup" && o.status !== "已取消" ? `<form class="farm-track" onsubmit="saveFarmTrack(event,${o.id})">
        <label for="track${o.id}">${farmTrackName(o)}</label><input id="track${o.id}" inputmode="${o.ship === "cvs" ? "text" : "numeric"}" autocomplete="off" placeholder="${o.ship === "cvs" ? "貼上" + o.cvs + "寄件代碼" : "貼上託運單號"}" value="${escapeHtml(o.track)}">
        <button class="btn btn-secondary">${o.track ? "更新" : "儲存"}</button>
        ${o.track ? `<a href="${o.ship === "cvs" ? FARM_CVS_URL[o.cvs] : FARM_TRACK_URL(o.track)}" target="_blank" rel="noopener noreferrer">查配送進度 ↗</a>` : ""}</form>` : ""}
      ${o.trace ? `<div class="farm-trace">黑貓：<b>${escapeHtml(o.trace)}</b>　${escapeHtml(o.traceTime.slice(5))}</div>` : ""}
      ${o.trackOld ? `<div class="farm-trace old">⚠ ${farmOldTrack(o)}</div>` : ""}
      <div class="farm-act">
        ${next ? `<button class="btn btn-primary" onclick="setFarmStatus(${o.id},'${next[0]}')">${next[1]}</button>` : ""}
        <button class="btn btn-secondary" onclick="copyFarmOrder(${o.id})">複製出貨資料</button>
        <button class="btn btn-secondary" onclick="deleteFarmOrder(${o.id})">刪除</button>
        <select aria-label="改狀態" onchange="setFarmStatus(${o.id},this.value)">${FARM_STATUSES.map(s => `<option${s === o.status ? " selected" : ""}>${s}</option>`).join("")}</select>
      </div>
    </div>`;
  }).join("") || `<div class="attn-empty">沒有訂單</div>`;
  for (const [id, v] of drafts) { const i = document.getElementById(id); if (i) i.value = v; }
  if (typing) document.getElementById(typing)?.focus();
}

// ---------- 即時通知 ----------
// 上班時間(gcCanRemind:週一到週五 9~18 點)才跳通知;下班時進來的先留著,等上班再一次通知。
const FARM_NEWS_KEY = "farmNewsLast";   // 這台瀏覽器通知到第幾則
const FARM_NEWS_TITLE = { "新採果預約": "🧺 新的採果預約", "取消採果預約": "✕ 客人取消採果預約", "新訂單": "🛒 農場新訂單", "客人取消": "✕ 客人取消訂單", "取消要退款": "✕ 客人取消訂單,要退款", "已回報匯款": "💰 客人已回報匯款" };
let farmNewsAt = null, farmNewsWait = [], farmNewsBusy = false;

async function farmNews() {
  if (farmNewsBusy || !farmGetKey() || (!gcCanRemind() && document.hidden)) return;
  farmNewsBusy = true;
  try {
    if (farmNewsAt === null) {
      let s = null;
      try { s = localStorage.getItem(FARM_NEWS_KEY); } catch (e) {}
      if (s !== null) farmNewsAt = Number(s);
    }
    const { last, events } = await farmCall({ action: "news", after: farmNewsAt });
    const first = farmNewsAt === null;
    farmNewsAt = last;
    if (events.length) {
      farmNewsWait.push(...events);
      await reloadFarmList();
    }
    if (first || (farmNewsWait.length && gcCanRemind())) {
      // 別的分頁已經通知過的就不用再說一次
      let seen = 0;
      try { seen = Number(localStorage.getItem(FARM_NEWS_KEY)) || 0; } catch (e) {}
      showFarmNews(farmNewsWait.filter(e => e.id > seen));
      farmNewsWait = [];
      try { localStorage.setItem(FARM_NEWS_KEY, String(farmNewsAt)); } catch (e) {}
    }
  } catch (e) { console.warn("農場通知:", e.message); }
  farmNewsBusy = false;
}

async function reloadFarmList() {
  const data = await farmCall({ action: "list", all: document.getElementById("tab-farm").classList.contains("active") });
  farmOrders = data.orders;
  farmBookings = data.bookings;
  farmSender = data.sender;
  showFarmSender();
  renderFarmOrders();
}

function showFarmNews(list) {
  if (!list.length) return;
  // 一次太多(例如隔了一個週末)就合成一則
  const cards = list.length > 3
    ? [{ id: list[list.length - 1].id, title: `農場有 ${list.length} 則新動態`, body: Object.keys(FARM_NEWS_TITLE).map(t => [t, list.filter(e => e.type === t).length]).filter(x => x[1]).map(x => `${x[0]} ${x[1]}`).join("、") }]
    : list.map(e => ({ id: e.id, title: FARM_NEWS_TITLE[e.type] || e.type, bad: e.type.includes("取消"), pick: e.type.includes("採果"), body: [e.no, e.text, e.total && `${farmMoney(e.total)}(${e.how})`].filter(Boolean).join("\n") }));
  farmSaveCards([...cards.reverse(), ...farmCards().filter(c => !cards.some(n => n.id === c.id))].slice(0, 20));
  for (const c of cards) gcNotify(c.title, c.body, "farm-" + c.id, false, () => farmGo(c.pick ? "採果預約" : "待處理"));
}
// 還沒按 ✕ 的通知存在瀏覽器,重新整理、關掉再開都還在(使用者 2026-12-17);開兩個分頁時按掉一邊,另一邊也會收起來
const FARM_CARDS_KEY = "farmNewsCards";
function farmCards() { try { return JSON.parse(localStorage.getItem(FARM_CARDS_KEY)) || []; } catch (e) { return []; } }
function farmSaveCards(cards) {
  try { localStorage.setItem(FARM_CARDS_KEY, JSON.stringify(cards)); } catch (e) {}
  renderFarmNews(cards);
}
// 拖過的話放回那個位置。記的是寶寶腳下的高度,對話框變多變少寶寶都不會跑掉
const FARM_POS_KEY = "farmBabyPos";
function farmPlaceBaby() {
  const box = document.getElementById("farmNews");
  let p = null;
  try { p = JSON.parse(localStorage.getItem(FARM_POS_KEY)); } catch (e) {}
  if (p && box && !box.hidden) gcApplyPos(box, p.left, p.bottom - box.offsetHeight);
}
function farmGoOrders() { farmGo("待處理"); }
function farmGo(filter) { farmFilter = filter; switchTab("farm"); }
function renderFarmNews(cards = farmCards()) {
  let box = document.getElementById("farmNews");
  if (!box) {
    if (!cards.length) return;
    // 左邊的藍莓寶寶用對話框說(右邊是招福貓);全部關掉寶寶就收起來
    box = Object.assign(document.createElement("aside"), { id: "farmNews", className: "farm-news" });
    box.innerHTML = `<div class="farm-news-cards" role="status"></div><button type="button" class="farm-baby-btn" title="點我看農場訂單,按住可以拖曳"><img class="farm-baby" src="logos/farm-baby.svg" alt="看農場訂單" width="497" height="394" draggable="false"></button>`;
    document.body.appendChild(box);
    const baby = box.lastChild;
    baby.onclick = farmGoOrders;
    gcSetupDrag(box, baby, (left, top) => {
      try { localStorage.setItem(FARM_POS_KEY, JSON.stringify({ left, bottom: top + box.offsetHeight })); } catch (e) {}
    });
    window.addEventListener("resize", farmPlaceBaby);
  }
  box.hidden = !cards.length;
  box.firstChild.innerHTML = cards.map(c => `<div class="farm-news-card${c.bad ? " bad" : ""}">
    <button type="button" class="go"><b>${escapeHtml(c.title)}</b><span>${escapeHtml(c.body)}</span></button>
    <button type="button" class="x" aria-label="關掉" data-id="${Number(c.id)}">✕</button></div>`).join("");
  farmPlaceBaby();
  box.querySelectorAll(".go").forEach((b, i) => { b.onclick = () => farmGo(cards[i].pick ? "採果預約" : "待處理"); });
  box.querySelectorAll(".x").forEach(b => { b.onclick = () => farmSaveCards(farmCards().filter(c => c.id !== Number(b.dataset.id))); });
}

function setupFarmNews() {
  renderFarmNews();
  window.addEventListener("storage", e => { if (e.key === FARM_CARDS_KEY) renderFarmNews(); });
  farmNews();
  setInterval(farmNews, 20 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) farmNews(); });
}

async function setFarmStatus(id, status) {
  const o = farmOrders.find(x => x.id === id);
  if (o.ship !== "pickup" && ["已出貨", "已送達"].includes(status)) {
    // 宅配一定要有黑貓單號才能出貨;填了沒按儲存就按出貨 → 先幫忙存
    const el = document.getElementById("track" + id);
    if (!(el ? el.value.trim() : o.track)) {
      setStatus("farmStatus", "error", `✗ ${o.no}:請先填${farmTrackName(o)},才能標記${status}`);
      renderFarmOrders();   // 下拉選單跳回原本的狀態
      const box = document.getElementById("track" + id);
      if (box) { box.classList.add("need"); box.placeholder = "請先填" + farmTrackName(o); box.focus(); }
      return;
    }
    if (!await putFarmTrack(id)) {   // 單號格式不對:打的字留著讓他改,只把選單跳回去
      const sel = el && el.closest(".farm-order").querySelector("select");
      if (sel) sel.value = o.status;
      return;
    }
    if (o.status === status || o.status === "已送達") return renderFarmOrders();   // 存單號時黑貓已經查到寄出／送達,狀態自動改好了
  }
  try {
    const r = await farmCall({ action: "status", id, status, from: o.status });
    setStatus("farmStatus", "success", `✓ ${o.no} 改成「${status}」${r.mailed ? "，已寄信通知客人" : ""}`);
    o.status = status;
    o.checkAt = r.checkAt;
  } catch (e) {
    if (e.status) o.status = e.status;   // 客人剛取消之類的,畫面跟著更新
    setStatus("farmStatus", "error", `✗ ${o.no}:${e.message}`);
  }
  renderFarmOrders();
}

async function saveFarmTrack(e, id) {
  e.preventDefault();
  if (await putFarmTrack(id)) renderFarmOrders();
}
// 把輸入格的單號存起來;沒改過就不用送
async function putFarmTrack(id) {
  const o = farmOrders.find(x => x.id === id), el = document.getElementById("track" + id);
  if (!el || el.value.trim() === o.track) return true;
  try {
    const { ok, ...now } = await farmCall({ action: "track", id, track: el.value });   // 順便查了黑貓,狀態可能一起變
    const before = o.status;
    Object.assign(o, now);
    el.value = el.defaultValue = o.track;
    if (o.trackOld) setStatus("farmStatus", "warn", `⚠ ${o.no} 單號已儲存,但${farmOldTrack(o)}`);
    else setStatus("farmStatus", "success", !o.track ? `✓ ${o.no} 單號已清除`
      : o.status !== before ? `✓ ${o.no} 單號已儲存,黑貓查到「${o.trace}」,自動改成「${o.status}」` : `✓ ${o.no} 單號 ${o.track} 已儲存,客人查訂單看得到`);
    return true;
  } catch (x) { setStatus("farmStatus", "error", `✗ ${o.no}:${x.message}`); return false; }
}

async function deleteFarmOrder(id) {
  const o = farmOrders.find(x => x.id === id);
  const open = FARM_DONE.includes(o.status) ? "" : o.status === "待退款" ? "⚠ 這張還是「待退款」,請先確認錢已經退給客人。\n\n" : `⚠ 這張還在「${o.status}」,刪掉後客人就查不到這張訂單了。\n\n`;
  if (!confirm(`${open}刪除 ${o.no}(${o.name})?客人資料會一起刪掉,不能復原。`)) return;
  try {
    await farmCall({ action: "delete", id });
    farmOrders = farmOrders.filter(x => x.id !== id);
    setStatus("farmStatus", "success", `✓ 已刪除 ${o.no}`);
  } catch (e) { setStatus("farmStatus", "error", "✗ " + e.message); }
  renderFarmOrders();
}

function copyFarmOrder(id) {
  const o = farmOrders.find(x => x.id === id);
  const t = [o.no, o.name, o.phone, o.addr || o.shipName, farmItems(o), o.pay === "cod" ? `代收 ${farmMoney(o.total)}` : "", o.note && "備註：" + o.note].filter(Boolean).join("\n");
  navigator.clipboard.writeText(t).then(
    () => setStatus("farmStatus", "success", `✓ 已複製 ${o.no}`),
    () => setStatus("farmStatus", "error", "✗ 複製失敗,瀏覽器不讓寫剪貼簿"));
}

function downloadFarmCsv() {
  // 開頭是 = + - @ 的字 Excel 會當公式跑,客人填的欄位前面補 ' 擋掉
  const esc = v => `"${String(v ?? "").replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const rows = [["訂單編號", "時間", "狀態", "取貨方式", "付款方式", "姓名", "電話", "信箱", "地址", "品項", "運費", "總額", "後五碼", "填匯款時間", "對帳時間", "託運單號", "配送進度", "備註"]]
    .concat(farmOrders.map(o => [o.no, o.time, o.status, o.shipName, o.payName, o.name, "\t" + o.phone, o.email, o.addr, farmItems(o), o.fee, o.total, o.last5 && "\t" + o.last5, o.reportAt, o.checkAt, o.track && "\t" + o.track, o.trace && `${o.trace} ${o.traceTime}`, o.note]));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `HIHI農場訂單_${todayStr()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// 待出貨的黑貓宅配單 → 黑貓「多筆匯入」用的 xlsx(跟其他平台同一支 writeBcatFiles)。
// 先重新抓一次訂單,免得把客人剛取消的也印出來。
function showFarmSender(show = !document.getElementById("farmTools").hidden) {
  const f = document.getElementById("farmSender");
  f.hidden = !farmSender || !show;
  f.querySelector("summary").textContent = farmSender ? `託運單寄件人(按這裡可以改)：${farmSender.name}　${farmSender.phone}　${farmSender.addr}` : "";
  if (f.contains(document.activeElement)) return;   // 正在填就不要蓋掉
  for (const k of ["name", "phone", "addr"]) f.querySelector(`[name=${k}]`).value = farmSender ? farmSender[k] : "";
}
async function saveFarmSender(e) {
  e.preventDefault();
  const v = k => e.target.querySelector(`[name=${k}]`).value;
  try {
    farmSender = (await farmCall({ action: "sender", name: v("name"), phone: v("phone"), addr: v("addr") })).sender;
    document.activeElement.blur();
    showFarmSender();
    document.getElementById("farmSender").open = false;
    setStatus("farmStatus", "success", "✓ 寄件人資料已儲存,之後下載的託運單都會自動填");
  } catch (x) { setStatus("farmStatus", "error", "✗ " + x.message); }
}
// 品名說明:這張單有哪幾種東西
const FARM_KINDS = [["HH-BB", "藍莓"], ["HH-BL", "藍莓"], ["HH-TM", "小番茄"], ["HH-POP", "藍莓爆薏仁"]];
const farmKinds = o => [...new Set(o.items.map(i => (FARM_KINDS.find(k => i.sku.startsWith(k[0])) || ["", i.short])[1]))].join("、");
async function downloadFarmBcat() {
  await loadFarmOrders();
  if (document.getElementById("farmStatus").classList.contains("error") || !farmGetKey()) return;
  const wait = farmOrders.filter(o => o.status === "待出貨" && o.ship === "home").reverse();   // 先下單的排前面
  const far = wait.filter(o => extractOffshoreCounty(o.addr));
  const rows = wait.filter(o => !far.includes(o)).map(o => ({
    "訂單編號": o.no, "收件人姓名": o.name, "收件人聯絡電話": o.phone, "配送地址": o.addr,
    "_備註": "【HIHI農場】" + farmItems(o),
    "_代收金額": o.pay === "cod" ? o.total : "",
    "_品名代碼": o.items.every(i => i.sku.startsWith("HH-POP")) ? 1 : 4,   // 1 一般食品、4 穀物蔬果
    "_品名說明": farmKinds(o),
    "_溫層": o.fee === 200 || o.items.some(i => /^HH-B[BL]/.test(i.sku)) ? 2 : 1,   // 1 常溫、2 冷藏:有藍莓(或付了冷藏運費 200 的舊單)才走冷藏，番茄、爆薏仁常溫
    "_類別": null,
  }));
  const farText = far.length ? `;離島 ${far.length} 筆沒放進去:${far.map(o => o.no).join("、")}` : "";
  if (!rows.length) return setStatus("farmStatus", "warn", "沒有「待出貨」的黑貓宅配訂單" + farText);
  try {
    const { fileCount } = writeBcatFiles(rows, "HIHI農場黑貓託運單", { senderName: farmSender.name, senderPhone: farmSender.phone, senderAddr: farmSender.addr });
    const cod = rows.filter(r => r["_代收金額"]).length;
    setStatus("farmStatus", far.length ? "warn" : "success", `✓ 已下載 ${rows.length} 筆待出貨${fileCount > 1 ? `(分 ${fileCount} 個檔)` : ""}${cod ? `,其中 ${cod} 筆貨到付款已填代收金額` : ""}${farText}`);
  } catch (e) { setStatus("farmStatus", "error", "✗ 匯出失敗:" + e.message); }
}

function maybeLoadFarmOnTabSwitch(panel) {
  if (panel === "farm" && farmGetKey()) loadFarmOrders();
}
